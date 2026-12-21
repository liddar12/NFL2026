"""NFL adapter for SelfLearning's binary calibrator. A second estimate only.

Replay the first published home probability against later verified results.
Training for a fold ends at the first lock in that week, even for Monday.
The comparison and its interval have no authority to change any offer.
"""
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone
import math
import random
import subprocess
from zoneinfo import ZoneInfo

from scripts.estimate_history import _commits, _document
from scripts.harness.snapshot import pregame_lock, utc_time
from scripts.vendor.selflearn_core import Outcome, Prediction, ResolvedPrediction
from scripts.vendor.selflearn_core.scoring import fit_calibrator

ENGINE = "b029b20a5305c6804514ec40a3be4ea09e72fb98"
METHOD = "selflearn_platt_home_v1"
MIN_GAMES = 60
MIN_WEEKS = 4
SEED = 20261221
CENTRAL = ZoneInfo("America/Chicago")


@dataclass(frozen=True)
class Example:
    game_id: str
    week: int
    locked: datetime
    kickoff: datetime
    known: datetime
    home_prob: float
    home_win: bool

    def resolved(self):
        p = Prediction(id=self.game_id, ts=int(self.locked.timestamp()), model_version="elo_prior",
                       task="nfl.home_win", features={}, prediction="home",
                       horizon_s=int((self.kickoff - self.locked).total_seconds()),
                       confidence=self.home_prob, cohort=str(self.week))
        y = Outcome(self.game_id, int(self.known.timestamp()), {"hit": self.home_win})
        return ResolvedPrediction(p, y)


def _same_offer(row, game, p, lock):
    return (row.get("event_type") == "game" and row.get("estimate") is False
            and row.get("model") == "elo_prior" and row.get("probs") == p
            and utc_time(row.get("locked_utc")) == lock
            and (not row.get("kickoff_utc") or
                 utc_time(row.get("kickoff_utc")) == utc_time(game["kickoff_utc"]))
            and pregame_lock(row, game["kickoff_utc"]))


def _opening_slates(root, sha, published, earliest):
    """First imported locks may already have been repriced on the default slate.

    Only examine snapshots *in that same pre-kickoff commit*, and take the first
    recorded slate after the lock. Never search across later revisions for a fit.
    """
    current = _document(root, sha, "data/game_predictions.json") or {}
    try:
        paths = subprocess.check_output(
            ["git", "ls-tree", "--name-only", sha + ":data/snapshots"], cwd=root,
            stderr=subprocess.DEVNULL, timeout=10, text=True)
    except (OSError, subprocess.SubprocessError):
        return [current]
    first = earliest.strftime("game_predictions.%Y%m%dT%H%M%SZ.json")
    last = published.strftime("game_predictions.%Y%m%dT%H%M%SZ.json")
    names = sorted(s for s in paths.splitlines() if first <= s <= last)
    if names:
        return [current, _document(root, sha, "data/snapshots/" + names[0]) or {}]
    return [current]


def _proves(slate, season, game, probs, lock, published):
    recorded = utc_time(slate.get("updated_utc"))
    if (slate.get("season") != season or slate.get("week") != game["week"]
            or not recorded or not lock <= recorded <= published):
        return False
    matches = [g for g in slate.get("games", []) if str(g.get("game_id")) == str(game["game_id"])]
    return (len(matches) == 1 and matches[0].get("model") == "elo_prior"
            and (game["home"], game["away"]) == (matches[0].get("home"), matches[0].get("away"))
            and utc_time(matches[0].get("kickoff_utc")) == utc_time(game["kickoff_utc"])
            and matches[0].get("probs") == {"home": probs[0], "away": probs[1]})


def history(root, season, games, now):
    """Require matching live and archived locks, teams and a later observed result.

    A shallow checkout that cannot prove pre-kickoff publication yields no
    examples. In particular, the final on disk alone cannot prove when we knew it.
    """
    by_id = {str(g["game_id"]): g for g in games if g.get("_final_points") in (0, 1)}
    if len(by_id) != sum(g.get("_final_points") in (0, 1) for g in games):
        raise ValueError("duplicate graded game")
    result = []
    for wk in sorted({g["week"] for g in by_id.values()}):
        path = f"data/snapshots/{season}_wk{wk:02d}_games_open.json"
        commits = _commits(root, path)
        if not commits:
            continue
        originals = {}
        for timestamp, sha in commits:
            published = datetime.fromtimestamp(timestamp, timezone.utc)
            if published > now:
                continue
            rows = _document(root, sha, path)
            if not isinstance(rows, list):
                continue
            slates = {}
            for row in rows:
                gid = str(row.get("event_id"))
                game = by_id.get(gid)
                if not game or game["week"] != wk:
                    continue
                kickoff = utc_time(game["kickoff_utc"])
                if gid not in originals:
                    originals[gid] = None
                    lock, p = utc_time(row.get("locked_utc")), row.get("probs")
                    if (not lock or not kickoff or not lock <= published < kickoff or row.get("resolved")
                            or not _same_offer(row, game, p, lock)
                            or not isinstance(p, list) or len(p) != 2
                            or any(type(v) not in (float, int) or not 0 <= v <= 1 for v in p)
                            or not math.isclose(sum(p), 1, abs_tol=1e-6)):
                        continue
                    if lock not in slates:
                        slates[lock] = _opening_slates(root, sha, published, lock)
                    if not any(_proves(s, season, game, p, lock, published) for s in slates[lock]):
                        continue
                    originals[gid] = (lock, p, None)
                if not originals[gid]:
                    continue
                lock, probs, known = originals[gid]
                if not _same_offer(row, game, probs, lock):
                    originals[gid] = None
                elif row.get("resolved") is True:
                    actual = row.get("actual")
                    if (type(actual) is not int or actual != 1 - game["_final_points"]
                            or published <= kickoff):
                        originals[gid] = None
                    elif known is None:
                        originals[gid] = (lock, probs, published)
                elif known is not None:
                    originals[gid] = None
        for gid, evidence in originals.items():
            if evidence and evidence[2] is not None:
                lock, probs, known = evidence
                game = by_id[gid]
                result.append(Example(gid, wk, lock, utc_time(game["kickoff_utc"]), known,
                                      probs[0], game["_final_points"] == 1))
    return result


def fit(examples, week, cutoff):
    eligible = [e for e in examples if e.week < week and e.week != 5
                and e.locked < e.kickoff < e.known < cutoff
                and e.kickoff.astimezone(CENTRAL).weekday() != 3]
    if len(eligible) < MIN_GAMES or len({e.week for e in eligible}) < MIN_WEEKS:
        return None, eligible
    model = fit_calibrator([e.resolved() for e in eligible], method="platt")
    if not math.isfinite(model.a) or not math.isfinite(model.b) or model.a <= 0:
        return None, eligible
    return model, eligible


def paired_interval(rows, draws=10000):
    """Paired Brier difference. Resample whole weeks, retaining game weighting."""
    clusters = defaultdict(list)
    for r in rows:
        clusters[r["week"]].append(r["new_brier"] - r["base_brier"])
    groups = [(sum(v), len(v)) for v in clusters.values()]
    if len(groups) < 2:
        return None
    rng, means = random.Random(SEED), []
    for _ in range(draws):
        s = n = 0
        for _ in groups:
            delta, count = rng.choice(groups)
            s += delta
            n += count
        means.append(s / n)
    means.sort()
    return [round(means[int(draws * 0.025)], 6), round(means[int(draws * 0.975) - 1], 6)]


def walk_forward(examples):
    comparison = []
    for week in sorted({e.week for e in examples}):
        test = [e for e in examples if e.week == week]
        model, training = fit(examples, week, min(e.locked for e in test))
        if not model:
            continue
        for e in test:
            p, y = e.home_prob, e.home_win
            q = round(model.apply(p), 6)
            comparison.append(dict(game_id=e.game_id, week=e.week, n_train=len(training),
                                   base=p, new=q, home_win=y, base_brier=2 * (p-y)**2,
                                   new_brier=2 * (q-y)**2))
    return comparison


def summarize(rows):
    if not rows:
        return None
    n = len(rows)
    summary = {"n": n, "weeks": len({r["week"] for r in rows}),
               "delta_ci95": paired_interval(rows)}
    for key in ("base", "new"):
        summary[key + "_brier"] = round(sum(r[key + "_brier"] for r in rows) / n, 6)
        summary[key + "_correct"] = sum((r[key] >= 0.5) == r["home_win"] for r in rows)
    return summary


def analyze(root, season, games, week, stamp):
    """Use only completed prior weeks for current and longer horizon comparisons."""
    now = utc_time(stamp)
    examples = history(root, season, games, now)
    model, training = fit(examples, week, now)
    replay = walk_forward(examples)
    summary = {"engine_commit": ENGINE, "method": METHOD, "mode": "comparison_only",
               "status": "active" if model else "insufficient_history", "as_of_utc": stamp,
               "verified": len(examples), "n_train": len(training),
               "last_training_week": max((e.week for e in training), default=None),
               "validation": summarize(replay)}
    estimates = {}
    if model:
        for g in games:
            if (g.get("status") == "STATUS_SCHEDULED" and "_final_points" not in g
                    and utc_time(g["kickoff_utc"]) and now < utc_time(g["kickoff_utc"])):
                p = g["probs"]["home"]
                estimates[g["game_id"]] = {"method": METHOD, "mode": "comparison_only",
                    "base_home": p, "home": round(model.apply(p), 6), "n_train": len(training),
                    "last_training_week": summary["last_training_week"], "as_of_utc": stamp}
    return summary, estimates

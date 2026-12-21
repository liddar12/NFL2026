"""The last committed slate before each cutoff, independent of later rebuilds.

Git proves a source revision. It does not certify sportsbook odds or client
delivery. This read-only comparison never enters the ledger or a model fit.
"""
from collections import Counter, defaultdict
from datetime import datetime, timezone
from functools import lru_cache
import math

from scripts.build_parlay_archive import card_id
from scripts.build_parlay_ledger import PROP_POSITION, unique_legs
from scripts.estimate_history import _commits, _document
from scripts.harness.snapshot import utc_time


def load(root, schedule):
    """A missing or ambiguous latest snapshot cannot fall back to an older bet."""
    path = "data/parlays.json"
    history = _commits(root, path)

    @lru_cache(maxsize=96)
    def snapshot(sha):
        slate = _document(root, sha, path)
        games = _document(root, sha, "data/game_predictions.json")
        legacy = {}
        # The earliest slates omitted player IDs. Only a unique match in the
        # same commit's own game and projections can recover that identity.
        try:
            if any(l["market"] in PROP_POSITION and "gsis_id" not in l
                   for c in slate["parlays"] for l in c["legs"]):
                projections = _document(root, sha, "data/player_projections.json")
                if projections and projections.get("season") == slate.get("season"):
                    legs, _ = unique_legs(slate, games, projections)
                    legacy = {(l["game_id"], l["market"], l["selection"]): l["gsis_id"] for l in legs}
        except (KeyError, TypeError, ValueError, AttributeError):
            legacy = {}
        return slate, games, legacy

    evidence = {}
    for game in schedule.get("games", []):
        start = utc_time(game.get("kickoff_utc"))
        if not start or game.get("kickoff_tbd"):
            continue
        before = [(t, sha) for t, sha in history if t < start.timestamp()]
        if not before or len(before) > 1 and before[-2][0] == before[-1][0]:
            continue
        seconds, sha = before[-1]
        evidence[str(game["game_id"])] = (datetime.fromtimestamp(seconds, timezone.utc),
                                         sha, *snapshot(sha))
    return evidence


def _same_event(old, game):
    # Through Week 5 the season and week lived on the parent document only.
    return (old and not old.get("kickoff_tbd")
            and old.get("week", game["week"]) == game["week"]
            and all(old.get(k) == game.get(k) for k in ("home", "away"))
            and utc_time(old.get("kickoff_utc")) == utc_time(game.get("kickoff_utc")))


def _source(evidence, season, week, cutoff, target):
    if not evidence:
        return None
    stamp, sha, slate, schedule, legacy = evidence
    if stamp >= cutoff or any(not isinstance(doc, dict) or doc.get("week") != week
                              or doc.get("season") != season for doc in (slate, schedule)):
        return None
    generated = utc_time(slate.get("updated_utc"))
    slate_clock = utc_time(schedule.get("updated_utc")) if "updated_utc" in schedule else generated
    if not generated or not slate_clock or max(generated, slate_clock) > stamp:
        return None
    old = {str(g["game_id"]): g for g in schedule["games"]}
    if len(old) != len(schedule["games"]):
        return None
    cards = [c for c in slate["parlays"] if (c.get("scope") == "week" if target is None else
             c.get("scope") == "game" and str(c.get("game_id")) == target)]
    if (not cards or len(set(map(card_id, cards))) != len(cards)
            or any("card_id" in c and c["card_id"] != card_id(c) for c in cards)):
        return None
    return cards, old, stamp, sha, legacy


def _bound(card, row, games, old, stamp, players, target, legacy):
    if len(card.get("legs", [])) < 2 or len(row["legs"]) != len(card["legs"]):
        return False
    for leg, result in zip(card["legs"], row["legs"]):
        gid = result["game_id"]
        game = games.get(gid)
        if (not game or game.get("kickoff_tbd") or not _same_event(old.get(gid), game)
                or (target is not None and gid != target) or stamp >= utc_time(game["kickoff_utc"])):
            return False
        if leg["market"] in ("moneyline", "spread"):
            team = leg["selection"].split()[0]
            if team not in (game["away"], game["home"]) or (
                    leg.get("side") is not None and game.get(leg["side"]) != team):
                return False
        else:
            # Display names can collide. Require one stable player and threshold.
            key = (gid, leg["market"], leg["selection"])
            pid = leg.get("gsis_id", legacy.get(key))
            if not pid or leg.get("line") is None or players.get(key) != {(pid, leg["line"])}:
                return False
    return True


def record(season, week, schedule, now, evidence, ledger, grade, excluded):
    """GAME closes at its own kickoff. WEEK closes at the first game.

    Every source must precede every leg. Keep voids separate and include only
    entirely binary, completed contracts in the single-outcome Brier score.
    """
    games = {str(g["game_id"]): g for g in schedule}
    starts = {gid: utc_time(g.get("kickoff_utc")) for gid, g in games.items()}
    at = utc_time(now)
    if (not at or not games or len(games) != len(schedule) or not all(starts.values())
            or any(games[gid].get("kickoff_tbd") and t <= at for gid, t in starts.items())):
        return None
    started = [gid for gid in games if not games[gid].get("kickoff_tbd") and starts[gid] <= at]
    if not started:
        return None
    first = min(started, key=starts.get)
    players = defaultdict(set)
    for leg in (ledger or {}).get("legs", []):
        if leg.get("week") == week and leg.get("season") == season:
            key = (str(leg["game_id"]), leg.get("market"), leg.get("selection"))
            players[key].add((leg.get("gsis_id"), leg.get("line")))

    counts, errors, sources = Counter(), [], []
    for target in [None, *started]:
        cutoff = starts[target or first]
        try:
            source = _source(evidence.get(target or first), season, week, cutoff, target)
            if not source:
                continue
            cards, old, stamp, sha, legacy = source
            if not _same_event(old.get(target or first), games[target or first]):
                continue
            verified = []
            for card in cards:
                row = grade(card)
                if not _bound(card, row, games, old, stamp, players, target, legacy):
                    break
                verified.append((card, row))
            if len(verified) != len(cards):
                continue
        except (KeyError, IndexError, TypeError, ValueError, AttributeError):
            # Malformed old source. Omit the whole affected target, never
            # select a favorable subset of the cards in it.
            continue
        sources.append({"game_id": target, "commit": sha, "committed_utc": stamp.isoformat(),
                        "cutoff_utc": cutoff.isoformat(), "cards": [r["card_id"] for _, r in verified]})
        for card, row in verified:
            if excluded(row):
                counts["excluded"] += 1
                continue
            counts[row["result"]] += 1
            prob = card.get("joint_model_prob")
            if (type(prob) in (int, float) and math.isfinite(prob) and 0 <= prob <= 1
                    and all(l["result"] in ("hit", "miss") for l in row["legs"])):
                errors.append((prob - int(row["result"] == "hit")) ** 2)
    return {"policy": "last_committed_pregame_v1", "targets": 1 + len(started),
            "upcoming_games": len(games) - len(started), "sources": sources,
            **{k: counts[k] for k in ("hit", "miss", "void", "pending", "excluded")},
            "brier_n": len(errors), "brier": round(sum(errors) / len(errors), 6) if errors else None}

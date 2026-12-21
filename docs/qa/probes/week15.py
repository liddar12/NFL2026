"""Replay archived Week 15 without altering picks, app data or NFL history.

Run from the NFL2026 root with a full Git history as documented in the report.
The evidence date is pinned. Write the CSV outside the published data tree.
"""
import csv
import functools
import json
import math
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

from scripts import build_injury_history as ih, build_weekly, game_learning as learning
from scripts import promote_signals as signals
from scripts.models.game_model import elo_prob
from scripts.harness.snapshot import utc_time

LATEST = "352cc48b1fb23feffe1ba5d27acef9be98eaee2e"
OPEN = "snapshots/2026_wk15_games_open"
OUTPUT = Path(sys.argv[1] if len(sys.argv) > 1 else "week15_decisions.csv")


def git(*args):
    return subprocess.check_output(["git", *args], text=True)


@functools.lru_cache(maxsize=120)
def document(rev, name):
    return json.loads(git("show", f"{rev}:data/{name}.json"))


def index(doc):
    return {g["game_id"]: g for g in doc["games"]}


def qb_absences(chart, season):
    primary = signals.depth_chart_qb1(chart)
    assert len(primary) == 32
    return {team for team, pid in primary.items()
            if any(r.get("position") == "QB" and r.get("id") == pid
                   and r["status"] in ("Out", "Doubtful")
                   for r in season.get(team, {}).get("15", []))}


@functools.lru_cache(maxsize=12)
def qb_inputs(rev, time):
    # Prior code read the parent chart and that build's injury-history export.
    prior = document(rev + "^1", "depth_chart")
    current = document(rev, "depth_chart")
    report = document(rev, "injuries")
    history = document(rev, "injury_history")["seasons"]["2026"]
    assert report["season"] == current["season"] == prior["season"] == 2026
    assert report["week"] == 15
    assert all(utc_time(doc["updated_utc"]) <= time for doc in (report, current, prior))
    assert all(utc_time(row["snapshot"]) <= time for row in current["teams"].values())
    assert utc_time(report["source_updated_utc"]) <= time
    state = build_weekly.injury_source_state(report, time.isoformat(), 15)
    assert state["verified"]
    raw, _, _ = ih.overlay_current_week(report, current, 15)
    clean, _ = ih.clear_current_week(history, 15)
    corrected, _ = ih.merge_overlay(clean, raw, 15)
    return qb_absences(prior, history), qb_absences(current, corrected)


def reprice(rev, time, g):
    model = document(rev, "model_tuning")["game_params"]
    assert model["qb_out"]["applied"] and model["qb_out"]["scale"] == 75
    assert not any(v.get("applied") for k, v in model.items() if k != "qb_out" and isinstance(v, dict))
    home, away = g["home"], g["away"]
    old, new = qb_inputs(rev, time)
    ratings = document(rev, "team_strength")["ratings"]
    def effect(out):
        return model["qb_out"]["scale"] * ((away in out) - (home in out))
    # The ratings file is rounded to 0.01 Elo and published probabilities to 4 decimals.
    p = g["probs"]["home"]
    check = elo_prob(ratings[home], ratings[away], model["hfa_elo"] + effect(old))["home"]
    assert abs(check - p) < .00007, (rev, home, away, old, p, check)
    delta = effect(new) - effect(old)
    corrected = p if not delta else round(1 / (1 + ((1-p)/p) * 10**(-delta/400)), 4)
    return corrected, delta


def publications():
    periods = git("log", "--first-parent", LATEST, "--since=2026-12-15T00:00:00Z",
                  "--format=%ct %H", "--", "data/game_predictions.json", "data/schedule_full.json")
    for line in reversed(periods.splitlines()):
        timestamp, rev = line.split()
        at = datetime.fromtimestamp(int(timestamp), timezone.utc)
        s = document(rev, "schedule_full")
        w = document(rev, "game_predictions")
        if w["week"] != 15 or w["season"] != 2026:
            continue
        assert utc_time(s["updated_utc"]) <= at and utc_time(w["updated_utc"]) <= at
        for gid, offer in index(w).items():
            game = index(s)[gid]
            assert all(game[k] == offer[k] for k in ("home", "away", "kickoff_utc", "week", "probs"))
            if game["status"] == "STATUS_SCHEDULED" and at < utc_time(game["kickoff_utc"]):
                yield gid, (rev, at, game)


def main():
    snapshots = {}
    for gid, view in publications():
        snapshots.setdefault(gid, []).append(view)
    facts = document(LATEST, "bet_facts")["weeks"]
    scores = facts["15"]["games"]
    games = document(LATEST, "schedule_full")["games"]
    for g in games:
        result = facts.get(str(g["week"]), {}).get("games", {}).get(g["game_id"])
        if result and "hs" in result and "as" in result:
            assert (g["home"],g["away"]) == (result["h"],result["a"])
            g["_final_points"] = .5 if result["hs"] == result["as"] else int(result["hs"] > result["as"])
    cutoff = datetime.fromtimestamp(int(git("show","-s","--format=%ct",LATEST).strip()),timezone.utc)
    examples = learning.history(".", 2026, games, cutoff)
    replay = {r["game_id"]:r for r in learning.walk_forward(examples)}
    locks = document(LATEST, OPEN)
    model, training = learning.fit(examples, 15, min(utc_time(r["locked_utc"]) for r in locks))
    assert model and all(e.week < 15 for e in training)
    print("Calibration fit",len(training),"games. Earlier evidence through Week",max(e.week for e in training))
    rows = []
    for lock in sorted(locks,key=lambda r:r["kickoff_utc"]):
        gid = lock["event_id"]
        offers = snapshots[gid]
        opening, last = offers[0], offers[-1]
        rev, at, g = opening
        team = (g["home"],g["away"])
        kick = utc_time(lock["kickoff_utc"])
        assert utc_time(lock["locked_utc"]) <= at < kick
        assert all((game["home"],game["away"]) == team and utc_time(game["kickoff_utc"]) == kick
                   and stamp < kick for _, stamp, game in offers)
        assert lock["probs"] == [g["probs"]["home"], g["probs"]["away"]]
        assert any(row["event_id"] == gid and row["probs"] == lock["probs"] and not row.get("resolved")
                   for row in document(rev, OPEN))
        corrected, d1 = reprice(*opening)
        recent, d2 = reprice(*last)
        learned = round(model.apply(lock["probs"][0]),6)
        actual = lock.get("actual")
        result = scores[gid] if "hs" in scores[gid] and "as" in scores[gid] else None
        winner = "Pending" if result is None else "Tie"
        if actual is not None:
            assert result and result["hs"] != result["as"]
            assert actual == int(result["hs"] < result["as"])
            assert replay[gid]["base"] == lock["probs"][0] and replay[gid]["home_win"] == (actual==0)
            assert learned == replay[gid]["new"]
            winner = team[actual]
        else:
            assert result is None or result["hs"] == result["as"]
        row = dict(game=gid,away=team[1],home=team[0],kickoff_utc=lock["kickoff_utc"],
                   away_points=result["as"] if result else "",home_points=result["hs"] if result else "",
                   winner=winner,lock_utc=lock["locked_utc"],first_commit=rev,first_published=at.isoformat(),
                   early_report_utc=document(rev,"injuries")["received_utc"],
                   early_delta_elo=d1,last_commit=last[0],last_published=last[1].isoformat(),
                   late_report_utc=document(last[0],"injuries")["received_utc"],late_delta_elo=d2)
        for k,p in [("original",lock["probs"][0]),("early_replay",corrected),
                    ("latest",last[2]["probs"]["home"]),("late_replay",recent),
                    ("learning",learned),("combined",round(model.apply(corrected),6))]:
            row[k+"_home"] = p
            row[k+"_pick"] = team[int(p<.5)] if p is not None else ""
            row[k+"_grade"] = ("right" if row[k+"_pick"]==winner else "wrong") if actual is not None else winner
            row[k+"_brier"] = round(2*(p-int(not actual))**2,12) if actual is not None else None
        if actual is not None:
            assert math.isclose(row["original_brier"], lock["brier"],abs_tol=1e-10)
        rows.append(row)
        print(team[1] + "@" + team[0],winner, *[row[k] for k in ("original_home","early_replay_home","latest_home","late_replay_home","learning_home")])
    assert len(rows)==16 and len(rows)==len(snapshots)
    for k in ("original","early_replay","latest","late_replay","learning","combined"):
        bs = [r[k+"_brier"] for r in rows if r[k+"_brier"] is not None]
        print(k,sum(r[k+"_grade"]=="right" for r in rows),len(bs),sum(bs)/len(bs))
    with OUTPUT.open("w",newline="") as f:
        w = csv.DictWriter(f,fieldnames=list(rows[0]),lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


if __name__ == "__main__":
    main()

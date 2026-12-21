"""Recover player context from the exact pregame build, without changing a lock."""
from collections import defaultdict
import json
import os
import subprocess

from scripts.build_estimate_ledger import week_estimate
from scripts.scrape.renames import normalize_team
from scripts.weather_source_contract import instant


def _commits(root, filename):
    """Use the published branch. An unavailable history means no optional context."""
    try:
        raw = subprocess.check_output(
            ["git", "log", "--first-parent", "--format=%ct %H", "--", filename],
            cwd=root, stderr=subprocess.DEVNULL, text=True, timeout=15)
    except (OSError, subprocess.SubprocessError):
        return []
    return sorted((int(at), sha) for at, sha in (s.split() for s in raw.splitlines()))


def _document(root, sha, filename):
    try:
        return json.loads(subprocess.check_output(
            ["git", "show", sha + ":" + filename], cwd=root,
            stderr=subprocess.DEVNULL, timeout=10))
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def locked_context(root, ledger, schedule, *, include_weekly=False):
    """Find each locked estimate's original active team, position and weekly split.

    Never infer a historical affiliation from a player's current roster. The
    time window only limits git reads. Identity, timestamp, values and cutoff
    must all agree. Rows persist in the ledger after a player leaves, so only
    the active generation's 'latest' is admissible.
    """
    season = (ledger or {}).get("season")
    if not isinstance(season, int) or season != schedule.get("season"):
        return {}
    filename = "data/estimates/%d.json" % season
    if not os.path.isfile(os.path.join(root, filename)):
        return {}
    kickoffs = {}
    for game in schedule.get("games", []):
        at = instant(game.get("kickoff_utc"))
        wk = game.get("week")
        if at and isinstance(wk, int):
            for team in (game.get("home"), game.get("away")):
                key = wk, normalize_team(team)
                kickoffs[key] = min(kickoffs.get(key, at), at)
    requests = defaultdict(list)
    for pid, player in ledger.get("players", {}).items():
        for key, lock in player.get("locked", {}).items():
            if include_weekly or not (lock.get("team") and lock.get("position")):
                requests[lock.get("as_of_utc")].append((pid, int(key), lock))
    output = {}
    commits = _commits(root, filename) if requests else []
    for stamp, targets in requests.items():
        at = instant(stamp)
        if not at:
            continue
        for published, sha in commits:
            if not 0 <= published - at.timestamp() <= 2 * 3600:
                continue
            past = _document(root, sha, filename)
            if not past or past.get("season") != season or past.get("as_of_utc") != stamp:
                continue
            splits = _document(root, sha, "data/player_weekly.json") if include_weekly else None
            updated = instant((splits or {}).get("updated_utc"))
            weekly = {r["gsis_id"]: r for r in (splits or {}).get("players", [])}
            for pid, wk, lock in targets:
                original = past.get("players", {}).get(pid, {})
                cutoff = kickoffs.get((wk, normalize_team(original.get("team"))))
                latest = original.get("latest", {})
                if latest.get("as_of_utc") != stamp:
                    continue
                calculated = week_estimate(latest, wk)
                if any(lock.get(k) != v for k, v in calculated.items()):
                    continue
                if any(k in lock and lock[k] != original.get(k) for k in ("team", "position")):
                    continue
                entry = {k: original.get(k) for k in ("name", "team", "position")}
                entry["commit"] = sha
                if not cutoff:
                    entry["withheld"] = "no_scheduled_game"
                elif published >= cutoff.timestamp():
                    entry["withheld"] = "late_estimate"
                split = weekly.get(pid)
                if split and not entry.get("withheld") and splits.get("season") == season \
                        and updated and at <= updated < cutoff:
                    rows = [w for w in split.get("weeks", []) if w.get("wk") == wk]
                    if len(rows) == 1 and rows[0].get("pts") == lock.get("shipped"):
                        entry["weekly"] = split
                output[pid, wk] = entry
            break
    return output

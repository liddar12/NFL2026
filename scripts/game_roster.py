"""Pregame context. A chart can name a listed QB without proving who starts."""
from datetime import timedelta

from scripts import availability, build_weekly
from scripts.harness.snapshot import utc_time


def quarterback_context(week, season, chart, report, checked):
    if (not chart or chart.get("season") != season or not report or not utc_time(checked)
            or report.get("week") != week or report.get("season") != season):
        return {}
    state = build_weekly.injury_source_state(report, checked, week)
    if not state["verified"]:
        return {}
    stamps = [utc_time(state[k]) for k in ("source_updated_utc", "received_utc")]
    if not all(stamps) or max(stamps) > utc_time(checked):
        return {}
    stamp = min(stamps)
    end = stamp + timedelta(hours=state["max_age_hours"])
    candidates = []
    for team, group in chart.get("teams", {}).items():
        if not isinstance(group, dict):
            continue
        at = utc_time(group.get("snapshot"))
        if not at or not at <= utc_time(checked) < at + timedelta(days=7):
            continue
        first = [p for p in group.get("QB", []) if isinstance(p, dict) and p.get("rank") == 1]
        if len(first) != 1:
            continue
        player = first[0]
        eid, invalid = availability._report_identity(player, projection=True)
        if invalid or not eid or not isinstance(player.get("name"), str) or not player["name"].strip():
            continue
        candidates.append(dict(player, team=team, gsis_id="espn-" + eid,
                               snapshot=group["snapshot"]))
    scope, trusted = availability.quarantine_inputs(candidates, report)
    resolved = availability.resolve_report(candidates, trusted)
    out = {}
    for p in candidates:
        pid, team = p["gsis_id"], p["team"]
        if (pid in scope["players"] or pid in resolved["refusals"]
                or sum(c["gsis_id"] == pid for c in candidates) != 1):
            continue
        # An absent report entry is not proof the player is active.
        rows = [r for r in resolved["rows"].get(pid, []) if r.get("team") == team]
        status = (resolved["views"].get(pid) or {}).get("availability") if rows else None
        out[team] = {"name": p["name"], "team": team, "snapshot": p["snapshot"],
                     "report_utc": state["source_updated_utc"], "status": status or "NOT_LISTED",
                     "expires_utc": min(end, utc_time(p["snapshot"]) + timedelta(days=7)).isoformat()}
    return out

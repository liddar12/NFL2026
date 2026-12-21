"""Cross-check live offers against the season roster without changing forecasts.

An injury feed can omit long-term reserves entirely. A roster restriction can
withhold an offer. No roster entry, including ACT, can overrule an injury, a
depth-chart exclusion or a posted inactive designation.
"""
from collections import defaultdict

from scripts.scrape.renames import normalize_team


def _integer(v):
    try:
        return int(str(v).strip())
    except (TypeError, ValueError):
        return None


def _key(value):
    eid = str(value or "").strip().removesuffix(".0")
    return "espn-" + eid if eid.isascii() and eid.isdigit() and int(eid) > 0 else None


def capture(rows, projections, season, week, fetched):
    """Small replayable evidence set. Preserve conflicts, never join by name."""
    by_id = defaultdict(list)
    wanted = {p["gsis_id"] for p in projections}
    for row in rows:
        pid = _key(row.get("espn_id"))
        if pid not in wanted or _integer(row.get("season")) != season:
            continue
        if row.get("game_type") not in ("REG", None, ""):
            continue
        evidence = dict(week=_integer(row.get("week")), team=normalize_team(row.get("team")),
                        position=str(row.get("position") or "").strip().upper(),
                        status=str(row.get("status") or "").strip().upper(),
                        gsis_id=str(row.get("gsis_id") or "").strip())
        if evidence not in by_id[pid]:
            by_id[pid].append(evidence)
    return dict(season=season, week=week, fetched_utc=fetched, records=dict(by_id))


def restraint(player, receipt):
    entries = receipt["records"].get(player["gsis_id"], [])
    if not entries:
        return "roster_unverified"
    if len(entries) != 1:
        return "roster_conflict"
    entry = entries[0]
    week = entry["week"]
    if not week or week > receipt["week"] or not entry["gsis_id"]:
        return "roster_unverified"
    if (entry["team"] != player.get("team") or
            player.get("nflverse_id") and entry["gsis_id"] != player["nflverse_id"]):
        return "roster_conflict"
    position = entry["position"]
    if {"FB": "RB", "HB": "RB"}.get(position, position) != player.get("position"):
        return "roster_conflict"
    status = entry["status"]
    # Reserve, cut and development status persist until a newer roster
    # transaction. A one-game inactive label cannot roll into another week.
    if status == "RES":
        return "reserve"
    if status == "CUT":
        return "released"
    if status == "DEV":
        return "development"
    if status == "INA" and week == receipt["week"]:
        return "inactive"
    if week < receipt["week"] - 1 or status not in ("ACT", "INA"):
        return "roster_unverified"
    return None


def hold(player, receipt):
    detail = restraint(player, receipt)
    if detail:
        # The release identifies an event week, not a provider timestamp.
        return {"eligible": False, "reason": "roster_hold", "detail": detail,
                "week": receipt["week"], "source": "nflverse_roster",
                "source_updated_utc": None}
    return None


def apply(weekly, projections, rows, fetched):
    """A refusal must reach every consumer of playable_this_week before pricing."""
    meta = weekly["model"]["this_week"]
    wk = meta["wk"]
    skipped = set(meta["skipped_final_teams"])
    live = {p["gsis_id"]: p for p in projections if p.get("team") not in skipped}
    receipt = capture(rows, live.values(), weekly["season"], wk, fetched)
    weekly["model"]["roster_source"] = receipt
    count = 0
    for row in weekly["players"]:
        if (row.get("eligibility") or {}).get("source") == "nflverse_roster":
            del row["eligibility"]
        p = live.get(row["gsis_id"])
        if not p or row.get("eligibility") or (row.get("this_week") or {}).get("playable") is False:
            continue
        if not any(w["wk"] == wk and not w.get("bye") for w in row["weeks"]):
            continue
        refusal = hold(p, receipt)
        if refusal:
            row["eligibility"] = refusal
            count += 1
    return count

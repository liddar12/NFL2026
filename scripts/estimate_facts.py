"""Match locked player forecasts to one verified event and measurement."""
from collections import Counter
import math

from scripts.harness.snapshot import utc_time
from scripts.player_outcomes import event_reason, game_for, offensive_rows, player_event_facts
from scripts.resolve_estimates import POSITIONS, _POS_ALIAS, _week, norm_name, ppr_points
from scripts.scrape.renames import normalize_team


def index_stats(rows):
    """Retain every row, including conflicting player and position evidence."""
    by_id, by_name = {}, {}
    for row in rows or []:
        wk = _week(row)
        if not wk or (row.get("season_type") or "REG") != "REG":
            continue
        pid = row.get("player_id")
        if pid:
            by_id.setdefault((wk, pid), []).append(row)
        name = norm_name(row.get("player_display_name") or row.get("player_name"))
        pos = (row.get("position") or "").upper()
        pos = _POS_ALIAS.get(pos, pos)
        if name and pos in POSITIONS:
            by_name.setdefault((wk, name, pos), []).append(row)
    return by_id, by_name


def stat_match(pid, identity, week, by_id, by_name, id_map):
    """Use names only if no stable mapping exists and team and position agree."""
    ids = id_map.get(pid, set())
    if pid.startswith("00-"):
        ids = ids | {pid}
    if len(ids) > 1:
        return None, "identity_conflict"
    pos = identity.get("position")
    names = by_name.get((week, norm_name(identity.get("name")), pos), ())
    if ids:
        matches = by_id.get((week, next(iter(ids))), ())
        if not matches and names:
            return None, "identity_conflict"
    else:
        matches = names
    if len(matches) > 1:
        return None, "ambiguous"
    if not matches:
        return None, "no_stat_line"
    stat = matches[0]
    if stat.get("_two_way") and not ids:
        return None, "identity_unverified"
    if stat.get("_role_error"):
        return None, stat["_role_error"]
    actual_pos = (stat.get("position") or "").upper()
    if _POS_ALIAS.get(actual_pos, actual_pos) != pos:
        return None, "position_conflict"
    team = normalize_team(stat.get("team") or stat.get("recent_team"))
    if not ids and team and team != normalize_team(identity.get("team")):
        return None, "identity_unverified_team_change"
    return stat, None


def stat_event(stat, game):
    if not game or not game.get("final"):
        return "no_final"
    if not stat.get("game_id") or str(stat.get("season", game["season"])) != str(game["season"]):
        return "source_game_invalid"
    return event_reason({"team": stat.get("team") or stat.get("recent_team"),
                         "opponent": stat.get("opponent_team"),
                         "source_game_id": stat["game_id"]}, game)


def resolve_events(ledger, rows, context, histories, snaps, schedule, *, weeks=None):
    """A bye, missing feed, conflicting player or late estimate is never a DNP.

    The caller chooses completed weeks for scoring. The review can separately
    request only the confirmed finals of a partially completed week.
    """
    index = index_stats(offensive_rows(rows, context, snaps))
    ids = context["ids"]["espn"]
    kickoffs = {str(g["game_id"]): utc_time(g.get("kickoff_utc")) for g in schedule["games"]}
    seen = {pid for wk, pid in index[0]}
    counts = Counter(wk for wk, _, _ in index[1])
    events = {}
    for game in context["games"].values():
        if game:
            for team in (game["home"], game["away"]):
                key = game["week"], team
                events[key] = None if key in events else game
    published = set()
    for row in rows:
        team = normalize_team(row.get("team") or row.get("recent_team"))
        wk = _week(row)
        event = events.get((wk, team))
        if (row.get("season_type") or "REG") == "REG" and not stat_event(row, event):
            published.add((wk, team, event["game_id"]))
    resolved, unmatched, refused = [], [], Counter()
    for pid, p in sorted(ledger.get("players", {}).items()):
        joined = False
        attempted = False
        for key, lock in p.get("locked", {}).items():
            wk = int(key)
            if (weeks is not None and wk not in weeks) or wk not in counts:
                continue
            original = histories.get((pid, wk), {})
            if original.get("withheld"):
                refused[original["withheld"]] += 1
                continue
            attempted = True
            team = normalize_team(lock.get("team") or original.get("team"))
            pos = lock.get("position") or original.get("position") or p.get("position")
            identity = {"name": original.get("name") or p.get("name"), "position": pos,
                        "team": team or p.get("team"), "gsis_id": pid}
            stat, error = stat_match(pid, identity, wk, *index, ids)
            if error and error != "no_stat_line":
                refused[error] += 1
                continue
            if not team and stat:
                team = normalize_team(stat.get("team") or stat.get("recent_team"))
            game = game_for({"team": team}, wk, context)
            if not game or not game["final"]:
                refused["no_final_fixture"] += 1
                continue
            stamp, start = utc_time(lock.get("as_of_utc")), kickoffs.get(game["game_id"])
            if not stamp or not start or stamp >= start:
                refused["late_or_unverified_estimate"] += 1
                continue
            dnp = False
            if stat:
                error = stat_event(stat, game)
                if error or normalize_team(stat.get("team") or stat.get("recent_team")) != team:
                    refused[error or "player_team_mismatch"] += 1
                    continue
                try:
                    value = ppr_points(stat)
                except (ValueError, TypeError, OverflowError):
                    value = None
                if value is None or not math.isfinite(value):
                    refused["missing_stat_value"] += 1
                    continue
            else:
                # Absence alone proves nothing. Require an identified player
                # who joined the season, a complete event and both snap sheets.
                mapped = ids.get(pid, set()) | ({pid} if pid.startswith("00-") else set())
                if len(mapped) != 1 or not mapped <= seen:
                    refused["identity_unverified"] += 1
                    continue
                if not all((wk, side, game["game_id"]) in published for side in (game["home"], game["away"])):
                    refused["incomplete_event_stats"] += 1
                    continue
                fact = player_event_facts(identity, wk, [], None, (snaps or {}).get(wk),
                                          context, require_stable_id=True)
                if fact.get("y") is None:
                    refused[fact.get("reason", "no_stat_line")] += 1
                    continue
                dnp = fact["y"] == "dnp"
                value = 0.0
            joined = True
            score = {k: lock[k] for k in ("baseline", "shipped", "candidate", "low", "high", "signals")}
            score.update(gsis_id=pid, week=wk, team=team, game_id=game["game_id"], position=pos,
                         gated=float(lock.get("gated", lock["shipped"])), actual=value)
            if dnp:
                score["dnp"] = True
            resolved.append(score)
        if attempted and not joined:
            unmatched.append({"gsis_id": pid, **{k: p.get(k, "") for k in ("name", "team", "position")}})
    return resolved, unmatched, dict(counts), dict(sorted(refused.items()))

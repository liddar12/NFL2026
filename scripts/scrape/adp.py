"""ADP (average draft position) from FantasyFootballCalculator — keyless.

ADP is DRAFTER consensus (the market of fantasy humans), not sportsbook data.
POLICY BOUNDARY: it is used ONLY to (a) model the simulated opponents in the
draft simulator (real leagues draft near ADP — beating them is the benchmark)
and (b) flag value-vs-ADP in the UI. It is NEVER blended into projections,
weights, or game probabilities — same independence discipline as the market
scoreboard, and the validator's day-zero/market pins are untouched by it.

Endpoint: https://fantasyfootballcalculator.com/api/v1/adp/ppr?teams=N&year=Y
(free, keyless, JSON). Loud on non-200 / empty payloads; if the fetch fails,
the builder retains the last ADP rank board and timestamp but strips auction
quotes that cannot be verified on this run (the cron retries daily).
"""

import datetime as dt
import json
import math
import urllib.parse
import urllib.request

BASE = "https://fantasyfootballcalculator.com/api/v1/adp"
USER_AGENT = "nfl2026-tracker/1.0 (personal-project)"
_HTTP_TIMEOUT = 20


class AdpError(RuntimeError):
    """Loud failure: transport error, non-JSON, or a structurally empty payload."""


def fetch_adp(year, fmt="ppr", teams=12):
    """Raw ADP rows: list[{name, position, team, adp, adp_formatted, ...}].

    Loud when the API returns no players — an empty consensus is an outage,
    not "nobody drafts".
    """
    url = f"{BASE}/{fmt}?" + urllib.parse.urlencode({"teams": teams, "year": year})
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=_HTTP_TIMEOUT) as resp:
            data = json.load(resp)
    except Exception as exc:  # noqa: BLE001 — surfaced as one loud typed error
        raise AdpError(f"ADP GET {url} failed: {exc}") from exc
    players = data.get("players") or []
    if len(players) < 100:
        raise AdpError(f"ADP {fmt}/{teams}/{year} returned {len(players)} players "
                       f"(< 100) — outage or a bad query, not a thin consensus.")
    return players


def norm_name(name):
    """Join key: lowercase letters/spaces, suffixes dropped ("A.J. Brown Jr.")."""
    s = "".join(c for c in str(name or "").lower() if c.isalpha() or c == " ")
    parts = [p for p in s.split() if p not in ("jr", "sr", "ii", "iii", "iv", "v")]
    return " ".join(parts)


def join_to_pool(adp_rows, projection_players):
    """Attach our gsis_id to ADP rows by (normalized name, position family).

    Returns (rows, join_rate): rows are
    {name, position, team, adp, gsis_id|None} sorted by adp asc. Unjoined rows
    are KEPT (the simulator needs the full market board — a rookie we don't
    project still gets drafted by opponents) but carry gsis_id None. Pure.
    """
    ours = {}
    for p in projection_players:
        key = (norm_name(p["name"]), str(p["position"]).upper())
        ours.setdefault(key, str(p["gsis_id"]))
    out, joined = [], 0
    for r in adp_rows:
        pos = str(r.get("position") or "").upper()
        if pos not in ("QB", "RB", "WR", "TE"):
            continue  # K/DST not modeled or rostered — the sim skips them too
        gid = ours.get((norm_name(r.get("name")), pos))
        if gid is not None:
            joined += 1
        out.append({
            "name": r.get("name"),
            "position": pos,
            "team": r.get("team"),
            "adp": float(r.get("adp") or 0.0),
            "gsis_id": gid,
        })
    out.sort(key=lambda x: (x["adp"], x["name"] or ""))
    join_rate = round(joined / len(out), 3) if out else 0.0
    return out, join_rate


AUCTION_SOURCE = "espn kona ownership.auctionValueAverage"
AUCTION_MIN_PRICED = 100


def attach_auction_market(adp_rows, season, fetch_prices, *, budget=None):
    """Join a fresh market ONLY onto the ADP display board.

    Reject insufficient coverage before publishing any quote. Return copies of
    ADP rows plus explicit availability metadata; never retain old auction
    prices on failure or invent a price/budget from ADP or projections. Only
    the caller with verified board denomination should pass a budget.
    """
    from .espn_players import AuctionCoverageError

    clean = [{k: v for k, v in r.items() if k != "auction_value"} for r in adp_rows]
    reason = None
    try:
        quotes = fetch_prices(season)
        by_gid, by_name = {}, {}
        for r in quotes:
            val = r["auction_value"]
            gid = f"espn-{r['espn_id']}"
            if (not isinstance(val, (int, float)) or isinstance(val, bool)
                    or not math.isfinite(val) or val <= 0 or gid in by_gid):
                raise AdpError("invalid auction quote or duplicate ID")
            by_gid[gid] = val
            key = (norm_name(r["name"]), r["position"])
            # An ambiguous name/position is not a verified player identity.
            by_name[key] = gid if key not in by_name else None
        if len(by_gid) < AUCTION_MIN_PRICED:
            reason = "insufficient_source_coverage"
        else:
            priced = []
            used = set()
            for r in clean:
                gid = r.get("gsis_id")
                if isinstance(gid, str) and gid.startswith("espn-"):
                    # A canonical ESPN identity outranks name similarity: no
                    # price from another ESPN identity if this one is absent.
                    match = gid if gid in by_gid else None
                else:
                    match = by_name.get((norm_name(r["name"]), r["position"]))
                if match is not None and match in used:
                    reason = "ambiguous_join"
                    break
                if match is not None:
                    used.add(match)
                priced.append({**r, "auction_value": by_gid.get(match)})
            hit = len(used)
            if reason == "ambiguous_join":
                pass  # Do not publish ambiguous or duplicate quote coverage.
            elif hit < AUCTION_MIN_PRICED:
                reason = "insufficient_join_coverage"
            else:
                if budget is not None and (type(budget) is not int or budget <= 0):
                    raise AdpError("invalid auction board denomination")
                return priced, {
                    "auction_source": AUCTION_SOURCE,
                    "auction_budget": budget,
                    "auction_join_rate": round(hit / len(clean), 3),
                    "auction_status": "priced",
                    "auction_reason": "budget_unknown" if budget is None else None,
                    "auction_season": season,
                }
    except AuctionCoverageError:
        reason = "insufficient_source_coverage"
    except Exception:  # feed failure: never expose unverified quote values
        reason = "source_error"
    return clean, unavailable_auction(season, reason)


def unavailable_auction(season, reason):
    return {
        "auction_source": None,
        "auction_budget": None,
        "auction_join_rate": None,
        "auction_status": "unavailable",
        "auction_reason": reason,
        "auction_season": season,
    }

def auction_feed_record(rows, metadata, now, previous_success=None):
    """Independent health for the auction board, including last real success."""
    count = sum(r.get("auction_value") is not None for r in rows)
    priced = metadata["auction_status"] == "priced"
    record = {
        "rows": count,
        "age_hours": 0.0 if priced else 999.0,
        "last_success_utc": now if priced else None,
        "status": "ok" if priced and metadata["auction_budget"] is not None else "degraded",
    }
    if not priced and previous_success:
        try:
            asof = dt.datetime.fromisoformat(now.replace("Z", "+00:00"))
            previous = dt.datetime.fromisoformat(previous_success.replace("Z", "+00:00"))
            age = (asof - previous).total_seconds() / 3600
            if age >= 0:
                record.update(last_success_utc=previous_success, age_hours=round(age, 1))
        except (TypeError, ValueError, AttributeError):
            pass  # absent/unparseable prior timestamp is not a success
    if metadata["auction_reason"]:
        record["note"] = metadata["auction_reason"]
    return record

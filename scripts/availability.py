"""ONE canonical player-availability vocabulary for every feed and every consumer.

Rel17. Before this module the pipeline had three private, disagreeing vocabularies:
ESPN's site-API strings ("Active", "Injured Reserve", "Suspension"), ESPN's fantasy-API
strings ("injury_reserve", "day_to_day"), and nflverse's report statuses
("Out"/"Doubtful"/"Questionable") -- and the one consumer that mattered,
`build_weekly.INJURY_MULT`, silently multiplied everything it did not recognise by 1.0.
That is how 11 players who cannot take a snap in 2026 projected as fully healthy.

  ACTIVE  QUESTIONABLE  DOUBTFUL  OUT  IR  PUP  NFI  SUSPENDED  RETIRED

TWO MECHANIC CLASSES, deliberately separated -- conflating them was the defect:

  week   QUESTIONABLE / DOUBTFUL / OUT
         Short-term news. Shapes the near-term weeks and RENORMALIZES, so the season
         total is preserved exactly. This is the pre-Rel17 behaviour and it is CORRECT
         for its case: a questionable player is still going to play ~17 games.

  season IR / PUP / NFI / SUSPENDED / RETIRED, or ANY code carrying an unambiguous parsed
         duration. Long-term absence. The blocked weeks are zeroed and EXCLUDED from
         the renormalization, so the season total ACTUALLY DROPS. A player who will
         not play again this year must not carry 100% of his season points.

CLASS IS DATA, NOT A LOOKUP. An ESPN `Out` whose own report text says season-ending is
promoted to the season class -- that is not hypothetical, it fires on three real rows
in today's feed (ATL DeAngelo Malone, NO Keeshawn Silver, TB Chase Lucas).

`normalize_status` returns None for a spelling it does not know. NONE MEANS WE DO NOT
KNOW; callers MUST NOT read it as ACTIVE. Loudness is split on purpose:

  * LOUD at the scraper boundary -- strict callers raise FeedError on an unmapped
    value. The production document mode quarantines that row and preserves its raw
    identity/status; valid rows continue and the affected player is not offered.
  * LOUD at the gate -- tests/smoke.sh asserts every status in the committed
    data/injuries.json normalizes. This is the single check that stops the bug class.
  * GRACEFUL in the consumer -- `build_weekly` is graceful BY CONTRACT (a missing
    injuries feed means "shape nothing", never "everyone is healthy"), so None there
    means no shaping AND no medical unavailability. Source uncertainty separately
    refuses recommendations through eligibility; it is never treated as ACTIVE.

Stdlib only, pure, no I/O, no network. `--selftest`.
"""

import os
import re
import sys

_THIS = os.path.dirname(os.path.abspath(__file__))
_ROOT = os.path.abspath(os.path.join(_THIS, ".."))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from scripts.injury_duration import parse_duration  # noqa: E402

VOCAB_VERSION = 2

ACTIVE, QUESTIONABLE, DOUBTFUL, OUT, IR, PUP, NFI, SUSPENDED, RETIRED = (
    "ACTIVE", "QUESTIONABLE", "DOUBTFUL", "OUT", "IR", "PUP", "NFI", "SUSPENDED", "RETIRED")
CODES = (ACTIVE, QUESTIONABLE, DOUBTFUL, OUT, IR, PUP, NFI, SUSPENDED, RETIRED)

WEEK_CLASS = frozenset({QUESTIONABLE, DOUBTFUL, OUT})
SEASON_CLASS = frozenset({IR, PUP, NFI, SUSPENDED, RETIRED})

# The NFL's own floor, applied as a FLOOR and never as a measurement: a player placed
# on in-season injured reserve must miss at least four games before he is eligible to
# return, and regular-season PUP/NFI likewise requires missing the first four. It is an
# external, documented league rule -- so a row that falls to it is stamped
# confidence="rule" and the UI says "at least 4", never "4".
#
# SUSPENDED has no such rule minimum, so a suspension of unstated length blocks NOTHING
# and is flagged only. Honest data beats a convenient guess.
MIN_WEEKS_OUT = 4

# Severity, worst last. Used when one player carries several report rows.
_SEVERITY = {ACTIVE: 0, QUESTIONABLE: 1, DOUBTFUL: 2, OUT: 3,
             SUSPENDED: 4, NFI: 5, PUP: 6, IR: 7, RETIRED: 8}

# Keys are lower-cased and whitespace-collapsed. Every spelling below is either
# OBSERVED in a real feed or is that feed's documented value.
_MAP = {
    # --- espn_injuries (ESPN site API -> data/injuries.json). The first five are the
    #     only spellings present in today's 800 rows; PUP/NFI are ESPN's documented
    #     designations, mapped and ready but so far unfired.
    "active": ACTIVE,
    "questionable": QUESTIONABLE,
    "doubtful": DOUBTFUL,
    "out": OUT,
    "injured reserve": IR,
    "suspension": SUSPENDED,
    # R125 / week-6 integration -- ESPN's reserve/retired list, first OBSERVED
    #     2026-10-11 (PHI Lane Johnson). Unmapped, it froze data/injuries.json at
    #     2026-10-11T20:10Z (every run refused all 800 rows). R125 shipped it as IR
    #     to unfreeze the feed; RETIRED supersedes that: nonplayable season class, no
    #     invented IR recovery period, never an injury-training label.
    "reserve-ret": RETIRED,
    "retired": RETIRED,
    "physically unable to perform": PUP,
    "non-football injury": NFI,
    # --- espn_kona (fantasy API -> espn_players.injury_status, already lower-cased)
    "injury_reserve": IR,
    "day_to_day": QUESTIONABLE,
    "probable": ACTIVE,
    # --- nflverse injuries release (report_status) emits Out/Doubtful/Questionable
    #     only -- already covered above.
    # --- forward-compatible short spellings
    "ir": IR,
    "pup": PUP,
    "nfi": NFI,
    "suspended": SUSPENDED,
}


def normalize_status(raw):
    """Canonical code for a raw feed status, or None when the spelling is unknown.

    None means WE DO NOT KNOW. It is NOT ACTIVE and must never be treated as such.
    """
    if raw is None:
        return None
    key = " ".join(str(raw).strip().lower().split())
    if not key:
        return None
    if key in CODES or key.upper() in CODES:
        return key.upper()
    return _MAP.get(key)


def status_class(code):
    """'week' | 'season' | None for a canonical code (ACTIVE is a no-op -> None)."""
    if code in SEASON_CLASS:
        return "season"
    if code in WEEK_CLASS:
        return "week"
    return None


# R77 -- THE THIS-WEEK GATE. "Will he play this week?" is a first-class fact, and
# this is its ONE definition. A status in NOT_PLAYABLE means the player takes no
# snap in the current week: his week row is zeroed, no prop leg is priced on him,
# and no parlay may carry him. QUESTIONABLE is deliberately NOT here (owner rule,
# 2026-09-17: "Q priced + labelled, D excluded") -- a game-time decision is priced
# and shown with its chip, a Doubtful is treated as sitting. ACTIVE and None
# (unknown) are playable: unknown is not evidence of absence any more than it is
# evidence of health, and a WRONG zero is worse than a missed one.
NOT_PLAYABLE = frozenset({DOUBTFUL, OUT, IR, PUP, NFI, SUSPENDED, RETIRED})


def status_playable(code):
    """True unless the canonical code says he does not play this week."""
    return code not in NOT_PLAYABLE


def norm_name(name):
    """Casefold + strip periods so 'A.J. Brown' joins 'AJ Brown'.

    Identical semantics to build_weekly._norm_name, which imports this so the join key
    has exactly one definition.
    """
    return " ".join(str(name or "").replace(".", "").lower().split())


def _espn_id(record):
    """Canonical ESPN identity, without treating a display name as an ID."""
    pid = str(record.get("gsis_id") or "")
    return pid[5:] if pid.startswith("espn-") else str(
        record.get("athlete_id") or record.get("espn_id") or "")


def quarantine_scope(records, quarantine):
    """Resolve unknown statuses to the smallest defensible recommendation scope.

    IDs win even when names/teams disagree. Without an ID, an exact team/name
    match wins, then an unambiguous name-only mover match. Ambiguous names do
    not identify a player: all possible matches are withheld explicitly. A
    team-only row affects that team, not the league; only a row with no usable
    identity or team makes the entire source unverified.
    """
    players, teams, unidentified = {}, set(), False
    records = list(records or [])
    for row in quarantine or []:
        eid = str(row.get("athlete_id") or "")
        name, team = norm_name(row.get("player")), row.get("team")
        if eid:
            matches = [p for p in records if _espn_id(p) == eid]
            detail = "quarantined_status"
        elif name:
            named = [p for p in records if norm_name(p.get("name")) == name]
            exact = [p for p in named if team and p.get("team") == team]
            matches = exact or named
            # Repeated report rows for one athlete are not distinct identities.
            identities = {_espn_id(p) or (p.get("team"), norm_name(p.get("name")))
                          for p in matches}
            detail = "quarantined_status" if len(identities) <= 1 else "ambiguous_quarantine"
        elif team:
            teams.add(team)
            matches = [p for p in records if p.get("team") == team]
            detail = "quarantined_team"
        else:
            unidentified = True
            matches = []
            detail = "unidentified_quarantine"
        for p in matches:
            # Team-level uncertainty dominates a row-level explanation, independent
            # of source ordering. No medical status or projection is fabricated.
            pid = p.get("gsis_id")
            if pid is not None and players.get(pid) != "quarantined_team":
                players[pid] = detail
    return {"players": players, "teams": teams, "unidentified": unidentified}


def quarantine_inputs(records, document):
    """Return (scope, trustworthy rows) for this exact consumer pool.

    Record-level exclusions are also required: a second, understood name-only
    row must not reintroduce an OUT/IR discount for an ID-quarantined athlete.
    The caller retains the full pool for duplicate-name guards when applying
    the remaining report; it skips scoped records rather than shrinking the pool.
    """
    document = document or {}
    quarantine = document.get("quarantine") or []
    scope = quarantine_scope(records, quarantine)
    rows = document.get("injuries") or []
    report_records = [dict(row, gsis_id="report:%s" % i, name=row.get("player"))
                      for i, row in enumerate(rows)]
    report_scope = quarantine_scope(report_records, quarantine)
    # A canonical-ID quarantine can coexist with an older valid row that lost
    # its ID. Resolve that row against the full pool, not the quarantined subset:
    # otherwise filtering would turn a namesake into a false unique match.
    for i, row in enumerate(rows):
        if row.get("athlete_id"):
            continue
        name = norm_name(row.get("player"))
        named = [p for p in records if norm_name(p.get("name")) == name]
        exact = [p for p in named if row.get("team") and p.get("team") == row.get("team")]
        matches = exact or named
        if matches and all(p.get("gsis_id") in scope["players"] for p in matches):
            report_scope["players"]["report:%s" % i] = "quarantined_status"
    filtered = [] if scope["unidentified"] else [
        row for i, row in enumerate(rows)
        if "report:%s" % i not in report_scope["players"]]
    return scope, filtered


def enrich(row):
    """One data/injuries.json row -> the same row plus the Rel17 availability fields.

    `status` is carried through BYTE-IDENTICALLY on purpose: injuries.json records what
    the report SAID, and build_weekly.INJURY_MULT's three verbatim keys (and the test
    that locks that table exactly) must survive untouched. The canonical reading rides
    alongside it in `availability`.

    `confidence` here is "explicit" or None ONLY. The MIN_WEEKS_OUT floor is applied by
    build_weekly, not by the feed, because how many weeks it blocks depends on the
    schedule -- so the "rule" confidence surfaces on player_weekly.json. injuries.json
    records what the report said; player_weekly.json records what we did about it.
    """
    code = normalize_status(row.get("status"))
    cls = status_class(code)
    # Retirement is a distinct nonplayable status. Do not reinterpret commentary
    # as an injury duration or invent the IR four-game minimum for it.
    dur = None if code == RETIRED else parse_duration(row.get("detail"), status=code)
    if dur and cls != "season":
        # PROMOTION: an OUT whose own text states a season-ending or N-week absence is
        # a long-term absence wearing a short-term label. Fires on 3 real rows today.
        cls = "season"
    return {
        "team": row.get("team"),
        "player": row.get("player"),
        "status": row.get("status"),
        "availability": code,
        "availability_class": cls,
        "weeks_out": dur["weeks_out"] if dur else None,
        "out_for_season": bool(dur["out_for_season"]) if dur else False,
        "confidence": dur["confidence"] if dur else None,
        "evidence": dur["evidence"] if dur else None,
        "detail": row.get("detail"),
    }


def counts(rows):
    """{canonical code: n} over enriched-or-raw rows, in CODES order. Unmapped rows
    are counted under the key "UNMAPPED" so a drift is visible in the document, never
    silently folded into ACTIVE."""
    tally = {}
    for row in rows or []:
        code = row.get("availability") if "availability" in row else \
            normalize_status(row.get("status"))
        tally[code or "UNMAPPED"] = tally.get(code or "UNMAPPED", 0) + 1
    ordered = {c: tally[c] for c in CODES if c in tally}
    if "UNMAPPED" in tally:
        ordered["UNMAPPED"] = tally["UNMAPPED"]
    return ordered


def enrich_document(doc):
    """A whole data/injuries.json document -> the Rel17 shape. Pure, offline.

    Key order matches the contract: updated_utc, source, vocab_version, counts,
    injuries.
    """
    rows = [enrich(r) for r in (doc.get("injuries") or [])]
    return {
        "updated_utc": doc.get("updated_utc"),
        "source": doc.get("source"),
        "vocab_version": VOCAB_VERSION,
        "counts": counts(rows),
        "injuries": rows,
    }


def _avail_fields(row):
    """The availability view of a row, enriching on the fly if the file predates it.

    A row that already carries the fields is TRUSTED (the file is the record); a row
    that does not is enriched deterministically, so build_weekly keeps working against
    an injuries.json written by an older pipeline.
    """
    return row if "availability" in row else enrich(row)


def _worse(a, b):
    """The worse of two availability views. out_for_season beats any count; then the
    larger weeks_out; then the more severe status."""
    if a is None:
        return b
    for x, y in ((a, b), (b, a)):
        if x["out_for_season"] and not y["out_for_season"]:
            return x
    ax, bx = a.get("weeks_out") or 0, b.get("weeks_out") or 0
    if ax != bx:
        return a if ax > bx else b
    return a if _SEVERITY.get(a["availability"], -1) >= \
        _SEVERITY.get(b["availability"], -1) else b


def index_report(injuries):
    """{(team, norm_name(player)): availability view} over injury rows.

    Rows whose status does not normalize are DROPPED -- unknown is not a discount, and
    the loud complaint about the drift belongs at the scraper and at the gate, not in a
    silent consumer. On duplicate rows the WORST wins.
    """
    out = {}
    for row in injuries or []:
        view = _avail_fields(row)
        if not view.get("availability"):
            continue
        key = (view.get("team"), norm_name(view.get("player")))
        out[key] = _worse(out.get(key), view)
    return out


def index_report_by_name(injuries):
    """{norm_name(player): availability view} for report names on exactly ONE team.

    THE OFFSEASON JOIN GAP (found live, five days before the owner's draft).
    Every consumer joins on (team, norm_name) -- and every August that key quietly
    breaks for exactly the players a drafter most needs to see: ESPN's injury
    report carries a player's CURRENT team while the projection pool's `team`
    column is built from last season's stats. Measured on prod 2026-08-15:
    Mike Evans (pool TB, report SF), Christian Kirk (pool HOU, report SF) and
    Darren Waller (pool MIA, report CAR) were all Questionable in a fresh
    injuries.json and all rendered as healthy -- while 10 of 13 hurt pool players,
    the ones who had not changed teams, mapped fine. A join that only fails for
    movers is invisible in-season and worst at draft time.

    So: a NAME-ONLY fallback, defined once here and used by every consumer after
    its (team, name) lookup misses. Safe by construction on the report side -- a
    name appearing on MORE THAN ONE team in the report is excluded as ambiguous
    (same-team duplicate rows still _worse-merge exactly as index_report does).
    The pool side's duplicate-name guard is dup_names() below, applied by each
    consumer, because only the consumer can see its own pool.
    """
    views = {}
    teams = {}
    for row in injuries or []:
        view = _avail_fields(row)
        if not view.get("availability"):
            continue
        n = norm_name(view.get("player"))
        teams.setdefault(n, set()).add(view.get("team"))
        views[n] = _worse(views.get(n), view)
    return {n: v for n, v in views.items() if len(teams[n]) == 1}


def dup_names(rows):
    """Normalized names appearing MORE THAN ONCE among `rows` ({name: ...} dicts).

    The consumer-side half of the fallback guard: a pool carrying two players who
    normalize to the same name must not let either take a name-only report row --
    one of the two would be wrongly stamped, and a WRONG injury is worse than a
    missed one.
    """
    seen = set()
    dups = set()
    for r in rows or []:
        n = norm_name(r.get("name") if isinstance(r, dict) else r)
        if n in seen:
            dups.add(n)
        seen.add(n)
    return dups


def lookup_report(index, by_name, team, name, ambiguous=frozenset()):
    """One report view for one pool player: exact (team, name), else unique name.

    `ambiguous` is the consumer's dup_names() set; a pool-duplicated name never
    falls back. This is THE join -- consumers call this instead of re-deciding
    the fallback rules independently.
    """
    n = norm_name(name)
    view = index.get((team, n))
    if view is not None:
        return view
    if n in ambiguous:
        return None
    return by_name.get(n)


def _report_identifiers(row, projection=False):
    """Exact ESPN identity; a display name is never an identifier/crosswalk."""
    values = []
    gid = row.get("gsis_id") if projection else None
    if isinstance(gid, str) and gid.startswith("espn-"):
        values.append(gid[5:])
    values.extend(row.get(k) for k in ("athlete_id", "espn_id")
                  if row.get(k) not in (None, ""))
    ids, invalid = set(), False
    for value in values:
        if type(value) is int and value >= 0:
            value = str(value)
        if type(value) is not str or re.fullmatch(r"[0-9]+", value) is None:
            invalid = True
            continue
        ids.add(value)
    return ids, invalid or len(ids) > 1


def _report_identity(row, projection=False):
    ids, invalid = _report_identifiers(row, projection)
    return (next(iter(ids)) if len(ids) == 1 else None), invalid


def match_depth_row(player, rows, normalize=norm_name):
    """Match within one team's chart only. Never rescue conflicting IDs by name."""
    def ids(row):
        eid, invalid = _report_identity(row, projection=True)
        gid = row.get("gsis_id")
        if isinstance(gid, str) and gid.startswith("espn-"):
            gid = None
        return eid, gid, invalid

    eid, gid, bad = ids(player)
    if bad:
        return None
    key = normalize(player.get("name") or player.get("player"))
    hits, candidates = [], []
    for row in rows:
        row_eid, row_gid, invalid = ids(row)
        common = [(a, b) for a, b in ((eid, row_eid), (gid, row_gid)) if a and b]
        if common and any(a == b for a, b in common):
            if invalid or not all(a == b for a, b in common):
                return None
            hits.append(row)
        elif key and normalize(row.get("name")) == key:
            # A same-name row with an incompatible ID also prevents a fuzzy
            # join to a second same-name row which has no ID.
            candidates.append(None if invalid or common else row)
    matches = hits or candidates
    return matches[0] if len(matches) == 1 else None


def resolve_report(records, injuries):
    """ID-first report binding for current producer consumers, without mutation.

    A comparable explicit ID always wins over a name. Equal IDs still require
    an agreeing team before a medical consequence; conflicts withhold only the
    affected identity. Legacy name joins remain possible only when one side has
    no ESPN authority, and never borrow a different explicit ID. Refusals are
    source uncertainty, not OUT/ACTIVE or a zero projection.
    """
    records, injuries = list(records or []), list(injuries or [])
    views, matched, refusals = {}, {}, {}
    identities = [_report_identity(p, True) for p in records]
    report_ids = [_report_identity(r) for r in injuries]
    report_aliases = [_report_identifiers(r) for r in injuries]
    pool_ids = {}
    for p in records:
        for eid in _report_identifiers(p, True)[0]:
            pool_ids.setdefault(eid, set()).add(p.get("gsis_id"))
    ambiguous = dup_names(records)
    for p, (eid, bad) in zip(records, identities):
        pid, name, team = p.get("gsis_id"), norm_name(p.get("name")), p.get("team")
        reason = "conflicting_injury_identity" if bad else None
        chosen = []
        exact = [(r, invalid) for r, (ids, invalid) in zip(injuries, report_aliases)
                 if eid and eid in ids]
        if not reason and eid and len(pool_ids.get(eid, ())) > 1:
            reason = "ambiguous_injury_identity"
        if not reason and exact:
            if any(invalid for _, invalid in exact):
                reason = "conflicting_injury_identity"
            elif any(not r.get("team") or r.get("team") != team for r, _ in exact):
                reason = "injury_identity_team_conflict"
            else:
                chosen = [r for r, _ in exact]
        elif not reason:
            named = [(r, rid, invalid) for r, (rid, invalid) in zip(injuries, report_ids)
                     if name and norm_name(r.get("player")) == name]
            # Explicit other people cannot supply this player's status, even
            # when their display names and teams happen to be identical.
            possible = [(r, rid, invalid) for r, rid, invalid in named
                        if not eid or rid is None or invalid]
            local = [item for item in possible if team and item[0].get("team") == team]
            candidates = local or possible
            if not local and (name in ambiguous or len({r.get("team") for r, _, _ in candidates}) > 1):
                candidates = []
            ids = {rid for _, rid, _ in candidates if rid}
            same_team_pool = [q for q in records if q.get("team") == team
                              and norm_name(q.get("name")) == name]
            incompatible_name_ids = {rid for r, rid, invalid in named
                                     if not invalid and rid and (not local or r.get("team") == team)}
            if candidates and (any(invalid for _, _, invalid in candidates) or len(ids) > 1
                    or len(same_team_pool) > 1
                    or eid and any(rid != eid for rid in incompatible_name_ids)
                    or not eid and any(pool_ids.get(rid) for rid in ids)):
                reason = "ambiguous_injury_identity"
            elif candidates:
                chosen = [r for r, _, _ in candidates]
        if not reason and chosen:
            view = None
            for row in chosen:
                candidate = _avail_fields(row)
                if not candidate.get("availability"):
                    reason = "quarantined_status"
                    break
                view = _worse(view, candidate)
            if not reason:
                matched[pid], views[pid] = chosen, view
        if reason:
            refusals[pid] = reason
    return {"views": views, "rows": matched, "refusals": refusals}


def apply_to_records(records, index, by_name=None, excluded_ids=frozenset(), resolved=None):
    """Stamp the canonical `injury_status` onto player records IN PLACE.

    `records` are espn_players.build_player_records rows ({team, name, ...}); they
    already carry ESPN's *fantasy*-API injury_status, which is a different vocabulary
    with different coverage. The site-API injury report is the feed that has the free
    text, so where it has an opinion it wins.

    Returns the number of records overridden. A record with no matching report row is
    left exactly as it was -- absence of a report is not evidence of health, and
    fabricating ACTIVE here would be the honest-data violation this release removes.

    `by_name` is index_report_by_name(...) when the caller wants the offseason
    name fallback (see that function's header); omitted, the join is exactly the
    old (team, name) key.

    `resolved` explicitly selects the producer's ID-first binding. Legacy
    callers retain their existing index contract; source refusals must also be
    included in excluded_ids by a producer that stamps current recommendations.
    """
    n = 0
    ambiguous = dup_names(records) if by_name else frozenset()
    for rec in records or []:
        if rec.get("gsis_id") in excluded_ids:
            continue
        view = resolved["views"].get(rec.get("gsis_id")) if resolved is not None else \
            lookup_report(index, by_name or {}, rec.get("team"), rec.get("name"), ambiguous)
        if not view:
            continue
        code = view["availability"]
        if rec.get("injury_status") != code:
            rec["injury_status"] = code
            n += 1
    return n


# ----------------------------------------------------------------------------------
# selftest
# ----------------------------------------------------------------------------------

def selftest():
    # --- vocabulary ---------------------------------------------------------------
    assert len(CODES) == 9 and len(set(CODES)) == 9, CODES
    assert WEEK_CLASS | SEASON_CLASS | {ACTIVE} == set(CODES)
    assert not (WEEK_CLASS & SEASON_CLASS), "a code cannot be both mechanics"
    for code in CODES:
        assert normalize_status(code) == code, code
        assert normalize_status(code.lower()) == code, code

    # Every real spelling in every real feed.
    assert normalize_status("Active") == ACTIVE
    assert normalize_status("Questionable") == QUESTIONABLE
    assert normalize_status("Doubtful") == DOUBTFUL
    assert normalize_status("Out") == OUT
    assert normalize_status("Injured Reserve") == IR
    assert normalize_status("  injured   reserve ") == IR      # whitespace-collapsed
    assert normalize_status("Suspension") == SUSPENDED
    assert normalize_status("Reserve-Ret") == RETIRED
    assert normalize_status("Physically Unable to Perform") == PUP
    assert normalize_status("Non-Football Injury") == NFI
    assert status_class(normalize_status("Reserve-Ret")) == "season"
    assert normalize_status("injury_reserve") == IR            # espn kona
    assert normalize_status("day_to_day") == QUESTIONABLE
    assert normalize_status("probable") == ACTIVE

    # UNKNOWN IS NOT ACTIVE. This assertion is the whole point of the module.
    for junk in (None, "", "   ", "Probable-ish", "Day-To-Day-ish", "PUPPY"):
        assert normalize_status(junk) is None, junk

    assert status_class(IR) == "season" and status_class(SUSPENDED) == "season"
    assert status_class(OUT) == "week" and status_class(QUESTIONABLE) == "week"
    assert status_class(ACTIVE) is None and status_class(None) is None

    assert norm_name("A.J. Brown") == norm_name("AJ  brown") == "aj brown"
    # --- R77 this-week gate: the vocabulary's own answer to "does he play?" -------
    assert NOT_PLAYABLE == {DOUBTFUL, OUT, IR, PUP, NFI, SUSPENDED, RETIRED}
    assert status_playable(ACTIVE) and status_playable(QUESTIONABLE)
    assert status_playable(None), "unknown is not a zero"
    for code in NOT_PLAYABLE:
        assert not status_playable(code), code


    # --- enrich: the three real behaviours ----------------------------------------
    ir_null = enrich({"team": "SF", "player": "Ricky Pearsall",
                      "status": "Injured Reserve", "detail": "No timetable."})
    assert ir_null["status"] == "Injured Reserve", "raw status must ride through verbatim"
    assert ir_null["availability"] == IR
    assert ir_null["availability_class"] == "season"
    assert ir_null["weeks_out"] is None and ir_null["out_for_season"] is False
    assert ir_null["confidence"] is None and ir_null["evidence"] is None
    assert list(ir_null) == ["team", "player", "status", "availability",
                            "availability_class", "weeks_out", "out_for_season",
                            "confidence", "evidence", "detail"], list(ir_null)

    promoted = enrich({"team": "TB", "player": "Chase Lucas", "status": "Out",
                       "detail": "The cornerback will now spend the entirety of the "
                                 "2026 season on injured reserve unless he is waived "
                                 "with an injury settlement."})
    assert promoted["availability"] == OUT, "the raw code is still OUT"
    assert promoted["availability_class"] == "season", "text promotes the MECHANIC"
    assert promoted["out_for_season"] is True and promoted["confidence"] == "explicit"
    assert promoted["evidence"], "a promotion must be able to quote its source"

    week_only = enrich({"team": "KC", "player": "Some Guy", "status": "Questionable",
                        "detail": "He is out for the season."})
    assert week_only["availability_class"] == "week", "the status gate must hold"
    assert week_only["out_for_season"] is False and week_only["evidence"] is None

    unmapped = enrich({"team": "KC", "player": "X", "status": "Wobbly", "detail": None})
    assert unmapped["availability"] is None and unmapped["availability_class"] is None

    active = enrich({"team": "KC", "player": "Y", "status": "Active", "detail": None})
    assert active["availability"] == ACTIVE and active["availability_class"] is None

    # --- counts / document --------------------------------------------------------
    doc = enrich_document({"updated_utc": "T", "source": "espn", "injuries": [
        {"team": "KC", "player": "a", "status": "Active", "detail": None},
        {"team": "KC", "player": "b", "status": "Injured Reserve", "detail": None},
        {"team": "KC", "player": "c", "status": "Wobbly", "detail": None},
    ]})
    assert list(doc) == ["updated_utc", "source", "vocab_version", "counts", "injuries"]
    assert doc["vocab_version"] == VOCAB_VERSION
    assert doc["counts"] == {"ACTIVE": 1, "IR": 1, "UNMAPPED": 1}, doc["counts"]
    assert list(doc["counts"])[:2] == ["ACTIVE", "IR"], "counts follow CODES order"

    # --- index_report: worst wins, unmapped dropped -------------------------------
    idx = index_report([
        {"team": "SF", "player": "hurt guy", "status": "Questionable", "detail": None},
        {"team": "SF", "player": "Hurt Guy", "status": "Injured Reserve", "detail": None},
        {"team": "SF", "player": "Ghost", "status": "Wobbly", "detail": None},
    ])
    assert set(idx) == {("SF", "hurt guy")}, idx
    assert idx[("SF", "hurt guy")]["availability"] == IR, "worst status must win"

    idx2 = index_report([
        {"team": "NE", "player": "P", "status": "Out",
         "detail": "He is sidelined 3 weeks."},
        {"team": "NE", "player": "P", "status": "Out",
         "detail": "He will miss the rest of the season."},
    ])
    assert idx2[("NE", "p")]["out_for_season"] is True, "season-ending beats a count"

    idx3 = index_report([
        {"team": "NE", "player": "P", "status": "Out", "detail": "He is sidelined 2 weeks."},
        {"team": "NE", "player": "P", "status": "Out", "detail": "He is sidelined 6 weeks."},
    ])
    assert idx3[("NE", "p")]["weeks_out"] == 6, "the larger count must win"

    # --- apply_to_records ---------------------------------------------------------
    recs = [{"team": "SF", "name": "Hurt Guy", "injury_status": None},
            {"team": "SF", "name": "Fine Guy", "injury_status": "questionable"},
            {"team": "DAL", "name": "Hurt Guy", "injury_status": None}]
    n = apply_to_records(recs, idx)
    assert n == 1, n
    assert recs[0]["injury_status"] == IR
    assert recs[1]["injury_status"] == "questionable", "no report row => untouched"
    assert recs[2]["injury_status"] is None, "wrong team must not join"
    assert apply_to_records(recs, idx) == 0, "second pass is a no-op (idempotent)"

    # --- the offseason-mover fallback (R30c) ---------------------------------------
    # The live incident, in miniature: the report says SF, the pool still says TB.
    report = [
        {"team": "SF", "player": "Mike Evans", "status": "Questionable", "detail": ""},
        # Same name on TWO teams: ambiguous, must never fall back.
        {"team": "NYJ", "player": "Twin Name", "status": "Out", "detail": ""},
        {"team": "MIA", "player": "Twin Name", "status": "Questionable", "detail": ""},
    ]
    idx4 = index_report(report)
    by_name = index_report_by_name(report)
    assert "mike evans" in by_name and "twin name" not in by_name, by_name
    movers = [{"team": "TB", "name": "Mike Evans", "injury_status": None},
              {"team": "CHI", "name": "Twin Name", "injury_status": None}]
    n = apply_to_records(movers, idx4, by_name=by_name)
    assert n == 1 and movers[0]["injury_status"] == QUESTIONABLE, movers[0]
    assert movers[1]["injury_status"] is None, \
        "a report name on two teams is ambiguous — falling back would stamp a guess"
    # Pool-side duplicate: two pool players sharing a name never take a
    # name-only row, even when the report side is unique.
    dup_pool = [{"team": "TB", "name": "Mike Evans", "injury_status": None},
                {"team": "GB", "name": "Mike Evans", "injury_status": None}]
    assert apply_to_records(dup_pool, idx4, by_name=by_name) == 0, \
        "pool-duplicated names must not fall back — a wrong injury is worse than a missed one"
    # And WITHOUT by_name the old exact-key behaviour is untouched.
    legacy = [{"team": "TB", "name": "Mike Evans", "injury_status": None}]
    assert apply_to_records(legacy, idx4) == 0, "no by_name => the old join, verbatim"

    print(f"selftest OK: {len(CODES)} canonical codes, {len(_MAP)} feed spellings "
          f"mapped, unknown stays unknown, MIN_WEEKS_OUT={MIN_WEEKS_OUT}, "
          f"offseason-mover fallback joins by unique name only")


def reenrich_file(path):
    """Re-apply the CURRENT vocabulary to a committed injuries document, in place.

    For a VOCAB_VERSION bump (week 6: RETIRED): tests/smoke.sh refuses a committed
    data/injuries.json written under another version, so the change that bumps the
    vocabulary must regenerate the file with this tool, never by hand. Rows are
    re-enriched exactly as the producer does (enrich_document), the scraper fields
    enrich drops (position, athlete_id) are carried back onto the same rows, and every
    other top-level field (source/received timestamps, week, quarantine) is kept.
    Writes the producer's convention (ensure_ascii, indent 2, trailing newline).
    """
    import json
    with open(path, encoding="utf-8") as fh:
        doc = json.load(fh)
    out = enrich_document(doc)
    for src, dst in zip(doc.get("injuries") or [], out["injuries"]):
        for k in ("position", "athlete_id"):
            if k in src:
                dst[k] = src[k]
    for k, v in doc.items():
        if k not in out:
            out[k] = v
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=True, indent=2, sort_keys=False)
        fh.write("\n")
    return out


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        selftest()
        sys.exit(0)
    if "--reenrich" in sys.argv:
        done = reenrich_file(sys.argv[sys.argv.index("--reenrich") + 1])
        print(f"re-enriched {len(done['injuries'])} rows at vocab_version {done['vocab_version']}")
        sys.exit(0)
    print(__doc__)
    sys.exit(0)

/* app/views/players.js — the PLAYERS view (#/players).
 *
 * Fetches season player projections and paints one .card.player per player,
 * with a .posfilter chip row (ALL/QB/RB/WR/TE) that filters the list entirely
 * client-side (no re-fetch). Empty/error states render a .state message.
 *
 * Weekly layer (degrades gracefully): player_weekly.json adds
 *   - a PPR/HALF/STD .scoreseg in the header. Conversion is EXACT via
 *     receptions_prior: half = ppr − 0.5·rec, std = ppr − rec (season);
 *     interval ends + weekly points scale by season_adj/season_ppr.
 *     Persisted in localStorage nfl2026.scoring.v1 (TEAM tab reads the same).
 *   - a per-card WEEKS toggle (.p-expand) that lazily injects the 18-cell
 *     .wkstrip at the CURRENT scoring mode.
 *
 * REL2 layers (all optional — each hides itself if its feed 404s on an older
 * deploy, view never blanks):
 *   - AI TREND chip per card (player_history/ai_insights trajectory): up/down
 *     with real pts/yr when measured, "AI EST" when age-curve estimated.
 *   - STRENGTH OF SCHEDULE 1.0–5.0 per card (team_strength + weekly opponents).
 *   - a .aiseg BASE/AI+ toggle (shared nfl2026.ai.v1 with the TEAM tab). R51:
 *     AI+ ON = THIS WEEK's league-priced points ("WK n · MATCHUP") + RoS, the
 *     season PROJ kept as BASE, sorted by this week. docs/PLAYERS_AI_PLUS.md.
 *   - a .sortseg (PROJ / TREND / SOS) with a direction arrow.
 *
 * R21-B2 adds a SECOND adornment row per card (own its markup here — render.js
 * is integrator-owned, so the card string is composed, never edited):
 *   - a FANTASY-PLAYOFF SoS chip (app/playoffs.js) over the weeks THIS league's
 *     playoffs actually run, with byes called out as their own chip because a
 *     bye and a hard opponent are different problems. A null report renders as
 *     nothing at all — never a neutral-looking 0.
 *   - the MARKET auction price beside our own auction price, carrying the
 *     app's existing "MARKET · DISPLAY ONLY" badge verbatim. The market number
 *     is read from data/adp.json and displayed; it is never an input to a
 *     projection, a weight or a sort (validate_data.py MARKET_PRICE_FIELDS).
 */

import {
  getPlayerProjections, getPlayerWeekly, getAiInsights,
  getPlayerHistory, getTeamStrength, getGamePredictions, getAdp,
  getRookieStarters, getMeta, getLineReport,
} from '../data.js';
import { renderPlayerCard, renderScoreSeg, renderWeekStrip } from '../render.js';
import { strengthOfSchedule, trendLabel, scoringAdjust, extraPtsOf,
  withLeagueExtras, scoringLockedToLeague, weeklyPoints } from '../team-logic.js';
import { rosPoints, gamesLeft } from '../ros.js';
import { playoffSos, playoffWindow } from '../playoffs.js';
import { loadProfile, isDefaultProfile, normalizeProfile } from '../league.js';
import { fairDollars, DEFAULT_BUDGET } from '../auction.js';
import { rosterShape } from '../draft-sim.js';
import { rosterHold } from '../availability.js';
/* R25-F3 — THE BOOT EDGE.
 *
 * ourDollars() below needs exactly one export from the TEAM view:
 * cfgFromProfile, the profile -> draft-simulator shape bridge. It is still
 * imported rather than re-derived — the price sheet here MUST agree with the
 * draft room's, and two hand-rolled translations of one league is exactly how
 * the two tabs came to disagree (see the note on ourDollars) — but it is no
 * longer imported STATICALLY.
 *
 * Measured problem: `import { cfgFromProfile } from './team.js'` put
 * views/team.js + sleeper.js + kdst.js + mocks.js (4 modules, 302,637 bytes)
 * into the STATIC graph of this module, and app/main.js imports this module
 * eagerly. So every route — slate, parlays, model, lineup, compare, none of
 * which price anything — had to fetch, parse and evaluate the whole team
 * builder before the router could mount, and main.js's deliberate lazy
 * `await import('./views/team.js')` bought nothing.
 *
 * Cutting the edge alone, though, only moves the cost: with team.js gone from
 * the boot graph, the first visit to #/team pays its own 2-wave round trip and
 * regresses ~98 ms (measured). So the module is ALSO warmed once the boot is
 * over — see teamModule()/the idle warm below. A module-scope `import()` was
 * measured as the alternative and rejected: a dynamic import is not discovered
 * at parse time like a static one, so it starts LATER than the edge it replaced
 * — team.js still shipped on all seven routes and #/team still regressed 21%.
 */
let _teamMod = null;
/** The TEAM view module, fetched at most once per session. */
function teamModule() {
  if (!_teamMod) _teamMod = import('./team.js');
  return _teamMod;
}
// Warm it AFTER the boot, never during it: requestIdleCallback runs once the
// first route has painted, so this costs the critical path nothing, and by the
// time a human can tap TEAM or PLAYERS the module is already in the registry —
// which is what keeps the edge-cut from becoming a #/team regression. The
// timeout bounds the wait on a busy thread; setTimeout covers Safari, which has
// no requestIdleCallback. Failures are ignored here: this is only a warm-up,
// and the real consumer (mountPlayers) reports a genuine load failure itself.
(() => {
  const warm = () => { teamModule().catch(() => {}); };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(warm, { timeout: 2000 });
  else setTimeout(warm, 800);
})();

// R47 — K and DEF are first-class positions on PLAYERS (owner's pick).
const POSITIONS = ['ALL', 'QB', 'RB', 'WR', 'TE', 'K', 'DEF'];

const SCORING_KEY = 'nfl2026.scoring.v1';
const SCORING_SET = new Set(['ppr', 'half', 'std']);
const AI_KEY = 'nfl2026.ai.v1'; // shared with the TEAM tab — one AI+ preference

// Sort modes: which value orders the list. Direction toggles per click.
const SORTS = [
  { key: 'proj', label: 'PROJ' },
  { key: 'ros', label: 'ROS' },
  { key: 'trend', label: 'TREND' },
  { key: 'sos', label: 'SOS' },
  { key: 'review', label: 'REVIEW' }, // R72 — a graded week's actual − projected
];
let reviewSortAvailable = false; // R72 — set per mount: a graded week exists

/** Read the persisted scoring mode; unknown/unreadable values fall to ppr. */
function loadScoring() {
  try {
    const v = localStorage.getItem(SCORING_KEY);
    return SCORING_SET.has(v) ? v : 'ppr';
  } catch (err) {
    return 'ppr'; // storage blocked (private mode) — session default
  }
}

/** Persist the scoring mode; storage failures are non-fatal (display still flips). */
function saveScoring(mode) {
  try {
    localStorage.setItem(SCORING_KEY, mode);
  } catch (err) {
    /* storage blocked — the in-memory mode still drives the render */
  }
}

/** Read the shared AI+ preference (default OFF). */
function loadAiPref() {
  try {
    return localStorage.getItem(AI_KEY) === 'on';
  } catch (err) {
    return false;
  }
}

/** Persist the shared AI+ preference; failures are non-fatal. */
function saveAiPref(on) {
  try {
    localStorage.setItem(AI_KEY, on ? 'on' : 'off');
  } catch (err) {
    /* storage blocked — in-memory flag still drives the render */
  }
}

/**
 * Season points under a scoring mode. EXACT conversion via prior-season
 * receptions: half = ppr − 0.5·rec, std = ppr − rec. ppr passes through.
 */
/* R29 — A DELEGATION NOW, NOT A SECOND IMPLEMENTATION.
 *
 * This was a hand-rolled copy of team-logic's scoringAdjust, identical line for
 * line. That is exactly how two tabs come to quote different points for the
 * same player: the copy must be found and changed every time the original is,
 * and REL21's shape-argument bug is what it looks like when one is missed.
 * Teaching one copy the league's own scoring rules and not the other would have
 * shipped that bug by construction, so the copy is gone. */
function seasonAdjust(ppr, receptions, mode, extraPts) {
  return scoringAdjust(ppr, receptions, mode, extraPts);
}

/**
 * R30b — THE season-points number for one player under one mode, exported PURE.
 *
 * This expression already existed in three places in this file (the card model,
 * the WEEKS strip, the auction adjOf) and each was one edit away from drifting
 * from the others. It is now written once and exported so the fast gate's
 * cross-view parity test (tests/feature/r30b_parity.test.mjs) can prove the
 * ACTUAL path this view renders, not a re-derivation of it.
 *
 * A player with no weekly entry keeps his full-PPR total — there is no
 * receptions count to convert with, and pretending otherwise would fabricate a
 * number (HONEST DATA: absent stays absent).
 */
export function projSeason(p, w, mode) {
  const ppr = Number(p ? p.proj_points : NaN);
  return w ? seasonAdjust(ppr, w.receptions_prior, mode, extraPtsOf(w)) : ppr;
}

/**
 * R30b — REST-OF-SEASON IN THE SAME SCORING TABLE AS THE CARD.
 *
 * The RoS chip and the ROS sort used to sum raw full-PPR weekly floats while
 * the PROJ number beside them was mode-adjusted, so in STD mode a receiver's
 * remaining 17 games could read HIGHER than his whole 18-game season (Puka
 * Nacua: "246.0" season, "RoS 375.0"). The remaining sum is rescaled by the
 * same season ratio the card itself displays — season_adj / season_ppr, the
 * exact proportional redistribution team-logic's weeklyPoints() defines — so
 * RoS, PROJ and the weekly strip are one arithmetic and RoS can never exceed
 * the season total again. League extras (a SEASON total) ride the same ratio,
 * i.e. they are apportioned to the remaining weeks by their share of season
 * points, matching the LINEUP tab's apportionment.
 *
 * Returns { points, gamesLeft } or null when the player has no weekly rows —
 * null renders as an absent chip, never as 0.0.
 */
export function rosValue(p, w, mode, currentWk) {
  if (!w || !Array.isArray(w.weeks)) return null;
  const ppr = Number(p ? p.proj_points : NaN);
  const adj = projSeason(p, w, mode);
  const ratio = Number.isFinite(ppr) && ppr > 0 ? adj / ppr : 1;
  return {
    points: rosPoints(w.weeks, currentWk) * ratio,
    gamesLeft: gamesLeft(w.weeks, currentWk),
  };
}

/** R51 — THIS WEEK's league-priced points from the same weeklyPoints() split
 * RoS uses: { points, bye, opp, gate }, or null with no row (renders "—", never 0).
 * R77 — `gate` is the row's `this_week` fact when it is ABOUT this week, else null. */
export function weekValue(p, w, mode, wk) {
  if (!w || !Array.isArray(w.weeks)) return null;
  const i = w.weeks.findIndex((x) => x && Number(x.wk) === Number(wk));
  if (i < 0) return null;
  const pts = weeklyPoints(w, projSeason(p, w, mode), Number(p ? p.proj_points : NaN))[i];
  if (!Number.isFinite(pts)) return null;
  const row = w.weeks[i];
  const tw = w.eligibility?.reason === 'roster_hold' && Number(w.eligibility.week) === Number(wk)
    ? { ...w.eligibility, wk } : w.this_week;
  return { points: pts, bye: row.bye === true, opp: row.opp == null ? null : String(row.opp),
    gate: tw && Number(tw.wk) === Number(wk) ? tw : null };
}

/** R51 — what AI+ may claim: factors only for the measured weekly_split_v2. */
export const AI_PLUS_MEASURED_MODEL = 'weekly_split_v2';
export function aiPlusCopy(modelName) {
  return modelName === AI_PLUS_MEASURED_MODEL
    ? 'AI+ · THIS WEEK — matchup-adjusted weekly points from the same split GRADE '
      + 'and LINEUP use (opponent DvP, weather, venue; Elo for QB). Measured vs last '
      + 'season\'s split: MAE −2.3%, rank corr +5.7%. ESTIMATE.'
    : 'AI+ · THIS WEEK — matchup-adjusted weekly points (weekly split), the same '
      + 'split GRADE and LINEUP use. ESTIMATE.';
}

/* R77 — the this-week gate as [tag, spelled-out title], or null. A gated week is
 * already 0.0 (avail:false zeroed it); 0.0 under "MATCHUP" reads as a projection
 * rather than a benching, so the tag names WHY. Promoted backups say so too. */
const GATE_STATUS = {
  OUT: ['OUT', 'ruled out'], DOUBTFUL: ['D', 'doubtful'], SUSPENDED: ['SUSP', 'suspended'],
  IR: ['IR', 'on injured reserve'], PUP: ['PUP', 'on the PUP list'], NFI: ['NFI', 'on the NFI list'],
  RETIRED: ['RETIRED', 'retired'],
};
export function gateTag(g) {
  if (!g) return null;
  const roster = rosterHold(g);
  if (roster) return [roster.label, roster.title];
  if (g.playable !== false) return g.reason === 'depth_promoted'
    ? ['PROJECTED QB1', 'Projected from depth and availability. Starter unconfirmed.'] : null;
  const pre = 'Not playable this week — ';
  if (g.reason === 'inactive') return ['ESPN HOLD', 'ESPN lists this player as sitting out. Official game-day status is unconfirmed.'];
  if (g.reason === 'depth') {
    const d = Number(g.depth);
    return d >= 2 ? [`QB${d}`, `${pre}QB${d}${g.starter ? ` behind ${g.starter}` : ''}`]
      : ['NOT STARTING', `${pre}not on the depth chart`];
  }
  const st = GATE_STATUS[String(g.status || '').toUpperCase()];
  return st ? [st[0], pre + st[1]] : null;
}

/** R51 — the AI+ headline, spliced like withExtraRow: the card keeps its
 * SEASON band; the headline reads this week, the season as BASE. */
const HEAD_START = '<div class="p-proj">';
const HEAD_END = '<div class="p-unit">PROJ PTS</div>';
export function withWeekHeadline(cardHtml, week, wv, season) {
  const html = String(cardHtml);
  const i = html.indexOf(HEAD_START);
  const j = i < 0 ? -1 : html.indexOf(HEAD_END, i);
  if (i < 0 || j < 0) return html;
  const have = wv != null && Number.isFinite(Number(wv.points));
  const gt = have && !wv.bye ? gateTag(wv.gate) : null;
  const tag = gt ? gt[0] : (!have ? 'NO WEEKLY ROW' : wv.bye ? 'BYE' : 'MATCHUP');
  const ttl = gt && gt[1] ? ` title="${esc(gt[1])}"` : '';
  const inner =
    `<div class="p-num${have ? '' : ' pv-none'}">${have ? esc(fix1(wv.points)) : '—'}</div>` +
    `<div class="p-unit"${ttl}>WK ${esc(week)} · ${tag}</div>` +
    `<div class="p-unit">BASE ${esc(fix1(season))} · SEASON</div>`;
  return html.slice(0, i + HEAD_START.length) + inner + html.slice(j + HEAD_END.length);
}

/* --------------------------------------------------------------------------
 * R70 — LINE REPORT chips (pure, exported; app/views/lineup.js carries the
 * same two functions verbatim because LINEUP must stay off this module's
 * graph — tests/feature/r70_lines.test.mjs locks the two copies to identical
 * output).
 *
 * data/line_report.json is FACTS: each team's OL and DL-front starters from
 * the latest depth chart, crossed with the injury report. The chips say what
 * it says — "OL: 2 out" for the player's own line, "vs DL: 1 out" for the
 * opponent's front, the names on hover/title — and CHANGE NO NUMBER. Nothing
 * renders when the file is absent, unavailable, or for another week.
 * ------------------------------------------------------------------------ */

/** The report's `teams` block when it is available for `wk`; else null. */
export function lineReportTeams(doc, wk) {
  if (!doc || doc.available !== true || !doc.teams || typeof doc.teams !== 'object') return null;
  if (doc.week != null && Number(doc.week) !== Number(wk)) return null;
  return doc.teams;
}

function lineChip(label, grp, title, expectedStarters = 0) {
  const out = Array.isArray(grp.out) ? grp.out : [];
  const q = (Array.isArray(grp.doubtful) ? grp.doubtful : [])
    .concat(Array.isArray(grp.questionable) ? grp.questionable : []);
  const unknown = expectedStarters > 0
    ? (grp.unknown_starters ?? Math.max(0, expectedStarters - grp.starters))
    : 0;
  const statuses = [];
  const details = [];
  if (out.length) {
    statuses.push(`${out.length} out`);
    details.push(`out: ${out.join(', ')}`);
  }
  if (q.length) {
    if (!out.length) statuses.push(`${q.length} Q`);
    details.push(`questionable: ${q.join(', ')}`);
  }
  if (unknown > 0) {
    statuses.push(`${unknown} unknown`);
    details.push(`${grp.starters}/${expectedStarters} starters identified in the depth chart`);
  }
  if (!statuses.length) return '';
  const tone = out.length ? ' line-chip--out' : '';
  const description = `${title} ${details.join(' · ')}`;
  return `<span class="line-chip${tone}" title="${esc(description)}">${esc(label)}: ${esc(statuses.join(' · '))}</span>`;
}

/** The chips for a player on `team` facing `opp` this week, or ''. */
export function lineChipsHtml(teams, team, opp) {
  if (!teams) return '';
  const own = team ? teams[String(team).toUpperCase()] : null;
  const vs = opp ? teams[String(opp).toUpperCase()] : null;
  const a = own && own.ol ? lineChip('OL', own.ol, 'Own offensive line', 5) : '';
  const b = vs && vs.dl ? lineChip('vs DL', vs.dl, 'Opposing defensive front') : '';
  return [a, b].filter(Boolean).join(' ');
}

/** Splice the chips under the AI+ headline (after the BASE line); no-op on ''. */
export function withLineChips(cardHtml, chips) {
  const html = String(cardHtml);
  if (!chips) return html;
  const marker = ' · SEASON</div>';
  const i = html.indexOf(marker);
  if (i < 0) return html;
  const at = i + marker.length;
  return `${html.slice(0, at)}<div class="p-line">${chips}</div>${html.slice(at)}`;
}

export const LINE_LEGEND = 'LINE REPORT chips (OL: own line · vs DL: opposing front) are '
  + 'depth-chart starters crossed with the injury report — facts for this week that change no number.';

/** Paint a plain .state message (empty / error). */
function stateMsg(el, text) {
  el.innerHTML = `<div class="state">${text}</div>`;
}

/* --------------------------------------------------------------------------
 * R21-B2 — playoff-SoS chip + market auction value (pure, exported for tests)
 * ------------------------------------------------------------------------ */

/** HTML-escape before interpolating (the local helper every view carries). */
function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** One-decimal fixed number (mirrors render.js's fix1). */
const fix1 = (n) => Number(n).toFixed(1);

/**
 * Whole dollars ("$34"), the same rounding the TEAM tab's draft room uses.
 *
 * With ONE correction: a real price below half a dollar rounds to "$0", and "$0"
 * reads as free — which is exactly the claim an unpriced player must never make.
 * A positive price under a dollar renders "<$1", so "cheap" and "not priced"
 * stay visibly different readings.
 */
export function priceLabel(n) {
  const v = Math.round(Number(n));
  return v < 1 ? '<$1' : `$${v}`;
}

/**
 * The MARKET · DISPLAY ONLY badge, byte-identical to the one app/views/model.js
 * emits for market SIGNALS and app/render.js emits on the game market strip.
 * Reused verbatim on purpose: the app must have exactly ONE way of saying "this
 * number is a market price and it never moves anything we predict".
 * tests/feature/players_view.test.mjs asserts it still matches model.js's.
 */
export const MARKET_BADGE =
  '<span class="ms-badge" title="Market prices are never weighted into '
  + 'predictions (user policy)">MARKET · DISPLAY ONLY</span>';

/**
 * RATING_BANDS label -> tone class. Easiest/Easy read as a break, Hard/Hardest
 * as a cost, Neutral as neither. The WORD carries the meaning; the tone is
 * reinforcement, never the only carrier (same rule as the SoS meter).
 */
export function playoffTone(label) {
  if (label === 'Easiest' || label === 'Easy') return 'easy';
  if (label === 'Hard' || label === 'Hardest') return 'hard';
  return 'even';
}

/**
 * The BYE-inside-the-playoff-window chip, or '' when there is no bye in the
 * window. Deliberately a SEPARATE chip with its own shape (pill + warn border)
 * rather than a shade of the difficulty chip: "you have no game that week" is a
 * different problem from "you have a hard game that week", and the two must not
 * be readable as points on one scale.
 */
export function renderPlayoffByes(report) {
  if (!report || !report.byes) return '';
  const wk = report.window;
  const weeks = (report.schedule || []).filter((s) => s.bye).map((s) => `W${s.wk}`);
  const list = weeks.length ? weeks.join(' ') : `${report.byes} WEEK`;
  const title =
    `Bye inside your playoff window (weeks ${wk.start}-${wk.end}): `
    + `${weeks.length ? weeks.join(', ') : `${report.byes} week`}. `
    + 'This player scores 0 that week whoever the opponent is — only '
    + `${report.games} of ${wk.weeks} playoff weeks are games. `
    + 'The difficulty rating beside this chip is measured over the games only.';
  return (
    `<span class="posos-bye" title="${esc(title)}">`
      + '<span class="pb-glyph" aria-hidden="true">⊘</span>'
      + `<span class="pb-txt">BYE ${esc(list)}</span>`
      + `<span class="pb-n">${esc(report.games)}/${esc(wk.weeks)} GAMES</span>`
    + '</span>'
  );
}

/**
 * The fantasy-playoff strength-of-schedule chip for one playoffSos() report.
 *
 * NULL RENDERS AS ABSENT. A player with no weekly rows, no rated opponent in
 * the window, or an all-bye window has no reading at all — emitting a 0, a
 * dash-in-a-meter or a mid-scale "3.0" would read as "average schedule", which
 * is a claim the data does not support.
 *
 * Difficulty is relative to the player's OWN season average (report.rating), so
 * the chip answers "does it get harder when it matters?". The number is the
 * accessible source of truth, the band word says it in English, and the meter
 * is a redundant graphic — the same three-carrier rule as .p-sos.
 */
export function renderPlayoffSos(report) {
  if (!report) return '';
  const wk = report.window;
  const tone = playoffTone(report.label);
  const filled = Math.max(1, Math.min(5, Math.round(Number(report.rating))));
  const segs = [1, 2, 3, 4, 5].map((i) => (
    `<span class="po-seg${i <= filled ? ` po-seg--on po-seg--${tone}` : ''}"></span>`
  )).join('');
  const pts = Number(report.pts_per_game);
  const swing = pts === 0
    ? 'no swing'
    : `${pts > 0 ? '+' : ''}${pts.toFixed(2)} pts/game`;
  const title =
    `Weeks ${wk.start}-${wk.end} — your league's fantasy playoffs. `
    + `Mean opponent Elo ${report.playoff_elo} over ${report.games} `
    + `game${report.games === 1 ? '' : 's'} vs this player's own season average `
    + `${report.season_elo}: ${report.elo_diff > 0 ? '+' : ''}${report.elo_diff} Elo, `
    + `${swing} at the app's fixed 25 Elo per point. `
    + (report.byes ? `${report.byes} bye week in the window. ` : '')
    + (report.unrated
      ? `${report.unrated} window game skipped — opponent has no rating. ` : '')
    + 'Schedule lens only: never applied to a projection.';
  return (
    `<span class="p-posos p-posos--${tone}" title="${esc(title)}">`
      + `<span class="posos-lbl">PLAYOFF W${esc(wk.start)}-${esc(wk.end)}</span>`
      + `<span class="posos-num">${esc(fix1(report.rating))}</span>`
      + `<span class="posos-word">${esc(report.label)}</span>`
      + `<span class="posos-meter" aria-hidden="true">${segs}</span>`
    + '</span>'
    + renderPlayoffByes(report)
  );
}

/**
 * OUR auction price beside the MARKET's, or '' when we have neither.
 *
 *   ours         our dollars (app/auction.js fairDollars — VOR from OUR projections)
 *   auction      data/adp.json auction_value AS PUBLISHED (ESPN kona
 *                ownership.auctionValueAverage)
 *   teams        our league's team count (the profile's), for the title
 *   budget       OUR budget — the one OURS is denominated in, and the one the
 *                market price is restated into
 *   board        the market board's own league size, for the title
 *   boardBudget  the budget ESPN's published board is denominated in, or null
 *                when ESPN publishes none
 *
 * R24 FIX — WHOSE BUDGET IS THIS. `budget` used to be the MARKET board's
 * auction_budget while the title called it "your league (N teams, $B budget)":
 * one sentence, two different leagues. The draft-board cell in
 * app/views/team.js has always done this correctly — it prices OURS in the
 * user's budget and RESTATES the market number into it — so this cell now does
 * the same thing, and the title says which number was restated and from what.
 * With ESPN's board on the same $200 the app defaults to, the rescale is x1 and
 * every rendered price is byte-for-byte what it was.
 *
 * The market number is DISPLAY ONLY and carries MARKET_BADGE whenever the cell
 * renders — including when the price is missing — so a market column can never
 * appear on this card without the policy label attached to it. The badge lives
 * INSIDE the AUC cell (R24): as a flat sibling of both cells it read as a label
 * on the whole row, disclaiming this app's own OURS price along with the
 * market's. An unpriced player shows an em dash, never $0: ESPN publishing no
 * price is not a price.
 */
/**
 * R29 — WHAT THIS LEAGUE'S OWN SCORING RULES ADDED, PER PLAYER.
 *
 * The points are applied globally, not behind a toggle: a league's scoring
 * table is a fact about the league, not a model opinion, and the reception
 * value already re-prices everything the moment it changes. But applying a rule
 * silently means a quarterback's projection jumps ~175 points with nothing on
 * screen saying why, and an unexplained number is one the owner cannot check.
 * So the contribution is shown, the way AI+ already shows its delta vs BASE —
 * verifiable without a mode that displays knowingly-wrong numbers.
 *
 * Renders NOTHING when the league scores no extra rule, or when this player has
 * no component for it. A "+0" chip on every running back would be noise, and a
 * chip on a player we have no completion count for would be a claim we cannot
 * support.
 */

/* R35 — THE LAST VISIBLE LINK BETWEEN PLAYERS AND TEAM.
 *
 * The two tabs share every number by construction (the R30 parity tests), but
 * nothing on a PLAYERS card said "this one is already on YOUR roster" — the
 * owner had to hold thirteen names in their head while browsing three hundred.
 * The badge reads the same nfl2026.team.v1 slots the TEAM page persists, at
 * mount, defensively: a missing/corrupt entry is an empty set (no roster is
 * not an error), and no write ever happens from this view — TEAM owns the
 * roster, PLAYERS only reports it. */
export function myRosterIds() {
  try {
    const stored = JSON.parse(localStorage.getItem('nfl2026.team.v1') || 'null');
    const slots = stored && typeof stored === 'object' ? stored.slots : null;
    return new Set(Object.values(slots || {})
      .filter((id) => id != null && String(id).trim() !== '').map(String));
  } catch (err) {
    return new Set();
  }
}

/** The badge itself, or '' — same adorn-row citizenship as the league chip. */
export function renderRosterBadge(onRoster) {
  if (!onRoster) return '';
  return '<span class="p-lgx p-lgx--mine" title="This player is seated on your roster '
    + 'on the TEAM page.">'
    + '<b>ON MY ROSTER</b></span>';
}

/* R40 — HONEST ABSENCE, made visible. The projection engine prices
 * prior-season production; a rookie has none, so he carries NO projection and
 * no rank — absent, never a fabricated number. Before this, a high-ADP rookie
 * (Jeremiyah Love, ADP 27) was simply invisible on PLAYERS: silent omission
 * reads as "not draft-relevant", which is a quiet lie. This strip names every
 * top-100-ADP skill player the pool does not carry and says WHY. ADP is the
 * drafter market — display/opponent-model only, per the market policy. */
export function unrankedHighAdp(adpPlayers, projPlayers, limit = 100) {
  const norm = (s) => String(s || '').replace(/\./g, '').toLowerCase()
    .replace(/\b(iii|ii|iv|jr|sr|v)\b/g, '').replace(/\s+/g, ' ').trim();
  const pool = new Set((projPlayers || []).map((p) => norm(p && p.name)));
  const SKILL = new Set(['QB', 'RB', 'WR', 'TE']);
  return (adpPlayers || [])
    .filter((r) => r && SKILL.has(String(r.position || '').toUpperCase())
      && Number.isFinite(Number(r.adp)) && Number(r.adp) <= limit
      && !pool.has(norm(r.name)))
    .sort((a, b) => Number(a.adp) - Number(b.adp))
    .map((r) => ({
      name: String(r.name || ''), position: String(r.position || '').toUpperCase(),
      team: String(r.team || ''), adp: Number(r.adp),
    }));
}

export function renderUnranked(rows) {
  if (!rows || !rows.length) return '';
  return '<div class="unranked">'
    + '<div class="unranked-head">NOT IN RANKINGS · NO PRIOR-SEASON DATA</div>'
    + rows.map((r) => (
      `<div class="unranked-row"><b>${esc(r.name)}</b> · ${esc(r.position)} `
      + `${esc(r.team)} · drafters take at ADP ${esc(r.adp.toFixed(1))}`
      + '<span class="ms-badge">MARKET · DISPLAY ONLY</span></div>'
    )).join('')
    + '<div class="unranked-why">No prior-season production → no projection and '
    + 'no rank. Absent is not zero: these players enter the rankings when real '
    + '2026 usage exists, never from a market price.</div>'
    + '</div>';
}

/* R45 (owner's pick: FACTS ONLY, never invented points) — the rookies-only
 * view's second half. The ranked list can honestly hold zero rookies before
 * real 2026 usage exists; this strip shows who has actually EARNED a
 * depth-chart rank-1 slot, with team facts (SOS on the card scale, bye) and
 * deliberately NO projection, SOS-sorted so the reader still gets an order.
 * An RB is marked ROLE UNSETTLED (committee/handcuff rule): a listed RB1 is a
 * depth-chart fact, not a workload claim. */
export function renderRookieStarters(doc) {
  const rows = doc && Array.isArray(doc.players) ? doc.players : [];
  if (!rows.length) return '';
  const snap = doc.snapshot_utc ? String(doc.snapshot_utc).slice(0, 10) : null;
  return '<div class="unranked rst">'
    + '<div class="unranked-head">ROOKIE DEPTH-CHART STARTERS · FACTS ONLY</div>'
    + rows.map((r) => (
      `<div class="unranked-row"><b>${esc(r.name)}</b> · ${esc(r.position)} `
      + `${esc(r.team)} · depth-chart rank 1`
      + (r.sos != null ? ` · SOS ${esc(Number(r.sos).toFixed(1))}/5` : '')
      + (r.bye_week != null ? ` · BYE W${esc(r.bye_week)}` : '')
      + (r.role_unsettled
        ? '<span class="ms-badge">ROLE UNSETTLED</span>'
        : '<span class="ms-badge">STARTER LISTED</span>')
    + '</div>'
    )).join('')
    + '<div class="unranked-why">Facts from nflverse depth charts'
    + (snap ? ` (snapshot ${esc(snap)})` : '') + '. NO point projection is shown '
    + 'or made: a rookie has no measured NFL production, and this app does not '
    + 'invent numbers. RBs are marked ROLE UNSETTLED — a depth listing is not a '
    + 'workload claim in committee/handcuff backfields. Projections begin with '
    + 'real 2026 usage.</div>'
    + '</div>';
}

function renderLeagueExtra(entry) {
  const pts = entry ? Number(entry.extra_pts) : NaN;
  if (!Number.isFinite(pts) || pts === 0) return '';
  const sign = pts > 0 ? '+' : '−';
  const mag = Math.abs(Math.round(pts * 10) / 10);
  return '<span class="p-lgx" title="Points from your league\'s own scoring rules '
    + '(completions), already included in the projection above">'
    + `<b>${sign}${mag}</b> <span class="cd-meta">LEAGUE RULES</span></span>`;
}

export function renderValue({ ours, auction, teams, budget, board, boardBudget } = {}) {
  const o = Number(ours);
  const raw = Number(auction);
  const ourBudget = Number(budget) > 0 ? Number(budget) : DEFAULT_BUDGET;
  // No published budget means the market price is in unknown dollars: it is
  // shown exactly as published and NOT restated, because a rescale we cannot
  // justify is a number we made up.
  const pubBudget = Number(boardBudget) > 0 ? Number(boardBudget) : null;
  const scale = pubBudget ? ourBudget / pubBudget : 1;
  const a = raw * scale;
  const haveOurs = Number.isFinite(o) && o > 0;
  const haveMkt = Number.isFinite(a) && a > 0;
  if (!haveOurs && !haveMkt) return '';
  const oursSentence = haveOurs
    ? `OURS ${priceLabel(o)} is this app's own auction price: value over replacement `
      + `from our projections, allocated across your league (${teams} teams, `
      + `$${ourBudget} budget).`
    : 'OURS is blank: this player is not on the draft board we price, so we have '
      + 'no auction price of our own for them.';
  const mktSentence = haveMkt
    ? `AUC ${priceLabel(a)} is the MARKET's price — ESPN's average winning bid on a `
      + `${board}-team board`
      + (pubBudget
        ? (scale === 1
          ? `, published on a $${pubBudget} budget.`
          : `, published as ${priceLabel(raw)} on a $${pubBudget} budget and restated `
            + `here in your $${ourBudget}.`)
        : ', on a board whose budget ESPN does not publish — so it is shown as '
          + 'published, not restated in your budget.')
    : 'AUC is blank: ESPN publishes no auction value for this player. That is a '
      + 'missing price, not a price of zero.';
  const title = `${oursSentence} ${mktSentence} The market price is shown for `
    + 'comparison only. It is never an input to a projection, a weight, or this '
    + "list's sort order.";
  return (
    `<span class="p-val" title="${esc(title)}">`
      + '<span class="pv-cell">'
        + '<span class="pv-lbl">OURS</span>'
        + (haveOurs
          ? `<span class="pv-us">${esc(priceLabel(o))}</span>`
          : '<span class="pv-us pv-none">—</span>')
      + '</span>'
      + '<span class="pv-cell pv-cell--mkt">'
        + '<span class="pv-lbl">AUC</span>'
        + (haveMkt
          ? `<span class="pv-mkt">${esc(priceLabel(a))}</span>`
          : '<span class="pv-mkt pv-none">—</span>')
        + MARKET_BADGE
      + '</span>'
    + '</span>'
  );
}

/**
 * The anchor renderPlayerCard() puts the conformal band behind. The R21-B2 row
 * is SPLICED in front of it rather than appended to render.js's own .p-adorn —
 * app/render.js is integrator-owned and this view may not edit it.
 */
const CARD_ANCHOR = '<div class="interval">';

/**
 * Compose a rendered card with an extra adornment row. If render.js ever stops
 * emitting the anchor the card is returned untouched: an integrator-side change
 * must cost this view its two chips, never the whole players list.
 */
export function withExtraRow(cardHtml, extras) {
  if (!extras) return cardHtml;
  const i = String(cardHtml).indexOf(CARD_ANCHOR);
  if (i < 0) return cardHtml;
  return `${cardHtml.slice(0, i)}<div class="p-adorn p-adorn--value">${extras}</div>${cardHtml.slice(i)}`;
}

/**
 * R71 — splice the post-game review row (OVER / UNDER / MET chip + measured why,
 * app/review.js) in front of the band, the same anchor rule as withExtraRow:
 * no anchor, no row, never a broken card. Empty html is a no-op.
 */
function withReviewRow(cardHtml, html) {
  if (!html) return cardHtml;
  const i = String(cardHtml).indexOf(CARD_ANCHOR);
  if (i < 0) return cardHtml;
  return `${cardHtml.slice(0, i)}${html}${cardHtml.slice(i)}`;
}

/* --------------------------------------------------------------------------
 * R49 — OURS · SCENARIO · SLEEPER on every card (display-only, never an input)
 * ------------------------------------------------------------------------ */

/* R49 — the estimate rows (withEstimateRow / renderEstimateRow) live in the
 * lazily imported app/sleeper-proj.js: they are only ever needed once that
 * module has landed, and keeping them out of this boot-path module keeps the
 * static boot graph under its byte budget (tests/perf/budget.spec.mjs). */

/** A compact glossary so no acronym or arrow is ever unexplained; the same
 * collapsible <details> pattern the TEAM tab uses, owned locally (render.js is
 * integrator-owned, and this view's markup is its own). Static markup, placed
 * once under the view header. */
function renderLegend(opts = {}) {
  const wk = opts.window;
  const poRange = wk ? `W${wk.start}-${wk.end}` : '';
  return (
    '<details class="legend legend--players">' +
      '<summary>WHAT DO THESE MEAN?</summary>' +
      '<div class="legend-body">' +
        '<span class="legend-item"><b>PROJ</b> projected season points (your scoring mode)</span>' +
        '<span class="legend-item"><b>TREND</b> 5-yr trajectory — <span class="cd-trend--up">▲</span> improving, <span class="cd-trend--down">▼</span> declining</span>' +
        '<span class="legend-item"><b>SOS</b> strength of schedule, 1.0 easiest to 5.0 hardest</span>' +
        (wk
          ? `<span class="legend-item"><b>PLAYOFF ${esc(poRange)}</b> the same 1.0-5.0 scale over YOUR league's playoff weeks, measured against this player's own season average — 1.0 means it gets easier when it matters. Blank means we have no reading, not an average one.</span>`
            + '<span class="legend-item"><b>⊘ BYE</b> a bye INSIDE the playoff window — that week scores 0 no matter the matchup, which is a different problem from a hard opponent</span>'
          : '') +
        (opts.hasValue
          ? '<span class="legend-item"><b>OURS / AUC</b> our own auction price (value over replacement from our projections) beside the market\'s — AUC is ESPN\'s average winning bid, shown for comparison only and never used to make a number</span>'
          : '') +
        '<span class="legend-item"><b>BYE</b> the week this player has no game (scores 0)</span>' +
        // R49 — the three-engine row. Sleeper and the candidate are shown, never used.
        '<span class="legend-item"><b>OURS · SCENARIO · SLEEPER</b> OURS is our shipped projection in your scoring. SCENARIO is the self-learning candidate — every raw signal applied at full strength, backtested; it becomes the shipped number only when it clears never-regress or by an explicit owner override. SLEEPER is Sleeper\'s own (non-AI) projection priced under your scoring table. Both are comparison only, never an input; deltas are vs OURS. An em dash means that engine does not project the player — not zero. ≈ marks a number scaled by its ratio to the shipped one through league-rule extras (a proportional assumption, exact only when nothing is converted).</span>' +
        '<span class="legend-item"><b>OURS (scenario) · GATED</b> when the owner has overridden the gate, OURS IS the scenario candidate and GATED is the number the gate would have shipped — the gate keeps scoring the two against resolved weeks.</span>' +
        (opts.aiCopy
          ? `<span class="legend-item"><b>AI+</b> ${esc(opts.aiCopy)} BASE = the LEAGUE-PRICED projection for the season; RoS = its remaining weeks.</span>`
          : '') +
        '<span class="legend-item"><b>▼ / ▲</b> sort direction: ▼ descending (high→low), ▲ ascending (low→high)</span>' +
      '</div>' +
    '</details>'
  );
}

/** Build the position filter chip row. `active` is the selected position. */
function filterRow(active) {
  const chips = POSITIONS.map((pos) => {
    const on = pos === active;
    return (
      `<button type="button" class="pf-chip${on ? ' pf-chip--active' : ''}" ` +
        `data-pos="${pos}" aria-pressed="${on ? 'true' : 'false'}">${pos}</button>`
    );
  }).join('');
  return `<div class="posfilter" role="group" aria-label="Filter by position">${chips}</div>`;
}

/* R41 — ROOKIES ONLY. Rendered ONLY when at least one record carries the
 * nflverse-sourced `rookie` boolean: an unstamped pool (feed unreachable, or a
 * deploy predating the flag) means rookie status is UNKNOWN, and a filter over
 * unknowns would silently show an empty league — hiding the control is the
 * honest state (same feature-detection pattern as hasWeekly). */
function rookieRow(on) {
  return (
    '<label class="rookie-filter">'
    + `<input type="checkbox" id="rookies-only"${on ? ' checked' : ''} /> `
    + '<span>ROOKIES ONLY</span>'
    + '<span class="rookie-filter-note">nflverse experience = 0</span>'
    + '</label>'
  );
}

/** The BASE/AI+ segmented toggle (shared pattern with the TEAM tab). */
function aiSegRow(on) {
  const btn = (label, active, val) => (
    `<button type="button" data-ai="${val}"` +
      `${active ? ' class="aiseg--active"' : ''} aria-pressed="${active ? 'true' : 'false'}">` +
      `${label}</button>`
  );
  return (
    '<div class="aiseg" role="group" aria-label="AI projection mode">' +
      `${btn('BASE', !on, 'off')}${btn('AI+', on, 'on')}` +
    '</div>'
  );
}

/** The inner buttons of the sort control (active one shows a ▼/▲ arrow). */
function sortChips(activeKey, dir, weekLabel) {
  return SORTS.filter((s) => s.key !== 'review' || reviewSortAvailable).map((s) => {
    const on = s.key === activeKey;
    const arrow = on ? (dir === 'asc' ? ' ▲' : ' ▼') : '';
    const label = s.key === 'proj' && weekLabel ? weekLabel : s.label;
    return (
      `<button type="button" class="sort-chip${on ? ' sort-chip--active' : ''}" ` +
        `data-sort="${s.key}" aria-pressed="${on ? 'true' : 'false'}">${label}${arrow}</button>`
    );
  }).join('');
}

/** The sort control wrapper. */
function sortRow(activeKey, dir, weekLabel) {
  return `<div class="sortseg" role="group" aria-label="Sort players">${sortChips(activeKey, dir, weekLabel)}</div>`;
}

/**
 * Mount the players view. Renders the header + controls + full list once, then
 * rewires chip/seg/expand clicks against data held in closure — no network
 * happens on filter, scoring, sort, or AI toggle changes.
 */
export default async function mountPlayers(el) {
  el.innerHTML = '<div class="state state--loading">Loading players…</div>';

  // Projections required; everything else optional (allSettled) so a missing
  // weekly/insight/history/strength file never blanks the view.
  // R70 — the LINE REPORT is read only when AI+ (THIS WEEK) is the persisted
  // view: the chips belong to that view alone, and the cold BASE load stays at
  // its measured contract count (tests/perf/budget.spec.mjs). A later toggle
  // to AI+ fetches it then (see the aiSeg handler).
  const wantsLine = loadAiPref();
  const [projRes, weeklyRes, aiRes, histRes, strRes, predRes, adpRes, teamModRes, rostersRes, lineRes, reviewRes] = await Promise.allSettled([
    getPlayerProjections(),
    getPlayerWeekly(),
    getAiInsights(),
    getPlayerHistory(),
    getTeamStrength(),
    getGamePredictions(),
    getAdp(),
    // The TEAM module, for cfgFromProfile — see the R25-F3 note at the top of
    // this file. Requested in the SAME allSettled as the contracts so that on a
    // cold deep-link to this route, where the idle warm has not fired yet, its
    // round trip overlaps the data fetches instead of serializing after them.
    teamModule(),
    // R51 — NFL-week memory; LAZY_ONLY in the perf budget, so never static.
    import('../league-rosters.js'),
    wantsLine ? getLineReport() : Promise.resolve(null),
    // R71 — the post-game review module (LAZY_ONLY: kept off the boot graph);
    // primed here so first paint can carry the OVER / UNDER / MET chip. Absent
    // review.json or a failed import resolves to null and no chip renders.
    import('../review.js').then((m) => m.primeReview().then(() => m)).catch(() => null),
  ]);
  const reviewMod = reviewRes.status === 'fulfilled' ? reviewRes.value : null;
  // R72 — REVIEW needs a graded week; {weeks, week, on} is per-mount state.
  const rv = reviewMod ? reviewMod.reviewState() : null;
  reviewSortAvailable = !!rv;
  // null = not asked yet; false = asked and absent/unavailable; else the doc.
  let lineDoc = lineRes.status === 'fulfilled' ? (lineRes.value || (wantsLine ? false : null)) : false;
  if (projRes.status !== 'fulfilled') {
    stateMsg(el, 'Players unavailable — the projection feed did not load.');
    return;
  }
  if (teamModRes.status !== 'fulfilled') {
    // No silent fallback: the price sheet MUST come from the same bridge the
    // draft room uses, so a missing module is reported, never approximated.
    stateMsg(el, 'Players unavailable — the pricing module did not load.');
    return;
  }
  const { cfgFromProfile } = teamModRes.value;
  const data = projRes.value;
  const weekly = weeklyRes.status === 'fulfilled' ? weeklyRes.value : null;

  const players = (data && Array.isArray(data.players)) ? data.players : [];
  if (players.length === 0) {
    stateMsg(el, 'No player projections yet.');
    return;
  }

  // gsis_id -> weekly entry ({receptions_prior, weeks[18]}). Empty map ==
  // weekly layer off (hide scoreseg + WEEKS toggles, PPR-only).
  const weeklyById = new Map();
  if (weekly && Array.isArray(weekly.players)) {
    weekly.players.forEach((w) => weeklyById.set(String(w.gsis_id), w));
  }

  const hasWeekly = weeklyById.size > 0;

  // AI insights ({players:{id:{trajectory_adj,...}}}) — only real when populated.
  const aiInsights = (aiRes.status === 'fulfilled' && aiRes.value
    && aiRes.value.players && Object.keys(aiRes.value.players).length > 0)
    ? aiRes.value.players : null;
  // player_history fallback for trend when a player has no ai_insights entry.
  const history = (histRes.status === 'fulfilled' && histRes.value && histRes.value.players)
    ? histRes.value.players : null;
  const teamStrength = (strRes.status === 'fulfilled' && strRes.value && strRes.value.ratings)
    ? strRes.value : null;

  // Current week for rest-of-season math: the pipeline's week from
  // game_predictions (defaults to 1 preseason -> RoS == full-season remaining).
  let currentWk = 1;
  if (predRes.status === 'fulfilled' && predRes.value && predRes.value.week != null) {
    const w = Number(predRes.value.week);
    if (Number.isFinite(w)) currentWk = Math.min(18, Math.max(1, Math.round(w)));
  }
  // R51 — Sleeper's regular-season week overrides (LINEUP's rule).
  if (rostersRes.status === 'fulfilled' && rostersRes.value) {
    const { loadNflWeek, defaultLineupWeek } = rostersRes.value;
    const sleeperWk = defaultLineupWeek(loadNflWeek(), 18);
    if (sleeperWk != null) currentWk = sleeperWk;
  }
  const weeklyModelName = weekly && weekly.model && weekly.model.name != null
    ? String(weekly.model.name) : null;
  const aiCopy = hasWeekly ? aiPlusCopy(weeklyModelName) : null;
  const weekSortLabel = `WK ${currentWk}`;

  /* ---- R21-B2 layers (both optional; each hides itself when its feed is
   * absent, exactly like the REL2 layers above) --------------------------- */

  // THIS league decides which weeks are the playoffs. No profile saved ->
  // DEFAULT_PROFILE (weeks 15-17); an imported Sleeper league moves the window.
  const profile = loadProfile();
  /* R29 — stamp THIS LEAGUE's own scoring rules onto the weekly entries, once.
   * withLeagueExtras adds `extra_pts` per player (completions x the league's
   * pass_cmp rate) so every conversion below prices the same quarterback
   * identically, without threading a rate through eight signatures — which is
   * the change whose half-done version R19's QA caught. It must sit AFTER
   * loadProfile(): stamping before the league is known would price every
   * league at zero. A league that does not score pass_cmp gets the identical
   * Map back, so nothing downstream can tell this ran. */
  const weeklyPriced = withLeagueExtras(weeklyById, profile);
  // Taken from the module, never restated here, so the legend's week range and
  // the chips' week range cannot drift apart.
  const playoffWk = playoffWindow(profile);

  // data/adp.json: the drafter market. `auction_value` is a MARKET PRICE —
  // DISPLAY ONLY (validate_data.py MARKET_PRICE_FIELDS). It is read here to be
  // shown and to give our own price something to sit beside; it never reaches
  // model(), sortVal() or any number this view computes.
  const adpDoc = (adpRes.status === 'fulfilled' && adpRes.value
    && Array.isArray(adpRes.value.players)) ? adpRes.value : null;
  // OUR budget: the dollars OURS is denominated in. The LeagueProfile carries no
  // budget field, so this is the app default — the SAME default the TEAM tab's
  // draft room opens on (app/views/team.js draftCfg.budget), which is what makes
  // one player cost one price across the two tabs.
  const OUR_BUDGET = DEFAULT_BUDGET;
  // The MARKET board's own budget, or null when ESPN publishes none. This is
  // never used to price OURS — it is only what the market number is restated
  // FROM. (Before R24 it was used for both, so OURS was quoted in ESPN's
  // dollars under a tooltip that called them the user's.)
  const marketBoardBudget = adpDoc && Number(adpDoc.auction_budget) > 0
    ? Number(adpDoc.auction_budget) : null;
  const marketBoardTeams = adpDoc && Number.isFinite(Number(adpDoc.league_size))
    ? Number(adpDoc.league_size) : 12;
  // id -> auction_value. A null/0/absent price is NOT recorded: "ESPN does not
  // price this player" must stay distinguishable from "$0".
  const auctionById = new Map();
  if (adpDoc) {
    adpDoc.players.forEach((r) => {
      if (!r || r.gsis_id == null || r.auction_value == null) return;
      const v = Number(r.auction_value);
      if (Number.isFinite(v) && v > 0) auctionById.set(String(r.gsis_id), v);
    });
  }
  const hasValue = auctionById.size > 0;
  const unrankedRows = adpDoc ? unrankedHighAdp(adpDoc.players, players) : [];

  let scoring = hasWeekly ? loadScoring() : 'ppr';
  const PAGE = 60;              // initial cards + SHOW MORE step (phone perf)
  let shownCap = 60;
  let active = 'ALL';
  let aiOn = hasWeekly ? loadAiPref() : false;
  let sortKey = 'proj';
  let sortDir = 'desc';
  const hasRookieFlag = players.some((p) => typeof p.rookie === 'boolean');
  let rookiesOnly = false;
  // R47 — the scoring toggle is LOCKED to the saved league's rec value
  // (team-logic loadScoringMode is league-aware); the seg renders disabled.
  const scoringLocked = scoringLockedToLeague();

  /* R47 — K and DEF on PLAYERS. Rows come from the K/DST contract, priced
   * under the SAVED league profile by app/kdst.js (a league-scored season
   * total — never through the offence conversion, exactly as TEAM/LINEUP/
   * GRADE seat them). Fetched LAZILY on the first K/DEF chip tap so the
   * #/players cold-load budget (8 contracts, a reviewed ceiling) does not
   * move. An unscored row (the league prices none of its stats) is refused a
   * card — no honest number, no card. */
  let kdstRows = [];
  let kdstState = 'idle'; // idle | loading | ready | failed
  async function ensureKdst() {
    if (kdstState !== 'idle') return;
    kdstState = 'loading';
    try {
      const kdst = await import('../kdst.js');
      const doc = await kdst.getKdstProjections();
      const idx = kdst.shapeKdst(doc, profile);
      const rows = [];
      for (const pos of ['K', 'DEF']) {
        for (const e of idx.byPosition[pos] || []) {
          if (e.unscored) continue;
          rows.push({
            gsis_id: e.id, name: e.name, team: e.team, position: pos,
            proj_points: e.seasonPoints, kdst: e,
          });
        }
      }
      kdstRows = rows;
      kdstState = 'ready';
    } catch (err) {
      kdstState = 'failed';
    }
    paintList();
  }

  /* R49 — SLEEPER'S ESTIMATE (and the SCENARIO candidate) beside OURS on
   * every card. Owner's decision: display-only, never an input. The doc is
   * ~1 MB (every pool player x 18 weeks of stat lines), so it is fetched
   * LAZILY AFTER THE FIRST PAINT — never inside the mount's allSettled — and
   * the list repaints once when it lands. meta.json rides the same idle
   * phase: its projection_baseline.rule is the only cause the gap reason
   * may cite. 404 is a normal state (the daily runner may not have produced
   * the file yet): the cards simply carry no Sleeper cell. The shaped index
   * is priced under the SAVED league; with no league saved it follows the
   * PPR/HALF/STD toggle so the two numbers stay in one unit. */
  let sleeperMod = null;
  let sleeperDoc = null;
  let baselineRule = null;
  let shipped = { mode: 'gated' }; // R49 follow-up — which number OURS is
  let sleeperState = 'idle'; // idle | loading | ready | failed
  const _sleeperIdx = new Map(); // scoring mode -> shapeSleeper(...)
  function sleeperIndex() {
    if (!sleeperMod || !sleeperDoc) return null;
    if (_sleeperIdx.has(scoring)) return _sleeperIdx.get(scoring);
    let prof = profile;
    if (isDefaultProfile(profile) && scoring !== 'ppr') {
      prof = normalizeProfile({
        ...profile,
        scoring: { ...profile.scoring, rec: scoring === 'half' ? 0.5 : 0 },
      });
    }
    const idx = sleeperMod.shapeSleeper(sleeperDoc, prof);
    _sleeperIdx.set(scoring, idx.ok ? idx : null);
    return _sleeperIdx.get(scoring);
  }
  async function ensureSleeper() {
    if (sleeperState !== 'idle') return;
    sleeperState = 'loading';
    try {
      const [mod, metaDoc] = await Promise.all([
        import('../sleeper-proj.js'),
        getMeta().catch(() => null),
      ]);
      sleeperMod = mod;
      // The rule OURS actually follows: the candidate's in candidate mode,
      // the shipped_rule otherwise — never the candidate's rule for a gated OURS.
      shipped = mod.shippedMode(metaDoc);
      baselineRule = shipped.oursRule;
      sleeperDoc = await mod.getSleeperProjections();
      sleeperState = 'ready';
    } catch (err) {
      sleeperState = 'failed';
    }
    // The module alone unlocks the SCENARIO cells; the doc adds Sleeper's.
    if (sleeperMod) paintList();
  }

  /** Splice the R49 rows into a card — a no-op until the lazy module lands. */
  function withEstimateRowLazy(cardHtml, rowsHtml) {
    return rowsHtml && sleeperMod ? sleeperMod.withEstimateRow(cardHtml, rowsHtml) : cardHtml;
  }

  /** The R49 rows for one pool record, or '' before the lazy module lands. */
  function estimateRows(p) {
    if (!sleeperMod) return '';
    const id = String(p.gsis_id);
    const w = weeklyPriced.get(id);
    const base = Number(p.proj_points);
    // OURS = the league-priced shipped number (BASE — AI+ is a display toggle
    // and must not leak into the candidate's pricing ratio).
    const shippedPts = p.kdst ? (Number(p.proj_points) || 0) : projSeason(p, w, scoring);
    const candidateMode = shipped.mode === 'candidate';
    const extra = extraPtsOf(w);
    const sc = (p.kdst || candidateMode) ? null : sleeperMod.scenarioOf(p, { shipped: shippedPts, extra });
    const gt = (p.kdst || !candidateMode) ? null : sleeperMod.gatedOf(p, { shipped: shippedPts, extra });
    const idx = sleeperIndex();
    const sl = idx ? (idx.byAppId.get(id) || null) : null;
    const moves = (p.kdst || (!sc && !candidateMode)) ? '' : sleeperMod.fmtMoves(sleeperMod.scenarioMoves(p, 3));
    if (!sc && !gt && !idx && !moves) return '';
    // In candidate mode OURS carries its own band (low/high ARE the candidate's).
    const ratio = base > 0 ? shippedPts / base : 1;
    const lo = Number(p.low);
    const hi = Number(p.high);
    const oursSd = candidateMode && Number.isFinite(lo) && Number.isFinite(hi) && hi >= lo
      ? ((hi - lo) / 2) * ratio : null;
    let oursWk = null;
    if (w && Array.isArray(w.weeks)) {
      const wi = w.weeks.findIndex((x) => Number(x && x.wk) === currentWk);
      if (wi >= 0) {
        const conv = weeklyPoints(w, shippedPts, base);
        oursWk = Number.isFinite(Number(conv[wi])) ? Number(conv[wi]) : null;
      }
    }
    const scRatio = sc && shippedPts > 0 ? sc.points / shippedPts : null;
    const gtRatio = gt && shippedPts > 0 ? gt.points / shippedPts : null;
    return sleeperMod.renderEstimateRow({
      mode: shipped.mode,
      ours: shippedPts,
      oursSd,
      scenario: sc,
      gated: gt,
      sleeperLoaded: Boolean(idx),
      sleeper: sl ? sl.season : null,
      week: currentWk,
      oursWk,
      scenarioWk: sc && oursWk != null && scRatio != null ? oursWk * scRatio : null,
      gatedWk: gt && oursWk != null && gtRatio != null ? oursWk * gtRatio : null,
      sleeperWk: sl ? sleeperMod.sleeperWeek(sl, currentWk) : null,
      moves,
      reason: idx ? sleeperMod.gapReason(shippedPts, sl ? sl.season : null, { baselineRule }) : '',
    });
  }

  /** trajectory_adj insight for a player id (ai_insights first, else history). */
  function trajFor(id) {
    if (aiInsights && aiInsights[id] && aiInsights[id].trajectory_adj) {
      return aiInsights[id].trajectory_adj;
    }
    if (history && history[id] && history[id].trajectory) return history[id].trajectory;
    return null;
  }

  const head =
    '<header class="view-head">' +
      '<h1 class="view-title">PLAYER PROJECTIONS</h1>' +
      `<span class="view-sub">${data.season != null ? data.season : ''} · SEASON POINTS</span>` +
    '</header>';

  /**
   * Build the render model for a player at the current scoring mode.
   * Returns { player (scaled), weekly, trend, sos }.
   *  - scoring rescale: whole card scales by season_adj/season_ppr (ppr==0 -> 1)
   *  - AI+ (R51) never touches these; paintList swaps the headline instead.
   */
  function model(p) {
    const id = String(p.gsis_id);
    const w = weeklyPriced.get(id);
    const ppr = Number(p.proj_points);
    const scoreAdj = projSeason(p, w, scoring);
    const scoreRatio = ppr > 0 ? scoreAdj / ppr : 1;
    const player = {
      ...p,
      proj_points: scoreAdj,
      low: Number(p.low) * scoreRatio,
      high: Number(p.high) * scoreRatio,
    };
    const trend = trendLabel(trajFor(id));
    const sos = sosOf(id);
    return { player, weekly: !!w, trend, sos };
  }

  // R70 — the legend sentence rides beside the AI+ note only while the report
  // is actually available for this week (nothing is promised that is not shown).
  const lineLegendHtml = () => (lineDoc && lineReportTeams(lineDoc, currentWk)
    ? `<div class="line-legend">${esc(LINE_LEGEND)}</div>` : '');

  const _wkCache = new Map();
  function weekOf(id) {
    const key = `${scoring}|${id}`;
    if (_wkCache.has(key)) return _wkCache.get(key);
    const v = weekValue(_projById.get(id), weeklyPriced.get(id), scoring, currentWk);
    _wkCache.set(key, v);
    return v;
  }

  // Strength-of-schedule never changes for the life of the mount (weekly +
  // teamStrength are static), so memoize it: the SoS sort otherwise recomputes
  // the same value O(n log n) times per paint across ~450 players.
  const _sosCache = new Map();
  function sosOf(id) {
    if (_sosCache.has(id)) return _sosCache.get(id);
    const v = teamStrength ? strengthOfSchedule(weeklyPriced.get(id), teamStrength) : null;
    _sosCache.set(id, v);
    return v;
  }

  // Rest-of-season value (remaining-week projection sum, rescaled to the active
  // scoring mode by rosValue — R30b). null when this player has no weekly data.
  // Bye excluded. Keyed by MODE as well as id, the way _ourCache already is:
  // the scoring toggle changes the number, so a mode flip must never hand back
  // the previous table's sum.
  const _rosCache = new Map();
  function rosOf(id) {
    const key = `${scoring}|${id}`;
    if (_rosCache.has(key)) return _rosCache.get(key);
    const v = rosValue(_projById.get(id), weeklyPriced.get(id), scoring, currentWk);
    _rosCache.set(key, v);
    return v;
  }

  // Fantasy-playoff SoS report per player — static per mount (weekly, strength
  // and the league profile are all fixed here), so memoized like SoS above.
  // A player with no weekly row / no rated window game caches a null and the
  // chip renders as absent.
  const _poCache = new Map();
  function playoffOf(id) {
    if (_poCache.has(id)) return _poCache.get(id);
    const v = teamStrength
      ? playoffSos(weeklyPriced.get(id), teamStrength, profile) : null;
    _poCache.set(id, v);
    return v;
  }

  // OUR auction price sheet, per scoring mode. Deliberately the SAME inputs the
  // TEAM tab's draft room uses — the ADP board rows that carry a gsis_id, priced
  // by scoring-adjusted season points over the league profile's roster — so a
  // player costs the same dollars on both surfaces instead of two engines
  // disagreeing about one number. (tests/feature/players_view.test.mjs proves
  // the equality against createAuction()'s own fair map on the committed data.)
  //
  // Priced from OUR points only: the market's dollars sit BESIDE this number on
  // the card, never inside it. AI+ deliberately does not move it either — the
  // draft room does not apply AI, and a price sheet that shifted with a display
  // toggle would be a different number on every screen.
  //
  // R21 FIX — THE SHAPE ARGUMENT. This used to hand fairDollars the raw
  // LeagueProfile while the draft room handed it rosterShape(draftCfg), and
  // app/auction.js reads `shape.size` when it has one and falls back to
  // geometry.all.length when it does not. For a league whose roster_positions
  // include K and DEF those two disagree (15 vs 13), which moves poolN, which
  // moves `spread`, which moves EVERY dollar on the sheet — so the Sleeper
  // leagues this release imports saw a different OURS price on PLAYERS than on
  // TEAM for the same player. Both call sites now build the shape the same way,
  // from the same bridge, so they cannot drift again.
  const _ourShape = rosterShape(cfgFromProfile(profile).cfg);
  const _projById = new Map(players.map((p) => [String(p.gsis_id), p]));
  const _ourCache = new Map();
  function ourDollars(mode) {
    if (_ourCache.has(mode)) return _ourCache.get(mode);
    let map = new Map();
    const pool = adpDoc
      ? adpDoc.players.filter((r) => r && r.gsis_id != null)
      : [];
    if (pool.length) {
      const adjOf = (r) => {
        const id = String(r.gsis_id);
        const p = _projById.get(id);
        if (!p) return 0;                  // on the board, not in our projections
        return projSeason(p, weeklyPriced.get(id), mode);
      };
      map = fairDollars(pool, adjOf, profile.shape.teams, OUR_BUDGET, _ourShape);
    }
    _ourCache.set(mode, map);
    return map;
  }

  /** The R21-B2 adornment row for one player id, or '' when neither half has
   * anything honest to say. */
  // R35 — read once per mount: browsing must not re-parse storage per card.
  const rostered = myRosterIds();

  function extraRow(id) {
    const mine = renderRosterBadge(rostered.has(id));
    const po = renderPlayoffSos(playoffOf(id));
    const lg = renderLeagueExtra(weeklyPriced.get(id));
    const val = renderValue({
      ours: ourDollars(scoring).get(id),
      auction: auctionById.get(id),
      teams: profile.shape.teams,
      budget: OUR_BUDGET,
      board: marketBoardTeams,
      boardBudget: marketBoardBudget,
    });
    return mine + po + lg + val;
  }

  /** Sort key value for a player under the active sort. */
  function sortVal(p) {
    const id = String(p.gsis_id);
    if (sortKey === 'trend') {
      const t = trajFor(id);
      const tl = t ? trendLabel(t) : null;
      // Rank by the signed adjustment magnitude+direction: use ai value if
      // present, else slope; flat/absent sinks to the middle (0).
      if (t && Number.isFinite(Number(t.value))) return Number(t.value);
      if (tl && Number.isFinite(Number(tl.slope_pts_per_yr))) return Number(tl.slope_pts_per_yr);
      return 0;
    }
    if (sortKey === 'sos') {
      const s = sosOf(id);
      return s == null ? -Infinity : s; // players without SoS sink on desc
    }
    if (sortKey === 'review') { // R72 — null (no row / DNP) sorts last
      return rv ? reviewMod.playerReviewDelta(id, rv.week) : null;
    }
    if (sortKey === 'ros') {
      const r = rosOf(id);
      return r == null ? -Infinity : r.points; // no weekly data sinks on desc
    }
    if (aiOn) {
      const wv = weekOf(id);
      return wv ? wv.points : null;
    }
    // proj: the season number the card shows.
    //
    // R25-F3 measured, and REJECTED, a narrower `projPoints(p)` here that
    // returned the same double without model()'s object spread / trendLabel /
    // sosOf — on the theory that decorating all ~300 players to render only
    // shownCap of them was the cost. It is not: A/B over 360 repaints per arm
    // moved the ALL+PROJ repaint 10.3 -> 10.0 ms on iPad and 9.9 -> 9.9 ms on
    // phone, inside the run-to-run band, because paintList's own string
    // building is 9.4 ms of the ~10 ms and the decorate pass is ~0.2 ms of it.
    // Left as model() rather than keeping a second copy of the arithmetic in
    // sync for no measurable gain.
    return model(p).player.proj_points;
  }

  // The optional Duo search works on the entire pool, before the render cap.
  let search = '';
  el.addEventListener('input', event => {
    if (event.target.id !== 'duo-player-search') return;
    search = event.target.value.trim().toLowerCase();
    shownCap = PAGE;
    paintList();
  });

  // Render the card list for the active filter + sort into #players-list.
  function paintList() {
    // R70 — the LINE REPORT for THIS week (null when absent/unavailable/other week).
    const lineTeams = aiOn && lineDoc ? lineReportTeams(lineDoc, currentWk) : null;
    // R47 — the K/DST rows join the pool once loaded (ALL includes them too).
    const pool = kdstRows.length ? players.concat(kdstRows) : players;
    let base = (active === 'ALL'
      ? pool
      : pool.filter((p) => String(p.position).toUpperCase() === active));
    // rookie !== true excludes both veterans AND unstamped unknowns — a player
    // whose status we do not know must not appear under a filter that asserts it.
    if (rookiesOnly) base = base.filter((p) => p.rookie === true);
    if (search) base = base.filter(p => [p.name, p.team, p.position]
      .some(value => String(value || '').toLowerCase().includes(search)));
    // R72 — REVIEW hides graded rows whose verdict chip is off; ungraded/DNP stay.
    const reviewSort = sortKey === 'review' && !!rv;
    if (reviewSort) base = base.filter((p) => reviewMod.verdictPasses(String(p.gsis_id), rv));
    // Decorate–sort–undecorate: compute each player's sort key ONCE (n calls),
    // then sort by the cached number — instead of recomputing sortVal (which can
    // do SoS/trend/model work) O(n log n) times inside the comparator.
    const byWeek = aiOn && sortKey === 'proj';
    const filtered = base
      .map((p, i) => ({
        p,
        i,
        sv: sortVal(p),
        tb: byWeek ? model(p).player.proj_points : 0,
      }))
      .sort((a, b) => {
        if (reviewSort) return reviewMod.compareReviewDelta(a.sv, b.sv, sortDir) || (a.i - b.i);
        const tie = String(a.p.gsis_id) < String(b.p.gsis_id) ? -1 : 1;
        // R51 — null sorts last either way; season breaks ties.
        const an = a.sv == null;
        const bn = b.sv == null;
        if (an || bn) return (an - bn) || tie;
        const d = (b.sv - a.sv) || (b.tb - a.tb);
        const signed = sortDir === 'asc' ? -d : d;
        return signed || tie;
      })
      .map((x) => x.p);
    const listEl = el.querySelector('#players-list');
    if (!listEl) return;
    // Render cap: an unbounded list painted a ~90k-px page on phones. Show the
    // top slice and let SHOW MORE extend it; filters/sorts reset the cap.
    const capped = filtered.slice(0, shownCap);
    const more = filtered.length - capped.length;
    listEl.innerHTML = capped.length
      ? capped.map((p) => {
          const id = String(p.gsis_id);
          const m = model(p);
          // RoS chip under the RoS sort (legible sort) and under AI+ (R51).
          const ros = (aiOn || sortKey === 'ros') ? rosOf(id) : null;
          const card = withReviewRow(withEstimateRowLazy(withExtraRow(renderPlayerCard(m.player, {
            weekly: m.weekly, trend: m.trend, sos: m.sos, ros,
          }), extraRow(id)), estimateRows(p)), reviewMod
            // R72 — season tally on every card; REVIEW shows the selected week
            ? reviewMod.renderSeasonTally(id) + reviewMod.renderPlayerReview(id, reviewSort ? rv.week : undefined)
            : '');
          if (!aiOn) return card;
          const wv = weekOf(id);
          const headed = withWeekHeadline(card, currentWk, weekOf(id), m.player.proj_points);
          return withLineChips(headed, lineChipsHtml(lineTeams, p.team, wv && wv.opp));
        }).join('')
        + (more > 0
          ? `<button type="button" class="load-more" data-act="show-more">SHOW ${Math.min(more, PAGE)} MORE <span class="cd-meta">(${more} remaining)</span></button>`
          : '')
      : search ? '<div class="state">No players match this search and the active filters.</div>'
      : (rookiesOnly
        ? '<div class="state">No RANKED rookies yet — a rookie has no measured '
          + 'NFL production, so no projection and no rank until real 2026 usage '
          + 'exists. The depth-chart starters below are the facts we do have.</div>'
        : ((active === 'K' || active === 'DEF') && kdstState !== 'ready'
          ? (kdstState === 'failed'
            ? '<div class="state">K/DST projections did not load this visit — nothing '
              + 'is shown rather than a made-up number. Reload to retry.</div>'
            : '<div class="state state--loading">Loading K/DST projections…</div>')
          : '<div class="state">No players at that position.</div>'));
    // R45: the facts strip is a rookies-only surface — visible exactly when
    // the filter that asks about rookies is on.
    const rsEl = el.querySelector('#rookie-starters');
    if (rsEl) rsEl.hidden = !rookiesOnly;
  }

  el.innerHTML =
    head +
    renderLegend({ window: teamStrength && hasWeekly ? playoffWk : null, hasValue, aiCopy }) +
    (hasWeekly ? renderScoreSeg(scoring, scoringLocked) : '') +
    (hasWeekly ? aiSegRow(aiOn) : '') +
    filterRow(active) +
    (hasRookieFlag ? rookieRow(rookiesOnly) : '') +
    sortRow(sortKey, sortDir, aiOn ? weekSortLabel : null) +
    '<div id="review-controls"></div>' +
    (aiOn && aiCopy ? `<div class="ai-note">${esc(aiCopy)}</div>${lineLegendHtml()}` : '') +
    '<div id="players-list" class="card-list"></div>' +
    '<div id="rookie-starters" hidden></div>' +
    renderUnranked(unrankedRows);
  paintList();

  // R49 — Sleeper's estimate lands AFTER the first paint (idle), never on the
  // critical path; the cards repaint once. Same idle/timeout shape as the
  // module warm at the top of this file (Safari has no requestIdleCallback).
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(() => { ensureSleeper(); }, { timeout: 2000 });
  } else {
    setTimeout(() => { ensureSleeper(); }, 800);
  }

  // R45 — the facts strip is fetched LAZILY on the first filter toggle: the
  // rookies-only surface is the only reader, and the #/players cold budget
  // (8 contracts, tests/perf/budget.spec.mjs) is a reviewed ceiling this
  // strip has no business raising. 404-graceful: an older deploy without the
  // file simply shows no strip.
  let rsFetched = false;
  const rk = el.querySelector('#rookies-only');
  if (rk) {
    rk.addEventListener('change', () => {
      rookiesOnly = rk.checked;
      shownCap = PAGE;
      if (rookiesOnly && !rsFetched) {
        rsFetched = true;
        getRookieStarters().then((doc) => {
          const rsHost = el.querySelector('#rookie-starters');
          if (rsHost) {
            rsHost.innerHTML = renderRookieStarters(doc);
            rsHost.hidden = !rookiesOnly;
          }
        }).catch(() => { /* absent feed -> no strip, never a blank view */ });
      }
      paintList();
    });
  }

  // Wire the filter chips (event delegation on the filter row).
  const pf = el.querySelector('.posfilter');
  if (pf) {
    pf.addEventListener('click', (e) => {
      const btn = e.target.closest('.pf-chip');
      if (!btn) return;
      active = btn.dataset.pos;
      shownCap = PAGE;
      // R47 — first K/DEF tap pulls the K/DST contract (lazy, once).
      if ((active === 'K' || active === 'DEF') && kdstState === 'idle') ensureKdst();
      pf.querySelectorAll('.pf-chip').forEach((c) => {
        const on = c === btn;
        c.classList.toggle('pf-chip--active', on);
        c.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      paintList();
    });
  }

  // Wire the sort control. Clicking a new key selects it (desc); clicking the
  // active key toggles direction. The node persists — only its inner buttons
  // are repainted, so the single listener stays live.
  const ss = el.querySelector('.sortseg');
  if (ss) {
    ss.addEventListener('click', (e) => {
      const btn = e.target.closest('.sort-chip');
      if (!btn) return;
      const key = btn.dataset.sort;
      if (key === sortKey) {
        sortDir = sortDir === 'desc' ? 'asc' : 'desc';
      } else {
        sortKey = key;
        sortDir = 'desc';
      }
      ss.innerHTML = sortChips(sortKey, sortDir, aiOn ? weekSortLabel : null);
      paintReviewControls();
      paintList();
    });
  }

  // R72 — WK / verdict chips (bound on the per-mount host, never on `el`).
  const rvHost = el.querySelector('#review-controls');
  function paintReviewControls() {
    if (rvHost) rvHost.innerHTML = sortKey === 'review' && rv ? reviewMod.renderReviewControls(rv) : '';
  }
  if (rvHost && rv) {
    reviewMod.bindReviewControls(rvHost, rv, () => { shownCap = PAGE; paintReviewControls(); paintList(); });
  }

  // Wire the scoring seg (only rendered when weekly data exists).
  const seg = el.querySelector('.scoreseg');
  if (seg) {
    seg.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-scoring]');
      if (!btn) return;
      // R47 — locked to the saved league's rec value: the toggle is inert.
      if (scoringLocked) return;
      const mode = btn.dataset.scoring;
      if (!SCORING_SET.has(mode) || mode === scoring) return;
      scoring = mode;
      saveScoring(mode);
      seg.querySelectorAll('button[data-scoring]').forEach((b) => {
        const on = b === btn;
        b.classList.toggle('scoreseg--active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      paintList();
    });
  }

  // Wire the AI+ toggle (weekly layer only): headline, sort, chip, note.
  const aiSeg = el.querySelector('.aiseg');
  if (aiSeg) {
    aiSeg.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-ai]');
      if (!btn) return;
      const on = btn.dataset.ai === 'on';
      if (on === aiOn) return;
      aiOn = on;
      saveAiPref(on);
      aiSeg.querySelectorAll('button[data-ai]').forEach((b) => {
        const act = (b.dataset.ai === 'on') === on;
        b.classList.toggle('aiseg--active', act);
        b.setAttribute('aria-pressed', act ? 'true' : 'false');
      });
      // Toggle the explainer note without a full re-render.
      const note = el.querySelector('.ai-note');
      if (on && !note) {
        const anchor = el.querySelector('.sortseg') || el.querySelector('.posfilter');
        if (anchor) anchor.insertAdjacentHTML('afterend', `<div class="ai-note">${esc(aiCopy)}</div>${lineLegendHtml()}`);
      } else if (!on && note) {
        note.remove();
      }
      if (!on) { const lg = el.querySelector('.line-legend'); if (lg) lg.remove(); }
      // R70 — first AI+ turn-on this mount: read the LINE REPORT, then repaint
      // the list (and add the legend) if AI+ is still on when it lands.
      if (on && lineDoc === null) {
        lineDoc = false;
        getLineReport().then((doc) => {
          lineDoc = doc || false;
          if (!aiOn || !el.isConnected) return;
          paintList();
          const n = el.querySelector('.ai-note');
          if (n && !el.querySelector('.line-legend')) n.insertAdjacentHTML('afterend', lineLegendHtml());
        }).catch(() => { lineDoc = false; });
      }
      const sortSeg = el.querySelector('.sortseg');
      if (sortSeg) sortSeg.innerHTML = sortChips(sortKey, sortDir, on ? weekSortLabel : null);
      paintList();
    });
  }

  // Wire SHOW MORE. Delegated on #players-list, NOT on `el`.
  //
  // R25-F3 — MOUNT RETENTION. `el` is the router's permanent #view element:
  // app/main.js resolves the same node on every navigation and never tears a
  // view down, so a listener registered on it outlives its mount forever. That
  // one listener's closure captures this whole mount scope (players,
  // weeklyById, the _sos/_ros/_po/_our caches, ...), which in turn keeps the
  // four control-row nodes and their listeners reachable — measured at +5.0
  // live listeners, +32 retained Nodes and +0.085 MiB per visit to this tab,
  // perfectly linear over 10 visits and growing without bound.
  // #players-list is created fresh by the innerHTML write above and is dropped
  // by the next mount's write, so the same delegation costs nothing permanent.
  // The SHOW MORE button is always inside #players-list (paintList emits it
  // there), so the click still reaches this handler by bubbling, unchanged.
  const listEl = el.querySelector('#players-list');
  if (listEl) {
    listEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act="show-more"]');
      if (!btn) return;
      shownCap += PAGE;
      paintList();
    });
  }

  // Wire the per-card WEEKS toggles (delegation on the persistent list node).
  if (listEl && hasWeekly) {
    listEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.p-expand');
      if (!btn) return;
      const card = btn.closest('.card.player');
      if (!card) return;
      const open = btn.getAttribute('aria-expanded') === 'true';
      let strip = card.querySelector('.wkstrip');
      if (!open && !strip) {
        const p = players.find((pl) => String(pl.gsis_id) === card.dataset.gsis);
        const w = weeklyPriced.get(card.dataset.gsis);
        if (!p || !w) return; // no weekly row — leave the card collapsed
        // Match the card's scoring ratio so the strip agrees with the card.
        const ppr = Number(p.proj_points);
        const scoreAdj = projSeason(p, w, scoring);
        const scoreRatio = ppr > 0 ? scoreAdj / ppr : 1;
        btn.insertAdjacentHTML('afterend', renderWeekStrip(w.weeks, scoreRatio));
        strip = card.querySelector('.wkstrip');
      }
      btn.setAttribute('aria-expanded', open ? 'false' : 'true');
      if (strip) strip.style.display = open ? 'none' : '';
    });
  }
}

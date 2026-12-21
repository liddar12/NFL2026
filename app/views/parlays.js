/* app/views/parlays.js — the PARLAYS view (#/parlays).
 *
 * Fetches built parlays and paints one .card.parlay per parlay, split by scope
 * via a .scopeseg segmented control (GAME / WEEK). GAME shows scope==="game"
 * parlays; WEEK shows scope==="week". The contract guarantees >=3 of each.
 *
 * REL3: a LEG-COUNT selector (.legseg) filters the active scope by number of
 * legs. Same-game (GAME) parlays are 2-leg; cross-game (WEEK) parlays come in
 * 2..7-leg buckets from the pipeline. The selector is built from the leg counts
 * actually present in the active scope (plus ALL), so it never offers an empty
 * bucket. A short .legend explains leg / MODEL / IMPL / EV / tier — see the
 * legend() docblock for the honesty contract behind that wording. Filtering is
 * client-side.
 *
 * R51: every leg carries its pricing honesty on the card (annotateLegs):
 *   - a SPREAD leg shows a NO EDGE chip (the cover model measured below coin-
 *     flip on 2023-25 and the leg is priced flat at 50); the leg's edge_note
 *     from the feed is the chip's tooltip;
 *   - a PROP leg shows a provenance line: calibrated pricing from this week's
 *     projected yards (gate-verified on 2023-25), or "seed pricing" when the
 *     feed says pricing === "seed" (or carries no pricing field at all — a
 *     pre-R51 document was seed-priced by construction).
 *
 * R72: the post-game review's five outcome BUCKETS (all hit / push / partial /
 * all missed / pending) as a summary card ABOVE the list — a sibling painted
 * into #parlay-buckets, never the list's first child — whose chips filter the
 * painted list alongside scope + leg count (tap again to clear). Counts come
 * from summary.parlays.buckets and each card's bucket from its own review row
 * (app/review.js readers); this view never derives a bucket from legs.
 *
 * R73: PARLAY HISTORY. A .wkbar of week chips (the slate's idiom) lists every
 * week in data/parlays/index.json plus the current parlays.json week. The
 * DEFAULT week is parlays.json's own week — the pipeline rule (the earliest
 * week not entirely FINAL) — never the index's current_week, which can lag a
 * run behind; when they differ, parlays.json wins silently. Tapping a past
 * week loads its archive file (data/parlays/2026_wkNN.json, via data.js's
 * promise cache, ONLY on the tap — never on a cold mount) and paints the same
 * cards through the same renderer, so scope, leg count, the R72 buckets and
 * the R71 marks all keep working on the selected week (every review reader is
 * keyed by week). Under the bucket card, the $100 flat-stake P&L line for the
 * active scope, read from summary.parlays.stake_100 (display only). Index
 * absent (404): the current week alone, no chips. Archive absent: a .state
 * message — never a blank page.
 *
 * R75: two more controls over the SAME painted list, in the idiom the leg-count
 * chips already set.
 *   TIER   .tierseg chips (ALL / LOW / MEDIUM / HIGH) reading each parlay's own
 *          confidence_tier. Built from the tiers PRESENT in the active scope,
 *          so it never offers an empty bucket (the current slate is mostly LOW;
 *          a HIGH chip appears only on a week that has one).
 *   SORT   .sortseg chips: SLATE, MODEL EV (desc), $100 (desc), LEGS (asc).
 *          SLATE is the DEFAULT and is the document's own order: enabling a
 *          sort is not the same as reordering the page for everyone, so the
 *          view a returning user opens is unchanged until they choose.
 *          The $100 chip appears only once app/review.js has resolved, because
 *          the dollar figure is the BUILDER's (each row's `money` block) and
 *          this view never prices a parlay itself; it sorts by the number the
 *          card shows (dataset.rvPay), so what you sort is what you read.
 * Both compose with scope + leg count + bucket + week, and both reset with the
 * week for the same reason the leg chips do: the chips are per-week.
 *
 * R90 — FIRST SCREEN. Measured at 402x874 the first curated card started at
 * 1,217 px: seven control surfaces plus a 465 px always-open glossary stood
 * between the header and the first bet, so the opening viewport showed no
 * parlay at all. Nothing was removed; the page was re-ranked by how often it is
 * READ rather than by the order it was built in:
 *   - the week bar and the scope segment stay at the top — they are the MODE,
 *     not a filter, and every other control is read through them;
 *   - leg count, tier and sort collapse into ONE <details class="pfilters">
 *     whose summary carries the active count and the active values
 *     ("FILTERS · 3 LEGS · HIGH · SIM EV"), so a filter left on is still legible
 *     while the panel is shut. Open/closed is a per-VIEWER preference
 *     (nfl2026.parlays.filters.v1), default CLOSED, every touch guarded;
 *   - the glossary becomes <details class="legend legend--parlays"> closed by
 *     default — the same pattern PLAYERS has used since REL4 — so eight
 *     paragraphs cost one 44 px row instead of 465 px;
 *   - the outcome buckets and the P&L line are HIDDEN on a week with no graded
 *     parlay. An entirely upcoming week has nothing to count, and five zero
 *     chips over a blank P&L is a measurement that was never made.
 * Nothing on the CARDS moved: price provenance and the availability chips stay
 * beside the number they qualify (annotateLegs), which is where F18 asked for
 * them. Measured after on the committed week-2 feed: the first .card.parlay top
 * is 733 px at 402x874 (the bottom navigation starts at 817), down from 1,217 —
 * the glossary is 62 px instead of 465 and the three control rows are one 56 px
 * panel. The 194 px still above the cards is the graded chrome (the bucket card
 * and the P&L line), which is the record of a week that HAS been played and is
 * gone entirely on a week that has not.
 *
 * R95 — that last sentence is why F18 went red again. The graded chrome only
 * appears once a week HAS grades, so the R90 measurement was taken on a week
 * that had none: the first time the current week was also a mostly-graded one,
 * the outcome buckets (170 px — five chips that wrap into four rows at 402 px)
 * and the P&L line (76 px) landed on the default view and pushed the first card
 * to 785 px against a bottom navigation at 817. The two of them now share one
 * collapsed <details class="pfilters pretro"> (retroPanel), closed by default
 * and remembered per viewer at nfl2026.parlays.retro.v1, whose summary carries
 * the live bucket filter — "OUTCOMES & SIM NET · ALL HIT" — so shutting it
 * never hides what is filtering the list. `.rv-strip--parlay` stays OPEN: it is
 * one 39 px line and it is the headline the panel expands. Nothing was removed
 * and no copy changed. Measured after, same feed and viewport: 567 px.
 *
 * R90/F20 — the week bar and the scope segment declared role="tablist"/"tab"
 * with no tabpanel and no roving focus: the ARIA said one widget and the DOM
 * was another. They are what they always were — grouped filter buttons — so
 * they now say role="group" with aria-pressed on each chip, and Left/Right
 * arrows move focus and selection inside the group as a convenience. Class
 * names, data attributes and the MY-mode behaviour are untouched.
 *
 * R108 — a card review.json lists in the week's `excluded_cards` (made ONLY of
 * legs of games the owner excluded, config/excluded_games.json) is left off
 * the list, the leg chips and the tier chips, on the current week and on an
 * archived one alike (app/review.js excludedCards). A card with SOME excluded
 * legs stays: those legs carry the existing void mark and it settles on the rest.
 */

import {
  getParlays, getScheduleFull, getParlaysIndex, getParlayArchive, loadJson,
} from '../data.js';
import { renderParlayCard } from '../render.js';
import { summarizePortfolio, renderPortfolioRisk, renderGameSelectionRisk } from '../portfolio-risk.js';
import { confChip, confClass } from '../bet-types.js';
import { propInjuryDeadline, PROP_INJURY_HOLD, provisionalPropNote } from '../prop-freshness.js';

const PROP_MARKETS = new Set(['qb_pass_yds', 'rb_rush_yds', 'wr_rec_yds']);
const esc = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
// Tooltip for a spread leg whose feed predates edge_note; the same measured verdict.
const SPREAD_NOTE_FALLBACK =
  'NO EDGE — cover model measured below coin-flip on 2023-25 (scripts/backtest_parlay.py); '
  + 'priced flat until a margin model clears never-regress';
const PROV_CALIBRATED =
  'priced from this week’s projected yards, calibrated on 2023-25 — gate-verified';
const PROV_SEED = 'seed pricing';

/** Paint a plain .state message (empty / error). */
function stateMsg(el, text) {
  el.innerHTML = `<div class="state">${text}</div>`;
}

/** Segmented control: GAME | WEEK. `active` is the selected scope.
 *
 * R90/F20 — role="group" with aria-pressed chips, NOT tablist/tab. There is no
 * tabpanel for these buttons to control and never was, so the ARIA described a
 * widget the DOM did not implement; a grouped set of toggle buttons is what
 * this has always been and is now what it announces. */
function scopeSeg(active) {
  const seg = (scope, label) => {
    const on = scope === active;
    return (
      `<button type="button" class="seg-btn${on ? ' seg-btn--active' : ''}" ` +
        `data-seg="${scope}" aria-pressed="${on ? 'true' : 'false'}">${label}</button>`
    );
  };
  return (
    '<div class="scopeseg" role="group" aria-label="Parlay scope">' +
      seg('game', 'GAME') +
      seg('week', 'WEEK') +
      // R76 — MY is a MODE, not a route: a new route costs 644 bytes on a boot
      // graph with 33 to spare, and this is where parlays already live.
      seg('my', 'MY') +
      // R110 — MY BETS (owner, Gate 2: a BETS chip here, where "I BET THIS" lives).
      seg('bets', betsLabel()) +
    '</div>'
  );
}

/** R110 — "BETS" with the open-bet count the ledger cached on this device. */
function betsLabel() {
  let n = 0;
  try {
    const doc = JSON.parse(localStorage.getItem('nfl26.mybets.v1') || 'null');
    n = ((doc && doc.bets) || []).filter((b) => !['won', 'lost', 'void'].includes(b.status)).length;
  } catch { /* private mode / unreadable: no count */ }
  return n ? `BETS · ${n}` : 'BETS';
}

/* R110 — "I BET THIS" on every current-week card. The sheet (app/views/mybets.js)
 * loads on the tap, never on a cold mount. */
const BET_BTN = '<button type="button" class="leg-chip bet-this">I BET THIS</button>';

/** Append the button to each card in `listEl`; `cards[i]` is the i-th card painted. */
export function addBetButtons(listEl, cards) {
  listEl.querySelectorAll(':scope > .card').forEach((node, i) => {
    if (!cards[i]) return;
    node.dataset.betI = String(i);
    node.insertAdjacentHTML('beforeend', BET_BTN);
  });
}

/** Leg-count chips for the counts present in the active scope, plus ALL. */
function legSeg(counts, activeLeg) {
  const chip = (val, label) => {
    const on = String(val) === String(activeLeg);
    return (
      `<button type="button" class="leg-chip${on ? ' leg-chip--active' : ''}" ` +
        `data-leg="${val}" aria-pressed="${on ? 'true' : 'false'}">${label}</button>`
    );
  };
  return (
    '<div class="legseg" role="group" aria-label="Filter by number of legs">' +
      chip('all', 'ALL') +
      counts.map((n) => chip(n, `${n} LEG`)).join('') +
    '</div>'
  );
}

/* R75 — tier + sort -------------------------------------------------------- */

const TIER_ORDER = ['high', 'medium', 'low'];
// R90 — the four outcome buckets that mean a parlay was actually GRADED.
// `pending` is deliberately not one of them: it is the absence of a result.
const GRADED_BUCKETS = ['all_hit', 'push', 'partial', 'all_missed'];
// value -> [label, comparator]. A null comparator means "leave the document's
// own order alone" (SLATE) or "the comparator needs data this module does not
// hold" ($100, built in paintList from the money map).
const SORTS = {
  slate: ['SLATE', null],
  ev: ['SIM EV', (a, b) => num(b.model_ev) - num(a.model_ev)],
  pay: ['$100', null],
  legs: ['LEGS', (a, b) => (legsOf(a) - legsOf(b))],
};

function num(v) { return Number.isFinite(Number(v)) ? Number(v) : 0; }
function legsOf(p) { return Array.isArray(p.legs) ? p.legs.length : 0; }
function tierOf(p) {
  const t = String(p && p.confidence_tier || '').toLowerCase();
  return TIER_ORDER.includes(t) ? t : null;
}

/** Tier chips for the tiers present in the active scope, plus ALL. '' when the
 * scope carries no tier at all (nothing to filter). */
export function tierSeg(tiers, activeTier) {
  if (!tiers.length) return '';
  const chip = (val, label) => {
    const on = String(val) === String(activeTier);
    return (
      `<button type="button" class="leg-chip${on ? ' leg-chip--active' : ''}" ` +
        `data-tier="${val}" aria-pressed="${on ? 'true' : 'false'}">${label}</button>`
    );
  };
  return (
    '<div class="legseg tierseg" role="group" aria-label="Filter by confidence tier">' +
      chip('all', 'ALL') +
      tiers.map((t) => chip(t, t.toUpperCase())).join('') +
    '</div>'
  );
}

/** Sort chips. `withPay` adds the $100 chip — only once the money is readable. */
export function sortSeg(activeSort, withPay) {
  const keys = ['slate', 'ev', 'legs'];
  if (withPay) keys.splice(2, 0, 'pay');
  const chips = keys.map((k) => {
    const on = k === activeSort;
    return (
      `<button type="button" class="leg-chip${on ? ' leg-chip--active' : ''}" ` +
        `data-sort="${k}" aria-pressed="${on ? 'true' : 'false'}">${SORTS[k][0]}</button>`
    );
  }).join('');
  return (
    '<div class="legseg sortseg" role="group" aria-label="Sort parlays">' +
      '<span class="k sortseg-k">SORT</span>' + chips +
    '</div>'
  );
}

/**
 * R73 — the week list for the chips: every week the index names (ascending,
 * de-duplicated) plus the current parlays.json week, which is flagged
 * `current` and carries no archive path when the index does not list it.
 * Returns [] when there is no index (the chips do not render at all).
 */
export function mergeWeekList(index, currentWeek) {
  const rows = index && Array.isArray(index.weeks) ? index.weeks : null;
  if (!rows) return [];
  const byWeek = new Map();
  rows.forEach((r) => {
    const w = Number(r && r.week);
    if (!Number.isInteger(w) || w < 1 || byWeek.has(w)) return;
    byWeek.set(w, {
      week: w,
      path: typeof r.path === 'string' && r.path ? r.path : null,
      closed: r.closed === true,
      current: false,
    });
  });
  const cur = Number(currentWeek);
  if (Number.isInteger(cur) && cur >= 1) {
    const row = byWeek.get(cur) || { week: cur, path: null, closed: false, current: false };
    row.current = true;
    byWeek.set(cur, row);
  }
  return [...byWeek.values()].sort((a, b) => a.week - b.week);
}

/**
 * R73 — the default week: parlays.json's own week whenever it carries one
 * (the pipeline rule), else the index's current_week, else null. The index
 * value is a FALLBACK only: when both exist and differ, parlays.json wins.
 */
export function chooseDefaultWeek(parlaysWeek, indexCurrentWeek) {
  const p = Number(parlaysWeek);
  if (Number.isInteger(p) && p >= 1) return p;
  const i = Number(indexCurrentWeek);
  if (Number.isInteger(i) && i >= 1) return i;
  return null;
}

/** R73 — the conventional archive path for (season, week): 2026_wk01.json —
 * the fallback when an index row carries no `path` (data.js still guards it). */
export function parlayArchivePathFor(season, week) {
  const s = Number(season);
  const w = Number(week);
  if (!Number.isInteger(s) || !Number.isInteger(w) || w < 1) return null;
  return `/data/parlays/${s}_wk${String(w).padStart(2, '0')}.json`;
}

/** The .wkbar chip row for the parlay weeks ('' when there is no index).
 * R90/F20 — grouped aria-pressed buttons, for the reason scopeSeg states. */
function wkBar(weeks, active) {
  if (!weeks.length) return '';
  const chips = weeks.map((w) => {
    const on = w.week === active;
    const cls = `wk-chip${on ? ' wk-chip--active' : ''}${w.closed ? ' pw-wk--closed' : ''}`;
    return (
      `<button type="button" class="${cls}" data-wk="${w.week}" ` +
        `aria-pressed="${on ? 'true' : 'false'}"` +
        (w.closed ? ' title="archived week"' : '') +
      `>WK ${w.week}</button>`
    );
  }).join('');
  return `<div class="wkbar pw-wkbar" role="group" aria-label="Parlay week">${chips}</div>`;
}

/**
 * R90/F20 — Left/Right arrows inside a grouped chip row: move focus to the
 * neighbouring chip and select it. A convenience, not the only way in — every
 * chip is an ordinary button and stays individually tabbable, which is what
 * made the retired tab roles a lie rather than a barrier. The listener lives on
 * the GROUP, which outlives every repaint of the chips inside it.
 */
function wireArrowKeys(group, chipSel) {
  if (!group) return;
  group.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const items = [...group.querySelectorAll(chipSel)];
    const i = items.indexOf(document.activeElement);
    if (i < 0 || items.length < 2) return;
    e.preventDefault();
    const next = items[(i + (e.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length];
    next.focus();
    next.click();
  });
}

/** "WEEK n · MODEL EV", with an ARCHIVED pill on a closed past week. */
function subText(week, archived) {
  return `WEEK ${week != null ? week : ''} · SIM EV`
    + (archived ? ' <span class="est pw-archived">ARCHIVED</span>' : '');
}

/**
 * R82 — "MY PARLAYS · POOL WK n", the header while MY mode is open.
 *
 * The slate subtitle describes the PUBLISHED slate: a week, and MODEL EV as the
 * thing the cards are ranked by. Neither claim survives the MY tab. Those cards
 * were built a second ago out of the leg pool and were never on any slate, and
 * they are ranked by conviction, not EV (myparlays.js's header states why EV
 * cannot order a card whose prop legs carry no book price). Leaving the slate
 * line above them asserted two things that were not true of what was on screen.
 * `week` is the LEG POOL's week — the document those cards actually came from.
 * Deliberately no ARCHIVED pill: the pool is only ever built for the current
 * week, so there is no archived MY list for one to mark.
 */
export function mySubText(week) {
  return `MY PARLAYS · POOL WK ${week != null ? week : ''}`;
}

/** A short glossary so the parlay terms are never unexplained.
 *
 * Every claim here is checked against the builder
 * (scripts/models/parlay_builder.py), the backtest (scripts/backtest_parlay.py)
 * and the shipped feed — this legend once called MODEL EV a "placeholder until
 * live odds" long after the live odds feed was wired (R30b), and until R51 it
 * described a spread model that had never been measured. The truth it states now:
 *   MODEL — our probability, computed with no book input (R30a: a de-vigged
 *           book price may never reach model_prob; the gate reds if it does).
 *           Moneyline = the game model. Spread = 50 flat: the cover model was
 *           measured below coin-flip on 2023-25 (NO EDGE on the leg). Props =
 *           a logistic on this week's projected yards vs the line, calibrated
 *           on 2023-25 under never-regress; a seed-priced leg says so.
 *   IMPL  — the price to beat. Game lines (moneyline/spread) are the book's
 *           real de-vigged prices from the live odds feed; prop legs have no
 *           book feed yet, so their IMPL charges the standard vig to our own
 *           number — a prop leg can therefore never fabricate a positive
 *           single-leg edge. IMPL is display + comparison only, never a model
 *           input.
 *   EV    — combined MODEL ÷ combined IMPL − 1 (_combined_probs): same-game
 *           legs are combined via the measured pairwise-rho correlation table
 *           (2023-25), cross-game (WEEK) legs as independent (rho=0), and the
 *           IMPL side is always the independence product because that is how
 *           books price parlays. Each card carries its own correlation note.
 */
function legend() {
  return (
    // R90 — COLLAPSED by default, the same <details class="legend"> pattern
    // PLAYERS has used since REL4. Measured at 402x874 the always-open row was
    // 465 px of the 1,217 px that stood between the header and the first bet;
    // shut, the identical eight paragraphs cost one 44 px summary. Nothing is
    // hidden from a screen reader (the text stays in the DOM) and nothing is
    // dropped: an unexplained number is still the thing this view must not ship.
    '<details class="legend legend--parlays">' +
      '<summary>HOW THESE NUMBERS WORK</summary>' +
      '<div class="legend-body">' +
      '<span class="legend-item"><b>LEG</b> one pick in the parlay — all must hit</span>' +
      '<span class="legend-item"><b>MODEL</b> our model’s probability — computed with '
        + 'no book input. Spread legs are priced flat at 50 (NO EDGE: the cover model '
        + 'measured below coin-flip on 2023-25); prop legs are priced from this week’s '
        + 'projected yards, calibrated on 2023-25 — a seed-priced leg says so</span>' +
      '<span class="legend-item"><b>IMPL</b> comparison probability, potentially assumed, de-vigged '
        + 'or unverified. A number alone does not establish a sportsbook quote; never a model input</span>' +
      '<span class="legend-item"><b>SIM EV</b> combined MODEL ÷ product of IMPL − 1. '
        + 'Same-game model legs are correlation-adjusted; cross-game groups are combined as independent. '
        + 'Independent per-leg pricing assumption, including same-game cards; not executable book EV</span>' +
      '<span class="legend-item"><b>TIER</b> simulated-edge heuristic, not calibrated confidence</span>' +
      '<span class="legend-item"><b>$100 SIM NET</b> $100 × (product of 1/IMPL − 1), excluding '
        + 'the stake. No same-game book adjustment. IF HIT is potential profit; GRADED applies '
        + 'the recorded outcomes. Voids drop out; a loss costs $100. Missing pricing is unavailable</span>' +
      '<span class="legend-item"><b>SIM NET TOTAL</b> sum of graded simulated net profit, '
        + 'not actual betting returns. No extra vig scenario is mixed into this total. Display only — never a model input</span>' +
      '<span class="est">ESTIMATE</span>' +
      '</div>' +
    '</details>'
  );
}

/* R90 — the FILTERS panel ---------------------------------------------------
 *
 * Leg count, tier and sort were three separate rows above the cards, each
 * always painted whether or not it was being used. They are now one collapsed
 * <details>, and the summary carries the STATE so collapsing never hides what
 * is filtering the list: "FILTERS · 3 LEGS · HIGH · SIM EV", with a count of
 * how many are on. Pure and exported so the copy is testable without a DOM.
 * The values are the chips' OWN labels — what the summary says is what the
 * panel shows. */
const FILTERS_KEY = 'nfl2026.parlays.filters.v1';

export function filtersSummary(activeLeg, activeTier, activeSort) {
  const parts = [];
  if (String(activeLeg) !== 'all') parts.push(`${activeLeg} LEGS`);
  if (String(activeTier) !== 'all') parts.push(String(activeTier).toUpperCase());
  if (activeSort && activeSort !== 'slate' && SORTS[activeSort]) parts.push(SORTS[activeSort][0]);
  return { n: parts.length, text: parts.length ? `FILTERS · ${parts.join(' · ')}` : 'FILTERS · ALL' };
}

/* Open/closed is a per-VIEWER preference, not data — the same reasoning (and
 * the same guarded touches) as the MY risk dial: localStorage throws outright
 * in Safari private mode, and an unreadable store simply means CLOSED, which is
 * the default the first-screen measurement was taken against. */
function readFiltersOpen() {
  try { return localStorage.getItem(FILTERS_KEY) === '1'; } catch { return false; }
}
function writeFiltersOpen(open) {
  try { localStorage.setItem(FILTERS_KEY, open ? '1' : '0'); } catch { /* nothing lost */ }
}

/** The collapsed FILTERS panel; the three control hosts keep their ids. */
function filtersPanel(open) {
  const s = filtersSummary('all', 'all', 'slate');
  return (
    `<details class="pfilters" id="parlay-filters"${open ? ' open' : ''}>` +
      '<summary class="pf-sum">' +
        `<span class="pf-sum-t">${s.text}</span>` +
        '<span class="pf-sum-n est" hidden>0</span>' +
      '</summary>' +
      '<div class="pf-body">' +
        '<div id="leg-controls"></div>' +
        '<div id="tier-controls"></div>' +
        '<div id="sort-controls"></div>' +
      '</div>' +
    '</details>'
  );
}

/* R95 — the RETROSPECTIVE panel ---------------------------------------------
 *
 * F18 ("a real bet is on the first screen") went red again the first week that
 * was BOTH the current week and mostly graded: the outcome buckets (170 px, the
 * five chips wrap into four rows at 402 px) and the $100 P&L line (76 px) only
 * paint once a week has grades, so R90 measured the view before they existed.
 * Measured at 402x874 on the committed week-2 feed they pushed the first
 * .card.parlay to 785 px against a bottom navigation starting at 817 — 32 px of
 * a 411 px card, and on a slower paint the card started BELOW the bar outright.
 *
 * The fix is R90's own: the two graded blocks collapse into ONE <details>,
 * closed by default, whose summary carries the live bucket filter so shutting
 * it never hides what is filtering the list. `.rv-strip--parlay` — one 39 px
 * line, "WK 2 PARLAYS: 16/66 hit · legs 107/177 · 25 pending" — stays OPEN: it
 * is the headline this control expands, and a collapsed block with nothing
 * above it would be a week that looks ungraded. Nothing is removed and no copy
 * changes: every bucket count and the whole P&L line are one tap away and stay
 * in the DOM for a screen reader, exactly as the glossary's terms do. */
const RETRO_KEY = 'nfl2026.parlays.retro.v1';

/** The shut panel's label. The bucket chips FILTER the list, so a filter left
 * on has to survive the panel closing over it — the same contract (and the
 * same shape) as filtersSummary above. */
export function retroSummary(activeBucketLabel) {
  const label = activeBucketLabel ? String(activeBucketLabel).toUpperCase() : '';
  return label
    ? { n: 1, text: `OUTCOMES & SIM NET · ${label}` }
    : { n: 0, text: 'OUTCOMES & SIM NET · ALL' };
}

/* Per-VIEWER preference, never data, and every touch guarded: localStorage
 * throws outright in Safari private mode and an unreadable store simply means
 * CLOSED — the default the first-screen measurement is taken against. */
function readRetroOpen() {
  try { return localStorage.getItem(RETRO_KEY) === '1'; } catch { return false; }
}
function writeRetroOpen(open) {
  try { localStorage.setItem(RETRO_KEY, open ? '1' : '0'); } catch { /* nothing lost */ }
}

/** The collapsed graded-chrome panel; the two hosts keep their ids.
 * Starts `hidden`: syncGradedChrome reveals it once the week is known to have a
 * graded parlay, so an ungraded week never flashes an empty 44 px row. */
function retroPanel(open) {
  const s = retroSummary('');
  return (
    `<details class="pfilters pretro" id="parlay-retro" hidden${open ? ' open' : ''}>` +
      '<summary class="pf-sum">' +
        `<span class="pf-sum-t">${s.text}</span>` +
        '<span class="pf-sum-n est" hidden>0</span>' +
      '</summary>' +
      '<div class="pf-body">' +
        '<div id="parlay-buckets"></div>' +
        '<div id="parlay-pnl"></div>' +
      '</div>' +
    '</details>'
  );
}

/** Provenance line text for a prop leg from its feed fields. */
function propProvenance(leg) {
  if (leg.pricing === 'calibrated') return PROV_CALIBRATED;
  const note = typeof leg.estimate_note === 'string' ? leg.estimate_note.trim() : '';
  if (note && note !== PROV_SEED) {
    return note.startsWith(PROV_SEED) ? note : `${PROV_SEED} — ${note}`;
  }
  return PROV_SEED;
}

/**
 * R77 — the Q chip for a prop leg, or null. A QUESTIONABLE player is still
 * PRICED and still on the card (owner's call: Q is priced and labelled; DOUBTFUL
 * and worse never reach the feed) — the chip is the label, and it changes no
 * number. Pure and exported so the copy is testable without a DOM.
 */
export function propQChip(leg) {
  return leg && leg.availability === 'QUESTIONABLE'
    ? { cls: 'est leg-q', text: 'Q', title: 'Questionable — game-time decision' }
    : null;
}

/** Explain a smaller eligible offer set without padding it with repeated bets. */
export function renderCandidateCoverage(coverage, scope, matchupById = new Map()) {
  if (!coverage || coverage.version !== 'distinct_cards_v1') return '';
  if (scope === 'game') {
    const rows = Array.isArray(coverage.game_shortfalls) ? coverage.game_shortfalls : [];
    return rows.map((row) => '<div class="state">LIMITED PICKS · '
      + `${esc(matchupById.get(String(row.game_id)) || `Game ${row.game_id}`)}: `
      + `${esc(row.distinct_cards)} of the usual ${esc(row.target)} distinct picks available. `
      + (row.reason === 'prop_inputs_not_supplied'
        ? 'Player-prop selections are not included in this slate. '
        : 'Eligible player props are unavailable. ')
      + 'Repeated picks are withheld.</div>').join('');
  }
  const row = scope === 'week' ? coverage.week_shortfall : null;
  return row ? '<div class="state">LIMITED PICKS · '
    + `${esc(row.distinct_cards)} distinct cross-game picks available from ${esc(row.slate_games)} ${row.slate_games === 1 ? 'game' : 'games'}. `
    + 'Repeated picks are withheld.</div>' : '';
}

/**
 * R51 — stamp each painted .leg with its pricing honesty. renderParlayCard
 * (app/render.js) paints the contract's four leg fields; the annotations live
 * on the feed's legs and are added here, INSIDE each .leg node so the card's
 * `.legs > *` count still equals the leg count (the leg-count selector relies
 * on it). `filtered` is the parlay list in the exact order the cards were
 * painted.
 */
function annotateLegs(listEl, filtered, pending) {
  const cards = listEl.querySelectorAll('.card.parlay');
  cards.forEach((card, ci) => {
    const parlay = filtered[ci];
    if (!parlay || !Array.isArray(parlay.legs)) return;
    // Keep the matchup visible on small screens. The participation warning
    // belongs above the relevant legs, never above the entire graded slate.
    if (pending?.has(String(parlay.game_id))) {
      const note = provisionalPropNote([parlay]);
      if (note) card.querySelector('.p-head')?.insertAdjacentHTML('afterend', note);
    }
    const legNodes = card.querySelectorAll('.legs > .leg');
    parlay.legs.forEach((leg, li) => {
      const node = legNodes[li];
      if (!node) return;
      // R133 — every leg carries its confidence tag (its own model chance); a
      // spread is a flat 0.5 the model holds no opinion on, so it gets none.
      const tagOd = leg.market !== 'spread' && node.querySelector('.leg-od');
      if (tagOd) {
        tagOd.insertAdjacentHTML('beforeend', confChip(leg.model_prob));
        const cls = confClass(leg.model_prob);
        if (cls) node.classList.add(cls);
      }
      if (leg.market === 'spread') {
        const chip = document.createElement('span');
        chip.className = 'est leg-noedge';
        chip.textContent = 'NO EDGE';
        chip.title = typeof leg.edge_note === 'string' && leg.edge_note
          ? leg.edge_note : SPREAD_NOTE_FALLBACK;
        const od = node.querySelector('.leg-od');
        if (od) od.insertBefore(chip, od.firstChild);
        else node.appendChild(chip);
      } else if (PROP_MARKETS.has(leg.market)) {
        node.classList.add('leg--annot');
        const q = propQChip(leg);
        if (q) {
          const chip = document.createElement('span');
          chip.className = q.cls;
          chip.textContent = q.text;
          chip.title = q.title;
          const od = node.querySelector('.leg-od');
          if (od) od.insertBefore(chip, od.firstChild);
          else node.appendChild(chip);
        }
        const prov = document.createElement('div');
        prov.className = 'leg-prov';
        prov.dataset.pricing = leg.pricing === 'calibrated' ? 'calibrated' : 'seed';
        prov.textContent = propProvenance(leg);
        node.appendChild(prov);
      }
    });
  });
}

/**
 * Mount the parlays view. Renders the controls + list once, then rewires
 * scope + leg-count (+ R72 bucket, + R73 week) clicks to re-render the list
 * from data held in closure.
 */
export default async function mountParlays(el) {
  el.innerHTML = '<div class="state state--loading">Loading parlays…</div>';
  // R73 — one allSettled: the current document, the schedule (optional
  // matchup labels) and the history index (optional; 404 = no chips). Archive
  // files are NOT here — they are fetched only when a past week is tapped
  // (R121: or the current week's, once the RETROSPECTIVE panel opens).
  const [parlaysR, schedR, indexR] = await Promise.allSettled([
    getParlays(), getScheduleFull(), getParlaysIndex(),
  ]);
  if (parlaysR.status !== 'fulfilled') {
    stateMsg(el, 'Parlays unavailable — the parlay feed did not load.');
    return;
  }
  const data = parlaysR.value;

  const curParlays = (data && Array.isArray(data.parlays)) ? data.parlays : [];
  if (curParlays.length === 0) {
    stateMsg(el, 'No parlays built yet.');
    return;
  }

  // Resolve the numeric game_id on each GAME parlay to an "AWAY @ HOME" label
  // (the built parlays carry only the id). Optional adornment: if the schedule
  // feed is absent, cards simply show "GAME PARLAY" with no matchup.
  const matchupById = new Map();
  const sched = schedR.status === 'fulfilled' ? schedR.value : null;
  if (sched && Array.isArray(sched.games)) {
    sched.games.forEach((g) => matchupById.set(String(g.game_id), `${g.away} @ ${g.home}`));
  }

  // R73 — the week list and the default week (parlays.json's, never the index's).
  const index = indexR.status === 'fulfilled' && indexR.value && typeof indexR.value === 'object'
    ? indexR.value : null;
  const curWeek = chooseDefaultWeek(data.week, index && index.current_week);
  const weeks = mergeWeekList(index, curWeek);
  let selWeek = curWeek;
  let parlays = curParlays; // the list being painted (current or an archive)
  let paintSeq = 0;

  const head =
    '<header class="view-head">' +
      '<h1 class="view-title">PARLAYS</h1>' +
      `<span class="view-sub">${subText(curWeek, false)}</span>` +
    '</header>';

  let active = 'game';
  let activeLeg = 'all';
  // R110 — the cards each list painted, in DOM order, for the I BET THIS tap.
  const betShown = { list: [], atd: [] };
  // R72 — the pressed bucket chip (null = no bucket filter) and the lazily
  // imported review module once it has resolved (null until then / absent).
  let activeBucket = null;
  // R75 — the tier filter ('all' = off) and the sort key. `payReady` flips once
  // app/review.js has resolved and the week's rows actually carry money.
  let activeTier = 'all';
  let activeSort = 'slate';
  let payReady = false;
  let reviewMod = null;
  const reviewP = import('../review.js')
    .then((m) => m.primeReview().then(() => m))
    .catch(() => null);

  const scopeOf = (p) => (p.scope === 'week' ? 'week' : 'game');
  const legOf = (p) => (Array.isArray(p.legs) ? p.legs.length : 0);
  // R108 — cards review.json lists in a week's `excluded_cards` (made ONLY of
  // legs of owner-excluded games) are not bets. paintReview finds them once the
  // lazy review module lands and they leave every list, leg chip and tier chip
  // from then on. Card OBJECTS are held, so the current list and each archived
  // week keep their own (a week's archive is the same cached object each visit).
  const hiddenCards = new WeakSet();
  const visible = () => parlays.filter((p) => !hiddenCards.has(p));

  /** Distinct leg counts present in the active scope, ascending. */
  function legCountsForScope() {
    const set = new Set(visible().filter((p) => scopeOf(p) === active).map(legOf));
    return [...set].sort((a, b) => a - b);
  }

  /** Repaint the leg-count selector for the active scope (keeps the node). */
  function paintLegSeg() {
    const box = el.querySelector('#leg-controls');
    if (!box) return;
    box.innerHTML = legSeg(legCountsForScope(), activeLeg);
  }

  /** R75 — distinct tiers present in the active scope, strongest first. */
  function tiersForScope() {
    const set = new Set(visible().filter((p) => scopeOf(p) === active)
      .map(tierOf).filter(Boolean));
    return TIER_ORDER.filter((t) => set.has(t));
  }

  /** R75 — repaint the tier chips (keeps the host node). */
  function paintTierSeg() {
    const box = el.querySelector('#tier-controls');
    if (!box) return;
    const tiers = tiersForScope();
    // a tier that vanished with the scope/week must not stay pressed
    if (activeTier !== 'all' && !tiers.includes(activeTier)) activeTier = 'all';
    box.innerHTML = tierSeg(tiers, activeTier);
  }

  /** R75 — repaint the sort chips. The $100 chip only once money is readable. */
  function paintSortSeg() {
    const box = el.querySelector('#sort-controls');
    if (!box) return;
    if (!payReady && activeSort === 'pay') activeSort = 'slate';
    box.innerHTML = sortSeg(activeSort, payReady);
    syncFiltersSummary();
  }

  /** R90 — the collapsed panel's summary must always read the live state. */
  function syncFiltersSummary() {
    const s = filtersSummary(activeLeg, activeTier, activeSort);
    const t = el.querySelector('#parlay-filters .pf-sum-t');
    if (t) t.textContent = s.text;
    const n = el.querySelector('#parlay-filters .pf-sum-n');
    if (n) { n.textContent = String(s.n); n.hidden = s.n === 0; }
  }

  /**
   * R90 — does `week` have a GRADED parlay? The buckets and the P&L line are
   * shown only when it does. An entirely upcoming week has nothing to count,
   * and five zero chips over a blank P&L asserts a measurement nobody made —
   * the same rule renderParlayPnl already applies to its own text (graded > 0).
   * The bucket counts are the primary reading because they are the record of
   * what was graded; stake_100 is the fallback for a document shaped before
   * the buckets existed.
   */
  function weekHasGraded(week) {
    if (!reviewMod) return false;
    const b = reviewMod.parlayBucketCounts(week);
    if (b && GRADED_BUCKETS.some((k) => Number(b[k]) > 0)) return true;
    return ['game', 'week'].some((s) => {
      const st = reviewMod.parlayStake100(week, s);
      return !!(st && Number(st.graded) > 0);
    });
  }

  /** R90 — hide (never empty) the two graded surfaces on an ungraded week. */
  function syncGradedChrome() {
    // MY mode owns the chrome while it is open — none of this describes a card
    // you invented a second ago (R76), so it must not be un-hidden from here.
    if (active === 'my') return;
    const on = weekHasGraded(selWeek);
    // R95 — '#parlay-retro' is the collapsed panel the two hosts now live in;
    // the hosts stay on the list so each one is provably hidden whether or not
    // the panel happens to be open when the week changes.
    ['#parlay-retro', '#parlay-buckets', '#parlay-pnl'].forEach((sel) => {
      const node = el.querySelector(sel);
      if (node) node.hidden = !on;
    });
  }

  /** R95 — the shut RETROSPECTIVE panel must always read the live bucket
   * filter, for the same reason the FILTERS panel reads the live chip state:
   * a filter you cannot see is a list you cannot explain. */
  function syncRetroSummary() {
    const label = (activeBucket && reviewMod && reviewMod.BUCKET_LABEL[activeBucket]) || '';
    const s = retroSummary(label);
    const t = el.querySelector('#parlay-retro .pf-sum-t');
    if (t) t.textContent = s.text;
    const n = el.querySelector('#parlay-retro .pf-sum-n');
    if (n) { n.textContent = String(s.n); n.hidden = s.n === 0; }
  }

  /** R72 — repaint the bucket summary card from the review document. */
  function paintBuckets() {
    const host = el.querySelector('#parlay-buckets');
    if (!host || !reviewMod) return;
    // R133 — count what the viewer can see: the cards of the ACTIVE scope on the
    // slate shown, each by the same resolver the bucket filter uses, so a chip
    // never promises a card its list cannot show. A review row with no card on
    // this slate (a card replaced before kickoff, or an excluded one) is named
    // on its own line, never inside a bucket.
    const all = reviewMod.parlayBucketCounts(selWeek);
    let counts = all;
    let off = 0;
    if (all) {
      const bucketOf = reviewMod.parlayBucketResolver(selWeek);
      counts = Object.fromEntries(Object.keys(all).map((k) => [k, 0]));
      let seen = 0;
      visible().filter((p) => scopeOf(p) === active).forEach((p) => {
        const b = bucketOf(p);
        if (b && b in counts) { counts[b] += 1; seen += 1; }
      });
      off = Math.max(0, reviewMod.parlayRowCount(selWeek, active) - seen);
    }
    host.innerHTML = reviewMod.renderParlayBuckets(selWeek, counts, activeBucket)
      + (off ? `<div class="state rv-off-slate">${off} graded ${active.toUpperCase()} card${off === 1 ? ' is' : 's are'} `
        + 'not on this slate (replaced before kickoff or excluded) and not counted above.</div>' : '');
    syncRetroSummary();
  }

  /** R73 — repaint the $100 flat-stake P&L line for the selected week + scope. */
  function paintPnl() {
    const host = el.querySelector('#parlay-pnl');
    if (!host || !reviewMod) return;
    host.innerHTML = reviewMod.renderParlayPnl(
      selWeek, active, reviewMod.parlayStake100(selWeek, active));
    syncGradedChrome();
  }

  /**
   * R71/R72/R73 — once the lazy review module lands, mark the painted cards
   * for the week they belong to and paint the bucket card + P&L line. Guarded
   * by the week the paint was for: a chip tapped while the import was still
   * pending must not stamp week 1's marks onto week 2's cards (week-scope
   * parlay ids repeat across weeks).
   */
  function paintReview(listEl, week) {
    reviewP.then((mod) => {
      if (!mod || !listEl.isConnected || week !== selWeek) return;
      reviewMod = mod;
      // R108 — leave the week's excluded cards off the list. Async: a
      // parlays.json card carries no card_id, so its id is derived the archive
      // writer's way first. One repaint, once: a hidden card is never fresh again.
      const list = parlays;
      mod.excludedCards(list, week).then((gone) => {
        const fresh = gone.filter((c) => !hiddenCards.has(c));
        if (!fresh.length) return;
        fresh.forEach((c) => hiddenCards.add(c));
        // MY mode owns the chrome; leaving it repaints the slate list anyway.
        if (active === 'my' || week !== selWeek || list !== parlays || !listEl.isConnected) return;
        if (activeLeg !== 'all' && !legCountsForScope().includes(Number(activeLeg))) activeLeg = 'all';
        paintLegSeg();
        paintTierSeg();
        paintList();
        paintTd();
      });
      mod.prepareParlaySimulation(week, parlays);
      priceOffSlateRows();   // R121 — when the RETROSPECTIVE panel is already open
      // R82 — applyParlayReview REPLACES the review strip node (review.js
      // placeStrip removes the old one and re-inserts). A MY-mode entry that
      // beat this lazy import set `hidden` on a node that no longer exists, so
      // the banner reappeared over the MY cards. Re-hide once it has landed;
      // the chrome, not the timing, decides what MY mode shows.
      Promise.resolve(mod.applyParlayReview(listEl, week, parlays))
        .then(() => {
          if (active === 'my') setMyChromeHidden(true);
          if (atdActive()) setAtdMode(true);      // R101c — same reason, TD cards
          // R133 — the chips count each visible card by its card_id, which
          // applyParlayReview has only now stamped; counted before, a card
          // re-ranked after kickoff fell back to its rank id, met the other
          // card's row and counted nowhere (data-ci #203, 401872996 g1<->g2).
          if (week === selWeek) paintBuckets();
        });
      paintBuckets();
      paintPnl();
      // R75 — the $100 sort is offered only when this week's rows actually
      // carry the builder's money (a pre-R75 document, or a week the review
      // has no block for, leaves the chip off rather than sorting on nothing).
      const ready = mod.parlayMoneyMap(week).size > 0;
      if (ready !== payReady) { payReady = ready; paintSortSeg(); }
    });
  }

  // Render the parlay cards for the active scope + leg filter (+ R72 bucket)
  // into #parlays-list.
  function paintList() {
    // R120 — the bucket a card is FILTERED by is the bucket its chip paints:
    // matched by the card's identity, never by a rank id another bet once held.
    const bucketOf = activeBucket && reviewMod ? reviewMod.parlayBucketResolver(selWeek) : null;
    const filtered = visible().filter((p) =>
      scopeOf(p) === active
      && (activeLeg === 'all' || legOf(p) === Number(activeLeg))
      && (activeTier === 'all' || tierOf(p) === activeTier)
      && (!bucketOf || bucketOf(p) === activeBucket));
    // R75 — sort a COPY; `parlays` stays in the document's own order so a
    // re-render is never order-dependent. The $100 sort reads the builder's
    // money map (the same numbers the cards show); a parlay the map does not
    // price sorts last rather than pretending to be 0.
    const money = activeSort === 'pay' && reviewMod
      ? reviewMod.parlayMoneyMap(selWeek) : null;
    const payOf = (x) => {
      // R112 — by the card's identity once review.js has stamped it, so a rank
      // id re-used after a post-kickoff re-pick never borrows another bet's money.
      const m = money && (money.get(String(x.card_id || '')) || money.get(String(x.parlay_id)));
      return m ? Number(m.net_fair) : -Infinity;
    };
    const cmp = activeSort === 'pay' && money
      ? (a, b) => payOf(b) - payOf(a)
      : SORTS[activeSort][1];
    // SLATE (the default) leaves the document's order untouched — the page a
    // returning user opens is the page they opened yesterday. A chosen sort
    // orders a COPY, with the parlay id breaking ties so equal cards never
    // shuffle between renders.
    const shown = cmp
      ? filtered.slice().sort((a, b) =>
        cmp(a, b) || String(a.parlay_id).localeCompare(String(b.parlay_id)))
      : filtered;
    const riskHost = el.querySelector('#portfolio-risk');
    if (riskHost) {
      riskHost.hidden = active !== 'week';
      riskHost.innerHTML = active === 'week'
        ? renderPortfolioRisk(summarizePortfolio(shown, sched?.games || [], selWeek)) : '';
    }
    const listEl = el.querySelector('#parlays-list');
    if (!listEl) return;
    listEl.dataset.parlayWeek = String(selWeek);
    const coverageNote = selWeek === curWeek && parlays === curParlays
      ? renderCandidateCoverage(data.candidate_coverage, active, matchupById) : '';
    const gameRisk = active === 'game' ? renderGameSelectionRisk(shown, sched?.games, selWeek) : '';
    const pending = new Set((sched?.games || [])
      .filter(g => g.status === 'STATUS_SCHEDULED' && Date.parse(g.kickoff_utc) > Date.now())
      .map(g => String(g.game_id)));
    listEl.innerHTML = coverageNote + gameRisk + (shown.length
      ? shown.map((p) => renderParlayCard(p, matchupById)).join('')
      : (bucketOf
        ? '<div class="state">No parlays in that bucket at this scope and leg count.</div>'
        : (activeTier !== 'all'
          ? '<div class="state">No parlays in that tier at this scope and leg count.</div>'
          : '<div class="state">No parlays at this leg count.</div>')));
    if (shown.length) annotateLegs(listEl, shown, selWeek === curWeek ? pending : null);
    betShown.list = selWeek === curWeek ? shown : [];
    if (betShown.list.length) addBetButtons(listEl, betShown.list);
    // R71 — post-game review marks (✓ / ✗ / – per leg, HIT / MISS / PENDING per
    // parlay, a summary line), lazily so app/review.js stays off the boot graph.
    // Absent data/review.json (or a failed import) paints nothing extra.
    // R72 — the same resolved module paints the bucket card once it lands.
    if (reviewMod) { paintBuckets(); paintPnl(); }
    syncFiltersSummary();   // R90 — the shut panel still says what is on
    paintReview(listEl, selWeek);
  }

  /**
   * R73 — is `week` a closed PAST week (the ARCHIVED pill's condition)? The
   * current week is never archived however the index marks it.
   *
   * R82 lifted this out of selectWeek so exitMyMode can restore the slate
   * subtitle EXACTLY as it was — pill and all — rather than repeating the
   * expression and drifting from it.
   */
  function archivedFor(week) {
    const entry = weeks.find((w) => w.week === week) || null;
    return !!(entry && entry.closed && week !== curWeek);
  }

  /** R73 — sync the chips + header to the selected week. */
  function syncWeekChrome(week, archived) {
    el.querySelectorAll('.pw-wkbar .wk-chip').forEach((b) => {
      const on = Number(b.dataset.wk) === week;
      b.classList.toggle('wk-chip--active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');   // R90/F20
    });
    const sub = el.querySelector('.view-sub');
    if (sub) sub.innerHTML = subText(week, archived);
  }

  /**
   * R73 — select a week. The current week repaints from parlays.json; a past
   * week loads its archive (cached by data.js) and paints it through the same
   * path. Leg count and bucket reset (their chips are per-week); scope stays.
   */
  async function selectWeek(week) {
    selWeek = week;
    activeLeg = 'all';
    activeBucket = null;
    activeTier = 'all';   // R75 — the tier chips are per-week, like the leg chips
    syncWeekChrome(week, archivedFor(week));
    // The risk panel describes the cards on screen; paintList repaints it when a
    // week's cards land, so a failed or empty week must not keep the last one.
    const riskHost = el.querySelector('#portfolio-risk');
    if (riskHost) { riskHost.innerHTML = ''; riskHost.hidden = true; }
    const seq = ++paintSeq;
    if (week === curWeek) {
      parlays = curParlays;
      paintLegSeg();
      paintTierSeg();
      paintList();
      return;
    }
    const listEl = el.querySelector('#parlays-list');
    if (!listEl) return;
    listEl.innerHTML = '<div class="state state--loading">Loading week…</div>';
    let doc;
    try {
      doc = await weekArchive(week);
    } catch (err) {
      if (seq !== paintSeq) return;
      parlays = [];
      paintLegSeg();
      paintTierSeg();
      stateMsg(listEl, `Week ${week} is not archived — no parlay history for this week yet.`);
      if (reviewMod) { paintBuckets(); paintPnl(); }
      paintReview(listEl, week);
      return;
    }
    if (seq !== paintSeq) return; // a newer selection already painted
    parlays = (doc && Array.isArray(doc.parlays)) ? doc.parlays : [];
    paintLegSeg();
    paintTierSeg();
    if (!parlays.length) {
      stateMsg(listEl, `Week ${week} archive holds no parlays.`);
      if (reviewMod) { paintBuckets(); paintPnl(); }
      paintReview(listEl, week);
      return;
    }
    paintList();
  }

  /** R73 — a week's archive (cached by data.js): the ONE call site of the getter.
   * Reached on a week tap (selectWeek) and, for the current week, when the
   * RETROSPECTIVE panel opens with a graded row off the slate (R121) — never by
   * the mount, so a cold load keeps its contract budget (tests/perf/budget). */
  function weekArchive(week) {
    const entry = weeks.find((w) => w.week === week) || null;
    const path = (entry && entry.path) || parlayArchivePathFor(index && index.season, week);
    return getParlayArchive(path);
  }

  /**
   * R121 — a graded row whose card left the slate (a re-pick; an owner-excluded
   * game's rebuild) is priced from this week's archive, so the current week's
   * $100 line is not "unavailable". Only once the RETROSPECTIVE panel (where the
   * line lives) is open, and only when the slate leaves such a row unpriced.
   */
  function priceOffSlateRows() {
    const box = el.querySelector('#parlay-retro');
    if (!reviewMod || !box || !box.open || selWeek !== curWeek) return;
    if (reviewMod.unpricedGradedCount(selWeek) === 0) return;
    const week = selWeek;
    weekArchive(week).then((doc) => {
      if (!doc || !Array.isArray(doc.parlays) || week !== selWeek) return;
      reviewMod.setWeekArchiveSources(week, doc.parlays);
      reviewMod.prepareParlaySimulation(week, parlays);
      paintPnl();
    }).catch(() => {});
  }

  /*
   * R133 — the BET TYPE selector on WEEK and GAME (owner, 2026-10-17). It
   * replaces the R101c TD pills there; MY keeps its own pills and dial. ALL is
   * the published slate, and the − n + stepper is its leg filter (it replaces
   * the 2 LEG … 7 LEG chips, which stay in the DOM, hidden, for the summary's
   * sake). One or more types BUILD cards live from the leg pool
   * (app/bet-types.js): browser-only, not recorded, not graded, and never in the
   * ALL HIT buckets. Types apply to the current week only — a past week is the
   * record, so it shows its published cards and the stepper alone. The module
   * loads after first paint; the ~300 KB leg pool only on the first type tap.
   */
  let typeState = null;
  let typeGame = null;  // GAME: the game picked in the dropdown (view state, not saved)
  let btMod = null;
  let typePool;     // undefined = not loaded yet; null = unavailable
  let typeCalib = null;
  const ATD_HIDES = ['#parlay-filters', '.legend', '#parlay-retro', '#parlays-list', '#portfolio-risk',
    '.rv-strip--parlay'];
  const tdEligible = () => active === 'week' || active === 'game';
  const typesOn = () => (typeState && selWeek === curWeek ? typeState.types : []);
  const atdActive = () => tdEligible() && typesOn().length > 0;

  function setAtdMode(on) {
    const list = el.querySelector('#atd-list');
    if (list) list.hidden = !on;
    if (active === 'my') return;          // MY owns the chrome while it is open
    ATD_HIDES.forEach((sel) => {
      const node = el.querySelector(sel);
      if (node) node.hidden = on;
    });
    if (!on) syncGradedChrome();
  }

  let propExpiryTimer;
  let recheckAt = Infinity;
  function clearCutoff() {
    clearTimeout(propExpiryTimer);
    recheckAt = Infinity;
    document.removeEventListener('visibilitychange', recheckAfterResume);
    window.removeEventListener('pageshow', recheckAfterResume);
  }
  function recheckAfterResume() {
    if (Date.now() >= recheckAt && el.isConnected && atdActive()) paintTd();
  }
  el.addEventListener('nfl2026:unmount', clearCutoff, { once: true });

  function scheduleCutoff(games, expiry, now) {
    clearCutoff();
    if (!el.isConnected || !atdActive()) return;
    const starts = btMod.openGames((games || []).filter(g => Number(g.week) === Number(curWeek)), now);
    recheckAt = Math.min(expiry > now ? expiry : Infinity,
      starts.length ? Date.parse(starts[0].kickoff_utc) : Infinity);
    if (!Number.isFinite(recheckAt)) return;
    document.addEventListener('visibilitychange', recheckAfterResume);
    window.addEventListener('pageshow', recheckAfterResume);
    propExpiryTimer = setTimeout(() => {
      if (el.isConnected && atdActive()) paintTd();
    }, Math.max(0, Math.min(recheckAt - Date.now() + 25, 2147483647)));
  }

  async function paintAtd() {
    clearCutoff();
    const on = atdActive();
    setAtdMode(!!on);
    if (!on) return;
    const listEl = el.querySelector('#atd-list');
    const scope = active;
    if (typePool === undefined) {
      listEl.innerHTML = '<div class="state state--loading">Loading the model’s legs…</div>';
      try {
        [typePool, typeCalib] = await Promise.all([
          loadJson('/data/leg_pool.json'),
          loadJson('/data/parlay_backtest.json').catch(() => null),
        ]);
      } catch { typePool = null; }
      if (!el.isConnected || !atdActive() || active !== scope) return;
      // The pool fetch may itself span a kickoff. Rebuild the picker against
      // the same clock as the legs before rendering the first results.
      return paintTd();
    }
    if (!typePool) {
      listEl.innerHTML = '<div class="state">The model’s leg pool is unavailable, so no cards can be built.</div>';
      betShown.atd = [];
      return;
    }
    const games = sched && sched.games;
    const types = typesOn();
    const now = Date.now();
    const expiry = propInjuryDeadline(typePool);
    const usesProps = types.some((type) => type !== 'ml');
    const legs = btMod.typeLegs(typePool, types, games, now);
    // RC-02 — ONE effective count, the very value the stepper displays, for the
    // generator too (a saved WEEK 10 shows 7 on GAME and must build 7).
    const n = btMod.stepValue({ ...typeState, types }, scope, legCountsForScope());
    let cards = [];
    let html = '';
    if (scope === 'game' && typeGame === null) {
      html = '<div class="state" role="status">No more games with a confirmed kickoff this week.</div>';
    } else if (scope === 'game' && typeGame === '') {
      html = '<div class="state" role="status">The selected game closed. Choose another game.</div>';
    } else if (scope === 'game') {
      const res = btMod.gameMixCards(legs, n, btMod.typeTable(typeCalib, typePool), typeGame);
      cards = btMod.sortCards(res.cards, typeState.sort);
      html = cards.length
        ? renderGameSelectionRisk(cards, games, typePool.week)
          + cards.map((c) => btMod.renderTypeCard(c, { scope, types, games, exact: res.exact })).join('')
        : `<div class="state">${res.reason}</div>`;
    } else {
      // R133 — owner: whenever MONEYLINE is chosen, the two most likely
      // moneyline-only cards ride above the mixed ones.
      const onlyMl = types.length === 1 && types[0] === 'ml';
      const ml = types.includes('ml') && !onlyMl ? btMod.moneylineCards(legs, n) : [];
      const res = btMod.weekMixCards(legs, n);
      const mix = btMod.sortCards(res.cards, typeState.sort);
      cards = [...ml, ...mix];
      html = (ml.length ? btMod.sectionHead('TOP MONEYLINE CARDS')
          + ml.map((c) => btMod.renderTypeCard(c, { scope, types, games, label: 'MONEYLINE ONLY' })).join('') : '')
        + (ml.length && mix.length ? btMod.sectionHead(typeState.sort === 'payout'
          ? 'MIXED CARDS · BIGGEST PAYOUT FIRST' : 'MIXED CARDS · MOST LIKELY FIRST') : '')
        + (mix.length ? mix.map((c) => btMod.renderTypeCard(c, { scope, types, games })).join('')
          : `<div class="state">${res.reason}</div>`);
    }
    const freshnessNote = usesProps && expiry <= now
      ? `<div class="state" role="status">${PROP_INJURY_HOLD}</div>` : '';
    listEl.innerHTML = freshnessNote + provisionalPropNote(cards) + html;
    scheduleCutoff(games, usesProps ? expiry : Infinity, now);
    betShown.atd = cards;
    if (cards.length) addBetButtons(listEl, cards);
  }

  async function paintTd() {
    clearCutoff();
    const host = el.querySelector('#td-controls');
    const legBox = el.querySelector('#leg-controls');
    if (legBox) legBox.hidden = true;
    if (!host) return;
    if (!tdEligible()) { host.hidden = true; setAtdMode(false); return; }
    if (!btMod) {
      try { btMod = await import('../bet-types.js'); } catch { return; }
      if (!typeState) typeState = btMod.readState();
      if (!tdEligible()) return;
    }
    const eff = { ...typeState, types: typesOn() };
    const counts = legCountsForScope();
    if (!eff.types.length) {
      const v = btMod.stepValue(eff, active, counts);
      const leg = v == null || v === 'all' ? 'all' : String(v);
      if (leg !== String(activeLeg)) {
        activeLeg = leg;
        paintLegSeg();
        syncFiltersSummary();
        paintList();
      }
    }
    // the picker offers this week's games still to play (later weeks have no legs yet)
    const open = btMod.openGames(((sched && sched.games) || []).filter((g) => Number(g.week) === Number(curWeek)));
    if (!open.some((g) => String(g.game_id) === String(typeGame))) {
      // Do not replace a viewer's selected matchup after kickoff.
      const expired = typeGame !== null && active === 'game' && eff.types.length;
      typeGame = !open.length ? null : expired ? '' : String(open[0].game_id);
    }
    host.hidden = false;
    host.innerHTML = btMod.typeControls(eff, active, counts,
      { types: selWeek === curWeek, games: open, gameId: typeGame });
    await paintAtd();
  }

  // R90 — the order IS the fix. Mode first (week, scope), then one collapsed
  // FILTERS panel, then the collapsed glossary, then the graded surfaces, then
  // the cards. Measured first-card top at 402x874: 1,217 px before, 733 px now.
  el.innerHTML =
    head +
    wkBar(weeks, selWeek) +
    scopeSeg(active) +
    // R101c — the anytime-TD selector (layout B), shown on WEEK and (R101b) GAME
    // for the current week only; its cards replace the slate list while a TD
    // mode is on.
    '<div id="td-controls" hidden></div>' +
    filtersPanel(readFiltersOpen()) +
    legend() +
    retroPanel(readRetroOpen()) +
    '<div id="portfolio-risk" hidden></div>' +
    '<div id="parlays-list" class="card-list"></div>' +
    '<div id="atd-list" class="card-list" hidden></div>' +
    '<div id="myparlays-host" hidden></div>' +
    '<div id="mybets-host" hidden></div>';
  paintLegSeg();
  paintTierSeg();
  paintSortSeg();
  paintList();

  // R90 — remember the panel the viewer left open (or shut), per viewer.
  const filtersBox = el.querySelector('#parlay-filters');
  if (filtersBox) filtersBox.addEventListener('toggle', () => writeFiltersOpen(filtersBox.open));
  // R95 — and the graded-chrome panel, the same way.
  const retroBox = el.querySelector('#parlay-retro');
  if (retroBox) {
    retroBox.addEventListener('toggle', () => {
      writeRetroOpen(retroBox.open);
      priceOffSlateRows();   // R121 — the $100 line is in here
    });
  }
  // R90/F20 — arrow keys inside the two grouped chip rows.
  wireArrowKeys(el.querySelector('.pw-wkbar'), '.wk-chip');
  wireArrowKeys(el.querySelector('.scopeseg'), '.seg-btn');
  // R101b — GAME is the default scope and carries the TD pills too: paint them
  // once the list is up (the small selector module loads after first paint; a
  // cards document is fetched only once a TD mode is on).
  paintTd();

  /**
   * R76 — MY mode. The seed-driven builder and the ~294 KB leg pool it searches
   * are BOTH loaded here, on the tap, and never on a cold mount: a user who
   * stays on GAME or WEEK pays nothing for either. The slate's own chrome (week
   * chips, leg counts, tiers, sort, buckets, the P&L line) is hidden rather than
   * rebuilt, because none of it describes a card you just invented.
   */
  // R82 — `.rv-strip--parlay` joins the list. It is the R71 review banner
  // ("WK n PARLAYS: 0/66 hit · legs 0/177 · 66 pending"), a SIBLING of
  // #parlays-list rather than a child of it, so hiding the list never hid it:
  // it stayed over the MY cards grading a slate none of them are on.
  // R90 — '#parlay-filters' is the panel the three control hosts now live in;
  // the hosts stay on the list so each one is provably hidden whether or not
  // the panel happens to be open when MY is tapped.
  const myChrome = ['.pw-wkbar', '#parlay-filters', '#leg-controls', '#tier-controls',
    '#sort-controls', '#parlay-retro', '#parlay-buckets', '#parlay-pnl', '.legend', '#parlays-list', '#portfolio-risk',
    '.rv-strip--parlay'];
  let myMounted = false;
  // The leg pool's week, once mountMyParlays has read it (null until then).
  let myPoolWeek = null;

  function setMyChromeHidden(hidden) {
    myChrome.forEach((sel) => {
      const node = el.querySelector(sel);
      if (node) node.hidden = hidden;
    });
  }

  /** Paint the MY-mode subtitle from the best week we currently know. */
  function syncMySub() {
    const sub = el.querySelector('.view-sub');
    // textContent, not innerHTML: this line carries no pill and never any markup.
    if (sub) sub.textContent = mySubText(myPoolWeek != null ? myPoolWeek : selWeek);
  }

  function enterMyMode() {
    setMyChromeHidden(true);
    // Until the pool lands, the week the view already knows is the honest
    // stand-in — the pool is built for the current week, so they agree in every
    // case but a stale feed, and then the pool's own number replaces this one.
    syncMySub();
    const host = el.querySelector('#myparlays-host');
    if (!host) return;
    host.hidden = false;
    if (myMounted) return;
    myMounted = true;
    host.innerHTML = '<div class="state state--loading">Loading My Parlays…</div>';
    import('./myparlays.js')
      .then((mod) => mod.default(host))
      .then((week) => {
        if (week == null) return;
        myPoolWeek = week;
        if (active === 'my') syncMySub();   // the tab may have been left already
      })
      .catch((err) => {
        console.warn('[nfl2026] my parlays failed to load:', err);
        myMounted = false;
        host.innerHTML = '<div class="state">My Parlays unavailable — the view '
          + 'failed to load.</div>';
      });
  }

  function exitMyMode() {
    setMyChromeHidden(false);
    // R90 — setMyChromeHidden un-hides everything it hid, including the two
    // graded surfaces; the ungraded-week rule has to be re-applied behind it.
    syncGradedChrome();
    // R82 — restore the slate line EXACTLY, ARCHIVED pill included. innerHTML,
    // because that pill is markup; archivedFor is the same test syncWeekChrome
    // is given, so a closed past week comes back marked as it left.
    const sub = el.querySelector('.view-sub');
    if (sub) sub.innerHTML = subText(selWeek, archivedFor(selWeek));
    const host = el.querySelector('#myparlays-host');
    if (host) host.hidden = true;
  }

  /**
   * R110 — BETS mode: the owner's ledger (app/views/mybets.js, loaded on the
   * tap). Like MY it hides the slate's chrome, none of which describes a bet
   * already placed.
   */
  let betsMod = null;
  function enterBetsMode() {
    setMyChromeHidden(true);
    const sub = el.querySelector('.view-sub');
    if (sub) sub.textContent = 'MY BETS · kept on this device · graded from the results feed';
    const host = el.querySelector('#mybets-host');
    if (!host) return;
    host.hidden = false;
    host.innerHTML = '<div class="state state--loading">Loading My Bets…</div>';
    import('./mybets.js')
      .then((mod) => { betsMod = mod; return mod.default(host); })
      .catch((err) => {
        console.warn('[nfl2026] my bets failed to load:', err);
        host.innerHTML = '<div class="state">My Bets unavailable — the view failed to load.</div>';
      });
  }

  function exitBetsMode() {
    const host = el.querySelector('#mybets-host');
    if (host) host.hidden = true;
  }

  /** R110 — I BET THIS on a slate or anytime-TD card: open the save sheet. */
  function onBetTap(e) {
    const btn = e.target.closest('.bet-this');
    if (!btn) return;
    const node = btn.closest('.card');
    const i = node ? Number(node.dataset.betI) : NaN;
    const atd = e.currentTarget.id === 'atd-list';
    if (atd && Date.now() >= recheckAt) {
      paintTd();
      return;
    }
    const card = (atd ? betShown.atd : betShown.list)[i];
    if (!card) return;
    const legs = (card.legs || []).map((l) => ({ ...l, game_id: l.game_id != null ? l.game_id : card.game_id }));
    const priced = legs.reduce((p, l) => p * Number(l.implied_prob), 1);
    const joint = card.joint_model_prob;
    const legacyModel = Number.isFinite(priced) && Number.isFinite(Number(card.model_ev))
      ? (1 + Number(card.model_ev)) * priced : null;
    const model = atd ? card.model_prob : (Number.isFinite(joint) && joint >= 0 && joint <= 1 ? joint : legacyModel);
    const source = atd ? 'td' : (scopeOf(card) === 'week' ? 'week' : 'game');
    import('./mybets.js')
      .then((mod) => mod.openBetSheet({ source, week: curWeek, legs, title: card.parlay_id || card.mode || null, model }))
      .catch((err) => console.warn('[nfl2026] my bets failed to load:', err));
  }
  ['#parlays-list', '#atd-list'].forEach((sel) => {
    const node = el.querySelector(sel);
    if (node) node.addEventListener('click', onBetTap);
  });

  // R73 — week chips (event delegation, one listener; a tap on the selected
  // week is a no-op).
  const bar = el.querySelector('.pw-wkbar');
  if (bar) {
    // Reveal the actual week on a narrow screen without scrolling the page.
    const selected = bar.querySelector('.wk-chip[aria-pressed="true"]');
    if (selected) bar.scrollLeft = selected.offsetLeft - (bar.clientWidth - selected.offsetWidth) / 2;
    bar.addEventListener('click', (e) => {
      const btn = e.target.closest('.wk-chip');
      if (!btn) return;
      const week = Number(btn.dataset.wk);
      if (!Number.isFinite(week) || week === selWeek) return;
      // R73 — the leg count is per week (ALL on arrival), as the chips were;
      // built cards on the current week keep their size.
      if (typeState && !typesOn().length) typeState = { ...typeState, legs: 'all' };
      selectWeek(week).then(() => paintTd());
    });
  }

  // R72 — bucket chips (delegated on the persistent host; tap again clears).
  const bucketBox = el.querySelector('#parlay-buckets');
  if (bucketBox) {
    bucketBox.addEventListener('click', (e) => {
      const btn = e.target.closest('.rv-bucket');
      if (!btn || !reviewMod) return;
      const b = btn.dataset.bucket;
      activeBucket = activeBucket === b ? null : b;
      paintBuckets();
      paintList();
    });
  }

  // Wire the scope control: switching scope resets the leg filter to ALL and
  // rebuilds the leg-count chips for the new scope.
  const seg = el.querySelector('.scopeseg');
  if (seg) {
    seg.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      active = btn.dataset.seg;
      activeLeg = 'all';
      // R133 — switching scope resets the published-card leg filter to ALL, as
      // the chips did; a built card keeps its size.
      if (typeState && !typesOn().length) typeState = { ...typeState, legs: 'all' };
      seg.querySelectorAll('.seg-btn').forEach((b) => {
        const on = b === btn;
        b.classList.toggle('seg-btn--active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');   // R90/F20
      });
      if (active === 'my') { exitBetsMode(); paintTd(); enterMyMode(); return; }
      if (active === 'bets') { exitMyMode(); paintTd(); enterBetsMode(); return; }
      exitBetsMode();
      exitMyMode();
      paintLegSeg();
      paintTierSeg();
      paintList();
      paintTd();
    });
  }

  // Wire the leg-count selector (delegated on the persistent container).
  const legBox = el.querySelector('#leg-controls');
  if (legBox) {
    legBox.addEventListener('click', (e) => {
      const btn = e.target.closest('.leg-chip');
      if (!btn) return;
      activeLeg = btn.dataset.leg;
      legBox.querySelectorAll('.leg-chip').forEach((b) => {
        const on = b === btn;
        b.classList.toggle('leg-chip--active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      paintList();
    });
  }

  // R75 — tier chips (delegated on the persistent host, same idiom).
  const tierBox = el.querySelector('#tier-controls');
  if (tierBox) {
    tierBox.addEventListener('click', (e) => {
      const btn = e.target.closest('.leg-chip');
      if (!btn || !btn.dataset.tier) return;
      activeTier = btn.dataset.tier;
      tierBox.querySelectorAll('.leg-chip').forEach((b) => {
        const on = b === btn;
        b.classList.toggle('leg-chip--active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      paintList();
    });
  }

  // R133 — bet-type chips and the leg stepper (delegated on the persistent host).
  const tdBox = el.querySelector('#td-controls');
  if (tdBox) {
    tdBox.addEventListener('click', (e) => {
      if (!btMod || !typeState) return;
      const eff = { ...typeState, types: typesOn() };
      const next = btMod.typeTap(eff, e.target, active, legCountsForScope());
      if (!next) return;
      // a past week shows no type chips, so a tap there can only move the stepper
      typeState = selWeek === curWeek ? next : { ...typeState, legs: next.legs };
      btMod.writeState(typeState);
      paintTd();
    });
    // R133 — GAME's game picker
    tdBox.addEventListener('change', (e) => {
      const pick = e.target.closest('#game-pick');
      if (!pick || pick.value === typeGame) return;
      typeGame = pick.value;
      paintAtd();
    });
  }

  // R75 — sort chips. The list re-sorts; no filter and no fetch changes.
  const sortBox = el.querySelector('#sort-controls');
  if (sortBox) {
    sortBox.addEventListener('click', (e) => {
      const btn = e.target.closest('.leg-chip');
      if (!btn || !btn.dataset.sort || btn.dataset.sort === activeSort) return;
      activeSort = btn.dataset.sort;
      sortBox.querySelectorAll('.leg-chip').forEach((b) => {
        const on = b === btn;
        b.classList.toggle('leg-chip--active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      paintList();
    });
  }
}

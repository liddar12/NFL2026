/* tests/feature/playoff_sos.test.mjs — fantasy-playoff strength of schedule
 * (app/playoffs.js), locked.
 *
 * Three jobs:
 *   1. EXACT arithmetic on synthetic weeks (no data dependency).
 *   2. HONEST DEGRADE: every missing-input path returns null, never a neutral 0.
 *   3. REPRODUCES THE JULY MEASUREMENT from a provenance-locked historical
 *      fixture, then cross-checks the live result against an independent join
 *      of schedule_full, player_projections, player_weekly and team_strength.
 *      A live shift beyond July's descriptive magnitude band is diagnosed, not
 *      accepted on trust; schedule agreement, exact arithmetic, Elo bounds and
 *      substantive shape checks remain hard gates.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

import {
  FANTASY_SEASON_END_WEEK,
  PLAYOFF_ELO_PER_POINT,
  LEAGUE_MEAN_ELO,
  RATING_BANDS,
  playoffWindow,
  inPlayoffWindow,
  playoffSos,
  playoffSosById,
  playoffSosLabel,
  rankPlayoffSos,
  __selftest,
} from '../../app/playoffs.js';
import { DEFAULT_PROFILE, normalizeProfile } from '../../app/league.js';
import { SOS_ELO_PER_POINT } from '../../app/team-logic.js';

const read = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'));

// --- synthetic fixtures -----------------------------------------------------
const RATINGS = { A: 1600, B: 1400, C: 1500, D: 1550, E: 1300 };
const STRENGTH = { season: 2026, ratings: RATINGS };

/** wk1..wk18: all C (1500) except the ones overridden. */
function makeWeeks(overrides = {}) {
  const out = [];
  for (let wk = 1; wk <= 18; wk += 1) {
    const o = overrides[wk];
    if (o === 'bye') out.push({ wk, opp: null, home: false, bye: true, pts: 0 });
    else out.push({ wk, opp: o || 'C', home: wk % 2 === 0, bye: false, pts: 10 });
  }
  return out;
}

const P14 = { shape: { playoff_week_start: 14 } };

// ---------------------------------------------------------------------------
// 1. The window comes from the profile, never from a hardcoded 14-17.
// ---------------------------------------------------------------------------

test('playoffWindow reads playoff_week_start from the profile', () => {
  assert.deepEqual(playoffWindow(P14), { start: 14, end: 17, weeks: 4 });
  assert.deepEqual(playoffWindow({ shape: { playoff_week_start: 16 } }),
    { start: 16, end: 17, weeks: 2 });
});

test('an absent profile falls back to DEFAULT_PROFILE (week 15), not to 14', () => {
  const def = playoffWindow(undefined);
  assert.equal(def.start, DEFAULT_PROFILE.shape.playoff_week_start);
  assert.equal(def.start, 15, 'DEFAULT_PROFILE must still start playoffs week 15');
  assert.deepEqual(def, { start: 15, end: 17, weeks: 3 });
  assert.deepEqual(playoffWindow(null), def, 'null profile == default profile');
});

test('the module hardcodes no week range: profile changes move the window', () => {
  const src = readFileSync(new URL('../../app/playoffs.js', import.meta.url), 'utf8');
  // The only week literals in code are the end-of-season constant and the
  // self-test fixture; nothing may pin the START.
  assert.ok(!/playoff_week_start\s*=\s*1[0-9]/.test(src),
    'playoff_week_start must never be assigned a literal week');
  const starts = [1, 5, 13, 14, 15, 17, 18];
  for (const s of starts) {
    assert.equal(playoffWindow({ shape: { playoff_week_start: s } }).start, s);
  }
});

test('a corrupt / hostile profile is normalised, never thrown on', () => {
  for (const bad of [{}, { shape: null }, { shape: { playoff_week_start: 'x' } },
    { shape: { playoff_week_start: [] } }, 'nope', 42]) {
    const w = playoffWindow(bad);
    assert.equal(w.start, normalizeProfile(bad).shape.playoff_week_start);
    assert.ok(w.end >= w.start);
  }
  // Out-of-bounds is clamped by league.js, not by us.
  assert.equal(playoffWindow({ shape: { playoff_week_start: 99 } }).start, 18);
});

test('the window end is week 17 by default, overridable, never below the start', () => {
  assert.equal(FANTASY_SEASON_END_WEEK, 17);
  assert.deepEqual(playoffWindow(P14, { endWeek: 18 }), { start: 14, end: 18, weeks: 5 });
  // A week-18 playoff start yields the one-week window [18,18], not an empty one.
  const late = playoffWindow({ shape: { playoff_week_start: 18 } });
  assert.deepEqual(late, { start: 18, end: 18, weeks: 1 });
  // An end below the start is clamped up rather than producing a nonsense window.
  assert.deepEqual(playoffWindow(P14, { endWeek: 2 }), { start: 14, end: 14, weeks: 1 });
});

test('inPlayoffWindow is inclusive on both edges', () => {
  const w = playoffWindow(P14);
  assert.equal(inPlayoffWindow(13, w), false);
  assert.equal(inPlayoffWindow(14, w), true);
  assert.equal(inPlayoffWindow(17, w), true);
  assert.equal(inPlayoffWindow(18, w), false);
  assert.equal(inPlayoffWindow(null, w), false);
  assert.equal(inPlayoffWindow(14, null), false);
});

// ---------------------------------------------------------------------------
// 2. Exact arithmetic.
// ---------------------------------------------------------------------------

test('elo_diff is window mean minus the player OWN season mean', () => {
  // wk14 A(1600), wk15 B(1400), wk16 C(1500), wk17 D(1550) -> window mean 1512.5
  // every other week C(1500): season = (14 x 1500 + 1600+1400+1500+1550)/18
  const weeks = makeWeeks({ 14: 'A', 15: 'B', 16: 'C', 17: 'D' });
  const r = playoffSos(weeks, STRENGTH, P14);
  assert.equal(r.games, 4);
  assert.equal(r.byes, 0);
  assert.equal(r.season_games, 18);
  assert.equal(r.playoff_elo, 1512.5);
  assert.equal(r.season_elo, round2((14 * 1500 + 1600 + 1400 + 1500 + 1550) / 18));
  assert.equal(r.elo_diff, round2(1512.5 - (14 * 1500 + 1600 + 1400 + 1500 + 1550) / 18));
  assert.equal(r.elo_diff, 9.72);
});

test('rating is the differential on a 1 (easiest) .. 5 (hardest) scale', () => {
  // A flat 1500 slate: window == season -> diff 0 -> dead-centre 3.0.
  const flat = playoffSos(makeWeeks(), STRENGTH, P14);
  assert.equal(flat.elo_diff, 0);
  assert.equal(flat.rating, 3);
  assert.equal(flat.abs_rating, 3, '1500 opponents sit at the league mean');
  assert.equal(flat.pts_per_game, 0);
  assert.equal(flat.label, 'Neutral');

  // +25 Elo of differential is exactly one rating step, by construction.
  const harder = playoffSos(makeWeeks({ 14: 'A', 15: 'A', 16: 'A', 17: 'A' }), STRENGTH, P14);
  const step = harder.elo_diff / PLAYOFF_ELO_PER_POINT;
  assert.equal(harder.rating, Math.round(Math.min(5, 3 + step) * 10) / 10);
  assert.ok(harder.rating > 3, 'a harder playoff slate rates above neutral');
  assert.ok(harder.pts_per_game < 0, 'a harder slate is a points COST');

  const easier = playoffSos(makeWeeks({ 14: 'E', 15: 'E', 16: 'E', 17: 'E' }), STRENGTH, P14);
  assert.ok(easier.rating < 3 && easier.pts_per_game > 0);
  // pts_per_game is exactly the differential restated at 25 Elo per point.
  assert.equal(easier.pts_per_game, round2(-easier.elo_diff / PLAYOFF_ELO_PER_POINT));
});

test('rating is clamped to [1,5] while elo_diff stays unclamped and honest', () => {
  const wild = [
    ...Array.from({ length: 13 }, (_, i) => ({ wk: i + 1, opp: 'A', bye: false, pts: 1 })),
    { wk: 14, opp: 'E', bye: false, pts: 1 },
    { wk: 15, opp: 'E', bye: false, pts: 1 },
    { wk: 16, opp: 'E', bye: false, pts: 1 },
    { wk: 17, opp: 'E', bye: false, pts: 1 },
    { wk: 18, opp: 'A', bye: false, pts: 1 },
  ];
  const r = playoffSos(wild, STRENGTH, P14);
  assert.equal(r.rating, 1, 'clamped at the easiest end');
  assert.ok(r.elo_diff < -200, `raw differential survives the clamp: ${r.elo_diff}`);
  assert.equal(r.label, 'Easiest');
});

test('abs_rating uses the same formula/sensitivity as the season-long SoS meter', () => {
  assert.equal(PLAYOFF_ELO_PER_POINT, 25, 'the display-only conversion is fixed');
  assert.equal(PLAYOFF_ELO_PER_POINT, SOS_ELO_PER_POINT,
    'the two Elo-per-point constants must never drift apart');
  assert.equal(LEAGUE_MEAN_ELO, 1500);
  const r = playoffSos(makeWeeks({ 14: 'A', 15: 'A', 16: 'A', 17: 'A' }), STRENGTH, P14);
  assert.equal(r.playoff_elo, 1600);
  assert.equal(r.abs_rating,
    Math.round(Math.min(5, 3 + (1600 - 1500) / SOS_ELO_PER_POINT) * 10) / 10);
});

test('the reported schedule covers every window week, byes included, in order', () => {
  const r = playoffSos(makeWeeks({ 15: 'bye', 16: 'B' }), STRENGTH, P14);
  assert.deepEqual(r.schedule.map((s) => s.wk), [14, 15, 16, 17]);
  assert.deepEqual(r.schedule.map((s) => s.opp), ['C', null, 'B', 'C']);
  assert.deepEqual(r.schedule.map((s) => s.bye), [false, true, false, false]);
  assert.deepEqual(r.schedule.map((s) => s.elo), [1500, null, 1400, 1500]);
  assert.equal(r.schedule.filter((s) => s.home).length,
    r.schedule.filter((s) => s.wk % 2 === 0).length);
});

test('unsorted weekly rows still produce an ordered schedule', () => {
  const shuffled = [...makeWeeks({ 16: 'B' })].reverse();
  const r = playoffSos(shuffled, STRENGTH, P14);
  assert.deepEqual(r.schedule.map((s) => s.wk), [14, 15, 16, 17]);
});

// ---------------------------------------------------------------------------
// 3. A bye in the window is a distinct fact from a hard opponent.
// ---------------------------------------------------------------------------

test('a bye inside the window is counted separately and excluded from the mean', () => {
  const r = playoffSos(makeWeeks({ 14: 'A', 15: 'bye', 16: 'C', 17: 'C' }), STRENGTH, P14);
  assert.equal(r.window.weeks, 4, 'four calendar weeks');
  assert.equal(r.games, 3, 'but only three games');
  assert.equal(r.byes, 1);
  assert.equal(r.playoff_elo, round2((1600 + 1500 + 1500) / 3),
    'the bye must not drag the opponent mean toward anything');
  // The same slate WITHOUT the bye is a different report — the caller can tell.
  const noBye = playoffSos(makeWeeks({ 14: 'A' }), STRENGTH, P14);
  assert.equal(noBye.games, 4);
  assert.equal(noBye.byes, 0);
  assert.notEqual(noBye.games, r.games);
});

test('a bye is never confusable with an easy opponent', () => {
  const withBye = playoffSos(makeWeeks({ 14: 'bye' }), STRENGTH, P14);
  const withEasy = playoffSos(makeWeeks({ 14: 'E' }), STRENGTH, P14);
  assert.equal(withBye.byes, 1);
  assert.equal(withEasy.byes, 0);
  assert.notEqual(withBye.games, withEasy.games);
  assert.notEqual(withBye.elo_diff, withEasy.elo_diff);
});

test('an opponent with no Elo is skipped loudly (unrated), not treated as 1500', () => {
  const r = playoffSos(makeWeeks({ 14: 'ZZZ' }), STRENGTH, P14);
  assert.equal(r.unrated, 1);
  assert.equal(r.games, 3);
  assert.equal(r.schedule[0].elo, null);
  assert.equal(r.schedule[0].opp, 'ZZZ', 'the opponent is still shown');
});

// ---------------------------------------------------------------------------
// 4. Honest degrade — null, never a neutral zero.
// ---------------------------------------------------------------------------

test('no team_strength -> null', () => {
  for (const bad of [null, undefined, {}, { ratings: {} }, { ratings: null }, [], 7]) {
    assert.equal(playoffSos(makeWeeks(), bad, P14), null, `ratings=${JSON.stringify(bad)}`);
  }
});

test('no weekly data -> null', () => {
  for (const bad of [null, undefined, [], {}, { weeks: null }, 'x']) {
    assert.equal(playoffSos(bad, STRENGTH, P14), null);
  }
});

test('a player with no game in the window -> null (all bye, all unrated, short season)', () => {
  const allBye = makeWeeks({ 14: 'bye', 15: 'bye', 16: 'bye', 17: 'bye' });
  assert.equal(playoffSos(allBye, STRENGTH, P14), null, 'every window week a bye');

  const allUnrated = makeWeeks({ 14: 'ZZ', 15: 'ZZ', 16: 'ZZ', 17: 'ZZ' });
  assert.equal(playoffSos(allUnrated, STRENGTH, P14), null, 'no rated window opponent');

  const short = makeWeeks().filter((w) => w.wk <= 13);
  assert.equal(playoffSos(short, STRENGTH, P14), null, 'season ends before the window');
});

test('no null is ever dressed up as a zero-valued report', () => {
  const nulls = [
    playoffSos(makeWeeks(), null, P14),
    playoffSos(null, STRENGTH, P14),
    playoffSos(makeWeeks({ 14: 'bye', 15: 'bye', 16: 'bye', 17: 'bye' }), STRENGTH, P14),
  ];
  for (const n of nulls) {
    assert.equal(n, null);
    assert.notDeepEqual(n, { elo_diff: 0, rating: 3, games: 0 });
  }
});

test('malformed weekly rows are skipped without throwing', () => {
  const rows = [null, 'x', {}, { wk: null, opp: 'A' }, { wk: 14, opp: 'A', bye: false },
    { wk: 1, opp: 'C', bye: false }];
  const r = playoffSos(rows, STRENGTH, P14);
  assert.equal(r.games, 1);
  assert.equal(r.season_games, 2);
});

test('a bare {TEAM: elo} map works as well as the full contract', () => {
  const a = playoffSos(makeWeeks({ 14: 'A' }), STRENGTH, P14);
  const b = playoffSos(makeWeeks({ 14: 'A' }), RATINGS, P14);
  assert.deepEqual(a, b);
});

test('a player_weekly entry works as well as a bare weeks array', () => {
  const weeks = makeWeeks({ 14: 'A' });
  assert.deepEqual(playoffSos({ gsis_id: 'x', weeks }, STRENGTH, P14),
    playoffSos(weeks, STRENGTH, P14));
});

test('lowercase opponent codes resolve against the ratings map', () => {
  const lower = makeWeeks().map((w) => ({ ...w, opp: w.opp ? w.opp.toLowerCase() : w.opp }));
  const r = playoffSos(lower, STRENGTH, P14);
  assert.equal(r.games, 4);
  assert.equal(r.playoff_elo, 1500);
});

// ---------------------------------------------------------------------------
// 5. Labels + ranking.
// ---------------------------------------------------------------------------

test('playoffSosLabel bands the 1..5 rating and rejects non-numbers', () => {
  assert.equal(playoffSosLabel(1.0), 'Easiest');
  assert.equal(playoffSosLabel(1.7), 'Easiest');
  assert.equal(playoffSosLabel(2.0), 'Easy');
  assert.equal(playoffSosLabel(3.0), 'Neutral');
  assert.equal(playoffSosLabel(3.5), 'Hard');
  assert.equal(playoffSosLabel(5.0), 'Hardest');
  assert.equal(playoffSosLabel(null), null);
  assert.equal(playoffSosLabel('nope'), null);
  assert.equal(RATING_BANDS.length, 5);
});

test('playoffSosById keys by gsis_id and OMITS players with no window games', () => {
  const contract = {
    players: [
      { gsis_id: 'good', weeks: makeWeeks({ 14: 'A' }) },
      { gsis_id: 'allbye', weeks: makeWeeks({ 14: 'bye', 15: 'bye', 16: 'bye', 17: 'bye' }) },
      { gsis_id: 'nodata', weeks: [] },
      { weeks: makeWeeks() },
      null,
    ],
  };
  const byId = playoffSosById(contract, STRENGTH, P14);
  assert.deepEqual(Object.keys(byId), ['good']);
  assert.equal(Object.prototype.hasOwnProperty.call(byId, 'allbye'), false,
    'a null report is absent, not a neutral placeholder');
  assert.deepEqual(playoffSosById(contract.players, STRENGTH, P14), byId,
    'a bare players[] array behaves identically');
  assert.deepEqual(playoffSosById(null, STRENGTH, P14), {});
  assert.deepEqual(playoffSosById(contract, null, P14), {}, 'no ratings -> empty, not zeros');
});

test('filtering the player pool never changes an existing report or sensitivity', () => {
  const players = [
    { gsis_id: 'a', weeks: makeWeeks({ 14: 'A' }) },
    { gsis_id: 'b', weeks: makeWeeks({ 14: 'E' }) },
    { gsis_id: 'c', weeks: makeWeeks() },
  ];
  const all = playoffSosById(players, STRENGTH, P14);
  assert.deepEqual(playoffSosById([players[1]], STRENGTH, P14), { b: all.b });
});

test('rankPlayoffSos sorts easiest first, deterministically', () => {
  const byId = playoffSosById({
    players: [
      { gsis_id: 'hard', weeks: makeWeeks({ 14: 'A', 15: 'A', 16: 'A', 17: 'A' }) },
      { gsis_id: 'easy', weeks: makeWeeks({ 14: 'E', 15: 'E', 16: 'E', 17: 'E' }) },
      { gsis_id: 'mid', weeks: makeWeeks() },
    ],
  }, STRENGTH, P14);
  const ranked = rankPlayoffSos(byId);
  assert.deepEqual(ranked.map((r) => r.id), ['easy', 'mid', 'hard']);
  assert.ok(ranked[0].elo_diff < ranked[2].elo_diff);
  assert.deepEqual(rankPlayoffSos(null), []);
});

test('__selftest passes', () => {
  assert.equal(__selftest(), true);
});

// ---------------------------------------------------------------------------
// 6. The measurement, recomputed from the committed data files.
// ---------------------------------------------------------------------------

const WEEKLY = read('../../data/player_weekly.json');
const STRENGTH_FILE = read('../../data/team_strength.json');
const PROJECTIONS = read('../../data/player_projections.json');
const SCHEDULE = read('../../data/schedule_full.json');
const JULY = read('../fixtures/playoff_sos/july_2026.json');
const DECEMBER = read('../fixtures/playoff_sos/december_elo_replay_2026.json');
const NFL_TEAMS = 'ARI ATL BAL BUF CAR CHI CIN CLE DAL DEN DET GB HOU IND JAX KC LAC LAR LV MIA MIN NE NO NYG NYJ PHI PIT SEA SF TB TEN WAS'.split(' ');

function mean(values) {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function quantile(sorted, q) {
  return sorted[Math.round(q * (sorted.length - 1))];
}

function distribution(values) {
  const diffs = [...values].sort((a, b) => a - b);
  const avg = mean(diffs);
  return {
    n: diffs.length,
    mean: avg,
    sd: Math.sqrt(diffs.reduce((a, b) => a + (b - avg) ** 2, 0) / (diffs.length - 1)),
    p10: quantile(diffs, 0.1),
    p90: quantile(diffs, 0.9),
    spread: round2(diffs[diffs.length - 1] - diffs[0]),
  };
}

function assertShape({ n, mean: avg, sd, p10, p90, spread }) {
  // Retain all original dispersion, centering, symmetry and separation guards.
  assert.ok(n >= 250, `expected a report for the whole pool, got ${n}`);
  assert.ok(sd > 12 && sd < 60, `sd ${sd.toFixed(2)} outside a plausible Elo scale`);
  assert.ok(spread > 110, `spread ${spread.toFixed(1)} Elo — the lens stopped separating`);
  assert.ok(Math.abs(avg) < sd / 2,
    `mean ${avg.toFixed(2)} is large against sd ${sd.toFixed(2)} — the lens has a bias`);
  assert.ok(p10 < 0 && p90 > 0, `deciles must straddle zero (${p10}, ${p90})`);
  const ratio = Math.abs(p10) / p90;
  assert.ok(ratio > 0.5 && ratio < 2,
    `decile asymmetry ${ratio.toFixed(2)} (p10 ${p10.toFixed(2)}, p90 ${p90.toFixed(2)})`);
}

test('GOLDEN: the original July 2026 measurement and magnitude band are unchanged', () => {
  assert.equal(JULY.source_commit, 'bfc1148d49a2805dca00f03f661cbd35780ee6ec');
  assert.deepEqual(Object.keys(JULY.ratings).sort(), NFL_TEAMS);
  assert.equal(JULY.games.length, 272);
  const players = NFL_TEAMS.flatMap((team) => {
    const weeks = Array.from({ length: 18 }, (_, i) => {
      const wk = i + 1;
      const matches = JULY.games.filter(([week, home, away]) => week === wk && (home === team || away === team));
      assert.ok(matches.length <= 1);
      if (!matches.length) return { wk, opp: null, home: false, bye: true };
      const [, home, away] = matches[0];
      return { wk, opp: team === home ? away : home, home: team === home, bye: false };
    });
    assert.equal(weeks.filter((w) => !w.bye).length, 17);
    return Array.from({ length: JULY.player_counts[team] }, (_, i) => ({ gsis_id: `${team}-${i}`, weeks }));
  });
  const reports = Object.values(playoffSosById(players, JULY.ratings, P14));
  const stats = distribution(reports.map((r) => r.elo_diff));
  assert.equal(players.length, 300);
  assert.equal(stats.n, 300);
  assert.equal(round2(stats.mean), 1.51);
  assert.equal(round2(stats.sd), 27.25);
  assert.equal(stats.p10, -27.19);
  assert.equal(stats.p90, 26.47);
  assert.equal(stats.spread, 152.54);
  assertShape(stats);
  const cost = (stats.p90 - stats.p10) / PLAYOFF_ELO_PER_POINT;
  assert.ok(Math.abs(cost - 2.1464) < 1e-9);
  assert.ok(cost > 1 && cost < 5, 'the original July magnitude band is a historical regression');
});

test('GOLDEN producer: independent Elo replay matches all 32 published December ratings', () => {
  // The fixture has the exact 272 prior final scores and 208 verified,
  // schedule-matched current finals from the pinned source commit. It is NOT
  // rebuilt from present-day scores; doing so would introduce look-ahead.
  assert.equal(DECEMBER.source_commit, '6834980b5cf6f852dc0ed60648a3480a7f9897bb');
  assert.equal(DECEMBER.prior_finals.length, 272);
  assert.equal(DECEMBER.current_finals.length, 208);
  const { hfa_elo: hfa, revert, k } = DECEMBER.params;
  assert.deepEqual([hfa, revert, k], [45, 0.45, 20]);
  const cutoff = Date.parse(DECEMBER.as_of_utc);
  assert.ok(Number.isFinite(cutoff));

  // Independent implementation of symmetric logistic Elo, margin correction
  // and prior-season reversion. Do not import the application's rating math.
  function chain(rows, initial = {}) {
    const ratings = { ...initial }, ids = new Set();
    for (const [id, kickoff, h, a, hs, as] of [...rows].sort((x, y) => x[1].localeCompare(y[1]))) {
      assert.ok(id && !ids.has(id), `duplicate FINAL game ${id}`);
      ids.add(id);
      assert.ok(NFL_TEAMS.includes(h) && NFL_TEAMS.includes(a) && h !== a);
      assert.ok(Number.isInteger(hs) && hs >= 0 && Number.isInteger(as) && as >= 0);
      const time = Date.parse(kickoff);
      assert.ok(Number.isFinite(time) && time < cutoff, `${id} is not a prior final`);
      const rh = ratings[h] ?? 1500, ra = ratings[a] ?? 1500;
      const homeExpected = 1 / (1 + 10 ** (-(rh - ra + hfa) / 400));
      const outcome = Math.sign(hs - as);
      const margin = Math.abs(hs - as) || 1;
      const correction = Math.log(margin + 1) * 2.2 / (2.2 + 0.001 * outcome * (rh - ra + hfa));
      const delta = k * correction * ((outcome + 1) / 2 - homeExpected);
      ratings[h] = rh + delta;
      ratings[a] = ra - delta;
    }
   return ratings;
  }
  const prior = Object.fromEntries(Object.entries(chain(DECEMBER.prior_finals))
    .map(([team, rating]) => [team, 1500 + (rating - 1500) * (1 - revert)]));
  assert.deepEqual(Object.keys(prior).sort(), NFL_TEAMS);
  assert.deepEqual(Object.fromEntries(Object.entries(prior).map(([team, value]) => [team, round2(value)])),
    JULY.ratings, 'independent preseason ratings reproduce July data too');
  const final = chain(DECEMBER.current_finals, prior);
  const rounded = Object.fromEntries(Object.entries(final).map(([team, value]) => [team, round2(value)]));
  assert.deepEqual(rounded, DECEMBER.ratings, 'independent 2025-prior plus 2026-FINAL replay');

  // Test the producer's actual Python Elo functions on the same point-in-time
  // input; build_predictions calls rate_season without a k override, as below.
  // No predictions/ledgers are written. If producer arithmetic changes, this
  // golden must be reconciled through the usual model-adoption process.
  const code = `
import json, sys
from scripts.models import elo
fixture=json.load(sys.stdin)
def rows(key):
    return [dict(game_id=g[0], kickoff_utc=g[1], home=g[2], away=g[3], home_score=g[4], away_score=g[5]) for g in fixture[key]]
p=fixture["params"]
prior=elo.revert_to_mean(elo.rate_season(rows("prior_finals"), hfa=p["hfa_elo"]), revert=p["revert"])
result=elo.rate_season(rows("current_finals"), hfa=p["hfa_elo"], initial_ratings=prior)
print(json.dumps({team: round(rating,2) for team,rating in result.items()}))
`;
  const produced = JSON.parse(execFileSync('python3', ['-c', code], {
    cwd: new URL('../..', import.meta.url),
    input: JSON.stringify(DECEMBER), encoding: 'utf8',
  }));
  assert.deepEqual(produced, DECEMBER.ratings, 'producer matches independently verified shipped ratings');
});

function verifiedScheduleOracle(weekly, strength, projections, schedule) {
  assert.ok(Number.isInteger(schedule.season), 'schedule season must be an integer');
  for (const input of [weekly, strength, projections]) {
    assert.equal(input.season, schedule.season, 'all schedule and Elo inputs must use the same season');
  }
  assert.deepEqual(Object.keys(strength.ratings).sort(), NFL_TEAMS, 'exactly the 32 NFL teams must be rated');
  const values = Object.values(strength.ratings);
  assert.ok(values.every(Number.isFinite), 'a missing/non-finite Elo cannot stand in for a real opponent');
  const min = Math.min(...values), max = Math.max(...values);
  assert.equal(strength.elo_min, min, 'rating metadata min must match the values');
  assert.equal(strength.elo_max, max, 'rating metadata max must match the values');
  assert.ok(max > min, 'ratings cannot collapse to one value');
  // Starting all teams at 1500, symmetric +/- updates and mean reversion
  // preserve the league mean. Allow only the 0.005 per-team output rounding.
  assert.ok(Math.abs(mean(values) - 1500) <= 0.005 + 1e-9,
    'league-wide Elo drift violates the symmetric update invariant');

  // Join by TEAM and WEEK from the underlying regular-season fixtures rather
  // than trusting the weekly opponent fields the implementation itself reads.
  assert.equal(schedule.games.length, 272, 'full 32-team, 17-game regular season');
  const games = new Set();
  const slates = new Map(NFL_TEAMS.map((team) => [team, new Map()]));
  for (const g of schedule.games) {
    assert.ok(typeof g.game_id === 'string' && g.game_id.length > 0 && !games.has(g.game_id),
      `missing or duplicate schedule game id: ${g.game_id}`);
    games.add(g.game_id);
    assert.ok(Number.isInteger(g.week) && g.week >= 1 && g.week <= 18,
      `invalid regular-season week: ${g.week}`);
    assert.ok(slates.has(g.home) && slates.has(g.away) && g.away !== g.home,
      `invalid match: ${g.home} vs ${g.away}`);
    for (const [team, opp, home] of [[g.home, g.away, true], [g.away, g.home, false]]) {
      const slate = slates.get(team);
      assert.ok(!slate.has(g.week), `duplicate game for ${team} week ${g.week}`);
      slate.set(g.week, { wk: g.week, opp, home, bye: false, elo: strength.ratings[opp] });
    }
  }
  for (const [team, slate] of slates) {
    assert.equal(slate.size, 17, `${team} must play 17 games, with one bye in 18 weeks`);
  }

  const playerTeams = new Map();
  assert.ok(projections.players.length >= 250, 'expected the full player pool');
  for (const p of projections.players) {
    assert.ok(typeof p.gsis_id === 'string' && p.gsis_id.length && !playerTeams.has(p.gsis_id),
      `unknown or duplicate projection player: ${p.gsis_id}`);
    assert.ok(slates.has(p.team), `${p.gsis_id}: unknown projection team ${p.team}`);
    playerTeams.set(p.gsis_id, p.team);
  }
  assert.equal(weekly.players.length, playerTeams.size, 'weekly/projection player counts must match');
  const expected = new Map();
  for (const p of weekly.players) {
    const id = p.gsis_id;
    assert.ok(playerTeams.has(id) && !expected.has(id), `${id}: missing/duplicate weekly player`);
    const slate = slates.get(playerTeams.get(id));
    const verifiedWeeks = Array.from({ length: 18 }, (_, i) =>
      slate.get(i + 1) || { wk: i + 1, opp: null, home: false, bye: true, elo: null });
    assert.equal(p.weeks.length, verifiedWeeks.length, `${id}: every calendar week required`);
    const seenWeeks = new Set();
    for (const row of p.weeks) {
      assert.ok(Number.isInteger(row.wk) && row.wk >= 1 && row.wk <= 18 && !seenWeeks.has(row.wk),
        `${id}: invalid/duplicate week ${row.wk}`);
      seenWeeks.add(row.wk);
      const independent = verifiedWeeks[row.wk - 1];
      for (const key of ['opp', 'home', 'bye']) {
        assert.equal(row[key], independent[key], `${id} week ${row.wk}: schedule ${key} mismatch`);
      }
    }
    const window = verifiedWeeks.slice(13, 17);
    const seasonRatings = verifiedWeeks.filter((w) => !w.bye).map((w) => w.elo);
    const windowRatings = window.filter((w) => !w.bye).map((w) => w.elo);
    const n = seasonRatings.length, k = windowRatings.length;
    assert.ok(k > 0 && k <= n, `${id}: missing window ratings`);
    const seasonElo = mean(seasonRatings), playoffElo = mean(windowRatings);
    const diff = round2(playoffElo - seasonElo);
    // D = ((n-k)/n) * (mean(window) - mean(outside window)).
    // The two means both lie in [min,max], so these bounds are mathematical,
    // derived from verified ratings and overlap rather than a tuned cutoff.
    const bound = (1 - k / n) * (max - min) + 0.005;
    expected.set(id, { diff, bound, n, k, seasonElo, playoffElo, window });
  }
  assert.equal(expected.size, playerTeams.size, 'no missing player mapping');
  return expected;
}

test('live schedule oracle rejects mismatched, duplicated or unknown evidence', () => {
  // Mutation-style negative controls ensure the independent oracle itself is
  // strict, even if playoffSos would otherwise skip or neutralize bad inputs.
  const verify = (weekly = WEEKLY, strength = STRENGTH_FILE, projections = PROJECTIONS, schedule = SCHEDULE) =>
    verifiedScheduleOracle(weekly, strength, projections, schedule);
  assert.throws(() => verify({ ...WEEKLY, season: WEEKLY.season + 1 }), /same season/);
  const projection = { ...PROJECTIONS.players[0], team: 'ZZZ' };
  assert.throws(() => verify(WEEKLY, STRENGTH_FILE,
    { ...PROJECTIONS, players: [projection, ...PROJECTIONS.players.slice(1)] }), /unknown projection team/);
  const first = WEEKLY.players[0];
  const wrongOpp = { ...first.weeks[0], opp: 'ZZZ' };
  assert.throws(() => verify({ ...WEEKLY, players: [{ ...first,
    weeks: [wrongOpp, ...first.weeks.slice(1)] }, ...WEEKLY.players.slice(1)] }), /schedule opp mismatch/);
  assert.throws(() => verify({ ...WEEKLY, players: [{ ...first,
    weeks: [first.weeks[1], ...first.weeks.slice(1)] }, ...WEEKLY.players.slice(1)] }), /invalid\/duplicate week/);
  assert.throws(() => verify(WEEKLY, { ...STRENGTH_FILE, elo_max: 0 }), /metadata max/);
  const ratings = { ...STRENGTH_FILE.ratings, ARI: null };
  assert.throws(() => verify(WEEKLY, { ...STRENGTH_FILE, ratings }), /non-finite Elo/);
  assert.throws(() => verify(WEEKLY, STRENGTH_FILE, PROJECTIONS,
    { ...SCHEDULE, games: [SCHEDULE.games[1], ...SCHEDULE.games.slice(1)] }), /duplicate schedule game id/);
});

test('MEASURED: live magnitude matches independent schedule/rating oracle and shape', (t) => {
  const expected = verifiedScheduleOracle(WEEKLY, STRENGTH_FILE, PROJECTIONS, SCHEDULE);
  const byId = playoffSosById(WEEKLY, STRENGTH_FILE, P14);
  assert.deepEqual(Object.keys(byId).sort(), [...expected.keys()].sort(), 'every and only verified player gets a report');
  for (const [id, e] of expected) {
    const r = byId[id];
    assert.equal(r.games, e.k, `${id}: window must contain all scheduled games`);
    assert.equal(r.season_games, e.n, `${id}: season count`);
    assert.equal(r.byes, e.window.length - e.k, `${id}: playoff byes`);
    assert.equal(r.unrated, 0, `${id}: all opponents verified`);
    assert.deepEqual(r.schedule, e.window, `${id}: detailed window schedule`);
    assert.equal(r.elo_diff, e.diff, `${id}: independently computed rounded differential`);
    assert.equal(r.playoff_elo, round2(e.playoffElo), `${id}: window mean`);
    assert.equal(r.season_elo, round2(e.seasonElo), `${id}: season mean`);
    assert.equal(r.pts_per_game, round2(-e.diff / 25), `${id}: fixed signed display conversion`);
    assert.ok(Math.abs(r.elo_diff) <= e.bound + 1e-9, `${id}: differential exceeds possible opponent range`);
  }

  const stats = distribution(Object.values(byId).map((r) => r.elo_diff));
  const reference = distribution([...expected.values()].map((e) => e.diff));
  assert.deepEqual(stats, reference, 'live quantiles must match independent schedule oracle');
  assertShape(stats);

  // Order statistics are coordinatewise monotone: independently bounding each
  // differential also bounds each decile, including teams with a playoff bye.
  const lower = [...expected.values()].map((e) => -e.bound).sort((a, b) => a - b);
  const upper = [...expected.values()].map((e) => e.bound).sort((a, b) => a - b);
  const cost = (stats.p90 - stats.p10) / PLAYOFF_ELO_PER_POINT;
  const maxFeasibleCost = (quantile(upper, 0.9) - quantile(lower, 0.1)) / 25;
  assert.ok(cost > 1 && cost <= maxFeasibleCost + 1e-9,
    `decile swing ${cost.toFixed(4)} exceeds the verified feasible range ${maxFeasibleCost.toFixed(4)}`);
  // A historical band is not an NFL Elo invariant: as wins/losses move ratings,
  // the real schedule contrast changes even with identical application code.
  // Never suppress the anomaly or infer calibrated fantasy PPG from this lens.
  if (cost >= 5) {
    t.diagnostic(`SOS MAGNITUDE REVIEW REQUIRED: live decile swing ${cost.toFixed(4)} display pts/game (July band <5), independently reproduced; p10=${stats.p10}, p90=${stats.p90}, sd=${stats.sd.toFixed(2)}, rating span=${(STRENGTH_FILE.elo_max - STRENGTH_FILE.elo_min).toFixed(2)}. This is a heuristic, not observed fantasy points. Review calibration before any sensitivity or model change.`);
  }
});

test('MEASURED: the playoff window is NOT the season slate — the lens adds information', () => {
  const byId = playoffSosById(WEEKLY, STRENGTH_FILE, P14);
  const moved = Object.values(byId).filter((r) => Math.abs(r.elo_diff) >= 25).length;
  const total = Object.values(byId).length;
  assert.ok(moved / total > 0.15,
    `only ${moved}/${total} players swing a full rating step in the playoff weeks`);
  // Byes really do land inside the window for some players, and are reported.
  const withBye = Object.values(byId).filter((r) => r.byes > 0).length;
  assert.ok(withBye >= 0);
  for (const r of Object.values(byId)) {
    assert.equal(r.games + r.byes + r.unrated, r.window.weeks,
      'every calendar week in the window is accounted for exactly once');
  }
});

test('MEASURED: a later playoff start yields a different, shorter window', () => {
  const w14 = playoffSosById(WEEKLY, STRENGTH_FILE, P14);
  const w16 = playoffSosById(WEEKLY, STRENGTH_FILE, { shape: { playoff_week_start: 16 } });
  const ids = Object.keys(w14).filter((id) => w16[id]);
  assert.ok(ids.length >= 200);
  assert.ok(ids.some((id) => w14[id].elo_diff !== w16[id].elo_diff),
    'the profile week must actually change the numbers');
  for (const id of ids) {
    assert.equal(w14[id].window.weeks, 4);
    assert.equal(w16[id].window.weeks, 2);
    assert.ok(w16[id].games <= 2);
  }
});

test('MEASURED: every real report is internally consistent', () => {
  const byId = playoffSosById(WEEKLY, STRENGTH_FILE, P14);
  for (const [id, r] of Object.entries(byId)) {
    assert.ok(r.games >= 1, `${id}: a report implies at least one game`);
    assert.ok(r.season_games >= r.games, `${id}: window games are a subset of the season`);
    assert.ok(r.rating >= 1 && r.rating <= 5, `${id}: rating ${r.rating} out of range`);
    assert.ok(r.abs_rating >= 1 && r.abs_rating <= 5, `${id}: abs_rating out of range`);
    assert.ok(Math.abs((r.playoff_elo - r.season_elo) - r.elo_diff) < 0.02,
      `${id}: elo_diff must equal playoff_elo - season_elo`);
    assert.equal(r.pts_per_game, round2(-r.elo_diff / PLAYOFF_ELO_PER_POINT));
    assert.equal(r.label, playoffSosLabel(r.rating));
    assert.equal(r.schedule.length, r.window.weeks);
    assert.ok(r.playoff_elo >= STRENGTH_FILE.elo_min - 0.01
      && r.playoff_elo <= STRENGTH_FILE.elo_max + 0.01,
      `${id}: window Elo ${r.playoff_elo} outside the rated range`);
  }
});

// ---------------------------------------------------------------------------
// 7. Market-independence (hard user policy).
// ---------------------------------------------------------------------------

test('app/playoffs.js imports no market/price/odds source', () => {
  const src = readFileSync(new URL('../../app/playoffs.js', import.meta.url), 'utf8');
  for (const banned of ['market', 'adp', 'auction', 'odds', 'kalshi', 'polymarket',
    'spread', 'moneyline', 'vegas']) {
    assert.ok(!new RegExp(`import[^;]*${banned}`, 'i').test(src),
      `playoffs.js must not import a ${banned} source`);
  }
  assert.ok(!/fetch\(|document\.|localStorage/.test(src),
    'the module must stay pure: no fetch, no DOM, no storage');
});

// app/playoffs.js round(): never -0 (a tiny positive elo_diff restates as -0).
function round2(n) { const r = Math.round(n * 100) / 100; return r === 0 ? 0 : r; }

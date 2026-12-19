/* Fixed, synthetic projection board for waiver UI tests. The captured P.T.I.
 * roster and player index remain real crosswalk inputs; these test-only points
 * do not depend on the latest production feeds, eligibility or market prices.
 * Opponents/byes derive from the pinned 2026 schedule, and all season totals
 * equal their weekly rows. The acquired free agent and released opponent QB
 * have deliberately distinct exact week/ROS gains against a 10-point QB. */
import { readFileSync } from 'node:fs';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const captured = read('../sleeper_pti/player_index_trimmed.json');
const rosters = read('../sleeper_pti/rosters.json');
const schedule = read('./schedule.json');
const OWNS_QB = '4881'; // initially rostered by team 1 (Lamar Jackson)
export const FREE_SLEEPER_ID = '999001';
export const FREE_ID = 'espn-waiver-free';
export const RELEASED_ID = 'espn-' + captured[OWNS_QB].espn_id;
export const LOW_ID = 'espn-waiver-low';
const FREE = { position: 'QB', team: 'WAS', name: 'Fixture Free QB' };
const LOW = { position: 'QB', team: 'WAS', name: 'Fixture Low QB' };

const addIndexRow = (id, p) => ({
  active: true, player_id: id, full_name: p.name,
  first_name: p.name.split(' ')[0], last_name: p.name.split(' ').slice(1).join(' '),
  position: p.position, fantasy_positions: [p.position], team: p.team,
  status: 'Active',
});
export const INDEX = {
  ...captured,
  [FREE_SLEEPER_ID]: addIndexRow(FREE_SLEEPER_ID, FREE),
  '999002': addIndexRow('999002', LOW),
};

// Every affected field in the official /rosters read reflects the claim.
export function claimedRosters() {
  return rosters.map((r) => r.roster_id !== 1 ? r : {
    ...r,
    players: r.players.map((id) => id === OWNS_QB ? FREE_SLEEPER_ID : id),
    starters: r.starters.map((id) => id === OWNS_QB ? FREE_SLEEPER_ID : id),
  });
}

const games = new Map();
for (const g of schedule.games) {
  games.set(g.home + '|' + g.week, { opp: g.away, home: true });
  games.set(g.away + '|' + g.week, { opp: g.home, home: false });
}

export function waiverBoard({ noGain = false } = {}) {
  const offense = Object.entries(captured)
    .filter(([, p]) => ['QB', 'RB', 'WR', 'TE'].includes(p.position))
    .map(([id, p]) => ({
      gsis_id: 'espn-' + (p.espn_id || 'waiver-' + id),
      name: p.full_name, team: p.team, position: p.position,
    }));
  offense.push({ gsis_id: FREE_ID, ...FREE }, { gsis_id: LOW_ID, ...LOW });
  const weekly = offense.map((p) => ({
    gsis_id: p.gsis_id, receptions_prior: 0,
    weeks: Array.from({ length: 18 }, (_, i) => {
      const wk = i + 1;
      const game = games.get(p.team + '|' + wk);
      if (!game) return { wk, opp: null, home: false, bye: true, pts: 0 };
      // All of the viewer's players are 10 pts on playable weeks; the two
      // gain candidates' upgrades exist only in weeks 1 and 2, making ROS
      // exact. Low scores are zero outside those weeks, so even byes cannot
      // accidentally turn the no-gain case into a positive recommendation.
      let pts = 10;
      if (p.gsis_id === FREE_ID) pts = wk <= 2 ? (noGain ? 10 : 25) : 0;
      else if (p.gsis_id === RELEASED_ID) pts = wk <= 2 ? 20 : 0;
      else if (p.gsis_id === LOW_ID) pts = wk <= 2 ? 5 : 0;
      return { wk, ...game, bye: false, pts };
    }),
  }));
  const players = offense.map((p, i) => ({
    ...p,
    proj_points: weekly[i].weeks.reduce((sum, w) => sum + w.pts, 0),
  }));
  const defenses = Object.values(captured).filter((p) => p.position === 'DEF')
    .map((p) => ({
      player_id: 'DST-' + p.team, name: p.team + ' Defense',
      team: p.team, position: 'DEF', games_sample: 17, stats: { sack: 51 },
    }));
  return {
    'player_projections.json': { season: 2026, players },
    'player_weekly.json': { season: 2026, model: { name: 'fixture' }, players: weekly },
    'schedule_full.json': schedule,
    'game_predictions.json': { season: 2026, week: 1, games: [] },
    // TEAM's draft/setup card is gated by an ADP board of >50 rows; prices are
    // intentionally absent. ADP participates in neither the fit nor its gain.
    'adp.json': { season: 2026, auction_source: null, auction_budget: null,
      auction_join_rate: null, players: players.map((p, i) => ({
        ...p, adp: i + 1,
      })) },
    'kdst_projections.json': { season: 2026, games_projected: 17,
      modelled_keys: { DEF: ['sack'], K: [] },
      kickers: [], defenses },
  };
}

export async function mockWaiverBoard(page, options) {
  const board = waiverBoard(options);
  // No optional live data can perturb this pinned scenario. The R98 compact
  // index route is installed afterwards and therefore takes precedence.
  await page.route('**/data/*.json', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').at(-1);
    if (!(name in board)) return route.fulfill({ status: 404, body: 'not present in fixture' });
    return route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify(board[name]) });
  });
}

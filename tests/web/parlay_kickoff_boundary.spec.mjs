import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const slate = JSON.parse(readFileSync(new URL('../../data/parlays.json', import.meta.url), 'utf8'));
const start = Date.parse('2026-12-21T18:00:00Z');
const time = offset => new Date(start + offset).toISOString();
const games = [['DEN', 'NE'], ['KC', 'LAC']].map(([away, home], i) => ({
  away, home, week: slate.week, game_id: String(910001 + i), status: 'STATUS_SCHEDULED',
  kickoff_utc: time(60000 * (i + 1)),
}));
const pool = {
  week: slate.week, prop_injury_expires_utc: time(600000),
  players: games.flatMap((g, i) => ['away', 'home'].map(side => ({
    game_id: g.game_id, gsis_id: 'espn-' + g.game_id + (side === 'away' ? 1 : 2),
    team: g[side], side, position: 'WR', market: 'wr_rec_yds', player: g[side] + ' Receiver',
    rungs: [{ line: 24.5, selection: g[side] + ' Receiver 25+ rec yds', model_prob: 0.7 - i * 0.02 }],
  }))),
  game_legs: games.map(g => ({ game_id: g.game_id, selection: g.home + ' ML', market: 'moneyline',
    side: 'home', team: g.home, model_prob: 0.64, implied_prob: 0.68 })),
};

async function build(page, scope, market) {
  await page.clock.install({ time: new Date(start) });
  await page.route('**/data/schedule_full.json*', route => route.fulfill({ json: { season: 2026, games } }));
  await page.route('**/data/leg_pool.json*', route => route.fulfill({ json: pool }));
  await page.goto('/#/parlays');
  await page.locator('.scopeseg [data-seg="' + scope + '"]').click();
  await page.locator('#td-controls [data-type="' + market + '"]').click();
  await expect(page.locator('#atd-list .type-card').first()).toBeVisible();
}

test('published participation warning sits inside only the unstarted player card, between header and legs', async ({ page }) => {
  await page.clock.install({ time: new Date(start) });
  await page.setViewportSize({ width: 402, height: 874 });
  const leg = { market: 'wr_rec_yds', selection: 'NE Receiver 25+ rec yds', model_prob: 0.7, implied_prob: 0.68 };
  const card = (id, g, legs) => ({ scope: 'game', parlay_id: id, game_id: g.game_id, legs, model_ev: 0.03 });
  const parlays = [card('future', games[0], [pool.game_legs[0], leg]),
    card('past', games[1], [pool.game_legs[1], { ...leg, selection: 'KC Receiver 25+ rec yds' }]),
    card('side', games[0], [pool.game_legs[0], { ...leg, market: 'spread', selection: 'NE -3.5' }])];
  await page.route('**/data/schedule_full.json*', route => route.fulfill({
    json: { season: slate.season, games: [games[0], { ...games[1], kickoff_utc: time(-60000) }] },
  }));
  await page.route('**/data/parlays.json*', route => route.fulfill({ json: { ...slate, parlays, candidate_coverage: null } }));
  await page.goto('/#/parlays');
  const list = page.locator('#parlays-list');
  await expect(list.locator('.card.parlay')).toHaveCount(3);
  await expect(page.locator('.pw-wkbar .wk-chip[aria-pressed="true"]')).toBeInViewport({ ratio: 0.99 });
  await expect(list.locator('.prop-availability')).toHaveCount(1);
  await expect(list.locator('[data-parlay-id="future"] .p-head + .prop-availability')).toContainText('Provisional');
  await expect(list.locator('[data-parlay-id="future"] .prop-availability + .legs')).toHaveCount(1);
});

test('GAME drops started props without silently switching matchups in an open tab', async ({ page }) => {
  await build(page, 'game', 'rec');
  await expect(page.locator('#atd-list .prop-availability')).toContainText('Provisional');
  await expect(page.locator('#game-pick')).toHaveValue('910001');
  await page.clock.fastForward(61000);
  await expect(page.locator('#game-pick option[value="910001"]')).toHaveCount(0, { timeout: 1500 });
  await expect(page.locator('#game-pick')).toHaveValue('');
  await expect(page.locator('#atd-list .type-card')).toHaveCount(0);
  await page.selectOption('#game-pick', '910002');
  await expect(page.locator('#atd-list .type-card').first()).toContainText('KC @ LAC');
  await page.clock.fastForward(60000);
  await expect(page.locator('#atd-list .type-card')).toHaveCount(0);
});

test('WEEK stops suggesting a moneyline at kickoff even without an injury deadline', async ({ page }) => {
  await build(page, 'week', 'ml');
  await expect(page.locator('#atd-list .prop-availability')).toHaveCount(0);
  await page.clock.fastForward(61000);
  await expect(page.locator('#atd-list .type-card')).toHaveCount(0, { timeout: 1500 });
  await expect(page.locator('#atd-list .bet-this')).toHaveCount(0);
});

test('resuming a suspended page rechecks a missed cutoff before showing more suggestions', async ({ page }) => {
  await build(page, 'game', 'rec');
  await page.clock.setSystemTime(new Date(start + 61000));
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await expect(page.locator('#game-pick')).toHaveValue('');
  await expect(page.locator('#atd-list .bet-this')).toHaveCount(0);
  await expect(page.locator('#atd-list')).toContainText('Choose another game');
});

test('switching away from a built GAME removes the cutoff listeners', async ({ page }) => {
  await page.addInitScript(() => {
    const active = new Set();
    const add = window.addEventListener.bind(window);
    const remove = window.removeEventListener.bind(window);
    window.addEventListener = (type, fn, ...args) => {
      if (type === 'pageshow' && fn.name === 'recheckAfterResume') active.add(fn);
      add(type, fn, ...args);
    };
    window.removeEventListener = (type, fn, ...args) => {
      if (type === 'pageshow') active.delete(fn);
      remove(type, fn, ...args);
    };
    window.cutoffListeners = () => active.size;
  });
  const listeners = () => page.evaluate(() => window.cutoffListeners());
  await build(page, 'game', 'rec');
  await expect.poll(listeners).toBe(1);
  await page.click('#td-controls [data-type="published"]');
  await expect.poll(listeners).toBe(0);
  await page.click('#td-controls [data-type="rec"]');
  await expect.poll(listeners).toBe(1);
  await page.evaluate(() => { location.hash = '#/team'; });
  await expect.poll(listeners).toBe(0);
});

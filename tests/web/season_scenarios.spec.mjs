import { test, expect } from '@playwright/test';

test('unassigned flex slots keep their simulation open when market prices arrive', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.clock.install({ time: new Date('2026-12-21T18:00Z') });
  const base = {
    game_id: '1234', home: 'NE', away: 'DEN', week: 17, status: 'STATUS_SCHEDULED',
    kickoff_utc: '2027-01-03T05:00Z', model: 'elo_prior', estimate: true, probs: { home: 0.6, away: 0.4 },
    simulation: { sims: 10000, seed: 1, as_of_utc: '2026-12-21T17:00:00Z', fixed_finals: 223, fixed_ties: 2,
      home_probability: 0.6, home_wins: 5998, home_in_win: 5300, home_in_loss: 3600, away_in_win: 1800, away_in_loss: 650 },
  };
  const games = [base, { ...base, game_id: '5678', kickoff_tbd: true, kickoff_utc: '2027-01-03T18:00Z' }];
  const mock = (file, json) => page.route('**/data/' + file + '.json*', r => r.fulfill({ json }));
  await mock('game_predictions', { season: 2026, week: 17, games });
  let reviewRequests = 0;
  await page.route('**/data/review.json*', route => {
    reviewRequests++;
    return route.fulfill({ json: { season: 2026, weeks: {} } });
  });
  let releasePrices;
  const pricesReady = new Promise(resolve => { releasePrices = resolve; });
  await page.route('**/data/market_prices.json*', async route => {
    await pricesReady;
    await route.fulfill({ json: { games: { '5678': { kalshi: { home_prob: 0.55 } } } } });
  });
  await page.goto('/#/');
  await expect(page.locator('.slate-day')).toHaveText(['DATE AND TIME TO BE ANNOUNCED']);
  await expect(page.locator('.g-time')).toHaveText(['KICKOFF TBD', 'KICKOFF TBD']);
  await expect(page.locator('.game-sim')).toHaveCount(2);
  await page.locator('.game-sim summary').first().click();
  await expect(page.getByText('Kickoff unconfirmed.', { exact: false }).first()).toBeVisible();
  releasePrices();
  await expect(page.locator('[data-game-id="5678"] + .mstrip')).toContainText('55.0%');
  await expect(page.locator('.mstrip')).toHaveCount(1);
  await expect(page.locator('.game-sim[open]')).toHaveCount(1);
  expect(reviewRequests).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('a slate leaves no kickoff timer on another tab or on a week with no games', async ({ page }) => {
  // Track only long-lived timers scheduled by the slate, leaving browser and
  // test-runner timers untouched. Check cleanup before the old timer can fire.
  await page.addInitScript(() => {
    const timers = new Set();
    const start = window.setTimeout.bind(window);
    const cancel = window.clearTimeout.bind(window);
    window.setTimeout = (fn, ms, ...args) => {
      const id = start(fn, ms, ...args);
      if (fn?.name === 'expireSimulations') timers.add(id);
      return id;
    };
    window.clearTimeout = id => { timers.delete(id); cancel(id); };
    window.slateTimers = () => timers.size;
  });
  const now = Date.now();
  const game = {
    week: 15, game_id: '900000001', home: 'KC', away: 'NE', status: 'STATUS_SCHEDULED',
    kickoff_utc: new Date(now + 3600000).toISOString(), probs: { home: 0.6, away: 0.4 },
    simulation: { sims: 10000, seed: 1, as_of_utc: new Date(now).toISOString(),
      fixed_finals: 223, fixed_ties: 2, home_probability: 0.6, home_wins: 6000,
      home_in_win: 4900, home_in_loss: 1900, away_in_win: 1100, away_in_loss: 530 },
  };
  const mock = (file, json) => page.route('**/data/' + file + '.json*', r => r.fulfill({ json }));
  await mock('game_predictions', { season: 2026, week: 15, games: [game] });
  await mock('schedule_full', { season: 2026, games: [game] });
  await mock('review', { season: 2026, weeks: {} });
  await mock('market_prices', { games: {} });
  const count = () => page.evaluate(() => window.slateTimers());
  await page.goto('/#/');
  await expect.poll(count).toBe(1);
  await page.locator('.wkbar [data-wk="16"]').click();
  await expect.poll(count).toBe(0);
  await page.locator('.wkbar [data-wk="15"]').click();
  await expect.poll(count).toBe(1);
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => { location.hash = '#/team'; });
    await expect.poll(count).toBe(0);
    await page.evaluate(() => { location.hash = '#/'; });
    await expect.poll(count).toBe(1);
  }
});

test('Slate shows conditional playoff odds for every future week and removes them at kickoff', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const start = new Date('2026-12-21T17:00:00Z');
  await page.clock.install({ time: start });
  const games = Array.from({ length: 4 }, (unused, i) => ({
    week: 15 + i, game_id: String(900000000 + i), home: 'KC', away: 'NE',
    kickoff_utc: new Date(+start + 60000 + i * 7 * 86400000).toISOString(),
    probs: { home: 0.6, away: 0.4 }, status: 'STATUS_SCHEDULED', model: 'elo_prior', estimate: true,
    learning: { method: 'selflearn_platt_home_v1', mode: 'comparison_only', base_home: 0.6,
      home: 0.55, as_of_utc: start.toISOString(), n_train: 178, last_training_week: 14 },
    qb_chart: i ? undefined : { home: null, away: { team: 'NE', name: 'Tommy DeVito', status: 'QUESTIONABLE',
      snapshot: start.toISOString(), report_utc: start.toISOString(), expires_utc: new Date(+start + 30000).toISOString() } },
    simulation: { sims: 10000, seed: 1, as_of_utc: start.toISOString(),
      fixed_finals: 223, fixed_ties: 2, home_probability: 0.6, home_wins: 6000,
      home_in_win: 4900, home_in_loss: 1900, away_in_win: 1100, away_in_loss: 530 },
  }));
  const mock = (file, json) => page.route('**/data/' + file + '.json*', route => route.fulfill({ json }));
  await mock('game_predictions', { season: 2026, week: 15, games: [games[0]] });
  await mock('schedule_full', { season: 2026, games });
  await mock('review', { season: 2026, weeks: {} });
  await mock('market_prices', { games: {} });
  const requests = [];
  page.on('request', req => requests.push(req.url()));
  await page.goto('/#/');
  const panel = page.locator('.game-sim');
  await expect(panel.locator('summary')).toContainText('10,000 simulations');
  expect(requests.some(url => /\/(schedule_full|playoff_odds)\.json/.test(url))).toBe(false);
  for (const wk of [15, 16, 17, 18, 15]) {
    await page.locator(`.wkbar [data-wk="${wk}"]`).click();
    await expect(page.locator('.card.game')).toHaveAttribute('data-game-id', String(900000000 + wk - 15));
    await panel.locator('summary').click();
    await expect(panel.locator('table')).toBeVisible();
    await expect(panel.locator('.game-learning')).toContainText('NE 45.0% · KC 55.0%');
    if (wk === 15) {
      await expect(panel.locator('.game-qb')).toContainText('Tommy DeVito');
      await expect(panel.locator('.game-qb')).toContainText('QUESTIONABLE');
      await expect(panel.locator('.game-qb')).toContainText('Starter unconfirmed');
    } else await expect(panel.locator('.game-qb')).toHaveCount(0);
    await expect(panel.locator('tbody tr').first()).toHaveText('NE27.5%8.8%');
    await expect(panel).toContainText('223 final scores fixed');
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  await page.clock.fastForward(31000);
  await expect(panel.locator('.game-qb')).toHaveCount(0);
  await expect(panel).toBeVisible();
  await page.clock.fastForward(30000);
  await expect(panel).toHaveCount(0);
  await expect(page.locator('.card.game')).toHaveCount(1);
});

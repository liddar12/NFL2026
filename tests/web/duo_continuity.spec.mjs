import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { closed, landscape, portrait, enable, layout, changePosture, checkGeometry } from './duo_helpers.mjs';

test.use({ deviceScaleFactor: 3, isMobile: true, hasTouch: true });

async function resize(page, viewport) {
  await page.setViewportSize(viewport);
  const outer = viewport === closed;
  await layout(page, outer ? 'closed' : 'open', outer ? 'single' : 'columns');
  await expect(page.locator('html[data-duo-rail]')).toHaveCount(viewport === landscape ? 1 : 0);
}

async function currentView(page) {
  const view = await page.locator('#view').elementHandle();
  return async () => expect(await view.evaluate(el => el === document.getElementById('view'))).toBe(true);
}

test('late prices, an open simulation and a graded week stay on the original cards across folds', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-29T18:00Z'));
  const scheduled = {
    game_id: 'g1', week: 17, home: 'NE', away: 'DEN', kickoff_utc: '2027-01-03T18:00Z',
    status: 'STATUS_SCHEDULED', estimate: true, model: 'elo_prior', probs: { home: 0.6, away: 0.4 },
    simulation: { sims: 10000, seed: 1, as_of_utc: '2026-12-29T17:00:00Z', fixed_finals: 223, fixed_ties: 2,
      home_probability: 0.6, home_wins: 5998, home_in_win: 5300, home_in_loss: 3600, away_in_win: 1800, away_in_loss: 650 },
  };
  const games = [scheduled, { ...scheduled, game_id: 'g2', home: 'CIN', away: 'BAL' }];
  // Match a real schedule id, independently of the current production week.
  const schedule = JSON.parse(readFileSync(new URL('../../data/schedule_full.json', import.meta.url), 'utf8'));
  const past = schedule.games.find(g => Number(g.week) === 16);
  const final = {
    ...past, status: 'STATUS_FINAL', picked: past.home, pick_prob: 0.6, result: 'won',
    final: { winner: past.home, home_score: 24, away_score: 17 },
    why: { source: 'measured', summary: 'The home pick won', reasons: [{ factor: 'margin', text: 'Final 24-17' }] },
  };
  const mock = (file, json) => page.route('**/data/' + file + '.json*', route => route.fulfill({ json }));
  await mock('game_predictions', { season: 2026, week: 17, games });
  await mock('review', { season: 2026, weeks: { 16: { games: [final] } } });
  let release;
  const prices = new Promise(resolve => { release = resolve; });
  await page.route('**/data/market_prices.json*', async route => {
    await prices;
    await route.fulfill({ json: { games: { g2: { kalshi: { home_prob: 0.55 } } } } });
  });
  const requests = [];
  page.on('request', req => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith('/data/')) requests.push(path);
  });
  await enable(page, closed);
  const same = await currentView(page);
  const panel = page.locator('[data-game-id="g2"] .game-sim');
  const summary = panel.locator('summary');
  try {
    await summary.click();
    await summary.focus();
    await resize(page, landscape);
  } finally { release(); }
  await expect(page.locator('[data-game-id="g2"] + .mstrip:visible')).toContainText('55.0%');
  await expect(page.locator('.duo-row[aria-pressed=true]')).toContainText('BAL at CIN');
  const requestCount = requests.length;
  for (const viewport of [portrait, closed, landscape]) {
    await resize(page, viewport);
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('open', '');
    await expect(summary).toBeFocused();
    await same();
  }
  expect(requests).toHaveLength(requestCount);
  await page.locator('.wk-chip[data-wk="16"]').click();
  await page.locator('.duo-row').filter({ hasText: past.home + ' pick won' }).click();
  const graded = page.locator('[data-game-id="' + past.game_id + '"]');
  const why = graded.locator('.rv-why-btn');
  await why.click();
  await expect(page.locator('.duo-row[aria-pressed=true]')).toContainText(past.home + ' pick won');
  for (const next of ['book', 'tabletop', 'auto']) {
    await changePosture(page, next);
    await expect(why).toHaveAttribute('aria-expanded', 'true');
    await expect(graded.locator('.rv-why')).toBeVisible();
    await expect(page.locator('.wk-chip[aria-pressed=true]')).toHaveText('WK 16');
    await same();
  }
  await resize(page, closed);
  await expect(why).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#week-chip')).toHaveText('WK 16');
  expect(requests.filter(path => path === '/data/review.json')).toHaveLength(1);
});

test('player search, focus, sort, filter, selection and independent scroll survive rotation and folding', async ({ page }) => {
  await enable(page, closed, 'auto', '/players');
  const same = await currentView(page);
  const search = page.getByRole('searchbox', { name: 'Search players' });
  const qb = page.locator('.pf-chip[data-pos="QB"]');
  const sort = page.locator('[data-sort="ros"]');
  await page.locator('.duo-options > summary').click();
  await qb.click();
  await sort.click();
  await search.fill('a');
  const verify = async () => {
    await expect(qb).toHaveAttribute('aria-pressed', 'true');
    await expect(sort).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.duo-options')).toHaveAttribute('open', '');
    await expect(search).toHaveValue('a');
    await same();
  };
  for (const viewport of [landscape, portrait, closed, landscape]) {
    await resize(page, viewport);
    await verify();
    await expect(search).toBeFocused();
  }
  await page.locator('.duo-row').nth(1).click();
  await page.locator('.duo-row').nth(1).focus();
  const player = page.locator('#players-list .card.player:visible');
  const id = await player.getAttribute('data-gsis');
  expect(id).toBeTruthy();
  const controls = page.locator('.duo-controls');
  const detail = page.locator('.duo-detail');
  await controls.evaluate(node => { node.scrollTop = 90; });
  await detail.evaluate(node => { node.scrollTop = 60; });
  await expect.poll(() => detail.evaluate(node => node.scrollTop)).toBe(60);
  await resize(page, closed);
  await expect(page.locator('.card.player[data-duo-current]')).toBeFocused();
  await resize(page, landscape);
  await expect(page.locator('.duo-row[aria-pressed=true]')).toBeFocused();
  expect(await controls.evaluate(node => node.scrollTop)).toBe(90);
  expect(await detail.evaluate(node => node.scrollTop)).toBe(60);
  for (const posture of ['book', 'tabletop', 'auto']) {
    await changePosture(page, posture);
    await expect(player).toHaveAttribute('data-gsis', id);
    await verify();
    await checkGeometry(page);
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await resize(page, portrait);
  await checkGeometry(page);
  await search.fill('zzzzzzzzzz');
  await expect(page.locator('.duo-row')).toHaveCount(0);
  await expect(page.locator('#players-list')).toContainText('No players match');
  await page.locator('#display-options').click();
  await page.locator('#duo-mode').selectOption('off');
  await page.keyboard.press('Escape');
  await expect(page.locator('#view > .scoreseg')).toBeVisible();
  await expect(page.locator('#view > #players-list .player').first()).toBeVisible();
  await expect(search).toHaveCount(0);
  await expect(qb).toHaveAttribute('aria-pressed', 'true');
  await same();
});

test('parlay scope, filters, leg details and MY builder follow the user', async ({ page }) => {
  await enable(page, landscape, 'auto', '/parlays');
  const same = await currentView(page);
  const scope = page.locator('.duo-controls [data-seg="week"]');
  await scope.click();
  const filters = page.locator('#parlay-filters');
  if (!(await filters.evaluate(el => el.open))) await filters.locator('summary').click();
  await page.locator('.duo-row').nth(1).click();
  const card = page.locator('.duo-detail .card.parlay:visible');
  const parlay = await card.getAttribute('data-parlay-id');
  expect(parlay).toBeTruthy();
  await expect(card.locator('.leg').first()).toBeVisible();
  await expect(card.locator('.pay')).toBeVisible();
  await resize(page, closed);
  await resize(page, portrait);
  await expect(card).toHaveAttribute('data-parlay-id', parlay);
  await expect(scope).toHaveAttribute('aria-pressed', 'true');
  await expect(filters).toHaveAttribute('open', '');
  await checkGeometry(page);
  await page.locator('.duo-controls [data-seg="my"]').click();
  const builder = page.locator('.duo-detail #mp-input');
  await builder.fill('Allen');
  await resize(page, landscape);
  await expect(builder).toHaveValue('Allen');
  await expect(builder).toBeFocused();
  await same();
  await checkGeometry(page);
});

test('the compact player list paginates through the original view in tabletop mode', async ({ page }) => {
  await enable(page, landscape, 'tabletop', '/players');
  const rows = page.locator('.duo-row');
  const more = page.locator('.duo-controls .load-more');
  await expect(more).toBeVisible();
  const count = await rows.count();
  const selected = await page.locator('.card.player:visible').getAttribute('data-gsis');
  await more.click();
  await expect.poll(() => rows.count()).toBeGreaterThan(count);
  await expect(page.locator('.card.player:visible')).toHaveAttribute('data-gsis', selected);
  await rows.nth(count).click();
  await expect(rows.nth(count)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.card.player:visible')).not.toHaveAttribute('data-gsis', selected);
  await checkGeometry(page);
});

test('additional views split at natural sections without bypassing the model lock', async ({ page }) => {
  await enable(page, landscape);
  for (const [section, left, right] of [
    ['team', '.team-grid', '.team-col--side'],
    ['lineup', '.lu-wkbar', '#lineup-body'],
    ['league', '.lgv-card', '.lgv-card'],
    ['grade', '#gr-league-id', '#gr-input'],
    ['model', '.view-head', '.m-lock-form'],
    ['compare', '#cmp-find-a', '#cmp-find-b'],
  ]) {
    await page.evaluate(route => { location.hash = '#/' + route; }, section);
    await expect(page.locator('.duo-workspace')).toHaveAttribute('data-section', section);
    await expect(page.locator('.duo-controls ' + left).first()).toBeVisible();
    await expect(page.locator('.duo-detail ' + right).first()).toBeVisible();
    await checkGeometry(page);
  }
});

test('a roster updates in place and the waiver controls keep their delegated handlers', async ({ page }) => {
  const { players } = JSON.parse(readFileSync(new URL('../../data/player_projections.json', import.meta.url), 'utf8'));
  const pick = pos => players.filter(p => p.position === pos).map(p => String(p.gsis_id));
  const [QB1] = pick('QB'), [RB1, RB2, FLEX] = pick('RB'), [WR1, WR2, BN1] = pick('WR'), [TE1] = pick('TE');
  await page.addInitScript(slots => {
    localStorage.setItem('nfl2026.team.v1', JSON.stringify({ slots }));
    localStorage.setItem('nfl2026.leaguerosters.v1', JSON.stringify({
      version: 1, league_id: '999999999999999999', at: new Date().toISOString(),
      teams: [{ roster_id: 1, label: 'Test team', app_ids: Object.values(slots) }],
      rostered_app_ids: Object.values(slots), my_roster_id: 1,
    }));
  }, { QB1, RB1, RB2, FLEX, WR1, WR2, BN1, TE1 });
  await enable(page, portrait, 'auto', '/lineup');
  const same = await currentView(page);
  const lineup = page.locator('.duo-controls .lu-card');
  await expect(lineup.locator('.lu-total')).toContainText('pts');
  for (const week of [1, 2]) {
    await page.locator('.lu-wkbar [data-wk="' + week + '"]').click();
    await expect(lineup).toHaveCount(1);
    await expect(lineup.locator('.lu-title')).toContainText('WEEK ' + week);
    await expect(page.locator('.duo-detail #ww-card')).toBeVisible();
  }
  const ros = page.locator('#ww-card [data-whz="ros"]');
  await ros.click();
  await expect(ros).toHaveAttribute('aria-pressed', 'true');
  await resize(page, landscape);
  await expect(ros).toHaveAttribute('aria-pressed', 'true');
  await checkGeometry(page);
  await page.locator('#display-options').click();
  await page.locator('#duo-reset').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#lineup-body > .lu-card:first-child .lu-total')).toHaveCount(1);
  await same();
});

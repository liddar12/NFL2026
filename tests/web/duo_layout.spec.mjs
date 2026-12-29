import { test, expect } from '@playwright/test';
import { key, closed, landscape, portrait, enable, layout, checkGeometry, changePosture } from './duo_helpers.mjs';

test.use({ deviceScaleFactor: 3, isMobile: true, hasTouch: true });

test('402×874 standard launch leaves the original slate and navigation alone', async ({ page }) => {
  const requests = [];
  page.on('request', r => requests.push(new URL(r.url()).pathname));
  await page.goto('/#/');
  await expect(page.locator('#view > #slate-list > .card.game').first()).toBeVisible();
  expect(page.viewportSize()).toEqual({ width: 402, height: 874 });
  await expect(page.locator('html')).not.toHaveAttribute('data-duo');
  await expect(page.locator('html')).not.toHaveAttribute('data-duo-state');
  await expect(page.locator('[data-duo-pane], .duo-workspace, #display-sheet')).toHaveCount(0);
  await expect(page.locator('.app > .topbar > #week-chip + button')).toHaveAccessibleName('Display options');
  const box = await page.locator('#display-options').boundingBox();
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await expect(page.locator('.app > #view > .wkbar .wk-chip')).toHaveCount(18);
  await expect(page.locator('.app > .tabbar > a')).toHaveText(
    ['Slate', 'Players', 'Parlays', 'Team', 'League', 'Lineup', 'Model', 'Grade']);
  await expect(page.locator('.tab[aria-current="page"]')).toHaveText('Slate');
  expect(await page.locator('.tabbar').evaluate(el => el.getBoundingClientRect().bottom)).toBe(874);
  await page.locator('#display-options').click();
  await expect(page.locator('#duo-mode')).toHaveValue('off');
  await expect(page.locator('#duo-posture')).toBeDisabled();
  await page.keyboard.press('Escape');
  expect(requests.filter(path => /\/app\/(?:theme-duo\.css|duo.*\.js)$/.test(path))).toEqual([]);
  expect(await page.evaluate(k => localStorage.getItem(k), key)).toBeNull();
});

for (const [name, viewport, posture, state, split, rail] of [
  ['outer portrait', closed, 'auto', 'closed', 'single', false],
  ['outer landscape', { width: 594, height: 368 }, 'auto', 'closed', 'single', false],
  ['Split View', { width: 385, height: 571 }, 'auto', 'closed', 'single', false],
  ['inner portrait', portrait, 'auto', 'open', 'columns', false],
  ['inner landscape', landscape, 'auto', 'open', 'columns', true],
  ['book', landscape, 'book', 'book', 'columns', false],
  ['tabletop landscape', landscape, 'tabletop', 'tabletop', 'rows', false],
  ['tabletop portrait', portrait, 'tabletop', 'tabletop', 'rows', false],
]) {
  test(name + ' — pane geometry, controls and touch targets', async ({ page }) => {
    await enable(page, viewport, posture);
    await layout(page, state, split);
    await expect(page.locator('.card.game:visible').first()).toBeVisible();
    await expect(page.locator('link[href*="/app/theme-duo.css?v="]')).toHaveCount(1);
    expect(await page.evaluate(() => devicePixelRatio)).toBe(3);
    await page.locator('#display-options').tap();
    await expect(page.locator('#display-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#display-sheet')).toHaveCount(0);
    const tabs = page.getByRole('navigation', { name: 'Sections' });
    await expect(tabs.getByRole('link')).toHaveCount(8);
    await expect(tabs.locator('[aria-current="page"]')).toHaveText('Slate');
    const nav = await tabs.boundingBox();
    if (rail) {
      expect(nav.x).toBe(0);
      expect(nav.height).toBe(viewport.height);
      expect(nav.width).toBeLessThan(100);
    } else {
      expect(nav.width).toBe(viewport.width);
      expect(nav.y + nav.height).toBe(viewport.height);
      const positions = await tabs.locator('a').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().y));
      expect(new Set(positions).size).toBe(1);
    }
    await checkGeometry(page);
    await expect(page.locator('.wk-chip[aria-pressed=true]')).toBeInViewport({ ratio: 0.95 });
    if (split === 'single') {
      await expect(page.locator('.duo-row:visible')).toHaveCount(0);
      await expect(page.locator('.card.game').first()).toBeVisible();
      return;
    }
    const list = page.getByRole('region', { name: 'Weeks and games' });
    const detail = page.getByRole('region', { name: 'Game detail' });
    await expect(list.locator('.wk-chip[aria-pressed=true]')).toBeVisible();
    await expect(list.locator('.duo-row[aria-pressed=true]')).toHaveCount(1);
    await expect(detail.locator('.card.game:visible')).toHaveCount(1);
    const a = await list.boundingBox(), b = await detail.boundingBox();
    if (split === 'columns') {
      expect(Math.min(a.width, b.width)).toBeGreaterThanOrEqual(300);
      expect(a.x + a.width).toBeLessThanOrEqual(viewport.width / 2 - 16);
      expect(b.x).toBeGreaterThanOrEqual(viewport.width / 2 + 16);
    } else {
      expect(b.y + b.height).toBeCloseTo(viewport.height / 2 - 16);
      expect(a.y).toBeCloseTo(viewport.height / 2 + 16);
      await list.evaluate(node => { node.scrollTop = 42; });
      expect(await list.evaluate(node => node.scrollTop)).toBe(42);
      expect(await detail.evaluate(node => node.scrollTop)).toBe(0);
    }
  });
}

test('segment and posture events refine the layout once, unless set manually', async ({ page }) => {
  await page.addInitScript(() => {
    const device = new EventTarget();
    device.type = 'folded';
    Object.defineProperty(navigator, 'devicePosture', { value: device });
    Object.defineProperty(window, 'viewport', { value: { segments: [
      { x: 0, y: 0, width: 440, height: 585 }, { x: 511, y: 0, width: 440, height: 585 },
    ] } });
  });
  await enable(page, landscape);
  await layout(page, 'book', 'columns');
  expect((await page.locator('.duo-detail').boundingBox()).x).toBe(511);
  await expect(page.locator('#announce')).toHaveAttribute('aria-live', 'polite');
  await page.evaluate(() => {
    window.viewport.segments = [
      { x: 0, y: 0, width: 951, height: 260 }, { x: 0, y: 325, width: 951, height: 260 },
    ];
    navigator.devicePosture.dispatchEvent(new Event('change'));
  });
  await layout(page, 'tabletop', 'rows');
  expect((await page.locator('.duo-controls').boundingBox()).y).toBe(325);
  await expect(page.locator('#announce')).toContainText('tabletop');
  await page.evaluate(async () => {
    document.getElementById('announce').textContent = 'Other app status';
    window.visualViewport.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('orientationchange'));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await expect(page.locator('#announce')).toHaveText('Other app status');
  await changePosture(page, 'open');
  await layout(page, 'open', 'columns');
  await checkGeometry(page);
  await changePosture(page, 'auto');
  await layout(page, 'tabletop', 'rows');
  await page.evaluate(() => {
    window.viewport.segments = [];
    window.visualViewport.dispatchEvent(new Event('resize'));
  });
  await layout(page, 'open', 'columns');
});

test('asymmetric safe areas, minimum pane width and large text', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark', contrast: 'more' });
  await enable(page, landscape);
  await page.evaluate(() => {
    const { style } = document.documentElement;
    style.setProperty('--safe-left', '31px');
    style.setProperty('--safe-right', '9px');
    style.setProperty('--safe-bottom', '21px');
    style.fontSize = '200%';
    window.dispatchEvent(new Event('resize'));
  });
  await layout(page, 'open', 'columns');
  const nav = await page.locator('.tabbar').boundingBox();
  expect(nav.x).toBe(31);
  const last = await page.locator('.tab').last().boundingBox();
  expect(last.y + last.height).toBeLessThanOrEqual(landscape.height - 21);
  const detail = await page.locator('.duo-detail').boundingBox();
  expect(detail.x + detail.width).toBe(landscape.width - 9);
  expect(await page.locator('.duo-row').first().evaluate(el => getComputedStyle(el).transitionDuration)).toBe('0s');
  await checkGeometry(page);
  await page.setViewportSize(portrait);
  await layout(page, 'open', 'stack');
  await checkGeometry(page);
});

test.describe('locked launch', () => {
  test.use({ storageState: { origins: [], cookies: [] }, viewport: landscape });
  test('the site entry form clears the hinge before a route can mount', async ({ page }) => {
    await page.goto('/#/');
    for (const posture of ['auto', 'book', 'tabletop']) {
      await page.evaluate(({ key, posture }) => {
        localStorage.setItem(key, JSON.stringify({ mode: 'auto', posture }));
      }, { key, posture });
      await page.reload();
      await expect(page.locator('.gate-input')).toBeVisible();
      await expect(page.locator('#view .game')).toHaveCount(0);
      await expect(page.locator('html')).toHaveAttribute('data-duo-split', posture === 'tabletop' ? 'rows' : 'columns');
      const box = await page.locator('.gate-card').boundingBox();
      if (posture === 'tabletop') expect(box.y).toBeGreaterThanOrEqual(landscape.height / 2 + 16);
      else expect(box.x).toBeGreaterThanOrEqual(landscape.width / 2 + 16);
      await checkGeometry(page);
    }
  });
});

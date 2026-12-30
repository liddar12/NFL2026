import { test, expect } from '@playwright/test';
import { key, landscape, layout, checkGeometry } from './duo_helpers.mjs';

test.use({ viewport: landscape, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

test('sheet traps focus, saves the selected posture, restores on boot and resets in place', async ({ page }) => {
  await page.goto('/#/');
  const trigger = page.getByRole('button', { name: 'Display options' });
  const sheet = page.getByRole('dialog', { name: /display options/i });
  const mode = sheet.getByRole('combobox', { name: /iPhone Duo layout/i });
  const posture = sheet.getByRole('combobox', { name: /posture/i });
  const done = sheet.getByRole('button', { name: /done/i });
  const reset = sheet.getByRole('button', { name: /reset/i });
  const saved = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);

  await trigger.click();
  await expect(sheet).toBeVisible();
  await expect(mode).toBeFocused();
  await expect(mode).toHaveValue('off');
  await expect(posture).toBeDisabled();
  await done.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(reset).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(done).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await trigger.click();
  await mode.selectOption('auto');
  await layout(page, 'open', 'columns');
  await expect(page.locator('#announce')).toContainText('open');
  await expect(posture).toBeEnabled();
  await expect(page.locator('#duo-status')).toContainText(/open layout.*detected/i);
  await posture.selectOption('book');
  await layout(page, 'book', 'columns');
  await expect(page.locator('#duo-status')).toContainText(/book layout.*manually/i);
  await checkGeometry(page);
  await done.click();
  await expect(trigger).toBeFocused();
  expect(await saved()).toEqual({ mode: 'auto', posture: 'book' });

  // Even when the optional module has not executed yet, the document must
  // be stamped and the versioned stylesheet requested before the first paint.
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  await page.route('**/app/duo.js', async route => { await wait; await route.continue(); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  try {
    await expect(page.locator('html')).toHaveAttribute('data-duo', 'on');
    await expect(page.locator('html')).toHaveAttribute('data-duo-state', 'book');
    await expect(page.locator('link[href*="/app/theme-duo.css?v="]')).toHaveCount(1);
  } finally { release(); }
  await layout(page, 'book', 'columns');
  await expect(page.locator('.duo-row').first()).toBeVisible();
  const view = await page.locator('#view').elementHandle();
  await trigger.click();
  await reset.click();
  await expect(mode).toHaveValue('off');
  await expect(posture).toBeDisabled();
  await expect(posture).toHaveValue('auto');
  await expect(page.locator('#duo-status')).toContainText(/Duo off/i);
  await expect(page.locator('#announce')).toContainText('Duo off');
  expect(await saved()).toEqual({ mode: 'off', posture: 'auto' });
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(page.locator('html')).not.toHaveAttribute('data-duo');
  await expect(page.locator('[data-duo-pane], [data-duo-current], link[href*="theme-duo.css"]')).toHaveCount(0);
  await expect(page.locator('#view > #slate-list .game').first()).toBeVisible();
  expect(await view.evaluate(node => node === document.getElementById('view'))).toBe(true);
});

test('blocked storage fails closed on read and write', async ({ page }) => {
  await page.addInitScript(k => {
    for (const method of ['getItem', 'setItem']) {
      const original = Storage.prototype[method];
      Storage.prototype[method] = function (name, ...args) {
        if (name === k) throw new DOMException('Denied', 'SecurityError');
        return original.call(this, name, ...args);
      };
    }
  }, key);
  await page.goto('/#/');
  await expect(page.locator('#slate-list .game').first()).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-duo');
  await page.locator('#display-options').click();
  await page.locator('#duo-mode').selectOption('auto');
  await expect(page.locator('#duo-mode')).toHaveValue('off');
  await expect(page.locator('#duo-status')).toContainText('Storage unavailable');
  await expect(page.locator('link[href*="theme-duo.css"]')).toHaveCount(0);
});

test('query previews never replace saved preferences', async ({ page }) => {
  await page.goto('/?duo=auto#/');
  await layout(page, 'open', 'columns');
  expect(await page.evaluate(k => localStorage.getItem(k), key)).toBeNull();
  const pref = JSON.stringify({ mode: 'auto', posture: 'tabletop' });
  await page.evaluate(([k, value]) => localStorage.setItem(k, value), [key, pref]);
  await page.goto('/?duo=off#/');
  await expect(page.locator('html')).not.toHaveAttribute('data-duo');
  await expect(page.locator('#slate-list .game').first()).toBeVisible();
  expect(await page.evaluate(k => localStorage.getItem(k), key)).toBe(pref);
  await page.goto('/#/');
  await layout(page, 'tabletop', 'rows');
});

test('switching Duo on and off reuses the loaded slate and all its data', async ({ page }) => {
  const feeds = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/data/')) feeds.push(path);
  });
  await page.goto('/#/');
  await expect(page.locator('#slate-list .game').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  const initial = [...feeds];
  const card = await page.locator('#slate-list .game').first().elementHandle();
  for (const mode of ['auto', 'off', 'auto', 'off']) {
    await page.locator('#display-options').click();
    await page.locator('#duo-mode').selectOption(mode);
    if (mode === 'auto') await layout(page, 'open', 'columns');
    else await expect(page.locator('.duo-workspace')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('#display-options')).toBeFocused();
    expect(await card.evaluate(node => node === document.querySelector('#slate-list .game'))).toBe(true);
  }
  expect(feeds).toEqual(initial);
  await expect(page.locator('#view > #slate-list')).toHaveCount(1);
});

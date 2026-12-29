import { test, expect, chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { key, closed, landscape, layout, checkGeometry } from '../web/duo_helpers.mjs';

// As in standalone.spec.mjs, --app gives us a real standalone display-mode
// window. Changing the display-mode media query via CDP alone does not.
test('Home Screen launch, unfold and relaunch keep the same Duo preference', async ({ baseURL, storageState }) => {
  const profile = await mkdtemp(join(tmpdir(), 'nfl2026-duo-'));
  const child = spawn(process.env.PW_CHROMIUM || chromium.executablePath(), [
    '--headless=new', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, '--app=' + baseURL + '/',
  ], { stdio: 'ignore' });
  let browser;
  try {
    let port;
    await expect.poll(async () => {
      const file = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
      port = file.split('\n')[0];
      return Number(port);
    }, { timeout: 15000 }).toBeGreaterThan(0);
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + port);
    const context = browser.contexts()[0];
    const findApp = () => context.pages().find(p => p.url().startsWith(baseURL));
    await expect.poll(() => !!findApp()).toBe(true);
    const page = findApp();
    const cdp = await context.newCDPSession(page);
    const resize = viewport => cdp.send('Emulation.setDeviceMetricsOverride',
      { ...viewport, deviceScaleFactor: 3, mobile: true });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await resize(closed);
    const state = typeof storageState === 'string' ? JSON.parse(await readFile(storageState, 'utf8')) : storageState;
    const entries = state.origins.find(o => o.origin === baseURL).localStorage;
    await page.evaluate(({ entries, key }) => {
      for (const { name, value } of entries) localStorage.setItem(name, value);
      localStorage.setItem(key, JSON.stringify({ mode: 'auto', posture: 'auto' }));
    }, { entries, key });
    await page.reload();
    const standalone = () => page.evaluate(() => matchMedia('(display-mode: standalone)').matches
      && devicePixelRatio === 3 && navigator.maxTouchPoints > 0);
    expect(await standalone()).toBe(true);
    await layout(page, 'closed', 'single');
    await expect(page.locator('.card.game').first()).toBeVisible();
    await checkGeometry(page);
    const view = await page.locator('#view').elementHandle();
    await resize(landscape);
    await layout(page, 'open', 'columns');
    expect(await view.evaluate(node => node === document.getElementById('view'))).toBe(true);
    await page.reload();
    expect(await standalone()).toBe(true);
    await layout(page, 'open', 'columns');
    await expect(page.locator('.duo-row').first()).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-duo-rail', '');
    await checkGeometry(page);
  } finally {
    await browser?.close().catch(() => {});
    child.kill('SIGKILL');
    await rm(profile, { recursive: true, force: true, maxRetries: 10 });
  }
});

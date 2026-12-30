import { expect } from '@playwright/test';

export const key = 'nfl2026.display.duo.v1';
export const closed = { width: 382, height: 580 };
export const landscape = { width: 951, height: 585 };
export const portrait = { width: 669, height: 867 };

export async function enable(page, viewport, posture = 'auto', route = '/') {
  await page.setViewportSize(viewport);
  await page.addInitScript(({ key, posture }) => {
    localStorage.setItem(key, JSON.stringify({ mode: 'auto', posture }));
  }, { key, posture });
  await page.goto('/#' + route);
  await expect(page.locator('.duo-workspace')).toBeVisible();
}

export async function layout(page, state, split) {
  await expect(page.locator('html')).toHaveAttribute('data-duo-state', state);
  await expect(page.locator('html')).toHaveAttribute('data-duo-split', split);
  const panes = page.locator('#view [data-duo-pane]');
  await expect(panes).toHaveCount(split === 'single' ? 1 : 2);
  for (const pane of await panes.all()) {
    await expect(pane).toHaveRole('region');
    await expect(pane).toHaveAccessibleName(/.+/);
  }
}

// Inspect actual boxes, including interactive descendants below the scroll
// position. A clipped target on the far side of the crease is still a bug.
export async function checkGeometry(page) {
  const issues = await page.evaluate(() => {
    const html = document.documentElement;
    const problems = [];
    for (const node of [html, document.body, ...document.querySelectorAll('#view, [data-duo-pane], .tabbar')]) {
      if (node.scrollWidth > node.clientWidth + 1) problems.push(node.tagName + ' overflows');
    }
    const selector = 'button, a[href], input, select, summary, textarea, [role=button]';
    for (const node of document.querySelectorAll(selector + ', .wordmark, #league-chip, #week-chip, .health-label, .health-note')) {
      const box = node.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const name = node.id || node.classList[0] || node.tagName;
      if (node.matches(selector) && (box.width < 44 || box.height < 44)) problems.push(name + ' below 44');
      if (html.dataset.duoSplit === 'columns' && box.left < innerWidth / 2 + 16
          && box.right > innerWidth / 2 - 16) problems.push(name + ' crosses hinge');
    }
    return [...new Set(problems)];
  });
  expect(issues).toEqual([]);
}

export async function changePosture(page, value) {
  await page.getByRole('button', { name: 'Display options' }).click();
  await page.getByRole('combobox', { name: /^Posture$/i }).selectOption(value);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('#display-sheet')).toHaveCount(0);
}

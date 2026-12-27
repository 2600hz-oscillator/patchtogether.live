// The Maschine+ guide: reached from the module's right-click menu, its panel
// answers clicks the way IDEAS does, and the help pages are drawn on the
// panel's screens by the app's own painter.
import { test, expect } from './_fixtures';
import type { Page } from '@playwright/test';
import { spawnPatch } from './_helpers';

/** Pixels on a screen brighter than the help's background: the text. */
async function inkOn(page: Page, testid: string): Promise<number> {
  return page.getByTestId(testid).evaluate((el) => {
    const c = el as HTMLCanvasElement;
    const px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i]! + px[i + 1]! + px[i + 2]! > 360) n++;
    return n;
  });
}

test('right-click → Docs on the Maschine module opens its guide', async ({ page, context }) => {
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnPatch(page, [{ id: 'mc-1', type: 'maschineControl', position: { x: 700, y: 60 }, domain: 'meta' }]);
  await page.locator('.svelte-flow__node[data-id="mc-1"] .tile-kind').click({ button: 'right' });
  const menu = page.locator('[role="menu"][aria-label="Module actions"]');
  await expect(menu).toBeVisible();
  const [guide] = await Promise.all([context.waitForEvent('page'), menu.getByRole('menuitem', { name: 'Docs' }).click()]);
  await guide.waitForLoadState('domcontentloaded');
  expect(new URL(guide.url()).pathname).toBe('/docs/modules/maschineControl');
  await expect(guide.getByTestId('maschine-guide')).toBeVisible();
  await expect(guide.getByRole('heading', { level: 1 })).toHaveText('Maschine+ control');
});

test('the panel looks controls up like IDEAS, and draws the help on its screens', async ({ page }, testInfo) => {
  await page.goto('/docs/modules/maschineControl');
  const guide = page.getByTestId('maschine-guide');
  await expect(guide.getByRole('tab', { name: 'Keyboard', exact: true })).toBeEnabled();

  // A view's tab changes the pads: KEYBOARD puts C4 at the bottom left.
  await guide.getByRole('tab', { name: 'Keyboard', exact: true }).click();
  await expect(guide.locator('#mx-panel')).toHaveAttribute('data-view', 'keyboard');
  await expect(guide.locator('[data-pad="12"]')).toHaveAttribute('aria-label', /^Pad 1, C4, bright/);
  await expect(guide.getByTestId('maschine-right-table')).toContainText('Move the keys a semitone');

  // A click looks the control up, and the help goes up on the screens.
  const lookup = guide.getByTestId('maschine-lookup');
  await guide.locator('[data-control="PLAY"]').click();
  await expect(lookup).toContainText('PLAY');
  await expect(lookup).toContainText('Start the clock, or stop it');
  for (const s of [0, 1]) await expect(guide.getByTestId(`maschine-diagram-screen-${s}`)).toHaveAttribute('data-painted', /^[1-9]/);
  expect(await inkOn(page, 'maschine-diagram-screen-0'), 'the left screen has text on it').toBeGreaterThan(500);
  expect(await inkOn(page, 'maschine-diagram-screen-1'), 'the right screen has text on it').toBeGreaterThan(500);

  // SHIFT stays held for the next click.
  await guide.locator('[data-control="SHIFT"]').click();
  await expect(guide.locator('[data-control="SHIFT"]')).toHaveAttribute('aria-pressed', 'true');
  await guide.locator('[data-control="REC"]').click();
  await expect(lookup).toContainText('SHIFT + REC');
  await guide.locator('[data-control="SHIFT"]').click();
  await expect(guide.locator('[data-control="SHIFT"]')).toHaveAttribute('aria-pressed', 'false');

  // A button that does nothing says so.
  await guide.locator('[data-control="MIXER"]').click();
  await expect(lookup).toContainText('MIXER does nothing here');

  // The page buttons turn the help's pages, as the encoder does.
  await expect(guide.getByText(/^Page 1 of \d$/)).toBeVisible();
  await guide.getByRole('button', { name: 'Next page' }).click();
  await expect(guide.getByText(/^Page 2 of \d$/)).toBeVisible();
  await guide.getByTestId('maschine-diagram').screenshot({ path: testInfo.outputPath('maschine-keyboard-help.png') });

  await guide.getByRole('button', { name: 'Close the help' }).click();
  await expect(guide.getByTestId('maschine-diagram-screen-0')).toHaveCount(0);

  // Arrow keys move along the tabs.
  await guide.getByRole('tab', { name: 'Keyboard', exact: true }).press('ArrowRight');
  await expect(guide.getByRole('tab', { name: 'Chords', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(guide.locator('#mx-panel')).toHaveAttribute('data-view', 'chord');

  // On a phone, the long line to type wraps, so all of it can be read.
  await page.setViewportSize({ width: 390, height: 844 });
  const lines = guide.getByTestId('maschine-setup').locator('pre');
  await expect(lines.filter({ hasText: 'stick.sh install' })).toHaveCount(1);
  expect(await lines.evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).length)).toBe(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('the Design tab draws both of its screens on the panel, and the help takes them over', async ({ page }, testInfo) => {
  await page.goto('/docs/modules/maschineControl');
  const guide = page.getByTestId('maschine-guide');
  const tab = guide.getByRole('tab', { name: 'Design', exact: true });
  await expect(tab).toBeEnabled();
  await tab.click();
  await expect(guide.locator('#mx-panel')).toHaveAttribute('data-view', 'design');
  await expect(guide.getByRole('heading', { name: 'Design: build the rack' })).toBeVisible();
  for (const s of [0, 1]) {
    await expect(guide.getByTestId(`maschine-diagram-screen-${s}`)).toHaveAttribute('data-painted', /^[1-9]/);
    expect(await inkOn(page, `maschine-diagram-screen-${s}`), `screen ${s} has text on it`).toBeGreaterThan(500);
  }
  await guide.getByTestId('maschine-diagram').screenshot({ path: testInfo.outputPath('maschine-design.png') });
  await guide.locator('[data-control="PLUGIN"]').click();
  await expect(guide.getByTestId('maschine-lookup')).toContainText('PLUG-IN');
  await guide.getByRole('button', { name: 'Close the help' }).click();
  await expect(guide.getByTestId('maschine-diagram-screen-0')).toHaveCount(1);
});

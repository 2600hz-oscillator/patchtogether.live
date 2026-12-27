// e2e/tests/workflow-hotkey-hints.spec.ts
//
// The topbar's "Global Hotkeys" hint, and the `s` hotkey it advertises
// (owner 2026-12-19):
//
//   "lets puts some helper text right justified here, two lines of text …
//    top line 'Global Hotkeys:' then under that [c] - clip editor [m] - mixer
//    [s] - synesthesia. also make it so S pops our global synesthesia control."
//   "use small fonts, i don't want to expand that bar very much at all"
//
// What a unit test cannot see, and this can: that the hint is really two
// lines against the right edge, that it does not make the bar taller, and
// that each key it shows opens something when a person presses it.

import { test, expect, type Page } from '@playwright/test';
import { BOOT_MS } from '../_helpers/boot-budget';

const SYN_ID = 'workflow-synesthesia';
const CLIP_ID = 'pinned-clipplayer';
const MIX_ID = 'pinned-mixmstrs';

const paneFor = (page: Page, id: string) =>
  page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${id}"]`);
const drawer = (page: Page) => page.getByTestId('dock-fullview-drawer');

/** The default rack, with the modules the three advertised keys open. */
async function gotoRack(page: Page): Promise<void> {
  await page.goto('/rack');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
  // The keys are inert until their node exists; synesthesia is seeded after
  // the pinned mixer, so it is the last of the three to land.
  await page.waitForFunction(
    (ids) => {
      const w = globalThis as unknown as { __patch?: { nodes: Record<string, unknown> } };
      return !!w.__patch && ids.every((id) => !!w.__patch!.nodes[id]);
    },
    [MIX_ID, CLIP_ID, SYN_ID],
    { timeout: BOOT_MS },
  );
}

test.describe('topbar: Global Hotkeys hint', () => {
  test('is two right-justified lines with the owner\'s text, and does not make the bar taller', async ({ page }) => {
    await gotoRack(page);
    const bar = page.getByTestId('workflow-topbar');
    const hint = page.getByTestId('workflow-hotkey-hints');
    await expect(hint).toBeVisible();

    const title = hint.locator('.hk-title');
    const list = hint.locator('.hk-list');
    await expect(title).toHaveText('Global Hotkeys:');
    expect((await list.locator('.hk').allTextContents()).map((t) => t.trim())).toEqual([
      '[c] - clip editor',
      '[m] - mixer',
      '[s] - synesthesia',
      '[k] - wiring key',
      '[t] - tutorial',
    ]);

    const [t, l, h, b] = await Promise.all([title, list, hint, bar].map((x) => x.boundingBox()));
    if (!t || !l || !h || !b) throw new Error('hint is not laid out');
    // Two lines: the title sits wholly above the list.
    expect(t.y + t.height).toBeLessThanOrEqual(l.y + 0.5);
    // Right-justified: both lines end at the same x, and that x is the bar's
    // content edge (its right padding in from the bar's own right edge).
    expect(Math.abs(t.x + t.width - (l.x + l.width))).toBeLessThanOrEqual(1);
    const padRight = await bar.evaluate((el) => parseFloat(getComputedStyle(el).paddingRight));
    expect(Math.abs(h.x + h.width - (b.x + b.width - padRight))).toBeLessThanOrEqual(1);

    // The bar is exactly as tall with the hint as without it.
    const without = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="workflow-hotkey-hints"]') as HTMLElement;
      const barEl = document.querySelector('[data-testid="workflow-topbar"]') as HTMLElement;
      el.style.display = 'none';
      const height = barEl.getBoundingClientRect().height;
      el.style.display = '';
      return height;
    });
    expect(b.height).toBe(without);
  });

  test('every key the hint shows opens something', async ({ page }) => {
    await gotoRack(page);
    // [c] — the clip player, as a full-view pane.
    await page.keyboard.press('c');
    await expect(paneFor(page, CLIP_ID)).toBeVisible();
    await page.keyboard.press('c');
    await expect(drawer(page)).toHaveCount(0);
    // [m] — the mixer, as a pane like the others (owner 2026-12-21; it used to
    // open a tray of its own).
    await page.keyboard.press('m');
    await expect(paneFor(page, MIX_ID)).toBeVisible();
    await expect(page.getByTestId('dock-zone-bottom')).toHaveCount(0);
    await page.keyboard.press('m');
    await expect(drawer(page)).toHaveCount(0);
    // [s] — synesthesia, as a full-view pane.
    await page.keyboard.press('s');
    await expect(paneFor(page, SYN_ID)).toBeVisible();
    await page.keyboard.press('s');
    await expect(drawer(page)).toHaveCount(0);
    // [k] — the wiring key, over the rack.
    await page.keyboard.press('k');
    await expect(page.getByTestId('wiring-key')).toBeVisible();
    await page.keyboard.press('k');
    await expect(page.getByTestId('wiring-key')).toHaveCount(0);
    // [t] — the tutorial card.
    await page.keyboard.press('t');
    await expect(page.getByTestId('tutorial-card')).toBeVisible();
  });
});

test.describe('the hints are buttons', () => {
  test('each one opens and closes what its key does, and is lit while it is open', async ({ page }) => {
    await gotoRack(page);
    for (const [key, target] of [
      ['c', paneFor(page, CLIP_ID)],
      ['m', paneFor(page, MIX_ID)],
      ['s', paneFor(page, SYN_ID)],
      ['t', page.getByTestId('tutorial-card')],
    ] as const) {
      const btn = page.getByTestId(`workflow-hotkey-hint-${key}`);
      await expect(btn, key).toHaveAttribute('aria-pressed', 'false');
      await btn.click();
      await expect(target, key).toBeVisible();
      await expect(btn, key).toHaveAttribute('aria-pressed', 'true');
      // The key closes what the button opened: one switch, two ways to reach it.
      await page.keyboard.press(key);
      await expect(target, key).toHaveCount(0);
      await expect(btn, key).toHaveAttribute('aria-pressed', 'false');
    }
    // The wiring key covers the rack, so only the opening click is checked.
    await page.getByTestId('workflow-hotkey-hint-k').click();
    await expect(page.getByTestId('wiring-key')).toBeVisible();
    await expect(page.getByTestId('workflow-hotkey-hint-k')).toHaveAttribute('aria-pressed', 'true');
  });

  test('a hint with nothing to open is off', async ({ page }) => {
    await gotoRack(page);
    const btn = page.getByTestId('workflow-hotkey-hint-s');
    await expect(btn).toBeEnabled();
    await page.evaluate((id) => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, unknown> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => { delete w.__patch.nodes[id]; });
    }, SYN_ID);
    await expect(btn).toBeDisabled();
  });

  test('on a narrow window they fold into a menu, and the bar stays the same height', async ({ page }) => {
    await gotoRack(page);
    const bar = page.getByTestId('workflow-topbar');
    const wide = (await bar.boundingBox())!.height;
    await page.setViewportSize({ width: 860, height: 720 });
    const btn = page.getByTestId('workflow-hotkey-hint-m');
    await expect(btn).toBeHidden();
    expect((await bar.boundingBox())!.height).toBe(wide);
    expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

    await page.getByTestId('workflow-hotkey-toggle').click();
    await btn.click();
    await expect(paneFor(page, MIX_ID)).toBeVisible();
    // Picking one closes the menu.
    await expect(btn).toBeHidden();
  });
});

test.describe('`s` opens the rack\'s synesthesia', () => {
  test('toggles its full-view pane: open, closed, open — never two', async ({ page }) => {
    await gotoRack(page);
    await page.keyboard.press('s');
    await expect(drawer(page)).toHaveAttribute('data-pane-count', '1');
    await expect(paneFor(page, SYN_ID).getByTestId('dock-full-view')).toHaveAttribute('data-fullview-node', SYN_ID);

    await page.keyboard.press('s');
    await expect(drawer(page)).toHaveCount(0);

    await page.keyboard.press('s');
    await expect(drawer(page)).toHaveAttribute('data-pane-count', '1');
    await expect(paneFor(page, SYN_ID)).toHaveCount(1);
  });

  test('sits beside the clip player — `c` then `s` is two panes, and `S` works too', async ({ page }) => {
    await gotoRack(page);
    await page.keyboard.press('c');
    await page.keyboard.press('Shift+S');
    await expect(drawer(page)).toHaveAttribute('data-pane-count', '2');
    await expect(paneFor(page, CLIP_ID)).toBeVisible();
    await expect(paneFor(page, SYN_ID)).toBeVisible();
  });

  test('is inert while typing in a text box', async ({ page }) => {
    await gotoRack(page);
    await page.evaluate(() => {
      const input = document.createElement('input');
      input.setAttribute('data-testid', 'typing-probe');
      document.body.appendChild(input);
      input.focus();
    });
    await page.keyboard.type('synesthesia');
    await expect(page.getByTestId('typing-probe')).toHaveValue('synesthesia');
    await expect(drawer(page)).toHaveCount(0);

    // Control: the same key, outside the box, does open it — so the line above
    // is the guard working, not a dead key.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('s');
    await expect(paneFor(page, SYN_ID)).toBeVisible();
  });

  test('does nothing when the rack has no synesthesia, and does not bring a deleted one back', async ({ page }) => {
    await gotoRack(page);
    await page.evaluate((id) => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, unknown> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => { delete w.__patch.nodes[id]; });
    }, SYN_ID);
    await expect.poll(() => page.evaluate((id) => {
      const w = globalThis as unknown as { __patch: { nodes: Record<string, unknown> } };
      return id in w.__patch.nodes;
    }, SYN_ID)).toBe(false);

    await page.keyboard.press('s');
    // Control: the keyboard is live — `c` still opens its pane, and only its pane.
    await page.keyboard.press('c');
    await expect(drawer(page)).toHaveAttribute('data-pane-count', '1');
    await expect(paneFor(page, CLIP_ID)).toBeVisible();
    await expect(paneFor(page, SYN_ID)).toHaveCount(0);
    expect(await page.evaluate((id) => {
      const w = globalThis as unknown as { __patch: { nodes: Record<string, unknown> } };
      return id in w.__patch.nodes;
    }, SYN_ID)).toBe(false);
  });
});

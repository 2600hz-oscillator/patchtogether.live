// VRT: the WORKFLOW bottom dock — two composite scenes.
//
//  1. `workflow-dock-patch` — a MIXMSTRS PARKED in the bottom rail with its
//     patch-to picker OPEN. Pins the MENU POSITION visually (the
//     owner-reported "patch to is a mess in terms of where the menu spawns":
//     for a dock-hosted card the picker used to open at the (0,0) viewport
//     origin instead of adjacent to the card; see Canvas.cardRectFor's
//     dock-frame resolution). RE-CAPTURED three times: 2026-07-26 when `c`
//     moved the clip player into a full-view pane; again when that pane's
//     jack rail turned out not to exist (`ModuleShell` gates it on
//     `view !== 'dock-full'`), which moved the scene to the pinned mixer's
//     `m` tray; and 2026-12-21 when the owner made `m` open an ordinary pane
//     too, so the tray no longer exists. The drill needs a jack rail, and the
//     one host that still has one is a PARKED card — so that is the scene.
//     The CONTRACT is unchanged: the picker is placed from the dock frame,
//     beside the card in the rail, not from the card's canvas stub and not at
//     the viewport origin.
//  2. `workflow-dock-clip-split` — the OWNER ASK itself: the clip player pane
//     SIDE-BY-SIDE with a module pane. The spatial relationship (two
//     faceplates at their own widths, each with its own title bar, zoom and ✕,
//     sharing the dock under one height button) IS the deliverable, so it gets
//     its own pixel gate.
//
// PAGE-level capture (the cellshade-composite pattern) because the spatial
// relationship IS the assertion. SvelteFlow floating chrome (controls /
// minimap / attribution) is hidden, and the footer's live status text
// (ctx/sr/lat + the trace counter) is masked.
//
// Baselines are authored by LINUX CI — one set, no {platform} segment (see
// vrt.config.ts). `task vrt:commit` dispatches the capture; a local macOS run
// is a smoke test, not a capture.

import { test, expect, type Page } from '@playwright/test';
import { spawnPatch } from '../tests/_helpers';
import { pinVrtFonts, awaitVrtFonts } from './_fonts';

test.describe.configure({ mode: 'default' });

/** Wait until the workflow ensure has written a given pinned singleton. */
async function waitForPin(page: Page, nodeId: string): Promise<void> {
  await page.waitForFunction(
    (id) => {
      const w = globalThis as unknown as {
        __patch?: { nodes: Record<string, { data?: { pinned?: boolean } } | undefined> };
      };
      return w.__patch?.nodes[id]?.data?.pinned === true;
    },
    nodeId,
    { timeout: 15_000 },
  );
}

/** Hide the floating flow chrome + kill animation jitter (the drawer flip-in
 *  / dock-flash keyframes) so a page capture is deterministic. */
async function freezeChrome(page: Page): Promise<void> {
  await page.addStyleTag({
    content:
      '.svelte-flow__minimap,.svelte-flow__controls,.svelte-flow__attribution,.minimap-toggle{display:none !important;}' +
      '*,*::before,*::after{animation:none !important;transition:none !important;}',
  });
}

/** Masks shared by both scenes: environment/timing-dependent status text. */
const liveTextMasks = (page: Page) => [
  page.locator('footer.bottombar .status'),
  page.locator('details.trace-panel summary'),
];

/** Hold until an element's rounded height is stable for 3 frames — the 1px
 *  layout-rounding flake guard (fractional faceplate heights re-round for a
 *  frame or two after a pane lands). */
async function settleHeight(el: ReturnType<Page['locator']>): Promise<void> {
  await el.evaluate(
    (node) =>
      new Promise<void>((resolve) => {
        let lastH = -1;
        let stable = 0;
        const tick = () => {
          const h = Math.round(node.getBoundingClientRect().height);
          if (h === lastH) {
            if (++stable >= 3) return resolve();
          } else {
            stable = 0;
            lastH = h;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );
}

test.describe('VRT: workflow bottom dock composites', () => {
  test('a parked mixer with its patch-to picker open matches baseline', async ({ page }) => {
    const id = 'workflow-dock-patch';
    const PARKED = 'vrt-mix';

    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await pinVrtFonts(page);
    await page.goto('/rack');
    await page.waitForLoadState('networkidle');
    await awaitVrtFonts(page);
    await waitForPin(page, 'pinned-mixmstrs');

    // ⚠ THE OCCUPANT IS A PARKED MIXMSTRS, AND THE SUBJECT IS WHY. This scene
    // is the DOCK-HOSTED-CARD + PATCH-PICKER composite: it pins, in pixels,
    // the geometry `Canvas.cardRectFor` resolves from a
    // `[data-dock-card-frame]` for a card whose real face is in a rail.
    //
    // ⚠ IT USED TO BE THE PINNED MIXMSTRS IN THE `m` TRAY, a card with no
    // canvas element at all. Owner, 2026-12-21: the mixer "should just open as
    // a dock module like anything else does", so `m` opens a pane — and a pane
    // deliberately has no jack rail (`ModuleShell` gates it on
    // `view !== 'dock-full'`; a pane patches through its REAR CARD), so there
    // is no `patch-trigger` there to start this drill from. The host that
    // still mounts the rail is `DockCardHost`, i.e. a card a player PARKED, so
    // the scene parks one. The matching e2e assertion (`workflow-dock.spec.ts`)
    // re-points the same way, and adds what a picture cannot: that the picker
    // is nearer the rail card than the canvas stub.
    //
    // ⚠ THE BASELINE THEREFORE CHANGES, DELIBERATELY: the canvas now shows the
    // parked module's stub, and the rail card is a user-parked one. Re-capture
    // on Linux CI via a scoped `task vrt:commit` and review the bot's diff —
    // the picture must still show a picker adjacent to the rail card, never
    // one at the viewport origin or beside the stub.
    await spawnPatch(page, [{ id: PARKED, type: 'mixmstrs', position: { x: 760, y: 60 } }]);
    await waitForPin(page, 'pinned-mixmstrs'); // spawnPatch wiped the rack; ensure re-spawns
    await expect(page.locator(`.svelte-flow__node[data-id="${PARKED}"]`)).toBeVisible({ timeout: 15_000 });
    await freezeChrome(page);

    // Park it in the bottom rail through the same function the node menu's
    // "Dock to bottom drawer" calls, then drive the real patch flow:
    // trigger → OUTPUT → jack-click row → "patch to…".
    await page.evaluate((nodeId) => {
      (globalThis as unknown as { __dock: { dock: (id: string, zone: string) => void } }).__dock.dock(
        nodeId,
        'bottom',
      );
    }, PARKED);
    const drawer = page.getByTestId('dock-zone-bottom');
    await expect(drawer).toBeVisible();
    const card = drawer.locator(`.dock-card[data-dock-card="${PARKED}"]`);
    await expect(card).toBeVisible();

    await card.getByTestId('patch-trigger').click();
    const chrome = page.locator(`[data-patch-panel-chrome="${PARKED}"]`);
    await expect(chrome).toBeVisible();
    await chrome.locator('[data-testid="patch-panel-nav"][data-nav="outputs"]').click();
    await chrome
      .locator('[data-testid="patch-panel-port-row"][data-direction="output"]')
      .first()
      .click();
    await chrome.getByTestId('patch-panel-patch-to').click();

    const picker = page.getByTestId('port-context-menu');
    await expect(picker).toBeVisible();

    // Settle: two rAFs so the post-mount clamp + edge-align land, then a
    // height-stability hold on the picker (the layout-rounding guard).
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    await settleHeight(picker);

    await expect(page).toHaveScreenshot(`${id}.png`, {
      // Live status text (ctx/sr/lat readouts + the trace counter) —
      // environment/timing-dependent; the pane + picker geometry is the
      // assertion.
      mask: liveTextMasks(page),
      maskColor: '#ff00ff',
      fullPage: false,
    });

    expect(
      errors.filter((e) => !/getUserMedia|audio/i.test(e)),
      `pageerrors: ${errors.join(' | ')}`,
    ).toEqual([]);
  });

  // THE OWNER ASK, as pixels: "need to be able to have clip player (built in)
  // open along side a module in drawer." A module EXPANDed first (left pane) +
  // the clip player joined with `c` (right pane), each at its own width, each
  // pane carrying its own faceplate chrome, zoom and ✕, under the dock's one
  // height button. The module's lane tile carries the EXPAND pill — the real
  // gesture the owner uses.
  test('clip player SIDE-BY-SIDE with a module pane matches baseline', async ({ page }) => {
    const id = 'workflow-dock-clip-split';

    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await pinVrtFonts(page);
    await page.goto('/rack');
    await page.waitForLoadState('networkidle');
    await awaitVrtFonts(page);
    await waitForPin(page, 'pinned-clipplayer');

    // Seed ONE migrated module (its lane tile gets the EXPAND pill).
    await spawnPatch(page, [{ id: 'vrt-vca', type: 'vca', position: { x: 40, y: 40 } }]);
    await waitForPin(page, 'pinned-clipplayer'); // spawnPatch wiped the rack; ensure re-spawns
    await freezeChrome(page);

    const tile = page.locator('.svelte-flow__node[data-id="vrt-vca"] [data-testid="module-shell"]');
    await expect(tile).toBeVisible({ timeout: 15_000 });
    await tile.getByTestId('shell-open-dock').click();

    const drawer = page.getByTestId('dock-fullview-drawer');
    await expect(drawer).toHaveAttribute('data-pane-count', '1');
    await page.keyboard.press('c');
    await expect(drawer).toHaveAttribute('data-pane-count', '2');
    await expect(
      page.locator('[data-testid="dock-fullview-pane"][data-pane-node="pinned-clipplayer"]'),
    ).toBeVisible();

    await settleHeight(drawer);

    await expect(page).toHaveScreenshot(`${id}.png`, {
      mask: liveTextMasks(page),
      maskColor: '#ff00ff',
      fullPage: false,
    });

    expect(
      errors.filter((e) => !/getUserMedia|audio/i.test(e)),
      `pageerrors: ${errors.join(' | ')}`,
    ).toEqual([]);
  });
});

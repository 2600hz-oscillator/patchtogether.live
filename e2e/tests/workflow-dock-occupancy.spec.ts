// THE PANE DOCK — any number of panes along the bottom of the canvas, each at
// its own size, in the order they were opened.
//
// ── THE CONTRACT, AND WHERE IT CAME FROM ───────────────────────────────────
//
// Owner, 2026-12-21: *"M for mixmstrs doesn't match other modules -- it seems
// like mixmsttrs is its own special citizen. it should just open as a dock
// module like anything else does -- and we should keep the scaling option for
// mixmisters -- but could we also apply that to ALL modules in the dock, and
// also get rid of our limit of 2 modules open in dock at once?"* — and, on the
// design page, ruling 1: when the panes are wider than the window *"scroll
// sideways"* (each pane keeps its own size; nothing is squeezed), and ruling
// 4: Electra Control moves to a pane too.
//
// ⚠ THIS FILE USED TO PIN THE OPPOSITE, AND SAYING SO IS THE POINT. Its first
// line read "ONE bottom-drawer occupant … pinned XOR full-view, never both",
// and it asserted: at most TWO panes; a third open evicts the
// least-recently-opened; two panes divide the dock 50/50 and scroll inside
// themselves; `m` and `e` CLOSE every pane and open a tray instead. Each of
// those was a real owner call at the time. All four are superseded by the
// request above, so the cases below assert the new behaviour in the same
// places — and where an old assertion would now pass for the wrong reason it
// is inverted rather than deleted (a third pane must NOT evict; `m` must NOT
// close the others).
//
// Contracts pinned here:
//   1. `c`, `m`, `e` and a module's Expand pill all open the SAME kind of
//      pane; each key toggles only its own pane;
//   2. opening a pane never closes another — three, four, more;
//   3. panes sit left → right in OPEN order with a real gap;
//   4. NO SQUEEZING: a pane is the same width alone as beside others;
//   5. a row wider than the window scrolls SIDEWAYS, and a newly opened pane
//      is scrolled into view;
//   6. ONE pane wider than the window is capped at the window and scrolls
//      inside itself — its title bar and ✕ stay on screen;
//   7. the wheel inside the dock moves the dock, never the canvas; and the
//      canvas the dock does not cover is still the canvas (clickable);
//   8. a pane's ✕ closes only that pane; ESC closes every pane;
//   9. the flip key turns every open pane round together.
//
// WHAT THIS FILE CANNOT SEE: pixels (VRT), zoom (`dock-pane-zoom.spec.ts`),
// and the mixer/Electra panes' own contents (`workflow-drawer-face.spec.ts`).
//
// Runs on /rack (no DB/relay) — same lane as
// workflow-shell.spec.ts / workflow-dock-ux.spec.ts.

import { test, expect, type Page } from '@playwright/test';
import { spawnPatch } from './_helpers';
import { pressFlipKey } from './_flip-key';
import { installRenderSmokeHooks } from './_render-smoke';
import { settle, waitFrames } from '../_helpers/frames';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';

// ⚠ THE PER-TEST BUDGET IS A BOUND, AND IT WAS THE INVISIBLE 30 s DEFAULT.
//
// This file bounds its boot waits with `BOOT_MS` — 30 000 on CI, IDENTICAL to
// the 30 000 default budget they were running inside. 3 sites, 1.00x.
//
// An inner bound at or above the budget that CONTAINS it can never come true:
// the outer clock kills the test first, so a legible `element not found` is
// converted into an illegible `Test timeout of 30000ms exceeded` — the class
// #2291 root-caused and #2293 repaired at its second call site. Nothing in this
// file said "30000"; `e2e/playwright.config.ts` never overrides Playwright's
// default, so there was nothing to grep for except the ABSENCE of a budget.
//
// The budget therefore comes from `boot-budget` (90 000 on CI/SwiftShader,
// 30 000 local) instead of the invisible default. A bound only costs wall-clock
// when it is EXCEEDED, so this adds exactly zero to a green run; lane cost stays
// gauged by `--global-timeout`, not by this.
//
// ⚠ BOUNDS ONLY. No assertion, subject or wait target changed here.
test.describe.configure({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS });

/** The pinned trio's deterministic node ids (graph/workflow-pins.ts). */
const PINNED_IDS = ['pinned-mixmstrs', 'pinned-electraControl', 'pinned-clipplayer'] as const;

/** Wait until the workflow ensure effect has written the pinned trio (the
 *  dock keymap only toggles once the pinned node exists). */
async function waitForPinnedTrio(page: Page): Promise<void> {
  await page.waitForFunction(
    (ids) => {
      const w = globalThis as unknown as {
        __patch?: { nodes: Record<string, { data?: { pinned?: boolean } } | undefined> };
      };
      if (!w.__patch) return false;
      return ids.every((id) => w.__patch!.nodes[id]?.data?.pinned === true);
    },
    PINNED_IDS as unknown as string[],
    { timeout: BOOT_MS },
  );
}

async function gotoShellWorkflow(page: Page): Promise<void> {
  await page.goto('/rack');
  // First-load budget (the workflow-shell.spec.ts pattern): on a COLD dev
  // server the very first /rack compile can exceed the 5s expect default —
  // reproduced locally with a cleared .vite cache; every later load is ~1s.
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
  await waitForPinnedTrio(page);
}

/** Pan the viewport so node `id`'s tile lands near screen-top — the lane tile
 *  must sit ABOVE the pane dock so real clicks land on it while panes are open
 *  (the workflow-dock-ux pattern). */
async function panTileTo(page: Page, id: string, top: number): Promise<void> {
  await page.evaluate(
    ({ id, top }) => {
      const f = (globalThis as unknown as { __flow: { getViewport: () => { x: number; y: number; zoom: number }; setViewport: (v: { x: number; y: number; zoom: number }, o?: { duration: number }) => void } }).__flow;
      const el = document.querySelector(`.svelte-flow__node[data-id="${id}"]`);
      if (!el || !f) return;
      const r = el.getBoundingClientRect();
      const vp = f.getViewport();
      f.setViewport({ x: vp.x, y: vp.y - (r.top - top), zoom: vp.zoom }, { duration: 0 });
    },
    { id, top },
  );
  // `duration: 0` makes the pan instant IN THE STORE; the real clicks below
  // need the new transform PAINTED, which is a frame count, not a duration —
  // 120 ms was ~7 frames locally and under one on CI's SwiftShader (7.9 fps
  // measured). Two rAFs is Svelte-flush + paint.
  await settle(page);
}

/** The clip player's deterministic pinned node id — the pane's backing node. */
const CLIP_ID = 'pinned-clipplayer';

// ⚠ `dx7` IS THE WIDE SUBJECT, AND IT IS LOAD-BEARING (#1796). Any test below
// that asserts the ROW scrolls sideways needs panes that genuinely do not fit
// the window together, and the one that asserts a lone pane scrolls inside
// itself needs a pane wider than a (narrowed) window. dx7 is one of the widest
// faces in the roster (measured 1139 px of content at the time of #1796), so
// the overflow is a property of the module rather than of a layout bug. No
// test types that number: each one MEASURES the pane and asserts it is wider
// than what it is compared against, so a slimmer dx7 fails loudly on the
// precondition instead of passing vacuously.
const WIDE_FACE = 'dx7';
/** A face narrow enough to leave bare canvas beside its pane. */
const NARROW_FACE = 'vca';

const MIX_ID = 'pinned-mixmstrs';
const ELECTRA_ID = 'pinned-electraControl';

/** The row of panes (the scroll box once the panes stop fitting). */
const paneRow = (page: Page) => page.getByTestId('dock-panes-scroll');
/** The pane dock's root. Carries `data-pane-count` / `data-overflowing`. */
const paneDock = (page: Page) => page.getByTestId('dock-fullview-drawer');

/** Node ids of the open panes, left → right, read off the DOM. */
function paneOrder(page: Page): Promise<(string | null)[]> {
  return page
    .locator('[data-testid="dock-fullview-pane"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-pane-node')));
}

/** Open a pane through the store hook — for panes whose lane tile is not the
 *  subject. The pill path is covered by the tests that click it. */
async function openPane(page: Page, id: string): Promise<void> {
  await page.evaluate(
    (nodeId) => (globalThis as unknown as { __openDockFullView: (id: string) => void }).__openDockFullView(nodeId),
    id,
  );
  await expect(paneFor(page, id)).toBeVisible();
}

/** The canvas viewport (pan + zoom) — what a leaked wheel would move. */
function flowViewport(page: Page): Promise<{ x: number; y: number; zoom: number }> {
  return page.evaluate(() => {
    const f = (globalThis as unknown as { __flow: { getViewport: () => { x: number; y: number; zoom: number } } }).__flow;
    const v = f.getViewport();
    return { x: Math.round(v.x), y: Math.round(v.y), zoom: +v.zoom.toFixed(4) };
  });
}

/** A full-view pane by its backing node id (module OR the clip player). */
const paneFor = (page: Page, id: string) =>
  page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${id}"]`);

/**
 * Open the CLIP PLAYER pane's `setup` page — where `snh` lives (it was the
 * `playback` page before the five-tab face; the helper keeps its name).
 *
 * ⚠ WHY THIS EXISTS. This file uses `control-snh` as its "a real control in the
 * clip pane is live" witness, and the clip player's face became TAB RAILED on
 * 2026-09-04 (owner P0 — the launch grid and the piano roll are two VIEWS, so a
 * double-clicked pad REPLACES the grid; `face.tabbed` is what hides a band).
 * `snh` is on the last of the five pages, so the witness is in the DOM and
 * out of view until its page is asked for.
 *
 * The tab click is not scaffolding around the assertion, it is part of it: a
 * pane that could not switch page fails HERE, on the chip, instead of
 * confusingly on the control.
 */
async function openClipPlaybackPage(page: Page, id: string): Promise<void> {
  const tab = paneFor(page, id).getByTestId('faceplate-tab-setup');
  await tab.click();
  await expect(tab, 'the clip pane switches to its setup page').toHaveAttribute(
    'aria-selected',
    'true',
  );
}

/** Spawn one migrated module and return its shell tile + EXPAND pill.
 *  spawnPatch WIPES the rack, so the workflow ensure re-spawns the pinned
 *  trio — re-wait for it before any hotkey (the keymap is inert until the
 *  pinned node exists). */
async function spawnExpandableTile(page: Page) {
  await spawnPatch(page, [{ id: 'm1', type: WIDE_FACE, position: { x: 30, y: 40 } }]);
  const tile = page.locator('.svelte-flow__node[data-id="m1"] [data-testid="module-shell"]');
  await expect(tile).toBeVisible();
  await waitForPinnedTrio(page);
  await panTileTo(page, 'm1', 90);
  return { tile, pill: tile.getByTestId('shell-open-dock') };
}

test.describe('pane dock: every key and every Expand opens the same kind of pane', () => {
  test.beforeEach(async ({ page }) => {
    await installRenderSmokeHooks(page);
  });

  // (1) `c` IS EXPAND: one press opens the clip player's own pane, a second
  // closes it, and two presses never stack two panes for it.
  test('`c` TOGGLES the clip player pane — open, close, never two panes', async ({ page }) => {
    await gotoShellWorkflow(page);
    const drawer = paneDock(page);

    // Closed → open, as a pane (the SAME frame a module gets).
    await page.keyboard.press('c');
    await expect(drawer).toHaveAttribute('data-pane-count', '1');
    await expect(paneFor(page, CLIP_ID)).toBeVisible();
    await expect(paneFor(page, CLIP_ID).getByTestId('dock-full-view')).toHaveAttribute(
      'data-fullview-node',
      CLIP_ID,
    );

    await page.keyboard.press('c');
    await expect(drawer).toHaveCount(0);

    // …and re-opening still yields exactly ONE pane for it.
    await page.keyboard.press('c');
    await expect(drawer).toHaveAttribute('data-pane-count', '1');
    await expect(paneFor(page, CLIP_ID)).toHaveCount(1);
  });

  // (1b) THE OWNER'S REQUEST. `m` and `e` open the same kind of pane `c` does,
  // beside whatever is open, and close only themselves. This case used to
  // assert the reverse ("`m` and `e` replace the full-view … and each other").
  test('`m` and `e` open PANES beside the others — they no longer replace anything', async ({ page }) => {
    await gotoShellWorkflow(page);
    const { pill } = await spawnExpandableTile(page);
    const drawer = paneDock(page);
    // The tray `m`/`e` used to open. It is the parked-cards rail now, and with
    // nothing parked it must never appear.
    const tray = page.getByTestId('dock-zone-bottom');

    await pill.click();
    await expect(drawer).toHaveAttribute('data-pane-count', '1');

    // m JOINS the module's pane…
    await page.keyboard.press('m');
    await expect(drawer).toHaveAttribute('data-pane-count', '2');
    await expect(paneFor(page, MIX_ID).getByTestId('dock-full-view')).toHaveAttribute('data-fullview-node', MIX_ID);
    await expect(paneFor(page, 'm1'), 'the module pane survives `m`').toBeVisible();
    await expect(pill).toContainText('CLOSE');
    await expect(tray).toHaveCount(0);

    // …e joins both (it used to replace m)…
    await page.keyboard.press('e');
    await expect(drawer).toHaveAttribute('data-pane-count', '3');
    await expect(paneFor(page, MIX_ID), '`e` does not replace `m`').toBeVisible();
    // …and c makes four.
    await page.keyboard.press('c');
    await expect(drawer).toHaveAttribute('data-pane-count', '4');
    expect(await paneOrder(page), 'open order, left to right').toEqual(['m1', MIX_ID, ELECTRA_ID, CLIP_ID]);
    await expect(tray).toHaveCount(0);

    // EACH KEY CLOSES ONLY ITS OWN PANE.
    await page.keyboard.press('m');
    expect(await paneOrder(page)).toEqual(['m1', ELECTRA_ID, CLIP_ID]);
    await page.keyboard.press('e');
    expect(await paneOrder(page)).toEqual(['m1', CLIP_ID]);
    await page.keyboard.press('c');
    expect(await paneOrder(page)).toEqual(['m1']);
    await expect(pill).toContainText('CLOSE');

    // A key pressed with NOTHING open opens just its pane, and closes it again.
    await pill.click();
    await expect(drawer).toHaveCount(0);
    for (const [key, id] of [
      ['m', MIX_ID],
      ['e', ELECTRA_ID],
    ] as const) {
      await page.keyboard.press(key);
      expect(await paneOrder(page), `\`${key}\` alone`).toEqual([id]);
      await page.keyboard.press(key);
      await expect(drawer, `\`${key}\` again closes it`).toHaveCount(0);
      await expect(tray).toHaveCount(0);
    }
  });

  // (2) THE OWNER REQUEST OF 2026-07-26, RESTATED FOR RULING 1: the clip player
  // BESIDE a module, both live — and NEITHER SQUEEZED. Asserted on SCREEN
  // GEOMETRY (not just state) and with REAL clicks in both panes.
  test('`c` while a module pane is open sits BESIDE it — neither squeezed, both INTERACTABLE', async ({ page }) => {
    await gotoShellWorkflow(page);
    const { pill } = await spawnExpandableTile(page);
    const drawer = paneDock(page);

    await pill.click();
    await expect(drawer).toHaveAttribute('data-pane-count', '1');
    await expect(pill).toContainText('CLOSE');
    const alone = (await paneFor(page, 'm1').boundingBox())!;

    await page.keyboard.press('c');
    // BOTH panes live — the module pane SURVIVES.
    await expect(drawer).toHaveAttribute('data-pane-count', '2');
    await expect(paneFor(page, 'm1')).toBeAttached();
    await expect(paneFor(page, CLIP_ID)).toBeVisible();
    // The module's pill still reads CLOSE — it was NOT evicted.
    await expect(pill).toContainText('CLOSE');
    await expect(pill).toHaveAttribute('data-expanded', 'true');

    // SCREEN GEOMETRY: module (opened first) LEFT, clip player RIGHT, a real
    // gap between them.
    //
    // ⚠ THIS BLOCK HAS NOW ASSERTED THREE DIFFERENT LAYOUTS. First: the two
    // panes are EQUAL and fill the dock (`flex: 1 1 0`). #1573: panes size to
    // their content, so they are no longer equal — but they must both FIT, and
    // the wide one scrolls inside its squeezed pane. Owner ruling 1,
    // 2026-12-21: nothing is squeezed and the ROW scrolls. So the surviving
    // claims are ORDER and GAP, and the new one is that the module's pane is
    // exactly as wide beside the clip player as it was alone.
    const a = (await paneFor(page, 'm1').boundingBox())!;
    const b = (await paneFor(page, CLIP_ID).boundingBox())!;
    expect(a.x, 'module renders LEFT of the clip player (open order)').toBeLessThan(b.x);
    const GAP = b.x - (a.x + a.width);
    expect(GAP).toBeGreaterThanOrEqual(4);
    expect(GAP).toBeLessThanOrEqual(16);
    expect(Math.abs(a.width - alone.width), 'NO SQUEEZING: the module pane kept its own width').toBeLessThanOrEqual(1);
    expect(b.width, 'the clip pane has real width').toBeGreaterThan(0);
    // The module's own scroll box has NOT been asked to absorb a squeeze.
    const inner = await paneFor(page, 'm1')
      .locator('.faceplate-scroll')
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(inner, 'an un-squeezed pane has no sideways overflow of its own').toBeLessThanOrEqual(1);

    // BOTH INTERACTABLE: a real click lands in the clip player pane (its S&H
    // switch reports state) AND in the module pane.
    //
    // ⚠ `control-snh` AND `aria-checked`, BOTH BECAUSE OF THE PROMOTION. This
    // pane used to paint the legacy card, whose S&H was a toggle BUTTON
    // (`clipplayer-snh-toggle`, `aria-pressed`). `snh` is a ranked PARAM on the
    // face, so it renders as the shared shell control — `control-snh`, the
    // testid `faces-parity` asserts against the def — and that control is a
    // `role="switch"`, whose state attribute is `aria-checked`.
    // …and its page has to be OPEN — this face is tab-railed (see
    // `openClipPlaybackPage`), which is itself a second interaction in the pane.
    await openClipPlaybackPage(page, CLIP_ID);
    const snh = paneFor(page, CLIP_ID).getByTestId('control-snh');
    await expect(snh).toBeVisible();
    const before = await snh.getAttribute('aria-checked');
    await snh.click();
    await expect(snh).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true');
    // The module pane: bring it back on screen the way a player would (the row
    // scrolls), then click a real control in it.
    await paneFor(page, 'm1').getByTestId('faceplate-editor').scrollIntoViewIfNeeded();
    await expect(paneFor(page, 'm1').getByTestId('faceplate-editor')).toBeVisible();
    await paneFor(page, 'm1').getByTestId('faceplate-close').click();
    await expect(paneFor(page, 'm1'), 'a real click landed in the module pane').toHaveCount(0);
    await expect(paneFor(page, CLIP_ID), 'and closed only that pane').toBeVisible();
  });

  // (2b) The mirror image: EXPAND a module while the clip player pane is open
  // → they sit side-by-side too (order reversed).
  test('EXPAND while the clip player pane is open joins it (clip LEFT, module RIGHT)', async ({ page }) => {
    await gotoShellWorkflow(page);
    const { pill } = await spawnExpandableTile(page);
    const drawer = paneDock(page);

    await page.keyboard.press('c');
    await expect(drawer).toHaveAttribute('data-pane-count', '1');

    await pill.click();
    await expect(drawer).toHaveAttribute('data-pane-count', '2');
    await expect(pill).toContainText('CLOSE');
    await expect(pill).toHaveAttribute('data-expanded', 'true');
    expect(await paneOrder(page), 'clip player opened FIRST → renders left').toEqual([CLIP_ID, 'm1']);
    const clip = (await paneFor(page, CLIP_ID).boundingBox())!;
    const mod = (await paneFor(page, 'm1').boundingBox())!;
    expect(clip.x).toBeLessThan(mod.x);
    expect(clip.width, 'clip pane has real width').toBeGreaterThan(0);
    expect(mod.width, 'module pane has real width').toBeGreaterThan(0);
  });

  // (2c) Per-pane ✕ closes ONLY that pane; the others survive at their own
  // width.
  test("the clip pane's own ✕ closes only IT — the module survives at the same width", async ({ page }) => {
    await gotoShellWorkflow(page);
    const { pill } = await spawnExpandableTile(page);
    const drawer = paneDock(page);

    await pill.click();
    const alone = (await paneFor(page, 'm1').boundingBox())!;
    await page.keyboard.press('c');
    await expect(drawer).toHaveAttribute('data-pane-count', '2');

    await paneFor(page, CLIP_ID).getByTestId('faceplate-close').click();
    await expect(drawer).toHaveAttribute('data-pane-count', '1');
    await expect(paneFor(page, CLIP_ID)).toHaveCount(0);
    await expect(paneFor(page, 'm1')).toBeVisible();
    // The survivor neither stretches to fill the dock (#1573: "the tray should
    // not take up more horizontal space than it needs") nor stays scrolled
    // half off-screen: the row stopped overflowing, so it is back in view.
    await expect(drawer).toHaveAttribute('data-overflowing', 'false');
    const m = (await paneFor(page, 'm1').boundingBox())!;
    const d = (await drawer.boundingBox())!;
    expect(Math.abs(m.width - alone.width), 'survivor is the width it always was').toBeLessThanOrEqual(1);
    expect(m.x, 'survivor starts inside the dock').toBeGreaterThanOrEqual(d.x - 1);
    expect(m.x + m.width, 'survivor ends inside the dock').toBeLessThanOrEqual(d.x + d.width + 1);
    await expect(pill).toContainText('CLOSE');
    // …and `c` re-opens it beside the survivor.
    await page.keyboard.press('c');
    await expect(drawer).toHaveAttribute('data-pane-count', '2');
  });

  // (4) ESC closes EVERY pane — module, clip player, mixer, Electra — and
  // nothing opens behind them.
  test('ESC closes every open pane at once; a pane\'s ✕ closes just that one', async ({ page }) => {
    await gotoShellWorkflow(page);
    const { pill } = await spawnExpandableTile(page);
    const drawer = paneDock(page);
    const tray = page.getByTestId('dock-zone-bottom');

    // One pane open → ESC closes it; nothing else opens behind it.
    await pill.click();
    await expect(drawer).toHaveAttribute('data-pane-count', '1');
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    await expect(tray).toHaveCount(0);
    await expect(pill).toContainText('EXPAND');

    // Four panes → ✕ on ONE closes one…
    await pill.click();
    await page.keyboard.press('c');
    await page.keyboard.press('m');
    await page.keyboard.press('e');
    await expect(drawer).toHaveAttribute('data-pane-count', '4');
    await paneFor(page, MIX_ID).getByTestId('faceplate-close').click();
    expect(await paneOrder(page), 'the ✕ closed only the mixer').toEqual(['m1', CLIP_ID, ELECTRA_ID]);
    // …and ESC closes the rest in one press.
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    await expect(tray).toHaveCount(0);
    await expect(pill).toContainText('EXPAND');
  });

  // (4b) TYPING GUARD: the dock keys must stay inert in a text-entry context.
  // Typing a module name with an `m`, an `e` or a `c` in it must not fling a
  // pane open.
  test('`c`, `m` and `e` are INERT while typing in an input / contenteditable', async ({ page }) => {
    await gotoShellWorkflow(page);
    await page.evaluate(() => {
      const input = document.createElement('input');
      input.id = 'clip-typing-probe';
      document.body.appendChild(input);
      const ce = document.createElement('div');
      ce.id = 'clip-ce-probe';
      ce.contentEditable = 'true';
      ce.textContent = 'edit me';
      document.body.appendChild(ce);
    });

    await page.locator('#clip-typing-probe').click();
    await page.keyboard.type('clip me');
    await expect(page.locator('#clip-typing-probe')).toHaveValue('clip me');
    await expect(paneDock(page)).toHaveCount(0);

    await page.locator('#clip-ce-probe').click();
    await page.keyboard.type('mec');
    await expect(paneDock(page)).toHaveCount(0);

    // Positive control: the same keys on the canvas DO open panes, so the
    // assertions above are about the guard and not three dead hotkeys.
    await page.locator('.svelte-flow__pane:visible').first().click({ position: { x: 500, y: 120 } });
    await page.keyboard.press('c');
    await page.keyboard.press('m');
    await page.keyboard.press('e');
    await expect(paneDock(page)).toHaveAttribute('data-pane-count', '3');
  });
});

// (6) ANY NUMBER OF PANES. The describe this replaces was titled "full-view
// SPLIT: two panes, one drawer occupant".
test.describe('pane dock: no limit, no squeezing, the row scrolls sideways', () => {
  test.beforeEach(async ({ page }) => {
    await installRenderSmokeHooks(page);
  });

  /** Spawn TWO migrated modules and return their tiles' EXPAND pills. */
  async function spawnTwoTiles(page: Page) {
    await spawnPatch(page, [
      // ⚠ BOTH ARE THE SAME, WIDE FACE. Two instances of one face are the same
      // width BY CONSTRUCTION, which is what makes "neither was squeezed"
      // checkable as an equality; and two of the widest face cannot fit the
      // window together, which is what makes the row scroll.
      { id: 'm1', type: WIDE_FACE, position: { x: 30, y: 40 } },
      { id: 'm2', type: WIDE_FACE, position: { x: 250, y: 40 } },
    ]);
    const tile1 = page.locator('.svelte-flow__node[data-id="m1"] [data-testid="module-shell"]');
    const tile2 = page.locator('.svelte-flow__node[data-id="m2"] [data-testid="module-shell"]');
    await expect(tile1).toBeVisible();
    await expect(tile2).toBeVisible();
    await waitForPinnedTrio(page); // spawnPatch wiped the rack; ensure re-spawns
    await panTileTo(page, 'm1', 90);
    return { pill1: tile1.getByTestId('shell-open-dock'), pill2: tile2.getByTestId('shell-open-dock') };
  }

  // THE LIMIT IS GONE. This case used to read "`c` with two modules open
  // REPLACES the least-recently-opened pane" and asserted m1 was evicted.
  test('a THIRD pane (and a fourth, a fifth) closes nothing — the two-pane limit is gone', async ({ page }) => {
    await gotoShellWorkflow(page);
    const { pill1, pill2 } = await spawnTwoTiles(page);
    const drawer = paneDock(page);

    await pill1.click(); // m1 = what the old rule would have evicted
    await pill2.click();
    await expect(drawer).toHaveAttribute('data-pane-count', '2');

    await page.keyboard.press('c');
    await expect(drawer).toHaveAttribute('data-pane-count', '3');
    await expect(paneFor(page, 'm1'), 'the first pane opened is NOT evicted').toBeAttached();
    await expect(pill1).toContainText('CLOSE');
    await expect(pill2).toContainText('CLOSE');

    await page.keyboard.press('m');
    await page.keyboard.press('e');
    await expect(drawer).toHaveAttribute('data-pane-count', '5');
    expect(await paneOrder(page), 'every pane, in the order it was opened').toEqual([
      'm1',
      'm2',
      CLIP_ID,
      MIX_ID,
      ELECTRA_ID,
    ]);
    // Each is a real, laid-out pane, not a zero-width slot.
    for (const id of await paneOrder(page)) {
      expect((await paneFor(page, id!).boundingBox())!.width, `${id} has real width`).toBeGreaterThan(100);
    }
  });

  // RULING 1: "scroll sideways". This case used to read "A+B sit SIDE-BY-SIDE
  // 50/50; each pane scrolls INDEPENDENTLY" — two panes squeezed to half the
  // dock each, scrolling inside themselves.
  test('panes wider than the window: the ROW scrolls sideways, every pane keeps its own size', async ({ page }) => {
    await gotoShellWorkflow(page);
    const { pill1, pill2 } = await spawnTwoTiles(page);
    const drawer = paneDock(page);
    const row = paneRow(page);

    await pill1.click();
    await expect(drawer).toHaveAttribute('data-pane-count', '1');
    // ONE pane that fits: the row is NOT a scroll box.
    await expect(drawer).toHaveAttribute('data-overflowing', 'false');
    const alone = (await paneFor(page, 'm1').boundingBox())!;
    const vw = page.viewportSize()!.width;
    // PRECONDITION, MEASURED: one of these fits the window and two do not.
    expect(alone.width, 'one wide pane fits the window on its own').toBeLessThan(vw);
    expect(alone.width * 2, 'two of them cannot fit side by side').toBeGreaterThan(vw);

    await pill2.click();
    await expect(drawer).toHaveAttribute('data-pane-count', '2');
    await expect(drawer, 'two panes that do not fit turn the row into a scroll box').toHaveAttribute(
      'data-overflowing',
      'true',
    );

    // NO SQUEEZING: both panes are exactly as wide as one was alone.
    const widths = await row.evaluate((el) =>
      [...el.querySelectorAll<HTMLElement>('[data-testid="dock-fullview-pane"]')].map((p) => p.offsetWidth),
    );
    expect(widths).toHaveLength(2);
    for (const w of widths) expect(Math.abs(w - alone.width), 'pane kept its own width').toBeLessThanOrEqual(1);
    // …so neither pane's own scroll box has sideways travel: the travel is the ROW's.
    const geo = await row.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        overflowX: cs.overflowX,
        travel: el.scrollWidth - el.clientWidth,
        inner: [...el.querySelectorAll<HTMLElement>('.faceplate-scroll')].map((s) => s.scrollWidth - s.clientWidth),
      };
    });
    expect(geo.overflowX).toBe('auto');
    expect(geo.travel, 'the row has real sideways travel').toBeGreaterThan(100);
    for (const t of geo.inner) expect(t, 'no pane was squeezed into scrolling inside itself').toBeLessThanOrEqual(1);
    // The dock never makes the PAGE scroll sideways.
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      'the page itself must not gain a sideways scrollbar',
    ).toBeLessThanOrEqual(0);

    // THE NEWLY OPENED PANE IS SCROLLED INTO VIEW (it opened off the right edge).
    const inView = async (id: string) => {
      const r = (await row.boundingBox())!;
      const p = (await paneFor(page, id).boundingBox())!;
      return { left: p.x - r.x, right: r.x + r.width - (p.x + p.width) };
    };
    await expect
      .poll(async () => (await inView('m2')).right, { message: 'the new pane\'s right edge is inside the dock' })
      .toBeGreaterThanOrEqual(-1);
    expect(await row.evaluate((el) => el.scrollLeft), 'it got there by scrolling the row').toBeGreaterThan(0);

    // THE WHEEL SCROLLS THE ROW — AND NOTHING ELSE. A real wheel over the dock
    // brings the first pane back, and the canvas under it does not pan or zoom.
    const before = await flowViewport(page);
    const rb = (await row.boundingBox())!;
    await page.mouse.move(rb.x + rb.width / 2, rb.y + 14); // a title bar: no control, no inner scroller
    await page.mouse.wheel(-4000, 0);
    await expect.poll(() => row.evaluate((el) => el.scrollLeft), { message: 'wheel-left returns to the first pane' }).toBe(0);
    expect((await inView('m1')).left, 'the first pane is back in view').toBeGreaterThanOrEqual(-1);
    // A vertical wheel over the dock must not reach the canvas either.
    await page.mouse.wheel(0, 600);
    await waitFrames(page, 4);
    expect(await flowViewport(page), 'wheeling inside the dock must not pan or zoom the canvas').toEqual(before);
    // POSITIVE CONTROL: the same wheel over bare canvas DOES move the canvas,
    // so the equality above is about the dock and not a canvas that ignores wheels.
    await page.mouse.move(rb.x + rb.width / 2, 150);
    await page.mouse.wheel(0, 600);
    await expect.poll(() => flowViewport(page), { message: 'the wheel moves the canvas when it is over the canvas' }).not.toEqual(before);

    // Closing one returns the row to a plain, un-scrolled strip.
    await paneFor(page, 'm2').getByTestId('faceplate-close').click();
    await expect(drawer).toHaveAttribute('data-overflowing', 'false');
    await expect(pill1).toContainText('CLOSE');
    await expect(pill2).toContainText('EXPAND');
    const survivor = (await paneFor(page, 'm1').boundingBox())!;
    expect(Math.abs(survivor.width - alone.width)).toBeLessThanOrEqual(1);
    expect(survivor.x, 'the survivor is fully back on screen').toBeGreaterThanOrEqual(0);
  });

  // WHAT ONE PANE WIDER THAN THE WINDOW DOES. There is nothing to scroll the
  // row TO, so the pane is capped at the window and scrolls inside itself —
  // title bar and ✕ staying put — which is what a wide pane has always done.
  test('ONE pane wider than the window is capped at the window and scrolls inside itself', async ({ page }) => {
    await gotoShellWorkflow(page);
    const { pill1 } = await spawnTwoTiles(page);
    await pill1.click();
    const natural = (await paneFor(page, 'm1').boundingBox())!.width;

    // Narrow the WINDOW below the pane's own width.
    const vh = page.viewportSize()!.height;
    const narrow = Math.round(natural * 0.7);
    await page.setViewportSize({ width: narrow, height: vh });

    const pane = paneFor(page, 'm1');
    await expect
      .poll(async () => (await pane.boundingBox())!.width, { message: 'the pane is capped at the window' })
      .toBeLessThanOrEqual(narrow);
    const box = (await pane.boundingBox())!;
    expect(box.x, 'and starts on screen').toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, 'and ends on screen').toBeLessThanOrEqual(narrow + 0.5);
    // The ROW is not what scrolls…
    await expect(paneDock(page)).toHaveAttribute('data-overflowing', 'false');
    // …the pane's own content is.
    const scroll = pane.locator('.faceplate-scroll');
    const travel = await scroll.evaluate((el) => {
      el.scrollLeft = 200;
      return { travel: el.scrollWidth - el.clientWidth, scrollLeft: el.scrollLeft };
    });
    expect(travel.travel, 'the content the cap hid is reachable by scrolling the pane').toBeGreaterThan(100);
    expect(travel.scrollLeft).toBeGreaterThan(0);
    // The title bar did NOT scroll away with it: ✕ is still on screen and works.
    const close = pane.getByTestId('faceplate-close');
    const cb = (await close.boundingBox())!;
    expect(cb.x + cb.width, 'the ✕ stays on screen while the content is scrolled').toBeLessThanOrEqual(narrow + 0.5);
    await close.click();
    await expect(pane).toHaveCount(0);
  });

  // THE CANVAS THE DOCK DOES NOT COVER IS STILL THE CANVAS. The dock is a
  // full-width strip that only its panes paint, so everything beside and
  // above them has to let pointer events through — or the canvas LOOKS
  // exposed and is dead to the touch.
  test('the canvas beside and above the panes stays clickable', async ({ page }) => {
    await gotoShellWorkflow(page);
    await spawnPatch(page, [{ id: 'n1', type: NARROW_FACE, position: { x: 30, y: 40 } }]);
    await waitForPinnedTrio(page);
    await openPane(page, 'n1');

    const pane = (await paneFor(page, 'n1').boundingBox())!;
    const vw = page.viewportSize()!.width;
    // PRECONDITION, MEASURED: there is bare canvas to the right of this pane.
    expect(vw - (pane.x + pane.width), 'a narrow pane leaves canvas beside it').toBeGreaterThan(200);

    /** What a click at (x, y) would land on: 'dock', 'canvas' or something else. */
    const hit = (x: number, y: number) =>
      page.evaluate(
        ([px, py]) => {
          const el = document.elementFromPoint(px, py);
          if (!el) return 'nothing';
          if (el.closest('[data-testid="dock-fullview-drawer"]')) return 'dock';
          if (el.closest('.svelte-flow')) return 'canvas';
          return el.tagName.toLowerCase();
        },
        [x, y] as const,
      );
    const midY = pane.y + pane.height / 2;
    // POSITIVE CONTROL for the instrument: a point inside the pane IS the dock.
    expect(await hit(pane.x + pane.width / 2, midY)).toBe('dock');
    // Beside the pane, at the pane's own height: canvas.
    expect(await hit(pane.x + pane.width + 120, midY), 'right of the pane').toBe('canvas');
    expect(await hit(vw - 40, pane.y + pane.height - 20), 'far right, bottom of the dock strip').toBe('canvas');
    // Just above the pane: canvas (the height button sits at the RIGHT end of
    // this strip and must not turn the whole strip into dock).
    expect(await hit(pane.x + 20, pane.y - 12), 'above the pane').toBe('canvas');
    // …while the height button itself is a real, clickable control.
    const hb = (await page.getByTestId('dock-height').boundingBox())!;
    expect(await hit(hb.x + hb.width / 2, hb.y + hb.height / 2), 'the height button').toBe('dock');

    // A REAL click beside the pane reaches the canvas: it does not close or
    // disturb the pane, and the canvas takes it (the pane loses nothing).
    await page.mouse.click(pane.x + pane.width + 120, midY);
    await expect(paneFor(page, 'n1')).toBeVisible();

    // WHILE THE ROW IS SCROLLING it has to catch pointer events across its
    // width (or its scrollbar could not be dragged) — but ABOVE it is still
    // canvas.
    await spawnPatch(page, [
      { id: 'w1', type: WIDE_FACE, position: { x: 30, y: 40 } },
      { id: 'w2', type: WIDE_FACE, position: { x: 250, y: 40 } },
    ]);
    await waitForPinnedTrio(page);
    await openPane(page, 'w1');
    await openPane(page, 'w2');
    await expect(paneDock(page)).toHaveAttribute('data-overflowing', 'true');
    const rowBox = (await paneRow(page).boundingBox())!;
    expect(await hit(rowBox.x + 60, rowBox.y - 12), 'above a scrolling row').toBe('canvas');
  });

  test('the flip key toggles the rear-card flip seam attr on the open view', async ({ page }) => {
    await gotoShellWorkflow(page);
    const { pill1, pill2 } = await spawnTwoTiles(page);
    const drawer = paneDock(page);

    await pill1.click();
    await expect(drawer).toHaveAttribute('data-fullview-flipped', 'false');
    await pressFlipKey(page);
    await expect(drawer).toHaveAttribute('data-fullview-flipped', 'true');
    // The flip is GLOBAL for the dock: a pane opened now joins the flipped state…
    await pill2.click();
    await expect(drawer).toHaveAttribute('data-pane-count', '2');
    await expect(drawer).toHaveAttribute('data-fullview-flipped', 'true');
    // …including the mixer, which used to RESET the flip by closing every pane.
    await page.keyboard.press('m');
    await expect(drawer).toHaveAttribute('data-pane-count', '3');
    await expect(drawer).toHaveAttribute('data-fullview-flipped', 'true');
    await expect(paneFor(page, MIX_ID).getByTestId('rear-card')).toBeAttached();
    await pressFlipKey(page);
    await expect(drawer).toHaveAttribute('data-fullview-flipped', 'false');
  });

  // FLIP DECISION (owner-facing): the clip player pane is backed by a REAL node
  // with a REAL def, so it takes the SAME branch every other occupant takes —
  // the flip key flips it to its def-driven RearCard jack field alongside its
  // sibling. No synthetic "stays front" carve-out.
  test('the flip key flips the CLIP PLAYER pane to its REAR jack field alongside the module', async ({ page }) => {
    await gotoShellWorkflow(page);
    const { pill1 } = await spawnTwoTiles(page);
    const drawer = paneDock(page);

    await pill1.click();
    await page.keyboard.press('c');
    await expect(drawer).toHaveAttribute('data-pane-count', '2');

    const clipFace = paneFor(page, CLIP_ID).getByTestId('dock-full-view');
    const modFace = paneFor(page, 'm1').getByTestId('dock-full-view');
    await expect(clipFace).toHaveAttribute('data-flipped', 'false');

    // ⚠ OPEN `snh`'s PAGE BEFORE THE FLIP, and the POSITIVE CONTROL is the
    // reason rather than tidiness. This leg's claim is "the FRONT controls go
    // away while flipped and come back after"; on a tab-railed face (this one,
    // since 2026-09-04) `control-snh` is hidden by its own rail until its page
    // is asked for, so a `toBeHidden` taken without this line would have been
    // green for the wrong reason and told us nothing about the flip at all.
    await openClipPlaybackPage(page, CLIP_ID);
    await expect(
      paneFor(page, CLIP_ID).getByTestId('control-snh'),
      'POSITIVE CONTROL: the front control is on screen BEFORE the flip',
    ).toBeVisible();

    await pressFlipKey(page);
    await expect(drawer).toHaveAttribute('data-fullview-flipped', 'true');
    // BOTH panes flipped — including the clip player.
    await expect(clipFace).toHaveAttribute('data-flipped', 'true');
    await expect(modFace).toHaveAttribute('data-flipped', 'true');
    // The clip pane shows the REAR chip + a real jack field with its ports…
    await expect(paneFor(page, CLIP_ID).getByTestId('rear-chip')).toBeVisible();
    const clipJacks = paneFor(page, CLIP_ID).getByTestId('back-jack');
    expect(await clipJacks.count(), 'clip player rear card renders its jacks').toBeGreaterThan(0);
    // …and its FRONT controls are gone while flipped.
    await expect(paneFor(page, CLIP_ID).getByTestId('control-snh')).toBeHidden();

    // Flip back → front controls return, no reboot of the occupant.
    await pressFlipKey(page);
    await expect(clipFace).toHaveAttribute('data-flipped', 'false');
    await expect(paneFor(page, CLIP_ID).getByTestId('control-snh')).toBeVisible();
  });
});

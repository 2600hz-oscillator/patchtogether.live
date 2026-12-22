// WORKFLOW MODE P2.5a — the DOCKING CORE on /rack:
//
//   * THE SPIKE (gated PatchPanel): a REAL module card renders in a dock
//     rail OUTSIDE the SvelteFlow provider — zero pageerrors, functional
//     patch-menu chrome — while the canvas shows a DockStubCard with the
//     SAME node id (the node's only .svelte-flow__node / handle set).
//   * Dock via right-click → stub appears, cables stay attached to the
//     stub AND functional (signal proof: noise → docked mixer → scope
//     keeps flowing through the docked module's wire).
//   * Independent zoom: ± changes the rendered rail-frame size (discrete
//     50–150%).
//   * Undock restores the dock-time canvas position through the existing
//     layouts/node.position split.
//   * Quicksave slot round-trip: docked state RETIRES to a tombstone when
//     the patch is swapped out and REVIVES on quickload (the verifier's
//     naive-prune scenario, end-to-end).
//   * Dawless unchanged: no rails, no dock menu entries, PatchPanel's
//     canvas handle stack intact.
//
// Driving plain /rack keeps this in the NORMAL e2e lane (no
// DB/relay) — same rationale as workflow-mode.spec.ts. Docking is LOCAL
// state (never in the Y.Doc), so no multi-context spec here (the tagged
// multi-user dock spec is P2.5b's, per the owner's attest answer).

import { test, expect, type Page } from '@playwright/test';
import { spawnPatch, canvasPane} from './_helpers';
import { pressFlipKey } from './_flip-key';
import { readScopePeakOverWindow, runFor } from './_module-coverage-helpers';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';

// ⚠ THE PER-TEST BUDGET IS A BOUND, AND IT WAS THE INVISIBLE 30 s DEFAULT.
//
// This file bounds its boot waits with `BOOT_MS` — 30 000 on CI, IDENTICAL to
// the 30 000 default budget they were running inside. 2 sites, 1.00x, and the
// lane-node handle test declares BOOT_MS + 10 000 = 40 000 ms in it.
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

/** Collect page errors + console errors for the zero-pageerror asserts. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return errors;
}

/**
 * Answer the WIDTH CHOOSER (owner 2026-08-12) — the small menu a commit raises
 * when its two ends disagree about stereo width (a mono source on a stereo
 * jack, or the reverse). It is asserted VISIBLE first, so a caller that keeps
 * this line after the dialog stops appearing goes red instead of silently
 * clicking nothing.
 */
async function answerWidthChooser(page: Page, mode: 'left' | 'right' | 'both'): Promise<void> {
  const chooser = page.getByTestId('stereo-drop-choice');
  await expect(chooser, 'a width-mismatched commit must ask which channel').toBeVisible();
  await chooser.locator(`[data-testid="stereo-drop-choice-option"][data-mode="${mode}"]`).click();
  await expect(chooser).toHaveCount(0);
}

async function gotoWorkflow(page: Page): Promise<void> {
  await page.goto('/rack');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
}

/** Right-click a canvas node (on its KIND row — the tile body is full of
 *  knobs/faders whose own contextmenu handlers would win) and pick a
 *  context-menu entry by testid. Dock STUBS have no kind row; their whole
 *  face is a neutral surface, so fall back to the node element. */
async function nodeMenuPick(page: Page, nodeId: string, entryTestId: string): Promise<void> {
  const node = page.locator(`.svelte-flow__node[data-id="${nodeId}"]`);
  // ⚠ TWO DIFFERENT OCCUPANTS, AND THE TARGET IS NOT THE SAME ON BOTH.
  //  * an UNDOCKED node is a shell tile: right-clicking its BODY lands on a
  //    control and opens THAT control's menu, which carries no dock entries —
  //    so the click "works" and the entry lookup is what fails, which reads
  //    like the dock feature is gone. The NAME row is a rename button, so the
  //    KIND row is the module-menu target.
  //  * a DOCKED node is the `dock-stub` face, which has no kind row at all;
  //    the stub itself is the target (that is where `ctx-undock` lives).
  const kind = node.locator('.tile-kind');
  const target = (await kind.count()) > 0 ? kind.first() : node;
  await target.click({ button: 'right' });
  await page.getByTestId(entryTestId).click();
}

test.describe('P2.5a docking core (workflow racks)', () => {
  test('SPIKE: a real card renders in a rail OUTSIDE the SvelteFlow provider — no pageerrors, single handle set on the stub', async ({ page }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    await spawnPatch(page, [{ id: 'mx', type: 'mixer', position: { x: 300, y: 200 } }]);

    // Programmatic dock (the __dock hook drives the same dockNode the
    // context menu calls) — LEFT rail, the owner's new v1 zone.
    await page.evaluate(() => {
      (globalThis as unknown as { __dock: { dock: (id: string, z: string) => void } }).__dock.dock('mx', 'left');
    });

    // The rail hosts the module's REAL faceplate as a plain mount (no flow host):
    const railCard = page.locator('[data-dock-card="mx"]');
    await expect(railCard).toBeVisible();
    await expect(railCard.locator('[data-testid="module-shell"]').first()).toBeVisible();
    // …with PatchPanel's chrome trigger present (the gated panel mounts
    // its UI — only the provider-coupled handle stack self-disables):
    await expect(railCard.getByTestId('patch-trigger')).toBeVisible();
    // …and ZERO xyflow handles / node wrappers inside the rail:
    await expect(railCard.locator('.svelte-flow__handle')).toHaveCount(0);
    await expect(railCard.locator('.svelte-flow__node')).toHaveCount(0);

    // The canvas presence is the stub — the node's ONE .svelte-flow__node,
    // carrying the full declared handle stack (4 ins + 1 out = 5).
    const stubNode = page.locator('.svelte-flow__node[data-id="mx"]');
    await expect(stubNode).toHaveCount(1);
    await expect(stubNode.locator('[data-testid="dock-stub"]')).toBeVisible();
    await expect(stubNode.locator('.svelte-flow__handle')).toHaveCount(5);

    // The patch MENU works from the rail (document-level event seam):
    await railCard.getByTestId('patch-trigger').click();
    const chrome = page.locator('[data-patch-panel-chrome="mx"]');
    await expect(chrome).toBeVisible();
    // Edge-aligned to the rail frame (not the 0×0 viewport-origin bug).
    // ⚠ REPORTED AS NUMBERS. This was one `toBeTruthy()` over a three-term
    // conjunction, so a failure said "Received: false" and named neither which
    // term failed nor by how much — the shape that makes a real geometry
    // regression indistinguishable from a null box.
    const chromeBox = await chrome.boundingBox();
    const frameBox = await railCard.locator('[data-dock-card-frame]').boundingBox();
    expect(chromeBox, 'the patch chrome must be laid out').toBeTruthy();
    expect(frameBox, 'the rail card must expose a [data-dock-card-frame] to align to').toBeTruthy();
    // ⚠ MEASURED FROM THE NEAREST EDGE, NOT FROM `left`. This read
    // `|chrome.x - frame.x| < 200`, which is only "adjacent" while the occupant
    // is under ~200 px wide — an unstated assumption about one card's width
    // rather than a statement about alignment. `edgeAlignedMenuPos` aligns to a
    // SIDE, so for a left-rail card the chrome opens off the frame's RIGHT
    // edge; a wider occupant pushed that past the old tolerance and the test
    // failed for a geometry that was correct. Stated against whichever edge it
    // aligned to, the assertion is width-invariant and needs no re-tuning when
    // a face's design changes.
    const edgeGap = Math.min(
      Math.abs(chromeBox!.x - frameBox!.x),
      Math.abs(chromeBox!.x - (frameBox!.x + frameBox!.width)),
    );
    expect(
      edgeGap,
      `patch chrome x=${chromeBox!.x} vs rail frame [${frameBox!.x}, ${frameBox!.x + frameBox!.width}] `
        + `(w=${frameBox!.width}) — the chrome edge-aligns to the dock frame, so a large gap from `
        + 'BOTH edges means cardRectFor missed the frame and fell back',
    ).toBeLessThan(60);
    // …and the bug this test is named for: not parked at the viewport origin.
    expect(chromeBox!.x, 'the pre-fix bug spawned the chrome at the top-left').toBeGreaterThan(0);
    await page.keyboard.press('Escape');

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('dock a matrixmix to the LEFT rail via right-click → stub + rail card; undock via stub menu restores position', async ({ page }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    await spawnPatch(page, [{ id: 'mm', type: 'matrixMix', position: { x: 420, y: 260 }, domain: 'meta' }]);

    // Right-click → Dock to left rail (allowlisted meta module).
    await nodeMenuPick(page, 'mm', 'ctx-dock-left');

    const rail = page.getByTestId('dock-rail-left');
    await expect(rail).toBeVisible();
    await expect(rail.locator('[data-dock-card="mm"]')).toBeVisible();
    const stub = page.locator('.svelte-flow__node[data-id="mm"] [data-testid="dock-stub"]');
    await expect(stub).toBeVisible();
    await expect(stub).toHaveAttribute('data-stub-zone', 'left');

    // Clicking the stub focuses the rail card (flash affordance).
    await stub.click();
    await expect(rail.locator('[data-dock-card="mm"]')).toHaveClass(/dock-flash/);

    // Undock from the stub's context menu → the module's own surface returns
    // at the dock-time position (single-user path writes node.position).
    await nodeMenuPick(page, 'mm', 'ctx-undock');
    await expect(page.locator('[data-dock-card="mm"]')).toHaveCount(0);
    await expect(page.locator('.svelte-flow__node[data-id="mm"] [data-testid="dock-stub"]')).toHaveCount(0);
    await expect(
      page.locator('.svelte-flow__node[data-id="mm"] [data-testid="module-shell"]'),
      'undocking puts the module back on the canvas, not a stub and not nothing',
    ).toBeVisible();
    const pos = await page.evaluate(() => {
      const w = globalThis as unknown as { __patch: { nodes: Record<string, { position: { x: number; y: number } }> } };
      return w.__patch.nodes['mm']?.position;
    });
    expect(pos).toEqual({ x: 420, y: 260 });
    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('cables to a docked module stay attached to the stub AND functional (signal through the docked wire)', async ({ page }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    // noise → mixer.in1 ; mixer.audio → scope.ch1 — the mixer is the module
    // we dock; the scope taps its OUTPUT, so a peak there is signal flowing
    // THROUGH the docked module's wires.
    await spawnPatch(
      page,
      [
        { id: 'nz', type: 'noise', position: { x: 80, y: 120 } },
        { id: 'mx', type: 'mixer', position: { x: 380, y: 160 } },
        { id: 'scp', type: 'scope', position: { x: 700, y: 160 }, params: { timeMs: 50 } },
      ],
      [
        { id: 'e1', from: { nodeId: 'nz', portId: 'white' }, to: { nodeId: 'mx', portId: 'in1' } },
        { id: 'e2', from: { nodeId: 'mx', portId: 'audio' }, to: { nodeId: 'scp', portId: 'ch1' } },
      ],
    );
    await runFor(page, 400);
    const before = await readScopePeakOverWindow(page, 'scp', 800);
    expect(before.peak, `pre-dock peak=${before.peak.toFixed(4)}`).toBeGreaterThan(0.01);

    const edgeCountBefore = await page.locator('.svelte-flow__edge').count();
    expect(edgeCountBefore).toBe(2);

    // Dock the mixer via the real UI path.
    await nodeMenuPick(page, 'mx', 'ctx-dock-bottom');
    await expect(page.getByTestId('dock-zone-bottom').locator('[data-dock-card="mx"]')).toBeVisible();
    const stub = page.locator('.svelte-flow__node[data-id="mx"] [data-testid="dock-stub"]');
    await expect(stub).toBeVisible();

    // BOTH cables still materialize (now anchored on the stub — same ids).
    await expect(page.locator('.svelte-flow__edge')).toHaveCount(2);

    // …and the signal still flows THROUGH the docked module's wires.
    const after = await readScopePeakOverWindow(page, 'scp', 800);
    expect(after.peak, `post-dock peak=${after.peak.toFixed(4)}`).toBeGreaterThan(0.01);
    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  // ⏸ FLAKE-PARK #1847 — parked with `test.fixme`; the body and its assertions are UNCHANGED.
  // NONDETERMINISM: 1 recovered-on-retry observation(s) across 1 SHA(s) / 1 branch(es) in the
  // 96 h CI census to 2026-08-18 — never a hard failure, so every one of those jobs reported SUCCESS.
  // LOST WHILE PARKED: the dock rail's independent zoom — discrete ± steps that resize the frame, with ctrl+wheel guarded so a trackpad pinch does not zoom the browser instead.
  // Re-enable only on a root cause (#1847); "it passes now" is not one.
  test.fixme('independent zoom: ± steps the discrete scale and resizes the rail frame; ctrl+wheel is guarded', { annotation: { type: 'fixme', description: 'FLAKE-PARK #1847 — nondeterministic on CI: 1 recovered-on-retry observation in the 96 h census to 2026-08-18; parked until root-caused' } }, async ({ page }) => {
    await gotoWorkflow(page);
    await spawnPatch(page, [{ id: 'mx', type: 'mixer', position: { x: 300, y: 200 } }]);
    await page.evaluate(() => {
      (globalThis as unknown as { __dock: { dock: (id: string, z: string) => void } }).__dock.dock('mx', 'top');
    });
    const card = page.getByTestId('dock-rail-top').locator('[data-dock-card="mx"]');
    await expect(card).toBeVisible();
    const frame = card.locator('[data-dock-card-frame]');
    await expect(card).toHaveAttribute('data-dock-scale', '1');
    const at1 = await frame.boundingBox();

    await card.getByTestId('dock-zoom-in').click();
    await expect(card).toHaveAttribute('data-dock-scale', '1.25');
    const at125 = await frame.boundingBox();
    expect(at1 && at125 && at125.width > at1.width * 1.15).toBeTruthy();

    // Reset → 100%; zoom out → 75% (discrete ladder, clamped ends).
    await card.getByTestId('dock-zoom-reset').click();
    await expect(card).toHaveAttribute('data-dock-scale', '1');
    await card.getByTestId('dock-zoom-out').click();
    await expect(card).toHaveAttribute('data-dock-scale', '0.75');
    const at075 = await frame.boundingBox();
    expect(at1 && at075 && at075.width < at1.width * 0.85).toBeTruthy();
  });

  test('quicksave slot round-trip: docked state retires to a tombstone and REVIVES on quickload', async ({ page }) => {
    await gotoWorkflow(page);
    await spawnPatch(page, [{ id: 'mx', type: 'mixer', position: { x: 300, y: 200 } }]);
    await nodeMenuPick(page, 'mx', 'ctx-dock-top');
    await expect(page.getByTestId('dock-rail-top').locator('[data-dock-card="mx"]')).toBeVisible();

    // Quicksave the docked patch to slot 1 (File.. menu).
    await page.getByTestId('workflow-file-trigger').click();
    await page.getByTestId('workflow-file-quicksave').click();
    await page.getByTestId('workflow-quicksave-1').click();

    // Simulate the slot SWITCH: the whole node set is replaced (the exact
    // scenario naive dock-GC wipes state on). The node vanishes → the
    // entry RETIRES (stub + rail card gone, tombstone held — not wiped).
    await page.evaluate(() => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, unknown>; edges: Record<string, unknown> };
      };
      for (const k of Object.keys(w.__patch.edges)) delete w.__patch.edges[k];
      for (const k of Object.keys(w.__patch.nodes)) {
        if (!k.startsWith('pinned-')) delete w.__patch.nodes[k];
      }
    });
    await expect(page.locator('[data-dock-card="mx"]')).toHaveCount(0);
    await expect(page.locator('.svelte-flow__node[data-id="mx"]')).toHaveCount(0);
    const retired = await page.evaluate(() => {
      const w = globalThis as unknown as {
        __dock: { entryFor: (id: string) => unknown; tombstoneCount: () => number };
      };
      return { entry: w.__dock.entryFor('mx'), tombstones: w.__dock.tombstoneCount() };
    });
    expect(retired.entry).toBeNull();
    expect(retired.tombstones).toBeGreaterThanOrEqual(1);

    // Quickload slot 1 → the node id returns → the dock entry REVIVES:
    // rail card + stub reappear without any user re-docking.
    await page.getByTestId('workflow-file-trigger').click();
    await page.getByTestId('workflow-file-quickload').click();
    await page.getByTestId('workflow-quickload-1').click();
    await expect(page.getByTestId('dock-rail-top').locator('[data-dock-card="mx"]')).toBeVisible();
    await expect(page.locator('.svelte-flow__node[data-id="mx"] [data-testid="dock-stub"]')).toBeVisible();
  });

  test('allowlist gating: non-dockable types get no Dock entries; pinned trio is excluded', async ({ page }) => {
    await gotoWorkflow(page);
    await spawnPatch(page, [{ id: 'vco', type: 'analogVco', position: { x: 300, y: 200 } }]);
    await page.locator('.svelte-flow__node[data-id="vco"]').click({ button: 'right' });
    await expect(page.locator('.ctx-menu')).toBeVisible();
    await expect(page.getByTestId('ctx-dock-top')).toHaveCount(0);
    await expect(page.getByTestId('ctx-dock-left')).toHaveCount(0);
    await expect(page.getByTestId('ctx-dock-bottom')).toHaveCount(0);
    await page.keyboard.press('Escape');
    // The pinned trio never reaches the canvas (no card to right-click), so it
    // can never be PARKED either: `m` opens the mixer as an ordinary dock pane
    // (owner 2026-12-21), with a close button and NO undock affordance — there
    // is no canvas card for it to go back to — and it takes no rail slot.
    await page.keyboard.press('m');
    const pane = page.locator('[data-testid="dock-fullview-pane"][data-pane-node="pinned-mixmstrs"]');
    await expect(pane).toBeVisible();
    await expect(pane.getByTestId('faceplate-undock')).toHaveCount(0);
    await expect(pane.getByTestId('faceplate-close')).toBeVisible();
    await expect(page.locator('.dock-card[data-dock-card="pinned-mixmstrs"]')).toHaveCount(0);
    await expect(page.getByTestId('dock-zone-bottom')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(pane).toHaveCount(0);
  });
});

test.describe('P2.5b pan cable tail (workflow racks)', () => {
  test('a screen-space tail bridges stub→rail DURING a pan gesture — one path per docked-with-edges node — and dies on release', async ({ page }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    // mx is docked WITH an edge (gets a tail); lf is docked WITHOUT edges
    // (degrades to nothing — the tail is per docked-with-edges node).
    await spawnPatch(
      page,
      [
        { id: 'nz', type: 'noise', position: { x: 80, y: 120 } },
        { id: 'mx', type: 'mixer', position: { x: 380, y: 160 } },
        { id: 'lf', type: 'lfo', position: { x: 380, y: 430 } },
      ],
      [{ id: 'e1', from: { nodeId: 'nz', portId: 'white' }, to: { nodeId: 'mx', portId: 'in1' } }],
    );
    await page.evaluate(() => {
      const d = (globalThis as unknown as { __dock: { dock: (id: string, z: string) => void } }).__dock;
      d.dock('mx', 'top');
      d.dock('lf', 'top');
    });
    await expect(page.getByTestId('dock-rail-top').locator('[data-dock-card="mx"]')).toBeVisible();

    // Idle: ZERO overlay DOM (the tail is gesture-scoped, zero idle cost).
    await expect(page.getByTestId('dock-pan-tail')).toHaveCount(0);

    // Pan gesture: press-drag on an empty spot of the pane (lower-left
    // third — the far corners host the minimap toggle / Controls chrome).
    const pane = page.locator('.svelte-flow__pane:visible').first();
    const box = await pane.boundingBox();
    expect(box).not.toBeNull();
    const sx = box!.x + box!.width * 0.35;
    const sy = box!.y + box!.height * 0.9;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx - 80, sy - 40, { steps: 6 });
    await page.mouse.move(sx - 160, sy - 80, { steps: 6 });

    // Mid-gesture: the tail overlay exists with EXACTLY ONE path — mx (has
    // an edge) gets a tail, lf (no edges) does not.
    await expect(page.getByTestId('dock-pan-tail')).toBeVisible();
    await expect(page.locator('[data-testid="dock-pan-tail"] path')).toHaveCount(1);
    await expect(page.locator('[data-tail-node="mx"]')).toHaveCount(1);

    // Release: the tail dies with the gesture (edges snap under the rail).
    await page.mouse.up();
    await expect(page.getByTestId('dock-pan-tail')).toHaveCount(0);
    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('zero docked-with-edges nodes → a pan gesture renders NO tail overlay', async ({ page }) => {
    await gotoWorkflow(page);
    await spawnPatch(page, [{ id: 'lf', type: 'lfo', position: { x: 380, y: 200 } }]);
    await page.evaluate(() => {
      (globalThis as unknown as { __dock: { dock: (id: string, z: string) => void } }).__dock.dock('lf', 'top');
    });
    await expect(page.getByTestId('dock-rail-top').locator('[data-dock-card="lf"]')).toBeVisible();
    const pane = page.locator('.svelte-flow__pane:visible').first();
    const box = await pane.boundingBox();
    const sx = box!.x + box!.width * 0.35;
    const sy = box!.y + box!.height * 0.9;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx - 120, sy - 60, { steps: 8 });
    // Give a settled frame mid-gesture, then assert nothing rendered.
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    await expect(page.getByTestId('dock-pan-tail')).toHaveCount(0);
    await page.mouse.up();
  });
});

// The "dawless is unchanged by the docking core" describe was DELETED with the
// shell it was about. Its one non-dawless claim — a canvas card mounts its FULL
// PatchPanel handle stack (5 handles on a mixer), because the gate is
// provider-presence and canvas cards are inside the provider — is kept below
// against the real shell, where it is now the only place it can be true.
test.describe('canvas nodes keep their full PatchPanel handle stack', () => {
  test('a lane node mounts every handle and offers the dock menu', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('/rack');
    await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
    await canvasPane(page).waitFor({ state: 'visible' });

    await spawnPatch(page, [{ id: 'mx', type: 'mixer', position: { x: 300, y: 200 } }]);
    const node = page.locator('.svelte-flow__node[data-id="mx"]');
    await expect(node.locator('.svelte-flow__handle')).toHaveCount(5);

    // Dock entries EXIST now (they were workflow-only, and everything is the
    // shell) — the inverse of what this block used to assert, which is exactly
    // why it could not simply be re-pointed.
    // Right-click the tile's KIND row, matching nodeMenuPick above — a
    // right-click on the node BODY lands on a control and opens that control's
    // menu, and the NAME row is a rename button.
    await node.locator('.tile-kind').first().click({ button: 'right' });
    await expect(page.locator('.ctx-menu')).toBeVisible();
    await expect(page.getByTestId('ctx-dock-top')).toBeVisible();
    await page.keyboard.press('Escape');

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });
});

// ── A PARKED CARD'S PATCH MENU + REAR-VIEW PATCHING (owner fixes 2026-07-11) ─
//
// ⚠ THE SUBJECT MOVED, AND WHY. These three cases were written against the
// pinned MIXMSTRS in the `m` tray — a `DockCardHost` in the bottom rail. Owner,
// 2026-12-21: the mixer "should just open as a dock module like anything else
// does", so `m` opens a pane and the tray no longer exists. What the cases
// actually guard is not the mixer, it is the PARKED-CARD HOST: its jack rail,
// its dock-frame menu anchor and the `.dock-*-sized` rear-view mirror rules in
// `DockCardHost.svelte`. That host is still how every card a player parks
// ("Dock to bottom drawer") is shown, so the same three gestures are driven
// through a PARKED mixmstrs. The pinned mixer's own patching — through its
// pane's rear card — is `workflow-drawer-face.spec.ts`.
test.describe('parked card patch menu + rear-view patching (owner fixes 2026-07-11)', () => {
  const PARKED = 'mx';

  /** Spawn a mixmstrs (plus `extra`), PARK it in the bottom rail through the
   *  same function the node menu calls, and return its rail card. */
  async function parkMixmstrs(
    page: Page,
    extra: { id: string; type: string; position: { x: number; y: number } }[] = [],
  ) {
    await spawnPatch(page, [{ id: PARKED, type: 'mixmstrs', position: { x: 760, y: 60 } }, ...extra]);
    await expect(page.locator(`.svelte-flow__node[data-id="${PARKED}"]`)).toBeVisible();
    await page.evaluate((id) => {
      (globalThis as unknown as { __dock: { dock: (id: string, zone: string) => void } }).__dock.dock(id, 'bottom');
    }, PARKED);
    const card = page.getByTestId('dock-zone-bottom').locator(`.dock-card[data-dock-card="${PARKED}"]`);
    await expect(card).toBeVisible();
    return card;
  }

  /** Settle the rear-view flip on the ACTUAL animation objects — no wall-clock
   *  pause. (These cases used to wait a flat 450 ms for a 360 ms keyframe.) */
  async function settleFlip(card: ReturnType<Page['locator']>): Promise<void> {
    await card.evaluate(async (el: Element) => {
      await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined)));
    });
  }

  /** The connectDragState pickup snapshot (dev hook). */
  async function pickupState(page: Page) {
    return page.evaluate(() => {
      const w = globalThis as unknown as {
        __connectDragState?: { mode: string; pickupSource: { nodeId: string; portId: string } | null };
      };
      const s = w.__connectDragState;
      return s ? { mode: s.mode, source: s.pickupSource } : null;
    });
  }

  /** Does an edge `src.srcPort → dst.dstPort` exist in the live patch? */
  function hasEdge(page: Page, src: string, srcPort: string, dst: string, dstPort: string) {
    return page.evaluate(
      ([s, sp, d, dp]) => {
        const w = globalThis as unknown as {
          __patch: {
            edges: Record<
              string,
              { source: { nodeId: string; portId: string }; target: { nodeId: string; portId: string } } | undefined
            >;
          };
        };
        return Object.values(w.__patch.edges).some(
          (e) =>
            !!e && e.source.nodeId === s && e.source.portId === sp && e.target.nodeId === d && e.target.portId === dp,
        );
      },
      [src, srcPort, dst, dstPort] as const,
    );
  }

  test('patch-to picker spawns ADJACENT to the parked card — not at its canvas stub, not at the viewport origin', async ({ page }) => {
    // Owner: "patch to is a mess in terms of where the menu spawns". A parked
    // card's real FACE is in the rail; all the canvas has is its small STUB.
    // `cardRectFor` must resolve the dock frame (`[data-dock-card-frame]`)
    // FIRST, or the picker edge-aligns to the stub — somewhere else on screen
    // entirely — or, for a card with no canvas element at all, to a stale (0,0).
    //
    // ⚠ THE DISCRIMINATING PRECONDITION IS ARRANGED AND THEN MEASURED: the
    // canvas is panned until the stub sits well to the RIGHT of the rail
    // card's own columns. Without that, a broken dock-frame lookup would fall
    // back to the stub's rect and still land "over the card" by luck — which
    // is exactly what the stub's default spot does (measured: stub at x=264,
    // inside the card's 53–623 span).
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    const card = await parkMixmstrs(page);
    const stub = page.locator(`.svelte-flow__node[data-id="${PARKED}"]`);
    {
      const f = (await card.locator('[data-dock-card-frame]').boundingBox())!;
      const st = (await stub.boundingBox())!;
      await page.evaluate((dx) => {
        const flow = (
          globalThis as unknown as {
            __flow: {
              getViewport: () => { x: number; y: number; zoom: number };
              setViewport: (v: { x: number; y: number; zoom: number }, o?: { duration: number }) => void;
            };
          }
        ).__flow;
        const vp = flow.getViewport();
        flow.setViewport({ x: vp.x + dx, y: vp.y, zoom: vp.zoom }, { duration: 0 });
      }, f.x + f.width + 150 - st.x);
      await expect
        .poll(async () => (await stub.boundingBox())!.x, { message: 'the stub moved clear of the rail card' })
        .toBeGreaterThan(f.x + f.width + 100);
    }

    // Drill: patch trigger → OUTPUT → jack-click a row (begins the carry)
    // → the root "patch to…" entry opens the target picker.
    await card.getByTestId('patch-trigger').click();
    const chrome = page.locator(`[data-patch-panel-chrome="${PARKED}"]`);
    await expect(chrome).toBeVisible();
    await chrome.locator('[data-testid="patch-panel-nav"][data-nav="outputs"]').click();
    await chrome.locator('[data-testid="patch-panel-port-row"][data-direction="output"]').first().click();
    await chrome.getByTestId('patch-panel-patch-to').click();

    const picker = page.getByTestId('port-context-menu');
    await expect(picker).toBeVisible();
    // One settled frame: openPortMenuAt's post-mount clamp may nudge it.
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    const pickerBox = await picker.boundingBox();
    const frameBox = await card.locator('[data-dock-card-frame]').boundingBox();
    const stubBox = await stub.boundingBox();
    const viewport = page.viewportSize()!;
    expect(pickerBox && frameBox && stubBox).toBeTruthy();
    const frameRight = frameBox!.x + frameBox!.width;
    expect(
      stubBox!.x,
      'PRECONDITION: the canvas stub is clear of the rail card, off to its right',
    ).toBeGreaterThan(frameRight + 100);
    // ADJACENT to the rail card: horizontally within the card's span
    // (edge-aligned ±picker width) and vertically in the rail's
    // neighborhood — NOT the pre-fix (0,0) top-left spawn.
    expect(Math.abs(pickerBox!.x - frameBox!.x)).toBeLessThan(260);
    expect(pickerBox!.y).toBeGreaterThan(frameBox!.y - 300);
    // …and it belongs to the RAIL CARD, not to the stub: the whole picker sits
    // over the card's own columns, and none of it reaches as far right as the
    // stub. A picker placed from the stub's rect would start at or beyond it.
    expect(pickerBox!.x, 'the picker starts at or after the rail card').toBeGreaterThanOrEqual(frameBox!.x - 8);
    expect(
      pickerBox!.x + pickerBox!.width,
      'the picker ends within the rail card, well short of the canvas stub',
    ).toBeLessThanOrEqual(frameRight + 8);
    // …and clamped fully on-screen (the rail hugs the viewport bottom).
    expect(pickerBox!.y).toBeGreaterThanOrEqual(0);
    expect(pickerBox!.y + pickerBox!.height).toBeLessThanOrEqual(viewport.height + 1);
    expect(pickerBox!.x + pickerBox!.width).toBeLessThanOrEqual(viewport.width + 1);

    await page.keyboard.press('Escape');
    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('REAR VIEW (Tab): patch OUT of the parked card back jacks → canvas commit', async ({ page }) => {
    // Owner: "the patch from on the back of clip player seems like i can't
    // patch out of those views when i hit tab to flip." Root cause: the
    // rear-view front-inert CSS was .svelte-flow__node-scoped, so a
    // dock-hosted card's live FRONT stayed painted over its back panel and
    // swallowed the jack clicks. Fixed by the .dock-*-sized mirror rules.
    //
    // No pane is open here, so Tab flips the CANVAS — and every parked card
    // with it. (While a pane is open the dock owns the flip key and the canvas
    // stays put; that is `workflow-rear-card.spec.ts`.)
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    // A canvas destination with an audio input (VCA.audio).
    const card = await parkMixmstrs(page, [{ id: 'amp', type: 'vca', position: { x: 420, y: 120 } }]);

    // Tab → rear view; the PARKED card's back panel becomes the live
    // patch surface (jacks visible + clickable).
    await pressFlipKey(page);
    const outJack = card.locator('[data-testid="back-jack"][data-port-id="masterL"][data-direction="output"]');
    await expect(outJack).toBeVisible({ timeout: 5_000 });
    // The jack is VISIBLE but still rotating while the flip keyframe runs, so
    // a click can land off it. Wait for the animation itself, not for a
    // duration.
    await settleFlip(card);

    // Click the parked OUTPUT jack → a pickup begins from the rail card.
    await outJack.click();
    await expect.poll(() => pickupState(page)).toEqual({
      mode: 'pickup',
      source: expect.objectContaining({ nodeId: PARKED, portId: 'masterL' }),
    });

    // Commit on the canvas VCA's back AUDIO jack → the SAME validated edge
    // a front-view patch writes.
    await page
      .locator('.svelte-flow__node[data-id="amp"] [data-testid="back-jack"][data-port-id="audio"][data-direction="input"]')
      .click();
    // MASTER is a stereo pair and VCA.audio is one mono input, so the commit
    // asks which channel first (owner 2026-08-12). Answering is part of the
    // gesture now; the seam under test — a rail-hosted rear jack reaching the
    // canvas commit path at all — is unchanged.
    await answerWidthChooser(page, 'left');
    await expect.poll(() => hasEdge(page, PARKED, 'masterL', 'amp', 'audio'), { timeout: 5_000 }).toBe(true);

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('REAR VIEW (Tab): patch INTO the parked card — pickup from its input back jack, commit on a canvas output', async ({ page }) => {
    // The other direction: grabbing the parked card's INPUT back jack
    // (ch1L) starts a reverse pickup; the commit lands on a canvas
    // card's OUTPUT back jack — the rail card receives the cable.
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    const card = await parkMixmstrs(page, [{ id: 'amp', type: 'vca', position: { x: 420, y: 120 } }]);

    await pressFlipKey(page);
    const inJack = card.locator('[data-testid="back-jack"][data-port-id="ch1L"][data-direction="input"]');
    await expect(inJack).toBeVisible({ timeout: 5_000 });
    await settleFlip(card);

    await inJack.click();
    await expect.poll(() => pickupState(page)).toEqual({
      mode: 'pickup',
      source: expect.objectContaining({ nodeId: PARKED, portId: 'ch1L' }),
    });

    // Commit on the VCA's AUDIO output back jack (audio → audio).
    await page
      .locator('.svelte-flow__node[data-id="amp"] [data-testid="back-jack"][data-port-id="audio"][data-direction="output"]')
      .click();
    // The mirror of the case above: a MONO source into the collapsed CH1 pair,
    // so the chooser asks which side rather than double-patching in silence.
    await answerWidthChooser(page, 'left');
    await expect.poll(() => hasEdge(page, 'amp', 'audio', PARKED, 'ch1L'), { timeout: 5_000 }).toBe(true);

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });
});

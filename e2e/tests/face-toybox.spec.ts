// TOYBOX's v2 face, driven in a real browser — the half no source gate can see.
//
// ⚠ THE FILENAME IS `face-<module>`, NOT `<module>-face`, AND THAT IS LOAD-
// BEARING. `e2e/webgl-heavy-globs.ts` carries `**/toybox-*.spec.ts`, and every
// spec that list matches is EXCLUDED from the sharded PR matrix and run by
// nothing — the lane that used to run them was deleted in 2026-06 (#839). A
// spec named `toybox-face.spec.ts` would therefore be green forever without
// executing once. Checked against that list before writing, not assumed.
//
// E2E_CONTENTION_RENDER — every test here boots TOYBOX's full WebGL console
// under SwiftShader. That token puts this spec in the shard planner's 'render'
// class (scripts/e2e-contention-scan.mjs), so it never shares a shard with the
// render or parity sweeps.
//
// ⚠ WHY THIS FILE EXISTS ALONGSIDE THE TWENTY EXISTING TOYBOX SPECS. Every one
// of those was written against the PRE-PROMOTION surface, which is exactly the
// one promotion does not change — so all twenty stay green and all twenty stop
// saying anything about what a player now meets. This spec boots the shipping
// shell, where that surface is mounted NOWHERE (toybox is in none of
// DOM_SOURCE_LANE_TYPES / CARD_PRODUCER_LANE_TYPES / HEADLESS_MOUNT_LANE_TYPES,
// so there is no `<HeadlessSourceHost>` either), and asserts the console is
// reachable, that it still drives the engine, and that the SCREEN switch
// changes what is painted and not what is produced.
//
// ⚠ THE pageerror GUARD IS NOT CEREMONY. A TypeError inside a `$derived` does
// not surface as a failed assertion — it takes the subtree's render down and
// the symptom lands somewhere else entirely. This console is one component with
// two mounts, so a face-only reactivity bug (the `nodeSnapshot` vs
// `nodeVersion` split) would show up here first and nowhere else.

import { test, expect, type Page, type Locator } from '@playwright/test';
import { spawnPatch, canvasPane, MAIN_CANVAS } from './_helpers';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';

const NODE = 'ftb';

/** Frames the engine must advance for a "the picture is live" claim. Small
 *  enough for a contended SwiftShader shard, large enough that a single stray
 *  frame cannot satisfy it. */
const MIN_FRAMES = 3;
/** Observation window CAP — the FAILURE bound, never the gate. The gate is
 *  accumulated forward progress; the loop exits the moment it has it, so a
 *  healthy run costs ~100 ms and only a genuinely stalled engine spends this. */
const OBSERVE_MS = 8_000;

const laneNode = (nodeId: string) => `${MAIN_CANVAS} .svelte-flow__node[data-id="${nodeId}"]`;

async function boot(page: Page): Promise<void> {
  // Plain /rack — the shipping shell, which is the whole subject of this file.
  await page.goto('/rack?seed=none');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await canvasPane(page).waitFor({ state: 'visible' });
}

/**
 * Open this node's dock full view through the SHIPPED HOOK the EXPAND button
 * calls — the idiom every other dock spec in this directory uses.
 *
 * ⚠ IT USED TO CLICK `shell-open-dock` ON THE LANE TILE, AND THAT LOST THE
 * RUNNER LOTTERY. MEASURED: 15/15 locally, then ALL FIVE tests in this file
 * failed on CI shard 1/12, every one at `waiting for … shell-open-dock … to be
 * visible, enabled and stable`. Bounding the click (which the previous commit
 * did) was right and not sufficient — it turned an invisible 180 s hang into a
 * fast, legible failure, and then the failure simply repeated: the tile button
 * is not reliably actionable under twelve parallel shards.
 *
 * `cartesian-face.spec.ts` records the same lesson from the other direction
 * ("`gotoWorkflow` + `spawnPatch` + `__openDockFullView` is what every other
 * dock spec in this directory uses, is CI-validated at these budgets"), and
 * `layers-survive-card-collapse.spec.ts` — the one toybox-adjacent spec that
 * has been green on CI throughout — uses the hook too. Clicking the lane was
 * never the subject of any test here; reaching the console is.
 */
async function openDock(page: Page, nodeId: string): Promise<Locator> {
  await expect(page.locator(`${laneNode(nodeId)} [data-testid="module-shell"]`)).toBeVisible({
    timeout: BOOT_MS,
  });
  await page.waitForFunction(
    () =>
      typeof (globalThis as unknown as { __openDockFullView?: unknown }).__openDockFullView ===
      'function',
    undefined,
    { timeout: BOOT_MS },
  );
  await page.evaluate(
    (id) =>
      (globalThis as unknown as { __openDockFullView: (i: string) => void }).__openDockFullView(id),
    nodeId,
  );
  const pane = page.locator(`[data-testid="dock-full-view"][data-fullview-node="${nodeId}"]`);
  await expect(pane).toBeVisible({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS });
  return pane.locator(
    `[data-testid="module-shell"][data-shell-tier="dock"][data-shell-node="${nodeId}"]`,
  );
}

/**
 * Frames the VIDEO ENGINE has drawn for this node.
 *
 * ⚠ THE ENGINE, NOT A CANVAS, and the distinction is the whole point of the
 * SCREEN leg below. A canvas sample cannot tell "the module stopped rendering"
 * from "the module is still rendering and nobody is painting a copy" — which
 * are the two possible meanings of SCREEN OFF and the only thing worth
 * measuring about it.
 */
async function framesDrawn(page: Page, nodeId: string): Promise<number> {
  return await page.evaluate((id) => {
    const w = globalThis as unknown as {
      __engine?: () => { getDomain: (d: string) => { framesDrawnFor: (i: string) => number } };
    };
    try {
      return w.__engine?.().getDomain('video').framesDrawnFor(id) ?? -1;
    } catch {
      return -1;
    }
  }, nodeId);
}

/**
 * Accumulate FORWARD engine progress over `ms`, sampled IN-PAGE across real
 * animation frames. A running accumulator rather than a start/end delta, so a
 * loop the page never scheduled is distinguishable from an engine that
 * genuinely did not advance.
 *
 * ⚠ THE SAMPLE COUNT IS AN INSTRUMENT CHECK, NOT THE SUBJECT, and the first CI
 * run of this spec is why that is spelled out. The floor was `samples > 5` and
 * BOTH legs failed on a contended SwiftShader shard with "the in-page
 * accumulator actually ran" — the loop HAD run, just at a handful of rAFs in
 * 3 s, because the same main thread was rendering the composite.
 *
 * The measurement does not need many samples: `advanced` accumulates the
 * DIFFERENCE in `framesDrawnFor` between consecutive reads, and the engine's
 * counter moves on the engine's own loop rather than on this sampler's. Two
 * samples that straddle the window capture exactly as many engine frames as
 * two hundred. So the floor asks only what it is for — did this loop tick at
 * all, and did the window really elapse — and the ENGINE progress stays the
 * assertion. Raising a timeout or re-running would have hidden a real
 * distinction behind a slower machine.
 */
async function measureFrames(page: Page, nodeId: string, ms: number, target = MIN_FRAMES) {
  return await page.evaluate(
    async ({ id, windowMs, want }) => {
      const w = globalThis as unknown as {
        __engine?: () => { getDomain: (d: string) => { framesDrawnFor: (i: string) => number } };
      };
      const readNow = (): number => {
        try {
          return w.__engine?.().getDomain('video').framesDrawnFor(id) ?? -1;
        } catch {
          return -1;
        }
      };
      const startMs = performance.now();
      let last = readNow();
      let advanced = 0;
      let samples = 0;
      await new Promise<void>((resolve) => {
        const tick = () => {
          const now = readNow();
          if (now > last) advanced += now - last;
          last = now;
          samples += 1;
          // ⚠ EXIT ON THE ANSWER, not on the clock. Holding the full window
          // would keep this loop on the same main thread the composite renders
          // on for no extra information — the poll starving its own subject.
          // Two samples is the floor for observing any delta at all.
          if (advanced >= want && samples >= 2) {
            resolve();
            return;
          }
          if (performance.now() - startMs >= windowMs) {
            resolve();
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      return { advanced, samples, elapsedMs: performance.now() - startMs, last };
    },
    { id: nodeId, windowMs: ms, want: target },
  );
}

/**
 * How many nodes this node's combine graph holds, read off the live patch.
 *
 * ⚠ ZERO IS A REAL ANSWER, NOT AN ERROR, AND IT IS THE ANSWER A FRESH NODE
 * GIVES. `node.data.combine` is written LAZILY: the editor RENDERS from a
 * derived default (four L-sources wired to an OUT sink) and nothing is
 * persisted until the first EDIT. Measured on this tree: 0 at spawn, 0 with the
 * COMBINE GRAPH tab open and the five default boxes on screen, and 6 one ADD
 * later. So this returns 0 rather than a sentinel — an absent key and an empty
 * graph are the same fact — and the SURFACE count below is what says the
 * default rendered, while THIS is what says the edit reached the Y.Doc.
 */
async function combineNodeCount(page: Page, nodeId: string): Promise<number> {
  return await page.evaluate((id) => {
    const w = globalThis as unknown as {
      __patch?: { nodes: Record<string, { data?: { combine?: { nodes?: unknown[] } } }> };
    };
    return w.__patch?.nodes?.[id]?.data?.combine?.nodes?.length ?? 0;
  }, nodeId);
}

/**
 * Click a control INSIDE the faceplate body.
 *
 * ⚠ ASSERT VISIBLE, THEN DISPATCH — and the split is the point. Playwright's
 * actionability wait also requires STABLE (an unchanged box across two
 * consecutive animation frames), and this body is never perfectly still: the
 * screen blits every frame and six CV scopes repaint beside a pane that can
 * gain and lose a scrollbar. MEASURED on CI shard 1/12: after the dock-open fix
 * landed, the failures moved INSIDE the body — `toybox-preset-save` and
 * `toybox-face-tab-combine` each timed out "waiting for element to be visible,
 * enabled and stable", twice, on a surface that is demonstrably rendered.
 *
 * The `scrollbar-gutter: stable` this PR adds to `.tb-pane` removes the layout
 * source of that jitter; this removes the DEPENDENCE on perfect stillness,
 * which a live video console cannot honestly promise. Visibility is still
 * asserted — the control must really be on screen — and it is the idiom
 * `layers-survive-card-collapse.spec.ts` already uses for toybox controls on
 * this same console.
 */
async function clickInBody(scope: Locator, testid: string): Promise<void> {
  const el = scope.getByTestId(testid);
  await expect(el, `${testid} must be on screen before it is clicked`).toBeVisible({
    timeout: 15_000,
  });
  await el.dispatchEvent('click');
}

test.describe('TOYBOX face — the console survives the promotion that deletes its card', () => {
  test.beforeEach(({ page }) => {
    page.on('pageerror', (err) => {
      throw new Error(`uncaught page error during a toybox face test: ${err.message}`);
    });
  });

  test('the CARD is mounted NOWHERE and the console is reachable anyway @video', async ({ page }) => {
    test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS * 2);
    await boot(page);
    await spawnPatch(page, [{ id: NODE, type: 'toybox', domain: 'video' }], [], {
      mountTimeout: BOOT_MS,
    });

    const dock = await openDock(page, NODE);
    const body = dock.getByTestId('toybox-face-body');
    await expect(body).toBeVisible({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS });

    // ⚠ THE LEG THAT MAKES THE REST MEAN SOMETHING. toybox is in none of the
    // card-keeping sets, so promotion leaves NO mount of the legacy card
    // anywhere in the document — not in the lane, not in the dock rail, and not
    // off-screen in a headless host. If this ever counts 1, the module is being
    // rescued by a card and none of the assertions below are about the face.
    await expect(page.locator('[data-testid="toybox-card"]')).toHaveCount(0);

    // The console's own zones, each addressed by the testid the card used, so a
    // silent rename is a failure rather than a green skip.
    await expect(body.getByTestId('toybox-face-canvas')).toBeVisible();
    await expect(body.getByTestId('toybox-face-layer-band')).toBeVisible();
    await expect(body.getByTestId('toybox-layer-tabs')).toBeVisible();
    await expect(body.getByTestId('toybox-kind-select')).toBeVisible();

    // ⚠ AND NO `control-*` TESTID ANYWHERE ON THE PLATE. `toyboxDef.params` is
    // `[]`, and faces-parity asserts exact multiset equality against it — this
    // is the same identity, checked here too because a regression to Knob's
    // default testid would otherwise surface as twenty confusing "unbacked
    // extra control" lines in a registry-wide sweep.
    await expect(dock.locator('[data-testid^="control-"]')).toHaveCount(0);
    // The knobs are still THERE, and still MIDI-assignable — the override
    // changed the name, not the binding.
    await expect(dock.locator('[data-testid^="toybox-dial-"]').first()).toBeVisible();
  });

  test('the three tabs reach the three sections, and cv-mod is where it opens @video', async ({ page }) => {
    test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS * 2);
    await boot(page);
    await spawnPatch(page, [{ id: NODE, type: 'toybox', domain: 'video' }], [], {
      mountTimeout: BOOT_MS,
    });
    const dock = await openDock(page, NODE);
    const body = dock.getByTestId('toybox-face-body');
    await expect(body).toBeVisible({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS });

    // Opens on CV-MOD — the performance tab.
    await expect(body.getByTestId('toybox-face-tab-cv')).toHaveAttribute('aria-selected', 'true');
    await expect(body.getByTestId('toybox-cv-rows')).toBeVisible();
    // All SIX rows. A screenshot showing four is a crop; the source loops
    // CV_PORT_IDS, and this is the leg that says so.
    for (const cv of ['cv1', 'cv2', 'cv3', 'cv4', 'cv5', 'cv6']) {
      await expect(body.getByTestId(`toybox-cv-row-${cv}`)).toBeVisible();
    }

    // COMBINE GRAPH — the editor whole, not a summary of it.
    await clickInBody(body, 'toybox-face-tab-combine');
    await expect(body.getByTestId('toybox-graph-svg')).toBeVisible();
    await expect(body.getByTestId('toybox-add-row')).toBeVisible();
    // The full 17-kind ADD roster, spot-checked at both ends so a truncated
    // loop is visible.
    await expect(body.getByTestId('toybox-add-fade')).toBeVisible();
    await expect(body.getByTestId('toybox-add-datamosh')).toBeVisible();
    await expect(body.getByTestId('toybox-cv-rows')).toHaveCount(0);

    // PRESETS — including the typed-entry field, which is the affordance the
    // migration inventory's typed-entry leg is about.
    await clickInBody(body, 'toybox-face-tab-presets');
    await expect(body.getByTestId('toybox-preset-select')).toBeVisible();
    await expect(body.getByTestId('toybox-randomize')).toBeVisible();
    // Bounded, for the reason `openDock` states: an unbounded click on a
    // not-yet-actionable control spends the TEST budget rather than failing.
    await clickInBody(body, 'toybox-preset-save');
    await expect(body.getByTestId('toybox-preset-name-input')).toBeVisible({ timeout: 10_000 });
    await clickInBody(body, 'toybox-preset-save-cancel');

    // The LAYER band is persistent across all three — every tab references
    // layers and none owns them, so it must never be the thing that went away.
    await expect(body.getByTestId('toybox-face-layer-band')).toBeVisible();
  });

  test('the face DRIVES the module — an op node added here reaches the graph and the engine @video', async ({ page }) => {
    test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS * 2);
    await boot(page);
    await spawnPatch(page, [{ id: NODE, type: 'toybox', domain: 'video' }], [], {
      mountTimeout: BOOT_MS,
    });
    const dock = await openDock(page, NODE);
    const body = dock.getByTestId('toybox-face-body');
    await expect(body).toBeVisible({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS });

    // The output is LIVE before anything is touched — the module renders from
    // node.data with no gesture, which is what makes the next assertion a
    // statement about the EDIT rather than about the mount.
    const before = await measureFrames(page, NODE, OBSERVE_MS);
    expect(
      before.samples,
      `the in-page accumulator never ticked (${before.samples} samples over `
        + `${Math.round(before.elapsedMs)} ms) — every number below is meaningless`,
    ).toBeGreaterThanOrEqual(2);
    expect(
      before.advanced,
      `the engine drew ${before.advanced} frames for ${NODE} over ${before.samples} samples / `
        + `${Math.round(before.elapsedMs)} ms — the face is mounted but the node is not being pulled`,
    ).toBeGreaterThanOrEqual(MIN_FRAMES);

    // ⚠ TEST THE EFFECT, NOT THAT A BUTTON EXISTS. The combine graph is the
    // deepest thing on this surface and the one a summary-shaped migration
    // would have flattened; adding an op through the FACE must reach the same
    // Y.Doc the card writes.
    await clickInBody(body, 'toybox-face-tab-combine');
    await expect(body.getByTestId('toybox-graph-svg')).toBeVisible();

    // The DEFAULT graph is on the surface before an ADD means anything — four
    // L-sources and an OUT sink, rendered from the derived default that a fresh
    // node has instead of a persisted one.
    // ⚠ THE `:not()` IS NOT NOISE — a locked node's badge is
    // `toybox-gnode-lock-<id>`, which a bare prefix match counts as a node.
    const boxes = body.locator(
      '[data-testid^="toybox-gnode-"]:not([data-testid^="toybox-gnode-lock-"])',
    );
    const boxesBefore = await boxes.count();
    expect(boxesBefore, 'the default combine graph painted no nodes at all').toBeGreaterThan(0);
    // …and it is genuinely UNPERSISTED at this point, which is what makes the
    // next assertion a statement about the EDIT rather than about the mount.
    expect(await combineNodeCount(page, NODE)).toBe(0);

    await clickInBody(body, 'toybox-add-lumakey');

    // ⚠ THE EFFECT, IN THE GRAPH. A click that only added a box would leave a
    // patch that reloads without it and a rack-mate who never sees it.
    await expect
      .poll(() => combineNodeCount(page, NODE), {
        timeout: SLOW_BOOT_TEST_TIMEOUT_MS,
        message: 'ADD LUMAKEY on the faceplate never reached node.data.combine',
      })
      .toBe(boxesBefore + 1);

    // …and on the surface, so the editor is really an editor.
    await expect(boxes).toHaveCount(boxesBefore + 1);
  });

  test('SCREEN OFF reclaims the space and is NOT a pause @video', async ({ page }) => {
    test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS * 2);
    await boot(page);
    await spawnPatch(page, [{ id: NODE, type: 'toybox', domain: 'video' }], [], {
      mountTimeout: BOOT_MS,
    });
    const dock = await openDock(page, NODE);
    const body = dock.getByTestId('toybox-face-body');
    await expect(body).toBeVisible({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS });

    const toggle = body.getByTestId('toybox-face-screen-toggle');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(body.getByTestId('toybox-face-canvas')).toBeVisible();

    // Turn it OFF. The picture is REMOVED — not hidden — so the space is
    // reclaimed, which is the whole point of the switch.
    await clickInBody(body, 'toybox-face-screen-toggle');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(body.getByTestId('toybox-face-canvas')).toHaveCount(0);

    // ⚠ AND THE ENGINE KEEPS GOING — the END-TO-END form of the fleet ruling.
    // It measures the ENGINE rather than a canvas precisely because a canvas
    // cannot tell "the module stopped rendering" from "the module is rendering
    // and nobody is painting a copy", which are the two possible meanings of
    // SCREEN OFF and the whole question.
    //
    // ⚠ WHAT THIS LEG CANNOT ISOLATE, MEASURED RATHER THAN ASSUMED, because a
    // reader will otherwise take it for more than it is. It does NOT prove that
    // the BODY is what keeps the node alive. With the dock open the LANE TILE's
    // `VideoTileThumb` is still on screen and still blitting, and
    // `blitOutputForPreview` renews `watchedAt` as a side effect of painting —
    // so the tile alone is enough to keep `isPullRoot` true. Two positive
    // controls were run on this branch and BOTH stayed green: deleting the
    // console's `renewWatchMark()` call, and making SCREEN OFF `return` out of
    // the whole rAF loop. The claim this leg does support — the composite is
    // still advancing while the picture is put away — is exactly the ruling's
    // own wording, and it is worth holding.
    //
    // The body-owned half is pinned where it CAN be seen: `toybox-face-model
    // .test.ts` asserts `renewWatchMark()` exists and runs BEFORE the screen
    // gate on the face path. Isolating it in a browser would need the lane
    // tile's contribution removed, and the only mechanism that survives that is
    // a RENDER LEASE (`isPullRoot` honours a lease ahead of both the mark and
    // card visibility) — a design change no sibling face has made for this
    // purpose, and not one to smuggle into a promotion.
    const off = await measureFrames(page, NODE, OBSERVE_MS);
    expect(
      off.samples,
      `the in-page accumulator never ticked (${off.samples} samples over `
        + `${Math.round(off.elapsedMs)} ms) — every number below is meaningless`,
    ).toBeGreaterThanOrEqual(2);
    expect(
      off.advanced,
      `SCREEN OFF stopped the engine: ${off.advanced} frames over ${off.samples} samples / `
        + `${Math.round(off.elapsedMs)} ms. The node left the pull set while its picture was `
        + 'put away, so every history op (FEEDBACK / FRAMEDELAY / EXQUISITE / DATAMOSH) froze '
        + 'and every module downstream of `out` is now sampling a stale frame. Start at '
        + 'renewWatchMark in ToyboxConsole.svelte and at the lane tile\'s own blit.',
    ).toBeGreaterThanOrEqual(MIN_FRAMES);

    // The console below is fully operable with the screen off — building a
    // patch blind on a projector is the normal show posture.
    await expect(body.getByTestId('toybox-face-layer-band')).toBeVisible();
    await clickInBody(body, 'toybox-face-tab-combine');
    await expect(body.getByTestId('toybox-graph-svg')).toBeVisible();

    // And it comes back.
    await clickInBody(body, 'toybox-face-screen-toggle');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(body.getByTestId('toybox-face-canvas')).toBeVisible();
  });

  // ⚠ ITS OWN TEST, AND THAT IS A CI FINDING RATHER THAN TIDINESS. This leg
  // used to sit at the tail of the SCREEN test, after TWO frame-observation
  // windows had already run — so a dock CLOSE and RE-OPEN, the slowest gesture
  // in this file, was spending what was left of one 180 s budget. It timed out
  // hard on shard 1/12. Split, it gets a whole budget for one claim, and the
  // claim is sharper for standing alone.
  test('the SCREEN state is on the NODE — it survives the dock closing @video', async ({ page }) => {
    test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS * 2);
    await boot(page);
    await spawnPatch(page, [{ id: NODE, type: 'toybox', domain: 'video' }], [], {
      mountTimeout: BOOT_MS,
    });
    const dock = await openDock(page, NODE);
    const body = dock.getByTestId('toybox-face-body');
    await expect(body).toBeVisible({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS });

    // Switch it OFF, then throw the whole surface away.
    await clickInBody(body, 'toybox-face-screen-toggle');
    await expect(body.getByTestId('toybox-face-screen-toggle')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dock-full-view')).toHaveCount(0);

    // ⚠ THE GRAPH IS THE FIRST WITNESS. A `$state` in the body would be gone
    // now; `node.data.previewCollapsed` is what makes the answer survive the
    // component (#1531 / #1574 / #1583), and reading it costs no remount.
    expect(
      await page.evaluate((id) => {
        const w = globalThis as unknown as {
          __patch?: { nodes: Record<string, { data?: { previewCollapsed?: boolean } }> };
        };
        return w.__patch?.nodes?.[id]?.data?.previewCollapsed ?? null;
      }, NODE),
      'previewCollapsed must live on the NODE, not in the component that just unmounted',
    ).toBe(true);

    // …and the second witness: a fresh body READS it back rather than
    // defaulting to ON.
    const reopened = await openDock(page, NODE);
    await expect(reopened.getByTestId('toybox-face-screen-toggle')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    // The engine never stopped across any of it.
    expect(await framesDrawn(page, NODE)).toBeGreaterThan(0);
  });
});

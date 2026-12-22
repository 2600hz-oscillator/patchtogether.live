// THE MIXER ON `m` AND ELECTRA CONTROL ON `e` ARE ORDINARY DOCK PANES, AND
// NOTHING THE OLD TRAY LET A PLAYER DO WAS LOST ON THE WAY.
//
// ── WHAT CHANGED, AND WHO ASKED ────────────────────────────────────────────
//
// Owner, 2026-12-21: *"M for mixmstrs doesn't match other modules -- it seems
// like mixmsttrs is its own special citizen. it should just open as a dock
// module like anything else does -- and we should keep the scaling option for
// mixmisters -- but could we also apply that to ALL modules in the dock, and
// also get rid of our limit of 2 modules open in dock at once?"* Ruling 4 on
// the design page moved Electra Control (`e`) the same way.
//
// This file used to drive the PINNED TRAY — a second kind of bottom occupant
// (`dock-zone-bottom`, `DockCardHost`, `<ModuleShell view='drawer'>`) that only
// `m` and `e` opened (#1739, and its hard requirement: *"functional parity and
// no degradation"*). The tray is gone. Every test below is the SAME node, the
// SAME key and the SAME port ids the owner's ES-9 send/return rack uses,
// re-pointed at the pane — so each one is a line of the tray → pane
// inventory, and a thing the tray did that the pane cannot do goes red here.
//
// ── THE TRAY → PANE INVENTORY (what a player could do, and where it is now) ─
//
//   every control + every band  → the pane's front, one scrolling column
//   zoom (− 100% +, the wheel)  → the pane's title bar, and now EVERY pane's
//                                 (the number shows; − and + come out when it
//                                 is pointed at)
//   close (✕), Esc, the key     → the pane's ✕ (that pane only), Esc (all), the key
//   the dock height button      → ONE button above the row's top-right corner
//   the front jack rail + menu  → the rear card (Tab): every jack is a hole
//   the back jacks (Tab)        → the same rear card; commits to a canvas
//                                 module go through that module's patch menu,
//                                 because Tab turns the PANES round and leaves
//                                 the canvas facing forward while one is open
//   "show L and R jacks"        → right-click a stereo hole on the rear card
//   the drag-to-resize grabber  → NOT carried over (the height button remains)
//
// ── THE PARITY ASSERTIONS ARE DERIVED, NEVER TYPED ────────────────────────
//
// "The face renders here" is asserted by comparing the pane against a PARKED
// card of the same module type (the other host a faceplate has): identical
// `control-<paramId>` set, identical band id set, both directions. "Every jack
// is reachable" is asserted against the live def's own port lists
// (`__moduleSpecs`). No control count, band count, port count or width appears
// in this file.
//
// ── WHAT THIS SPEC STRUCTURALLY CANNOT SEE ────────────────────────────────
//
//   * PIXELS. The pane's look is the VRT lane's job (`face-*-dock` scenes).
//   * ZOOM CORRECTNESS OF EVERY SURFACE. This file proves the mixer's pane
//     zooms and that a control still works; `dock-pane-zoom.spec.ts` drags
//     and clicks custom surfaces at 75% and 125%.
//   * The three affordances the promoted FACE has never carried on any surface
//     — the SECTIONED drill-down menu, in-card rename, and the card's compact
//     toggle. Measured and filed as #1762, not silently absorbed.

// ── ATTEST: THIS FILE COSTS NOTHING, AND THAT WAS MEASURED, NOT ASSUMED ────
//
// "adding an e2e spec moves the collab hash" was the folk rule, it was wrong,
// and as of 2026-08-17 there is no collab hash at all — `collab-attest` was
// deleted with the rest of the non-gating CI lanes. The measurement is kept
// because the SHAPE recurs: that attest put only FOUR named files from
// `e2e/tests/` in its basis wholesale (`_collab-helpers.ts`, `_helpers.ts`,
// `_drivers.ts`, `_registry.ts`) and every other spec entered by TAG, so most
// specs were never in it. Verified rather than reasoned, at the time, with
// `task collab:attest:check` + `task webgl:attest:check`. Only the WebGL attest
// remains; `task webgl:attest:check` still answers the question for it.
//
// ⚠ AND THE TAG TEST IS A GREP OVER THE WHOLE FILE, COMMENTS INCLUDED. An
// earlier draft of this very comment spelled the tag in its at-sign form to
// explain the rule, which enrolled the spec in the basis and moved the hash
// from bb867526… to a4dd1f78… — a prose edit buying a re-attest. Name the tags
// in prose only in the bare form, as here (collab / capacity).

import { test, expect, type Page } from '@playwright/test';
import { readPaneScrollUndo, revealInPane, spawnPatch, watchPaneScrollUndo } from './_helpers';
import { pressFlipKey } from './_flip-key';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';

// Per-test budget scaled on CI (#1904). Two tests here recovered `timedOut ->
// passed` flakes on the same SHA across the 31-run window to 2026-08-19,
// against the flat 30 s default — and they timed out on DIFFERENT subjects
// (`dock-height`, and a `boundingBox` on a `dock-zone-bottom` the log shows
// had ALREADY "resolved to visible"). A wait that times out on an element it
// has already found is not waiting for that element; the test ran out of
// budget. A bound, not an assertion: see ../_helpers/boot-budget.ts.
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

/** The shipping shell. That is the whole point of the file. */
async function gotoWorkflow(page: Page): Promise<void> {
  await page.goto('/rack');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
}

async function waitForPin(page: Page, id: string): Promise<void> {
  await page.waitForFunction(
    (pid) => {
      const w = globalThis as unknown as {
        __patch?: { nodes: Record<string, { data?: { pinned?: boolean } } | undefined> };
      };
      return w.__patch?.nodes[pid]?.data?.pinned === true;
    },
    id,
    { timeout: 10_000 },
  );
}

const MIX = 'pinned-mixmstrs';

/** A pane of the bottom dock, by the node it shows. */
function paneOf(page: Page, nodeId: string) {
  return page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${nodeId}"]`);
}

/** Give the canvas keyboard focus without touching a module.
 *
 *  Focus ritual only — but (500,380) stopped being empty pane when the
 *  reserved output slots repacked the purple zone: it became SYNESTHESIA's
 *  patch-trigger, and the click silently opened a PatchPanel that then sat
 *  over the dock's own controls (#1767 timed out on exactly that). (500,560)
 *  is BELOW the video-zone tile row in both worlds. */
async function focusCanvas(page: Page): Promise<void> {
  await page.locator('.svelte-flow__pane:visible').first().click({ position: { x: 500, y: 560 } });
}

/** Press a pinned module's dock key and return its PANE. Asserts the tray this
 *  key used to open is not what came up — the whole subject of the file. */
async function openPinnedPane(page: Page, key: 'm' | 'e', nodeId: string) {
  await focusCanvas(page);
  await page.keyboard.press(key);
  const pane = paneOf(page, nodeId);
  await expect(pane, `\`${key}\` opens ${nodeId} as a dock pane`).toBeVisible();
  // `.dock-card` is the parked-card host (DockCardHost) the tray used; a pane
  // carries `data-dock-card` too (it is the cable anchor), so the CLASS is what
  // tells the two hosts apart.
  await expect(
    page.locator(`.dock-card[data-dock-card="${nodeId}"]`),
    'the pinned tray host must not exist — the key opens an ordinary pane',
  ).toHaveCount(0);
  await expect(page.getByTestId('dock-zone-bottom'), 'nor the bottom rail it sat in').toHaveCount(0);
  await expect(pane.locator('[data-testid="module-shell"]')).toBeVisible();
  return pane;
}

/** Open the pinned MIXMSTRS pane via the M key; return the pane. */
function openMixerPane(page: Page) {
  return openPinnedPane(page, 'm', MIX);
}

/** The live def's port lists (`__moduleSpecs`), so "every jack" is never typed. */
async function portsOf(page: Page, type: string): Promise<{ inputs: string[]; outputs: string[] }> {
  return page.evaluate((t) => {
    const w = window as unknown as {
      __moduleSpecs: Array<{ type: string; inputs: { id: string }[]; outputs: { id: string }[] }>;
    };
    const spec = w.__moduleSpecs.find((s) => s.type === t);
    if (!spec) throw new Error(`no module spec for ${t}`);
    return { inputs: spec.inputs.map((p) => p.id), outputs: spec.outputs.map((p) => p.id) };
  }, type);
}

/**
 * Settle the rear-view flip WITHOUT a wall-clock wait.
 *
 * `card-back-flip-in` is a 360 ms CSS keyframe the app itself defines, and the
 * shipped legacy specs pause 450 ms for it. `getAnimations({subtree:true})`
 * waits for the ACTUAL animation objects to finish, so this is renderer- and
 * machine-independent and needs no budget: on a fast machine it resolves in one
 * animation frame, on a loaded one it resolves when the paint really settled.
 */
async function settleFlip(card: ReturnType<Page['locator']>): Promise<void> {
  await card.evaluate(async (el: Element) => {
    await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined)));
  });
}

/** The `control-<paramId>` testids and `face-page` band ids under a root. */
async function faceInventory(root: ReturnType<Page['locator']>) {
  return root.evaluate((el: Element) => ({
    controls: [...el.querySelectorAll('[data-testid^="control-"]')]
      .map((n) => n.getAttribute('data-testid') ?? '')
      .sort(),
    bands: [...el.querySelectorAll('[data-testid="face-page"]')]
      .map((n) => n.getAttribute('data-face-page') ?? '')
      .sort(),
    hiddenBands: [...el.querySelectorAll('[data-testid="face-page"][hidden]')]
      .map((n) => n.getAttribute('data-face-page') ?? '')
      .sort(),
  }));
}

/** The connectDragState pickup snapshot (dev hook) — verbatim from
 *  `workflow-dock.spec.ts`, so the two surfaces read the same instrument. */
async function pickupState(page: Page) {
  return page.evaluate(() => {
    const w = globalThis as unknown as {
      __connectDragState?: { mode: string; pickupSource: { nodeId: string; portId: string } | null };
    };
    const s = w.__connectDragState;
    return s ? { mode: s.mode, source: s.pickupSource } : null;
  });
}

/** A node's stored param value (`null` when it is still on the def default). */
function readParam(page: Page, nodeId: string, pid: string): Promise<number | null> {
  return page.evaluate(
    ({ nodeId, pid }) => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { params?: Record<string, number> } | undefined> };
      };
      return w.__patch.nodes[nodeId]?.params?.[pid] ?? null;
    },
    { nodeId, pid },
  );
}

/** Does an edge `src.srcPort → dst.dstPort` exist in the live patch? */
async function hasEdge(page: Page, src: string, srcPort: string, dst: string, dstPort: string) {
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

/** Answer the WIDTH CHOOSER a stereo/mono commit raises. Asserted VISIBLE
 *  first, so a caller that keeps this line after the dialog stops appearing
 *  goes red instead of silently clicking nothing. */
async function answerWidthChooser(page: Page, mode: 'left' | 'right' | 'both'): Promise<void> {
  const chooser = page.getByTestId('stereo-drop-choice');
  await expect(chooser, 'a width-mismatched commit must ask which channel').toBeVisible();
  await chooser.locator(`[data-testid="stereo-drop-choice-option"][data-mode="${mode}"]`).click();
  await expect(chooser).toHaveCount(0);
}

test.describe('workflow · `m` opens the mixer as an ordinary dock pane', () => {
  test('the pane mounts the FACE, and its control/band inventory EQUALS a parked card of the same module', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    await waitForPin(page, MIX);
    // A SECOND mixer, for the other host: a pinned module cannot be parked, so
    // the comparison subject is an ordinary instance of the same type.
    await spawnPatch(page, [{ id: 'mix2', type: 'mixmstrs', position: { x: 300, y: 200 } }]);
    await waitForPin(page, MIX); // spawnPatch wiped; ensure re-spawned
    const pane = await openMixerPane(page);

    // ── THE FACE IS ACTUALLY HERE, IN THE SAME HOST EVERY OTHER MODULE USES ─
    const shell = pane.locator('[data-testid="module-shell"]');
    await expect(shell).toHaveAttribute('data-shell-type', 'mixmstrs');
    // `dock-full`, the pane's view — NOT `drawer`, which was the tray's and is
    // now only a parked card's. This one attribute is "not a special citizen".
    await expect(shell).toHaveAttribute('data-shell-view', 'dock-full');
    await expect(shell).toHaveAttribute('data-shell-tier', 'dock');
    await expect(pane.getByTestId('dock-full-view')).toHaveAttribute('data-fullview-node', MIX);
    // The face's own furniture, by its own testids — not "something painted".
    await expect(pane.getByTestId('face-pages')).toBeVisible();
    await expect(pane.getByTestId('face-hero')).toBeVisible();
    await expect(
      pane.getByTestId('face-hero').locator('[data-testid="control-master_volume"]'),
      'the hero still promotes the master throw',
    ).toHaveCount(1);

    const paneFace = await faceInventory(pane);
    expect(paneFace.controls.length, 'the pane face must render control cells at all').toBeGreaterThan(0);
    expect(paneFace.bands.length, 'the pane face must render section bands at all').toBeGreaterThan(0);
    // NO BAND MAY BE UNREACHABLE. The tray showed every band in one column. A
    // pane may put bands behind tabs — then each hidden band needs its tab, or
    // moving the mixer here would have hidden controls with no way to them.
    for (const band of paneFace.hiddenBands) {
      await expect(
        pane.getByTestId(`faceplate-tab-${band}`),
        `band '${band}' is hidden, so it must have a tab that shows it`,
      ).toBeVisible();
    }

    // ── DERIVED PARITY: a PARKED mixer (the rail host), same inventory ───
    // The strongest available statement that the pane lost no control: if the
    // two hosts ever disagree about a single control or band, this is red —
    // in either direction. It carries no number.
    await page.evaluate(() => {
      (globalThis as unknown as { __dock: { dock: (id: string, zone: string) => void } }).__dock.dock(
        'mix2',
        'top',
      );
    });
    const parked = page.locator('.dock-card[data-dock-card="mix2"]');
    await expect(parked.locator('[data-testid="module-shell"]')).toHaveAttribute('data-shell-view', 'drawer');
    const parkedFace = await faceInventory(parked);
    expect(paneFace.controls, 'pane vs parked-card control cells').toEqual(parkedFace.controls);
    expect(paneFace.bands, 'pane vs parked-card section bands').toEqual(parkedFace.bands);

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('every tray AFFORDANCE has a home in the pane: every jack, the zoom ladder, the three ways to close', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    await waitForPin(page, MIX);
    const pane = await openMixerPane(page);

    // ── HOST CHROME: the zoom and the ✕ in the TITLE BAR; no undock (a
    //    pinned module has no canvas card to go back to); and none of the
    //    tray's own furniture. The zoom shows as its number alone; pointing at
    //    the number brings out − and + (owner ruling 2026-12-21: a compact %
    //    button, so the title bar makes no pane wider).
    const bar = pane.getByTestId('faceplate-win-ctrls');
    await expect(pane.getByTestId('dock-zoom-reset')).toBeVisible();
    await expect(pane.getByTestId('dock-zoom-in'), '+ is put away until the number is pointed at').toBeHidden();
    await pane.getByTestId('dock-zoom-reset').hover();
    await expect(pane.getByTestId('dock-zoom-out')).toBeVisible();
    await expect(pane.getByTestId('dock-zoom-in')).toBeVisible();
    await expect(bar.getByTestId('faceplate-close')).toBeVisible();
    await expect(pane.getByTestId('faceplate-undock')).toHaveCount(0);
    await expect(page.getByTestId('dock-zone-bottom'), 'the parked-cards rail is not the mixer').toHaveCount(0);
    await expect(page.getByTestId('dock-close'), 'the tray\'s own close button is gone').toHaveCount(0);

    // ZOOM ACTUALLY ZOOMS. Not "the button exists": the drawn face must GROW,
    // and by the ratio the store stepped. Measured in CSS px on the face.
    const view = pane.getByTestId('dock-full-view');
    const face = pane.locator('[data-testid="module-shell"]');
    await expect(view).toHaveAttribute('data-dock-scale', '1');
    const before = (await face.boundingBox())!;
    expect(before.width, 'the face must have a real measured width in CSS px').toBeGreaterThan(0);
    await pane.getByTestId('dock-zoom-reset').hover();
    await expect(pane.getByTestId('dock-zoom-in')).toBeVisible();
    await pane.getByTestId('dock-zoom-in').click();
    await expect.poll(async () => Number(await view.getAttribute('data-dock-scale'))).toBeGreaterThan(1);
    const scaleAfter = Number(await view.getAttribute('data-dock-scale'));
    await expect
      .poll(async () => ((await face.boundingBox())?.width ?? 0) / before.width, {
        message: 'the face is drawn at the zoom the title bar shows',
      })
      .toBeCloseTo(scaleAfter, 1);
    await expect(pane.getByTestId('dock-zoom-reset')).toHaveText(`${Math.round(scaleAfter * 100)}%`);
    // THE TITLE BAR DOES NOT ZOOM — its buttons stay the size you can hit.
    const closeAt = async () => (await bar.getByTestId('faceplate-close').boundingBox())!.height;
    const zoomedClose = await closeAt();
    // …and the reset pill puts the face back.
    await pane.getByTestId('dock-zoom-reset').click();
    await expect(view).toHaveAttribute('data-dock-scale', '1');
    await expect
      .poll(async () => Math.round(((await face.boundingBox())?.width ?? 0) - before.width))
      .toBe(0);
    expect(await closeAt(), 'the close button is the same size at 100% and zoomed').toBeCloseTo(zoomedClose, 1);

    // ── PATCH SURFACE: Tab turns the pane round, and EVERY jack the mixer
    //    declares is a hole on its rear card. The tray reached them through a
    //    front jack rail plus back jacks; the pane has one field for all of them.
    await pressFlipKey(page);
    const rear = pane.getByTestId('rear-card');
    await expect(rear).toBeVisible();
    await settleFlip(pane);
    const { inputs, outputs } = await portsOf(page, 'mixmstrs');
    expect(inputs.length, 'the live def reported inputs').toBeGreaterThan(0);
    expect(outputs.length, 'the live def reported outputs').toBeGreaterThan(0);
    const unreachable: string[] = [];
    for (const [dir, ids] of [
      ['input', inputs],
      ['output', outputs],
    ] as const) {
      for (const id of ids) {
        const own = await rear
          .locator(`[data-testid="back-jack"][data-port-id="${id}"][data-direction="${dir}"]`)
          .count();
        // A stereo pair is ONE hole: its right leg is addressed by its partner.
        const viaPartner = await rear
          .locator(`[data-testid="back-jack"][data-stereo-sibling="${id}"][data-direction="${dir}"]`)
          .count();
        if (own + viaPartner !== 1) unreachable.push(`${dir}:${id} (holes=${own}, as-partner=${viaPartner})`);
      }
    }
    expect(unreachable, 'every mixer jack must be reachable on the pane\'s rear card').toEqual([]);
    // The two the owner's ES-9 rack uses, by name — the next two tests click them.
    await expect(rear.locator('[data-testid="back-jack"][data-port-id="masterL"][data-direction="output"]')).toHaveCount(1);
    await expect(rear.locator('[data-testid="back-jack"][data-port-id="ch1L"][data-direction="input"]')).toHaveCount(1);
    await pressFlipKey(page);
    await expect(rear).toHaveCount(0);

    // ── CLOSE (✕), REOPEN (m), CLOSE (m again), REOPEN, CLOSE (Esc) — every
    //    way the mixer opens and shuts.
    await bar.getByTestId('faceplate-close').click();
    await expect(pane).toHaveCount(0);
    await page.keyboard.press('m');
    await expect(pane).toBeVisible();
    await page.keyboard.press('m');
    await expect(pane, '`m` again closes it — the key is a toggle').toHaveCount(0);
    await page.keyboard.press('m');
    await expect(pane).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(pane).toHaveCount(0);

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('`m` no longer takes over the dock: it opens BESIDE other panes and closes only itself', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    await waitForPin(page, MIX);
    await spawnPatch(page, [{ id: 'env', type: 'adsr', position: { x: 300, y: 200 } }]);
    await waitForPin(page, MIX);
    await waitForPin(page, 'pinned-electraControl');

    // An ordinary module's pane is open first…
    await page.evaluate(() => {
      (globalThis as unknown as { __openDockFullView: (id: string) => void }).__openDockFullView('env');
    });
    await expect(paneOf(page, 'env')).toBeVisible();
    // …`m` and `e` used to CLOSE it on their way to the tray. Now they join it.
    await focusCanvas(page);
    await page.keyboard.press('m');
    await expect(paneOf(page, MIX)).toBeVisible();
    await page.keyboard.press('e');
    await expect(paneOf(page, 'pinned-electraControl')).toBeVisible();
    await expect(paneOf(page, 'env'), 'the module that was open first is still open').toBeVisible();
    // OPEN ORDER, left to right, read off the DOM.
    const order = () =>
      page
        .locator('[data-testid="dock-fullview-pane"]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-pane-node')));
    expect(await order()).toEqual(['env', MIX, 'pinned-electraControl']);

    // `m` again closes ONLY the mixer.
    await page.keyboard.press('m');
    await expect(paneOf(page, MIX)).toHaveCount(0);
    expect(await order()).toEqual(['env', 'pinned-electraControl']);

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('a control edit and its MIDI-learn menu both reach the graph FROM THE PANE', async ({ page }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    await waitForPin(page, 'pinned-mixmstrs');
    const card = await openMixerPane(page);

    // A PARAM EDIT from the pane lands in the GRAPH — the same drag gesture and
    // the same `__patch` read every other face spec uses.
    const knob = card.locator('[data-testid="control-ch1_low"]');
    await expect(knob).toBeVisible();
    // ⚠ SCROLL IT IN FIRST. The pane is a window onto a faceplate several
    // times its height (`.faceplate-scroll` is `overflow:auto`), so a cell's
    // boundingBox can be real while the pixels are outside the pane's clip —
    // and a mouse gesture at those coordinates lands on whatever is painted
    // there instead, which reads as "the control is dead".
    await knob.scrollIntoViewIfNeeded();
    const before = await readParam(page, 'pinned-mixmstrs', 'ch1_low');
    const box = (await knob.boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy - 60, { steps: 8 });
    await page.mouse.up();
    await expect
      .poll(() => readParam(page, 'pinned-mixmstrs', 'ch1_low'), {
        message: 'dragging a pane face cell must commit into __patch',
      })
      .not.toBe(before);

    // ── THE OWNER'S NEON FADERS SURVIVE THE HOST CHANGE — asserted as the
    //    resolved CHAIN (`--domain`, i.e. the module's own spine colour), never
    //    a literal hex.
    //
    // ⚠ THIS READ `--fader-thumb-bg` UNTIL #1794, AND THAT WAS ALREADY THE
    // WRONG TOKEN. That property was set by `console.css` and consumed only by
    // the old `Fader.svelte`; this cell has rendered `NeonFader` since #1738,
    // which reads none of it. The assertion passed purely because custom
    // properties INHERIT — it was reading a token that reached the element and
    // painted nothing on it, i.e. a green assertion about a dead variable.
    // `--_ka` is the chain `NeonFader` actually resolves, so this now measures
    // the control under test.
    const fader = card.locator('[data-testid="control-ch1_volume"]');
    await expect(fader).toBeVisible();
    const neon = await fader.evaluate((el: Element) => {
      const cs = getComputedStyle(el);
      return {
        accent: cs.getPropertyValue('--_ka').trim(),
        domain: cs.getPropertyValue('--domain').trim(),
      };
    });
    expect(neon.domain, 'the shell must publish a domain colour in the pane').not.toBe('');
    expect(neon.accent, "the fader's own accent chain must resolve, not fall back to empty").not.toBe('');
    expect(neon.accent, 'the accent must be a RESOLVED colour, not a grey default').toMatch(
      /^#[0-9a-f]{3,8}$|^rgb/i,
    );

    // ⚠ THIS CELL NO LONGER ENDS AT `--domain`, AND THAT IS THE POINT (#1825).
    // `ch1_volume` is CHANNEL-scoped, and the owner's rule for mixmstrs is that
    // channel N wears rack LANE N's colour: `face.channelAccent` puts lane 1's
    // hex on the cell's `--ka`, which is the documented head of the same chain.
    // This clause used to read `accent === domain` — it was the strongest
    // available statement of "the chain resolves" when every cell ended at the
    // domain, and it is now FALSE for exactly the cells the feature is about.
    //
    // Restated as the two-sided property, which is strictly stronger AND makes
    // the PINNED mixer a second witness for #1825 (the mixmstrs-face-console
    // spec drives a spawned instance's pane; nothing else measures the one on
    // `m`, which is the mixer every rack actually has):
    //   a CHANNEL cell resolves its lane colour, NOT the domain…
    expect(
      neon.accent,
      'ch1_volume is channel-scoped: it must take lane 1s colour, not the domain accent (#1825)',
    ).not.toBe(neon.domain);
    //   …and a BUS-scoped cell in the SAME pane still ends at the domain, which
    //   is what keeps this an assertion about the CHAIN rather than about one
    //   colour. Without it, a bug that painted the whole pane any single
    //   non-domain colour would pass the clause above.
    const busAccent = await card
      .locator('[data-testid="control-ret1_volume"]')
      .evaluate((el: Element) => getComputedStyle(el).getPropertyValue('--_ka').trim());
    expect(
      busAccent,
      'ret1_volume is BUS-scoped (the wet back from send 1, not channel 1) and must keep the domain accent',
    ).toBe(neon.domain);

    // ── MIDI-LEARN. A face cell is the same live, MIDI-assignable control a
    //    hand-built card carries (`cardParams` closures + KnobConic's
    //    `makeMidiAssignable`), so the shared menu opens on it here too. LAST,
    //    deliberately: the portaled menu covers the pane while it is up, and
    //    Escape — the obvious dismissal — is the DOCK's own close key.
    await knob.click({ button: 'right' });
    const menu = page.getByTestId('control-context-menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByTestId('ctx-midi-learn')).toBeVisible();

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  // ── THE OWNER'S FOUR REVIEW ITEMS, MEASURED ─────────────────────────────
  //
  // "the level settings need to be above the rows of dials perfectly" is a
  // GEOMETRY claim, so it gets a geometry assertion. A screenshot comparison
  // cannot express "perfectly" and a VRT baseline would go green on any drift
  // that was captured — this reads the centres.
  test('OWNER ITEM 2: every LEVEL fader is centred EXACTLY over its own dial column', async ({ page }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    await waitForPin(page, 'pinned-mixmstrs');
    const card = await openMixerPane(page);
    await expect(card.locator('[data-testid="module-shell"]')).toBeVisible();

    // The channels band must BE a console grid — the mechanism the alignment
    // comes from. Asserting the outcome without the mechanism would pass on a
    // coincidence at one viewport.
    const band = card.locator('[data-face-page="channels"]');
    await expect(band, 'the channels band lays out as a console grid').toHaveAttribute(
      'data-console-cols',
      /^[0-9]+$/,
    );

    // Column centres, read off the live boxes. Every fader against every dial
    // in its own strip — level over LOW over MID over HIGH.
    const drift = await card.evaluate((host: Element) => {
      const cell = (id: string) => {
        const el = host.querySelector(`[data-testid="control-${id}"]`);
        return el ? (el.closest('[data-cell-key]') ?? el) : null;
      };
      const cx = (el: Element) => {
        const r = el.getBoundingClientRect();
        return r.x + r.width / 2;
      };
      const out: { ch: number; row: string; dx: number }[] = [];
      // Channel count is READ off the rendered band, never typed here.
      const faders = [...host.querySelectorAll('[data-face-cluster="level"] [data-cell-key]')].length;
      for (let ch = 1; ch <= faders; ch++) {
        const f = cell(`ch${ch}_volume`);
        if (!f) continue;
        for (const row of ['low', 'mid', 'high']) {
          const k = cell(`ch${ch}_${row}`);
          if (!k) continue;
          out.push({ ch, row, dx: +(cx(f) - cx(k)).toFixed(2) });
        }
      }
      return out;
    });

    expect(drift.length, 'the sweep must actually have found columns to compare').toBeGreaterThan(0);
    const offenders = drift.filter((d) => Math.abs(d.dx) > 0.5);
    expect(
      offenders,
      `fader/dial centre drift in CSS px — a column whose fader is not over its own dials is ` +
        `not a console strip. Measured before the console grid: ch1 -9.9, ch2 -29.6, ch3 -49.3, ` +
        `accumulating to about -138 by ch8.`,
    ).toEqual([]);

    // ── OWNER ITEM 1: the header readouts are gone ENTIRELY …
    //
    // ⚠ THIS ASSERTION HAS BEEN NARROWED TWICE BY THE SAME OWNER, and the
    // history is the point. #1738 removed the two `send N` echoes and this line
    // then pinned the survivors to `['bus', 'asleep']` — "the header keeps only
    // what is NOT visible elsewhere on the face", which was a real argument:
    // BUS was the summed headroom (TWO correlated hot channels clip at the
    // shipped defaults) and ASLEEP counted the bit-exactly inert faders.
    // 2026-08-17: *"[MASTER 1.00 / BUS ≤ 8.60× · +18.7 dB / ASLEEP 16 asleep]
    // these numbers and text should go away"*, and generally *"we don't want
    // text like that in our faceplates"*. The strip is not narrowed again, it
    // is removed — so this asserts the ELEMENT is absent rather than pinning a
    // shorter list that a future readout could quietly rejoin.
    await expect(
      card.getByTestId('face-hero-readouts'),
      'the hero readout strip is REMOVED — a narrowed list would let the next summary value ' +
        'back in without anyone deciding',
    ).toHaveCount(0);
    // … and the CONTROLS they echoed are still on the face, still reachable.
    // Removing a readout must not have removed a switch.
    await expect(card.locator('[data-testid="control-send1Pre"]')).toHaveCount(1);
    await expect(card.locator('[data-testid="control-send2Pre"]')).toHaveCount(1);

    // ── OWNER ITEM 3: the levels are the NEON control.
    await expect(
      card.locator('[data-cell-control="fader"][data-cell-key="ch1_volume"]'),
      'a level renders as the neon throw, not the shipped grey one',
    ).toHaveCount(1);
    // ⚠ THE SECOND HALF OF THIS ITEM WAS REVERSED BY A LATER REVIEW, and it is
    // recorded rather than quietly dropped. It read `readout-ch1_volume` must
    // be VISIBLE — "it prints a value at rest the way the dials beside it do",
    // which was the right parity argument while the dials printed. Owner,
    // 2026-08-17: *"all of our white decimely representatons of fader state ...
    // should be removed"* and *"i want the data gone, not there but hidden or
    // something"*. Parity is now restored by neither printing, and the value
    // moved to `aria-valuetext` — so this asserts BOTH halves: gone from the
    // page, still readable by anything that reads a slider.
    await expect(
      card.locator('[data-testid="readout-ch1_volume"]'),
      'the resting decimal is REMOVED, not hidden — there is no element to reveal',
    ).toHaveCount(0);
    await expect(
      card.locator('[data-testid="control-ch1_volume"]'),
      'and the value is still on the slider, so nothing lost the ability to READ it',
    ).toHaveAttribute('aria-valuetext', /\d/);

    // ── OWNER ITEM 4: no band is WIDER than the face — i.e. nothing is being
    //    stretched to a width nothing needs. That is the whole negative-space
    //    defect, stated as an invariant rather than as a pixel count that would
    //    go stale the next time a control is added.
    const stretch = await card.evaluate((host: Element) => {
      const shell = host.querySelector('.module-shell')!;
      const sw = shell.getBoundingClientRect().width;
      return [...host.querySelectorAll('[data-console-cols]')].map((b) => ({
        id: b.getAttribute('data-face-page'),
        // A console band is content-sized, so it must be STRICTLY narrower than
        // the face that contains it (which also holds the hero and the rail).
        slackPx: +(sw - b.getBoundingClientRect().width).toFixed(1),
      }));
    });
    expect(stretch.length).toBeGreaterThan(0);
    expect(
      stretch.filter((b) => b.slackPx < 0),
      'a console band wider than the face it sits in means it is stretching, not content-sized',
    ).toEqual([]);

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  // ── #1796 — THE DECLUTTER, AND WHAT IT IS NOT ALLOWED TO COST ───────────
  //
  // Owner review of the mixmstrs faceplate, 2026-08-17:
  //
  //   *"the DB numbers here we should lose entirely, it's cluttered and i don't
  //   like it. the 1lo 1md 1hi etc labels should also go away because the
  //   low/mid/high labels above the knob rows convey that fine."*
  //   *"the "enable" label shoud say "enable compressor" and we do not need a
  //   1cp etc label under it."*
  //   *"return 1 and return 2 can sit next to each other, too, saving on
  //   vertical space and reducing unused horizontal space"*
  //
  // ⚠ EVERY ASSERTION BELOW IS PAIRED WITH ITS PARITY LEG, because "the label
  // is gone" and "the control is gone" look identical in a screenshot and very
  // different to a player. The GESTURE half — drag reaches the graph,
  // right-click reaches MIDI-learn — is asserted in the `a control edit and its
  // MIDI-learn menu` test above, which drives `control-ch1_low`; that param is
  // in `face.bareCells`, so that test is not merely unaffected by this change,
  // it is the proof the change costs nothing.
  test('#1796: the face loses its RESTING NUMBERS and its redundant CAPTIONS, and nothing else', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    await waitForPin(page, 'pinned-mixmstrs');
    const card = await openMixerPane(page);
    await expect(card.locator('[data-testid="module-shell"]')).toBeVisible();

    // ── 1. NOT ONE RESTING NUMBER ON THE WHOLE FACE ─────────────────────
    // Unconditional, not a ceiling: mixmstrs declares no `options` and no
    // `landmarks` on any param, so every cell resolves to "paints nothing" and
    // the correct answer is zero. A ceiling would go stale; this cannot.
    await expect(
      card.locator('[data-testid^="readout-"]'),
      'a resting readout on a face whose params declare no NAME vocabulary — either the ' +
        'decimal is back, or something new started painting one',
    ).toHaveCount(0);

    // ── 2. THE CAPTIONS THAT WENT, AND THE ONES THAT DID NOT ────────────
    //
    // Swept over the RENDERED cells rather than a list here, so a ninth channel
    // or a new per-channel control is covered without editing this test.
    // `face.bareCells` is "every declared param except the ones no heading
    // names", and there are exactly two kinds of exception.
    const captions = await card.evaluate((host: Element) => {
      const out: { key: string; captioned: boolean; named: boolean }[] = [];
      for (const cell of Array.from(host.querySelectorAll('[data-cell-key]'))) {
        const key = cell.getAttribute('data-cell-key') ?? '?';
        // The painted caption, in either primitive's vocabulary.
        const captioned = !!cell.querySelector('.label, .sw-lab');
        // The ACCESSIBLE name, which must survive either way.
        const slider = cell.querySelector('[data-testid^="control-"]');
        const named = !!(slider?.getAttribute('aria-label') ?? '').trim();
        out.push({ key, captioned, named });
      }
      return out;
    });
    expect(captions.length, 'the sweep must have found cells to classify').toBeGreaterThan(0);

    // ⚠ MASTER IS NOT ON THIS LIST, and it was until the same review round.
    // It heads the hero with no cluster heading above it, which is a good
    // reason to keep a caption and is why it survived the first pass — the
    // owner then named it explicitly (*"[MASTER 1.00 ...] these numbers and
    // text should go away"*). What is left is S1PRE/S2PRE, at the tail of a
    // cluster whose heading names the send AMOUNT row rather than the tap
    // point, and whose header echo was already removed in #1738.
    const KEEP_CAPTION = new Set(['send1Pre', 'send2Pre']);
    expect(
      captions
        .filter((c) => c.captioned && !KEEP_CAPTION.has(c.key))
        .map((c) => c.key)
        .sort(),
      'a per-control caption survived under a section heading that already says it — the ' +
        '`1LO`/`1CM`/`1TH`/`1S1` class the owner removed',
    ).toEqual([]);
    expect(
      captions
        .filter((c) => KEEP_CAPTION.has(c.key) && !c.captioned)
        .map((c) => c.key)
        .sort(),
      'a caption that is the ONLY thing naming its control went with the redundant ones',
    ).toEqual([]);

    // ⚠ THE PARITY LEG. Hiding TEXT must never hide the NAME — `aria-label`,
    // the annotate menu's title and MIDI-learn's address all read it. A
    // `label={undefined}` "fix" would pass the clause above and fail this one,
    // which is exactly why the primitives take a separate `hideCaption` prop.
    expect(
      captions
        .filter((c) => !c.named)
        .map((c) => c.key)
        .sort(),
      'a cell lost its accessible name along with its caption',
    ).toEqual([]);

    // ── 3. THE ENABLE HEADING SAYS WHAT IT ENABLES ──────────────────────
    // With `1CP…8CP` gone this heading is the only text naming the row.
    // Lowercase in the def per the repo convention (`.cluster-label` uppercases
    // it in CSS), so the DOM attribute carries the authored case.
    await expect(
      card.locator('[data-face-cluster="enable compressor"]'),
      'the compressor ENABLE row must say what it enables',
    ).toHaveCount(1);

    // ── 4. RETURN 1 AND RETURN 2 SIT SIDE BY SIDE ───────────────────────
    // Geometry, because "next to each other" is a geometry claim and a
    // baseline cannot express it — a screenshot goes green on any drift it
    // happens to capture. Units: CSS px; the dock is a sibling of xyflow's
    // zoom transform, not inside it, so no zoom division is involved.
    const returns = await card.evaluate((host: Element) => {
      const box = (sel: string) => {
        const el = host.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      };
      return {
        one: box('[data-face-cluster="return 1"]'),
        two: box('[data-face-cluster="return 2"]'),
      };
    });
    expect(returns.one, 'return 1 must be on the face').toBeTruthy();
    expect(returns.two, 'return 2 must be on the face').toBeTruthy();
    const one = returns.one!;
    const two = returns.two!;
    expect(
      Math.round(two.y - one.y),
      `the two return strips must share a row (return 1 at y=${one.y.toFixed(1)}, return 2 at ` +
        `y=${two.y.toFixed(1)} CSS px). Stacked, return 2 sat a whole strip lower and the ` +
        `space to the right of both was blank — which is the thing the owner asked to reclaim.`,
    ).toBe(0);
    expect(
      two.x,
      `return 2 must start to the RIGHT of return 1 (return 1 ends at ` +
        `${(one.x + one.w).toFixed(1)}, return 2 starts at ${two.x.toFixed(1)} CSS px)`,
    ).toBeGreaterThanOrEqual(one.x + one.w);

    // …and the row they now share must FIT, or side-by-side bought nothing.
    // `.dock-page.cluster-row` wraps by design, so a pane too narrow degrades
    // to the stacked layout rather than overflowing — which surfaces as the
    // y-delta above being non-zero, not as a clip. This is the other half.
    const overflow = await card.evaluate((host: Element) => {
      const band = host.querySelector('[data-face-page="returns"]') as HTMLElement | null;
      if (!band) return null;
      return { hiddenX: Math.max(0, band.scrollWidth - band.clientWidth) };
    });
    expect(overflow, 'the returns band must be on the face').toBeTruthy();
    expect(
      overflow!.hiddenX,
      'the side-by-side returns band overflows its own box — a control is clipped',
    ).toBe(0);

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  // ── THE DOCK HEIGHT CONTROL (#1767; owner ruling 2, 2026-12-21) ─────────
  //
  // #1767 gave the tray ONE control that sized the whole drawer. Ruling 2:
  // it "comes along as ONE button for the whole dock, top right". Same ladder,
  // same stored number — but a pane dock is a ROW of panes at their own
  // heights, so a step is a CEILING for every pane rather than a fixed height.
  test('ONE control at the dock\'s top right limits the height of EVERY pane, and it persists', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    await waitForPin(page, MIX);
    await spawnPatch(page, [{ id: 'env', type: 'adsr', position: { x: 300, y: 200 } }]);
    await waitForPin(page, MIX);
    const pane = await openMixerPane(page);
    // A SECOND, SHORT pane: the control must be one for the dock, not one per
    // pane, and a short pane is the case a ceiling treats differently.
    await page.evaluate(() => {
      (globalThis as unknown as { __openDockFullView: (id: string) => void }).__openDockFullView('env');
    });
    const short = paneOf(page, 'env');
    await expect(short).toBeVisible();

    const height = page.getByTestId('dock-height');
    await expect(height, 'exactly ONE height control, however many panes are open').toHaveCount(1);

    // TOP-RIGHT OF THE DOCK, AND OUTSIDE EVERY PANE. Geometry, so a move into
    // one pane's title bar — where it would cover that pane's own buttons and
    // read as belonging to it — is red.
    const row = page.getByTestId('dock-panes-scroll');
    const rBox = (await row.boundingBox())!;
    const hBox = (await height.boundingBox())!;
    expect(Math.abs(hBox.x + hBox.width - (rBox.x + rBox.width)), 'right-aligned to the row of panes').toBeLessThan(2);
    expect(hBox.y + hBox.height, 'sits ABOVE the panes, not on them').toBeLessThanOrEqual(rBox.y + 0.5);
    for (const p of await page.locator('[data-testid="dock-fullview-pane"]').all()) {
      const b = (await p.boundingBox())!;
      const overlap =
        hBox.x < b.x + b.width && hBox.x + hBox.width > b.x && hBox.y < b.y + b.height && hBox.y + hBox.height > b.y;
      expect(overlap, 'the height button must not cover any part of a pane').toBe(false);
    }

    // IT CYCLES, AND EVERY STEP IS A REAL, DIFFERENT LIMIT. The mixer's
    // faceplate is taller than any step, so its pane height IS the limit.
    const paneH = async (loc: ReturnType<typeof paneOf>) => (await loc.boundingBox())!.height;
    const seen: { step: string; tall: number; short: number }[] = [];
    for (let i = 0; i < 5; i++) {
      const step = (await height.getAttribute('data-height-step'))!;
      seen.push({ step, tall: await paneH(pane), short: await paneH(short) });
      await height.click();
      await expect.poll(async () => await height.getAttribute('data-height-step')).not.toBe(step);
    }
    const steps = [...new Set(seen.map((s) => s.step))];
    expect(steps.length, 'the cycle must visit more than one step').toBeGreaterThan(1);
    const byStep = new Map(seen.map((s) => [s.step, s.tall]));
    expect(new Set(byStep.values()).size, 'each step is a distinct height for a tall pane').toBe(byStep.size);
    // …and it WRAPPED: the walk returned to a step it had already visited.
    expect(seen.length).toBeGreaterThan(steps.length);
    // A STEP IS A CEILING. No pane is ever taller than the tall pane at the
    // same step (they share one limit)…
    for (const s of seen) expect(s.short, `step ${s.step}`).toBeLessThanOrEqual(s.tall + 0.5);

    // FUNCTIONAL PARITY AT EVERY SIZE. At the SMALLEST step each pane must
    // still be usable: title bar and its buttons visible, the rest by scroll.
    while ((await height.getAttribute('data-height-step')) !== 'S') await height.click();
    expect(await paneH(pane), 'the smallest step must not collapse a pane').toBeGreaterThan(80);
    await expect(height, 'the control is still reachable at the smallest size').toBeVisible();
    for (const p of [pane, short]) {
      await expect(p.getByTestId('faceplate-close'), 'so is each pane\'s close button').toBeVisible();
      await expect(p.getByTestId('dock-zoom-reset'), 'and its zoom').toBeVisible();
    }
    const scrollable = await pane
      .locator('.faceplate-scroll')
      .evaluate((el: Element) => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY !== 'visible');
    expect(scrollable, 'the rest of the mixer must be reachable by SCROLL, not lost').toBe(true);

    // PERSISTS across a reload — a size you re-set every load is worse than no
    // control. (LOCAL, per rackspace: `railSize`, never the Y.Doc.)
    await page.reload();
    await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
    await waitForPin(page, MIX);
    const again = await openMixerPane(page);
    await expect
      .poll(async () => await page.getByTestId('dock-height').getAttribute('data-height-step'))
      .toBe('S');

    // ZOOM STILL WORKS AND COMPOSES: height limits the window, zoom sizes the
    // content inside it. Neither may have eaten the other.
    const view = again.getByTestId('dock-full-view');
    const before = Number(await view.getAttribute('data-dock-scale'));
    const hBefore = (await again.boundingBox())!.height;
    await again.getByTestId('dock-zoom-reset').hover();
    await expect(again.getByTestId('dock-zoom-in')).toBeVisible();
    await again.getByTestId('dock-zoom-in').click();
    await expect.poll(async () => Number(await view.getAttribute('data-dock-scale'))).toBeGreaterThan(before);
    await expect(page.getByTestId('dock-height')).toHaveAttribute('data-height-step', 'S');
    expect((await again.boundingBox())!.height, 'zooming in does not lift the height limit').toBeLessThanOrEqual(
      hBefore + 0.5,
    );

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  // ── PATCHING THE PINNED MIXER, BOTH DIRECTIONS ──────────────────────────
  //
  // The pinned mixer has no canvas card, so its pane's REAR CARD is its only
  // patch surface. The tray's version of these two tests flipped the whole
  // canvas and clicked a canvas module's back jack. Tab now turns the PANES
  // round and leaves the canvas facing forward while a pane is open, so the
  // canvas end of the cable is that module's own patch menu — the same commit
  // seam (`patchpanel:carrycommit`), reached from the side the player can see.
  //
  // ⚠ AND THAT MODULE MUST BE ONE THE PLAYER CAN SEE. At the dock's default
  // (XL) height the mixer pane covers the lower canvas, and with it the VCA's
  // patch rail where these tests spawn it. A bare `.click()` on the rail met
  // "faceplate-bar … intercepts pointer events", retried, and scrolled
  // `.svelte-flow` (overflow hidden, but scrollable from script) until the rail
  // came out from under the pane — 214 px in CI job 157308577343. xyflow undoes
  // any scroll of that wrapper on its next scroll event (`_helpers.ts`, above
  // `revealInPane`). Playwright checks only the FIRST event against the target,
  // so when the undo landed between the press and the release, the release and
  // the click went to the canvas, the rail's menu never opened, and the chrome
  // was "element(s) not found". A passing run had only won that race.
  //
  // So: pan the flow (the canvas's own scroll model — what a player's drag
  // does) until the rail sits in the strip ABOVE the dock, then prove that no
  // browser scroll of the canvas happened. The page-side recorder must read
  // `[]`; anything else means this click is racing again.
  /** Commit the carried cable on a canvas module's port, through its patch menu. */
  async function commitOnCanvasPort(
    page: Page,
    nodeId: string,
    rail: 'inputs' | 'outputs',
    portId: string,
  ): Promise<void> {
    const trigger = page.locator(`.svelte-flow__node[data-id="${nodeId}"] [data-testid="patch-trigger"]`);
    await revealInPane(page, trigger, 24, { above: page.getByTestId('dock-fullview-drawer') });
    await watchPaneScrollUndo(page);
    await trigger.click();
    const chrome = page.locator(`[data-patch-panel-chrome="${nodeId}"]`);
    await expect(chrome).toHaveAttribute('aria-hidden', 'false');
    const row = chrome.locator(`[data-testid="patch-panel-port-row"][data-port-id="${portId}"]`);
    // The menu opens on its root; the port list is one level down unless the
    // carry already steered it there.
    if (!(await row.isVisible().catch(() => false))) {
      await chrome.locator(`[data-testid="patch-panel-nav"][data-nav="${rail}"]`).click();
    }
    await expect(row).toBeVisible();
    await row.click();
    // Read AFTER the row click: its "stable" check waits on animation frames,
    // and a scroll event (and xyflow's undo) fires on a frame, so a scroll the
    // trigger click caused has been recorded by now.
    expect(
      await readPaneScrollUndo(page),
      'the canvas end was clicked where a player can see it: no browser scroll of the canvas for xyflow to undo',
    ).toEqual([]);
  }

  test('REAR CARD (Tab) of the `m` pane: patch OUT of masterL → a canvas module', async ({ page }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    await waitForPin(page, MIX);
    await spawnPatch(page, [{ id: 'amp', type: 'vca', position: { x: 420, y: 120 } }]);
    await waitForPin(page, MIX); // spawnPatch wiped; ensure re-spawned
    const pane = await openMixerPane(page);

    await pressFlipKey(page);
    const outJack = pane.locator('[data-testid="back-jack"][data-port-id="masterL"][data-direction="output"]');
    await expect(outJack).toBeVisible({ timeout: 5_000 });
    await settleFlip(pane);

    await outJack.click();
    await expect.poll(() => pickupState(page)).toEqual({
      mode: 'pickup',
      source: expect.objectContaining({ nodeId: MIX, portId: 'masterL' }),
    });

    await commitOnCanvasPort(page, 'amp', 'inputs', 'audio');
    // MASTER is a stereo pair and VCA.audio is one mono input, so the commit
    // asks which channel first.
    await answerWidthChooser(page, 'left');
    await expect.poll(() => hasEdge(page, MIX, 'masterL', 'amp', 'audio'), { timeout: 5_000 }).toBe(true);
    // The hole the cable left from now reads patched — the rear card is live,
    // not a picture of the jacks.
    await expect(outJack).toHaveAttribute('data-patched', 'true');

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('REAR CARD (Tab) of the `m` pane: patch INTO ch1L ← a canvas module', async ({ page }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    await waitForPin(page, MIX);
    await spawnPatch(page, [{ id: 'amp', type: 'vca', position: { x: 420, y: 120 } }]);
    await waitForPin(page, MIX);
    const pane = await openMixerPane(page);

    await pressFlipKey(page);
    const inJack = pane.locator('[data-testid="back-jack"][data-port-id="ch1L"][data-direction="input"]');
    await expect(inJack).toBeVisible({ timeout: 5_000 });
    await settleFlip(pane);

    await inJack.click();
    await expect.poll(() => pickupState(page)).toEqual({
      mode: 'pickup',
      source: expect.objectContaining({ nodeId: MIX, portId: 'ch1L' }),
    });

    await commitOnCanvasPort(page, 'amp', 'outputs', 'audio');
    await answerWidthChooser(page, 'left');
    await expect.poll(() => hasEdge(page, 'amp', 'audio', MIX, 'ch1L'), { timeout: 5_000 }).toBe(true);
    await expect(inJack).toHaveAttribute('data-patched', 'true');

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  // ── "SHOW L AND R JACKS" — THE ONE TRAY-ONLY PATCH GESTURE ──────────────
  //
  // Every mixer rail is a stereo pair, so every hole stands for two jacks.
  // Right-click → "show L and R jacks" is how the owner lands a hardware
  // return on a known side, and it lived on the tray's front jack menu. The
  // pane has no front jack menu, so the rear card carries it — or moving the
  // mixer would have removed it from the one mixer every rack has.
  test('REAR CARD of the `m` pane: right-click a stereo INPUT hole → its L and R jacks, each patchable', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    await waitForPin(page, MIX);
    await spawnPatch(page, [{ id: 'amp', type: 'vca', position: { x: 420, y: 120 } }]);
    await waitForPin(page, MIX);
    const pane = await openMixerPane(page);
    await pressFlipKey(page);
    const rear = pane.getByTestId('rear-card');
    await expect(rear).toBeVisible();
    await settleFlip(pane);

    const hole = (id: string) => rear.locator(`[data-testid="back-jack"][data-port-id="${id}"][data-direction="input"]`);
    // COLLAPSED FIRST: one hole for the pair, and the right leg has none.
    await expect(hole('ret1L')).toHaveAttribute('data-stereo-sibling', 'ret1R');
    await expect(hole('ret1R')).toHaveCount(0);
    const holesBefore = await rear.locator('[data-testid="back-jack"]').count();

    await hole('ret1L').click({ button: 'right' });
    const menu = page.getByTestId('stereo-expand-menu');
    await expect(menu, 'right-clicking a collapsed stereo input offers the L/R choice').toBeVisible();
    await menu.getByTestId('stereo-expand-toggle').click();

    // EXPANDED: two plain holes, exactly one more than before, and no other
    // pair moved.
    await expect(hole('ret1R')).toHaveCount(1);
    await expect(hole('ret1L')).not.toHaveAttribute('data-stereo-sibling', /.+/);
    await expect(rear.locator('[data-testid="back-jack"]')).toHaveCount(holesBefore + 1);
    await expect(hole('ret2L')).toHaveAttribute('data-stereo-sibling', 'ret2R');

    // …AND THE RIGHT LEG IS A REAL JACK: it picks up a cable as ITSELF (the
    // collapsed hole could only ever pick up the left), and a mono source
    // lands on exactly it.
    await hole('ret1R').click();
    await expect.poll(() => pickupState(page)).toEqual({
      mode: 'pickup',
      source: expect.objectContaining({ nodeId: MIX, portId: 'ret1R' }),
    });
    await commitOnCanvasPort(page, 'amp', 'outputs', 'audio');
    // The shared commit seam still asks which side for ANY mono → pair cable,
    // expanded or not — the same question the front panel's expanded rows get
    // (`planDropChoice` reads the def's pair, not the viewer's expansion). Not
    // changed here; answered with the side that was clicked.
    await answerWidthChooser(page, 'right');
    await expect.poll(() => hasEdge(page, 'amp', 'audio', MIX, 'ret1R'), { timeout: 5_000 }).toBe(true);
    expect(await hasEdge(page, 'amp', 'audio', MIX, 'ret1L'), 'the LEFT leg took no cable').toBe(false);

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });
});

// ── THE `e` PANE — ELECTRA CONTROL ─────────────────────────────────────────
//
// Owner ruling 4, 2026-12-21: Electra Control "moves to a pane too, same as the
// mixer". This is the module where the surface on its key is not merely the one
// the owner asked about but the ONLY one it has: the pinned `electraControl` is
// canvas-hidden, so its entire 6×6 board — thirty-six proxies, the rename, the
// flash — is reachable only through `e`. If the extension body did not paint in
// the pane, the module would simply be GONE for every workflow user.
//
// ⚠ THIS IS THE ONLY PLACE THAT IS ASSERTED, which is why the block exists.
// `electra-control.spec.ts` drove the same testids against the PRE-PROMOTION
// surface — an arm promotion could not reach — and the face's two VRT scenes
// photograph a canvas instance's
// EMPTY board, so they cannot see a proxy, a colour, a name or the flash button
// at all. Without this, the module's actual subject has no coverage on its
// actual surface: exactly the gap this file's own header describes for mixmstrs.
test.describe('workflow · `e` opens ELECTRA CONTROL as an ordinary dock pane, board intact', () => {
  const EC = 'pinned-electraControl';

  /** Open the pinned ELECTRA pane via the E key; return the pane. */
  function openElectraPane(page: Page) {
    return openPinnedPane(page, 'e', EC);
  }

  test('the pane mounts the FACE and its BOARD', async ({ page }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    await waitForPin(page, EC);
    const card = await openElectraPane(page);

    // The promoted shell, at the PANE's view — the same host every module's
    // Expand opens.
    await expect(card.locator('[data-testid="module-shell"]')).toHaveAttribute('data-shell-view', 'dock-full');
    await expect(card.getByTestId('dock-full-view')).toHaveAttribute('data-fullview-node', EC);
    // It zooms like any other pane (owner: "apply that to ALL modules in the dock").
    await expect(card.getByTestId('dock-zoom-reset')).toBeVisible();
    // …and the verbatim card is NOT mounted anywhere on the page.
    await expect(page.locator('[data-testid="electra-control-card"]')).toHaveCount(0);

    // THE BOARD. All three banks, and every one of its places.
    const grid = card.locator('[data-testid="electra-control-grid"]');
    await expect(grid).toBeVisible();
    for (const bank of ['TOP', 'MID', 'BOT']) {
      await expect(grid.locator(`[data-testid="electra-control-bank-${bank}"]`)).toBeVisible();
    }
    // The cell count is the PRODUCT of the structure actually on screen (banks ×
    // 2 rows × 6 knobs), not a typed 36 — so a geometry change moves both sides
    // of the assertion together instead of leaving a stale literal behind.
    const bankCount = await grid.locator('[data-testid^="electra-control-bank-"]').count();
    await expect(grid.locator('[data-testid^="electra-control-slot-"]')).toHaveCount(bankCount * 2 * 6);

    // A fresh rack's board is EMPTY, and every empty place is SPEAKABLE — the
    // one behaviour the port deliberately changed (the card marked all
    // thirty-six `aria-hidden`, so a board whose whole premise is that an empty
    // slot is a visible PLACE had thirty-six unspeakable ones). Row 3 is an ODD
    // row, so it is the TOP sub-row of control set 2 and its pots are 1-6 — the
    // firmware walk the module's own header warns not to derive naively.
    await expect(grid.locator('[data-testid^="electra-control-slot-"][data-filled="true"]')).toHaveCount(0);
    await expect(grid.getByLabel('Row 3 knob 4, control set 2 pot 4 — empty')).toBeVisible();
    // The container names the shape and its DERIVED assigned count.
    await expect(grid).toHaveAttribute('aria-label', 'Electra One board — 6 rows of 6, 0 assigned');

    // THE RANKED CELL — the one gesture that leaves the browser. It is a face
    // cell now, not markup inside the body, so its testid is the SHELL's
    // (`shell-cell-<familyId>`) rather than the button's own
    // (`electra-connect-button`, which `ElectraConnectButton.svelte` still
    // emits). Both spellings exist on purpose and neither matches the other,
    // which is what keeps the two assertions honest.
    await expect(card.getByTestId('shell-cell-electra-connect-button')).toBeVisible();
    await expect(card.getByTestId('shell-cell-electra-connect-button')).toBeEnabled();
    await expect(
      card.getByTestId('electra-connect-button'),
      'the legacy button belongs to the card, which is not mounted here',
    ).toHaveCount(0);

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('the full assign → rename → proxy-writes-source lifecycle works FROM THE PANE', async ({ page }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);
    await waitForPin(page, EC);
    await spawnPatch(page, [{ id: 'adsr-1', type: 'adsr', position: { x: 60, y: 60 } }]);
    await waitForPin(page, EC);
    const card = await openElectraPane(page);
    const grid = card.locator('[data-testid="electra-control-grid"]');

    // ASSIGN — the real three-level cascade on the SOURCE control, which is the
    // ONLY way a slot is ever filled (the board itself has no assign affordance;
    // that gap is recorded in the promotion note, not closed here).
    // ⚠ THE SOURCE CONTROL IS ADDRESSED BY ITS SHELL TESTID, NOT BY AN ARIA
    // LABEL. This file drives the DEFAULT shell, so `adsr` is itself a promoted
    // face: its lane tile is a `ModuleShell` emitting `control-<paramId>`, not
    // the pre-promotion surface whose knob carried `aria-label="Attack"`. That
    // is the difference between this block and `electra-control.spec.ts`.
    const attack = page
      .locator('.svelte-flow__node[data-id="adsr-1"]')
      .getByTestId('control-attack');
    await expect(attack).toBeVisible();
    await attack.click({ button: 'right' });
    const menu = page.locator('[data-testid="control-context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator(`[data-testid="ctx-electra-${EC}"]`).click();
    await menu.locator(`[data-testid="ctx-electra-${EC}-row-2"]`).click();
    await menu.locator(`[data-testid="ctx-electra-${EC}-row-2-knob-2"]`).click();

    // slotIndex(2,2) = 7. The BODY paints the proxy — this is the assertion that
    // would fail if the board's extension body did not render in the pane.
    const slot22 = grid.locator('[data-testid="electra-control-slot-2-2"]');
    await expect(slot22).toHaveAttribute('data-filled', 'true');
    await expect(slot22.locator('[role="slider"]')).toBeVisible();
    // The live source-colour stripe is a passthrough read of the SOURCE module.
    await expect(slot22.locator('[data-testid="electra-control-stripe-2-2"]')).toBeVisible();
    // The derived count in the accessible name moved with it.
    await expect(grid).toHaveAttribute('aria-label', 'Electra One board — 6 rows of 6, 1 assigned');

    // RENAME — the affordance most at risk in this promotion, because thirty-six
    // per-slot typed fields are NOT addressable as face cells at any rank
    // (#1509: a family template renders ONE cell however many members it names).
    // It survives as body markup, exactly as on the card.
    await slot22.locator('[data-testid="electra-control-rename-2-2"]').click();
    const renameInput = slot22.locator('[data-testid="electra-control-rename-input-2-2"]');
    await expect(renameInput).toBeVisible();
    await renameInput.fill('Punch');
    await renameInput.press('Enter');
    await expect
      .poll(async () =>
        page.evaluate((id) => {
          const w = globalThis as unknown as {
            __patch: { nodes: Record<string, { data?: { slots?: Record<string, unknown> } } | undefined> };
          };
          return w.__patch.nodes[id]?.data?.slots ?? null;
        }, EC),
      )
      .toEqual({ '7': { moduleId: 'adsr-1', paramId: 'attack', name: 'Punch' } });
    await expect(slot22).toContainText('Punch');

    // ⚠ A SECOND ASSIGN TO A DIFFERENT SLOT MUST NOT THROW. This is the shipped
    // Yjs crash ("Type already integrated") that already broke send-to-surface
    // once: the mutators write the slot map IN PLACE inside one transact, and a
    // body that rebuilt it would die here. The zero-pageerror assert at the end
    // is what makes this leg real rather than decorative.
    const decay = page
      .locator('.svelte-flow__node[data-id="adsr-1"]')
      .getByTestId('control-decay');
    await expect(decay).toBeVisible();
    await decay.click({ button: 'right' });
    await expect(page.locator('[data-testid="control-context-menu"]')).toBeVisible();
    await page.locator(`[data-testid="ctx-electra-${EC}"]`).click();
    await page.locator(`[data-testid="ctx-electra-${EC}-row-6"]`).click();
    await page.locator(`[data-testid="ctx-electra-${EC}-row-6-knob-6"]`).click();
    await expect(grid.locator('[data-testid="electra-control-slot-6-6"]')).toHaveAttribute('data-filled', 'true');

    // PROXY PROOF — the proxied knob writes the SOURCE node's param, which is
    // the entire mechanism the module exists for.
    await page.evaluate(() => {
      const w = globalThis as unknown as { __patch: { nodes: Record<string, { params: Record<string, number> }> } };
      w.__patch.nodes['adsr-1']!.params.attack = 0.9;
    });
    await slot22.locator('[role="slider"]').dblclick();
    await expect.poll(() => readParam(page, 'adsr-1', 'attack')).not.toBe(0.9);

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });
});

// THE USER-DOCKED RAIL OCCUPANT — the 2026-09-03 owner P0's second half.
//
// This file's own header listed "A USER-DOCKED promoted module, which
// deliberately still renders its PRE-FACE surface" as a thing it structurally
// could not see, and named `dockRailRendersFace requires pinned` as the reason.
// That was true, it was written as a scope note rather than a gap, and it is
// exactly what shipped: the owner docked a CAMERA and got the old chrome back —
// a bespoke device dropdown, "streaming" lamp, Pause / Mirror / Fit:Fill, GAIN
// slider — on the default shell, and said so.
//
// ⚠ A DOCUMENTED BLIND SPOT IS STILL A BLIND SPOT. Nothing in the repo could
// fail on this: `workflow-dock.spec.ts` docked `mixer` and asserted on the
// PRE-PROMOTION root, so it asserted the old arm and would have passed just as
// well with the shipping shell completely broken. This case
// is the same gesture on the DEFAULT shell, which is the only place the bug
// lives.
//
// ⚠ THE SUBJECT IS `mixer`, NOT `cameraInput`, AND THAT IS ITSELF A FINDING.
// `cameraInput` is not in `DOCKABLE_TYPES`, so the camera the owner reported can
// never take a rail slot at all — its "top camera area" is the topbar's 📷
// CAMERA MANAGER (`CameraSurface.svelte`), a host that is not a `DockCardHost`
// and mounts the verbatim card by design, because for a `hiddenCard` camera it
// is the module's ONLY mount and therefore the sole owner of getUserMedia. That
// surface is recorded in `legacy-fallback.ts` and is NOT fixed here. What IS
// fixed here is the same class on the rail, which `mixer` exercises: the old
// rule's own note named it ("`workflow-dock.spec.ts` docks `mixer`") as the
// thing widening would move, and it did not — that spec asserted the arm
// promotion never touched.
test.describe('workflow · a USER-DOCKED promoted module renders its FACE in the rail', () => {
  test('docking a migrated module mounts ModuleShell in the rail', async ({ page }) => {
    const errors = collectErrors(page);
    await gotoWorkflow(page);

    await spawnPatch(page, [{ id: 'dock-mix', type: 'mixer', position: { x: 300, y: 200 } }]);

    // PRECONDITION, ASSERTED RATHER THAN ASSUMED: the lane already paints the
    // face. Without this the test could pass on a demoted module by rendering
    // nothing anywhere.
    const laneShell = page.locator('.svelte-flow__node[data-id="dock-mix"] [data-testid="module-shell"]');
    await expect(laneShell, 'the lane paints the promoted face before we dock it').toBeVisible({
      timeout: BOOT_MS,
    });

    // The real dock action, through the same function the node context menu
    // calls (`__dock.dock` → `Canvas.dockNode`).
    await page.evaluate(() => {
      (globalThis as unknown as { __dock: { dock: (id: string, zone: string) => void } }).__dock.dock(
        'dock-mix',
        'top',
      );
    });

    const railCard = page.locator('[data-dock-card="dock-mix"]');
    await expect(railCard, 'the docked node takes a rail slot').toBeVisible({ timeout: BOOT_MS });

    // ── THE ASSERTION THE DEFECT FAILS ───────────────────────────────────
    const railShell = railCard.locator('[data-testid="module-shell"]');
    await expect(railShell, 'the rail occupant mounts the FACE').toBeVisible();
    await expect(railShell).toHaveAttribute('data-shell-type', 'mixer');
    // `view='drawer'`, not `'lane'` — a shell that fell back to the lane view
    // would still be "a module-shell" while painting a fraction of the face.
    await expect(railShell).toHaveAttribute('data-shell-view', 'drawer');
    // ⚠ THE SAME `.mod-card, .moog-panel` ABSENCE LEG RAN HERE AND IS DELETED
    // for the same reason: nothing the docked mixmstrs can render carries
    // either class. The `data-shell-view` assertion above is what says the
    // rail mounts the DRAWER face rather than something else.

    // The canvas side is unchanged: docking still swaps the lane to the STUB,
    // so this is not "the face leaked onto both surfaces".
    await expect(page.locator('[data-testid="dock-stub"][data-stub-node="dock-mix"]')).toBeVisible();

    expect(errors, `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  /* ⚠ A LEG STOOD HERE ASSERTING THAT THE SECOND RENDERER DOCKED TO THE
   * PRE-PROMOTION SURFACE, and it is retired because THIS BRANCH IS THE CHANGE
   * IT WAS WATCHING FOR. Its own words: *"the reason the rule keeps its
   * [renderer] term. Without this leg the fix above would be indistinguishable
   * from deleting the old arm outright, which is a different (owner-gated)
   * change."* That gated
   * change is exactly what happened — the escape hatch, the cards and
   * `dockRailRendersFace`'s three terms are all gone — so the leg is deleted
   * with its subject rather than re-pointed at a surface it was written to
   * contrast against.
   *
   * COVERAGE, NAMED: the POSITIVE half it paired with is the test directly
   * above (a user-docked promoted module renders its FACE in the rail), which
   * is unchanged and still runs. What that pair proved between them — that the
   * rail's choice was a CHOICE — is no longer a property the product has: the
   * rail renders the faceplate because it is the only surface a module has. */
});

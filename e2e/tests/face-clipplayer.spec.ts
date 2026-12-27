// THE CLIP PLAYER FACE, driven for real on the DEFAULT shell.
//
// ⚠ THE FILENAME IS DELIBERATE — `face-` rather than `clipplayer-face-`, the
// shape `face-videobox` / `face-peertube` established. Checked with minimatch
// against the live `e2e/webgl-heavy-globs.ts` list rather than by reading the
// neighbouring prose: it matches NOTHING there, so it runs in the ordinary e2e
// lane. A spec swept into the heavy lane runs NOWHERE in PR CI and is green
// forever, and the `clipplayer-*` prefix is exactly the shape a future broad
// glob named after a module would catch.
//
// ⚠ THE OTHER EIGHTEEN CLIPPLAYER SPECS NEVER DROVE THIS SURFACE. They reached
// the module through a renderer a player does not get, or wrote `node.data`
// straight through the Y.Doc, so every one of them could stay green while
// covering no surface at all. This file is the leg they owe.
//
// `clipplayer-face-model.test.ts` pins the ranking, the six panel registrations,
// the panel/lane-tier arithmetic, the deleted families' surfaces, the shared
// menu extraction and the docs corrections. `module-face-lint` holds the def,
// `shell-cells.test.ts` holds the probes and `faces-parity` drives every cell.
// None of them can see:
//
//  1. ⚠ THAT THE PROMOTION DID NOT MAKE THE INSTRUMENT SILENT. This is the poly
//     discipline (CLAUDE.md boundary 8) in its strongest form: not "an edge
//     materializes", not the engine class driven directly, but a PAD CLICKED ON
//     THE REAL FACE driving a real VCO→VCA→SCOPE chain to audible RMS. The
//     module has no internal clock, so the same click is ALSO asserted silent
//     while TIMELORDE is stopped — a positive control the launch itself cannot
//     fake.
//  2. THAT THE CANVAS AND THE DOCK ARE THE SAME INSTRUMENT. `laneRenderKind`
//     reads `NON_SHELL_LANE_TYPES` and `DockFullView` switches on bare
//     `STRICT_FACES`; nothing in the repo reads both. If the carve-out ever
//     comes back, the lane paints the verbatim card while the dock paints the
//     faceplate, and only a DOM assertion on both surfaces can see it.
//  3. THAT THE SHARED CLIP MENU IS ACTUALLY MOUNTED ON THE FACE. The unit test
//     proves one definition and three imports; only a browser proves the
//     portal opens from a face pad and its rows act on the right clip.
//  4. THAT AN EIGHT-WIDE ROW IS EIGHT WIDE. Every panel probe drives member 0.
//     A panel that rendered ONE member would satisfy every probe in the
//     registry and lose the property the whole surface exists for.
//  5. THAT THE EDITOR BAND WRITES NOTHING ON MOUNT. It draws a default clip's
//     grid for an empty slot; a band that committed that clip for being
//     rendered would put a Y.Doc write in every rack boot.
//  5b. ⚠ THAT THE GRID AND THE EDITOR ARE **NEVER ON SCREEN TOGETHER**, which
//     is the owner's 2026-09-04 P0 and the thing no gate in the repo can
//     express. `faces-parity` asks that each cell EXISTS and OPERATES;
//     `module-face-lint` reads the def; and the VRT dock baseline was captured
//     with both surfaces in frame, so the defect WAS the baseline. Only a
//     NEGATIVE assertion on the live faceplate can see it, and it has to run in
//     both directions — either half alone passes on a face that lost a surface.
//  6. (RETIRED WITH ITS SUBJECT.) This file used to carry a leg that measured
//     the ONE configuration in which a `clipplayer-*` testid matched TWO
//     elements: a second lane renderer painting the module's own instrument
//     while the dock, which read `migrated(type)` alone, painted the faceplate
//     — both correct, both live on one node. There is one renderer, so the
//     second surface cannot exist and the leg's subject went with it.
//     What the hazard TAUGHT is kept below and is not conditional on it:
//     every locator in this file is node-scoped, because one node can still
//     put a lane tile and an open dock pane on the page at the same time.
//
// ⚠ EVERY `clipplayer-*` LOCATOR IN THIS FILE IS NODE-SCOPED, and that is a
// habit worth keeping rather than an artefact. One node can put more than one
// live surface on the page — a lane tile and an open dock pane are two views of
// it — so an UNSCOPED `clipplayer-pad-0` is ambiguous whenever both are up.
// Every locator here goes through a node-scoped `module-shell`
// (`[data-shell-node]` / `.svelte-flow__node[data-id]`), which resolves to
// exactly one element by construction. `clipplayer-grid-stability` and
// `menu-viewport-clamp` do the same.

import { test, expect, type Locator, type Page } from '@playwright/test';
import { spawnPatch } from './_helpers';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { readScopePeakOverWindow } from './_module-coverage-helpers';

/** The FLAT clip key of a (lane, slot) cell.
 *
 * ⚠ THE STRIDE IS 64, NOT 8, AND ASSUMING OTHERWISE IS THE TRAP THIS CONSTANT
 * EXISTS FOR. `clipIndex(slot, lane) = lane * SCENE_STRIDE + slot` with
 * SCENE_STRIDE = 64, fixed independently of the eight slots the grid SHOWS, so
 * that a Launchpad can scroll to scene 9+ in the same key space. Lane 0's keys
 * therefore equal their slot (0..7) and every other lane starts at a multiple
 * of 64 — so the second row of the visible grid is 64..71, and `9` is not a
 * visible pad at all. Mirrored here rather than imported because an e2e may not
 * import from `packages/web`. */
const SCENE_STRIDE = 64;
const padKey = (lane: number, slot: number): number => lane * SCENE_STRIDE + slot;

test.describe.configure({ mode: 'parallel' });

const CP = 'f-cp';

/** The rack, which is this file's whole subject. */
async function gotoShell(page: Page): Promise<void> {
  await page.goto('/rack?seed=none');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
}

function laneShell(page: Page, nodeId: string): Locator {
  return page.locator(`.svelte-flow__node[data-id="${nodeId}"] [data-testid="module-shell"]`);
}

/** Open a node's dock faceplate, scoped BY NODE so a second clip player in the
 *  rack can never satisfy the locator. */
async function openDock(page: Page, nodeId: string): Promise<Locator> {
  const shell = laneShell(page, nodeId);
  await expect(shell).toBeVisible();
  await shell.getByTestId('shell-open-dock').click();
  const dockShell = page
    .getByTestId('dock-full-view')
    .locator(`[data-testid="module-shell"][data-shell-tier="dock"][data-shell-node="${nodeId}"]`);
  await expect(dockShell).toBeVisible();
  return dockShell;
}

/** This node's dock PANE. The tab rail is painted by `DockFullView` and lives
 *  OUTSIDE the module shell, so it cannot be reached from `openDock`'s return.
 *  Scoped by node for the same reason everything else here is: the split view
 *  can hold two panes. */
function dockPane(page: Page, nodeId: string): Locator {
  return page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${nodeId}"]`);
}

/**
 * Open one `face.pages` page on this node's faceplate — the face's own view
 * switcher, and the successor to the GRID / CLIP / ARR / CTRL strip this
 * module shipped before it (`face.tabbed`, owner P0 2026-09-04).
 *
 * ⚠ THE `aria-selected` WAIT IS NOT DECORATION. A railed face renders exactly
 * one band; clicking a chip and reading a cell in the same breath is a race
 * against the swap, and the attribute is the state the swap actually commits.
 */
async function showPage(page: Page, nodeId: string, pageId: string): Promise<void> {
  const tab = dockPane(page, nodeId).getByTestId(`faceplate-tab-${pageId}`);
  await tab.click();
  await expect(tab, `the ${pageId} page opens`).toHaveAttribute('aria-selected', 'true');
}

/** This node's `data`, read off the live graph. */
async function readData(page: Page, nodeId: string): Promise<Record<string, unknown>> {
  return await page.evaluate((id) => {
    const w = window as unknown as { __patch: { nodes: Record<string, { data?: unknown }> } };
    return JSON.parse(JSON.stringify(w.__patch.nodes[id]?.data ?? {})) as Record<string, unknown>;
  }, nodeId);
}

/** Set running + a fast bpm on every TIMELORDE, creating one if the seed has
 *  none — the same Y.Doc path the card's transport and the face's deck use.
 *  Copied in shape from `clipplayer.spec.ts`, which owns the legacy-side twin
 *  of the audible leg below. */
async function setTransport(page: Page, running: number): Promise<void> {
  await page.evaluate((run) => {
    const w = globalThis as unknown as {
      __patch: { nodes: Record<string, { type?: string; params?: Record<string, number> }> };
      __ydoc: { transact: (fn: () => void) => void };
    };
    w.__ydoc.transact(() => {
      const tls = Object.values(w.__patch.nodes).filter((n) => n.type === 'timelorde');
      if (tls.length === 0) {
        w.__patch.nodes['tl-face-cp'] = {
          id: 'tl-face-cp', type: 'timelorde', domain: 'audio', position: { x: 0, y: 0 },
          params: { running: run, bpm: 200 }, data: {},
        } as never;
      } else {
        for (const n of tls) {
          if (!n.params) n.params = {};
          n.params.running = run;
          n.params.bpm = 200;
        }
      }
    });
  }, running);
}

test.describe('CLIP PLAYER faceplate', () => {
  // Group-scoped budget: boot + spawn + a dock open, and in the audible leg a
  // real engine chain and two observation windows. Derived from the shared boot
  // bound, never a flat literal.
  test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS * 2);

  // ── 1. THE SPLIT-BRAIN LEG, IN THE DOM ──────────────────────────────────
  test('the LANE TILE is the SHELL — the lane strip and the panic STOP', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    await gotoShell(page);
    await spawnPatch(page, [
      { id: CP, type: 'clipplayer', position: { x: 120, y: 120 }, domain: 'audio' },
    ]);

    // ⚠ TWO ABSENCE CHECKS STOOD HERE — "the verbatim surface is GONE from the
    // canvas", the half of the promotion `NON_SHELL_LANE_TYPES` used to
    // prevent. Neither can fail now: `.svelte-flow__node-clipplayer` is a
    // per-TYPE xyflow class and every lane node is `moduleShell`, and
    // `clipplayer-card` is emitted by nothing. The lane shell below is the
    // positive statement they were guarding.
    const shell = laneShell(page, CP);
    await expect(shell).toBeVisible();

    // …and the tile carries the module's own strip: eight lane lamps, all idle
    // on a fresh player, plus the one gesture that must not need an Expand.
    const strip = shell.getByTestId('clipplayer-tile-strip');
    await expect(strip).toBeVisible();
    await expect(strip.locator('[data-testid^="clipplayer-tile-lane-"]')).toHaveCount(8);
    for (let lane = 0; lane < 8; lane++) {
      await expect(strip.getByTestId(`clipplayer-tile-lane-${lane}`)).toHaveAttribute(
        'data-state',
        'idle',
      );
    }
    await expect(strip.getByTestId(`clipplayer-tile-stopall-${CP}`)).toBeVisible();

    expect(errors, 'no page errors while the tile paints').toEqual([]);
  });

  // ── 2. THE POLY DISCIPLINE — a pad clicked ON THE FACE reaches audio ─────
  //
  // ⚠ THE ORDER OF THE THREE OBSERVATIONS IS THE POINT. A launch on a stopped
  // transport must be SILENT: the module has no internal BPM and freezes with
  // TIMELORDE, so "the pad wrote something" and "the pad made sound" are
  // different claims and the middle window separates them. That middle window
  // is also the positive control for the third — a chain that was audible all
  // along would fail it.
  test('a PAD CLICKED ON THE FACE drives the real chain to audible output', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    await gotoShell(page);
    await spawnPatch(
      page,
      [
        {
          id: CP, type: 'clipplayer', position: { x: 60, y: 60 }, domain: 'audio',
          // QNT off so the first launch fires immediately with nothing playing
          // to line up to; 1/16 steps.
          params: { quantize: 0, stepDiv: 2, gateLength: 0.9, octave: 0 },
        },
        { id: 'f-vco', type: 'analogVco', position: { x: 360, y: 60 }, domain: 'audio' },
        {
          id: 'f-vca', type: 'vca', position: { x: 640, y: 60 }, domain: 'audio',
          // base 0 → fully closed at cv=0; cvAmount 1 → the gate opens it fully.
          params: { base: 0, cvAmount: 1 },
        },
        { id: 'f-scp', type: 'scope', position: { x: 920, y: 60 }, domain: 'audio', params: { timeMs: 200 } },
      ],
      [
        { id: 'fe1', from: { nodeId: CP, portId: 'pitch1' }, to: { nodeId: 'f-vco', portId: 'pitch' },
          sourceType: 'polyPitchGate', targetType: 'pitch' },
        { id: 'fe2', from: { nodeId: 'f-vco', portId: 'sine' }, to: { nodeId: 'f-vca', portId: 'audio' },
          sourceType: 'audio', targetType: 'audio' },
        { id: 'fe3', from: { nodeId: CP, portId: 'gate1' }, to: { nodeId: 'f-vca', portId: 'cv' },
          sourceType: 'gate', targetType: 'cv' },
        { id: 'fe4', from: { nodeId: 'f-vca', portId: 'audio' }, to: { nodeId: 'f-scp', portId: 'ch1' },
          sourceType: 'audio', targetType: 'audio' },
      ],
    );

    const dock = await openDock(page, CP);
    const grid = dock.getByTestId('clipplayer-face-grid');
    await expect(grid, 'the hero paints the launch grid').toBeVisible();
    await expect(grid.locator('[data-testid^="clipplayer-pad-"]')).toHaveCount(64);

    // (1) Nothing launched → the VCA is closed → the chain is silent.
    await setTransport(page, 0);
    const before = await readScopePeakOverWindow(page, 'f-scp', 500);
    expect(before.rms, 'silent before any launch (VCA closed)').toBeLessThan(0.03);

    // Draw four notes into lane 0 slot 0 so the launch has something to play.
    // The NOTES are seeded through the graph (drawing sixteen cells by hand is
    // a different test); the LAUNCH is the gesture under test and it is a real
    // click on the real pad.
    await page.evaluate((cp) => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { data?: Record<string, unknown> }> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => {
        const n = w.__patch.nodes[cp]!;
        if (!n.data) n.data = {};
        n.data.clips = {
          '0': {
            kind: 'note', lengthSteps: 4, root: 48, loop: true,
            steps: [
              { step: 0, midi: 72, velocity: 127, lengthSteps: 1 },
              { step: 1, midi: 74, velocity: 127, lengthSteps: 1 },
              { step: 2, midi: 76, velocity: 127, lengthSteps: 1 },
              { step: 3, midi: 79, velocity: 127, lengthSteps: 1 },
            ],
          },
        };
      });
    }, CP);
    await expect(grid.getByTestId('clipplayer-pad-0')).toHaveAttribute('data-state', 'loaded');

    // STICKY NOW is on the grid, where the card has it: a modifier on the pad
    // click, carried by the panel that reads it. Asserted BEFORE the launch so
    // the leg below cannot pass on a surface that lost it.
    await expect(grid.getByTestId(`clipplayer-now-${CP}`)).toBeVisible();
    await expect(grid.getByTestId(`clipplayer-now-${CP}`)).toHaveAttribute('aria-pressed', 'false');

    // ⚠ THE GESTURE. A single click on the face's own pad — which launches
    // at once. The effect is POLLED because the engine adopts it on a later tick.
    await grid.getByTestId('clipplayer-pad-0').click();
    // ⚠ THE OBSERVABLE IS THE PAD, NOT `data.queued`, AND THE DIFFERENCE IS
    // REAL. A launch with QNT off and nothing playing has no boundary to wait
    // for, so the engine can adopt the queue into `playing` on its very next
    // tick — polling `queued` alone is a race against the thing working. The
    // pad's own `data-state` covers both halves of that ("queued" then
    // "playing") and is what a player actually sees.
    await expect
      .poll(
        async () => await grid.getByTestId('clipplayer-pad-0').getAttribute('data-state'),
        { message: 'the face pad leaves LOADED for a launched state' },
      )
      .not.toBe('loaded');
    const launched = await readData(page, CP);
    expect(
      [
        (launched.queued as unknown[] | undefined)?.[0] ?? null,
        (launched.playing as unknown[] | undefined)?.[0] ?? null,
      ],
      'lane 0 is addressed at slot 0 in the graph, queued or already adopted',
    ).toContain(0);

    // (2) STILL SILENT with the transport stopped — the TIMELORDE lock, and the
    // positive control for the window below.
    const frozen = await readScopePeakOverWindow(page, 'f-scp', 700);
    expect(frozen.rms, 'frozen while TIMELORDE is stopped (the lock)').toBeLessThan(0.03);

    // (3) Run the transport → the launched clip drives lane 0's pitch + gate.
    await setTransport(page, 1);
    const after = await readScopePeakOverWindow(page, 'f-scp', 1500);
    expect(after.polls, 'the SCOPE was sampled across the window').toBeGreaterThan(0);
    expect(after.rms, 'audible gated RMS once the transport runs').toBeGreaterThan(0.03);
    expect(after.nonzeroSamples, 'structured signal, not a glitch').toBeGreaterThan(50);
    expect(after.rms, 'the transport raised the output').toBeGreaterThan(frozen.rms + 0.02);

    // …and the tile agrees with the dock: the same node's lane strip now shows
    // lane 0 sounding. (Two surfaces of one instrument — leg 2 of the header.)
    await expect
      .poll(
        async () =>
          await laneShell(page, CP)
            .getByTestId('clipplayer-tile-lane-0')
            .getAttribute('data-state'),
        { message: 'the lane tile reflects the launch the dock performed' },
      )
      .toBe('playing');

    expect(errors, 'no page errors across the chain').toEqual([]);
  });

  // ── 3. THE SHARED CLIP MENU, OPENED FROM A FACE PAD ─────────────────────
  test('the extracted clip menu opens from a face pad and CLEAR deletes that clip', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    await gotoShell(page);
    await spawnPatch(page, [
      { id: CP, type: 'clipplayer', position: { x: 120, y: 120 }, domain: 'audio' },
    ]);
    const dock = await openDock(page, CP);
    const grid = dock.getByTestId('clipplayer-face-grid');

    // ⚠ LANE 1, SLOT 1 — deliberately NOT lane 0. Lane 0's flat keys equal
    // their slot, so a menu that silently acted on "the selected clip" instead
    // of the right-clicked one would be indistinguishable there. Key 65.
    const key = String(padKey(1, 1));
    await grid.getByTestId(`clipplayer-pad-${key}`).dblclick();
    await expect
      .poll(async () => Object.keys(((await readData(page, CP)).clips ?? {}) as object), {
        message: 'double-clicking a face pad creates its clip',
      })
      .toContain(key);
    // …and the double-click NAVIGATED, so the grid is no longer on screen — the
    // owner's contract (the dedicated leg below is what proves it). Come back
    // before right-clicking a pad, exactly as the card's GRID button does.
    await showPage(page, CP, 'play');

    // The menu is PORTALED to <body>, so it is located on the page and not
    // inside the dock subtree.
    await grid.getByTestId(`clipplayer-pad-${key}`).click({ button: 'right' });
    const menu = page.getByTestId(`clipplayer-clip-prob-menu-${CP}`);
    await expect(menu, 'the shared menu is mounted on the face').toBeVisible();
    await expect(menu).toHaveAttribute('data-menu-kind', 'clip');

    // ⚠ CLEAR CARRIES `data-clip-idx`, NEVER `data-clip` — a second
    // `[data-clip="65"]` match while the menu is open would make every existing
    // pad locator in eighteen spec files ambiguous. Asserted here because the
    // menu now has three mounts and only one definition.
    const clear = menu.getByTestId(`clipplayer-menu-clear-${CP}`);
    await expect(clear).toHaveAttribute('data-clip-idx', key);
    await expect(menu.locator('[data-clip]')).toHaveCount(0);

    await clear.click();
    await expect
      .poll(async () => Object.keys(((await readData(page, CP)).clips ?? {}) as object), {
        message: 'CLEAR deletes the clip the menu was opened on',
      })
      .not.toContain(key);

    expect(errors).toEqual([]);
  });

  // ── 4. EIGHT IS EIGHT ───────────────────────────────────────────────────
  //
  // Every registry probe drives member 0. A panel that rendered ONE member
  // would satisfy all of them and quietly lose the property the surface is for
  // — so this drives member 3 and counts the rest.
  test('every per-lane row paints all EIGHT members, and a non-probed member writes', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    await gotoShell(page);
    await spawnPatch(page, [
      { id: CP, type: 'clipplayer', position: { x: 120, y: 120 }, domain: 'audio' },
    ]);
    const dock = await openDock(page, CP);

    // ⚠ COUNTED BEFORE ANY NAVIGATION, AND THAT IS DELIBERATE. A railed face
    // HIDES its inactive bands, it never unmounts them (`dockBandVisible`'s own
    // rule, so `faces-parity` cannot read a tab flip as forty lost controls) —
    // so all four rows are in the DOM on the play page and `toHaveCount`
    // sees them. If a band ever starts unmounting, this is where it goes red.
    for (const prefix of [
      'clipplayer-mono-',
      'clipplayer-rate-',
      'clipplayer-auto-arm-',
    ]) {
      await expect(
        dock.locator(`[data-testid^="${prefix}"]`),
        `${prefix} paints eight members`,
      ).toHaveCount(8);
    }
    // A scene is a slot, and the Play grid has two banks of eight.
    await expect(dock.locator('[data-testid^="clipplayer-scene-repeat-"]')).toHaveCount(16);

    // Grid in view without scrolling (CI run 35551681650: a row pushed below
    // the pane clicked the status bar), the selected-clip line below it, shell
    // no wider than the grid, footer wraps.
    //
    // ⚠ TWO THINGS THIS BLOCK MEASURED LEFT THE PLAY TAB in the five-tab face.
    // The scene repeat row is the Arrange tab's scene chain now (measured
    // further down, once that tab is open), and the inspector footer was the
    // audio take panel, which is on the Edit tab and only when the clip holds
    // a take. What sits under the grid is the selected-clip line, so the
    // footer measurements are taken on that.
    const layout = await dock.evaluate((el, cp) => {
      const rect = (node: Element) => {
        const r = node.getBoundingClientRect();
        return { x: r.x, right: r.right, y: r.y, bottom: r.bottom, width: r.width };
      };
      const q = (selector: string) => rect(el.querySelector<HTMLElement>(selector)!);
      const footer = el.querySelector<HTMLElement>(`[data-testid="clipplayer-selected-${cp}"]`)!;
      const pane = el.closest<HTMLElement>('[data-testid="dock-fullview-pane"]')!;
      return {
        scenes: q('[data-testid="clipplayer-face-scene-row"]'),
        mute: q('[data-testid="clipplayer-mute-0"]'),
        first: q('[data-testid="clipplayer-pad-0"]'),
        last: q('[data-testid="clipplayer-pad-448"]'),
        // Lane 8, slot 8: the pad in the grid's bottom-right corner.
        corner: q('[data-testid="clipplayer-pad-455"]'),
        shell: rect(el),
        footer: rect(footer),
        footerClient: footer.clientWidth,
        footerScroll: footer.scrollWidth,
        pane: rect(pane),
        paneScrollTop: pane.scrollTop,
        viewportH: window.innerHeight,
      };
    }, CP);
    await test.info().attach('session-layout', { body: JSON.stringify(layout), contentType: 'application/json' });
    expect(layout.paneScrollTop, 'measured before anything scrolled the pane').toBe(0);
    expect(layout.first.y, 'the first pad row starts inside the dock pane without scrolling').toBeGreaterThanOrEqual(layout.pane.y);
    expect(layout.first.bottom, 'the first pad row is fully visible in the pane, in the viewport').toBeLessThanOrEqual(Math.min(layout.pane.bottom, layout.viewportH));
    expect(layout.mute.y, 'the lane strip sits above the grid, where it always has').toBeLessThan(layout.first.y);
    expect(layout.scenes.width, 'the scene repeats are no longer on the Play tab').toBe(0);
    expect(layout.footer.width, 'the selected-clip line is on the Play tab').toBeGreaterThan(0);
    expect(layout.footer.y, 'the selected-clip line sits BELOW the grid').toBeGreaterThanOrEqual(layout.corner.bottom);
    const gridWidth = layout.last.right - layout.first.x;
    expect(layout.shell.width, 'the shell is sized to the grid and its controls').toBeLessThan(gridWidth * 1.6);
    expect(layout.footer.right, 'the selected-clip line fits inside the shell').toBeLessThanOrEqual(layout.shell.right);
    expect(layout.footerScroll, 'footer text wraps without horizontal clipping').toBeLessThanOrEqual(layout.footerClient + 1);

    // …but DRIVING one needs its page open, and the four rows are on three
    // tabs now: voices and rate on `setup`, the automation arm on `rec`, the
    // scene repeats on `arrange`. The rail hides each while another shows.
    await showPage(page, CP, 'setup');

    // MONO on lane 3 — POLY is the default, so the flip is observable.
    await dock.getByTestId('clipplayer-mono-3').click();
    await expect
      .poll(async () => ((await readData(page, CP)).mono as boolean[])?.[3] ?? false, {
        message: 'lane 3 flips to MONO from the face',
      })
      .toBe(true);

    // RATE on lane 5 — a CYCLING BUTTON on the face where the card draws a
    // <select> (a native select is a cell no click probe can commit). One click
    // steps UP from the default index 3.
    await dock.getByTestId('clipplayer-rate-5').click();
    await expect
      .poll(async () => ((await readData(page, CP)).rate as number[])?.[5] ?? 3, {
        message: 'lane 5 cycles its clock rate from the face',
      })
      .toBe(4);

    // ARM on lane 6 — a single-KEY write into `automation.lanes`. The arm row
    // is on the Audio Recorder tab.
    await showPage(page, CP, 'rec');
    await dock.getByTestId('clipplayer-auto-arm-6').click();
    await expect
      .poll(async () => {
        const auto = (await readData(page, CP)).automation as { lanes?: Record<string, unknown> } | undefined;
        return Object.keys(auto?.lanes ?? {});
      }, { message: 'lane 6 arms from the face' })
      .toContain('6');

    // SCENE REPEAT on scene 2 — ∞ → 2, the first step of the card's own cycle.
    // On `arrange`, where the scene chain is — and where the layout block above
    // left its scene-row measurement: the row is on screen and inside the shell.
    await showPage(page, CP, 'arrange');
    const sceneRow = dock.getByTestId('clipplayer-face-scene-row');
    await expect(sceneRow, 'the scene repeats are on the Arrange tab').toBeVisible();
    const sceneFit = await dock.evaluate((el) => {
      const row = el.querySelector<HTMLElement>('[data-testid="clipplayer-face-scene-row"]')!;
      return { rowRight: row.getBoundingClientRect().right, shellRight: el.getBoundingClientRect().right };
    });
    expect(sceneFit.rowRight, 'the scene chain fits inside the shell').toBeLessThanOrEqual(sceneFit.shellRight);
    await dock.getByTestId('clipplayer-scene-repeat-2').click();
    await expect
      .poll(async () => {
        const reps = (await readData(page, CP)).sceneRepeats as Record<string, number> | undefined;
        return reps?.['2'] ?? 0;
      }, { message: 'scene 2 takes a finite repeat count from the face' })
      .toBe(2);

    expect(errors).toEqual([]);
  });

  // ── 5. THE EDITOR BAND ──────────────────────────────────────────────────
  test('the editor band draws an empty slot without writing, and the first cell click commits', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    await gotoShell(page);
    await spawnPatch(page, [
      { id: CP, type: 'clipplayer', position: { x: 120, y: 120 }, domain: 'audio' },
    ]);
    const dock = await openDock(page, CP);

    const editor = dock.getByTestId('clipplayer-face-editor');
    // ⚠ THE EDITOR IS NOT ON SCREEN UNTIL ASKED FOR (owner P0, 2026-09-04 — the
    // dedicated leg below is what proves the whole contract). Reaching it here
    // through the RAIL rather than through a pad double-click is the point of
    // this leg's subject: the tab is a second way in, it performs no
    // `ensureClip`, and the roll must still draw an empty slot without writing.
    await showPage(page, CP, 'edit');
    await expect(editor, 'the editor band paints once its page is open').toBeVisible();
    // ⚠ AND IT HAS WRITTEN NOTHING. A band that committed a clip for being
    // rendered would put a Y.Doc write in every rack boot and in every VRT
    // capture; the pending marker is how the surface says "not yet".
    await expect(editor).toHaveAttribute('data-pending', '1');
    expect(Object.keys(((await readData(page, CP)).clips ?? {}) as object), 'no clip on mount').toEqual([]);

    // The roll is real: the whole editable range is drawn at once, so there are
    // cells to click before any clip exists.
    const roll = editor.getByTestId('clipplayer-pianoroll');
    await expect(roll).toBeVisible();
    await expect(roll.locator('[data-testid^="clipplayer-cell-"]').first()).toBeVisible();

    await editor.getByTestId('clipplayer-cell-0-0').click();
    await expect
      .poll(async () => Object.keys(((await readData(page, CP)).clips ?? {}) as object), {
        message: 'the first cell click commits the clip',
      })
      .toContain('0');
    await expect(editor, 'and the pending marker lifts').toHaveAttribute('data-pending', '0');

    expect(errors).toEqual([]);
  });

  // ── 6. THE DELETED READOUTS BECAME LAMPS ────────────────────────────────
  //
  // Three families left the def in this promotion. "Not a cell" must not mean
  // "gone", and `face-resting-text-source` declares body markup its own blind
  // spot — so the lamps are asserted here, along with the property that makes
  // them legal: the sentence is on the accessible name, never in a text node.
  //
  // ⚠ RE-HOMED BY THE FIVE-TAB FACE (owner-accepted, 2026-12-19). The lamps
  // left the header deck for the Audio Recorder tab, MAX reads "Full", the REC
  // countdown became the steady "Writing" lamp, and ASSIGNED now paints its
  // COUNT ("0 assigned"). That count is the one painted measurement; this leg
  // used to assert there were none. The per-lane breakdown is still spoken
  // only. RESET moved to the Setup tab's devices card.
  test('the automation readouts are lamps on the Audio Recorder tab, and only the assigned count is painted', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    await gotoShell(page);
    await spawnPatch(page, [
      { id: CP, type: 'clipplayer', position: { x: 120, y: 120 }, domain: 'audio' },
    ]);
    const dock = await openDock(page, CP);
    const deck = dock.getByTestId('clipplayer-face-deck');
    await expect(deck).toBeVisible();
    await showPage(page, CP, 'rec');
    const recorder = dock.getByTestId('clipplayer-face-recorder');

    for (const [testid, caption] of [
      [`clipplayer-auto-assigned-${CP}`, '0 assigned'],
      [`clipplayer-auto-writing-${CP}`, 'Writing'],
      [`clipplayer-auto-cap-${CP}`, 'Full'],
    ] as const) {
      const lamp = recorder.getByTestId(testid);
      await expect(lamp, `${caption} is a lamp`).toBeVisible();
      await expect(lamp).toHaveAttribute('role', 'img');
      // Dark on a fresh player: nothing assigned, nothing writing, no cap hit.
      await expect(lamp).toHaveAttribute('data-lit', '0');
      // ⚠ THE CAPTION IS ALL THAT IS PAINTED. The lamp's visible text is the
      // caption alone (for ASSIGNED, the caption carries the count); the
      // sentence lives on aria-label.
      await expect(lamp).toHaveText(caption, { ignoreCase: true });
      const label = (await lamp.getAttribute('aria-label')) ?? '';
      expect(label.length, `${caption} announces its measurement`).toBeGreaterThan(caption.length);
    }

    // The OVERRIDE control (RESUME) kept its click and is disabled while
    // nothing is suspended.
    const override = recorder.getByTestId(`clipplayer-auto-override-${CP}`);
    await expect(override).toBeVisible();
    await expect(override).toBeDisabled();

    // RESET keeps its MIDI-assign wrapper on the face: right-click opens the
    // assign menu rather than the node's own context menu. It is in the Setup
    // tab's devices card now, not in the deck.
    await showPage(page, CP, 'setup');
    await expect(dock.getByTestId('clipplayer-face-devices').getByTestId('clipplayer-reset')).toBeVisible();

    // The crash-recovery prompt is ABSENT at rest — which is also what keeps
    // every dock VRT baseline unmoved by the leg below.
    await expect(page.locator('[data-testid="clipplayer-face-recover"]')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  // ── 6b. THE INTERRUPTED-TAKE RECOVERY QUESTION, ON THE FACE ─────────────
  //
  // ⚠ THE AFFORDANCE THE PROMOTION LEFT WITH NO HOME AT ALL, and it is worse
  // than the recorderbox case it rhymes with. `clip-media-recovery.ts` was
  // imported by `ClipplayerCard.svelte` and BY NOTHING ELSE, and `clipplayer` is
  // not headless-mounted — so on the DEFAULT shell the scan ran NOWHERE. An
  // Arm-Endless take whose tab died was permanently unrecoverable, while its
  // manifest kept `status: 'recording'` so the media GC SPARED its bytes
  // forever: a file nobody can reach and nothing will ever collect.
  //
  // ⚠ IT USED TO BE PINNED ONLY ON A SURFACE A PLAYER NEVER REACHES, so on the
  // one they do reach it had ZERO coverage — the
  // [[shared-derivation-repaired-only-on-the-surface-you-looked-at]] shape, and
  // the same one `face-recorderbox.spec.ts` records for its own prompt.
  //
  // ⚠ `toBeVisible()` ALONE WOULD NOT CATCH THE DEFECT THIS GUARDS. An element
  // clipped by an ancestor's `overflow: hidden` still reports as visible: a
  // non-empty box, not `display: none`. The card had to float this prompt as an
  // absolute overlay for exactly that reason (rack-pinned height + a clipping
  // `.card`). The argument that a dock pane carries no such pin is a good
  // argument, and an argument is not a measurement — so the assertion is
  // `elementFromPoint` at each button's own centre, which is ancestor-agnostic
  // and also catches a cover by any sibling.
  //
  // ⚠ THE SEEDED TAKE IS DELIBERATELY 2.5 LOOPS LONG. Recovery truncates to the
  // last WHOLE loop, so this also proves a PARTIAL take is offered at all: a
  // scan that refused anything but an exact multiple would render nothing here
  // and this test would fail rather than pass quietly.
  test('the interrupted-take RECOVERY question is ANSWERABLE on the faceplate', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    /** 4 frames per loop x 8 bytes/frame (pcm-f32 stereo) = 32 bytes per loop. */
    const UNIT_FRAMES = 4;
    const BYTES_PER_FRAME = 8;
    /** 10 frames = 2.5 loops. Recovery must offer 2 loops, never 2.5. */
    const SEEDED_FRAMES = 10;
    const MEDIA_ID = 'clip-face-interrupted';
    const NODE = 'f-cp-rec';

    await gotoShell(page);
    await spawnPatch(page, [
      { id: NODE, type: 'clipplayer', position: { x: 120, y: 120 }, domain: 'audio' },
    ]);

    // Seed BEFORE the dock body mounts — the body scans in a mount `$effect`
    // and there is no rescan trigger, so a write after the pane opens is simply
    // never read. Same records `listRecoverableClipMedia` / `readClipMedia`
    // scan for, copied from `clip-media-recover-reachable.spec.ts`.
    const seeded = await page.evaluate(
      async ({ nodeId, mediaId, unitFrames, bytesPerFrame, frames }) => {
        // 1. The SAMPLES, into OPFS at `clipmedia/<mediaId>`. `createWritable`
        //    is the main-thread OPFS write path (the store's own writer uses a
        //    sync access handle, which is worker-only).
        const root = await navigator.storage.getDirectory();
        const dir = await root.getDirectoryHandle('clipmedia', { create: true });
        const fh = await dir.getFileHandle(mediaId, { create: true });
        const w = await fh.createWritable();
        await w.write(new Uint8Array(frames * bytesPerFrame));
        await w.close();

        // 2. The MANIFEST, into IndexedDB. `status: 'recording'` is what makes
        //    it a recover candidate — and what makes the GC spare it.
        await new Promise<void>((resolve, reject) => {
          const req = indexedDB.open('patchtogether-clipmedia', 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('manifests')) {
              db.createObjectStore('manifests', { keyPath: 'mediaId' });
            }
          };
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('manifests', 'readwrite');
            tx.objectStore('manifests').put({
              mediaId,
              nodeId,
              lane: 0,
              slot: 0,
              startedAt: 1_750_000_000_000,
              status: 'recording',
              format: 'pcm-f32',
              sampleRate: 48_000,
              channels: 2,
              frames,
              unitFrames,
              lengthSteps: 16,
            });
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onerror = () => { db.close(); reject(tx.error); };
          };
          req.onerror = () => reject(req.error);
        });

        return { bytesOnDisk: (await fh.getFile()).size };
      },
      {
        nodeId: NODE,
        mediaId: MEDIA_ID,
        unitFrames: UNIT_FRAMES,
        bytesPerFrame: BYTES_PER_FRAME,
        frames: SEEDED_FRAMES,
      },
    );
    // The seed itself is asserted: a silently-failed OPFS write would leave the
    // prompt absent and the failure would read as "the feature is broken".
    expect(seeded.bytesOnDisk, 'the seeded take should be on disk').toBe(
      SEEDED_FRAMES * BYTES_PER_FRAME,
    );

    const dock = await openDock(page, NODE);
    const prompt = dock.getByTestId('clipplayer-face-recover');
    await expect(prompt, 'the seeded manifest raises the recovery prompt on the FACE').toBeVisible({
      timeout: SLOW_BOOT_TEST_TIMEOUT_MS,
    });
    // It offers the TRUNCATED length: 10 frames of a 4-frame loop is 2 loops.
    await expect(prompt, 'the prompt offers WHOLE loops, never 2.5').toContainText('2 loops');

    for (const testid of ['clipplayer-face-recover-save', 'clipplayer-face-recover-discard']) {
      const btn = dock.getByTestId(testid);
      await expect(btn).toBeVisible();
      await expect(btn).toBeEnabled();
      const box = await btn.boundingBox();
      expect(box, `${testid} should have a box`).not.toBeNull();

      const hit = await page.evaluate(
        ({ x, y, id }) => {
          const el = document.elementFromPoint(x, y);
          return !!el?.closest(`[data-testid="${id}"]`);
        },
        { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2, id: testid },
      );
      expect(
        hit,
        `${testid} is not the topmost element at its own centre — it is clipped by an ancestor `
          + 'or covered by a sibling, so the player can read the question and cannot answer it.',
      ).toBe(true);
    }

    // ⚠ AND IT IS WIRED, not decorative — so this leg cannot pass on a panel
    // that merely LOOKS answerable, and cannot pass on a button that only hides
    // the prompt. Discard retires the question AND frees the bytes.
    await dock.getByTestId('clipplayer-face-recover-discard').click();
    await expect(prompt, 'discarding the only candidate retires the prompt').toBeHidden({
      timeout: SLOW_BOOT_TEST_TIMEOUT_MS,
    });
    const stillThere = await page.evaluate(async (mediaId) => {
      try {
        const root = await navigator.storage.getDirectory();
        const dir = await root.getDirectoryHandle('clipmedia', { create: false });
        await dir.getFileHandle(mediaId, { create: false });
        return true;
      } catch {
        return false;
      }
    }, MEDIA_ID);
    expect(stillThere, 'Discard deletes the take, not merely the prompt').toBe(false);

    expect(errors).toEqual([]);
  });

  // ── 7. THE EDITOR FOLLOWS THE PAD, ACROSS LANES ──────────────────────────
  //
  // ⚠ THE P0 THIS PINS (owner, 2026-09-03). The selection registry's guard
  // bounded the flat key by CLIP_COUNT (= 64, a PAD count) while the key space
  // is stride-64 (`lane*64+slot`, see `padKey` above) — so double-clicking any
  // pad OFF lane 1 CREATED its clip and then silently dropped the SELECT, and
  // the editor band stayed bound to the old clip with every edit landing there.
  // Leg "the extracted clip menu…" above is the shape of the miss: it
  // double-clicks pad 65 and asserts CREATION, which stayed green throughout.
  // This leg asserts the BINDING (the head's accessible name) and the WRITE
  // (the cell click lands in the clip the head names, and ONLY there).
  test('the editor follows the pad you double-click across lanes, and writes THAT clip', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    await gotoShell(page);
    await spawnPatch(page, [
      { id: CP, type: 'clipplayer', position: { x: 120, y: 120 }, domain: 'audio' },
    ]);
    const dock = await openDock(page, CP);
    const grid = dock.getByTestId('clipplayer-face-grid');
    const editor = dock.getByTestId('clipplayer-face-editor');
    // The clip head is the editor's one role=group; its accessible name carries
    // the channel/slot identity the 2026-08-17/19 rulings moved off resting text.
    //
    // ⚠ THE PAGE HAS TO BE OPEN FOR A ROLE QUERY TO SEE IT, and that is a
    // property of the fix rather than a workaround: the rail HIDES the inactive
    // band, and a hidden band is out of the accessibility tree, which is
    // precisely what "we do not see the grid" (and, at rest, the editor) means
    // for a screen reader as well as for the eye. Reached through the rail here
    // because the SUBJECT of this leg is the pad double-click that follows.
    await showPage(page, CP, 'edit');
    const head = editor.getByRole('group');
    await expect(head, 'a fresh player binds the editor to clip 0').toHaveAttribute(
      'aria-label',
      /^channel 1 slot 1,/,
    );
    await showPage(page, CP, 'play');

    // PAD A — lane 1 slot 3 (flat key 2, the stride-invariant lane): bind, edit.
    // ⚠ THE DOUBLE-CLICK IS ALSO THE NAVIGATION now, so no `showPage` here: if
    // it ever stopped opening the editor page, `cell-0-0` would be hidden and
    // this click would fail rather than the binding silently going untested.
    await grid.getByTestId('clipplayer-pad-2').dblclick();
    await expect(head, 'the editor binds to pad A').toHaveAttribute('aria-label', /^channel 1 slot 3,/);
    await editor.getByTestId('clipplayer-cell-0-0').click();
    await expect
      .poll(async () => {
        const clips = ((await readData(page, CP)).clips ?? {}) as Record<string, { steps?: unknown[] }>;
        return clips['2']?.steps?.length ?? 0;
      }, { message: 'the cell click writes clip 2' })
      .toBe(1);

    // PAD B — lane 3 slot 2 (flat key 129): the key the old CLIP_COUNT bound
    // rejected. The head must follow, and the next edit must land in 129 —
    // and NOT in 2, which is precisely where the broken binding sent it.
    const keyB = String(padKey(2, 1)); // lane index 2, slot index 1 → 129
    // Back to the launcher first — the editor page is showing, so the grid is
    // not (the card's GRID button, in the face's vocabulary).
    await showPage(page, CP, 'play');
    await grid.getByTestId(`clipplayer-pad-${keyB}`).dblclick();
    await expect(head, 'the editor binds to pad B, off lane 1').toHaveAttribute(
      'aria-label',
      /^channel 3 slot 2,/,
    );
    await editor.getByTestId('clipplayer-cell-0-1').click();
    await expect
      .poll(async () => {
        const clips = ((await readData(page, CP)).clips ?? {}) as Record<string, { steps?: unknown[] }>;
        return [clips[keyB]?.steps?.length ?? 0, clips['2']?.steps?.length ?? 0];
      }, { message: 'the edit lands in clip 129 and clip 2 is untouched' })
      .toEqual([1, 1]);

    // The editor-foot QUEUE targets B's lane+slot — the same binding, on the
    // launch path (the card's editor-foot semantics, verbatim).
    // ⚠ QUEUED **OR** PLAYING, the audible leg's own lesson: with nothing
    // playing there is no boundary to wait for, so the engine can adopt the
    // queue into `playing` on its very next tick — polling `queued` alone is a
    // race against the thing working (it lost on a REPEAT run). Either field
    // holding slot index 1 on lane index 2 proves the binding.
    await editor.getByTestId('clipplayer-edit-queue').click();
    await expect
      .poll(async () => {
        const d = await readData(page, CP);
        return [
          (d.queued as unknown[] | undefined)?.[2] ?? null,
          (d.playing as unknown[] | undefined)?.[2] ?? null,
        ];
      }, { message: 'QUEUE addresses lane 3 (index 2) at slot 2 (index 1), queued or already adopted' })
      .toContain(1);

    expect(errors).toEqual([]);
  });

  // ── 8. THE PLAYHEAD COLUMN DIES WITH THE TRANSPORT ───────────────────────
  //
  // ⚠ THE STUCK-COLUMN ARTIFACT (owner, 2026-09-03). Stopping TIMELORDE keeps
  // every lane's `active` slot (clips resume on restart) and leaves the elapsed
  // schedule behind, so the engine's `currentStep:L` read kept answering the
  // LAST sounded step — and the editor painted a full-column "playhead" frozen
  // on screen for as long as the clip stayed armed. The same key was polled
  // and froze the same way before the faceplate, but that editor was a view you
  // left; the face's editor band is always on screen, so the column read as a
  // permanent artifact. The read is now gated on the SAME `transportRunning()` the
  // scheduler gates on (clipplayer.ts), which clears both surfaces at once.
  //
  // The order is the point: run → column PRESENT (the positive control — a
  // roll that never paints a playhead cannot pass the clears-leg vacuously) →
  // stop → column CLEARS → run → column RETURNS (the gate did not kill the
  // playhead, and a stopped lane really does resume).
  test('the playhead column clears when the transport stops, and returns when it runs', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    await gotoShell(page);
    await spawnPatch(page, [
      {
        id: CP, type: 'clipplayer', position: { x: 120, y: 120 }, domain: 'audio',
        // QNT off so the launch fires immediately; 1/16 steps.
        params: { quantize: 0, stepDiv: 2 },
      },
    ]);
    // A real transport, STOPPED — free-run (no TIMELORDE) legitimately keeps
    // its own clock, so the stuck state needs the rack clock present.
    await setTransport(page, 0);
    const dock = await openDock(page, CP);
    const grid = dock.getByTestId('clipplayer-face-grid');
    const editor = dock.getByTestId('clipplayer-face-editor');

    // Notes for clip 0 (the editor's default binding) seeded through the graph
    // — the launch and the paint are the subjects, not sixteen cell clicks.
    await page.evaluate((cp) => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { data?: Record<string, unknown> }> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => {
        const n = w.__patch.nodes[cp]!;
        if (!n.data) n.data = {};
        n.data.clips = {
          '0': {
            kind: 'note', lengthSteps: 16, root: 48, loop: true,
            steps: [
              { step: 0, midi: 72, velocity: 127, lengthSteps: 1 },
              { step: 4, midi: 74, velocity: 127, lengthSteps: 1 },
              { step: 8, midi: 76, velocity: 127, lengthSteps: 1 },
              { step: 12, midi: 79, velocity: 127, lengthSteps: 1 },
            ],
          },
        };
      });
    }, CP);
    await expect(grid.getByTestId('clipplayer-pad-0')).toHaveAttribute('data-state', 'loaded');

    const playheadCells = editor.locator('.cell.playhead');

    await setTransport(page, 1);
    await grid.getByTestId('clipplayer-pad-0').click();
    // …and NOW open the editor. The launch is a `play` gesture and the
    // playhead is an `edit` observation; on a railed face those are two
    // pages, so the leg performs the navigation a player would rather than
    // reading a band that is off screen.
    await showPage(page, CP, 'edit');
    await expect
      .poll(async () => await playheadCells.count(), {
        message: 'POSITIVE CONTROL: the running clip paints a playhead column',
      })
      .toBeGreaterThan(0);

    // ⚠ THE STUCK STATE, RECREATED: stop the transport while the clip is still
    // armed (`data.playing[0]` stays 0 — that is the resume contract, asserted
    // so this leg cannot silently pass by the lane having stopped instead).
    await setTransport(page, 0);
    await expect
      .poll(async () => await playheadCells.count(), {
        message: 'the frozen column CLEARS when the transport stops',
      })
      .toBe(0);
    expect(
      ((await readData(page, CP)).playing as unknown[] | undefined)?.[0],
      'the lane is still ARMED (stopping the transport is not stopping the clip)',
    ).toBe(0);

    await setTransport(page, 1);
    await expect
      .poll(async () => await playheadCells.count(), {
        message: 'the playhead returns when the transport runs again',
      })
      .toBeGreaterThan(0);

    expect(errors).toEqual([]);
  });

  // ── 9. GRID **XOR** EDITOR — THE OWNER'S P0, ASSERTED BOTH WAYS ──────────
  //
  // ⚠ WHAT WENT WRONG, AND WHY EVERY GATE IN THE REPO WAS GREEN FOR IT. The
  // face shipped (#2326) with the launch grid promoted to `face.hero.cell` and
  // all four bands stacked in one scrolling column, and its own source argued
  // the point out loud: "The faceplate holds the launch grid (the hero), the
  // note editor (a band) and this deck AT ONCE, so there is no selection left
  // to make" (ClipplayerDeckBody) and "A faceplate has no views: this band is
  // on screen from the moment the dock opens" (ClipplayerNotePanel). The owner
  // (2026-09-04): "we do NOT want the clip viewer always visible. we want to
  // see it when we double click on a grid cell, at which point, we do not see
  // the grid. this needs to work exactly the way the legacy card did."
  //
  // Every existing gate was structurally blind to it. `faces-parity` asks that
  // each cell EXISTS and OPERATES; `module-face-lint` reads the def; the VRT
  // dock baseline was captured WITH the editor in frame, so the defect WAS the
  // baseline. Not one of them can express "these two surfaces must never be on
  // screen together", which is why this leg asserts the NEGATIVE — and asserts
  // it in BOTH directions, because either half alone passes on a face that
  // simply lost a surface.
  //
  // The legacy contract, from `ClipplayerCard.svelte`:
  //   * `cardView` starts at 'grid';
  //   * `onPadDblClick` = ensureClip + select + `cardView = 'clip'`;
  //   * grid and editor are branches of ONE if/else;
  //   * a double-click leaves the lane doing what it was doing;
  //   * the strip's GRID button is the way back.
  test('double-clicking a pad REPLACES the grid with that clip in the editor', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    await gotoShell(page);
    await spawnPatch(page, [
      { id: CP, type: 'clipplayer', position: { x: 120, y: 120 }, domain: 'audio' },
    ]);
    const dock = await openDock(page, CP);
    const grid = dock.getByTestId('clipplayer-face-grid');
    const editor = dock.getByTestId('clipplayer-face-editor');

    // ── (1) AT REST: THE LAUNCHER, AND ONLY THE LAUNCHER ──────────────────
    // `cardView = 'grid'` — the face's equivalent is `pages[0]`.
    await expect(grid, 'a freshly opened faceplate shows the launch grid').toBeVisible();
    await expect(
      editor,
      'THE OWNER\'S REPORT: the clip viewer must NOT be on screen until asked for',
    ).toBeHidden();

    // ⚠ HIDDEN, NOT ABSENT — the distinction the platform depends on. A railed
    // face hides its inactive bands with CSS and never unmounts them, because
    // `faces-parity` matches hidden elements and would read an unmount as a
    // face that lost its cells. So the roll is in the DOM and out of view.
    await expect(
      editor.locator('[data-testid^="clipplayer-cell-"]').first(),
      'the editor band is HIDDEN, not unmounted',
    ).toHaveCount(1);

    // ── (2) THE GESTURE: DOUBLE-CLICK LANE 3 SLOT 2 (flat key 129) ────────
    // Off lane 1 deliberately: lane 0's flat keys equal their slot, so a
    // navigation that opened "whatever was already selected" would look correct
    // there and nowhere else — the #2336 stride-64 lesson, applied to the view.
    const key = String(padKey(2, 1));
    await grid.getByTestId(`clipplayer-pad-${key}`).dblclick();

    // ── (3) THE EDITOR IS SHOWING **THAT** CLIP ───────────────────────────
    await expect(editor, 'the editor opens on a double-click').toBeVisible();
    await expect(
      editor.getByRole('group'),
      'and it is bound to the pad that was double-clicked, not to clip 0',
    ).toHaveAttribute('aria-label', /^channel 3 slot 2,/);

    // ── (4) …AND THE GRID IS GONE. The half the owner actually reported. ──
    await expect(grid, '"at which point, we do not see the grid"').toBeHidden();

    // ── (5) THE WAY BACK. The card's GRID button; the face's PLAY tab. ────
    await showPage(page, CP, 'play');
    await expect(grid, 'the launcher comes back').toBeVisible();
    await expect(editor, 'and the clip viewer goes away again').toBeHidden();

    // ── (6) A SINGLE CLICK STILL LAUNCHES, AND DOES NOT NAVIGATE ──────────
    // Two jobs. It is this leg's NEGATIVE CONTROL — without it everything above
    // would pass just as well on a face whose pads had stopped launching, which
    // is the larger regression this change could have caused. And it is what
    // (7) is ordered against: the double-click came first, so whatever it was
    // going to launch was written before this one was.
    //
    // A DIFFERENT pad (lane 1 slot 1, flat key 0) so the two claims cannot be
    // confused with each other. It needs a clip: an empty pad only selects.
    await page.evaluate((cp) => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { data: { clips: Record<string, unknown> } }> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => {
        w.__patch.nodes[cp]!.data.clips['0'] = { kind: 'note', lengthSteps: 16, root: 60, steps: [] };
      });
    }, CP);
    await expect(grid.getByTestId('clipplayer-pad-0')).toHaveAttribute('data-state', 'loaded');
    await grid.getByTestId('clipplayer-pad-0').click();
    await expect
      .poll(
        async () => {
          const d = await readData(page, CP);
          return [
            (d.queued as unknown[] | undefined)?.[0] ?? null,
            (d.playing as unknown[] | undefined)?.[0] ?? null,
          ];
        },
        { message: 'a SINGLE click still launches (queued, or already adopted as playing)' },
      )
      .toContain(0);
    await expect(grid, 'and a launch is not a navigation — the grid stays').toBeVisible();
    await expect(editor, 'the clip viewer stays away').toBeHidden();

    // ── (7) THE DOUBLE-CLICK NEVER LAUNCHED ───────────────────────────────
    // Its first click finds an empty pad, which only selects; on a pad with a
    // clip the launch is taken back (clipplayer-tab-play.spec.ts). Either way
    // lane 3 is as it was.
    const d = await readData(page, CP);
    expect(
      [
        (d.queued as unknown[] | undefined)?.[2] ?? null,
        (d.playing as unknown[] | undefined)?.[2] ?? null,
      ],
      'a double-click leaves the lane alone',
    ).toEqual([null, null]);
    // …and the pad it opened is LOADED, which is the other half of the card's
    // gesture: the trip to the editor creates the clip on the way in.
    await expect(grid.getByTestId(`clipplayer-pad-${key}`)).toHaveAttribute('data-state', 'loaded');

    expect(errors, 'no page errors across the view swap').toEqual([]);
  });

  // Refusals stay visible, but authored notes are now the recording source.
  // A peer replacing the layer after the arm is a genuine refusal; a fresh
  // note clip is the positive control. Audible capture is covered separately.
  test('audio arm accepts notes and explains a conflicting replacement on the button', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(String(e)));
    await gotoShell(page);
    await spawnPatch(page, [
      { id: 'f-tl-ref', type: 'timelorde', position: { x: 0, y: 0 }, domain: 'audio', params: { running: 0, bpm: 200 } },
      { id: 'f-mx-ref', type: 'mixmstrs', position: { x: 360, y: 0 }, domain: 'audio' },
      { id: CP, type: 'clipplayer', position: { x: 60, y: 320 }, domain: 'audio' },
    ]);
    await page.evaluate(cp => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { data?: Record<string, unknown> }> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => {
        const n = w.__patch.nodes[cp]!;
        if (!n.data) n.data = {};
        n.data.clips = { '0': { kind: 'note', lengthSteps: 4, root: 48, loop: true,
          steps: [{ step: 0, midi: 72, velocity: 127, lengthSteps: 1 }] } };
      });
    }, CP);
    const dock = await openDock(page, CP);
    const grid = dock.getByTestId('clipplayer-face-grid');
    await expect(grid.getByTestId('clipplayer-pad-0')).toHaveAttribute('data-state', 'loaded');
    // The per-lane record strip left the launch grid for the Audio Recorder
    // tab, so every arm gesture below is made there.
    await showPage(page, CP, 'rec');
    const recorder = dock.getByTestId('clipplayer-face-recorder');
    const arm = recorder.getByTestId('clipplayer-rec-arm-0');
    await expect(arm).toHaveAttribute('aria-pressed', 'false');
    const glyph = await arm.evaluate(el => {
      const s = getComputedStyle(el, '::before');
      return { content: s.content, width: s.width, radius: s.borderRadius };
    });
    expect(glyph.content).not.toBe('none');
    expect(glyph.radius).toBe('50%');
    expect(parseFloat(glyph.width)).toBeGreaterThan(0);

    // No source clip: reject on the surface before creating a recording intent.
    const emptyArm = recorder.getByTestId('clipplayer-rec-arm-1');
    await emptyArm.click();
    await expect(emptyArm).toHaveAttribute('aria-pressed', 'false');
    // The grid's `.record-message` is the recorder tab's one status line now.
    await expect(recorder.getByTestId('clipplayer-record-status')).toContainText('Choose an existing clip');

    // In one browser turn, perform the real arm gesture then simulate a peer
    // attaching a take before the registry processes the frozen request.
    await arm.evaluate((el, cp) => {
      (el as HTMLButtonElement).click();
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { data: { audio?: Record<string, unknown> } }> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => {
        const d = w.__patch.nodes[cp]!.data;
        if (!d.audio) d.audio = {};
        d.audio['0'] = { kind: 'audio', mediaId: 'peer-replacement', lengthSteps: 4,
          frames: 14400, sampleRate: 48000, channels: 2, format: 'pcm-f32', takeAt: 1 };
      });
    }, CP);
    await expect(arm).toHaveAttribute('data-rec-refusal', /audio layer changed/);
    await expect(arm).toHaveClass(/\brefused\b/);
    await expect(arm).toHaveAttribute('aria-label', /audio record — refused:.*audio layer changed/);
    await expect(arm).toHaveAttribute('title', /NOT recording — .*audio layer changed/);
    await expect(arm).toHaveAttribute('aria-pressed', 'true');
    await expect(arm).toHaveAttribute('data-rec-phase', 'idle');
    const refusedBg = await arm.evaluate(el => getComputedStyle(el).backgroundColor);

    await arm.click();
    await expect(arm).toHaveAttribute('aria-pressed', 'false');
    await expect(arm).not.toHaveAttribute('data-rec-refusal');
    await expect.poll(() => page.evaluate(cp => {
      const w = globalThis as unknown as { __clipRecRefusals: (id: string) => readonly (string | null)[] };
      return w.__clipRecRefusals(cp)[0];
    }, CP)).toBeNull();
    await page.evaluate(cp => {
      const w = globalThis as unknown as { __patch: { nodes: Record<string, { data: { audio: Record<string, unknown> } }> } };
      delete w.__patch.nodes[cp]!.data.audio['0'];
    }, CP);

    // The note clip remains. Re-arm while stopped, then launch that same clip.
    await recorder.getByTestId('clipplayer-rec-mode-0').click();
    await expect(recorder.getByTestId('clipplayer-rec-mode-0')).toHaveAttribute('data-rec-mode', 'endless');
    await arm.click();
    await expect(arm).toHaveAttribute('aria-pressed', 'true');
    await expect(arm).not.toHaveAttribute('data-rec-refusal');
    await expect(arm).toHaveAttribute('aria-label', 'channel 1 audio record');
    // The pad is on the Play tab; come back to the recorder to watch the arm.
    await showPage(page, CP, 'play');
    await grid.getByTestId('clipplayer-pad-0').click();
    await showPage(page, CP, 'rec');
    await setTransport(page, 1);
    await expect(arm, 'the existing note clip is accepted for audio capture').toHaveAttribute('data-rec-phase', 'recording');
    await expect(arm).not.toHaveClass(/\brefused\b/);
    const acceptedBg = await arm.evaluate(el => getComputedStyle(el).backgroundColor);
    expect(refusedBg, 'refusal amber differs from capture red').not.toBe(acceptedBg);
    expect(await page.evaluate(cp => {
      const w = globalThis as unknown as { __patch: { nodes: Record<string, { data: { clips: Record<string, { steps: unknown[] }> } }> } };
      return w.__patch.nodes[cp]!.data.clips['0']!.steps;
    }, CP)).toEqual([{ step: 0, midi: 72, velocity: 127, lengthSteps: 1 }]);
    expect(errors).toEqual([]);
  });

});

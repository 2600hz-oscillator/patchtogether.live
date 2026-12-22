// e2e/tests/clipplayer-arrange-looks.spec.ts
//
// ARRANGE PLAYBACK CHANGES THE VIDEO LOOKS.
//
// Each scene row of the clip launcher can hold one saved LOOK: how every
// module in the purple video area is set. Launching a scene brings its look on
// (clipplayer-video-looks.spec.ts). This file is the follow-up the owner
// approved (question 12 of the video scene clips design, "later, as its own
// change", and "do the approved follow-ups now" on 2026-12-20): when the
// Arrange tab's playback moves from one scene to the next, the video area
// changes to that scene's look, the same way a launch does.
//
// THE ARRANGEMENT. The Arrange tab plays a log of clip launches. This file
// writes one into the patch, the shape the header's record button writes:
//
//   beat  0  lane 1 → scene 1's clip        (scene 1 has look A)
//   beat  8  lane 1 → scene 2's clip        (scene 2 has look B)
//   beat 16  lane 1 → scene 3's clip        (scene 3 has NO look)
//   one pass, no loop, so it ends in scene 3 and stays there.
//
// (Recording one through the launcher is covered on the engine's fake clock,
// clipplayer-video-look.test.ts: an e2e that records has to wait out real
// bars between launches, and the old one that did is parked, #1847.)
//
// THE LOOKS are saved through the launcher's own purple cells. Playback is
// started with the Arrange tab's PLAYS FROM switch, stopped and started again
// with the header's transport button.
//
// ⚠ WHAT IS READ, AND WHEN. The music does not wait for the test, so nothing
// here races it with a poll. Before playback starts, two recorders go into
// the page:
//   * every Yjs transaction that moves lane 1, a look's knob or the look that
//     is on is logged with its time, the animation-frame count and whether it
//     was a look recall;
//   * a MutationObserver logs every value LINES's THICKNESS control and
//     BACKDRAFT's ZOOM control SHOW on their faceplates (`aria-valuenow`, the
//     number the fader draws). LINES's faceplate is open for the first play,
//     BACKDRAFT's for the second.
// The test then waits for an end state that holds still (scene 3, or the
// transport stopped) and reads the logs. The picture is read in a still
// state.
//
// ⚠ THE TIMING CLAIM. A look must land with its scene, not a tick or a frame
// after it. The engine switches the lane and writes the look in the SAME
// scheduler tick, so nothing can run between the two. That is asserted three
// ways: the look's write and the lane switch were logged in the same task (the
// tick), at the same song position and with the same frame count. Then the
// look's song position is checked against its scene's beat: not before it.
//
// How FAR past the beat that tick ran is not asserted. The arrangement starts
// a scene in the first tick past its beat, and the song position it reads is
// the audio clock at that moment, so the distance is how late the runner's
// main thread got to the tick. One CI runner ran the beat-8 tick 0.517 beats
// (259 ms) late, and 0.416 beats on the retry, with the look still in its
// scene's frame both times (run 50816381983, e2e shard 3/12). "Not a tick
// early, not a tick late" is pinned on the engine's fake clock instead, in
// clipplayer-video-look.test.ts.
//
// The milliseconds between them, the audio-clock time and how long the look's
// own transaction took are measured and attached to the test as annotations.
//
// Driven on the shipping surface: the default rack and the pinned clip player,
// opened with the `c` key. The video draw loop is paused before boot and the
// test steps it itself (the same harness as clipplayer-video-looks-picture).

import { test, expect, type Page } from './_fixtures';
import type { Locator } from '@playwright/test';
import { waitForMounted } from './_helpers';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { installRenderSmokeHooks } from './_render-smoke';
import { linesBrightness, readLinesFrame, LINES_STEPS } from './_lines-picture';

const CLIP = 'pinned-clipplayer';
const LINES = 'vl-lines';
const BACKDRAFT = 'vl-backdraft';
/** Flow-space y of the video area's top edge (`COLUMN_BASELINE_Y`). */
const AREA_TOP = 4320;

/** LINES THICKNESS and BACKDRAFT ZOOM in each look, and the hand tweak that
 *  is on before playback starts (in no look). */
const LOOK_A = { thickness: 0.1, zoom: 0.6 };
const LOOK_B = { thickness: 0.9, zoom: 1.4 };
const TWEAK = { thickness: 0.5, zoom: 1.0 };

/** TIMELORDE's default tempo, which the rack boots at (checked below). */
const BPM = 120;
const SEC_PER_BEAT = 60 / BPM;
const SCENE_BEATS = 8;

interface StoredNode {
  type?: string;
  params?: Record<string, number>;
  data?: Record<string, unknown>;
}
interface LogRow {
  /** performance.now() */
  t: number;
  /** Animation frames since the recorder started. */
  frame: number;
  /** Which event-loop task the transaction ran in (see `installRecorders`). */
  task: number;
  /** The audio clock, seconds. */
  audioT: number;
  /** The engine's song position, beats. */
  songBeat: number;
  /** The clip lane 1 plays (the synced `playing[0]`), null = stopped. */
  lane1: number | null;
  thickness: number | null;
  zoom: number | null;
  /** The scene whose look is on. */
  look: number | null;
  /** This transaction was a look recall. */
  recall: boolean;
  /** How long the recall's transaction took, body and observers, ms. */
  recallMs: number | null;
}
interface FaceRow {
  t: number;
  frame: number;
  /** Which control: `thickness` (LINES) or `zoom` (BACKDRAFT). */
  control: 'thickness' | 'zoom';
  value: number;
}
interface Rec {
  log: LogRow[];
  face: FaceRow[];
  frame: number;
}
interface PageGlobals {
  __patch: { nodes: Record<string, StoredNode> };
  __ydoc: {
    transact: (fn: () => void) => void;
    on: (ev: string, fn: (tr: { origin: unknown }) => void) => void;
  };
  __ensureEngine: () => Promise<unknown>;
  __openDockFullView: (id: string) => void;
  __engine: () => {
    read: (node: unknown, key: string) => unknown;
    getDomain: (d: string) => { ctx?: AudioContext; outputTexture?: (id: string) => WebGLTexture | null };
  } | null;
  __arrRec?: Rec;
}

async function setLook(page: Page, look: { thickness: number; zoom: number }): Promise<void> {
  await page.evaluate(
    ({ lines, bd, look }) => {
      const w = globalThis as unknown as PageGlobals;
      w.__ydoc.transact(() => {
        const l = w.__patch.nodes[lines]!;
        const b = w.__patch.nodes[bd]!;
        if (!l.params) l.params = {};
        if (!b.params) b.params = {};
        l.params.thickness = look.thickness;
        b.params.zoom = look.zoom;
      });
    },
    { lines: LINES, bd: BACKDRAFT, look },
  );
}

const stored = (page: Page) =>
  page.evaluate(
    ({ lines, bd }) => {
      const w = globalThis as unknown as PageGlobals;
      return {
        thickness: w.__patch.nodes[lines]?.params?.thickness ?? null,
        zoom: w.__patch.nodes[bd]?.params?.zoom ?? null,
      };
    },
    { lines: LINES, bd: BACKDRAFT },
  );

const engineRead = (page: Page, key: string) =>
  page.evaluate(
    ({ id, key }) => {
      const w = globalThis as unknown as PageGlobals;
      const v = w.__engine?.()?.read(w.__patch.nodes[id], key);
      return typeof v === 'number' ? v : null;
    },
    { id: CLIP, key },
  );

const rec = (page: Page) =>
  page.evaluate(() => {
    const r = (globalThis as unknown as PageGlobals).__arrRec!;
    return JSON.parse(JSON.stringify({ log: r.log, face: r.face, frame: r.frame })) as Rec;
  });

/** Wait until a faceplate control has SHOWN `value` (in the recorder's face
 *  log, from entry `from` on). The log is filled by the MutationObserver, so
 *  this is a wait on the control itself, not on a clock. */
async function waitShown(page: Page, control: FaceRow['control'], value: number, from: number): Promise<void> {
  await page.waitForFunction(
    ({ control, value, from }) =>
      (globalThis as unknown as PageGlobals).__arrRec!.face
        .slice(from)
        .some((f) => f.control === control && Math.abs(f.value - value) < 1e-3),
    { control, value, from },
    { timeout: SLOW_BOOT_TEST_TIMEOUT_MS },
  );
}

/** Put the two recorders into the page (see the header). */
async function installRecorders(page: Page): Promise<void> {
  await page.evaluate(
    ({ clip, lines, bd }) => {
      const w = globalThis as unknown as PageGlobals;
      const eng = w.__engine!()!;
      const ctx = eng.getDomain('audio').ctx!;
      const r: Rec = { log: [], face: [], frame: 0 };
      w.__arrRec = r;
      const onFrame = (): void => {
        r.frame++;
        requestAnimationFrame(onFrame);
      };
      requestAnimationFrame(onFrame);

      // THE TASK STAMP. A scheduler tick is one task: the worker's message,
      // with every module's tick run inside it. The count goes up in a
      // microtask, and a microtask checkpoint always falls between two tasks,
      // so rows from one tick share a number and rows from two ticks never
      // do. Neither of the other two stamps can promise that: ticks queued
      // behind a busy main thread run back to back, with no frame between
      // them and often the same audio-clock reading.
      let task = 0;
      let taskOpen = false;
      const taskStamp = (): number => {
        if (!taskOpen) {
          taskOpen = true;
          queueMicrotask(() => {
            taskOpen = false;
            task++;
          });
        }
        return task;
      };

      const isRecall = (tr: { origin: unknown }): boolean => String(tr.origin) === 'Symbol(video-look-recall)';
      let recallStart = 0;
      w.__ydoc.on('beforeTransaction', (tr) => {
        if (isRecall(tr)) recallStart = performance.now();
      });
      let last = '';
      w.__ydoc.on('afterTransactionCleanup', (tr) => {
        const recall = isRecall(tr);
        const end = performance.now();
        const d = (w.__patch.nodes[clip]?.data ?? {}) as { playing?: (number | null)[]; videoPlaying?: number | null };
        const row: LogRow = {
          t: end,
          frame: r.frame,
          task: taskStamp(),
          audioT: ctx.currentTime,
          songBeat: Number(eng.read(w.__patch.nodes[clip], 'songBeat') ?? NaN),
          lane1: typeof d.playing?.[0] === 'number' ? d.playing[0] : null,
          thickness: w.__patch.nodes[lines]?.params?.thickness ?? null,
          zoom: w.__patch.nodes[bd]?.params?.zoom ?? null,
          look: typeof d.videoPlaying === 'number' ? d.videoPlaying : null,
          recall,
          recallMs: recall ? end - recallStart : null,
        };
        const key = `${row.lane1}|${row.thickness}|${row.zoom}|${row.look}`;
        if (!recall && key === last) return;
        last = key;
        if (r.log.length < 2000) r.log.push(row);
      });

      // The faceplates, in whichever pane they are open, now or later.
      new MutationObserver((records) => {
        for (const m of records) {
          const el = m.target as Element;
          const id = el.getAttribute('data-testid');
          const control =
            id === 'control-thickness' && el.closest(`[data-pane-node="${lines}"]`)
              ? 'thickness'
              : id === 'control-zoom' && el.closest(`[data-pane-node="${bd}"]`)
                ? 'zoom'
                : null;
          if (!control) continue;
          r.face.push({ t: performance.now(), frame: r.frame, control, value: Number(el.getAttribute('aria-valuenow')) });
        }
      }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['aria-valuenow'] });
    },
    { clip: CLIP, lines: LINES, bd: BACKDRAFT },
  );
}

const cell = (clip: Locator, scene: number): Locator => clip.getByTestId(`clipplayer-video-${scene}`);
const near = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 1e-3;

/** Every look recall in `rows`, with the lane switch that started its scene. */
function recallsWithSwitch(rows: LogRow[]) {
  return rows
    .map((row, i) => ({ row, i }))
    .filter((x) => x.row.recall)
    .map(({ row, i }) => {
      // The lane switch is the last row before the recall in which lane 1
      // moved onto the scene the look belongs to.
      let sw: LogRow | null = null;
      for (let k = i - 1; k >= 0; k--) {
        if (rows[k]!.lane1 === row.look && (k === 0 || rows[k - 1]!.lane1 !== row.look)) {
          sw = rows[k]!;
          break;
        }
      }
      return { recall: row, sw };
    });
}

function annotateTiming(what: string, pairs: ReturnType<typeof recallsWithSwitch>): void {
  for (const { recall, sw } of pairs) {
    test.info().annotations.push({
      type: 'timing',
      description:
        `${what}: look ${recall.look! + 1} written ${sw ? (recall.t - sw.t).toFixed(2) : '?'} ms after ` +
        `its lane switch, ${sw ? recall.frame - sw.frame : '?'} frames and ${sw ? recall.task - sw.task : '?'} ` +
        `tasks later, at song beat ${recall.songBeat.toFixed(3)} / audio ${recall.audioT.toFixed(3)} s; ` +
        `the recall transaction took ${recall.recallMs?.toFixed(2)} ms`,
    });
  }
}

/** Each look came on in the scheduler tick that switched lane 1 to its scene
 *  (see the header). */
function expectWithItsScene(pairs: ReturnType<typeof recallsWithSwitch>): void {
  for (const { recall, sw } of pairs) {
    const look = `look ${recall.look! + 1}`;
    expect(sw, `${look}: its scene's lane switch was logged`).not.toBeNull();
    expect(recall.task, `${look} is written in the scheduler tick that switches its scene's lane`).toBe(sw!.task);
    expect(recall.songBeat, `${look} comes on at its lane switch's song position`).toBe(sw!.songBeat);
    // Same tick → same task → no animation frame between them.
    expect(recall.frame, `${look} lands in the frame its scene starts in`).toBe(sw!.frame);
  }
}

async function openPane(page: Page, id: string): Promise<Locator> {
  await page.evaluate((id) => (globalThis as unknown as PageGlobals).__openDockFullView(id), id);
  const pane = page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${id}"]`);
  await expect(pane).toBeVisible({ timeout: BOOT_MS });
  return pane;
}
async function closePane(page: Page, id: string): Promise<void> {
  const pane = page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${id}"]`);
  await pane.getByTestId('faceplate-close').click();
  await expect(pane).toHaveCount(0);
}
/** The values `control` showed, in order, with repeats folded. */
const shownValues = (face: FaceRow[], control: FaceRow['control']) =>
  face
    .filter((f) => f.control === control)
    .map((f) => f.value)
    .filter((v, i, a) => i === 0 || Math.abs(v - a[i - 1]!) > 1e-6);
const linesControl = (pane: Locator) => pane.locator('[data-testid="control-thickness"]:visible').first();
const faceValue = async (slider: Locator): Promise<number> => Number(await slider.getAttribute('aria-valuenow'));

/** LINES's picture, once the engine is drawing it again (a closed pane can
 *  leave it unwatched for a moment). */
async function picture(page: Page): Promise<number> {
  await expect
    .poll(async () => (await readLinesFrame(page, LINES)).drawn, {
      timeout: BOOT_MS,
      message: 'LINES is drawn in every frame the test steps',
    })
    .toBe(LINES_STEPS);
  return linesBrightness(page, LINES);
}

test.describe('arrange playback changes the video looks', () => {
  test('two scenes with two looks, then a scene with none: the video area follows the arrangement; stop and start again', async ({
    page,
    errorWatch,
  }) => {
    test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS * 3);

    // ── BOOT: the default rack, sound on, LINES and BACKDRAFT in the video area.
    await installRenderSmokeHooks(page);
    await page.goto('/rack');
    await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
    await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
    await page.waitForFunction(
      (id) => {
        const w = globalThis as unknown as Partial<PageGlobals>;
        return (
          !!w.__patch?.nodes[id] &&
          !!w.__patch.nodes['pinned-mixmstrs'] &&
          !!w.__patch.nodes['pinned-timelorde'] &&
          typeof w.__openDockFullView === 'function' &&
          typeof w.__ensureEngine === 'function'
        );
      },
      CLIP,
      { timeout: BOOT_MS },
    );
    await page.evaluate(() => (globalThis as unknown as PageGlobals).__ensureEngine());
    await page.evaluate(
      ({ lines, bd, y }) => {
        const w = globalThis as unknown as PageGlobals;
        w.__ydoc.transact(() => {
          const nodes = w.__patch.nodes as Record<string, unknown>;
          nodes[lines] = { id: lines, type: 'lines', domain: 'video', position: { x: 60, y }, params: {} };
          nodes[bd] = { id: bd, type: 'backdraft', domain: 'video', position: { x: 390, y }, params: {} };
        });
      },
      { lines: LINES, bd: BACKDRAFT, y: AREA_TOP + 400 },
    );
    await waitForMounted(page, [LINES, BACKDRAFT]);
    // The transport runs on a fresh rack: that is what the arrangement plays on.
    // The clip player's engine node is built after the engine itself comes up,
    // so wait for it to answer before reading it.
    await page.waitForFunction(
      (id) => {
        const w = globalThis as unknown as PageGlobals;
        return typeof w.__engine?.()?.read(w.__patch.nodes[id], 'transportRunning') === 'number';
      },
      CLIP,
      { timeout: BOOT_MS },
    );
    expect(await engineRead(page, 'transportRunning'), 'the transport is running').toBe(1);
    const bpm = await page.evaluate(() => (globalThis as unknown as PageGlobals).__patch.nodes['pinned-timelorde']?.params?.bpm);
    expect(bpm ?? BPM, 'TIMELORDE is at its default tempo').toBe(BPM);

    // ── FRAME THE VIDEO AREA with `v`: the engine does not draw a module whose
    //    card is off screen.
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('v');
    await expect(page.locator(`.svelte-flow__node[data-id="${LINES}"]`)).toBeInViewport({ timeout: BOOT_MS });
    await page.waitForFunction(
      (id) => !!(globalThis as unknown as PageGlobals).__engine()?.getDomain('video').outputTexture?.(id),
      LINES,
      { timeout: SLOW_BOOT_TEST_TIMEOUT_MS },
    );

    await page.keyboard.press('c');
    const clip = page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${CLIP}"]`);
    await expect(clip.getByTestId('clipplayer-face-grid')).toBeVisible({ timeout: BOOT_MS });

    // ── THREE SCENES with a clip each on lane 1 (the arrangement launches them).
    await page.evaluate((id) => {
      const w = globalThis as unknown as PageGlobals;
      const clipRec = (midi: number) => ({
        kind: 'note', lengthSteps: 4, root: 48, loop: true,
        steps: [{ step: 0, midi, velocity: 100, lengthSteps: 1 }],
      });
      w.__ydoc.transact(() => {
        const n = w.__patch.nodes[id]!;
        if (!n.data) n.data = {};
        const d = n.data as { clips?: Record<string, unknown>; sv?: number };
        if (!d.clips) d.clips = {};
        // Lane 1 (index 0), scenes 1..3: clip index = lane * 64 + slot.
        d.clips['0'] = clipRec(60);
        d.clips['1'] = clipRec(64);
        d.clips['2'] = clipRec(67);
        d.sv = 2;
      });
    }, CLIP);

    // ── THE INSTRUMENT: thickness alone moves the picture, far.
    await setLook(page, LOOK_A);
    const dark = await picture(page);
    await setLook(page, LOOK_B);
    await expect.poll(() => picture(page), { timeout: 20_000, message: 'thick lines are a bright picture' }).toBeGreaterThan(120);
    const bright = await picture(page);
    expect(bright - dark, `look B (${bright.toFixed(1)}) is far brighter than look A (${dark.toFixed(1)})`).toBeGreaterThan(60);

    // ── LOOK A on scene 1 (double-click its empty cell), LOOK B on scene 2
    //    (right-click, save video state). Scene 3 keeps an empty cell.
    await setLook(page, LOOK_A);
    await cell(clip, 0).dblclick();
    await expect(cell(clip, 0)).toHaveAttribute('data-state', 'active', { timeout: 20_000 });
    await setLook(page, LOOK_B);
    await cell(clip, 1).click({ button: 'right' });
    await page.getByTestId(`clipplayer-video-menu-save-${CLIP}`).click();
    await expect(cell(clip, 1)).toHaveAttribute('data-state', 'active', { timeout: 20_000 });
    await expect(cell(clip, 2)).toHaveAttribute('data-state', 'empty');

    // ── A HAND TWEAK on top of look B, which is in no look. The orange dot
    //    says so; the arrangement's first look will drop it (ruling 5).
    await setLook(page, TWEAK);
    await expect(cell(clip, 1)).toHaveAttribute('data-changed', '1', { timeout: 20_000 });
    const tweaked = await picture(page);
    expect(Math.abs(tweaked - bright), 'the tweak is a different picture from look B').toBeGreaterThan(20);

    // ── THE ARRANGEMENT (see the header), shown on the Arrange tab.
    await page.evaluate(
      ({ id, beats }) => {
        const w = globalThis as unknown as PageGlobals;
        w.__ydoc.transact(() => {
          const d = w.__patch.nodes[id]!.data!;
          d.arrangement = {
            events: [
              { beat: 0, lane: 0, slot: 0 },
              { beat: beats, lane: 0, slot: 1 },
              { beat: 2 * beats, lane: 0, slot: 2 },
            ],
            lengthBeats: 3 * beats,
            loop: false,
          };
        });
      },
      { id: CLIP, beats: SCENE_BEATS },
    );
    const arrangeTab = clip.getByTestId('faceplate-tab-arrange');
    await arrangeTab.click();
    await expect(arrangeTab).toHaveAttribute('aria-selected', 'true');
    await expect(clip.getByTestId('clipplayer-arrange-block'), 'the timeline shows the three scenes').toHaveCount(3);

    // LINES's faceplate opens beside the launcher, and the recorders go in.
    const linesPane = await openPane(page, LINES);
    await expect(linesControl(linesPane)).toBeVisible({ timeout: BOOT_MS });
    expect(await faceValue(linesControl(linesPane))).toBeCloseTo(TWEAK.thickness, 3);
    await installRecorders(page);

    // ════════════════ PLAY: PLAYS FROM → ARRANGEMENT ════════════════
    await clip.getByTestId(`clipplayer-plays-arrangement-${CLIP}`).click();
    // Scene 3 is the end of the arrangement: it holds still from here.
    await page.waitForFunction(
      (id) => {
        const w = globalThis as unknown as PageGlobals;
        return w.__engine?.()?.read(w.__patch.nodes[id], 'activeLane:0') === 2;
      },
      CLIP,
      { timeout: SLOW_BOOT_TEST_TIMEOUT_MS },
    );
    // Scene 3 brings no look, so the last thing to wait for is LINES's control
    // showing look B (written 8 beats earlier).
    await waitShown(page, 'thickness', LOOK_B.thickness, 0);
    const run1 = await rec(page);

    // What lane 1 did: scene 1, 2, 3, in that order.
    const lanes1 = run1.log.map((r) => r.lane1).filter((v, i, a) => v !== null && v !== a[i - 1]);
    expect(lanes1, 'the arrangement played scene 1, scene 2, scene 3').toEqual([0, 1, 2]);

    // Two looks came on: A with scene 1, B with scene 2. None with scene 3.
    const pairs1 = recallsWithSwitch(run1.log);
    annotateTiming('first play', pairs1);
    expect(pairs1.map((p) => p.recall.look), 'look A, then look B, and nothing for scene 3').toEqual([0, 1]);
    expect(near(pairs1[0]!.recall.thickness, LOOK_A.thickness) && near(pairs1[0]!.recall.zoom, LOOK_A.zoom)).toBe(true);
    expect(near(pairs1[1]!.recall.thickness, LOOK_B.thickness) && near(pairs1[1]!.recall.zoom, LOOK_B.zoom)).toBe(true);
    expectWithItsScene(pairs1);
    // That tick is at scene 2's beat or past it, never before it. (How far
    // past it is the runner's tick latency; see the header.)
    expect(pairs1[1]!.recall.songBeat, 'look B comes on at scene 2\'s beat, not before it').toBeGreaterThanOrEqual(SCENE_BEATS);
    // Scene 3 (no look) left look B on: nothing moved after it started.
    const s3 = run1.log.findIndex((r) => r.lane1 === 2);
    for (const r of run1.log.slice(s3)) {
      expect(r.recall, 'no look comes on with scene 3').toBe(false);
      expect(near(r.thickness, LOOK_B.thickness), 'scene 3 keeps look B').toBe(true);
    }

    // LINES's own control showed each look in turn: A, then B.
    const shown1 = shownValues(run1.face, 'thickness');
    expect(shown1.length, `the THICKNESS control showed: ${shown1.join(', ')}`).toBe(2);
    expect(shown1[0]).toBeCloseTo(LOOK_A.thickness, 3);
    expect(shown1[1]).toBeCloseTo(LOOK_B.thickness, 3);
    for (const [k, want] of [[0, LOOK_A.thickness], [1, LOOK_B.thickness]] as const) {
      const f = run1.face.find((x) => x.control === 'thickness' && Math.abs(x.value - want) < 1e-3)!;
      const r = pairs1[k]!.recall;
      test.info().annotations.push({
        type: 'timing',
        description: `first play: the THICKNESS control showed look ${k + 1} ${(f.t - r.t).toFixed(2)} ms, ${f.frame - r.frame} frames after the look was written`,
      });
      expect(f.frame - r.frame, `the control shows look ${k + 1} within a frame of it being written`).toBeLessThanOrEqual(1);
    }

    // The still end state, read off the modules themselves.
    expect(await faceValue(linesControl(linesPane))).toBeCloseTo(LOOK_B.thickness, 3);
    await expect(cell(clip, 1)).toHaveAttribute('data-state', 'active');
    await expect(cell(clip, 1)).not.toHaveAttribute('data-changed', '1');
    await expect(cell(clip, 2)).toHaveAttribute('data-state', 'empty');
    expect(await stored(page)).toEqual({ thickness: LOOK_B.thickness, zoom: LOOK_B.zoom });
    await closePane(page, LINES);
    // …and the picture: the tweak is gone, LINES draws look B.
    expect(Math.abs((await picture(page)) - bright), `the picture is look B's (${bright.toFixed(1)})`).toBeLessThan(2);

    // BACKDRAFT's faceplate opens for the rest of the test: its ZOOM control
    // shows look B now, and is what the second play is read from.
    const bdPane = await openPane(page, BACKDRAFT);
    await bdPane.getByTestId('faceplate-tab-feedback').click();
    const zoom = bdPane.locator('[data-testid="control-zoom"]:visible').first();
    await expect(zoom).toBeVisible({ timeout: BOOT_MS });
    expect(await faceValue(zoom), 'BACKDRAFT\'s ZOOM control shows look B').toBeCloseTo(LOOK_B.zoom, 3);

    // ════════════════ STOP ════════════════
    // The header's transport button. The arrangement holds where it is, and so
    // does the picture: nothing stops or blanks the video.
    const transport = clip.getByTestId(`clipplayer-transport-${CLIP}`);
    await transport.click();
    await expect.poll(() => engineRead(page, 'transportRunning'), { timeout: BOOT_MS }).toBe(0);
    const stopMark = (await rec(page)).log.length;
    const stopBeat = await engineRead(page, 'songBeat');
    // The clip engine reacts to a stop on its next tick (every 25 ms). Two
    // beats on the audio clock leave it about forty of them to do something
    // it should not.
    const stopAudioT = await page.evaluate(() => (globalThis as unknown as PageGlobals).__engine!()!.getDomain('audio').ctx!.currentTime);
    await page.waitForFunction(
      (until) => (globalThis as unknown as PageGlobals).__engine!()!.getDomain('audio').ctx!.currentTime >= until,
      stopAudioT + 2 * SEC_PER_BEAT,
      { timeout: SLOW_BOOT_TEST_TIMEOUT_MS },
    );
    const stopped = await rec(page);
    expect(stopped.log.slice(stopMark).filter((r) => r.recall), 'stopped: no look comes on').toEqual([]);
    expect(await engineRead(page, 'songBeat'), 'stopped: the arrangement holds where it is').toBe(stopBeat);
    expect(await engineRead(page, 'activeLane:0'), 'stopped: still in scene 3').toBe(2);
    expect(await stored(page)).toEqual({ thickness: LOOK_B.thickness, zoom: LOOK_B.zoom });
    expect(await faceValue(zoom)).toBeCloseTo(LOOK_B.zoom, 3);
    await expect(cell(clip, 1)).toHaveAttribute('data-state', 'active');

    // ════════════════ START AGAIN ════════════════
    // The arrangement plays from the top, as its audio does: scene 1's look
    // comes back at the first beat, then scene 2's, and scene 3 keeps it.
    const faceMark = stopped.face.length;
    await transport.click();
    await page.waitForFunction(
      ({ id, mark }) => {
        const w = globalThis as unknown as PageGlobals;
        const back = w.__arrRec!.log.slice(mark).some((r) => r.lane1 === 0);
        return back && w.__engine?.()?.read(w.__patch.nodes[id], 'activeLane:0') === 2;
      },
      { id: CLIP, mark: stopMark },
      { timeout: SLOW_BOOT_TEST_TIMEOUT_MS },
    );
    // BACKDRAFT's control went to look A's zoom and back; wait for it to show B.
    await waitShown(page, 'zoom', LOOK_A.zoom, faceMark);
    await waitShown(page, 'zoom', LOOK_B.zoom, faceMark);
    const run2 = await rec(page);
    const after = run2.log.slice(stopMark);
    const pairs2 = recallsWithSwitch(after);
    annotateTiming('after start again', pairs2);
    expect(pairs2.map((p) => p.recall.look), 'from the top: look A, then look B').toEqual([0, 1]);
    expect(near(pairs2[0]!.recall.zoom, LOOK_A.zoom) && near(pairs2[1]!.recall.zoom, LOOK_B.zoom)).toBe(true);
    expectWithItsScene(pairs2);
    // The song position went back to the top: look A comes on inside scene 1's
    // beats, look B at scene 2's beat or past it. (Where inside scene 1 is the
    // runner's tick latency again; see the header.)
    expect(pairs2[0]!.recall.songBeat, 'from the top: look A comes on inside scene 1').toBeLessThan(SCENE_BEATS);
    expect(pairs2[1]!.recall.songBeat, 'look B comes on at scene 2\'s beat, not before it').toBeGreaterThanOrEqual(SCENE_BEATS);
    // BACKDRAFT's own control showed each look in turn: A, then B.
    const shown2 = shownValues(run2.face.slice(faceMark), 'zoom');
    expect(shown2.length, `the ZOOM control showed: ${shown2.join(', ')}`).toBe(2);
    expect(shown2[0]).toBeCloseTo(LOOK_A.zoom, 3);
    expect(shown2[1]).toBeCloseTo(LOOK_B.zoom, 3);
    expect(await faceValue(zoom)).toBeCloseTo(LOOK_B.zoom, 3);
    expect(await stored(page)).toEqual({ thickness: LOOK_B.thickness, zoom: LOOK_B.zoom });
  });
});

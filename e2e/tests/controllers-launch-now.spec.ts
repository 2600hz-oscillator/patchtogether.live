// e2e/tests/controllers-launch-now.spec.ts
//
// The owner's ruling of 2026-12-26, in the running app: on the Launchpad, the
// Push 2 and the monome grid a double tap on a clip pad launches the clip NOW,
// and an edit made on the controller is undone by Cmd-Z.
//
// Each controller is its in-memory device; no MIDI or serial port is opened.
// Another lane plays a silent clip two minutes long, so a launch that waits for
// the loop cannot come on by itself while the test runs. "Before the next bar"
// is then the audio engine's own count: that clip has not come round yet.
// Every state of the taps is in control/controller-taps.test.ts.

import { test, expect, type Page } from '@playwright/test';
import { spawnPatch } from './_helpers';
import { SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { PUSH_CC_PERMANENT_BASE } from '../../packages/web/src/lib/control/push2/push2-map';
import { EDIT_EXIT_PAD, EDIT_PAD } from '../../packages/web/src/lib/control/monome/monome-map';

test.describe.configure({ mode: 'parallel', timeout: SLOW_BOOT_TEST_TIMEOUT_MS });

const CP = 'ln-cp';
const OUT = 'ln-out';
/** 128 sixteenths at 15 bpm: 128 seconds. */
const BPM = 15;

type Step = ['press' | 'release', number, number] | ['cc', number, number];
interface Surface {
  install: string;
  sim: string;
  /** Lane 1, slot 1. */
  pad: [number, number];
  /** Before the taps. */
  toGrid: Step[];
  /** Open the clip, tap one note pad, and go back to the clip grid. */
  editNote: Step[];
}
const GRID_LP = 92;
const GRID_PUSH = PUSH_CC_PERMANENT_BASE + 1;
const viaGrid = (cc: number): Pick<Surface, 'pad' | 'toGrid' | 'editNote'> => ({
  pad: [0, 7],
  toGrid: [['cc', cc, 127], ['cc', cc, 0]],
  editNote: [
    ['cc', cc, 127], ['press', 0, 7], ['release', 0, 7], ['cc', cc, 0],
    ['press', 5, 5], ['release', 5, 5],
    ['cc', cc, 127], ['cc', cc, 0],
  ],
});
const SURFACES: Record<string, Surface> = {
  Launchpad: { install: '__launchpadTestInstallSingle', sim: '__launchpadSingleSim', ...viaGrid(GRID_LP) },
  'Push 2': { install: '__push2TestInstall', sim: '__push2Sim', ...viaGrid(GRID_PUSH) },
  'monome grid': {
    install: '__monomeTestInstall',
    sim: '__monomeSim',
    pad: [0, 0],
    toGrid: [],
    editNote: [
      ['press', EDIT_PAD.x, EDIT_PAD.y], ['press', 0, 0], ['release', 0, 0], ['release', EDIT_PAD.x, EDIT_PAD.y],
      ['press', 5, 2], ['release', 5, 2],
      ['press', EDIT_EXIT_PAD.x, EDIT_EXIT_PAD.y], ['release', EDIT_EXIT_PAD.x, EDIT_EXIT_PAD.y],
    ],
  },
};

interface W {
  __patch: { nodes: Record<string, { data?: Record<string, unknown> } | undefined> };
  __ydoc: { transact: (fn: () => void) => void };
  __engine?: () => { read: (n: unknown, key: string) => unknown } | null;
}

/** Drive the simulated controller, all in one turn of the page. */
const drive = (page: Page, sim: string, steps: Step[]) =>
  page.evaluate(
    ({ sim, steps }) => {
      const s = (globalThis as unknown as Record<string, Record<string, (a: number, b: number) => void>>)[sim]!;
      for (const [what, a, b] of steps) s[what]!(a, b);
    },
    { sim, steps },
  );

const lanes = (page: Page) =>
  page.evaluate(
    ({ id }) => {
      const w = globalThis as unknown as W;
      const n = w.__patch.nodes[id];
      const d = n?.data as {
        playing?: unknown[]; queued?: unknown[]; queuedImmediate?: unknown[]; clips?: Record<string, { steps: unknown[] }>;
      };
      return {
        playing: d.playing?.[0] ?? null,
        queued: d.queued?.[0] ?? null,
        now: d.queuedImmediate?.[0] === true,
        notes: d.clips?.['0']?.steps.length ?? 0,
        /** The step the two-minute clip in lane 2 is on. */
        bar: Number(w.__engine?.()?.read(n, 'currentStep:1') ?? -1),
      };
    },
    { id: CP },
  );

/** The loudest sample at the rack's output right now. */
const outputPeak = (page: Page) =>
  page.evaluate((id) => {
    const w = globalThis as unknown as W;
    const snap = w.__engine?.()?.read(w.__patch.nodes[id], 'outputSnapshot') as { samples: Float32Array } | undefined;
    let peak = 0;
    for (const v of snap?.samples ?? []) peak = Math.max(peak, Math.abs(v));
    return peak;
  }, OUT);

for (const [name, s] of Object.entries(SURFACES)) {
  test(`${name}: a double tap is heard before the loop comes round, and Cmd-Z takes back a note, not the launch`, async ({ page }) => {
    await page.goto('/rack?seed=none');
    await spawnPatch(
      page,
      [
        { id: CP, type: 'clipplayer', position: { x: 60, y: 60 }, domain: 'audio',
          params: { quantize: 1, stepDiv: 2, gateLength: 1, octave: 0 } },
        { id: 'ln-vco', type: 'analogVco', position: { x: 360, y: 60 }, domain: 'audio' },
        { id: 'ln-vca', type: 'vca', position: { x: 640, y: 60 }, domain: 'audio', params: { base: 0, cvAmount: 1 } },
        { id: OUT, type: 'audioOut', position: { x: 920, y: 60 }, domain: 'audio' },
        { id: 'ln-tl', type: 'timelorde', position: { x: 60, y: 320 }, domain: 'audio', params: { running: 1, bpm: BPM } },
      ],
      [
        { id: 'e1', from: { nodeId: CP, portId: 'pitch1' }, to: { nodeId: 'ln-vco', portId: 'pitch' }, sourceType: 'polyPitchGate', targetType: 'pitch' },
        { id: 'e2', from: { nodeId: 'ln-vco', portId: 'sine' }, to: { nodeId: 'ln-vca', portId: 'audio' }, sourceType: 'audio', targetType: 'audio' },
        { id: 'e3', from: { nodeId: CP, portId: 'gate1' }, to: { nodeId: 'ln-vca', portId: 'cv' }, sourceType: 'gate', targetType: 'cv' },
        { id: 'e4', from: { nodeId: 'ln-vca', portId: 'audio' }, to: { nodeId: OUT, portId: 'L' }, sourceType: 'audio', targetType: 'audio' },
      ],
    );
    await page.evaluate((id) => {
      const w = globalThis as unknown as W;
      w.__ydoc.transact(() => {
        w.__patch.nodes[id]!.data = {
          clips: {
            // lane 1: one note held for the whole clip
            '0': { kind: 'note', lengthSteps: 16, root: 60, loop: true, steps: [{ step: 0, midi: 69, velocity: 127, lengthSteps: 16 }] },
            // lane 2: silent, two minutes long
            '64': { kind: 'note', lengthSteps: 128, root: 60, loop: true, steps: [] },
          },
          queued: [null, 0, null, null, null, null, null, null],
        };
      });
    }, CP);
    const installed = await page.evaluate(
      ([hook, id]) => (globalThis as unknown as Record<string, (id: string) => Promise<boolean>>)[hook!]!(id!),
      [s.install, CP],
    );
    expect(installed).toBe(true);
    await expect.poll(async () => (await lanes(page)).bar, { message: 'the long clip is running' }).toBeGreaterThanOrEqual(0);

    // A note entered on the controller, to undo at the end.
    const { notes } = await lanes(page);
    await drive(page, s.sim, s.editNote);
    expect((await lanes(page)).notes).toBe(notes + 1);

    // One tap waits for the loop.
    const tap: Step[] = [['press', ...s.pad], ['release', ...s.pad]];
    await drive(page, s.sim, [...s.toGrid, ...tap]);
    expect(await lanes(page)).toMatchObject({ queued: 0, now: false, playing: null });
    expect(await outputPeak(page)).toBeLessThan(0.01);
    const start = (await lanes(page)).bar;

    // Two quick ones do not. (The tap above may be too recent for the first of
    // these to be a first tap, so the pair begins after another pad.)
    const other: [number, number] = [6, 5];
    await drive(page, s.sim, [['press', ...other], ['release', ...other], ...tap, ...tap]);
    await expect.poll(() => outputPeak(page), { message: 'heard at the output' }).toBeGreaterThan(0.03);
    const after = await lanes(page);
    expect(after, 'playing, with nothing left to fire later').toMatchObject({ playing: 0, queued: null, now: false });
    expect(after.bar, 'the long clip has not come round').toBeGreaterThanOrEqual(start);
    expect(after.bar).toBeLessThan(127);

    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await lanes(page)).notes).toBe(notes);
    expect((await lanes(page)).playing, 'undo leaves the launch alone').toBe(0);
  });
}

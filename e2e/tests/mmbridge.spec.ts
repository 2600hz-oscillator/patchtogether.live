// MMBRIDGE, from a real source in the rack to the volts at a MetaModule's jacks.
//
// The far end is a pretend MetaModule (e2e/_helpers/midi.ts) that decodes the
// app's real bytes the way the firmware does. For the sound test it plays its
// first two jacks back into the app as notes, so the bytes themselves are heard.
//
// CANNOT SEE: a real MetaModule, a real USB cable, or when a voltage arrives.
//
// No real MIDI port and no real ES-9 helper is ever contacted.

import type { Page } from '@playwright/test';
import { test, expect } from './_fixtures';
import { spawnPatch, seedKriaGate, type SpawnEdge, type SpawnNode } from './_helpers';
import { readScopePeakOverWindow, describeScopeWindow, setNodeParams } from './_module-coverage-helpers';
import {
  METAMODULE_LOOP_IN,
  METAMODULE_OUT,
  grantMidiNow,
  installFakeMetaModule,
  metaModuleCcVolts,
  metaModuleDo,
  metaModuleHistory,
  metaModuleOpen,
  metaModulePlayRamp,
  metaModuleVolts,
  midiAccessCallCount,
  readMidiOutCaptured,
} from '../_helpers/midi';
import { ES9_JACK_1_CHANNEL, routeEs9ToMock, startMockEs9Bridge } from '../_helpers/mock-es9-bridge';

test.describe.configure({ mode: 'parallel' });

const MM = 'mm';
const SETTLE = { timeout: 20_000 };
const CV = 0;
const PITCH = 1;
const GATE = 2;
const LZX = 0;
const EURORACK = 1;

const bridge = (params: Record<string, number> = {}): SpawnNode => ({
  id: MM, type: 'mmbridge', position: { x: 620, y: 60 }, params,
});

function cable(from: string, to: string, type: string, targetType = type): SpawnEdge {
  const [a, b] = [from.split('.'), to.split('.')];
  return {
    id: `e-${from}-${to}`,
    from: { nodeId: a[0]!, portId: a[1]! },
    to: { nodeId: b[0]!, portId: b[1]! },
    sourceType: type,
    targetType,
  } as SpawnEdge;
}

const plate = (page: Page, id = MM) =>
  page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${id}"]`);
const state = (page: Page) => plate(page).getByTestId(`mmbridge-body-${MM}`);

async function openPlate(page: Page, id = MM): Promise<void> {
  await page.evaluate(
    (id) => (globalThis as unknown as { __openDockFullView(id: string): void }).__openDockFullView(id),
    id,
  );
  await expect(plate(page, id)).toBeVisible();
}

async function pressConnect(page: Page): Promise<void> {
  await plate(page).getByTestId('shell-cell-mmbridge-connect').click();
}

/** Boot with a pretend MetaModule, build the rack, press Connect. */
async function boot(
  page: Page,
  nodes: SpawnNode[],
  edges: SpawnEdge[],
  mock: Parameters<typeof installFakeMetaModule>[1] = {},
): Promise<void> {
  await installFakeMetaModule(page, mock);
  await page.goto('/rack?seed=none');
  await spawnPatch(page, nodes, edges);
  await openPlate(page);
}

const KRIA: SpawnNode = {
  id: 'seq', type: 'kria', position: { x: 40, y: 60 }, params: { bpm: 120, running: 1 },
};
/** Every step of the sequencer plays this one note: the third degree of C major
 *  from C3, which is E3, eight semitones under C4. */
const E3_DEGREE = 2;
const E3_VOLTS = -8 / 12;
const E3_HZ = 440 * 2 ** ((52 - 69) / 12);

const removeEdge = (page: Page, id: string) =>
  page.evaluate((id) => {
    const w = globalThis as unknown as {
      __patch: { edges: Record<string, unknown> };
      __ydoc: { transact(fn: () => void): void };
    };
    w.__ydoc.transact(() => { delete w.__patch.edges[id]; });
  }, id);

const out1 = async (page: Page): Promise<number> => (await metaModuleVolts(page))[0]!;

test('an LFO comes out inside each jack’s range, and class decides what it means', async ({
  page, errorWatch,
}) => {
  void errorWatch;
  await boot(
    page,
    [
      { id: 'lfo', type: 'lfo', position: { x: 40, y: 60 }, params: { rate: 4 } },
      bridge({
        out1_class: CV, out1_range: LZX,
        out2_class: CV, out2_range: EURORACK,
        out3_class: GATE, out3_range: LZX,
        out4_class: GATE, out4_range: EURORACK,
        out5_class: PITCH, out5_range: EURORACK,
      }),
    ],
    [1, 2, 3, 4, 5].map((n) => cable('lfo.phase0', `mm.out${n}`, 'cv')),
  );
  expect(await readMidiOutCaptured(page), 'nothing is sent before Connect').toEqual([]);
  expect(await midiAccessCallCount(page), 'nothing is asked for before Connect').toBe(0);

  await pressConnect(page);
  await expect(state(page)).toHaveAttribute('data-state', 'connected');
  await expect
    .poll(async () => (await metaModuleHistory(page))[1]!.length, SETTLE)
    .toBeGreaterThan(400);

  const jacks = await metaModuleHistory(page);
  const top = (j: number): number => Math.max(...jacks[j - 1]!);
  const bottom = (j: number): number => Math.min(...jacks[j - 1]!);
  const step = 10 / 16256;

  // cv, 0 to 1 V: the lower half of the wave is held at 0.
  expect(top(1)).toBeLessThanOrEqual(1);
  expect(top(1)).toBeGreaterThan(0.95);
  expect(bottom(1)).toBe(0);
  // cv, -5 to +5 V: the whole wave, times five.
  expect(top(2)).toBeLessThanOrEqual(5);
  expect(top(2)).toBeGreaterThan(4.75);
  expect(bottom(2)).toBeGreaterThanOrEqual(-5);
  expect(bottom(2)).toBeLessThan(-4.75);
  // gate: two levels and nothing between.
  const levels = (j: number): number[] =>
    [...new Set(jacks[j - 1]!.map((v) => Math.round(v * 100) / 100))].sort();
  expect(levels(3)).toEqual([0, 1]);
  expect(top(3)).toBeLessThanOrEqual(1);
  expect(levels(4)).toEqual([0, 5]);
  // pitch: volts as they are, not times five.
  expect(top(5)).toBeLessThanOrEqual(1 + step);
  expect(top(5)).toBeGreaterThan(0.95);
  expect(bottom(5)).toBeLessThan(-0.95);
  // No cable: 0 V.
  expect([...new Set(jacks[5]!)]).toEqual([0]);

  // Every message carries a time, and the busy ones a time still to come.
  const sent = await readMidiOutCaptured(page, METAMODULE_OUT.id);
  expect(sent.every((m) => typeof m.scheduledAt === 'number')).toBe(true);
  expect(Math.max(...sent.map((m) => m.scheduledAt! - m.at))).toBeGreaterThan(0);
});

test('a fast source is thinned out, never queued up, and the last value wins', async ({
  page, errorWatch,
}) => {
  void errorWatch;
  await boot(
    page,
    [
      { id: 'lfo', type: 'lfo', position: { x: 40, y: 60 }, params: { rate: 100 } },
      bridge({ out1_range: EURORACK }),
    ],
    [cable('lfo.phase0', 'mm.out1', 'cv')],
  );
  await pressConnect(page);
  const jack1Times = async (): Promise<number[]> =>
    (await readMidiOutCaptured(page, METAMODULE_OUT.id))
      .filter((m) => m.bytes.length <= 6 && (m.bytes[1] === 20 || m.bytes[1] === 52))
      .map((m) => m.scheduledAt!);
  await expect.poll(async () => (await jack1Times()).length, SETTLE).toBeGreaterThan(200);

  // Hold the page still, so the audio thread's reports pile up and land at once.
  const before = (await jack1Times()).length;
  await page.evaluate(() => {
    const until = performance.now() + 400;
    while (performance.now() < until) { /* busy on purpose */ }
  });
  await expect.poll(async () => (await jack1Times()).length, SETTLE).toBeGreaterThan(before + 100);

  const times = await jack1Times();
  const gaps = times.slice(1).map((t, i) => t - times[i]!);
  expect(Math.min(...gaps), 'two messages for one jack are at least 3 ms apart').toBeGreaterThan(2.99);
  const merged = await page.evaluate((id) => {
    const w = globalThis as unknown as {
      __patch: { nodes: Record<string, unknown> };
      __engine(): { read(node: unknown, key: string): { merged: number } };
    };
    return w.__engine().read(w.__patch.nodes[id], 'stats').merged;
  }, MM);
  expect(merged, 'the pile-up was thinned out').toBeGreaterThan(0);

  // Stop the wave: the jack ends where the wave ended, not one message short.
  await setNodeParams(page, 'lfo', { depth: 0 });
  await expect.poll(() => out1(page), SETTLE).toBe(0);
});

test('jacks go to 0 V when the cable is pulled, come back with it, and go to 0 V when the module is removed', async ({
  page, errorWatch,
}) => {
  void errorWatch;
  await boot(
    page,
    [KRIA, bridge({ out1_class: PITCH, out1_range: EURORACK })],
    [cable('seq.pitch1', 'mm.out1', 'pitch', 'cv')],
  );
  await seedKriaGate(page, 'seq', { note: E3_DEGREE });
  await pressConnect(page);
  await expect.poll(() => out1(page), SETTLE).toBeCloseTo(E3_VOLTS, 2);

  await metaModuleDo(page, 'unplug');
  await expect(state(page)).toHaveAttribute('data-state', 'lost');
  // The zero line goes with the rest, so this is 0 V and not -5.
  expect(await metaModuleVolts(page)).toEqual(Array(8).fill(0));

  await metaModuleDo(page, 'plug');
  await expect(state(page), 'no second press').toHaveAttribute('data-state', 'connected');
  await expect.poll(() => out1(page), SETTLE).toBeCloseTo(E3_VOLTS, 2);

  await page.evaluate((id) => {
    const w = globalThis as unknown as {
      __patch: { nodes: Record<string, unknown>; edges: Record<string, unknown> };
      __ydoc: { transact(fn: () => void): void };
    };
    w.__ydoc.transact(() => {
      for (const e of Object.keys(w.__patch.edges)) delete w.__patch.edges[e];
      delete w.__patch.nodes[id];
    });
  }, MM);
  await expect.poll(() => metaModuleVolts(page), SETTLE).toEqual(Array(8).fill(0));
});

test.describe('sound through the bridge', () => {
  const rack: SpawnNode[] = [
    KRIA,
    bridge({
      out1_class: PITCH, out1_range: EURORACK,
      out2_class: GATE, out2_range: EURORACK,
    }),
    { id: 'notes', type: 'midiCvBuddy', position: { x: 40, y: 420 } },
    { id: 'vco', type: 'analogVco', position: { x: 340, y: 420 } },
    { id: 'vca', type: 'vca', position: { x: 640, y: 420 }, params: { base: 0, cvAmount: 1 } },
    { id: 'heard', type: 'scope', position: { x: 940, y: 420 } },
    { id: 'tone', type: 'scope', position: { x: 940, y: 60 } },
  ];
  const pitchCable = cable('seq.pitch1', 'mm.out1', 'pitch', 'cv');
  const gateCable = cable('seq.gate1', 'mm.out2', 'gate', 'cv');
  const voice = [
    cable('notes.pitch_cv', 'vco.pitch', 'cv', 'pitch'),
    cable('notes.gate', 'vca.cv', 'gate', 'cv'),
    cable('vco.sine', 'vca.audio', 'audio'),
    cable('vco.sine', 'tone.ch1', 'audio'),
    cable('vca.audio', 'heard.ch1', 'audio'),
  ];

  async function play(page: Page, edges: SpawnEdge[]): Promise<void> {
    await boot(page, rack, edges);
    await seedKriaGate(page, 'seq', { note: E3_DEGREE });
    await pressConnect(page);
    await expect(state(page)).toHaveAttribute('data-state', 'connected');
    // The keyboard module listens to the port the notes come back on.
    await openPlate(page, 'notes');
    await plate(page, 'notes').getByTestId('shell-cell-midi-cv-buddy-connect').click();
    const input = plate(page, 'notes').getByTestId('midi-cv-buddy-device-select-notes');
    await input.selectOption(METAMODULE_LOOP_IN.id);
    await expect(input).toHaveValue(METAMODULE_LOOP_IN.id);
  }

  /** Hertz on the oscillator, from the zero crossings in one scope frame. */
  const toneHz = (page: Page): Promise<number> =>
    page.evaluate(() => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, unknown> };
        __engine(): { read(n: unknown, k: string): { ch1: Float32Array; sampleRate: number } };
      };
      const { ch1, sampleRate } = w.__engine().read(w.__patch.nodes['tone'], 'snapshot');
      const ups: number[] = [];
      for (let i = 1; i < ch1.length; i++) {
        const [a, b] = [ch1[i - 1]!, ch1[i]!];
        if (a < 0 && b >= 0) ups.push(i - 1 + a / (a - b));
      }
      return ups.length < 2 ? 0 : (sampleRate * (ups.length - 1)) / (ups.at(-1)! - ups[0]!);
    });

  test('a sequencer’s notes go out as volts, come back as notes and are heard at the right pitch', async ({
    page, errorWatch,
  }) => {
    void errorWatch;
    test.setTimeout(60_000);
    await play(page, [pitchCable, gateCable, ...voice]);
    const w = await readScopePeakOverWindow(page, 'heard', 15_000, { untilPeak: 0.1 });
    expect(w.peak, describeScopeWindow(w)).toBeGreaterThan(0.1);
    // It sat at C4 before the first note arrived, a third higher.
    await expect
      .poll(async () => Math.abs((await toneHz(page)) / E3_HZ - 1), SETTLE)
      .toBeLessThan(0.01);
  });

  test('NEGATIVE CONTROL: without the gate cable the same rack is silent', async ({
    page, errorWatch,
  }) => {
    void errorWatch;
    test.setTimeout(60_000);
    await play(page, [pitchCable, ...voice]);
    // Pitch still goes out, and the oscillator still runs.
    await expect.poll(() => out1(page), SETTLE).toBeCloseTo(E3_VOLTS, 2);
    await expect.poll(() => toneHz(page), SETTLE).toBeGreaterThan(200);
    const w = await readScopePeakOverWindow(page, 'heard', 2_000);
    expect(w.peak, describeScopeWindow(w)).toBeLessThan(0.001);
  });
});

test('the ES-9 plays on untouched while the bridge sends', async ({ page, errorWatch }) => {
  void errorWatch;
  test.setTimeout(90_000);
  const es9 = await startMockEs9Bridge();
  try {
    await routeEs9ToMock(page, es9.url);
    const sound = cable('vco.sine', 'es9.out1', 'audio');
    await boot(
      page,
      [
        { id: 'vco', type: 'analogVco', position: { x: 40, y: 420 } },
        { id: 'es9', type: 'es9', position: { x: 340, y: 420 } },
        { id: 'lfo', type: 'lfo', position: { x: 40, y: 60 }, params: { rate: 50 } },
        bridge(Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [`out${n}_range`, EURORACK]))),
      ],
      [sound, ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => cable('lfo.phase0', `mm.out${n}`, 'cv'))],
    );
    const jack1 = es9.heard(ES9_JACK_1_CHANNEL);
    const CHUNK = 2048;
    const rms = (from: number, to = from + CHUNK): number =>
      Math.sqrt(jack1.slice(from, to).reduce((sum, x) => sum + x * x, 0) / (to - from));
    const latest = (): number => (jack1.length < CHUNK ? 0 : rms(jack1.length - CHUNK));
    await expect.poll(latest, { timeout: 30_000 }).toBeGreaterThan(0.1);
    const steady = jack1.length;
    await expect.poll(() => jack1.length, SETTLE).toBeGreaterThan(steady + es9.rate());
    const alone = rms(steady, steady + es9.rate());

    await pressConnect(page);
    await expect.poll(async () => (await metaModuleHistory(page))[0]!.length, SETTLE).toBeGreaterThan(200);
    const from = jack1.length;
    await expect.poll(() => jack1.length, SETTLE).toBeGreaterThan(from + 2 * es9.rate());
    expect(await midiAccessCallCount(page)).toBe(1);

    // Same level all the way through, block by block: no gap, no jump.
    for (let at = from; at + CHUNK <= from + 2 * es9.rate(); at += CHUNK) {
      expect(Math.abs(rms(at) / alone - 1), `level at sample ${at - from}`).toBeLessThan(0.1);
    }
    // And nothing of the bridge's own signal on any other ES-9 output.
    for (let c = 0; c < 16; c++) {
      if (c === ES9_JACK_1_CHANNEL) continue;
      expect(es9.heard(c).every((x) => x === 0), `channel ${c}`).toBe(true);
    }

    // Negative control: this really is that cable, and the bridge runs without it.
    await removeEdge(page, sound.id);
    await expect.poll(latest, SETTLE).toBeLessThan(0.001);
    const sent = (await readMidiOutCaptured(page)).length;
    await expect.poll(async () => (await readMidiOutCaptured(page)).length, SETTLE).toBeGreaterThan(sent);
  } finally {
    await es9.close();
  }
});

test.describe('what the face says', () => {
  const status = (page: Page) => plate(page).getByTestId(`mmbridge-status-${MM}`);

  test('a browser without MIDI', async ({ page, errorWatch }) => {
    void errorWatch;
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'requestMIDIAccess', { value: undefined });
    });
    await page.goto('/rack?seed=none');
    await spawnPatch(page, [bridge()]);
    await openPlate(page);
    await pressConnect(page);
    await expect(state(page)).toHaveAttribute('data-state', 'unsupported');
    await expect(status(page)).toContainText('Use Chrome or Edge');
  });

  test('MIDI refused', async ({ page, errorWatch }) => {
    void errorWatch;
    await boot(page, [bridge()], [], { grant: 'deny' });
    await pressConnect(page);
    await expect(state(page)).toHaveAttribute('data-state', 'refused');
    await expect(status(page)).toContainText('MIDI is not allowed');
  });

  test('MIDI allowed late still connects', async ({ page, errorWatch }) => {
    void errorWatch;
    await boot(page, [bridge()], [], { grant: 'hang' });
    await pressConnect(page);
    await expect(state(page)).toHaveAttribute('data-state', 'asking');
    await expect(state(page)).toHaveAttribute('data-state', 'no-prompt', SETTLE);
    await expect(status(page)).toContainText('did not ask about MIDI');
    await grantMidiNow(page);
    await expect(state(page)).toHaveAttribute('data-state', 'connected');
  });

  test('no MetaModule, then one is plugged in', async ({ page, errorWatch }) => {
    void errorWatch;
    await boot(page, [bridge()], [], { plugged: false });
    await pressConnect(page);
    await expect(state(page)).toHaveAttribute('data-state', 'not-found');
    await expect(status(page)).toContainText('No MetaModule found');
    await expect(plate(page).getByRole('link', { name: 'Download PT Bridge 1' })).toBeVisible();
    await metaModuleDo(page, 'plug');
    await expect(state(page)).toHaveAttribute('data-state', 'connected');
  });

  test('the wrong patch is loaded, then the right one', async ({ page, errorWatch }) => {
    void errorWatch;
    await boot(page, [bridge()], []);
    await metaModuleDo(page, 'stop answering');
    await pressConnect(page);
    await expect(state(page)).toHaveAttribute('data-state', 'no-answer', SETTLE);
    await expect(status(page)).toContainText('Open PT Bridge 1');
    await metaModuleDo(page, 'start answering');
    await expect(state(page)).toHaveAttribute('data-state', 'connected', SETTLE);
    await expect(status(page)).toContainText('The bridge patch is playing');
  });
});

test.describe('the sync patch, fed a pretend field ramp', () => {
  const FIELD = 1600;
  const status = (page: Page) => plate(page).getByTestId(`mmbridge-status-${MM}`);
  const field = (page: Page) => metaModulePlayRamp(page, FIELD, 'running');
  /** Out 1's level and bars, as the MetaModule has them. */
  const LEVEL_CC = 29;
  const BARS_CC = 107;

  async function start(page: Page, params: Record<string, number>): Promise<void> {
    await boot(page, [bridge(params)], [], { patch: 'sync' });
    await pressConnect(page);
    await expect(state(page)).toHaveAttribute('data-state', 'connected');
    await expect.poll(() => metaModuleCcVolts(page, LEVEL_CC), SETTLE).toBeCloseTo(10 * (params.sync1_level ?? 1), 2);
    // Line the ramp up, so that every later call starts at the top of a field.
    await metaModulePlayRamp(page, 3 * FIELD - 1, 'running');
  }

  test('every field is the same, and a change waits for the next field', async ({ page, errorWatch }) => {
    void errorWatch;
    await start(page, {
      sync1_bars: 3, sync1_phase: 0.2, sync1_shape: 0.5, sync1_level: 0.8,
      sync2_bars: 7, sync2_shape: 1,
      sync3_level: 0,
    });
    const first = await field(page);
    expect(await field(page)).toEqual(first);
    expect(await field(page)).toEqual(first);
    expect(Math.max(...first[0]!)).toBeCloseTo(0.8, 2);
    expect(Math.max(...first[1]!)).toBeCloseTo(1, 2);
    expect(Math.max(...first[2]!)).toBe(0);

    // Turn the controls with the field half drawn, and wait until they arrive.
    const top = await metaModulePlayRamp(page, FIELD / 2, 'running');
    expect(top[0]).toEqual(first[0]!.slice(0, FIELD / 2));
    await setNodeParams(page, MM, { sync1_bars: 9, sync1_level: 0.4 });
    await expect.poll(() => metaModuleCcVolts(page, LEVEL_CC), SETTLE).toBeCloseTo(4, 2);
    await expect.poll(() => metaModuleCcVolts(page, BARS_CC), SETTLE).toBeCloseTo((34 * 10) / 127, 3);
    const bottom = await metaModulePlayRamp(page, FIELD / 2, 'running');
    expect(bottom[0], 'the field in progress is finished as it began').toEqual(first[0]!.slice(FIELD / 2));

    const next = await field(page);
    expect(Math.max(...next[0]!)).toBeCloseTo(0.4, 2);
    const rises = next[0]!.filter((v, i, all) => v > 0.2 && all[i - 1]! <= 0.2).length;
    expect(rises).toBe(9);
    expect(next[1], 'the other output did not move').toEqual(first[1]);
    expect(await field(page)).toEqual(next);
  });

  /** A steady voltage to patch: a joystick held still at `x`. */
  const stick = (x: number): SpawnNode => ({
    id: 'stick', type: 'joystick', position: { x: 40, y: 60 }, params: { pos_x: x, pos_y: 0 },
  });
  /** Each control's first CC, and a knob place with room on both sides. */
  const CV_CONTROLS = [
    ['phase', 14, 0.25],
    ['shape', 17, 0.5],
    ['level', 29, 0.5],
  ] as const;
  const KNOBS = Object.fromEntries(
    [1, 2, 3].flatMap((n) => CV_CONTROLS.map(([c, , knob]) => [`sync${n}_${c}`, knob])),
  );
  const addEdge = (page: Page, edge: SpawnEdge) =>
    page.evaluate((edge) => {
      const w = globalThis as unknown as {
        __patch: { edges: Record<string, unknown> };
        __ydoc: { transact(fn: () => void): void };
      };
      const { from, to, ...rest } = edge;
      w.__ydoc.transact(() => { w.__patch.edges[edge.id] = { ...rest, source: from, target: to }; });
    }, edge);

  test('a cable into each sync input moves its own output and no other, at the next field', async ({
    page, errorWatch,
  }) => {
    void errorWatch;
    test.setTimeout(90_000);
    await boot(page, [stick(0.5), bridge(KNOBS)], [], { patch: 'sync' });
    await pressConnect(page);
    await expect.poll(() => metaModuleCcVolts(page, LEVEL_CC), SETTLE).toBeCloseTo(5, 2);
    await metaModulePlayRamp(page, 3 * FIELD - 1, 'running');
    const rest = await field(page);

    for (const n of [1, 2, 3]) {
      for (const [control, firstCc, knob] of CV_CONTROLS) {
        const name = `sync${n}_${control}_cv`;
        const cc = firstCc + n - 1;
        const wire = cable('stick.x', `mm.${name}`, 'cv');
        const top = await metaModulePlayRamp(page, FIELD / 2, 'running');
        await addEdge(page, wire);
        // Half of the cable's +1 is a quarter of the range, on top of the knob.
        await expect.poll(() => metaModuleCcVolts(page, cc), SETTLE).toBeCloseTo(10 * (knob + 0.25), 1);
        const bottom = await metaModulePlayRamp(page, FIELD / 2, 'running');
        expect([0, 1, 2].map((o) => [...top[o]!, ...bottom[o]!]), `${name}: this field is left alone`).toEqual(rest);
        const next = await field(page);
        for (const o of [0, 1, 2]) {
          const moved = next[o]!.some((v, i) => Math.abs(v - rest[o]![i]!) > 0.02);
          expect(moved, `${name} on Out ${o + 1}`).toBe(o === n - 1);
        }
        await removeEdge(page, wire.id);
        await expect.poll(() => metaModuleCcVolts(page, cc), SETTLE).toBeCloseTo(10 * knob, 2);
        // One field for the change to land, and then it is as it was.
        await field(page);
        expect(await field(page), `${name}: back where the knob is`).toEqual(rest);
      }
    }
  });

  test('each patch plays its own jacks, says which, and is told everything when it is opened', async ({
    page, errorWatch,
  }) => {
    void errorWatch;
    await boot(
      page,
      [stick(0.5), bridge({ out1_range: EURORACK, out5_range: EURORACK, sync1_level: 0.5 })],
      [cable('stick.x', 'mm.out1', 'cv'), cable('stick.x', 'mm.out5', 'cv')],
      { patch: 'sync-jacks' },
    );
    const only = (v: Record<number, number>): number[] =>
      Array.from({ length: 8 }, (_, j) => v[j + 1] ?? 0);
    const jacks = async (): Promise<number[]> =>
      (await metaModuleVolts(page)).map((v) => Math.round(v * 100) / 100);
    await pressConnect(page);
    await expect(status(page)).toContainText('PT Sync Jacks 1 is playing', SETTLE);
    await expect(status(page)).toContainText('out4 to out8 are live');
    await expect.poll(jacks, SETTLE).toEqual(only({ 5: 2.5 }));
    await metaModulePlayRamp(page, 3 * FIELD - 1, 'running');
    expect(Math.max(...(await field(page))[0]!)).toBeCloseTo(0.5, 2);

    // Opening a patch wipes what it was told. The volts come back by themselves,
    // and not 5 V too high.
    await metaModuleOpen(page, 'bridge');
    await expect(status(page)).toContainText('Sending eight voltages', SETTLE);
    await expect.poll(jacks, SETTLE).toEqual(only({ 1: 2.5, 5: 2.5 }));

    await metaModuleOpen(page, 'sync');
    await expect(status(page)).toContainText('PT Sync 1 is playing', SETTLE);
    await expect(status(page)).toContainText('Cables into out1 to out8 do nothing');
    expect(await jacks()).toEqual(only({}));
    await expect.poll(() => metaModuleCcVolts(page, LEVEL_CC), SETTLE).toBeCloseTo(5, 2);
  });

  test('outputs stay inside 0 to 1 V, even for a saved rack with wild numbers', async ({ page, errorWatch }) => {
    void errorWatch;
    await start(page, {
      sync1_bars: 900, sync1_phase: -7, sync1_shape: 40, sync1_level: 1,
      sync2_bars: -3, sync2_level: 12, sync3_shape: -1, sync3_level: -5,
    });
    const drawn = await field(page);
    for (const out of drawn) {
      expect(Math.min(...out)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...out)).toBeLessThanOrEqual(1);
    }
    expect(Math.max(...drawn[1]!), 'too bright is held at 1 V').toBeCloseTo(1, 3);
    expect(Math.max(...drawn[2]!), 'below zero is dark').toBe(0);
  });

  test('the ramp stops: 0 V and a plain word, then it comes back', async ({ page, errorWatch }) => {
    void errorWatch;
    await start(page, {});
    const lamp = plate(page).getByTestId(`mmbridge-led-ramp-${MM}`);
    await expect(status(page)).toContainText('a ramp is reaching In 2', SETTLE);
    await expect(lamp).toBeVisible();

    for (const ramp of ['stuck', 'unpatched'] as const) {
      await metaModulePlayRamp(page, 48_000, ramp);
      await expect(status(page)).toContainText('no ramp is reaching In 2', SETTLE);
      const quiet = await metaModulePlayRamp(page, 24_000, ramp);
      expect(quiet.flat().every((v) => v === 0), ramp).toBe(true);

      await metaModulePlayRamp(page, 3 * FIELD, 'running');
      await expect(status(page)).toContainText('a ramp is reaching In 2', SETTLE);
      expect(Math.max(...(await field(page))[0]!)).toBeCloseTo(1, 2);
    }
  });

  test('NEGATIVE CONTROL: the bridge patch gets no sync controls and says nothing of a ramp', async ({
    page, errorWatch,
  }) => {
    void errorWatch;
    await boot(page, [bridge({ sync1_level: 1 })], []);
    await pressConnect(page);
    await expect(state(page)).toHaveAttribute('data-state', 'connected');
    await setNodeParams(page, MM, { sync1_bars: 9 });
    // Two more pings, so there has been time for a wrong message.
    const pings = async (): Promise<number> =>
      (await readMidiOutCaptured(page, METAMODULE_OUT.id)).filter((m) => m.bytes[1] === 102).length;
    const before = await pings();
    await expect.poll(pings, SETTLE).toBeGreaterThan(before + 1);
    expect(await metaModuleCcVolts(page, LEVEL_CC)).toBe(0);
    expect(await metaModuleCcVolts(page, BARS_CC)).toBe(0);
    await expect(status(page)).toContainText('The bridge patch is playing');
    await expect(plate(page).getByTestId(`mmbridge-led-ramp-${MM}`)).toHaveCount(0);
  });
});

test('a saved rack opens with its settings, asks for nothing and sends nothing', async ({
  page, errorWatch,
}) => {
  void errorWatch;
  const saved = { out1_class: PITCH, out1_range: EURORACK, out8_class: GATE, delayMs: -12 };
  await boot(page, [bridge(saved)], [], { plugged: false });
  const file = await page.evaluate(() =>
    (globalThis as unknown as { __persistence: { save(): unknown } }).__persistence.save(),
  );
  await page.reload();
  await page.waitForFunction(() => {
    const w = globalThis as unknown as { __ensureEngine?: unknown; __persistence?: unknown };
    return typeof w.__ensureEngine === 'function' && !!w.__persistence;
  });
  await page.evaluate(async (file) => {
    const w = globalThis as unknown as {
      __ensureEngine(): Promise<unknown>;
      __persistence: { load(file: unknown): unknown };
    };
    await w.__ensureEngine();
    if (w.__persistence.load(file) === null) throw new Error('the rack was refused');
  }, file);
  await openPlate(page);
  await expect(state(page)).toHaveAttribute('data-state', 'off');
  await expect(plate(page).getByTestId(`mmbridge-status-${MM}`)).toContainText('Not connected here');
  const params = await page.evaluate(
    (id) => ({
      ...(globalThis as unknown as { __patch: { nodes: Record<string, { params: object }> } })
        .__patch.nodes[id]!.params,
    }),
    MM,
  );
  expect(params).toMatchObject(saved);
  expect(await midiAccessCallCount(page)).toBe(0);
  expect(await readMidiOutCaptured(page)).toEqual([]);
});

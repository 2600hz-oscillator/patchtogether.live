import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canConnectToPort } from '$lib/graph/types';
import { createFakeMetaModule } from '$lib/metamodule/fake-metamodule';
import { mmLinkFor } from '$lib/metamodule/link';
import { syncCvNumber, voltsToNumber } from '$lib/metamodule/wire';
import {
  MM_CLASS_OPTIONS,
  MM_RANGE_OPTIONS,
  MM_RANGE_PARAM_IDS,
  mmTapConfig,
  mmbridgeDef,
} from './mmbridge';

/** What saved racks hold. A change here breaks them: add, never alter. */
describe('the saved-rack contract', () => {
  it('ids, ranges and defaults', () => {
    expect(mmbridgeDef.type).toBe('mmbridge');
    expect(mmbridgeDef.maxInstances).toBe(1);
    expect(mmbridgeDef.inputs.map((p) => `${p.id}:${p.type}`)).toEqual(
      [
        ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `out${n}:cv`),
        ...[1, 2, 3].flatMap((n) => [
          `sync${n}_phase_cv:cv`,
          `sync${n}_shape_cv:cv`,
          `sync${n}_level_cv:cv`,
        ]),
      ],
    );
    expect(mmbridgeDef.outputs).toEqual([]);
    expect(mmbridgeDef.params.map((p) => [p.id, p.min, p.max, p.defaultValue])).toEqual([
      ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => [
        [`out${n}_class`, 0, 2, 0],
        [`out${n}_range`, 0, 1, 0],
      ]),
      ['delayMs', -50, 50, 0],
      ...[1, 2, 3].flatMap((n) => [
        [`sync${n}_bars`, 1, 32, 4],
        [`sync${n}_phase`, 0, 1, 0],
        [`sync${n}_shape`, 0, 1, 0],
        [`sync${n}_level`, 0, 1, 1],
      ]),
    ]);
    expect(MM_RANGE_PARAM_IDS).toEqual(
      mmbridgeDef.params.map((p) => p.id).filter((id) => id.endsWith('_range')),
    );
  });

  it('the numbers behind each name', () => {
    expect(MM_CLASS_OPTIONS.map((o) => `${o.value} ${o.label}`)).toEqual([
      '0 cv',
      '1 pitch',
      '2 gate',
    ]);
    expect(MM_RANGE_OPTIONS.map((o) => `${o.value} ${o.label}`)).toEqual(['0 0–1 V', '1 ±5 V']);
  });

  it('an old rack with nothing saved gets cv at 0 to 1 V', () => {
    expect(mmTapConfig(undefined)).toEqual({ classes: Array(8).fill(0), ranges: Array(8).fill(0) });
    expect(mmTapConfig({ out3_class: 2, out3_range: 1 })).toEqual({
      classes: [0, 0, 2, 0, 0, 0, 0, 0],
      ranges: [0, 0, 1, 0, 0, 0, 0, 0],
    });
  });
});

it('takes cv, pitch and gate cables, and refuses sound', () => {
  const jack = mmbridgeDef.inputs[0]!;
  for (const type of ['cv', 'pitch', 'gate'] as const) {
    expect(canConnectToPort(type, jack), type).toBe(true);
  }
  expect(canConnectToPort('audio', jack)).toBe(false);
});

describe('the factory', () => {
  interface Tap {
    options: { processorOptions: unknown };
    port: { postMessage: ReturnType<typeof vi.fn>; onmessage: ((e: unknown) => void) | null };
  }
  let tap: Tap;
  let mm = createFakeMetaModule();

  function fakeCtx() {
    const listeners = new Set<() => void>();
    return {
      state: 'running',
      currentTime: 1,
      sampleRate: 48000,
      destination: {},
      audioWorklet: { addModule: vi.fn(async () => {}) },
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }),
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
      resumeNow: () => listeners.forEach((fn) => fn()),
      listeners,
    };
  }

  beforeEach(() => {
    mm = createFakeMetaModule();
    vi.stubGlobal(
      'AudioWorkletNode',
      class extends EventTarget {
        port = { postMessage: vi.fn(), onmessage: null };
        connect = vi.fn();
        disconnect = vi.fn();
        constructor(
          _ctx: unknown,
          _name: string,
          public options: Tap['options'],
        ) {
          super();
          tap = this as unknown as Tap;
        }
      },
    );
    const input = {
      name: 'MetaModule MIDI',
      state: 'connected',
      onmidimessage: null as ((e: unknown) => void) | null,
    };
    const out = {
      name: 'MetaModule MIDI',
      state: 'connected',
      send(d: ArrayLike<number>) {
        for (const data of mm.receive(d)) input.onmidimessage?.({ data });
      },
    };
    vi.stubGlobal('navigator', {
      requestMIDIAccess: async () => ({
        inputs: new Map([['i', input]]),
        outputs: new Map([['o', out]]),
        onstatechange: null,
      }),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const make = (ctx: any, params = {}) =>
    mmbridgeDef.factory(ctx, { id: 'mm1', type: 'mmbridge', params } as never);

  it('maps each jack to its own tap input and starts with the saved classes', async () => {
    const h = await make(fakeCtx(), { out1_class: 1 });
    expect([...h.inputs].map(([id, t]) => [id, t.input])).toEqual(
      mmbridgeDef.inputs.map((p, i) => [p.id, i]),
    );
    expect(tap.options.processorOptions).toEqual(mmTapConfig({ out1_class: 1 }));
    h.setParam('out1_range', 1);
    expect(tap.port.postMessage).toHaveBeenLastCalledWith({
      type: 'config',
      ...mmTapConfig({ out1_class: 1, out1_range: 1 }),
    });
    h.dispose();
  });

  it('sends what the tap saw, says it again when sound resumes, and ends at 0 V', async () => {
    const ctx = fakeCtx();
    const h = await make(ctx);
    tap.port.onmessage!({
      data: { type: 'changes', frames: [48000], jacks: [5], numbers: [voltsToNumber(1)] },
    });
    await mmLinkFor('mm1')!.connect();
    expect(mm.volts(5)).toBeCloseTo(1, 3);

    mm.unplug(); // the fake forgets; the port is still there
    ctx.resumeNow();
    expect(mm.volts(5)).toBeCloseTo(1, 3);

    h.dispose();
    expect(mm.volts(5)).toBe(0);
    expect(mmLinkFor('mm1')).toBeUndefined();
    expect(ctx.listeners.size).toBe(0);
    expect(tap.port.postMessage).toHaveBeenLastCalledWith({ type: 'dispose' });
  });

  it('sends the sync controls to the sync patch: saved ones, defaults, and a turned knob', async () => {
    mm.patch = 'sync';
    const ramp = (t: number): number => (t % 1600) / 1600;
    const brightest = (output: number): number =>
      Math.max(...mm.play(4800, ramp).outs.slice(3200).map((o) => o[output]!));
    const h = await make(fakeCtx(), { sync2_level: 0.25 });
    expect(brightest(0), 'nothing before Connect').toBe(0);
    await mmLinkFor('mm1')!.connect();
    expect(brightest(0)).toBeCloseTo(1, 2);
    expect(brightest(1)).toBeCloseTo(0.25, 2);
    h.setParam('sync1_level', 0.5);
    // Two messages for one control are kept a few milliseconds apart.
    await vi.waitFor(() => expect(brightest(0)).toBeCloseTo(0.5, 2));
    // A cable adds to the knob: half way down from 0.5.
    const lane = mmbridgeDef.inputs.findIndex((p) => p.id === 'sync1_level_cv');
    tap.port.onmessage!({
      data: { type: 'changes', frames: [48000], jacks: [lane], numbers: [syncCvNumber(-0.5)] },
    });
    await vi.waitFor(() => expect(brightest(0)).toBeCloseTo(0.25, 2));
    h.dispose();
    expect(brightest(0)).toBe(0);
  });
});

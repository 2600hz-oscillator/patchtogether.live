// SCORE, CARTESIAN, MOOG 960, TIMELORDE, MIDI CV BUDDY OUT and WAVESCULPT: a known
// number of pulses in, the same number of actions out, through the REAL factories
// and their real tick. Same method as game-trigger-inputs.test.ts.
//
// Two of these were wrong before they moved to the shared counter. WAVESCULPT read
// one sample every 8 ms, so a 5 ms gate could fall between two reads. MIDI CV BUDDY
// OUT dropped any mono gate that rose and fell inside one tick.
//
// Those two inputs are GATES, so each also has a test that a held gate is held.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  ticks: new Set<() => void>(),
  sent: [] as number[][],
}));
vi.mock('$lib/audio/scheduler-clock', () => ({
  SCHEDULER_TICK_MS: 25,
  getSchedulerClock: () => ({
    subscribe: (fn: () => void) => {
      hoisted.ticks.add(fn);
      return () => { hoisted.ticks.delete(fn); };
    },
    usingWorker: false,
    dispose: () => {},
  }),
}));
vi.mock('$lib/audio/midi-access', async (original) => ({
  ...(await original<typeof import('$lib/audio/midi-access')>()),
  requestMidiAccess: async () => ({
    kind: 'granted',
    access: {
      outputs: new Map([['fake', { id: 'fake', name: 'fake', state: 'connected', send: (b: number[]) => hoisted.sent.push(b) }]]),
      onstatechange: null,
    },
  }),
}));
vi.mock('$lib/audio/faust-runtime', async () => {
  const { FakeNode } = await import('$lib/audio/fake-ring-context');
  return {
    instantiateFaustModule: async () => Object.assign(new FakeNode(), { parameters: new Map() }),
  };
});

import { FakeCtx, FakeNode, FakeSplitter, TICK_S, pulses, tailSampleCount, walkingStarts } from '$lib/audio/fake-ring-context';
import { patch as livePatch } from '$lib/graph/store';
import type { AudioModuleDef } from '$lib/audio/module-registry';
import type { AudioDomainNodeHandle } from '$lib/audio/engine';
import { scoreDef } from './score';
import { cartesianDef } from './cartesian';
import { moog960Def } from './moog960';
import { timelordeDef } from './timelorde';
import { midiOutBuddyDef, type MidiOutBuddyApi } from './midi-out-buddy';
import { wavesculptDef } from './wavesculpt';

let live: AudioDomainNodeHandle | null = null;

function clearPatch() {
  for (const k of Object.keys(livePatch.nodes)) delete livePatch.nodes[k];
  for (const k of Object.keys(livePatch.edges)) delete livePatch.edges[k];
}

async function rig(def: AudioModuleDef, params: Record<string, number> = {}) {
  const ctx = new FakeCtx();
  const node = { id: 'm', type: def.type, domain: 'audio', position: { x: 0, y: 0 }, params, data: {} };
  livePatch.nodes['m'] = node as never;
  const handle = await def.factory(ctx as never, node as never);
  live = handle;
  return {
    ctx,
    handle,
    read: (key: string) => handle.read!(key) as number,
    param: (id: string) => livePatch.nodes['m']!.params[id],
    patch(port: string, wave: Float32Array) {
      (handle.inputs.get(port)!.node as unknown as FakeNode).signal = wave;
      livePatch.edges[port] = {
        id: port,
        source: { nodeId: 'src', portId: 'out' },
        target: { nodeId: 'm', portId: port },
        sourceType: 'gate',
        targetType: 'gate',
      } as never;
    },
    run(untilS: number, seen: () => void = () => {}) {
      for (let k = Math.floor(ctx.currentTime / TICK_S) + 1; k * TICK_S <= untilS; k++) {
        ctx.currentTime = k * TICK_S;
        for (const tick of [...hoisted.ticks]) tick();
        seen();
      }
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('AudioWorkletNode', class extends FakeNode {
    parameters = new Map();
    port = { postMessage() {}, onmessage: null };
    addEventListener() {}
  });
  hoisted.sent.length = 0;
  clearPatch();
});
afterEach(() => {
  live?.dispose();
  live = null;
  hoisted.ticks.clear();
  clearPatch();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SCORE', () => {
  it('clock: 8 pulses are 8 steps', async () => {
    const m = await rig(scoreDef, { isPlaying: 1 });
    m.patch('clock', pulses(walkingStarts(8)));
    m.run(0.9);
    expect(m.read('totalAdvances')).toBe(8);
  });

  it('clock: two pulses inside one tick are two steps, and a held one is one', async () => {
    const m = await rig(scoreDef, { isPlaying: 1 });
    m.patch('clock', pulses([0.051, 0.063]));
    m.run(0.3);
    expect(m.read('totalAdvances')).toBe(2);
    m.patch('clock', pulses([0.4], 0.5));
    m.run(1);
    expect(m.read('totalAdvances')).toBe(3);
  });

  it('play_cv: each of 7 pulses flips play', async () => {
    const m = await rig(scoreDef);
    m.patch('play_cv', pulses(walkingStarts(7)));
    let last = 0;
    let flips = 0;
    m.run(0.9, () => {
      const now = m.param('isPlaying') ?? 0;
      if (now !== last) flips++;
      last = now;
    });
    expect(flips).toBe(7);
  });

  it('play_cv: a gate held for half a second starts it once and leaves it playing', async () => {
    const m = await rig(scoreDef);
    m.patch('play_cv', pulses([0.06], 0.5));
    m.run(0.9);
    expect(m.param('isPlaying')).toBe(1);
  });
});

describe('CARTESIAN', () => {
  it('clock: 8 pulses are 8 steps', async () => {
    const m = await rig(cartesianDef);
    m.patch('clock', pulses(walkingStarts(8)));
    m.run(0.9);
    expect(m.read('totalAdvances')).toBe(8);
  });

  it('lfo_clock: the measured rate is the time between the pulses, not between the ticks', async () => {
    const m = await rig(cartesianDef);
    m.patch('lfo_clock', pulses(walkingStarts(8)));
    m.run(0.9);
    expect(m.read('lfoMeasuredHz')).toBeCloseTo(1 / 0.087, 2);
  });
});

describe('MOOG 960', () => {
  it('clock: 7 pulses are 7 steps once it runs', async () => {
    const m = await rig(moog960Def);
    m.patch('start', pulses([0.01]));
    m.patch('clock', pulses(walkingStarts(7)));
    m.run(0.05);
    const from = m.read('totalAdvances');
    m.run(0.9);
    expect(m.read('totalAdvances') - from).toBe(7);
  });

  it('stop and start: 5 of each, taken in turn, are 10 changes', async () => {
    const m = await rig(moog960Def);
    const at = walkingStarts(10);
    m.patch('stop', pulses(at.filter((_, i) => i % 2 === 0)));
    m.patch('start', pulses(at.filter((_, i) => i % 2 === 1)));
    let last = m.handle.read!('isRunning');
    let changes = 0;
    m.run(1, () => {
      const now = m.handle.read!('isRunning');
      if (now !== last) changes++;
      last = now;
    });
    expect(changes).toBe(10);
  });
});

describe('TIMELORDE', () => {
  it('stop_in and start_in: 5 of each, taken in turn, are 10 changes', async () => {
    const m = await rig(timelordeDef, { running: 1 });
    const at = walkingStarts(10);
    m.patch('stop_in', pulses(at.filter((_, i) => i % 2 === 0)));
    m.patch('start_in', pulses(at.filter((_, i) => i % 2 === 1)));
    let last = 1;
    let changes = 0;
    m.run(1, () => {
      const now = m.param('running')!;
      if (now !== last) changes++;
      last = now;
    });
    expect(changes).toBe(10);
  });
});

describe('MIDI CV BUDDY OUT (gates: high holds the note)', () => {
  const ons = () => hoisted.sent.filter((b) => (b[0]! & 0xf0) === 0x90 && b[2]! > 0).length;
  const offs = () => hoisted.sent.filter((b) => (b[0]! & 0xf0) === 0x80 || ((b[0]! & 0xf0) === 0x90 && b[2] === 0)).length;
  async function midi() {
    const m = await rig(midiOutBuddyDef);
    await (m.handle.read!('card-api') as MidiOutBuddyApi).connect();
    hoisted.sent.length = 0;
    return m;
  }

  it('gate: 8 pulses are 8 notes, every one of them ended', async () => {
    const m = await midi();
    m.patch('gate', pulses(walkingStarts(8)));
    m.run(0.9);
    expect([ons(), offs()]).toEqual([8, 8]);
  });

  it('gate: a held gate is one note, ended only when the gate falls', async () => {
    const m = await midi();
    m.patch('gate', pulses([0.06], 0.5));
    m.run(0.5);
    expect([ons(), offs()]).toEqual([1, 0]);
    m.run(0.7);
    expect([ons(), offs()]).toEqual([1, 1]);
  });

  it('poly: 8 pulses on one voice are 8 notes, and another voice held through them stays on', async () => {
    const m = await midi();
    const poly = m.handle.inputs.get('poly')!.node as unknown as FakeSplitter;
    poly.channels[1]!.signal = pulses(walkingStarts(8));
    poly.channels[3]!.signal = pulses([0.03], 0.8);
    m.run(0.8);
    expect([ons(), offs()]).toEqual([9, 8]);
    m.run(1);
    expect([ons(), offs()]).toEqual([9, 9]);
  });

  it('a mono gate that rose under a chord and is still held sounds when the chord ends', async () => {
    const m = await midi();
    const poly = m.handle.inputs.get('poly')!.node as unknown as FakeSplitter;
    poly.channels[1]!.signal = pulses([0.03], 0.3);
    m.patch('gate', pulses([0.1], 0.5));
    m.run(0.3);
    expect([ons(), offs()]).toEqual([1, 0]);
    m.run(0.5);
    expect([ons(), offs()]).toEqual([2, 1]);
    m.run(0.8);
    expect([ons(), offs()]).toEqual([2, 2]);
  });
});

describe('WAVESCULPT (gates: high holds the envelope)', () => {
  const ENV_TICK_MS = 8;
  type Voice = { env: number; phase: string };

  async function sculpt(params: Record<string, number>) {
    vi.useFakeTimers();
    const m = await rig(wavesculptDef, params);
    const from = performance.now();
    return {
      ...m,
      voice: (i: number) => (m.handle.read!('voiceState') as Voice[])[i]!,
      run(untilS: number, seen: () => void = () => {}) {
        while (m.ctx.currentTime + ENV_TICK_MS / 1000 <= untilS) {
          // The clock moves first: a timer that fires at t reads the ring as of t.
          m.ctx.currentTime = (performance.now() - from + ENV_TICK_MS) / 1000;
          vi.advanceTimersByTime(ENV_TICK_MS);
          seen();
        }
      },
    };
  }

  it('a once-per-tick tail read misses some of these pulses', () => {
    expect(tailSampleCount(pulses(walkingStarts(8)), ENV_TICK_MS / 1000)).toBeLessThan(8);
  });

  it.each([1, 2, 3, 4])('gate%i: 8 pulses of 5 ms start the envelope 8 times', async (n) => {
    const m = await sculpt({ [`A${n}`]: 0.02, [`R${n}`]: 0.02 });
    m.patch(`gate${n}`, pulses(walkingStarts(8)));
    let last = 'idle';
    let attacks = 0;
    m.run(0.9, () => {
      const { phase } = m.voice(n - 1);
      if (phase === 'attack' && last !== 'attack') attacks++;
      last = phase;
    });
    expect(attacks).toBe(8);
    expect(m.voice(n - 1).env, 'and it ends every time').toBe(0);
  });

  it('gate1: a held gate sustains until it falls, and does not start again', async () => {
    const m = await sculpt({ A1: 0.01, D1: 0.01, S1: 0.6, R1: 0.02 });
    m.patch('gate1', pulses([0.06], 0.5));
    let last = 'idle';
    let attacks = 0;
    const seen = () => {
      const { phase } = m.voice(0);
      if (phase === 'attack' && last !== 'attack') attacks++;
      last = phase;
    };
    m.run(0.5, seen);
    expect(m.voice(0)).toEqual({ env: 0.6, phase: 'sustain' });
    m.run(0.8, seen);
    expect(m.voice(0)).toEqual({ env: 0, phase: 'idle' });
    expect(attacks).toBe(1);
  });
});

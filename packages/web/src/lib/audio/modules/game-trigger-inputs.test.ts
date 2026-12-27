// MODTRIS + FROGGER: a known number of trigger pulses in, the same number of
// moves out, through the REAL factories and their real scheduler tick.
//
// THE DEFECT THIS EXISTS FOR (2026-12): both modules read one sample of a
// 32-sample analyser per 25 ms scheduler tick, so a 5 ms trigger that fell
// between two ticks was never seen. Nothing measured it: the e2e specs only
// asserted that the game's tick counter advances, which it does with no cable.
//
// Nothing here depends on wall-clock time. The pulse train is an array of
// samples, "now" is a number, and the scheduler is a function this file calls.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TRIGGER_PULSE_S } from '$lib/audio/gate-trigger';

const hoisted = vi.hoisted(() => ({ tick: null as null | (() => void) }));
vi.mock('$lib/audio/scheduler-clock', () => ({
  SCHEDULER_TICK_MS: 25,
  getSchedulerClock: () => ({
    subscribe: (fn: () => void) => {
      hoisted.tick = fn;
      return () => { hoisted.tick = null; };
    },
    usingWorker: false,
    dispose: () => {},
  }),
}));

import { modtrisDef } from './modtris';
import { froggerDef } from './frogger';
import type { ModtrisState } from './modtris-state';
import type { FroggerState } from './frogger-state';

const SR = 48000;
const TICK_S = 0.025;

/** An input node (gain or analyser) that may carry a test signal. */
class FakeNode {
  signal: Float32Array | null = null;
  upstream: FakeNode[] = [];
  gain = { value: 1 };
  connect(dst: unknown) { if (dst instanceof FakeNode) dst.upstream.push(this); }
  disconnect() {}
  sampleAt(i: number): number {
    const own = this.signal && i >= 0 && i < this.signal.length ? this.signal[i]! : 0;
    return this.upstream.reduce((sum, n) => sum + n.sampleAt(i), own);
  }
}
class FakeConstant extends FakeNode {
  offset = { value: 0, setValueAtTime() {}, cancelScheduledValues() {} };
  start() {}
  stop() {}
}
/** getFloatTimeDomainData hands back the newest `fftSize` samples as of `now`,
 *  exactly as the real ring does. */
class FakeAnalyser extends FakeNode {
  fftSize = 2048;
  smoothingTimeConstant = 0;
  constructor(private ctx: FakeCtx) { super(); }
  getFloatTimeDomainData(out: Float32Array) {
    const end = Math.round(this.ctx.currentTime * SR);
    for (let i = 0; i < out.length; i++) out[i] = this.sampleAt(end - out.length + i);
  }
}
class FakeCtx {
  currentTime = 0;
  sampleRate = SR;
  createGain() { return new FakeNode(); }
  createConstantSource() { return new FakeConstant(); }
  createAnalyser() { return new FakeAnalyser(this); }
}

function pulses(startsS: number[], widthS = TRIGGER_PULSE_S): Float32Array {
  const wave = new Float32Array(Math.ceil((Math.max(...startsS) + widthS + 0.2) * SR));
  for (const s of startsS) {
    wave.fill(1, Math.round(s * SR), Math.round((s + widthS) * SR));
  }
  return wave;
}
/** N starts whose phase against the 25 ms tick walks, so some land wholly
 *  between two ticks (where the old detector was blind) and some do not. */
const walkingStarts = (n: number): number[] => Array.from({ length: n }, (_, i) => 0.06 + i * 0.087);

async function rig<S>(def: typeof modtrisDef, params: Record<string, number> = {}) {
  const ctx = new FakeCtx();
  const handle = await def.factory(ctx as never, { id: 'g', type: def.type, params } as never);
  const state = () => handle.read!('snapshot') as S;
  return {
    state,
    patch(port: string, wave: Float32Array) {
      (handle.inputs.get(port)!.node as unknown as FakeNode).signal = wave;
    },
    /** Tick until `untilS`, calling `seen` after every tick. */
    run(untilS: number, seen: (s: S) => void = () => {}) {
      for (let k = Math.floor(ctx.currentTime / TICK_S) + 1; k * TICK_S <= untilS; k++) {
        ctx.currentTime = k * TICK_S;
        hoisted.tick!();
        seen(state());
      }
    },
    dispose: () => handle.dispose(),
  };
}

/** How many of these pulses the SHIPPED-BEFORE detector would have seen: the
 *  newest sample at each tick, compared with the newest one at the last tick. */
function tailSampleCount(wave: Float32Array): number {
  let last = 0;
  let n = 0;
  for (let k = 1; k * TICK_S * SR < wave.length; k++) {
    const cur = wave[Math.round(k * TICK_S * SR) - 1]!;
    if (last < 0.5 && cur >= 0.5) n++;
    last = cur;
  }
  return n;
}

const cellsLocked = (s: ModtrisState) => Array.from(s.well).filter((c) => c !== 0).length;

beforeEach(() => {
  hoisted.tick = null;
  // A constant shuffle: the same bag every run.
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
});

describe('the pulse train is one the old detector could not count', () => {
  it('a once-per-tick tail read misses some of the 5 ms pulses, and sees some', () => {
    const seen = tailSampleCount(pulses(walkingStarts(8)));
    expect(seen).toBeGreaterThan(0);
    expect(seen).toBeLessThan(8);
  });
});

describe('MODTRIS counts every trigger', () => {
  it('drop_fast: 8 pulses lock exactly 8 pieces', async () => {
    const g = await rig<ModtrisState>(modtrisDef, { gravityBpm: 30 });
    g.patch('drop_fast', pulses(walkingStarts(8)));
    g.run(0.9);
    expect(cellsLocked(g.state()) / 4).toBe(8);
  });

  it.each([
    ['rotate_r', 1],
    ['rotate_l', 3],
  ] as const)('%s: 7 pulses turn the piece exactly 7 times', async (port, step) => {
    const g = await rig<ModtrisState>(modtrisDef, { gravityBpm: 30 });
    g.patch(port, pulses(walkingStarts(7)));
    let last = 0;
    let turns = 0;
    g.run(0.8, (s) => {
      const r = s.piece!.rotation;
      if (r !== last) {
        expect((r - last + 4) % 4, 'one quarter turn, in the named direction').toBe(step);
        turns++;
      }
      last = r;
    });
    expect(turns).toBe(7);
  });

  it.each([
    ['move_l', -1],
    ['move_r', 1],
  ] as const)('%s: 3 pulses move the piece exactly 3 columns', async (port, dir) => {
    const g = await rig<ModtrisState>(modtrisDef, { gravityBpm: 30 });
    g.run(TICK_S);
    const from = g.state().piece!.col;
    g.patch(port, pulses(walkingStarts(3)));
    g.run(0.4);
    expect(g.state().piece!.col - from).toBe(3 * dir);
  });

  it('two pulses inside one tick are two drops', async () => {
    const g = await rig<ModtrisState>(modtrisDef, { gravityBpm: 30 });
    g.patch('drop_fast', pulses([0.051, 0.063]));
    const before = g.state().tick;
    g.run(0.2);
    expect(cellsLocked(g.state()) / 4).toBe(2);
    expect(g.state().tick - before, 'the extra drop must not add game time').toBe(8);
  });

  it('a gate held for a second is one drop', async () => {
    const g = await rig<ModtrisState>(modtrisDef, { gravityBpm: 30 });
    g.patch('drop_fast', pulses([0.06], 1));
    g.run(1.1);
    expect(cellsLocked(g.state()) / 4).toBe(1);
  });
});

describe('FROGGER counts every trigger', () => {
  it.each([
    ['left_gate', -1],
    ['right_gate', 1],
  ] as const)('%s: 6 pulses hop exactly 6 columns', async (port, dir) => {
    const g = await rig<FroggerState>(froggerDef);
    g.patch(port, pulses(walkingStarts(6)));
    g.run(0.7);
    expect(g.state().player.x).toBe(7 + 6 * dir);
  });

  it('up_gate and down_gate: 5 hops each way, every one seen', async () => {
    const g = await rig<FroggerState>(froggerDef);
    const at = walkingStarts(10);
    g.patch('up_gate', pulses(at.filter((_, i) => i % 2 === 0)));
    g.patch('down_gate', pulses(at.filter((_, i) => i % 2 === 1)));
    let last = 13;
    let up = 0;
    let down = 0;
    let died = false;
    g.run(1, (s) => {
      if (s.player.y < last) up++;
      if (s.player.y > last) down++;
      died ||= s.events.died;
      last = s.player.y;
    });
    expect(died, 'the traffic must not have reset the frog, or the count is not of hops').toBe(false);
    expect([up, down]).toEqual([5, 5]);
  });

  it('start_gate: each of 5 pulses puts the frog back on the start square', async () => {
    const g = await rig<FroggerState>(froggerDef);
    const at = walkingStarts(10);
    g.patch('right_gate', pulses(at.filter((_, i) => i % 2 === 0)));
    g.patch('start_gate', pulses(at.filter((_, i) => i % 2 === 1)));
    let last = 7;
    let restarts = 0;
    g.run(1, (s) => {
      if (last !== 7 && s.player.x === 7) restarts++;
      last = s.player.x;
    });
    expect(restarts).toBe(5);
  });

  it('two pulses inside one tick are two hops', async () => {
    const g = await rig<FroggerState>(froggerDef);
    g.patch('right_gate', pulses([0.051, 0.063]));
    g.run(0.2);
    expect(g.state().player.x).toBe(9);
    expect(g.state().tick, 'the extra hop must not add game time').toBe(8);
  });

  it('a gate held for a second is one hop', async () => {
    const g = await rig<FroggerState>(froggerDef);
    g.patch('right_gate', pulses([0.06], 1));
    g.run(1.1);
    expect(g.state().player.x).toBe(8);
  });
});

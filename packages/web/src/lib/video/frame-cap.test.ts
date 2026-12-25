// The engine frame cap's own gate (frame-cap.ts), plus the engine loop that
// uses it. Every leg drives an explicit clock (simulated rAF timestamps), so
// there is no wall-clock sleep and no flake surface. Jitter comes from a seeded
// generator, so a failing run replays exactly.
//
// Each rule is asserted in BOTH directions where it can be: a cap that never
// skips passes the 60 Hz legs, and a cap that skips too much passes the 120 Hz
// legs — so both are here, and the naive "skip if < 16.67 ms" compare is run
// against the same jitter to prove the jitter legs can fail.

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EngineFrameCap,
  ENGINE_FRAME_EARLY_SLACK_MS,
  ENGINE_FRAME_INTERVAL_MS,
  ENGINE_MAX_FPS,
} from './frame-cap';
import { VideoEngine, type VideoNodeHandle } from '$lib/video/engine';
import { registerVideoModule } from '$lib/video/module-registry';
import type { ModuleNode } from '$lib/graph/types';
import { MaschineScreenPump, type MaschinePumpEngine } from '$lib/control/maschine/maschine-screen-pump';

/** Seeded LCG in [0, 1): the same jitter on every run. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** rAF timestamps for `seconds` of a `hz` display, each off its ideal vsync by
 *  up to ±`jitterMs` (uniform, seeded). */
function ticks(hz: number, seconds: number, jitterMs = 0, seed = 1): number[] {
  const r = seeded(seed);
  const period = 1000 / hz;
  const out: number[] = [];
  for (let k = 0; k * period < seconds * 1000; k++) {
    out.push(1000 + k * period + (r() * 2 - 1) * jitterMs);
  }
  return out;
}

/** Run a tick sequence through a fresh cap; return the per-tick step flags. */
function runCap(ts: number[], uncapped: (i: number) => boolean = () => false): boolean[] {
  const cap = new EngineFrameCap();
  return ts.map((t, i) => cap.decide(t, uncapped(i)) !== 'skip:capped');
}

const count = (flags: boolean[]): number => flags.filter(Boolean).length;

/** Longest run of consecutive stepped ticks. */
function longestStepRun(flags: boolean[]): number {
  let best = 0;
  let run = 0;
  for (const f of flags) {
    run = f ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

describe('engine frame cap (pure)', () => {
  it('the constants derive from one another', () => {
    expect(ENGINE_MAX_FPS).toBe(60);
    expect(ENGINE_FRAME_INTERVAL_MS).toBeCloseTo(1000 / ENGINE_MAX_FPS, 10);
    expect(ENGINE_FRAME_EARLY_SLACK_MS).toBeCloseTo(ENGINE_FRAME_INTERVAL_MS / 4, 10);
  });

  it('60 Hz in gives 60 steps a second: every tick steps', () => {
    const ts = ticks(60, 10);
    const flags = runCap(ts);
    expect(count(flags), `steps over ${ts.length} ticks (10 s at 60 Hz)`).toBe(ts.length);
  });

  it('120 Hz in gives 60 a second, on every other tick', () => {
    const ts = ticks(120, 10);
    const flags = runCap(ts);
    expect(count(flags), '10 s at 120 Hz').toBe(600);
    // Every other tick, never two in a row: the cap halves the rate evenly
    // rather than rendering in bursts.
    expect(longestStepRun(flags), 'longest run of consecutive stepped ticks').toBe(1);
  });

  it('144 Hz in gives about 60 a second', () => {
    const flags = runCap(ticks(144, 10));
    expect(count(flags), '10 s at 144 Hz').toBeGreaterThanOrEqual(598);
    expect(count(flags), '10 s at 144 Hz').toBeLessThanOrEqual(601);
  });

  it('other fast displays (72-240 Hz) give about 60 a second, never more', () => {
    for (const hz of [72, 75, 90, 100, 165, 240]) {
      const n = count(runCap(ticks(hz, 10)));
      expect(n, `10 s at ${hz} Hz`).toBeGreaterThanOrEqual(585);
      expect(n, `10 s at ${hz} Hz`).toBeLessThanOrEqual(601);
    }
  });

  it('a display at or below 60 Hz steps on every tick (no stall)', () => {
    for (const hz of [24, 30, 50, 59.94]) {
      const ts = ticks(hz, 10);
      expect(count(runCap(ts)), `10 s at ${hz} Hz`).toBe(ts.length);
    }
  });

  it('rAF jitter does not halve 60 Hz — and the naive compare does', () => {
    for (const jitterMs of [0.5, 1, 2, 3]) {
      for (const seed of [1, 2, 3]) {
        const ts = ticks(60, 10, jitterMs, seed);
        expect(
          count(runCap(ts)),
          `60 Hz with ±${jitterMs} ms jitter (seed ${seed}): every tick must step`,
        ).toBe(ts.length);
      }
    }
    // NEGATIVE CONTROL: the same ticks through "step when >= 16.67 ms since
    // the last step". If this did NOT lose frames, the jitter above would not
    // be exercising anything.
    const ts = ticks(60, 10, 2, 1);
    let last = -Infinity;
    let naive = 0;
    for (const t of ts) {
      if (t - last >= ENGINE_FRAME_INTERVAL_MS) {
        naive++;
        last = t;
      }
    }
    expect(naive, 'the naive compare drops frames on the same jitter').toBeLessThan(ts.length * 0.8);
  });

  it('jitter at 120/144 Hz still gives about 60, never more', () => {
    for (const hz of [120, 144]) {
      for (const seed of [1, 2, 3]) {
        const n = count(runCap(ticks(hz, 10, 1, seed)));
        expect(n, `${hz} Hz ±1 ms (seed ${seed})`).toBeGreaterThanOrEqual(595);
        expect(n, `${hz} Hz ±1 ms (seed ${seed})`).toBeLessThanOrEqual(601);
      }
    }
  });

  it('a stall buys at most one extra step, never a burst', () => {
    // 120 Hz, then a 300 ms gap (hidden tab / long task), then 120 Hz again.
    const before = ticks(120, 1);
    const resume = before[before.length - 1]! + 300;
    const after = Array.from({ length: 120 }, (_, k) => resume + k * (1000 / 120));
    const flags = runCap([...before, ...after]);
    const tail = flags.slice(before.length);
    expect(tail[0], 'the first tick after the stall steps').toBe(true);
    expect(longestStepRun(tail), 'consecutive steps after the stall').toBeLessThanOrEqual(2);
    // And the rate settles straight back to 60.
    expect(count(tail.slice(4)), 'steps in the following ~966 ms').toBeGreaterThanOrEqual(57);
    expect(count(tail.slice(4)), 'steps in the following ~966 ms').toBeLessThanOrEqual(59);
  });

  it('a lease holder gets every frame', () => {
    for (const hz of [60, 120, 144, 240]) {
      const ts = ticks(hz, 2, 1);
      const cap = new EngineFrameCap();
      const decisions = ts.map((t) => cap.decide(t, true));
      expect(
        decisions.every((d) => d === 'step:uncapped'),
        `${hz} Hz with a lease: every tick steps, and says why`,
      ).toBe(true);
    }
  });

  it('a lease ending does not leave a burst behind it', () => {
    // First second leased (every tick), second second capped.
    const ts = ticks(120, 2);
    const flags = runCap(ts, (i) => i < 120);
    expect(count(flags.slice(0, 120)), 'leased second').toBe(120);
    const capped = flags.slice(120);
    expect(capped[0], 'the tick right after the lease ends is capped').toBe(false);
    expect(longestStepRun(capped), 'no consecutive steps once capped').toBe(1);
    expect(count(capped), 'capped second').toBe(60);
  });

  it('a repeated or backwards timestamp does not step', () => {
    const cap = new EngineFrameCap();
    expect(cap.decide(1000, false)).toBe('step');
    expect(cap.decide(1000, false), 'same timestamp').toBe('skip:capped');
    expect(cap.decide(990, false), 'clock went backwards').toBe('skip:capped');
    // And it recovers on the next real interval.
    expect(cap.decide(990 + ENGINE_FRAME_INTERVAL_MS, false)).toBe('step');
  });

  it('the first tick, and the first after reset(), always steps', () => {
    const cap = new EngineFrameCap();
    expect(cap.decide(5000, false)).toBe('step');
    expect(cap.decide(5001, false)).toBe('skip:capped');
    cap.reset();
    expect(cap.decide(5002, false), 'after reset').toBe('step');
  });

  it('an interval of 0 turns the cap off', () => {
    const cap = new EngineFrameCap(0);
    const ts = ticks(240, 1);
    expect(ts.every((t) => cap.decide(t, false) === 'step')).toBe(true);
  });
});

// ── The real engine loop, driven through a stubbed requestAnimationFrame ────

interface LoopRig {
  engine: VideoEngine;
  /** Run `n` rAF ticks of a `hz` display (continuing from the last one). */
  run(hz: number, n: number): void;
  /** How many draws the node has had. */
  draws(): number;
}

async function makeLoopRig(opts: { pullExempt?: boolean } = {}): Promise<LoopRig> {
  const queue: Array<(ts: number) => void> = [];
  vi.stubGlobal('requestAnimationFrame', (cb: (ts: number) => void) => {
    queue.push(cb);
    return queue.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const canvas = {
    width: 1,
    height: 1,
    getContext: () => ({}) as unknown as WebGL2RenderingContext,
  } as unknown as HTMLCanvasElement;
  const engine = new VideoEngine({ canvas });
  const draw = vi.fn();
  const handle: VideoNodeHandle = {
    domain: 'video',
    surface: { fbo: null, texture: null, draw, dispose: () => {} },
    setParam: () => {},
    readParam: () => undefined,
    dispose: () => {},
  };
  // Unique def type per rig (the engine.test.ts convention). pullExempt, so
  // the node is a pull root and draws on every step without a watch mark.
  const type = ('frame-cap-spy-' + Math.random().toString(36).slice(2)) as ModuleNode['type'];
  registerVideoModule({
    type,
    domain: 'video',
    label: 'frame-cap-spy',
    category: 'sources',
    inputs: [],
    outputs: [{ id: 'out', type: 'video' }],
    params: [],
    pullExempt: opts.pullExempt ?? true,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    factory: (() => handle) as any,
  });
  await engine.addNode({
    id: 'n',
    type,
    domain: 'video',
    position: { x: 0, y: 0 },
    params: {},
  } as ModuleNode);
  let t = 1000;
  return {
    engine,
    run(hz, n) {
      for (let i = 0; i < n; i++) {
        const cb = queue.shift();
        if (!cb) throw new Error(`the engine loop stopped re-scheduling after ${i} ticks`);
        cb(t);
        t += 1000 / hz;
      }
    },
    draws: () => draw.mock.calls.length,
  };
}

describe('engine rAF loop under the frame cap', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (globalThis as { __videoEnginePause?: boolean }).__videoEnginePause;
    delete (globalThis as { __videoPullEval?: boolean }).__videoPullEval;
  });

  it('60 Hz: one step per tick; 120 Hz: one per two; 144 Hz: about 60 a second', async () => {
    const rig = await makeLoopRig();
    let f = rig.engine.currentFrameCount();
    rig.run(60, 600);
    expect(rig.engine.currentFrameCount() - f, '10 s at 60 Hz').toBe(600);

    f = rig.engine.currentFrameCount();
    rig.run(120, 1200);
    expect(rig.engine.currentFrameCount() - f, '10 s at 120 Hz').toBeGreaterThanOrEqual(599);
    expect(rig.engine.currentFrameCount() - f, '10 s at 120 Hz').toBeLessThanOrEqual(601);

    f = rig.engine.currentFrameCount();
    rig.run(144, 1440);
    expect(rig.engine.currentFrameCount() - f, '10 s at 144 Hz').toBeGreaterThanOrEqual(598);
    expect(rig.engine.currentFrameCount() - f, '10 s at 144 Hz').toBeLessThanOrEqual(601);

    // The frame counter and the node's draws move together: a capped tick is
    // a whole skipped frame, not a frame with its draws left out.
    expect(rig.draws()).toBe(rig.engine.currentFrameCount());
    rig.engine.dispose();
  });

  it('a render lease gets every frame, and releasing it restores the cap', async () => {
    const rig = await makeLoopRig();
    rig.run(120, 1); // first tick of the loop
    const release = rig.engine.acquireRenderLease('n');
    let f = rig.engine.currentFrameCount();
    rig.run(120, 240);
    expect(rig.engine.currentFrameCount() - f, '2 s at 120 Hz, leased').toBe(240);

    release();
    f = rig.engine.currentFrameCount();
    rig.run(120, 240);
    expect(rig.engine.currentFrameCount() - f, '2 s at 120 Hz, lease released').toBe(120);
    rig.engine.dispose();
  });

  // ── The MASCHINE CONTROL screen pump's lease (cap-keeping) ──────────────
  //
  // The node here is NOT pull-exempt and its card is known to be off screen,
  // so nothing but a lease makes it draw. That is what lets one test show both
  // halves: the pump's lease keeps the module rendering, and keeps the cap.

  /** A real pump pointed at node 'n' on the rig's engine: one tick takes its
   *  lease. Nothing is ever captured (the spy node has no output texture). */
  function pumpOn(rig: LoopRig): MaschineScreenPump {
    const pump = new MaschineScreenPump(
      {
        engine: () => rig.engine as unknown as MaschinePumpEngine,
        capture: () => null,
        encode: async () => null,
        link: () => null,
        now: () => 0,
      },
      2,
    );
    pump.setSources(['n', null]);
    pump.tick();
    return pump;
  }

  async function offscreenRig(): Promise<LoopRig> {
    (globalThis as { __videoPullEval?: boolean }).__videoPullEval = true;
    const rig = await makeLoopRig({ pullExempt: false });
    rig.engine.setCardVisibility('n', false);
    return rig;
  }

  it("the Maschine screen pump's lease keeps a module rendering, at the capped rate", async () => {
    const rig = await offscreenRig();
    rig.run(120, 1);
    // Control: unleased and off screen, the node does not draw at all.
    let d = rig.draws();
    rig.run(120, 240);
    expect(rig.draws() - d, '2 s at 120 Hz, no lease, card off screen').toBe(0);

    const pump = pumpOn(rig);
    d = rig.draws();
    let f = rig.engine.currentFrameCount();
    rig.run(120, 240);
    expect(rig.draws() - d, '2 s at 120 Hz, pump lease: the module keeps rendering').toBe(120);
    expect(rig.engine.currentFrameCount() - f, '2 s at 120 Hz, pump lease: the engine stays capped').toBe(120);

    pump.stop();
    d = rig.draws();
    f = rig.engine.currentFrameCount();
    rig.run(120, 240);
    expect(rig.draws() - d, 'released: the node stops drawing again').toBe(0);
    expect(rig.engine.currentFrameCount() - f).toBe(120);
    rig.engine.dispose();
  });

  it('an ordinary lease still gets every frame while the pump holds its own', async () => {
    const rig = await offscreenRig();
    rig.run(120, 1);
    const pump = pumpOn(rig);
    const release = rig.engine.acquireRenderLease('n');
    let f = rig.engine.currentFrameCount();
    let d = rig.draws();
    rig.run(120, 240);
    expect(rig.engine.currentFrameCount() - f, '2 s at 120 Hz, both leases').toBe(240);
    expect(rig.draws() - d).toBe(240);

    // The ordinary lease ends: back on the cap, still rendering for the pump.
    release();
    f = rig.engine.currentFrameCount();
    d = rig.draws();
    rig.run(120, 240);
    expect(rig.engine.currentFrameCount() - f, '2 s at 120 Hz, pump lease only').toBe(120);
    expect(rig.draws() - d).toBe(120);
    pump.stop();
    rig.engine.dispose();
  });

  it('a direct step() is never capped — the test seams step exactly as before', async () => {
    const rig = await makeLoopRig();
    rig.run(120, 1);
    const f = rig.engine.currentFrameCount();
    // Ten steps inside one task, no time passing: what stepAndReadStats does.
    for (let i = 0; i < 10; i++) rig.engine.step();
    expect(rig.engine.currentFrameCount() - f).toBe(10);
    rig.engine.dispose();
  });

  it('__videoEnginePause still idles the loop, and a driven step() still counts', async () => {
    const rig = await makeLoopRig();
    (globalThis as { __videoEnginePause?: boolean }).__videoEnginePause = true;
    const f = rig.engine.currentFrameCount();
    rig.run(60, 120);
    expect(rig.engine.currentFrameCount() - f, 'paused loop steps nothing').toBe(0);
    for (let i = 0; i < 6; i++) rig.engine.step();
    expect(rig.engine.currentFrameCount() - f, 'exactly the steps the test drove').toBe(6);
    // Un-pausing resumes on the next tick, at the capped rate.
    delete (globalThis as { __videoEnginePause?: boolean }).__videoEnginePause;
    rig.run(60, 60);
    expect(rig.engine.currentFrameCount() - f, 'six driven + one second at 60 Hz').toBe(66);
    rig.engine.dispose();
  });
});

// CLAP — THE HOST-SIDE WIRING, against the REAL factory.
//
// ⚠ WHY THIS FILE EXISTS. Every other clap test drives something below the
// factory: the pure core, or the processor class with hand-built inputs and
// outputs. Those tests choose the input and output indices themselves, so
// they cannot see a factory that wires a jack to the wrong one. Swap
// `audio_out` and `stereo_l` in the factory's output map and every one of them
// stays green — and every saved rack plays its left channel as mono.
//
// The harness is the kickdrum / snaredrum idiom: a minimal Web Audio mock
// driving the real `clapDef.factory`. On top of that, the last block runs the
// REAL processor class with exactly the options, param values and port indices
// the factory produced, so a strike is followed from the pad all the way to
// the jack the port map names.
//
// THE INDEX IS THE ASSERTION, not a detail. Six inputs, three outputs. A
// trigger cable landing on the choke input "works" as a graph edge and makes
// no sound at all.
//
// WHAT THIS CANNOT SEE. The mock is not a browser: it does not prove an
// AudioWorkletNode accepts these options or that audio reaches the speakers.
// That is the e2e spec's job (e2e/tests/clap.spec.ts), which runs in CI only.

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { clapDef } from './clap';
import type { ModuleNode } from '$lib/graph/types';

const SR = 48000;
const NOW = 7; // a non-zero "now" so the emitted times are checkable

type Evt = { value: number; time: number };

function mockParam(initial = 0) {
  const events: Evt[] = [];
  return {
    value: initial,
    events,
    setValueAtTime(v: number, t: number) {
      events.push({ value: v, time: t });
      this.value = v;
    },
  };
}
type MockParam = ReturnType<typeof mockParam>;

function mockConstantSource() {
  return {
    offset: mockParam(1),
    started: 0,
    stopped: 0,
    disconnects: 0,
    connections: [] as { dest: unknown; output?: number; input?: number }[],
    start() { this.started++; },
    stop() { this.stopped++; },
    connect(dest: unknown, output?: number, input?: number) {
      this.connections.push({ dest, output, input });
    },
    disconnect() { this.disconnects++; },
  };
}

interface WorkletOptions {
  numberOfInputs?: number;
  numberOfOutputs?: number;
  outputChannelCount?: number[];
}

function makeMockCtx() {
  const sources: ReturnType<typeof mockConstantSource>[] = [];
  const built: { name: string; options: WorkletOptions; node: unknown }[] = [];
  const parameters = new Map<string, MockParam>(
    clapDef.params.map((p) => [p.id, mockParam(p.defaultValue)]),
  );
  let workletDisconnects = 0;
  let splitters = 0;

  class FakeAudioWorkletNode {
    parameters = parameters;
    constructor(_ctx: unknown, name: string, options?: WorkletOptions) {
      built.push({ name, options: options ?? {}, node: this });
    }
    connect(): void {}
    disconnect(): void { workletDisconnects++; }
  }
  (globalThis as unknown as { AudioWorkletNode: unknown }).AudioWorkletNode = FakeAudioWorkletNode;

  const ctx = {
    currentTime: NOW,
    sampleRate: SR,
    audioWorklet: { addModule: async () => {} },
    createConstantSource: () => {
      const s = mockConstantSource();
      sources.push(s);
      return s;
    },
    createChannelSplitter: () => {
      splitters++;
      return { connect() {}, disconnect() {} };
    },
  } as unknown as AudioContext;

  return {
    ctx,
    sources,
    built,
    parameters,
    workletDisconnects: () => workletDisconnects,
    splitters: () => splitters,
  };
}

const node = (params: Record<string, number> = {}): ModuleNode =>
  ({ id: 'clap-factory', type: 'clap', domain: 'audio', position: { x: 0, y: 0 }, params, data: {} }) as ModuleNode;

async function build(params: Record<string, number> = {}) {
  const m = makeMockCtx();
  const handle = await clapDef.factory!(m.ctx, node(params));
  const worklet = m.built[0]!.node;
  return { ...m, handle, worklet, options: m.built[0]!.options };
}

describe('clap factory — the worklet it builds', () => {
  it('one `clap` worklet with six inputs and three mono outputs', async () => {
    const { built, options } = await build();
    expect(built).toHaveLength(1);
    expect(built[0]!.name).toBe('clap');
    expect(options.numberOfInputs).toBe(6);
    expect(options.numberOfOutputs).toBe(3);
    // One channel each: a jack per output, never two jacks off one 2-channel
    // output (which is how a "stereo" pair ends up carrying one channel).
    expect(options.outputChannelCount).toEqual([1, 1, 1]);
  });

  it('keeps every input alive with ONE silent source, started, resting at 0', async () => {
    const { sources, worklet } = await build();
    expect(sources, 'the keep-alive and nothing else').toHaveLength(1);
    const silence = sources[0]!;
    expect(silence.started, 'a source that is never started emits nothing').toBe(1);
    expect(silence.offset.value, 'it must rest at 0: a source resting high holds the trigger').toBe(0);
    // Exactly one connection to each of the six inputs.
    expect(silence.connections.map((c) => c.input).sort()).toEqual([0, 1, 2, 3, 4, 5]);
    for (const c of silence.connections) expect(c.dest).toBe(worklet);
  });
});

describe('clap factory — which jack goes to which worklet input and output', () => {
  it('the six node inputs sit on their own indices, in the worklet\'s order', async () => {
    const { handle, worklet } = await build();
    const want: Record<string, number> = {
      trigger_in: 0, accent_in: 1, tone_cv: 2, tail_cv: 3, spread_cv: 4, choke_in: 5,
    };
    for (const [id, index] of Object.entries(want)) {
      const got = handle.inputs.get(id)!;
      expect(got, id).toBeDefined();
      expect(got.node, id).toBe(worklet);
      expect(got.input, id).toBe(index);
      // A node input, NOT an AudioParam route.
      expect((got as { param?: unknown }).param, id).toBeUndefined();
    }
    expect(new Set(Object.values(want)).size, 'six inputs, six indices').toBe(6);
  });

  it('every per-control CV jack lands on the AudioParam of the control it names', async () => {
    const { handle, parameters } = await build();
    const cvPorts = clapDef.inputs.filter((p) => p.paramTarget);
    expect(cvPorts.length).toBeGreaterThan(20);
    const seen = new Set<unknown>();
    for (const port of cvPorts) {
      const got = handle.inputs.get(port.id) as { param?: unknown } | undefined;
      expect(got, `${port.id} is mapped`).toBeDefined();
      // Identity, not a name match: THIS param object, so `body_cv` cannot be
      // routed onto `air` and still pass.
      expect(got!.param, port.id).toBe(parameters.get(port.paramTarget!));
      expect(seen.has(got!.param), `${port.id} shares a param with another jack`).toBe(false);
      seen.add(got!.param);
    }
  });

  it('every declared input is mapped, and nothing is mapped that is not declared', async () => {
    const { handle } = await build();
    expect([...handle.inputs.keys()].sort()).toEqual(clapDef.inputs.map((p) => p.id).sort());
    expect([...handle.outputs.keys()].sort()).toEqual(clapDef.outputs.map((p) => p.id).sort());
  });

  it('audio_out is worklet output 0, left is 1, right is 2 — three different outputs', async () => {
    const { handle, worklet, splitters } = await build();
    const out = handle.outputs.get('audio_out')!;
    const l = handle.outputs.get('stereo_l')!;
    const r = handle.outputs.get('stereo_r')!;
    for (const o of [out, l, r]) expect(o.node).toBe(worklet);
    // Output 0 is where the first clap's one output was. A saved cable from
    // `audio_out` must still be the mono voice.
    expect(out.output).toBe(0);
    expect(l.output).toBe(1);
    expect(r.output).toBe(2);
    expect(splitters(), 'each jack has its own output; no splitter is needed').toBe(0);
  });
});

describe('clap factory — params', () => {
  it('seeds every AudioParam: stored values where the node has them, defaults elsewhere', async () => {
    // A node as an OLD rack stores it: some of the first ten params, none of
    // the new ones.
    const stored = { pulses: 4, tone: 1800, tail: 420, snap: 0.35 };
    const { parameters } = await build(stored);
    for (const p of clapDef.params) {
      const want = (stored as Record<string, number>)[p.id] ?? p.defaultValue;
      const param = parameters.get(p.id)!;
      expect(param.events, `${p.id} was written once at build`).toEqual([{ value: want, time: NOW }]);
    }
  });

  it('setParam / readParam reach the worklet param of the same id', async () => {
    const { handle, parameters } = await build();
    for (const p of clapDef.params) {
      const param = parameters.get(p.id)!;
      param.events.length = 0;
      const v = p.id === 'strike' ? 1 : (p.min + p.max) / 2;
      handle.setParam(p.id, v);
      expect(param.events, p.id).toEqual([{ value: v, time: NOW }]);
      expect(handle.readParam?.(p.id), p.id).toBe(v);
    }
    // An unknown id is ignored, not thrown on (the engine may ask).
    expect(() => handle.setParam('nope', 1)).not.toThrow();
    expect(handle.readParam?.('nope')).toBeUndefined();
  });

  it('dispose stops and disconnects the keep-alive, and disconnects the worklet', async () => {
    const { handle, sources, workletDisconnects } = await build();
    handle.dispose?.();
    expect(sources[0]!.stopped).toBe(1);
    expect(sources[0]!.disconnects).toBe(1);
    expect(workletDisconnects()).toBe(1);
  });
});

// ── A strike, followed from the pad to the jack ─────────────────────────────

type Proc = {
  process: (i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>) => boolean;
};
let ProcCtor: new () => Proc;

beforeAll(async () => {
  (globalThis as unknown as { sampleRate: number }).sampleRate = SR;
  const g = globalThis as unknown as { registerProcessor?: (n: string, c: new () => Proc) => void };
  const prev = g.registerProcessor;
  let got: (new () => Proc) | null = null;
  g.registerProcessor = (_n, c) => { got = c; };
  // The worklet registers as an import SIDE EFFECT. Reset the module cache
  // first so the import runs here even if another test file in the same
  // process has already loaded it.
  vi.resetModules();
  await import('../../../../../dsp/src/clap');
  g.registerProcessor = prev;
  if (!got) throw new Error('clap processor did not register');
  ProcCtor = got;
});

const BLOCK = 128;

/**
 * Run the real processor with what the factory built: its input and output
 * counts, and the CURRENT values of the mock AudioParams (so anything the
 * handle wrote through setParam is what the processor reads). `onBlock` runs
 * before each block and may press or release the pad through the handle.
 * Returns each output by WORKLET OUTPUT INDEX.
 */
function runBuilt(
  b: Awaited<ReturnType<typeof build>>,
  seconds: number,
  onBlock: (block: number) => void,
  trigAt?: (n: number) => number,
): Float32Array[] {
  const proc = new ProcCtor();
  const nIn = b.options.numberOfInputs!;
  const nOut = b.options.numberOfOutputs!;
  const total = Math.round(seconds * SR);
  const outs = Array.from({ length: nOut }, () => new Float32Array(total));
  const trigIndex = b.handle.inputs.get('trigger_in')!.input;
  for (let start = 0, blk = 0; start + BLOCK <= total; start += BLOCK, blk++) {
    onBlock(blk);
    const params: Record<string, Float32Array> = {};
    for (const [id, p] of b.parameters) params[id] = new Float32Array([p.value]);
    const ins = Array.from({ length: nIn }, (_, i) => {
      const buf = new Float32Array(BLOCK);
      if (trigAt && i === trigIndex) for (let s = 0; s < BLOCK; s++) buf[s] = trigAt(start + s);
      return [buf];
    });
    const o = Array.from({ length: nOut }, () => [new Float32Array(BLOCK)]);
    proc.process(ins, o, params);
    for (let k = 0; k < nOut; k++) outs[k]!.set(o[k]![0]!, start);
  }
  return outs;
}

const peak = (b: Float32Array, s = 0, e = b.length): number => {
  let p = 0;
  for (let i = s; i < e; i++) p = Math.max(p, Math.abs(b[i] ?? 0));
  return p;
};

describe('clap factory — a strike reaches every jack', () => {
  it('silent until struck; pressing the pad through the handle sounds on all three jacks', async () => {
    const b = await build();
    const PRESS = 40; // block
    const RELEASE = 44;
    const outs = runBuilt(b, 0.6, (blk) => {
      if (blk === PRESS) b.handle.setParam('strike', 1);
      if (blk === RELEASE) b.handle.setParam('strike', 0);
    });
    const pressAt = PRESS * BLOCK;
    for (const port of clapDef.outputs) {
      const buf = outs[b.handle.outputs.get(port.id)!.output]!;
      // NEGATIVE CONTROL: before the press there is nothing on the jack.
      expect(peak(buf, 0, pressAt), `${port.id} before the press`).toBe(0);
      expect(peak(buf, pressAt), `${port.id} after the press`).toBeGreaterThan(0.15);
    }
  });

  it('holding the pad is one clap, and a second press is a second clap', async () => {
    const b = await build({ tail: 60 });
    const outs = runBuilt(b, 0.8, (blk) => {
      if (blk === 10) b.handle.setParam('strike', 1); // held for 150 blocks (0.4 s)
      if (blk === 160) b.handle.setParam('strike', 0);
      if (blk === 200) b.handle.setParam('strike', 1);
      if (blk === 204) b.handle.setParam('strike', 0);
    });
    const mono = outs[b.handle.outputs.get('audio_out')!.output]!;
    expect(peak(mono, 10 * BLOCK, 30 * BLOCK)).toBeGreaterThan(0.15);
    // Still held, long after the 60 ms tail: nothing new.
    expect(peak(mono, 100 * BLOCK, 160 * BLOCK)).toBeLessThan(1e-3);
    expect(peak(mono, 200 * BLOCK, 220 * BLOCK)).toBeGreaterThan(0.15);
  });

  it('a trigger on the input the port map names for `trigger_in` plays the clap', async () => {
    const b = await build();
    const at = 30 * BLOCK;
    const outs = runBuilt(b, 0.5, () => {}, (n) => (n >= at && n < at + 240 ? 1 : 0));
    const mono = outs[b.handle.outputs.get('audio_out')!.output]!;
    expect(peak(mono, 0, at)).toBe(0);
    expect(peak(mono, at)).toBeGreaterThan(0.15);
  });

  it('NEGATIVE CONTROL: the same pulse on the CHOKE input plays nothing', async () => {
    // Proves the index matters: this is the wiring mistake the map test above
    // exists to catch, shown to be silent rather than merely different.
    const b = await build();
    const proc = new ProcCtor();
    const chokeIndex = b.handle.inputs.get('choke_in')!.input;
    let heard = 0;
    for (let blk = 0; blk < 150; blk++) {
      const params: Record<string, Float32Array> = {};
      for (const [id, p] of b.parameters) params[id] = new Float32Array([p.value]);
      const ins = Array.from({ length: 6 }, (_, i) => {
        const buf = new Float32Array(BLOCK);
        if (i === chokeIndex && blk === 30) buf.fill(1);
        return [buf];
      });
      const o = [[new Float32Array(BLOCK)], [new Float32Array(BLOCK)], [new Float32Array(BLOCK)]];
      proc.process(ins, o, params);
      for (const ch of o) heard = Math.max(heard, peak(ch[0]!));
    }
    expect(heard).toBe(0);
  });
});

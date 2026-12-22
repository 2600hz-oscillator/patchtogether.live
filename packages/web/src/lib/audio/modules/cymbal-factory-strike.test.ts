// THE HOST-SIDE AUDIO WIRING, against the REAL cymbal factory.
//
// WHY THIS FILE EXISTS. The DSP tests drive the processor class and never see
// the factory. The face tests read the def and never see the factory either.
// So the node-input order, the keep-alive, the per-control CV map and the
// whole STRIKE audition (the dedicated ConstantSource, its connection into the
// worklet's TRIGGER input, and the `read('manualTrigger')` key the faceplate
// calls) would otherwise rest on one browser test that this branch cannot run
// locally. Delete `strikeCs` from cymbal.ts and every other unit gate stays
// green.
//
// The harness is the kickdrum idiom: a minimal Web Audio mock driving the REAL
// `cymbalDef.factory`, so the assertions are about the shipped wiring.
//
// The last block closes the remaining gap between the two layers: it takes the
// input index the FACTORY assigns to each port and drives the REAL processor at
// that index, so a factory that wired `open_in` to the crash input would fail
// here and not only in a browser.

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { cymbalDef } from './cymbal';
import { MANUAL_STRIKE_KEY } from '$lib/ui/modules/manual-strike-actions';
import { TRIGGER_PULSE_S } from '$lib/audio/gate-trigger';
import type { ModuleNode } from '$lib/graph/types';

type Evt = { kind: 'set' | 'cancel'; value: number; time: number };

function mockParam(initial = 0) {
  const events: Evt[] = [];
  return {
    value: initial,
    events,
    setValueAtTime(v: number, t: number) {
      events.push({ kind: 'set', value: v, time: t });
      this.value = v;
    },
    cancelScheduledValues(t: number) {
      events.push({ kind: 'cancel', value: 0, time: t });
    },
  };
}

interface MockCtx {
  currentTime: number;
}

/** A ConstantSource stub that records what it was connected to, and where. */
function mockConstantSource(ctx: MockCtx) {
  return {
    offset: mockParam(1),
    started: 0,
    stopped: 0,
    disconnects: 0,
    connections: [] as { dest: unknown; output?: number; input?: number }[],
    // Real nodes carry their owning context; the strike pulse reads the clock
    // through it to time its falling edge off RENDERED progress.
    get context() {
      return ctx;
    },
    start() {
      this.started++;
    },
    stop() {
      this.stopped++;
    },
    connect(dest: unknown, output?: number, input?: number) {
      this.connections.push({ dest, output, input });
    },
    disconnect() {
      this.disconnects++;
    },
  };
}

const NODE_INPUTS = 7;

function makeMockCtx() {
  const sources: ReturnType<typeof mockConstantSource>[] = [];
  const built: { name: string; opts: Record<string, unknown> | undefined }[] = [];
  const worklet = {
    parameters: new Map(cymbalDef.params.map((p) => [p.id, mockParam(p.defaultValue)])),
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  const splitter = { connect: vi.fn(), disconnect: vi.fn() };

  class FakeAudioWorkletNode {
    parameters = worklet.parameters;
    connect = worklet.connect;
    disconnect = worklet.disconnect;
    constructor(_ctx: unknown, name: string, opts?: Record<string, unknown>) {
      built.push({ name, opts });
    }
  }
  (globalThis as unknown as { AudioWorkletNode: unknown }).AudioWorkletNode = FakeAudioWorkletNode;

  const ctx = {
    currentTime: 7,
    sampleRate: 48000,
    audioWorklet: { addModule: vi.fn(async () => {}) },
    createConstantSource: () => {
      const s = mockConstantSource(ctx as unknown as MockCtx);
      sources.push(s);
      return s;
    },
    createChannelSplitter: vi.fn(() => splitter),
  };

  return { ctx: ctx as unknown as AudioContext, raw: ctx, worklet, splitter, sources, built };
}

const node = (params: Record<string, number> = {}): ModuleNode =>
  ({ id: 'cy-factory', type: 'cymbal', domain: 'audio', position: { x: 0, y: 0 }, params, data: {} }) as ModuleNode;

/** The two sources, named by what they are wired to and not by creation order. */
function namedSources(sources: ReturnType<typeof mockConstantSource>[]) {
  const strike = sources.find((s) => s.connections.length === 1)!;
  const silence = sources.find((s) => s.connections.length === NODE_INPUTS)!;
  return { strike, silence };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('cymbal factory — the node it builds', () => {
  it('constructs the `cymbal` processor with seven inputs and ONE stereo output', async () => {
    const { ctx, built } = makeMockCtx();
    await cymbalDef.factory!(ctx, node());
    expect(built).toHaveLength(1);
    expect(built[0]!.name).toBe('cymbal');
    expect(built[0]!.opts).toMatchObject({
      numberOfInputs: NODE_INPUTS,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
  });

  it('audio_l and audio_r are the two legs of a splitter, never one shared stereo node', async () => {
    const { ctx, worklet, splitter } = makeMockCtx();
    const handle = await cymbalDef.factory!(ctx, node());
    expect(worklet.connect).toHaveBeenCalledWith(splitter, 0);
    expect(handle.outputs.get('audio_l')).toEqual({ node: splitter, output: 0 });
    expect(handle.outputs.get('audio_r')).toEqual({ node: splitter, output: 1 });
    expect([...handle.outputs.keys()]).toEqual(cymbalDef.outputs.map((o) => o.id));
  });

  it('every def input resolves: seven node inputs on distinct indices, the rest onto AudioParams', async () => {
    const { ctx, worklet } = makeMockCtx();
    const handle = await cymbalDef.factory!(ctx, node());
    expect([...handle.inputs.keys()].sort()).toEqual(cymbalDef.inputs.map((p) => p.id).sort());

    const nodeInputs = cymbalDef.inputs.filter((p) => !p.paramTarget);
    const indices = nodeInputs.map((p) => {
      const target = handle.inputs.get(p.id)!;
      expect(target.param, `${p.id} is a node input, not a param`).toBeUndefined();
      return target.input;
    });
    expect(indices.slice().sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);

    for (const port of cymbalDef.inputs) {
      if (!port.paramTarget) continue;
      const target = handle.inputs.get(port.id)!;
      expect(target.param, `${port.id} must land on the '${port.paramTarget}' AudioParam`).toBe(
        worklet.parameters.get(port.paramTarget),
      );
    }
  });

  it('writes the node’s saved params onto the worklet, and the def default for the rest', async () => {
    const { ctx, worklet } = makeMockCtx();
    await cymbalDef.factory!(ctx, node({ voice: 2, color: 4321 }));
    for (const p of cymbalDef.params) {
      const want = p.id === 'voice' ? 2 : p.id === 'color' ? 4321 : p.defaultValue;
      expect(worklet.parameters.get(p.id)!.events.at(-1), p.id).toEqual({ kind: 'set', value: want, time: 7 });
    }
  });

  it('setParam / readParam round-trip through the worklet AudioParam', async () => {
    const { ctx, worklet } = makeMockCtx();
    const handle = await cymbalDef.factory!(ctx, node());
    handle.setParam!('open_decay', 1234);
    expect(worklet.parameters.get('open_decay')!.value).toBe(1234);
    expect(handle.readParam!('open_decay')).toBe(1234);
    expect(handle.readParam!('nope')).toBeUndefined();
  });
});

describe('cymbal factory — the keep-alive and the STRIKE source', () => {
  it('pins silence on all seven inputs, once each', async () => {
    const { ctx, sources } = makeMockCtx();
    await cymbalDef.factory!(ctx, node());
    const { silence } = namedSources(sources);
    expect(silence, 'the seven-input silence keep-alive').toBeDefined();
    expect(silence.connections.map((c) => c.input).sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(silence.offset.value).toBe(0);
    expect(silence.started).toBe(1);
  });

  it('has a DEDICATED ConstantSource on the trigger input, separate from the keep-alive', async () => {
    const { ctx, sources } = makeMockCtx();
    const handle = await cymbalDef.factory!(ctx, node());
    expect(sources.length, 'silence keep-alive + strike source').toBe(2);
    const { strike, silence } = namedSources(sources);
    expect(strike, 'a dedicated strike ConstantSource').toBeDefined();
    expect(strike).not.toBe(silence);
    // It must land on the input the def calls trigger_in: that is the one that
    // plays the VOICE selection. Any other index is still a valid graph edge
    // and plays the wrong sound.
    expect(strike.connections[0]!.input).toBe(handle.inputs.get('trigger_in')!.input);
    expect(strike.started, 'a ConstantSource that is never started emits nothing').toBe(1);
    expect(strike.offset.value, 'it must REST at 0 so it does not hold the trigger high').toBe(0);
  });

  it('answers the manualTrigger read key with a callable, and nothing else', async () => {
    const { ctx } = makeMockCtx();
    const handle = await cymbalDef.factory!(ctx, node());
    expect(typeof handle.read?.(MANUAL_STRIKE_KEY)).toBe('function');
    expect(handle.read?.('somethingElse')).toBeUndefined();
  });

  it('firing raises the line AT ONCE, holds it until the pulse has rendered, then lowers it', async () => {
    vi.useFakeTimers();
    const { ctx, raw, sources } = makeMockCtx();
    const handle = await cymbalDef.factory!(ctx, node());
    const { strike } = namedSources(sources);
    const fire = handle.read!(MANUAL_STRIKE_KEY) as () => void;

    fire();
    // The rise is a direct value write, not a scheduled event: a pulse
    // scheduled at `currentTime` can land behind the render thread and vanish.
    expect(strike.offset.value).toBe(1);
    expect(strike.offset.events.at(-1)?.kind, 'stale automation is cleared first').toBe('cancel');

    // Wall-clock time alone must not drop it: no audio has rendered yet.
    vi.advanceTimersByTime(50);
    expect(strike.offset.value, 'held until the context has rendered the pulse').toBe(1);

    // Once more than the pulse width has rendered, the falling edge lands.
    raw.currentTime += TRIGGER_PULSE_S * 4;
    vi.advanceTimersByTime(20);
    expect(strike.offset.value, 'a stuck-high trigger could never strike again').toBe(0);
  });

  it('a second fire after the fall is a second rising edge', async () => {
    vi.useFakeTimers();
    const { ctx, raw, sources } = makeMockCtx();
    const handle = await cymbalDef.factory!(ctx, node());
    const { strike } = namedSources(sources);
    const fire = handle.read!(MANUAL_STRIKE_KEY) as () => void;

    const seen: number[] = [];
    for (let hit = 0; hit < 2; hit++) {
      fire();
      seen.push(strike.offset.value);
      raw.currentTime += TRIGGER_PULSE_S * 4;
      vi.advanceTimersByTime(20);
      seen.push(strike.offset.value);
    }
    expect(seen).toEqual([1, 0, 1, 0]);
  });

  it('writes NOTHING to the worklet params: the audition is not a patch edit', async () => {
    const { ctx, worklet } = makeMockCtx();
    const handle = await cymbalDef.factory!(ctx, node());
    const before = [...worklet.parameters.values()].map((p) => p.events.length);
    (handle.read!(MANUAL_STRIKE_KEY) as () => void)();
    expect([...worklet.parameters.values()].map((p) => p.events.length)).toEqual(before);
  });

  it('dispose() stops both sources and disconnects the graph', async () => {
    const { ctx, sources, worklet, splitter } = makeMockCtx();
    const handle = await cymbalDef.factory!(ctx, node());
    const { strike, silence } = namedSources(sources);
    handle.dispose?.();
    expect(strike.stopped).toBe(1);
    expect(silence.stopped).toBe(1);
    expect(worklet.disconnect).toHaveBeenCalled();
    expect(splitter.disconnect).toHaveBeenCalled();
  });
});

// ── FACTORY ↔ WORKLET: the input indices mean what the port names say ─────────

const SR = 48000;
const BLOCK = 128;
type Proc = {
  process: (i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>) => boolean;
};

describe('cymbal factory ↔ worklet — a port’s index reaches that port’s behaviour', () => {
  let Ctor: new () => Proc;
  let indexOf: Record<string, number>;

  beforeAll(async () => {
    (globalThis as unknown as { sampleRate: number }).sampleRate = SR;
    const g = globalThis as unknown as { registerProcessor?: (n: string, c: new () => Proc) => void };
    const prev = g.registerProcessor;
    let registered: (new () => Proc) | null = null;
    g.registerProcessor = (_n, ctor) => {
      registered = ctor;
    };
    await import('../../../../../dsp/src/cymbal');
    g.registerProcessor = prev;
    if (!registered) throw new Error('cymbal processor did not register');
    Ctor = registered;

    const { ctx } = makeMockCtx();
    const handle = await cymbalDef.factory!(ctx, node());
    indexOf = {};
    for (const port of cymbalDef.inputs) {
      if (!port.paramTarget) indexOf[port.id] = handle.inputs.get(port.id)!.input;
    }
  });

  const AT = Math.round(0.05 * SR);
  const PULSE_N = Math.round(0.005 * SR);
  const pulse = (n: number): number => (n >= AT && n < AT + PULSE_N ? 1 : 0);

  /** Render with each driver placed at the index the FACTORY gave that port. */
  function render(seconds: number, drive: Record<string, (n: number) => number>): Float32Array {
    const proc = new Ctor();
    const total = Math.round(SR * seconds);
    const out = new Float32Array(total);
    const params: Record<string, Float32Array> = {};
    for (const p of cymbalDef.params) params[p.id] = new Float32Array([p.defaultValue]);
    for (let g = 0; g < total; g += BLOCK) {
      const len = Math.min(BLOCK, total - g);
      const inputs: Float32Array[][] = [];
      for (let k = 0; k < NODE_INPUTS; k++) inputs.push([new Float32Array(len)]);
      for (const [port, fn] of Object.entries(drive)) {
        const buf = inputs[indexOf[port]!]![0]!;
        for (let i = 0; i < len; i++) buf[i] = fn(g + i);
      }
      const l = new Float32Array(len);
      const r = new Float32Array(len);
      proc.process(inputs, [[l, r]], params);
      out.set(l, g);
    }
    return out;
  }

  const rms = (b: Float32Array, s: number, e: number): number => {
    let x = 0;
    for (let i = s; i < e; i++) x += b[i]! * b[i]!;
    return Math.sqrt(x / Math.max(1, e - s));
  };
  const ringMs = (b: Float32Array): number => {
    for (let i = b.length - 1; i >= 0; i--) if (Math.abs(b[i]!) > 1e-3) return (i / SR) * 1000 - 50;
    return 0;
  };

  it('the three sounds come out of the three inputs named for them', () => {
    const closed = ringMs(render(4, { closed_in: pulse }));
    const open = ringMs(render(4, { open_in: pulse }));
    const crash = ringMs(render(4, { crash_in: pulse }));
    expect(closed).toBeGreaterThan(10);
    expect(closed).toBeLessThan(120);
    expect(open).toBeGreaterThan(closed * 3);
    expect(open).toBeLessThan(900);
    expect(crash).toBeGreaterThan(open * 2);
  });

  it('trigger_in (where STRIKE is summed) plays the default VOICE: a closed hat', () => {
    const viaTrigger = render(1, { trigger_in: pulse });
    const viaClosed = render(1, { closed_in: pulse });
    expect(rms(viaTrigger, AT, AT + 2400)).toBeGreaterThan(0.01);
    let diff = 0;
    for (let i = 0; i < viaTrigger.length; i++) diff = Math.max(diff, Math.abs(viaTrigger[i]! - viaClosed[i]!));
    expect(diff).toBe(0);
  });

  it('choke_in silences, accent_in makes louder, and pitch_cv / accent_in alone strike nothing', () => {
    const w0 = Math.round(0.3 * SR);
    const w1 = Math.round(0.4 * SR);
    const free = render(0.5, { crash_in: pulse });
    const choked = render(0.5, { crash_in: pulse, choke_in: (n) => (n > Math.round(0.2 * SR) ? 1 : 0) });
    expect(rms(free, w0, w1)).toBeGreaterThan(1e-3);
    expect(rms(choked, w0, w1)).toBeLessThan(rms(free, w0, w1) * 0.01);

    const plain = render(0.3, { closed_in: pulse });
    const hot = render(0.3, { closed_in: pulse, accent_in: () => 1 });
    expect(rms(hot, AT, hot.length)).toBeGreaterThan(rms(plain, AT, plain.length) * 1.3);

    // The CV inputs are not triggers: a pulse on them must stay silent.
    for (const port of ['accent_in', 'pitch_cv']) {
      const out = render(0.3, { [port]: pulse });
      expect(rms(out, 0, out.length), `${port} struck the voice`).toBe(0);
    }
  });
});

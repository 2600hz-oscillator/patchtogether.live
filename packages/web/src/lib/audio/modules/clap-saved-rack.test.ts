// CLAP — A RACK SAVED WITH THE FIRST CLAP STILL LOADS, STILL HAS ITS CABLES,
// AND STILL MAKES THE SAME CLAP.
//
// The clap was reworked in place: same type id, sixteen more params, a choke
// input, a stereo pair. A saved rack stores a module as its type id, the
// params the user touched, and its cables by port id. There is no migration
// step, so whether an old rack survives is decided entirely by whether the
// new def still answers to the old ids, with the old meanings.
//
// This file follows one old rack through every layer that could lose it:
//
//   1. THE FILE LOADS. `__fixtures__/clap-v1-rack.imp.json` holds a clap with
//      nine params moved off their defaults and a cable on every port the
//      first clap had. The real loader (`loadEnvelopeIntoStore`, against the
//      real registries) must keep the node, keep its stored params as stored,
//      and drop no cable.
//   2. THE CABLES LAND WHERE THEY DID. Each cable's port must resolve, in the
//      REAL factory's port maps, to the worklet input or output index the
//      first clap used for it.
//   3. IT SOUNDS THE SAME. The factory is built from the loaded node, and the
//      real processor is run with exactly the param values the factory seeded
//      and CV on every cable, beside the FIRST clap's processor (kept verbatim
//      in packages/dsp/src/lib/clap-v1-oracle-worklet.fixture.ts) given the
//      same stored params. The mono output must match sample for sample.
//
// ⚠ WHAT THIS CANNOT COVER, stated rather than papered over.
//   * The fixture is AUTHORED from the first clap's contract (its ids at
//     commit 1aed4b14a), then frozen. It proves the loader and the def handle
//     that contract; it does not prove it resembles any real user's rack.
//   * Step 2 uses a mock Web Audio context and step 3 runs the processor
//     class directly. Neither is a browser. That the cables carry audio in a
//     real AudioContext is the e2e spec's job, and that runs in CI only.
//   * Clip automation recorded against the clap's knobs is not exercised
//     here. It is stored normalised against each param's min/max, which is why
//     clap.test.ts pins those ranges as literals.

import { describe, it, expect, beforeAll, vi } from 'vitest';
import * as Y from 'yjs';
import { syncedStore, getYjsDoc } from '@syncedstore/core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  loadEnvelopeIntoStore,
  makeEnvelope,
  parseEnvelope,
  serializeEnvelope,
  type LivePatch,
  type LoadDiagnostic,
} from '$lib/graph/persistence';
import type { ModuleNode, Edge } from '$lib/graph/types';
import { clapDef } from './clap';

const FIXTURE = fileURLToPath(
  new URL('../../graph/__fixtures__/clap-v1-rack.imp.json', import.meta.url),
);

/** What the fixture's clap had stored. The pad is never stored. */
const STORED: Readonly<Record<string, number>> = {
  pulses: 4, spread: 14, tone: 1800, width: 0.3, tail: 420,
  color: 0.6, snap: 0.35, drive: 0.5, level: -3,
};

/** Every cable on the fixture's clap: edge id → [clap port, the worklet input
 *  or output index the FIRST clap's factory used for it]. */
const CLAP_CABLES: ReadonlyArray<readonly [string, 'in' | 'out', string, number]> = [
  ['e-trig', 'in', 'trigger_in', 0],
  ['e-accent', 'in', 'accent_in', 1],
  ['e-tone', 'in', 'tone_cv', 2],
  ['e-tail', 'in', 'tail_cv', 3],
  ['e-spread', 'in', 'spread_cv', 4],
  ['e-out-l', 'out', 'audio_out', 0],
  ['e-out-r', 'out', 'audio_out', 0],
];

function freshPatch(): { ydoc: Y.Doc; store: LivePatch } {
  const store = syncedStore<{ nodes: Record<string, ModuleNode>; edges: Record<string, Edge> }>({
    nodes: {},
    edges: {},
  });
  return { ydoc: getYjsDoc(store), store: store as unknown as LivePatch };
}

let diagnostics: LoadDiagnostic[];
let nodes: Record<string, ModuleNode | undefined>;
let edges: Record<string, Edge | undefined>;

beforeAll(async () => {
  // The REAL registries: the loader resolves `clap`, `kria`, `lfo` and
  // `audioOut` from them, so this exercises the shipped contract.
  await import('$lib/audio/modules');
  await import('$lib/video/modules');
  await import('$lib/meta/modules');

  const dest = freshPatch();
  const result = loadEnvelopeIntoStore(parseEnvelope(readFileSync(FIXTURE, 'utf8')), dest.ydoc, dest.store);
  diagnostics = result.diagnostics;
  nodes = dest.store.nodes;
  edges = dest.store.edges;
});

describe('old clap rack — 1. the file loads', () => {
  it('loads with nothing reported: no dropped node, no dropped cable', () => {
    expect(diagnostics).toEqual([]);
  });

  it('the clap is there, still a `clap`, where it was', () => {
    const n = nodes['clap-1'];
    expect(n, 'the fixture has no clap node — this whole file would prove nothing').toBeDefined();
    expect(n!.type).toBe('clap');
    expect(n!.position).toEqual({ x: 420, y: 40 });
  });

  it('its stored params come back exactly as stored — none changed, none added', () => {
    // Plain copy: the store hands back a proxy.
    const got = { ...(nodes['clap-1']!.params as Record<string, number>) };
    expect(got).toEqual(STORED);
    // Loading must not write defaults for the newer params into the rack.
    for (const p of clapDef.params.slice(10)) expect(p.id in got, p.id).toBe(false);
  });

  it('every stored param id still exists, and its stored value is inside the range', () => {
    for (const [id, v] of Object.entries(STORED)) {
      const p = clapDef.params.find((q) => q.id === id);
      expect(p, `${id} is still a clap param`).toBeDefined();
      expect(v, id).toBeGreaterThanOrEqual(p!.min);
      expect(v, id).toBeLessThanOrEqual(p!.max);
    }
  });

  it('every cable on the clap survives, on the port it was saved on', () => {
    for (const [id, dir, port] of CLAP_CABLES) {
      const e = edges[id];
      expect(e, `cable ${id} was dropped`).toBeDefined();
      const end = dir === 'in' ? e!.target : e!.source;
      expect(end.nodeId, id).toBe('clap-1');
      expect(end.portId, id).toBe(port);
    }
    // Exactly these, so a cable that silently vanished cannot hide in a count.
    const onClap = Object.values(edges)
      .filter((e): e is Edge => !!e && (e.source.nodeId === 'clap-1' || e.target.nodeId === 'clap-1'))
      .map((e) => e.id)
      .sort();
    expect(onClap).toEqual(CLAP_CABLES.map((c) => c[0]).sort());
  });

  it('NEGATIVE CONTROL: the loader DOES report a cable whose port is gone', () => {
    // The assertion above is only worth something if a missing port is
    // reported. Same rack, plus one cable from a clap output that never
    // existed.
    const src = freshPatch();
    loadEnvelopeIntoStore(parseEnvelope(readFileSync(FIXTURE, 'utf8')), src.ydoc, src.store);
    src.ydoc.transact(() => {
      (src.store.edges as Record<string, unknown>)['e-bogus'] = {
        id: 'e-bogus',
        source: { nodeId: 'clap-1', portId: 'audio_main' },
        target: { nodeId: 'out-1', portId: 'L' },
        sourceType: 'audio',
        targetType: 'audio',
      };
    });
    const dest = freshPatch();
    const r = loadEnvelopeIntoStore(
      parseEnvelope(serializeEnvelope(makeEnvelope(src.ydoc))), dest.ydoc, dest.store,
    );
    // Exactly one report, and it is for the bogus cable.
    expect(r.diagnostics.map((d) => [d.nodeId, d.type])).toEqual([['e-bogus', 'edge']]);
    expect(r.diagnostics[0]!.reason).toMatch(/^invalid edge dropped/);
    expect(dest.store.edges['e-bogus']).toBeUndefined();
    // …and the real cables are untouched by it.
    expect(dest.store.edges['e-out-l']).toBeDefined();
  });
});

// ── 2 + 3: the factory built from the loaded node, then the sound ───────────

const SR = 48000;
const BLOCK = 128;

type MockParam = { value: number; setValueAtTime(v: number, t: number): void };
interface Built {
  inputs: Map<string, { node: unknown; input: number; param?: unknown }>;
  outputs: Map<string, { node: unknown; output: number }>;
  parameters: Map<string, MockParam>;
  worklet: unknown;
  options: { numberOfInputs?: number; numberOfOutputs?: number };
}

async function buildFromLoadedNode(): Promise<Built> {
  const parameters = new Map<string, MockParam>(
    clapDef.params.map((p) => [
      p.id,
      { value: p.defaultValue, setValueAtTime(v: number) { this.value = v; } },
    ]),
  );
  const captured: { node: unknown; options: Built['options'] }[] = [];
  class FakeAudioWorkletNode {
    parameters = parameters;
    constructor(_ctx: unknown, _name: string, options?: Built['options']) {
      captured.push({ node: this, options: options ?? {} });
    }
    connect(): void {}
    disconnect(): void {}
  }
  (globalThis as unknown as { AudioWorkletNode: unknown }).AudioWorkletNode = FakeAudioWorkletNode;
  const ctx = {
    currentTime: 0,
    sampleRate: SR,
    audioWorklet: { addModule: async () => {} },
    createConstantSource: () => ({
      offset: { value: 0 }, start() {}, stop() {}, connect() {}, disconnect() {},
    }),
  } as unknown as AudioContext;
  // The node EXACTLY as the loader produced it (a plain copy of the proxy).
  const loaded = nodes['clap-1']!;
  const node = {
    id: loaded.id, type: loaded.type, domain: loaded.domain,
    position: { ...loaded.position },
    params: { ...(loaded.params as Record<string, number>) },
    data: {},
  } as ModuleNode;
  const handle = await clapDef.factory!(ctx, node);
  return {
    inputs: handle.inputs as Built['inputs'],
    outputs: handle.outputs as Built['outputs'],
    parameters,
    worklet: captured[0]!.node,
    options: captured[0]!.options,
  };
}

describe('old clap rack — 2. the cables land where they did', () => {
  it('each saved cable resolves to the worklet index the first clap used', async () => {
    const b = await buildFromLoadedNode();
    for (const [id, dir, port, index] of CLAP_CABLES) {
      if (dir === 'in') {
        const got = b.inputs.get(port);
        expect(got, `${id}: ${port} is not in the factory's input map`).toBeDefined();
        expect(got!.node, id).toBe(b.worklet);
        expect(got!.input, `${id}: ${port}`).toBe(index);
        // Still a node input. Routed onto an AudioParam instead, tone_cv would
        // lose its 1.5 octaves-per-volt law and a saved cable would do
        // something else.
        expect(got!.param, `${id}: ${port}`).toBeUndefined();
      } else {
        const got = b.outputs.get(port);
        expect(got, `${id}: ${port} is not in the factory's output map`).toBeDefined();
        expect(got!.node, id).toBe(b.worklet);
        expect(got!.output, `${id}: ${port}`).toBe(index);
      }
    }
  });

  it('the factory seeds the stored values, and defaults for everything newer', async () => {
    const b = await buildFromLoadedNode();
    for (const p of clapDef.params) {
      expect(b.parameters.get(p.id)!.value, p.id).toBe(STORED[p.id] ?? p.defaultValue);
    }
  });
});

type Proc = {
  process: (i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>) => boolean;
};
type ProcCtor = new () => Proc;

async function capture(load: () => Promise<unknown>): Promise<ProcCtor> {
  const g = globalThis as unknown as { registerProcessor?: (n: string, c: ProcCtor) => void };
  const prev = g.registerProcessor;
  let got: ProcCtor | null = null;
  g.registerProcessor = (_n, c) => { got = c; };
  // The worklets register as an import side effect; make sure it runs here.
  vi.resetModules();
  await load();
  g.registerProcessor = prev;
  if (!got) throw new Error('processor did not register');
  return got;
}

describe('old clap rack — 3. it sounds the same', () => {
  let NewProc: ProcCtor;
  let OldProc: ProcCtor;

  beforeAll(async () => {
    (globalThis as unknown as { sampleRate: number }).sampleRate = SR;
    NewProc = await capture(() => import('../../../../../dsp/src/clap'));
    OldProc = await capture(
      () => import('../../../../../dsp/src/lib/clap-v1-oracle-worklet.fixture'),
    );
  });

  /** The signal on each of the fixture's five input cables. A trigger every
   *  quarter second and three slow CVs, as the fixture's kria and LFO would
   *  give. */
  function cableSignal(port: string, n: number): number {
    const t = n / SR;
    if (port === 'trigger_in') return n % Math.round(0.25 * SR) < 240 ? 1 : 0;
    if (port === 'accent_in') return 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.5 * t);
    if (port === 'tone_cv') return 0.6 * Math.sin(2 * Math.PI * 0.5 * t + Math.PI / 2);
    if (port === 'tail_cv') return 0.6 * Math.sin(2 * Math.PI * 0.5 * t + Math.PI);
    if (port === 'spread_cv') return 0.6 * Math.sin(2 * Math.PI * 0.5 * t + (3 * Math.PI) / 2);
    return 0;
  }

  /** Run the NEW processor wired as the factory wired it; return each output
   *  by worklet output index. */
  function runNew(b: Built, seconds: number, mutate?: (p: Record<string, number>) => void): Float32Array[] {
    const proc = new NewProc();
    const nIn = b.options.numberOfInputs!;
    const nOut = b.options.numberOfOutputs!;
    const total = Math.round(seconds * SR);
    const outs = Array.from({ length: nOut }, () => new Float32Array(total));
    const values: Record<string, number> = {};
    for (const [id, p] of b.parameters) values[id] = p.value;
    mutate?.(values);
    // Which fixture cable feeds which worklet input, by the factory's map.
    const feed = new Map<number, string>();
    for (const [, dir, port] of CLAP_CABLES) {
      if (dir === 'in') feed.set(b.inputs.get(port)!.input, port);
    }
    for (let start = 0; start + BLOCK <= total; start += BLOCK) {
      const params: Record<string, Float32Array> = {};
      for (const [id, v] of Object.entries(values)) params[id] = new Float32Array([v]);
      const ins = Array.from({ length: nIn }, (_, i) => {
        const buf = new Float32Array(BLOCK);
        const port = feed.get(i);
        if (port) for (let s = 0; s < BLOCK; s++) buf[s] = cableSignal(port, start + s);
        return [buf];
      });
      const o = Array.from({ length: nOut }, () => [new Float32Array(BLOCK)]);
      proc.process(ins, o, params);
      for (let k = 0; k < nOut; k++) outs[k]!.set(o[k]![0]!, start);
    }
    return outs;
  }

  /** Run the FIRST clap's processor the way the first clap's factory did:
   *  five inputs in its fixed order, one output, its ten params. */
  function runOld(seconds: number): Float32Array {
    const proc = new OldProc();
    const total = Math.round(seconds * SR);
    const out = new Float32Array(total);
    const order = ['trigger_in', 'accent_in', 'tone_cv', 'tail_cv', 'spread_cv'];
    const values: Record<string, number> = {
      pulses: 3, spread: 10, tone: 1000, width: 0.5, tail: 150,
      color: 0.15, snap: 0.5, drive: 0.2, level: 0, strike: 0,
      ...STORED,
    };
    for (let start = 0; start + BLOCK <= total; start += BLOCK) {
      const params: Record<string, Float32Array> = {};
      for (const [id, v] of Object.entries(values)) params[id] = new Float32Array([v]);
      const ins = order.map((port) => {
        const buf = new Float32Array(BLOCK);
        for (let s = 0; s < BLOCK; s++) buf[s] = cableSignal(port, start + s);
        return [buf];
      });
      const o = [[new Float32Array(BLOCK)]];
      proc.process(ins, o, params);
      out.set(o[0]![0]!, start);
    }
    return out;
  }

  const maxDiff = (a: Float32Array, b: Float32Array): number => {
    let d = 0;
    for (let i = 0; i < a.length; i++) {
      const x = Math.abs((a[i] ?? 0) - (b[i] ?? 0));
      if (!(x <= d)) d = x; // NaN must fail, not compare as equal
    }
    return d;
  };
  const peak = (b: Float32Array): number => {
    let p = 0;
    for (const v of b) p = Math.max(p, Math.abs(v));
    return p;
  };

  it('the cable on `audio_out` carries the first clap\'s output, sample for sample', async () => {
    const b = await buildFromLoadedNode();
    const outs = runNew(b, 2);
    const mono = outs[b.outputs.get('audio_out')!.output]!;
    const old = runOld(2);
    // It is a real, sounding render: eight strikes with CV on every cable.
    expect(peak(old)).toBeGreaterThan(0.2);
    expect(maxDiff(mono, old)).toBe(0);
  });

  it('NEGATIVE CONTROL: one stored value off, or one new param off its default, is seen', async () => {
    const b = await buildFromLoadedNode();
    const old = runOld(2);
    const at = (mutate: (p: Record<string, number>) => void): number =>
      maxDiff(runNew(b, 2, mutate)[b.outputs.get('audio_out')!.output]!, old);
    expect(at((p) => { p.tail = 421; })).toBeGreaterThan(1e-4);
    expect(at((p) => { p.body = 0.5; })).toBeGreaterThan(1e-4);
    expect(at((p) => { p.room_gate = 0.5; })).toBeGreaterThan(1e-4);
  });

  it('the new stereo pair plays the same clap, and STEREO does not reach the mono jack', async () => {
    const b = await buildFromLoadedNode();
    const outs = runNew(b, 2);
    const mono = outs[b.outputs.get('audio_out')!.output]!;
    const l = outs[b.outputs.get('stereo_l')!.output]!;
    const r = outs[b.outputs.get('stereo_r')!.output]!;
    expect(peak(l)).toBeGreaterThan(0.2);
    expect(peak(r)).toBeGreaterThan(0.2);
    expect(maxDiff(l, r), 'the pair is not just two copies').toBeGreaterThan(0.01);
    const narrow = runNew(b, 2, (p) => { p.stereo = 0; });
    expect(maxDiff(narrow[b.outputs.get('audio_out')!.output]!, mono)).toBe(0);
  });
});

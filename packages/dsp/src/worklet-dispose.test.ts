// The dispose message really reaches the big-buffer processors, and after it
// each one returns false from process() and lets go of its buffers.
//
// WHY. A processor that returns true from process() is kept alive by the
// browser for the life of the page, buffers and all, even after its module
// disconnected everything. These six hold the most memory (measured below at
// construction, before any audio): CLOUDSEED ~43 MB, TWOTRACKS ~15 MB,
// COFEFVE ~3.7 MB, CHARLOTTES ECHOS ~3 MB, CLOUDS ~0.7 MB, and SAMSLOOP holds
// whatever sample is loaded. The web side sends `{ type: 'dispose' }` when a
// module is removed (worklet-guard.ts `releaseOwnedWorklets`).
//
// Each case is controlled in both directions: the SAME processor, sent a
// different message, keeps returning true and keeps its buffers. Without that,
// a processor that simply returned false on any message would pass.

import { beforeAll, describe, expect, it } from 'vitest';

const SR = 48_000;
const BLOCK = 128;

interface FakePort {
  onmessage: ((e: { data: unknown }) => void) | null;
  postMessage: (m: unknown) => void;
}
interface ProcInstance {
  port: FakePort;
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean;
}
type ProcCtor = (new (o?: unknown) => ProcInstance) & {
  parameterDescriptors?: ReadonlyArray<{ name: string; defaultValue: number }>;
};

const ctors = new Map<string, ProcCtor>();

beforeAll(async () => {
  const g = globalThis as unknown as {
    sampleRate?: number;
    AudioWorkletProcessor?: unknown;
    registerProcessor?: (n: string, c: ProcCtor) => void;
  };
  g.sampleRate = SR;
  // A port-having base, like the real AudioWorkletGlobalScope gives.
  g.AudioWorkletProcessor = class {
    port: FakePort = { onmessage: null, postMessage: (): void => {} };
  };
  g.registerProcessor = (n, c) => {
    ctors.set(n, c);
  };
  await import('./twotracks');
  await import('./samsloop');
  await import('./clouds');
  await import('./cloudseed');
  await import('./cofefve');
  await import('./charlottes-echos');
});

/** Bytes of ArrayBuffer storage reachable from `root` (what a leaked,
 *  never-collected processor keeps alive). */
function retainedBytes(root: unknown): number {
  const seen = new WeakSet<object>();
  const buffers = new Set<ArrayBufferLike>();
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const v = stack.pop();
    if (v === null || typeof v !== 'object' || seen.has(v)) continue;
    seen.add(v);
    if (ArrayBuffer.isView(v)) {
      buffers.add(v.buffer);
      continue;
    }
    if (v instanceof ArrayBuffer) {
      buffers.add(v);
      continue;
    }
    for (const k of Object.getOwnPropertyNames(v)) stack.push((v as Record<string, unknown>)[k]);
  }
  let n = 0;
  for (const b of buffers) n += b.byteLength;
  return n;
}

function paramsOf(C: ProcCtor): Record<string, Float32Array> {
  const p: Record<string, Float32Array> = {};
  for (const d of C.parameterDescriptors ?? []) p[d.name] = new Float32Array([d.defaultValue]);
  return p;
}

/** Inputs/outputs wide enough for every processor here (extra slots are
 *  ignored; missing ones would make a processor bail early). */
function block(): { inputs: Float32Array[][]; outputs: Float32Array[][] } {
  const inputs = Array.from({ length: 4 }, () => [new Float32Array(BLOCK).fill(0.25)]);
  const outputs = Array.from({ length: 2 }, () => [new Float32Array(BLOCK), new Float32Array(BLOCK)]);
  return { inputs, outputs };
}

function send(proc: ProcInstance, data: unknown): void {
  expect(proc.port.onmessage, 'the processor must listen on its port').toBeTypeOf('function');
  proc.port.onmessage!({ data });
}

interface Case {
  processor: string;
  /** Bytes it must hold BEFORE dispose (proves the test sees the buffers). */
  minBytes: number;
  /** Prepare the instance (e.g. load a sample) before the first block. */
  setup?: (p: ProcInstance) => void;
}

const SAMPLE_SECONDS = 10;
const CASES: Case[] = [
  { processor: 'cloudseed', minBytes: 40 * 1024 * 1024 },
  { processor: 'twotracks', minBytes: 14 * 1024 * 1024 },
  { processor: 'cofefve', minBytes: 3 * 1024 * 1024 },
  { processor: 'charlottes-echos', minBytes: 2.5 * 1024 * 1024 },
  { processor: 'clouds', minBytes: 0.5 * 1024 * 1024 },
  {
    processor: 'samsloop',
    minBytes: SAMPLE_SECONDS * SR * 4,
    setup: (p) => send(p, {
      type: 'loadSample',
      samples: new Float32Array(SAMPLE_SECONDS * SR).fill(0.1).buffer,
      sampleRate: SR,
    }),
  },
];

/** What is left after dispose: per-instance bookkeeping, not audio buffers. */
const MAX_BYTES_AFTER = 64 * 1024;

describe('worklet dispose: the big-buffer processors let go when their module is removed', () => {
  for (const c of CASES) {
    describe(c.processor, () => {
      function make(): { proc: ProcInstance; params: Record<string, Float32Array> } {
        const C = ctors.get(c.processor);
        if (!C) throw new Error(`${c.processor} did not registerProcessor`);
        const proc = new C({ processorOptions: {} });
        c.setup?.(proc);
        return { proc, params: paramsOf(C) };
      }

      it('{ type: "dispose" } → process() returns false and the buffers are dropped', () => {
        const { proc, params } = make();
        const before = retainedBytes(proc);
        expect(before, 'holds its buffers before dispose').toBeGreaterThanOrEqual(c.minBytes);
        const b = block();
        expect(proc.process(b.inputs, b.outputs, params), 'live before dispose').toBe(true);

        send(proc, { type: 'dispose' });
        const b2 = block();
        expect(proc.process(b2.inputs, b2.outputs, params), 'returns false after dispose').toBe(false);
        expect(proc.process(b2.inputs, b2.outputs, params), 'and keeps returning false').toBe(false);
        const after = retainedBytes(proc);
        expect(after, `bytes still held after dispose (was ${before})`).toBeLessThan(MAX_BYTES_AFTER);
      });

      it('the bare string "dispose" works too (the older BEADS/PHASES form)', () => {
        const { proc, params } = make();
        send(proc, 'dispose');
        const b = block();
        expect(proc.process(b.inputs, b.outputs, params)).toBe(false);
      });

      it('messages after dispose are ignored and do not throw or re-allocate', () => {
        const { proc, params } = make();
        send(proc, { type: 'dispose' });
        expect(() => {
          send(proc, { type: 'loadSample', samples: new Float32Array(SR).buffer, sampleRate: SR });
          send(proc, { type: 'load-tape', reel: 'a', bufL: new Float32Array(SR).buffer, bufR: new Float32Array(SR).buffer, bufLen: SR });
          send(proc, { type: 'dump-tape', reel: 'a' });
          send(proc, { type: 'setParam', id: 0, value: 0.5 });
          send(proc, { type: 'clearBuffers' });
        }).not.toThrow();
        const b = block();
        expect(proc.process(b.inputs, b.outputs, params)).toBe(false);
        expect(retainedBytes(proc)).toBeLessThan(MAX_BYTES_AFTER);
      });

      it('CONTROL: a different message leaves it running with its buffers', () => {
        const { proc, params } = make();
        send(proc, { type: 'disposed' });
        send(proc, { type: 'reset', reel: 'a' });
        send(proc, { kind: 'dispose' });
        for (let i = 0; i < 3; i++) {
          const b = block();
          expect(proc.process(b.inputs, b.outputs, params)).toBe(true);
        }
        expect(retainedBytes(proc)).toBeGreaterThanOrEqual(c.minBytes);
      });
    });
  }
});

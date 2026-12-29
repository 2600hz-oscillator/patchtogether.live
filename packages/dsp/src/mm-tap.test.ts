import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

interface Tap {
  port: { onmessage: (e: { data: unknown }) => void; postMessage: ReturnType<typeof vi.fn> };
  process(inputs: Float32Array[][]): boolean;
}
let TapProcessor: new (options?: unknown) => Tap;

beforeAll(async () => {
  vi.stubGlobal('sampleRate', 48000);
  vi.stubGlobal('currentFrame', 0);
  vi.stubGlobal(
    'AudioWorkletProcessor',
    class {
      port = { onmessage: () => {}, postMessage: vi.fn() };
    },
  );
  vi.stubGlobal('registerProcessor', (_name: string, ctor: typeof TapProcessor) => {
    TapProcessor = ctor;
  });
  await import('./mm-tap');
});
afterAll(() => vi.unstubAllGlobals());

const block = (v: number): Float32Array[] => [new Float32Array(128).fill(v)];
const none: Float32Array[] = [];
const eight = (first: Float32Array[]): Float32Array[][] => [first, ...Array(7).fill(none)];

describe('the shipping mm-tap worklet', () => {
  it('posts all eight jacks first, then only what changes, stamped with the context frame', () => {
    const tap = new TapProcessor({ processorOptions: { classes: [2], ranges: [1] } });
    vi.stubGlobal('currentFrame', 0);
    tap.process(eight(block(0)));
    expect(tap.port.postMessage.mock.calls[0]![0].jacks).toHaveLength(8);
    vi.stubGlobal('currentFrame', 1280);
    tap.process(eight(block(1)));
    expect(tap.port.postMessage.mock.calls.slice(1)).toEqual([
      [{ type: 'changes', frames: [1280], jacks: [0], numbers: [16256] }],
    ]);
    vi.stubGlobal('currentFrame', 1408);
    tap.process(eight(block(1)));
    expect(tap.port.postMessage).toHaveBeenCalledTimes(2);
  });

  it('takes a new config, and stops when told to', () => {
    const tap = new TapProcessor();
    vi.stubGlobal('currentFrame', 0);
    expect(tap.process(eight(block(1)))).toBe(true);
    tap.port.onmessage({ data: { type: 'config', ranges: [1] } });
    vi.stubGlobal('currentFrame', 1920);
    tap.process(eight(block(1)));
    expect(tap.port.postMessage.mock.calls[1]![0].numbers).toEqual([16256]);
    tap.port.onmessage({ data: { type: 'dispose' } });
    expect(tap.process(eight(block(0)))).toBe(false);
  });
});

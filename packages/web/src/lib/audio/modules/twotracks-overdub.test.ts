// What the real TWOTRACKS processor does with overdub: the switch sets it, over
// the port, and the OVERDUB jack flips it. That the switch reaches the tape from
// the module is e2e/tests/twotracks-overdub-switch.spec.ts.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

type Descriptor = { name: string; defaultValue: number };
interface Processor {
  port: { onmessage: ((e: { data: unknown }) => void) | null };
  process(i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>): boolean;
}
let Ctor: { new (): Processor; parameterDescriptors: Descriptor[] };
let sent: Array<{ type: string; reel: string; state?: string }>;

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  g.sampleRate = 48000;
  g.AudioWorkletProcessor = class {
    port = { onmessage: null, postMessage: (m: (typeof sent)[number]) => void sent.push(m) };
  };
  g.registerProcessor = (_: string, c: typeof Ctor) => { Ctor = c; };
  await import('../../../../../dsp/src/twotracks');
});

describe.each([['a', 'overdub_toggle'], ['b', 'overdub_toggle_b']] as const)('reel %s', (reel, jack) => {
  let proc: Processor;
  const send = (m: object) => proc.port.onmessage!({ data: { reel, ...m } });
  /** Run it for a while, with the OVERDUB jack at `level`; what the reel says then. */
  const run = (level = 0): string | undefined => {
    const params = Object.fromEntries(Ctor.parameterDescriptors.map((d) =>
      [d.name, Float32Array.of(d.name === jack ? level : d.defaultValue)]));
    const quiet = () => [new Float32Array(128), new Float32Array(128)];
    for (let i = 0; i < 20; i++) proc.process([quiet(), quiet(), quiet(), quiet()], [quiet()], params);
    return sent.filter((m) => m.type === 'playhead' && m.reel === reel).at(-1)?.state;
  };
  const record = () => {
    send({ type: 'transport', action: 'rec' });
    send({ type: 'transport', action: 'play' });
  };
  beforeEach(() => { sent = []; proc = new Ctor(); });

  it('starts with overdub off', () => {
    record();
    expect(run()).toBe('rec');
  });

  it('the switch says what overdub is; saying it twice changes nothing', () => {
    send({ type: 'overdub', on: true });
    send({ type: 'overdub', on: true });
    record();
    expect(run()).toBe('overdub');
    send({ type: 'overdub', on: false });
    expect(run()).toBe('rec');
    send({ type: 'overdub', on: false });
    expect(run()).toBe('rec');
  });

  it('the jack flips it once per rise, and the switch still has the last word', () => {
    record();
    expect(run()).toBe('rec');
    expect(run(1)).toBe('overdub');
    expect(run(1), 'held high').toBe('overdub');
    expect(run(0)).toBe('overdub');
    expect(run(1)).toBe('rec');
    run(0);
    expect(run(1)).toBe('overdub');
    send({ type: 'overdub', on: false });
    expect(run(1)).toBe('rec');
  });
});

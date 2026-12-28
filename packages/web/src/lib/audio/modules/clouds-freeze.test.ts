// What the real CLOUDS processor does with freeze: the switch sets it, over the
// port, and the FRZ jack flips it. That the switch reaches the sound from the
// module is e2e/tests/clouds-freeze-switch.spec.ts.

import { beforeAll, beforeEach, expect, it } from 'vitest';

type Descriptor = { name: string; defaultValue: number };
interface Processor {
  port: { onmessage: ((e: { data: unknown }) => void) | null };
  process(i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>): boolean;
}
let Ctor: { new (): Processor; parameterDescriptors: Descriptor[] };

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  g.sampleRate = 8000; // the ring is two seconds long at any rate
  g.AudioWorkletProcessor = class { port = { onmessage: null }; };
  g.registerProcessor = (_: string, c: typeof Ctor) => { Ctor = c; };
  await import('../../../../../dsp/src/clouds');
});

let proc: Processor;
const freeze = (on: boolean) => proc.port.onmessage!({ data: { type: 'freeze', on } });
/** Run `seconds` with this input and the FRZ jack at `jack`; the loudest output. */
function run(seconds: number, input: number, jack = 0): number {
  const set: Record<string, number> = { blend: 1, density: 0.9, size: 0, position: 0 };
  const params = Object.fromEntries(Ctor.parameterDescriptors.map((d) =>
    [d.name, Float32Array.of(set[d.name] ?? d.defaultValue)]));
  const of = (v: number) => [new Float32Array(128).fill(v)];
  let peak = 0;
  for (let i = 0; i < (seconds * 8000) / 128; i++) {
    const out = [of(0), of(0)];
    proc.process([of(input), of(input), of(0), of(jack)], out, params);
    for (const v of out[0]![0]!) peak = Math.max(peak, Math.abs(v));
  }
  return peak;
}
/** With the input gone, does it go on sounding? Then fill it again. */
function frozen(jack = 0): boolean {
  run(0.3, 0, jack);
  const sounds = run(1, 0, jack) > 0.02;
  run(2.2, 0.5, jack);
  return sounds;
}
beforeEach(() => { proc = new Ctor(); run(2.2, 0.5); });

it('starts thawed', () => expect(frozen()).toBe(false));

it('the switch says what it is; saying it twice changes nothing', () => {
  freeze(true);
  freeze(true);
  expect(frozen()).toBe(true);
  freeze(false);
  freeze(false);
  expect(frozen()).toBe(false);
});

it('the jack flips it once per rise, and the switch still has the last word', () => {
  run(0.1, 0.5, 1);
  expect(frozen(1), 'held high').toBe(true);
  expect(frozen(0), 'let go').toBe(true);
  run(0.1, 0.5, 1);
  expect(frozen(1)).toBe(false);
  run(0.1, 0.5, 0);
  run(0.1, 0.5, 1);
  freeze(false);
  expect(frozen(1)).toBe(false);
});

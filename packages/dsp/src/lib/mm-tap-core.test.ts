import { describe, expect, it } from 'vitest';
import { MmTapCore, type MmTapReport } from './mm-tap-core';
import {
  MM_CLASS,
  MM_JACK_COUNT,
  MM_N_ZERO,
  MM_RANGE,
  MM_SYNC_CV_UPDATES_PER_S,
  MM_TAP_LANES,
  valueToNumber,
} from './mm-wire';

const SR = 48000;
const BLOCK = 128;

interface Change {
  frame: number;
  jack: number;
  n: number;
}

/** Drive jack 0 with a function of the frame, in render-sized blocks. */
function run(
  core: MmTapCore,
  fn: ((frame: number) => number) | null,
  frames: number,
  startFrame = 0,
): { changes: Change[]; reports: (MmTapReport | null)[] } {
  const changes: Change[] = [];
  const reports: (MmTapReport | null)[] = [];
  for (let f = startFrame; f < startFrame + frames; f += BLOCK) {
    const samples = fn ? Float32Array.from({ length: BLOCK }, (_, i) => fn(f + i)) : undefined;
    const report = core.process([samples], BLOCK, f);
    reports.push(report);
    report?.frames.forEach((frame, i) =>
      changes.push({ frame, jack: report.jacks[i]!, n: report.numbers[i]! }),
    );
  }
  return { changes, reports };
}

const only0 = (changes: Change[]): Change[] => changes.filter((c) => c.jack === 0);

describe('the MetaModule tap', () => {
  it('starts by reporting every jack once, cabled or not', () => {
    const { changes } = run(new MmTapCore(SR), null, 4800);
    expect(changes.map((c) => c.jack).sort()).toEqual([...Array(MM_JACK_COUNT).keys()]);
    expect(changes.every((c) => c.n === MM_N_ZERO && c.frame === 0)).toBe(true);
  });

  it('reports both edges of a gate on the exact sample', () => {
    const core = new MmTapCore(SR);
    core.setConfig({ classes: [MM_CLASS.gate], ranges: [MM_RANGE.eurorack] });
    const { changes } = run(core, (f) => (f >= 1001 && f < 3333 ? 1 : 0), 9600);
    expect(only0(changes)).toEqual([
      { frame: 0, jack: 0, n: MM_N_ZERO },
      { frame: 1001, jack: 0, n: 16256 },
      { frame: 3333, jack: 0, n: MM_N_ZERO },
    ]);
  });

  it('reports a pitch step on its exact sample, and a glide at the cap', () => {
    const core = new MmTapCore(SR);
    core.setConfig({ classes: [MM_CLASS.pitch], ranges: [MM_RANGE.eurorack] });
    const step = only0(run(core, (f) => (f < 1001 ? 0 : 1), 9600).changes);
    expect(step.map((c) => c.frame)).toEqual([0, 1001]);
    const glide = only0(run(core, (f) => 1 + (f - 9600) / SR, SR, 9600).changes);
    expect(glide.length).toBeGreaterThan(200);
    expect(glide.length).toBeLessThanOrEqual(251);
  });

  it('does not chatter on a noisy gate edge', () => {
    const core = new MmTapCore(SR);
    core.setConfig({ classes: [MM_CLASS.gate] });
    const { changes } = run(core, (f) => (f < 500 ? 0 : 0.5 + (f % 2 ? 0.05 : -0.05)), 9600);
    expect(only0(changes)).toHaveLength(2);
  });

  it('a trigger shorter than the wait still comes out, and ends low', () => {
    const core = new MmTapCore(SR);
    core.setConfig({ classes: [MM_CLASS.gate], ranges: [MM_RANGE.eurorack] });
    const { changes } = run(core, (f) => (f >= 1000 && f < 1048 ? 1 : 0), 9600);
    expect(only0(changes).slice(1)).toEqual([
      { frame: 1000, jack: 0, n: 16256 },
      { frame: 1000 + core.gap, jack: 0, n: MM_N_ZERO },
    ]);
  });

  it('holds audio in a gate jack to the cap', () => {
    const core = new MmTapCore(SR);
    core.setConfig({ classes: [MM_CLASS.gate] });
    const { changes } = run(core, (f) => Math.sin((f / SR) * 2 * Math.PI * 1000), SR);
    const jack0 = only0(changes);
    expect(jack0.length).toBeLessThanOrEqual(251);
    // Positive control: it really was busy.
    expect(jack0.length).toBeGreaterThan(200);
  });

  it('reports a ramp at the capped rate, with the right numbers', () => {
    const core = new MmTapCore(SR);
    const ramp = (f: number): number => f / SR;
    const { changes } = run(core, ramp, SR);
    const jack0 = only0(changes);
    expect(jack0).toHaveLength(250);
    for (const c of jack0) {
      expect(c.frame % core.gap).toBe(0);
      expect(c.n).toBe(valueToNumber(Math.fround(ramp(c.frame)), MM_CLASS.cv, MM_RANGE.lzx));
    }
  });

  it('reports a held value once, and then posts nothing at all', () => {
    const { changes, reports } = run(new MmTapCore(SR), () => 0.25, 9600);
    expect(only0(changes)).toHaveLength(1);
    expect(reports.slice(1).every((r) => r === null)).toBe(true);
  });

  it('says so when a cable is pulled', () => {
    const core = new MmTapCore(SR);
    run(core, () => 0.75, 4736);
    const { changes } = run(core, null, 4736, 4736);
    expect(changes).toEqual([{ frame: 4800, jack: 0, n: MM_N_ZERO }]);
  });

  it('a new class or range takes effect without the input moving', () => {
    const core = new MmTapCore(SR);
    run(core, () => 0.75, 4736);
    core.setConfig({ ranges: [MM_RANGE.eurorack] });
    const { changes } = run(core, () => 0.75, 4736, 4736);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.n).toBe(valueToNumber(0.75, MM_CLASS.cv, MM_RANGE.eurorack));
  });

  it('a jack fed something that is not a number asks for 0 V', () => {
    const { changes } = run(new MmTapCore(SR), () => NaN, 4800);
    expect(only0(changes)).toEqual([{ frame: 0, jack: 0, n: MM_N_ZERO }]);
  });
});

describe('the sync cables', () => {
  const only = (lane: number, fn: (frame: number) => number, core = new MmTapCore(SR)): Change[] => {
    const changes: Change[] = [];
    for (let f = 0; f < SR; f += BLOCK) {
      const inputs: (Float32Array | undefined)[] = [];
      inputs[lane] = Float32Array.from({ length: BLOCK }, (_, i) => fn(f + i));
      const report = core.process(inputs, BLOCK, f);
      report?.frames.forEach((frame, i) =>
        changes.push({ frame, jack: report.jacks[i]!, n: report.numbers[i]! }),
      );
    }
    return changes.filter((c) => c.jack >= MM_JACK_COUNT);
  };

  it('say nothing while there is no cable, or a cable at 0', () => {
    expect(only(8, () => 0)).toEqual([]);
  });

  it('report their own lane, as a distance from the knob', () => {
    for (let lane = MM_JACK_COUNT; lane < MM_TAP_LANES; lane++) {
      expect(only(lane, () => -0.5)).toEqual([{ frame: 0, jack: lane, n: -4064 }]);
    }
  });

  it('go back to nothing when the cable is pulled', () => {
    const core = new MmTapCore(SR);
    const inputs: (Float32Array | undefined)[] = [];
    inputs[9] = new Float32Array(BLOCK).fill(1);
    core.process(inputs, BLOCK, 0);
    const later: Change[] = [];
    for (let f = BLOCK; f < 4800; f += BLOCK) {
      const report = core.process([], BLOCK, f);
      report?.jacks.forEach((jack, i) => later.push({ frame: 0, jack, n: report.numbers[i]! }));
    }
    expect(later.filter((c) => c.jack >= MM_JACK_COUNT)).toEqual([{ frame: 0, jack: 9, n: 0 }]);
  });

  it('move at most 120 times a second', () => {
    const count = only(8, (f) => Math.sin(f / 50)).length;
    expect(count).toBeGreaterThan(110);
    expect(count).toBeLessThanOrEqual(MM_SYNC_CV_UPDATES_PER_S);
  });
});

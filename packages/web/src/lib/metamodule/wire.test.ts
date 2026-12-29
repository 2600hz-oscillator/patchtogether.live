import { describe, expect, it } from 'vitest';
import { GATE_HI } from '$lib/audio/gate-trigger';
import { createFakeMetaModule } from './fake-metamodule';
import {
  MM_BENCH_IN_CC,
  MM_BENCH_KNOB_CC,
  MM_CLASS,
  MM_FEEDBACK_PING_CC,
  MM_FINE_CC_OFFSET,
  MM_GATE_HI,
  MM_JACK_COUNT,
  MM_N_MAX,
  MM_N_ZERO,
  MM_PING_CC,
  MM_PONG_CC,
  MM_RANGE,
  MM_RANGE_VOLTS,
  MM_STEP_V,
  MM_SYNC_CONTROLS,
  MM_SYNC_CV_CONTROLS,
  MM_SYNC_JACKS_CC,
  MM_SYNC_MARK_CC,
  MM_SYNC_OUTPUTS,
  MM_SYNC_RAMP_CC,
  MM_TAP_LANES,
  MM_ZERO_CC,
  coarseByte,
  fineByte,
  jackCc,
  joinBytes,
  numberToVolts,
  packMessages,
  readCcs,
  slotMessages,
  syncCc,
  syncCvAt,
  syncCvLane,
  syncCvNumber,
  syncMixNumber,
  syncNumber,
  toMmClass,
  toMmRange,
  valueToNumber,
  valueToVolts,
  voltsToNumber,
} from './wire';

const { cv, pitch, gate } = MM_CLASS;
const { lzx, eurorack } = MM_RANGE;

describe('volts to a wire number', () => {
  // Written out, not computed: these are the protocol.
  it.each([
    [-5, 0],
    [0, 8128],
    [1, 9754],
    [5, 16256],
  ])('%d V is %d', (volts, n) => {
    expect(voltsToNumber(volts)).toBe(n);
  });

  it('comes back within half a step, across the whole span', () => {
    for (let v = -5; v <= 5; v += 0.00371) {
      expect(Math.abs(numberToVolts(voltsToNumber(v)) - v)).toBeLessThanOrEqual(MM_STEP_V / 2 + 1e-9);
    }
  });

  it('every number survives the trip through volts and through bytes', () => {
    for (let n = 0; n <= MM_N_MAX; n++) {
      if (voltsToNumber(numberToVolts(n)) !== n) throw new Error(`volts lost ${n}`);
      if (joinBytes(coarseByte(n), fineByte(n)) !== n) throw new Error(`bytes lost ${n}`);
    }
  });

  it('never leaves the 0 to 16256 the MetaModule can act on', () => {
    expect(voltsToNumber(1e9)).toBe(MM_N_MAX);
    expect(voltsToNumber(-1e9)).toBe(0);
    expect(voltsToNumber(Infinity)).toBe(MM_N_MAX);
    expect(voltsToNumber(NaN)).toBe(MM_N_ZERO);
  });
});

describe('what a jack is asked for', () => {
  it.each([
    [cv, eurorack, 1, 5],
    [cv, eurorack, -1, -5],
    [cv, eurorack, 0.5, 2.5],
    [cv, eurorack, 3, 5],
    [cv, lzx, 0.25, 0.25],
    [cv, lzx, -0.5, 0],
    [cv, lzx, 1.5, 1],
    [pitch, eurorack, 1, 1],
    [pitch, eurorack, -2.5, -2.5],
    [pitch, eurorack, 9, 5],
    [pitch, lzx, 0.5, 0.5],
    [pitch, lzx, 2, 1],
    [gate, eurorack, 1, 5],
    [gate, eurorack, 0, 0],
    [gate, eurorack, -1, 0],
    [gate, lzx, 1, 1],
    [gate, lzx, 0, 0],
  ])('class %d, range %d: %d asks for %d V', (cls, range, x, volts) => {
    expect(valueToVolts(x, cls, range)).toBeCloseTo(volts, 12);
  });

  it('stays inside the chosen range for any input at all', () => {
    const inputs = [NaN, Infinity, -Infinity, 1e30, -1e30, 1.0001, -1.0001, 0.5, 0.45, -0];
    for (const cls of [cv, pitch, gate]) {
      for (const range of [lzx, eurorack]) {
        const { min, max } = MM_RANGE_VOLTS[range];
        for (const x of inputs) {
          for (const wasHigh of [false, true]) {
            const v = numberToVolts(valueToNumber(x, cls, range, wasHigh));
            expect(v).toBeGreaterThanOrEqual(min);
            expect(v).toBeLessThanOrEqual(max);
          }
        }
      }
    }
  });

  it('reaches both ends of each range, to within a step', () => {
    expect(valueToNumber(1, cv, eurorack)).toBe(16256);
    expect(valueToNumber(-1, cv, eurorack)).toBe(0);
    expect(valueToNumber(1, cv, lzx)).toBe(9753);
    expect(valueToNumber(0, cv, lzx)).toBe(8128);
  });

  it('a gate turns on at 0.5 exactly and holds down to 0.4', () => {
    expect(MM_GATE_HI).toBe(GATE_HI);
    expect(valueToVolts(0.5, gate, eurorack)).toBe(5);
    expect(valueToVolts(0.49, gate, eurorack)).toBe(0);
    expect(valueToVolts(0.45, gate, eurorack, true)).toBe(5);
    expect(valueToVolts(0.39, gate, eurorack, true)).toBe(0);
  });

  it('an unknown saved value falls back to cv and to the smaller range', () => {
    expect(toMmClass(7)).toBe(cv);
    expect(toMmClass(NaN)).toBe(cv);
    expect(toMmRange(7)).toBe(lzx);
    expect(toMmRange(NaN)).toBe(lzx);
  });
});

describe('CC numbers', () => {
  it('no two uses share a CC, those of the sync patch included, and none is a channel-mode message', () => {
    const outputs = Array.from({ length: MM_SYNC_OUTPUTS }, (_, o) => o);
    const coarse = [
      ...Array.from({ length: MM_JACK_COUNT }, (_, j) => jackCc(j)),
      MM_ZERO_CC,
      ...outputs.flatMap((o) => [syncCc('phase', o), syncCc('shape', o), syncCc('level', o)]),
    ];
    const all = [
      ...coarse,
      ...coarse.map((c) => c + MM_FINE_CC_OFFSET),
      MM_PING_CC,
      MM_PONG_CC,
      MM_FEEDBACK_PING_CC,
      MM_BENCH_KNOB_CC,
      MM_BENCH_IN_CC,
      ...outputs.map((o) => syncCc('bars', o)),
      MM_SYNC_RAMP_CC,
      MM_SYNC_MARK_CC,
      MM_SYNC_JACKS_CC,
    ];
    expect(new Set(all).size).toBe(all.length);
    expect(coarse.every((c) => c < 32)).toBe(true);
    expect(Math.max(...all)).toBeLessThan(120);
  });

  it('refuses a jack that does not exist', () => {
    expect(() => jackCc(8)).toThrow(RangeError);
    expect(() => jackCc(-1)).toThrow(RangeError);
  });
});

describe('bytes', () => {
  it('sends coarse then fine', () => {
    expect(slotMessages(0, 9754, null).map((m) => [...m])).toEqual([
      [0xb0, 20, 76],
      [0xb0, 52, 26],
    ]);
  });

  it('sends the fine byte alone when the coarse one has not changed', () => {
    expect(slotMessages(7, 9755, 9754).map((m) => [...m])).toEqual([[0xb0, 59, 27]]);
  });

  it('sends both when the coarse byte changed, even if the fine one did not', () => {
    expect(slotMessages('zero', 8128 + 128, 8128)).toHaveLength(2);
  });

  it('sends nothing for no change', () => {
    expect(slotMessages(3, 100, 100)).toEqual([]);
  });

  it('packs messages into one send that reads back as the same CCs', () => {
    const packed = packMessages([...slotMessages(0, 9754, null), ...slotMessages(1, 5, null)]);
    expect(readCcs(packed)).toEqual([
      { channel: 1, cc: 20, value: 76 },
      { channel: 1, cc: 52, value: 26 },
      { channel: 1, cc: 21, value: 0 },
      { channel: 1, cc: 53, value: 5 },
    ]);
  });

  it('skips anything that is not a CC', () => {
    expect(readCcs([0x90, 60, 100, 0xf8, 0xb0, 103, 5, 0xb0, 1])).toEqual([
      { channel: 1, cc: 103, value: 5 },
    ]);
  });
});

describe('at the far end', () => {
  const settle = (fourteenBit: boolean, volts: number): number => {
    const mm = createFakeMetaModule({ fourteenBit });
    mm.receive(packMessages(slotMessages('zero', MM_N_ZERO, null)));
    mm.receive(packMessages(slotMessages(2, voltsToNumber(volts), null)));
    return mm.volts(2);
  };

  it('arrives within half a step with 14-bit CC on', () => {
    for (const v of [-5, -1.234, 0, 0.333, 1, 5]) {
      expect(Math.abs(settle(true, v) - v)).toBeLessThanOrEqual(MM_STEP_V / 2 + 1e-9);
    }
  });

  it('still arrives, one coarse step off at most, with it switched off', () => {
    for (const v of [-5, -1.234, 0.333, 1, 5]) {
      expect(Math.abs(settle(false, v) - v)).toBeLessThanOrEqual(MM_STEP_V * 128);
    }
    expect(settle(false, 0)).toBe(0);
  });

  it('every jack is at 0 V before the app connects and after the cable is pulled', () => {
    const mm = createFakeMetaModule();
    expect(mm.volts(0)).toBe(0);
    mm.receive(packMessages(slotMessages('zero', MM_N_ZERO, null)));
    mm.receive(packMessages(slotMessages(0, MM_N_MAX, null)));
    expect(mm.volts(0)).toBeCloseTo(5, 9);
    mm.unplug();
    expect(mm.volts(0)).toBe(0);
  });
});

describe('the sync patch’s controls', () => {
  // Written out, not computed: these are the protocol.
  it.each([
    ['phase', 0, 14, 0.5, 8128],
    ['shape', 1, 18, 1, 16256],
    ['level', 2, 31, 0, 0],
    ['bars', 0, 107, 1, 2],
    ['bars', 2, 109, 32, 126],
  ] as const)('%s of output %d is CC %d, and %d is sent as %d', (control, output, cc, x, n) => {
    expect(syncCc(control, output)).toBe(cc);
    expect(syncNumber(control, x)).toBe(n);
  });

  it('are held inside their limits, and not a number is the lowest', () => {
    for (const control of MM_SYNC_CONTROLS) {
      const lowest = syncNumber(control, control === 'bars' ? 1 : 0);
      const highest = syncNumber(control, control === 'bars' ? 32 : 1);
      for (const x of [-Infinity, -3, NaN]) expect(syncNumber(control, x)).toBe(lowest);
      for (const x of [Infinity, 1e9]) expect(syncNumber(control, x)).toBe(highest);
    }
    expect(syncNumber('bars', 7.4)).toBe(syncNumber('bars', 7));
  });

  it('bars goes as one plain CC, the others as a coarse and a fine byte', () => {
    expect(slotMessages({ control: 'bars', output: 1 }, 14, null).map((m) => [...m])).toEqual([
      [0xb0, 108, 14],
    ]);
    expect(slotMessages({ control: 'phase', output: 1 }, 8129, null).map((m) => [...m])).toEqual([
      [0xb0, 15, 63],
      [0xb0, 47, 65],
    ]);
  });

  it('refuses an output that does not exist', () => {
    expect(() => syncCc('bars', 3)).toThrow(RangeError);
  });
});

describe('a cable into a sync control', () => {
  it('has a tap lane of its own, after the eight jacks', () => {
    const lanes = Array.from({ length: MM_SYNC_OUTPUTS }, (_, output) =>
      MM_SYNC_CV_CONTROLS.map((control) => {
        const lane = syncCvLane(control, output);
        expect(syncCvAt(lane)).toEqual({ control, output });
        return lane;
      }),
    ).flat();
    expect(lanes).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16]);
    expect(MM_TAP_LANES).toBe(17);
  });

  it('0 leaves the knob alone, and -1 to +1 spans the whole range', () => {
    expect(syncCvNumber(0)).toBe(0);
    expect(syncCvNumber(NaN)).toBe(0);
    for (const control of MM_SYNC_CONTROLS) {
      for (const knob of [0, 0.3, 1]) {
        expect(syncMixNumber(control, knob, 0)).toBe(syncNumber(control, knob));
      }
    }
    for (const control of ['shape', 'level'] as const) {
      expect(syncMixNumber(control, 0.5, syncCvNumber(-1))).toBe(0);
      expect(syncMixNumber(control, 0.5, syncCvNumber(1))).toBe(16256);
      expect(syncMixNumber(control, 0, syncCvNumber(1))).toBe(8128);
      // They stop at the ends, however big the cable's signal.
      expect(syncMixNumber(control, 1, syncCvNumber(50))).toBe(16256);
      expect(syncMixNumber(control, 0, syncCvNumber(-50))).toBe(0);
    }
  });

  it('phase goes round at both ends', () => {
    expect(syncMixNumber('phase', 0.75, syncCvNumber(1))).toBe(syncNumber('phase', 0.25));
    expect(syncMixNumber('phase', 0.25, syncCvNumber(-1))).toBe(syncNumber('phase', 0.75));
    // So a saw from -1 to +1 ends where it began: no jump.
    const ends = [-1, 1].map((x) => syncMixNumber('phase', 0.2, syncCvNumber(x)));
    expect(ends[0]).toBe(ends[1]);
  });

  it('bars takes no cable', () => {
    expect(syncMixNumber('bars', 7, syncCvNumber(1))).toBe(syncNumber('bars', 7));
  });
});

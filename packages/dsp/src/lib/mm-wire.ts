// THE METAMODULE BRIDGE'S WIRE FORMAT, version 1. The one place its numbers live.
//
// Imported by the audio-thread tap (mm-tap-core.ts), the main-thread sender, the
// patch-file generator, the bench page and the fake MetaModule. The web package
// reaches it through `$lib/metamodule/wire`. The prose version is
// docs/metamodule-protocol.md; if they disagree, this file wins.
//
// It sits in the dsp package because the tap has to turn a voltage into a wire
// number on the audio thread to know whether the number changed.
//
// WHAT THE METAMODULE DOES WITH A CC (read in 4ms's firmware v2.4.3 source, not
// yet seen on hardware):
//   * With its "14-bit CC" setting on, CC c (0 to 31) is the coarse byte and
//     CC c+32 the fine one. A coarse byte acts at once with fine = 0.
//   * n becomes n * 10 / 16256 volts, held between 0 and 10 V.
//   * It zeroes every CC-driven jack when no MIDI connection is up.
// Everything that depends on those three facts goes through `ccNumberToVolts`
// and its inverse below, so a bench result changes one place.
//
// THE ZERO LINE. CCs only make 0 to +10 V and a jack needs -5 to +5 V. A fixed
// -5 V shift in the patch would put EVERY jack at -5 V whenever the CCs read
// zero: from the moment the patch loads until the app connects, and again when
// the USB cable is pulled. So the app sends the shift too, as a ninth number,
// and the patch subtracts it. No app means 0 - 0 = 0 V on every jack.

export const MM_WIRE_VERSION = 1;

export const MM_JACK_COUNT = 8;

/** Sent on channel 1. The patch listens on every channel. */
export const MM_CHANNEL = 1;

/** The fine byte's CC is the coarse byte's CC plus this (MIDI convention). */
export const MM_FINE_CC_OFFSET = 32;

/** Coarse CC of jack 1. Jack j uses 20 to 27, fine 52 to 59. */
export const MM_JACK_CC_BASE = 20;

/** Coarse CC of the zero line; its fine byte is CC 60. */
export const MM_ZERO_CC = 28;

/** The app counts 0 to 127 here; the patch sends the same value back on 103. */
export const MM_PING_CC = 102;
export const MM_PONG_CC = 103;
/** A spare control in the patch, mapped so MIDI Feedback can answer on it. The
 *  fallback if the ping's normal way back does not work (bench step 2.2). */
export const MM_FEEDBACK_PING_CC = 104;
/** Only in the bench patch: knob A and In 1, sent to the app. */
export const MM_BENCH_KNOB_CC = 105;
export const MM_BENCH_IN_CC = 106;

/**
 * THE SYNC PATCH's controls. It takes a once-a-field ramp from the video rack on
 * In 2 and draws up to three shapes from it, on Out 1 to Out 3. The bridge patch
 * does not listen to these, and the app sends them only to a patch that has said
 * it is the sync patch (MM_SYNC_MARK_CC).
 *
 * Phase, shape and level are 14-bit (fine bytes at +32). Bars is one plain CC.
 */
export const MM_SYNC_OUTPUTS = 3;
export const MM_SYNC_CONTROLS = ['bars', 'phase', 'shape', 'level'] as const;
export type MmSyncControl = (typeof MM_SYNC_CONTROLS)[number];
/** The CC of Out 1's control; Out 2 and Out 3 are the next two numbers. */
export const MM_SYNC_CC_BASE: Readonly<Record<MmSyncControl, number>> = {
  phase: 14,
  shape: 17,
  level: 29,
  bars: 107,
};
/** The ping's value again while a field ramp is running on In 2, else 0. */
export const MM_SYNC_RAMP_CC = 110;
/** The ping's value again, always: "I am the sync patch". */
export const MM_SYNC_MARK_CC = 111;
/** The ping's value again, from a sync patch that also plays jacks: "my Out 4 to
 *  Out 8 follow the bridge's numbers". It is sent just before MM_SYNC_MARK_CC. */
export const MM_SYNC_JACKS_CC = 112;
/** The first jack (0-based) such a patch plays. Out 1 to 3 draw the shapes. */
export const MM_SYNC_FIRST_JACK = MM_SYNC_OUTPUTS;
export const MM_SYNC_BARS_MIN = 1;
export const MM_SYNC_BARS_MAX = 32;

/** The sync controls a cable can move. Bars stays a knob. */
export const MM_SYNC_CV_CONTROLS = ['phase', 'shape', 'level'] as const;
/** The tap's lanes: the eight jacks, then these nine, output by output. */
export const MM_TAP_LANES = MM_JACK_COUNT + MM_SYNC_OUTPUTS * MM_SYNC_CV_CONTROLS.length;
/** A cable moves a sync control at most this often. The patch looks once a field,
 *  and there are at most 60 of those a second. */
export const MM_SYNC_CV_UPDATES_PER_S = 120;

/** Largest number that still moves the jack: 127 << 7, exactly 10 V. */
export const MM_N_MAX = 16256;
/** Volts the MetaModule makes from MM_N_MAX. */
export const MM_CC_FULL_SCALE_V = 10;
/** The furthest any jack is ever asked to go, either way. */
export const MM_JACK_MAX_V = 5;
/** The wire number for 0 V at a jack, and the value of the zero line. */
export const MM_N_ZERO = MM_N_MAX / 2;
/** One step at a jack, in volts (about 0.6 mV). */
export const MM_STEP_V = MM_CC_FULL_SCALE_V / MM_N_MAX;

/** At most this many updates a second for one jack. Provisional until bench
 *  step 2.3 measures what the MetaModule can take. */
export const MM_MAX_UPDATES_PER_S = 250;

/** What a jack's number means. Saved in racks as these integers: append only,
 *  never renumber. (Not the ES-9's roster, whose 0 is audio.) */
export const MM_CLASS = { cv: 0, pitch: 1, gate: 2 } as const;
export type MmClass = (typeof MM_CLASS)[keyof typeof MM_CLASS];

/** Saved in racks as these integers: append only, never renumber. */
export const MM_RANGE = { lzx: 0, eurorack: 1 } as const;
export type MmRange = (typeof MM_RANGE)[keyof typeof MM_RANGE];

/** The hard limits of each range, in volts. */
export const MM_RANGE_VOLTS: Readonly<Record<MmRange, { min: number; max: number }>> = {
  [MM_RANGE.lzx]: { min: 0, max: 1 },
  [MM_RANGE.eurorack]: { min: -5, max: 5 },
};

/** A gate goes high at or above HI and low below LO. HI matches the web
 *  package's GATE_HI (pinned by a test), including the "at": CV BUDDY's RUN
 *  output sits at exactly 0.5 while high. The gap stops a noisy edge chattering. */
export const MM_GATE_HI = 0.5;
export const MM_GATE_LO = 0.4;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** A saved param (any number) to a class. Anything unknown is cv. */
export function toMmClass(v: number): MmClass {
  return v === MM_CLASS.pitch || v === MM_CLASS.gate ? v : MM_CLASS.cv;
}

/** A saved param (any number) to a range. Anything unknown is the smaller one. */
export function toMmRange(v: number): MmRange {
  return v === MM_RANGE.eurorack ? v : MM_RANGE.lzx;
}

/** Hold a voltage inside a range. Not a number means 0 V, never a limit. */
export function clampToRange(volts: number, range: MmRange): number {
  if (Number.isNaN(volts)) return 0;
  const { min, max } = MM_RANGE_VOLTS[range];
  return clamp(volts, min, max);
}

/** The next gate state, given the last one. Level-sensitive: both edges count. */
export function gateIsHigh(x: number, wasHigh: boolean): boolean {
  return wasHigh ? x >= MM_GATE_LO : x >= MM_GATE_HI;
}

/** An app value to the volts wanted at the jack. For a gate, `x` is compared
 *  with the thresholds; pass `wasHigh` to get the hysteresis. */
export function valueToVolts(
  x: number,
  cls: MmClass,
  range: MmRange,
  wasHigh = false,
): number {
  if (cls === MM_CLASS.gate) {
    return gateIsHigh(x, wasHigh) ? MM_RANGE_VOLTS[range].max : 0;
  }
  const volts = cls === MM_CLASS.cv && range === MM_RANGE.eurorack ? x * MM_JACK_MAX_V : x;
  return clampToRange(volts, range);
}

/** What the MetaModule makes of a wire number, before the zero line comes off. */
export function ccNumberToVolts(n: number): number {
  return clamp((n * MM_CC_FULL_SCALE_V) / MM_N_MAX, 0, MM_CC_FULL_SCALE_V);
}

/** Volts at a jack to the wire number. Held to -5 to +5 V whatever it is given. */
export function voltsToNumber(volts: number): number {
  if (Number.isNaN(volts)) return MM_N_ZERO;
  const v = clamp(volts, -MM_JACK_MAX_V, MM_JACK_MAX_V);
  return clamp(Math.round(MM_N_ZERO + v / MM_STEP_V), 0, MM_N_MAX);
}

/** The volts at a jack, for its number and the zero line's. */
export function numberToVolts(n: number, zero: number = MM_N_ZERO): number {
  return ccNumberToVolts(n) - ccNumberToVolts(zero);
}

/** An app value straight to the wire number, held inside the jack's range. The
 *  last step is dropped, not rounded, at a limit that falls between two steps:
 *  1 V becomes 9753 (0.9996 V), because 9754 is a quarter of a millivolt over. */
export function valueToNumber(
  x: number,
  cls: MmClass,
  range: MmRange,
  wasHigh = false,
): number {
  const highest = Math.floor(MM_N_ZERO + MM_RANGE_VOLTS[range].max / MM_STEP_V);
  return Math.min(highest, voltsToNumber(valueToVolts(x, cls, range, wasHigh)));
}

export function coarseByte(n: number): number {
  return (n >> 7) & 0x7f;
}

export function fineByte(n: number): number {
  return n & 0x7f;
}

export function joinBytes(coarse: number, fine: number): number {
  return ((coarse & 0x7f) << 7) | (fine & 0x7f);
}

/** Coarse CC for a jack, 0-based (0 is OUT 1). */
export function jackCc(jack: number): number {
  if (!Number.isInteger(jack) || jack < 0 || jack >= MM_JACK_COUNT) {
    throw new RangeError(`jackCc: no jack ${jack} (0 to ${MM_JACK_COUNT - 1})`);
  }
  return MM_JACK_CC_BASE + jack;
}

/** The CC of one sync control, for output 0, 1 or 2. */
export function syncCc(control: MmSyncControl, output: number): number {
  if (!Number.isInteger(output) || output < 0 || output >= MM_SYNC_OUTPUTS) {
    throw new RangeError(`syncCc: no output ${output} (0 to ${MM_SYNC_OUTPUTS - 1})`);
  }
  return MM_SYNC_CC_BASE[control] + output;
}

/**
 * A sync control's value to its wire number, held inside its limits first. Not a
 * number means the lowest value, which for level is dark.
 *
 * Phase, shape and level run 0 to 1 over 0 to MM_N_MAX. Bars is a whole number:
 * the patch gives four CC steps to each, and this aims at the middle of the four.
 */
export function syncNumber(control: MmSyncControl, x: number): number {
  if (control === 'bars') {
    const bars = Number.isNaN(x) ? MM_SYNC_BARS_MIN : Math.round(x);
    return 4 * (clamp(bars, MM_SYNC_BARS_MIN, MM_SYNC_BARS_MAX) - 1) + 2;
  }
  return Number.isNaN(x) ? 0 : Math.round(clamp(x, 0, 1) * MM_N_MAX);
}

/** The tap lane of a cable into one sync control. */
export function syncCvLane(control: (typeof MM_SYNC_CV_CONTROLS)[number], output: number): number {
  return MM_JACK_COUNT + output * MM_SYNC_CV_CONTROLS.length + MM_SYNC_CV_CONTROLS.indexOf(control);
}

/** What a tap lane from 8 up belongs to. */
export function syncCvAt(lane: number): { control: MmSyncControl; output: number } {
  const i = lane - MM_JACK_COUNT;
  return {
    control: MM_SYNC_CV_CONTROLS[i % MM_SYNC_CV_CONTROLS.length]!,
    output: Math.floor(i / MM_SYNC_CV_CONTROLS.length),
  };
}

/** A cable's -1 to +1 to the number it adds to a knob. The app's rule for cv
 *  (ADR-004): 0 leaves the knob alone, and -1 to +1 spans the control's whole
 *  range, so half of it each way. */
export function syncCvNumber(x: number): number {
  return Number.isNaN(x) ? 0 : Math.round((clamp(x, -1, 1) * MM_N_MAX) / 2) || 0;
}

/** Knob and cable together, as a wire number. Phase goes round: past one whole
 *  bar it starts again, so a cable never gets stuck at the end. The others stop. */
export function syncMixNumber(control: MmSyncControl, knob: number, cableNumber: number): number {
  const base = syncNumber(control, knob);
  if (control === 'bars' || cableNumber === 0) return base;
  const sum = base + cableNumber;
  if (control !== 'phase') return clamp(sum, 0, MM_N_MAX);
  return sum < 0 ? sum + MM_N_MAX : sum > MM_N_MAX ? sum - MM_N_MAX : sum;
}

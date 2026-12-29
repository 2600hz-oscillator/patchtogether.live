// THE METAMODULE PATCH FILES, written from the wire format.
//
//   pt-bridge-1.yml  the bridge: nine CCs in, eight voltages out, and a ping.
//   pt-sync-1.yml    three voltages drawn from a once-a-field ramp on In 2.
//   pt-sync-jacks-1.yml  the same, and five of the bridge's jacks on Out 4 to 8.
//   pt-bench-1.yml   for one bench step: knob A and In 1 sent back as CCs.
//   pt-scope-1.yml   known tones on the Out jacks, for reading with a scope.
//
// The committed files live in packages/web/static/metamodule, where the app
// serves them. Never edit them by hand: change this file, then
//   UPDATE_METAMODULE_PATCHES=1 task test:one -- patch-file
// patch-file.test.ts fails when a file and this generator disagree, and also
// reads the files the way 4ms's firmware does to see what volts come out.
//
// There is no published spec for the format. The keys, ids and module behaviour
// are read from 4ms's own source at firmware v2.4.3. NOT YET LOADED ON A REAL
// METAMODULE.
//
// The bridge, for each jack:
//
//   CC pair of the jack ---> SISM channel 1, x +1 --+
//                                                   +-- Mix --> Slew --> Out
//   CC pair of the zero line -> SISM channel 2, x -1 +
//
// One SISM per jack because Mix adds up all four of its channels.
//
// The sync patch is drawn above `syncPatch` below. MODULE NUMBERS ONLY GROW AT
// THE END of each file.

import {
  MM_BENCH_IN_CC,
  MM_BENCH_KNOB_CC,
  MM_FEEDBACK_PING_CC,
  MM_JACK_COUNT,
  MM_PING_CC,
  MM_PONG_CC,
  MM_SYNC_FIRST_JACK,
  MM_SYNC_JACKS_CC,
  MM_SYNC_MARK_CC,
  MM_SYNC_OUTPUTS,
  MM_SYNC_RAMP_CC,
  MM_WIRE_VERSION,
  MM_ZERO_CC,
  jackCc,
  syncCc,
  type MmSyncControl,
} from './wire';

export const BRIDGE_PATCH_FILE = `pt-bridge-${MM_WIRE_VERSION}.yml`;
export const SYNC_PATCH_FILE = `pt-sync-${MM_WIRE_VERSION}.yml`;
export const SYNC_JACKS_PATCH_FILE = `pt-sync-jacks-${MM_WIRE_VERSION}.yml`;
export const BENCH_PATCH_FILE = `pt-bench-${MM_WIRE_VERSION}.yml`;
export const SCOPE_PATCH_FILE = `pt-scope-${MM_WIRE_VERSION}.yml`;

/** A CC as a jack or knob source: 512 plus its number, on any channel and port. */
export const CC_SOURCE_BASE = 0x200;

/** Where the field ramp comes in: In 2 on the panel. The bridge leaves it alone. */
export const SYNC_RAMP_PANEL_IN = 1;

/**
 * SISM's Shift knob. Its label says -10 to +10 V, but the code multiplies by
 * 9.5 (SISMCore.cc, `maximumShiftInV`). The bridge patch only uses the middle,
 * 0 V, which is right either way; the bench patch leans on this.
 */
const SISM_SHIFT_MAX_V = 9.5;
const shiftKnob = (volts: number): number => Number((0.5 + volts / (2 * SISM_SHIFT_MAX_V)).toFixed(6));

/** Module numbers in the bridge patch. 0 is the panel itself. */
export const BRIDGE_MODULES = {
  sism: (jack: number): number => 1 + jack,
  slew: (jack: number): number => 1 + MM_JACK_COUNT + jack,
  ping: 1 + 2 * MM_JACK_COUNT,
} as const;

// `mixRest` is the Mix of only those channels whose own Out has no cable.
const SISM = {
  slug: '4msCompany:SISM', in1: 0, in2: 1, in3: 2, out1: 0, out2: 1, out4: 3, mixRest: 6, mix: 7,
} as const;
const SLEW = { slug: '4msCompany:Slew' } as const;
const CV_TO_CC = { slug: 'RackCore:CV-CC', cells: 16 } as const;

interface Jack {
  module: number;
  jack: number;
}
interface KnobMap {
  source: number;
  module: number;
  param: number;
  min: number;
  max: number;
}
interface Patch {
  name: string;
  description: string;
  modules: string[];
  cables: { from: Jack; to: Jack[] }[];
  ins: { source: number; to: Jack[] }[];
  outs: { panel: number; from: Jack }[];
  knobs: { module: number; param: number; value: number }[];
  panelKnobs: KnobMap[];
  midiKnobs: KnobMap[];
  states: { module: number; json: string }[];
  audio: { sampleRate: number; blockSize: number };
}

/** All eight SISM knobs. Every one must be set: an unset Shift reads as -9.5 V. */
function sismKnobs(
  module: number,
  scales: [number, number, number, number],
  shifts: [number, number, number, number],
): Patch['knobs'] {
  return [0, 1, 2, 3].flatMap((ch) => [
    { module, param: ch * 2, value: scales[ch]! },
    { module, param: ch * 2 + 1, value: shifts[ch]! },
  ]);
}

/** A jack's number at +1 and the zero line at -1. */
function bridgeSismKnobs(module: number): Patch['knobs'] {
  const zero = shiftKnob(0);
  return sismKnobs(module, [1, 0, 1, 1], [zero, zero, zero, zero]);
}

/** The saved state of a "CV to MIDI CC" module: one CC per cell. An unused cell
 *  must say -1, or it goes on sending its default, CC 1 to 16. */
function cvToCcState(ccs: number[]): string {
  const cells = Array.from({ length: CV_TO_CC.cells }, (_, i) => ccs[i] ?? -1);
  return JSON.stringify({ ccs: cells, midi: { driver: 0, deviceName: 'USB', channel: 0 } });
}

export function bridgePatch(): string {
  const jacks = Array.from({ length: MM_JACK_COUNT }, (_, j) => j);
  const { sism, slew, ping } = BRIDGE_MODULES;
  return toYaml({
    name: `PT Bridge ${MM_WIRE_VERSION}`,
    description:
      'Eight voltages from patchtogether.live over USB MIDI. Turn on 14-bit CC in Settings, Prefs, MIDI.',
    modules: [
      'HubMedium',
      ...jacks.map(() => SISM.slug),
      ...jacks.map(() => SLEW.slug),
      CV_TO_CC.slug,
    ],
    cables: jacks.map((j) => ({
      from: { module: sism(j), jack: SISM.mix },
      to: [{ module: slew(j), jack: 0 }],
    })),
    ins: [
      ...jacks.map((j) => ({
        source: CC_SOURCE_BASE + jackCc(j),
        to: [{ module: sism(j), jack: SISM.in1 }],
      })),
      {
        source: CC_SOURCE_BASE + MM_ZERO_CC,
        to: jacks.map((j) => ({ module: sism(j), jack: SISM.in2 })),
      },
      { source: CC_SOURCE_BASE + MM_PING_CC, to: [{ module: ping, jack: 0 }] },
    ],
    outs: jacks.map((j) => ({ panel: j, from: { module: slew(j), jack: 0 } })),
    knobs: [
      ...jacks.flatMap((j) => bridgeSismKnobs(sism(j))),
      // Both at their shortest, 1 ms.
      ...jacks.flatMap((j) => [
        { module: slew(j), param: 0, value: 0 },
        { module: slew(j), param: 1, value: 0 },
      ]),
    ],
    panelKnobs: [],
    // The first SISM's channel 3 has nothing plugged in, so its Scale does nothing.
    midiKnobs: [
      { source: CC_SOURCE_BASE + MM_FEEDBACK_PING_CC, module: sism(0), param: 4, min: 0, max: 1 },
    ],
    states: [{ module: ping, json: cvToCcState([MM_PONG_CC]) }],
    audio: { sampleRate: 48000, blockSize: 32 },
  });
}

// THE SYNC PATCH
//
//   In 2 (ramp, 0 to 1 V) -> size x3.33 -> size x3 --+--> phasor, 0 to 10 V down the field
//                                                    +--> "near the top" -> holds, watchdog
//
//   once per output:
//   CCs -> sample and hold (clocked by "near the top")
//   phasor -> Substep Shape (bars, phase) -> Phasor to LFO (shape) -> VCA (level) -> Out
//
//   watchdog: a 1 ms pulse per field -> slow fall -> over 1 V? -> opens the levels
//
// EVERY output is worked out from where the ramp IS, never from a running clock,
// so the same ramp gives the same voltage in every field and nothing can drift.
//
// The holds are what keeps a control from tearing a frame. "Near the top" goes
// high when the ramp falls under about 0.19 V and low again past 0.22 V; the
// hold's own trigger levels (0.1 and 0.2 V, SHCore.cc) make that gap.
//
// The watchdog is why no ramp means 0 V: without a pulse for about a fifth of a
// second the levels close.
//
// Modules checked at firmware v2.4.3: 4ms SISM, SH and Slew; HetrickCV
// Comparator, PhasorSubstepShape and PhasorToLFO; Audible Instruments Blinds;
// RackCore CV-CC. All are built in, no plugin to install. The 4ms VCA Matrix is
// not used: its gain follows a curve (vcam/Tables.h), and Blinds is a straight line.

/** SHCore.cc samples the jack its panel calls Clock In when the one called
 *  Sample In goes high. These follow the code. */
const HOLD = { slug: '4msCompany:SH', trigger: [0, 2], value: [1, 3] } as const;
const COMPARE = { slug: 'HetrickCV:Comparator', gateAbove: 0, pulseAbove: 1 } as const;
const BARS = { slug: 'HetrickCV:PhasorSubstepShape', phasor: 0, steps: 1, shape: 2, out: 1 } as const;
const SHAPER = { slug: 'HetrickCV:PhasorToLFO', phasor: 0, shape: 3, out: 0 } as const;
const VCA = {
  slug: 'AudibleInstruments:Blinds', channels: 4, in: 0, cv: 4, gain: 0, cvAmount: 4,
} as const;

const SYNC_OUTS = Array.from({ length: MM_SYNC_OUTPUTS }, (_, i) => i);
/** The jacks the second sync patch plays: Out 4 to Out 8. */
const SYNC_JACKS = Array.from(
  { length: MM_JACK_COUNT - MM_SYNC_FIRST_JACK },
  (_, i) => MM_SYNC_FIRST_JACK + i,
);

/** Module numbers in the sync patch. */
export const SYNC_MODULES = {
  rampIn: 1,
  phasor: 2,
  fieldPulse: 3,
  watchdog: 4,
  running: 5,
  open: 6,
  hold: (output: number, pair: 0 | 1): number => 7 + 2 * output + pair,
  bars: (output: number): number => 13 + output,
  shaper: (output: number): number => 16 + output,
  level: 19,
  ping: 20,
  // Only in the patch that also plays jacks.
  jackSism: (i: number): number => 21 + i,
  jackSlew: (i: number): number => 21 + SYNC_JACKS.length + i,
} as const;

/** Which half of which hold each control sits in. */
const HOLD_PLACE: Record<MmSyncControl, { pair: 0 | 1; side: 0 | 1 }> = {
  bars: { pair: 0, side: 0 },
  phase: { pair: 0, side: 1 },
  shape: { pair: 1, side: 0 },
  level: { pair: 1, side: 1 },
};

/** A knob position for a value on a knob that runs from `min` to `max`. */
const knobAt = (value: number, min: number, max: number): number =>
  Number(((value - min) / (max - min)).toFixed(6));
const depthKnob = (depth: number): number => knobAt(depth, -1, 1);

/** The Slew's fall knob for a time constant in ms (SlewCore.cc: 1 to 2000 ms
 *  over 0 to 5, and the knob only reaches 1). */
const slewKnob = (ms: number): number => knobAt(ms, 1, 1 + 1999 / 5);

/** Bars: the patch adds 12.8 steps a volt times this depth, which has to come to
 *  a quarter of a step for each step of a plain CC. */
const BARS_CV_DEPTH = 0.25 / (12.8 * (10 / 127));

export const syncPatch = (): string => syncPatchWith(false);

/**
 * THE SYNC PATCH WITH JACKS. The sync patch, module for module, and after it the
 * bridge's own two modules for each of Out 4 to Out 8. It is a file of its own
 * because it costs more CPU: if the MetaModule cannot keep up, the smaller one is
 * there. (Three Blinds could do the work of the five SISMs. Timed in 4ms's code
 * on a computer the two came out the same, so this keeps the bridge's own sum.)
 */
export const syncJacksPatch = (): string => syncPatchWith(true);

function syncPatchWith(withJacks: boolean): string {
  const m = SYNC_MODULES;
  const jacks = withJacks ? SYNC_JACKS : [];
  const zeroVolts = shiftKnob(0);
  const heldAt = (output: number, control: MmSyncControl): Jack => {
    const { pair, side } = HOLD_PLACE[control];
    return { module: m.hold(output, pair), jack: side };
  };
  const controls = Object.keys(HOLD_PLACE) as MmSyncControl[];
  /** In 2's gain is 3 plus this channel's. A third makes the whole chain x10. */
  const rampSize = { module: m.rampIn, param: 6 };

  return toYaml({
    name: `PT Sync ${withJacks ? 'Jacks ' : ''}${MM_WIRE_VERSION}`,
    description: withJacks
      ? 'PT Sync 1, and voltages from patchtogether.live on Out 4 to 8. Ramp into In 2, shapes on Out 1 to 3. Knob A sets the ramp size. Use 96 kHz, block 16, and 14-bit CC on. If it overloads, use PT Sync 1.'
      : 'Three still shapes for video. Patch a 0 to 1 V vertical ramp into In 2. Shapes on Out 1 to 3, 0 to 1 V. Knob A sets the ramp size. Use 96 kHz, block 16, and 14-bit CC on.',
    modules: [
      'HubMedium',
      SISM.slug,
      SISM.slug,
      COMPARE.slug,
      SLEW.slug,
      COMPARE.slug,
      VCA.slug,
      ...SYNC_OUTS.flatMap(() => [HOLD.slug, HOLD.slug]),
      ...SYNC_OUTS.map(() => BARS.slug),
      ...SYNC_OUTS.map(() => SHAPER.slug),
      VCA.slug,
      CV_TO_CC.slug,
      ...jacks.map(() => SISM.slug),
      ...jacks.map(() => SLEW.slug),
    ],
    cables: [
      {
        from: { module: m.rampIn, jack: SISM.mix },
        to: [{ module: m.phasor, jack: SISM.in1 }, { module: m.phasor, jack: SISM.in3 }],
      },
      {
        from: { module: m.phasor, jack: SISM.mixRest },
        to: SYNC_OUTS.map((o) => ({ module: m.bars(o), jack: BARS.phasor })),
      },
      {
        // "Near the top": channel 4, upside down and lifted.
        from: { module: m.phasor, jack: SISM.out4 },
        to: [
          { module: m.fieldPulse, jack: 0 },
          ...SYNC_OUTS.flatMap((o) =>
            ([0, 1] as const).flatMap((pair) =>
              HOLD.trigger.map((jack) => ({ module: m.hold(o, pair), jack })),
            ),
          ),
        ],
      },
      { from: { module: m.fieldPulse, jack: COMPARE.pulseAbove }, to: [{ module: m.watchdog, jack: 0 }] },
      { from: { module: m.watchdog, jack: 0 }, to: [{ module: m.running, jack: 0 }] },
      {
        from: { module: m.running, jack: COMPARE.gateAbove },
        to: [0, 1, 2, 3].map((ch) => ({ module: m.open, jack: VCA.cv + ch })),
      },
      ...SYNC_OUTS.flatMap((o) => [
        { from: heldAt(o, 'bars'), to: [{ module: m.bars(o), jack: BARS.steps }] },
        { from: heldAt(o, 'phase'), to: [{ module: m.bars(o), jack: BARS.shape }] },
        { from: heldAt(o, 'shape'), to: [{ module: m.shaper(o), jack: SHAPER.shape }] },
        { from: heldAt(o, 'level'), to: [{ module: m.open, jack: VCA.in + o }] },
        { from: { module: m.open, jack: o }, to: [{ module: m.level, jack: VCA.cv + o }] },
        { from: { module: m.bars(o), jack: BARS.out }, to: [{ module: m.shaper(o), jack: SHAPER.phasor }] },
        { from: { module: m.shaper(o), jack: SHAPER.out }, to: [{ module: m.level, jack: VCA.in + o }] },
      ]),
      { from: { module: m.open, jack: 3 }, to: [{ module: m.ping, jack: 1 }] },
      ...jacks.map((_, i) => ({
        from: { module: m.jackSism(i), jack: SISM.mix },
        to: [{ module: m.jackSlew(i), jack: 0 }],
      })),
    ],
    ins: [
      {
        source: SYNC_RAMP_PANEL_IN,
        to: [{ module: m.rampIn, jack: SISM.in1 }, { module: m.rampIn, jack: SISM.in3 }],
      },
      ...SYNC_OUTS.flatMap((o) =>
        controls.map((control) => ({
          source: CC_SOURCE_BASE + syncCc(control, o),
          to: [{
            module: m.hold(o, HOLD_PLACE[control].pair),
            jack: HOLD.value[HOLD_PLACE[control].side],
          }],
        })),
      ),
      {
        source: CC_SOURCE_BASE + MM_PING_CC,
        to: [
          { module: m.ping, jack: 0 },
          { module: m.ping, jack: 2 },
          ...(withJacks ? [{ module: m.ping, jack: 3 }] : []),
          { module: m.open, jack: VCA.in + 3 },
        ],
      },
      ...jacks.map((jack, i) => ({
        source: CC_SOURCE_BASE + jackCc(jack),
        to: [{ module: m.jackSism(i), jack: SISM.in1 }],
      })),
      ...(withJacks
        ? [{
            source: CC_SOURCE_BASE + MM_ZERO_CC,
            to: jacks.map((_, i) => ({ module: m.jackSism(i), jack: SISM.in2 })),
          }]
        : []),
    ],
    outs: [
      ...SYNC_OUTS.map((o) => ({ panel: o, from: { module: m.level, jack: o } })),
      ...jacks.map((jack, i) => ({ panel: jack, from: { module: m.jackSlew(i), jack: 0 } })),
    ],
    knobs: [
      ...sismKnobs(m.rampIn, [1, 1, 1, knobAt(1 / 3, -1, 1)], [zeroVolts, zeroVolts, zeroVolts, zeroVolts]),
      ...sismKnobs(m.phasor, [1, 1, 1, 0], [zeroVolts, zeroVolts, zeroVolts, shiftKnob(0.8333)]),
      { module: m.fieldPulse, param: 0, value: knobAt(0.15, -5, 5) },
      { module: m.fieldPulse, param: 1, value: depthKnob(0) },
      { module: m.watchdog, param: 0, value: slewKnob(1) },
      { module: m.watchdog, param: 1, value: slewKnob(80) },
      { module: m.running, param: 0, value: knobAt(1, -5, 5) },
      { module: m.running, param: 1, value: depthKnob(0) },
      ...vcaKnobs(m.open, 0.5), // 10 V on the CV is a gain of 1
      ...SYNC_OUTS.flatMap((o) => [
        { module: m.bars(o), param: 0, value: 0 }, // one bar, before the CV
        { module: m.bars(o), param: 1, value: depthKnob(BARS_CV_DEPTH) },
        // The CV slides half a bar either way, so phase 0 puts the bright part
        // in the middle of each bar.
        { module: m.bars(o), param: 2, value: knobAt(-2.5, -5, 5) },
        { module: m.bars(o), param: 3, value: depthKnob(0.5) },
        { module: m.bars(o), param: 4, value: knobAt(4, 0, 9) }, // the "Shift" mode
        { module: m.bars(o), param: 5, value: depthKnob(0) },
      ]),
      ...SYNC_OUTS.flatMap((o) =>
        [
          0.5, depthKnob(0), // skew: a triangle with even sides
          0.5, depthKnob(0), // width: half bright, half dark
          0, depthKnob(1), // shape: all from its CV
          0, depthKnob(0), // curve: straight sides
          0, // 0 to 10 V, not -5 to +5
        ].map((value, param) => ({ module: m.shaper(o), param, value })),
      ),
      ...vcaKnobs(m.level, 0.05), // 10 V on the CV turns 10 V into 1 V
      ...jacks.flatMap((_, i) => [
        ...bridgeSismKnobs(m.jackSism(i)),
        { module: m.jackSlew(i), param: 0, value: 0 },
        { module: m.jackSlew(i), param: 1, value: 0 },
      ]),
    ],
    panelKnobs: [{ source: 0, ...rampSize, min: knobAt(-0.2, -1, 1), max: 1 }],
    midiKnobs: [],
    states: [
      {
        module: m.ping,
        // The mark comes last: the app reads what came before it.
        json: cvToCcState([
          MM_PONG_CC,
          MM_SYNC_RAMP_CC,
          ...(withJacks ? [MM_SYNC_JACKS_CC] : []),
          MM_SYNC_MARK_CC,
        ]),
      },
    ],
    audio: { sampleRate: 96000, blockSize: 16 },
  });
}

/** Every channel shut until its CV opens it. */
function vcaKnobs(module: number, cvAmount: number): Patch['knobs'] {
  return Array.from({ length: VCA.channels }, (_, ch) => [
    { module, param: VCA.gain + ch, value: depthKnob(0) },
    { module, param: VCA.cvAmount + ch, value: depthKnob(cvAmount) },
  ]).flat();
}

export function benchPatch(): string {
  const sism = 1;
  const reply = 2;
  const zeroVolts = shiftKnob(0);
  return toYaml({
    name: `PT Bench ${MM_WIRE_VERSION}`,
    description:
      'For one test only. Knob A and In 1 are sent to the computer as MIDI CCs. The Out jacks do nothing.',
    modules: ['HubMedium', SISM.slug, CV_TO_CC.slug],
    cables: [
      { from: { module: sism, jack: SISM.out1 }, to: [{ module: reply, jack: 1 }] },
      { from: { module: sism, jack: SISM.out2 }, to: [{ module: reply, jack: 2 }] },
    ],
    ins: [
      { source: 0, to: [{ module: sism, jack: SISM.in2 }] },
      { source: CC_SOURCE_BASE + MM_PING_CC, to: [{ module: reply, jack: 0 }] },
    ],
    outs: [],
    // Channel 1 has no input: its Shift knob, turned by knob A, makes 0 to 9.5 V.
    // Channel 2 lifts In 1's -5 to +5 V up to the 0 to 10 V a CC is made from.
    knobs: sismKnobs(sism, [1, 1, 1, 1], [zeroVolts, shiftKnob(5), zeroVolts, zeroVolts]),
    panelKnobs: [{ source: 0, module: sism, param: 1, min: zeroVolts, max: 1 }],
    // The same knob again, so turning it also shows what MIDI Feedback sends.
    midiKnobs: [
      { source: CC_SOURCE_BASE + MM_FEEDBACK_PING_CC, module: sism, param: 1, min: zeroVolts, max: 1 },
    ],
    states: [{ module: reply, json: cvToCcState([MM_PONG_CC, MM_BENCH_KNOB_CC, MM_BENCH_IN_CC]) }],
    audio: { sampleRate: 48000, blockSize: 32 },
  });
}

/**
 * THE SCOPE PATCH. What the Out jacks can really do, read with an oscilloscope.
 *
 *   PhasorGen (a steady saw at the tone's frequency) -> PhasorToWaveforms -> Out
 *
 * PhasorToWaveforms works each sample out as 5 V x a plain cosine, so every tone
 * leaves at the same level, however high it is. PhasorGen's own knob stops at
 * about 5.9 kHz, so the high ones get the rest as volts per octave from a SISM's
 * Shift knobs. In 1 goes through one SISM channel at x1 and nothing else.
 *
 * At 48 kHz PhasorGen stops at 24 kHz, so Out 3 to 5 mean nothing there.
 */

/** What each Out plays, in hertz. The second and third are 480i's line rate and
 *  twice it. Out 6 is the square, Out 7 is In 1. */
const SCOPE_TONES_HZ = [1000, 15734.264, 31468.529, 40000, 45000] as const;
const SCOPE_SQUARE_HZ = 60;

const PHASOR_GEN = { slug: 'HetrickCV:PhasorGen', freq: 0, range: 10, vOct: 5 } as const;
const TO_WAVE = { slug: 'HetrickCV:PhasorToWaveforms', sine: 5, square: 9 } as const;

export function scopePatch(): string {
  const FREQ_C4 = 261.6256; // VCV's dsp::FREQ_C4: 0 V in PhasorGen's fast range
  const gens = [...SCOPE_TONES_HZ, SCOPE_SQUARE_HZ];
  const octaves = 1;
  const through = 2;
  const gen = (i: number): number => 3 + i;
  const wave = (i: number): number => 3 + gens.length + i;
  const high = SCOPE_TONES_HZ.slice(1);
  /** Nine decimals: a tone's frequency hangs on this knob. */
  const fine = (x: number): number => Number(x.toFixed(9));
  const up = (hz: number): number => Math.log2(hz / FREQ_C4);
  const zeroVolts = shiftKnob(0);
  const shifts = high.map((hz) => fine(0.5 + up(hz) / (2 * SISM_SHIFT_MAX_V)));
  return toYaml({
    name: `PT Scope ${MM_WIRE_VERSION}`,
    description:
      'For a scope only, nothing else plugged in: 5 V tones. Out 1 is 1 kHz, 2 is 15734 Hz, 3 is 31469 Hz, 4 is 40 kHz, 5 is 45 kHz, 6 is a 60 Hz square, 7 is In 1. Outs 3 to 5 need 96 kHz.',
    modules: [
      'HubMedium',
      SISM.slug,
      SISM.slug,
      ...gens.map(() => PHASOR_GEN.slug),
      ...gens.map(() => TO_WAVE.slug),
    ],
    cables: [
      ...high.map((_, i) => ({
        from: { module: octaves, jack: i },
        to: [{ module: gen(i + 1), jack: PHASOR_GEN.vOct }],
      })),
      ...gens.map((_, i) => ({
        from: { module: gen(i), jack: 0 },
        to: [{ module: wave(i), jack: 0 }],
      })),
    ],
    ins: [{ source: 0, to: [{ module: through, jack: SISM.in1 }] }],
    outs: [
      ...gens.map((_, i) => ({
        panel: i,
        from: { module: wave(i), jack: i < SCOPE_TONES_HZ.length ? TO_WAVE.sine : TO_WAVE.square },
      })),
      { panel: gens.length, from: { module: through, jack: SISM.out1 } },
    ],
    knobs: [
      ...sismKnobs(octaves, [0.5, 0.5, 0.5, 0.5], shifts as [number, number, number, number]),
      ...sismKnobs(through, [1, 0.5, 0.5, 0.5], [zeroVolts, zeroVolts, zeroVolts, zeroVolts]),
      ...gens.flatMap((hz, i) => {
        const fast = hz >= 1000;
        // The knob spans 4.5 octaves each way from C4, or 9 each way from 2 Hz.
        const turn = !fast ? (Math.log2(hz) - 1) / 9 : i > 0 ? 0 : up(hz) / 4.5;
        return [
          { module: gen(i), param: PHASOR_GEN.freq, value: fine((turn + 1) / 2) },
          { module: gen(i), param: PHASOR_GEN.range, value: fast ? 1 : 0 },
        ];
      }),
    ],
    panelKnobs: [],
    midiKnobs: [],
    states: [],
    audio: { sampleRate: 96000, blockSize: 16 },
  });
}

/** Block style with the key order 4ms's own files use. The parser is strict and
 *  unforgiving, so this copies rather than relying on a YAML library's taste. */
function toYaml(p: Patch): string {
  const out: string[] = ['PatchData:'];
  const line = (indent: number, text: string): number => out.push(' '.repeat(indent) + text);
  const list = <T>(key: string, items: readonly T[], write: (item: T) => void): void => {
    line(2, items.length > 0 ? `${key}:` : `${key}: []`);
    items.forEach(write);
  };
  const jackLines = (indent: number, j: Jack): void => {
    line(indent, `module_id: ${j.module}`);
    line(indent, `jack_id: ${j.jack}`);
  };
  const jackItem = (indent: number, j: Jack): void => {
    line(indent, `- module_id: ${j.module}`);
    line(indent + 2, `jack_id: ${j.jack}`);
  };
  const knobSet = (indent: number, maps: readonly KnobMap[]): void => {
    line(indent, maps.length > 0 ? 'set:' : 'set: []');
    for (const m of maps) {
      line(indent + 2, `- panel_knob_id: ${m.source}`);
      line(indent + 4, `module_id: ${m.module}`);
      line(indent + 4, `param_id: ${m.param}`);
      line(indent + 4, 'curve_type: 0');
      line(indent + 4, `min: ${m.min}`);
      line(indent + 4, `max: ${m.max}`);
    }
  };

  line(2, `patch_name: ${p.name}`);
  line(2, `description: '${p.description}'`);
  line(2, 'module_slugs:');
  p.modules.forEach((slug, i) => line(4, `${i}: ${slug.includes(':') ? `'${slug}'` : slug}`));
  list('int_cables', p.cables, (c) => {
    line(4, '- out:');
    jackLines(8, c.from);
    line(6, 'ins:');
    c.to.forEach((j) => jackItem(8, j));
  });
  list('mapped_ins', p.ins, (m) => {
    line(4, `- panel_jack_id: ${m.source}`);
    line(6, 'ins:');
    m.to.forEach((j) => jackItem(8, j));
  });
  list('mapped_outs', p.outs, (m) => {
    line(4, `- panel_jack_id: ${m.panel}`);
    line(6, 'out:');
    jackLines(8, m.from);
  });
  list('static_knobs', p.knobs, (k) => {
    line(4, `- module_id: ${k.module}`);
    line(6, `param_id: ${k.param}`);
    line(6, `value: ${k.value}`);
  });
  line(2, 'mapped_knobs:');
  line(4, '- name: Knob Set 1');
  knobSet(6, p.panelKnobs);
  line(2, 'midi_maps:');
  line(4, 'name: MIDI');
  knobSet(4, p.midiKnobs);
  line(2, 'midi_poly_num: 1');
  line(2, 'mapped_lights: []');
  list('vcvModuleStates', p.states, (s) => {
    line(4, `- module_id: ${s.module}`);
    line(6, 'data: |-');
    line(8, s.json);
  });
  line(2, `suggested_samplerate: ${p.audio.sampleRate}`);
  line(2, `suggested_blocksize: ${p.audio.blockSize}`);
  line(2, 'bypassed_modules: []');
  return `${out.join('\n')}\n`;
}

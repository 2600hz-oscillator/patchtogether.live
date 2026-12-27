// THE METAMODULE PATCH FILES, written from the wire format.
//
//   pt-bridge-1.yml  the bridge: nine CCs in, eight voltages out, and a ping.
//   pt-bench-1.yml   for one bench step: knob A and In 1 sent back as CCs.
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
// MODULE NUMBERS ONLY GROW AT THE END. The later frame-locked patch adds its
// modules after these, and takes In 2 and GateIn 1, which nothing here uses.

import {
  MM_BENCH_IN_CC,
  MM_BENCH_KNOB_CC,
  MM_FEEDBACK_PING_CC,
  MM_JACK_COUNT,
  MM_PING_CC,
  MM_PONG_CC,
  MM_WIRE_VERSION,
  MM_ZERO_CC,
  jackCc,
} from './wire';

export const BRIDGE_PATCH_FILE = `pt-bridge-${MM_WIRE_VERSION}.yml`;
export const BENCH_PATCH_FILE = `pt-bench-${MM_WIRE_VERSION}.yml`;

/** A CC as a jack or knob source: 512 plus its number, on any channel and port. */
export const CC_SOURCE_BASE = 0x200;

/** Panel ids left alone for the frame-locked patch. */
export const RESERVED_PANEL_INS = { in2: 1, gateIn1: 6 } as const;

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

const SISM = { slug: '4msCompany:SISM', in1: 0, in2: 1, out1: 0, out2: 1, mix: 7 } as const;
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

/** The saved state of a "CV to MIDI CC" module: one CC per cell. An unused cell
 *  must say -1, or it goes on sending its default, CC 1 to 16. */
function cvToCcState(ccs: number[]): string {
  const cells = Array.from({ length: CV_TO_CC.cells }, (_, i) => ccs[i] ?? -1);
  return JSON.stringify({ ccs: cells, midi: { driver: 0, deviceName: 'USB', channel: 0 } });
}

export function bridgePatch(): string {
  const jacks = Array.from({ length: MM_JACK_COUNT }, (_, j) => j);
  const { sism, slew, ping } = BRIDGE_MODULES;
  const [plus, minus, zeroVolts] = [1, 0, shiftKnob(0)];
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
      ...jacks.flatMap((j) =>
        sismKnobs(sism(j), [plus, minus, plus, plus], [zeroVolts, zeroVolts, zeroVolts, zeroVolts]),
      ),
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
  });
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
  line(2, 'suggested_samplerate: 48000');
  line(2, 'suggested_blocksize: 32');
  line(2, 'bypassed_modules: []');
  return `${out.join('\n')}\n`;
}

// packages/web/src/lib/video/virtualcrt/params.ts
//
// VIRTUAL CRT — the control model. One module that does the work of TUBESET,
// BENTBOX and B3NTB0X (build spec:
// evidence/active/2026-12-25-virtual-crt/virtual-crt-build-spec.html).
//
// It keeps every TUBESET control with its key, range and macro (TUBESET's
// `resolveParams` still resolves them), and adds the controls below. Every new
// default leaves the picture exactly as TUBESET draws it, so a fresh VIRTUAL
// CRT on TUBE is TUBESET at INIT.
//
// Where a new control comes from an older module, its help says which, so the
// docs read as a map for people who used BENTBOX or B3NTB0X.

import type { NoUserControlParam, ParamDef, ParamLandmark, ParamOption } from '$lib/graph/types';
import {
  TUBESET_GROUPS,
  TUBESET_NO_USER_CONTROL,
  TUBESET_PARAMS,
  TUBESET_PRESET_NAMES,
} from '../tubeset/params';
import { TUBESET_PRESETS } from '../tubeset/presets';
import { TUBESET_MOD_DESTINATIONS } from '../tubeset/mod-slots';

export interface VcParamSpec extends ParamDef {
  readonly key: string;
  /** One-line help (docs.controls). */
  readonly help: string;
}

interface Extra {
  units?: string;
  curve?: ParamDef['curve'];
  options?: readonly ParamOption[];
  landmarks?: readonly ParamLandmark[];
}

function knob(key: string, label: string, min: number, max: number, def: number, help: string, extra: Extra = {}): VcParamSpec {
  return {
    id: key,
    key,
    label,
    defaultValue: def,
    min,
    max,
    curve: extra.curve ?? 'linear',
    help,
    ...(extra.units !== undefined ? { units: extra.units } : {}),
    ...(extra.options !== undefined ? { options: extra.options } : {}),
    ...(extra.landmarks !== undefined ? { landmarks: extra.landmarks } : {}),
  };
}

function choice(key: string, label: string, names: readonly (readonly [string, string])[], def: number, help: string): VcParamSpec {
  const options: ParamOption[] = names.map((n, value) => ({ value, label: n[0], title: n[1] }));
  return knob(key, label, 0, names.length - 1, def, help, { curve: 'discrete', options });
}

function toggle(key: string, label: string, help: string): VcParamSpec {
  return knob(key, label, 0, 1, 0, help, { curve: 'discrete' });
}

const CENTRE: readonly ParamLandmark[] = [{ value: 0, label: 'off' }];

// ── output values ───────────────────────────────────────────────────────────

/** `output` values. TUBE is 0 so a fresh module is the full set. */
export const VC_OUTPUT_TUBE = 0;
export const VC_OUTPUT_LINE = 1;
/** `liteLines` values. */
export const VC_LITE_LINES_240 = 0;
export const VC_LITE_LINES_FULL = 1;

// ── the new controls ────────────────────────────────────────────────────────

export const VC_NEW_PARAMS: readonly VcParamSpec[] = [
  choice('output', 'Output', [
    ['TUBE', 'The full set: signal, phosphor, mask, glass and camera'],
    ['LINE', 'The decoded signal straight out, bends included, with no tube'],
  ], VC_OUTPUT_TUBE, 'Which picture leaves OUT. TUBE draws the whole set. LINE skips the tube and sends the decoded signal, so the damage can feed a keyer or another processor. Switching keeps every setting and the receiver keeps its lock.'),
  toggle('lite', 'Lite',
    'One-pass mode for slower computers: BENTBOX\'s picture, with its scanlines and RGB triads. It honours Mix, Bright, Contrast, Tear, Drift X, Drift Y, Wobble, Hue, Shimmer, Swim, Solarize, Solar Gain, Fold, Crush, Cell Bloom, Fine Grain, Scanlines, Lines and the mirrors, and ignores the rest.'),
  choice('liteLines', 'Lines', [
    ['240', 'BENTBOX\'s 240-line picture'],
    ['FULL', 'One line per output pixel row'],
  ], VC_LITE_LINES_240, 'Lite only: 240 snaps the picture to 240 lines, as BENTBOX did. FULL keeps every row. Both cost the same.'),

  // Picture bends (before the encoder). From BENTBOX: they move rows of the
  // picture directly, so they still move it when the receiver is locked.
  knob('lineTear', 'Tear', 0, 1, 0,
    'Throws random rows far sideways, straight onto the picture, even when the receiver is locked. BENTBOX\'s HS Loss.'),
  knob('hDrift', 'Drift X', 0, 1, 0,
    'Gives every row its own small random sideways offset. BENTBOX\'s HS Drift.'),
  knob('wobble', 'Wobble', 0, 1, 0,
    'Sweeps a smooth sideways wave down the picture. BENTBOX\'s Wobble.'),
  knob('vDrift', 'Drift Y', 0, 1, 0,
    'Scrolls the picture up and down over time. BENTBOX\'s VS Drift.'),
  knob('tint', 'Hue', -360, 360, 0,
    'Turns every colour round the colour wheel by this many degrees. ±360 is a full turn. BENTBOX\'s Hue covered a full turn, B3NTB0X\'s about ±162°.',
    { units: '°', landmarks: CENTRE }),
  knob('shimmer', 'Shimmer', 0, 1, 0,
    'Gives each row its own flickering colour shift. BENTBOX\'s Shimmer.'),
  knob('swim', 'Swim', 0, 1, 0,
    'Colour slowly travels round the wheel and down the picture, like a drifting colour subcarrier. B3NTB0X\'s Drift.'),
  knob('solar', 'Solarize', 0, 1, 0,
    'Folds the brightness back on itself, so highlights turn dark and edges glow. BENTBOX\'s Solarize.'),
  knob('solarGain', 'Solar Gain', 0, 2, 1,
    'Drives the Solarize stage harder or softer. Away from 1 it changes the picture even with Solarize at 0. BENTBOX\'s Gain.',
    { units: '×' }),

  // Circuit (on the composite voltage, between the tape and the resonator).
  // From B3NTB0X's bend circuit, applied to TUBESET's signal.
  knob('fold', 'Fold', -1, 1, 0,
    'Wavefolds the composite signal, so bright parts and colour fold back. Negative and positive fold differently. B3NTB0X\'s Bend A.',
    { landmarks: CENTRE }),
  knob('comb', 'Comb', -1, 1, 0,
    'Mixes a slightly late copy of each line back in, so edges ring and ghost. B3NTB0X\'s Bend B.',
    { landmarks: CENTRE }),
  knob('crush', 'Crush', 0, 1, 0,
    'Cuts the signal into a few steps, and the finished picture too, so it bands. B3NTB0X\'s Bend C.'),
  knob('ripple', 'Bleed', -1, 1, 0,
    'Feeds fine detail and colour back into the signal level, so the picture buzzes. Negative calms it. B3NTB0X\'s Bend D.',
    { landmarks: CENTRE }),
  knob('drive', 'Sync Gain', 0, 2, 1,
    'Gain into the circuit\'s clipper. High gain clips the highlights and squashes the sync pulse, so the receiver starts to lose lock. B3NTB0X\'s Sync Crush.',
    { units: '×' }),
  knob('bias', 'Bias', -1, 1, 0,
    'Shifts the whole signal up or down before the clipper, sync included. Near the top the sync tip reaches the blanking level and the receiver loses lock. B3NTB0X\'s Bias.',
    { landmarks: CENTRE }),
  knob('ac', 'AC/DC', 0, 1, 0,
    'At 1 the input is AC-coupled: big bright or dark areas sag back toward grey over a few frames. B3NTB0X\'s AC/DC.'),
  knob('enhance', 'Enhance', 0, 1, 0,
    'Boosts fine detail in the signal before the clipper, so edges overshoot. B3NTB0X\'s Enhance.'),
  knob('starve', 'Starve', 0, 1, 0,
    'Weakens the colour burst the receiver locks to, so colour fades and slides. B3NTB0X\'s Burst Starve.'),
  knob('lock', 'Lock', 0, 1, 0,
    'A time-base corrector: at 1 the receiver\'s sideways tears and jitter are removed. Tear, Drift X and Wobble still move the picture. B3NTB0X\'s TBC/Lock, which started at 1.'),

  // Output finish.
  knob('grain', 'Fine Grain', 0, 1, 0,
    'Fine moving grain over the finished picture. BENTBOX\'s Noise.'),
  knob('scanDepth', 'Scanlines', 0, 1, 1,
    'Lite only: how dark the scanline gaps and how strong the RGB triads are.'),
  toggle('mirrorX', 'Mirror X',
    'Folds the left half of the picture over the right. Also toggled by a rising edge on mirror_x_gate.'),
  toggle('mirrorY', 'Mirror Y',
    'Folds the top half of the picture over the bottom. Both on make four quadrants. Also toggled by a rising edge on mirror_y_gate.'),

  // Hidden: the mirror gate jacks write these.
  knob('mirrorXGate', 'Mir X Gate', 0, 1, 0, 'The raw level on mirror_x_gate.'),
  knob('mirrorYGate', 'Mir Y Gate', 0, 1, 0, 'The raw level on mirror_y_gate.'),
];

// ── presets ─────────────────────────────────────────────────────────────────

/** Preset names: TUBESET's twelve in order, then the two old modules' looks. ⚠ APPEND-ONLY. */
export const VC_PRESET_NAMES = [...TUBESET_PRESET_NAMES, 'BENTBOX', 'B3NTB0X'] as const;

const TUBESET_PRESET_SPEC = TUBESET_PARAMS.find((p) => p.key === 'preset')!;

const PRESET_PARAM: VcParamSpec = {
  ...knob('preset', 'Preset', 0, VC_PRESET_NAMES.length - 1, 0, TUBESET_PRESET_SPEC.help, {
    curve: 'discrete',
    options: VC_PRESET_NAMES.map((name, value) => ({ value, label: name })),
  }),
};

// ── the whole table ─────────────────────────────────────────────────────────

/**
 * Labels VIRTUAL CRT changes. TUBESET calls both its Bend macro and the
 * resonator's wet amount "Bend", so its BEND page shows two faders with one
 * name. Here the amount is named for what it is, beside Res Freq and Res Q.
 */
const RELABEL: Readonly<Record<string, string>> = { circuitBend: 'Res Mix' };

/** TUBESET's controls (preset swapped for the longer bank) followed by the new ones. */
export const VC_PARAMS: readonly VcParamSpec[] = [
  ...TUBESET_PARAMS.map((p): VcParamSpec =>
    p.key === 'preset' ? PRESET_PARAM : RELABEL[p.key] ? { ...p, label: RELABEL[p.key]! } : p,
  ),
  ...VC_NEW_PARAMS,
];

export const VC_PARAM_BY_KEY: ReadonlyMap<string, VcParamSpec> = new Map(VC_PARAMS.map((p) => [p.key, p]));

/** Plain ParamDefs (host-only fields stripped) for the def. */
export const VC_PARAM_DEFS: readonly ParamDef[] = VC_PARAMS.map((p) => {
  const d: ParamDef = {
    id: p.id,
    label: p.label,
    defaultValue: p.defaultValue,
    min: p.min,
    max: p.max,
    curve: p.curve,
    ...(p.units !== undefined ? { units: p.units } : {}),
    ...(p.options !== undefined ? { options: p.options } : {}),
    ...(p.landmarks !== undefined ? { landmarks: p.landmarks } : {}),
  };
  return d;
});

export const VC_DEFAULTS: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries(VC_PARAMS.map((p) => [p.key, p.defaultValue])),
);

/** Keys a preset never writes: the bank index, the test freeze and the gate levels. */
export const VC_NON_STAMPED_KEYS: readonly string[] = ['preset', 'freeze', 'mirrorXGate', 'mirrorYGate'];

export const VC_STAMP_KEYS: readonly string[] = VC_PARAMS.map((p) => p.key).filter((k) => !VC_NON_STAMPED_KEYS.includes(k));

export const VC_NO_USER_CONTROL: readonly NoUserControlParam[] = [
  ...TUBESET_NO_USER_CONTROL,
  {
    param: 'mirrorXGate',
    writer: 'cv-port',
    why: "The mirror_x_gate input's raw level. A rising edge on it toggles Mirror X; the level itself is never a setting, and the face shows the mirrorX toggle it drives instead.",
  },
  {
    param: 'mirrorYGate',
    writer: 'cv-port',
    why: "The mirror_y_gate input's raw level. A rising edge on it toggles Mirror Y; the level itself is never a setting, and the face shows the mirrorY toggle it drives instead.",
  },
];

interface Draft {
  name: (typeof VC_PRESET_NAMES)[number];
  tagline: string;
  set: Readonly<Record<string, number>>;
}

const NEW_DRAFTS: readonly Draft[] = [
  {
    name: 'BENTBOX',
    tagline: 'BENTBOX\'s one-pass 240-line set, gently bent',
    set: {
      lite: 1, liteLines: VC_LITE_LINES_240, scanDepth: 1,
      hDrift: 0.12, wobble: 0.18, shimmer: 0.12, solar: 0.22,
      phosphorBloom: 0.4, grain: 0.05,
    },
  },
  {
    name: 'B3NTB0X',
    tagline: 'A bent circuit on a curved aperture grille',
    set: {
      drive: 1.25, bias: 0.08, enhance: 0.35, ac: 0.3, starve: 0.25, fold: 0.18, ripple: 0.15,
      chromaBleed: 0.15, displayType: 1, phosphorBloom: 0.35, geoZoom: 0.2, geoCurve: 0.25, vignette: 0.25,
    },
  },
];

export interface VcPreset {
  readonly name: (typeof VC_PRESET_NAMES)[number];
  readonly tagline: string;
  /** Full stamp: exactly VC_STAMP_KEYS. */
  readonly values: Readonly<Record<string, number>>;
}

function stamp(name: VcPreset['name'], tagline: string, set: Readonly<Record<string, number>>): VcPreset {
  for (const [k, v] of Object.entries(set)) {
    if (!VC_STAMP_KEYS.includes(k)) throw new Error(`VIRTUAL CRT preset ${name}: unknown key ${k}`);
    const p = VC_PARAM_BY_KEY.get(k)!;
    if (!(v >= p.min && v <= p.max)) throw new Error(`VIRTUAL CRT preset ${name}: ${k}=${v} out of range`);
  }
  const values = Object.fromEntries(VC_STAMP_KEYS.map((k) => [k, set[k] ?? VC_DEFAULTS[k]!]));
  return { name, tagline, values: Object.freeze(values) };
}

/** TUBESET's looks, each on TUBE with every new control at rest, then the two new ones. */
export const VC_PRESETS: readonly VcPreset[] = [
  ...TUBESET_PRESETS.map((p) => stamp(p.name, p.tagline, p.values)),
  ...NEW_DRAFTS.map((d) => stamp(d.name, d.tagline, d.set)),
];

export function vcPresetValues(slot: number): Readonly<Record<string, number>> | null {
  if (!Number.isInteger(slot)) return null;
  return VC_PRESETS[slot]?.values ?? null;
}

// ── jacks ───────────────────────────────────────────────────────────────────

/** Controls with their own CV jack (the jack id is the control key): TUBESET's twelve, then ten new. */
export const VC_CV_PARAMS = [
  'dryWet',
  'macroColor', 'macroBend', 'macroDamage', 'macroNoise', 'macroWaves',
  'macroScreen', 'macroCapture', 'macroConverge', 'macroGlass',
  'circuitBend', 'geoCurve',
  'lineTear', 'wobble', 'tint', 'solar', 'fold', 'crush', 'comb', 'ripple', 'drive', 'bias',
] as const;

// ── modulation destinations ─────────────────────────────────────────────────

/**
 * MOD slot destinations. Index `i` is option value `i + 1` on `modDest<N>`.
 * TUBESET's list in its order, then every new continuous control.
 * ⚠ APPEND-ONLY: a saved slot stores the index.
 */
export const VC_MOD_DESTINATIONS: readonly string[] = Object.freeze([
  ...TUBESET_MOD_DESTINATIONS,
  'lineTear', 'hDrift', 'wobble', 'vDrift', 'tint', 'shimmer', 'swim', 'solar', 'solarGain',
  'fold', 'comb', 'crush', 'ripple', 'drive', 'bias', 'ac', 'enhance', 'starve', 'lock',
  'grain', 'scanDepth',
]);

// ── face pages ──────────────────────────────────────────────────────────────

export interface VcPage {
  readonly id: string;
  readonly label: string;
  readonly keys: readonly string[];
  readonly clusters?: readonly { label: string; controls: readonly string[] }[];
}

const TUBESET_GROUP_KEYS = new Map(TUBESET_GROUPS.map((g) => [g.id, g.keys]));
const group = (id: string): readonly string[] => TUBESET_GROUP_KEYS.get(id as never) ?? [];

/** TUBESET's DAMAGE group splits into the receiver controls (SYNC) and the tape (TAPE). */
const RECEIVER_KEYS = ['tear', 'tearRate', 'jitter', 'jitterRate', 'leftEdge', 'vroll', 'rollSpeed', 'agcSpeed'];

/** Face pages in rack order. Every control except the hidden ones appears exactly once. */
export const VC_PAGES: readonly VcPage[] = [
  {
    id: 'live',
    label: 'LIVE',
    keys: ['preset', 'output', 'lite', 'dryWet', 'lineTear', 'wobble', 'tint', 'solar', 'fold', 'crush', 'mirrorX', 'mirrorY'],
  },
  {
    id: 'circuit',
    label: 'CIRCUIT',
    keys: ['drive', 'bias', 'ac', 'enhance', 'starve', 'lock', 'comb', 'ripple', 'solarGain', ...group('bend')],
    clusters: [
      { label: 'driver', controls: ['drive', 'bias', 'ac', 'enhance', 'starve', 'lock'] },
      { label: 'taps', controls: ['comb', 'ripple', 'solarGain'] },
      { label: 'resonator', controls: ['circuitBend', 'bendFrequencyMHz', 'bendQ', 'bendBoostDB', 'bendMotion'] },
      { label: 'gate', controls: ['bendThresholdLowIRE', 'bendThresholdHighIRE'] },
      { label: 'regen', controls: ['bendFeedback', 'bendFeedbackDelay'] },
    ],
  },
  {
    id: 'sync',
    label: 'SYNC',
    keys: ['hDrift', 'vDrift', 'shimmer', 'swim', ...RECEIVER_KEYS],
    clusters: [
      { label: 'picture', controls: ['hDrift', 'vDrift', 'shimmer', 'swim'] },
      { label: 'receiver', controls: RECEIVER_KEYS },
    ],
  },
  { id: 'color', label: 'COLOR', keys: group('color') },
  { id: 'tape', label: 'TAPE', keys: group('damage').filter((k) => !RECEIVER_KEYS.includes(k)) },
  { id: 'noise', label: 'NOISE', keys: [...group('noise'), 'grain'] },
  { id: 'waves', label: 'WAVES', keys: group('waves') },
  {
    id: 'output',
    label: 'OUTPUT',
    keys: ['rasterTier', 'outputBrightness', 'outputContrast', 'liteLines', 'scanDepth'],
  },
  {
    id: 'screen',
    label: 'SCREEN',
    keys: group('screen'),
    clusters: [
      { label: 'mask', controls: ['phosphor', 'displayType', 'maskScale'] },
      { label: 'beam', controls: ['soften', 'phosphorBloom', 'screenPulsePersistence', 'flicker', 'geoZoom'] },
      { label: 'supply', controls: ['screenPulseRefresh', 'screenPulseJitter', 'screenPulseEdge', 'tube'] },
    ],
  },
  {
    id: 'capture',
    label: 'CAPTURE',
    keys: group('capture'),
    clusters: [
      { label: 'camera', controls: ['screenPulseShutter', 'screenPulseAngle', 'screenPulseReadout', 'screenPulseRatio'] },
      { label: 'sensor', controls: ['moire', 'rainbowInterference'] },
    ],
  },
  { id: 'converge', label: 'CONVERGE', keys: group('converge') },
  { id: 'glass', label: 'GLASS', keys: group('glass') },
];

/** Label of the page a control sits on (MOD destination titles). */
export const VC_PAGE_OF: ReadonlyMap<string, string> = new Map(
  VC_PAGES.flatMap((pg) => pg.keys.map((k) => [k, pg.label] as const)),
);

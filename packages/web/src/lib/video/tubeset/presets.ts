// packages/web/src/lib/video/tubeset/presets.ts
//
// TUBESET — built-in look bank. Own-code, clean-room: every name and value here
// is our own design, reasoned from what each control does (see params.ts help).
//
// A preset is authored as overrides over INIT (the UI defaults) and published as
// a FULL stamp over every user param (TUBESET_STAMP_KEYS), so recalling one is a
// single total graph edit. Group macros stay at 0.5 ("as set") in every look.

import {
  TUBESET_DEFAULTS,
  TUBESET_PARAM_BY_KEY,
  TUBESET_PRESET_NAMES,
  TUBESET_STAMP_KEYS,
} from './params';

export interface TubesetPreset {
  readonly name: (typeof TUBESET_PRESET_NAMES)[number];
  /** One-line description for the browser / option title. */
  readonly tagline: string;
  /** Full stamp: exactly TUBESET_STAMP_KEYS. */
  readonly values: Readonly<Record<string, number>>;
}

interface Draft {
  name: (typeof TUBESET_PRESET_NAMES)[number];
  tagline: string;
  set: Readonly<Record<string, number>>;
}

const DRAFTS: readonly Draft[] = [
  {
    name: 'INIT',
    tagline: 'Clean neutral starting point',
    set: {},
  },
  {
    name: 'LATE NIGHT',
    tagline: 'Off-air movie on a living-room set',
    set: {
      bleed: 1.15, burn: 1.05, chromaBleed: 0.22, drift: 0.03,
      sparkle: 0.06, sparkleBand: 0.4, grit: 0.08, humBar: 0.12,
      phosphor: 0.45, maskScale: 0.45, soften: 0.22, phosphorBloom: 0.15, screenPulsePersistence: 0.45,
      tube: 0.2, geoCurve: 0.25, glow: 0.15, fringe: 0.12,
    },
  },
  {
    name: 'RENTAL TAPE',
    tagline: 'A worn cassette played one too many times',
    set: {
      bleed: 0.8, burn: 1.08, chromaBleed: 0.45, rgbShift: 0.04, postSharpen: 0.35, drift: 0.05,
      jitter: 0.08, tear: 0.15, dropouts: 0.3, dropoutStyle: 0, headSwitch: 0.6, ghosting: 0.12, humBar: 0.08,
      grit: 0.35, sparkle: 0.04, sparkleBand: 0.65,
      phosphor: 0.2, soften: 0.3,
    },
  },
  {
    name: 'ARCADE CAB',
    tagline: 'Low-res cabinet monitor behind a black bezel',
    set: {
      rasterTier: 0, signalClean: 0.6, bleed: 1.3, burn: 1.15,
      displayType: 2, maskScale: 0.7, phosphor: 0.7, soften: 0.15, phosphorBloom: 0.4,
      screenPulsePersistence: 0.45, fringe: 0.2, beamConvergeAngle: 300, phosphorConverge: 0.15,
      geoCurve: 0.45, glow: 0.3, transparentOutside: 0,
    },
  },
  {
    name: 'GRADE MONITOR',
    tagline: 'Calibrated studio reference tube',
    set: {
      rasterTier: 1, signalClean: 0.9, postSharpen: 0.12,
      displayType: 1, maskScale: 0.3, phosphor: 0.35, screenPulsePersistence: 0.3,
      fringe: 0.04, geoCurve: 0.08, glow: 0.05,
    },
  },
  {
    name: 'SECURITY CAM',
    tagline: 'Grey CCTV feed on a cheap monitor',
    set: {
      bleed: 0.05, burn: 1.25, postSharpen: 0.6, halation: 0.15,
      jitter: 0.04, humBar: 0.35, headSwitch: 0.15,
      sparkle: 0.1, sparkleBand: 0.7, grit: 0.4,
      displayType: 3, maskScale: 0.4, phosphor: 0.3, soften: 0.4, flicker: 0.1, tube: 0.3,
      geoCurve: 0.2,
    },
  },
  {
    name: 'CABLE SNOW',
    tagline: 'A channel the converter box can barely hold',
    set: {
      bleed: 0.7, drift: 0.15, chromaBleed: 0.3,
      jitter: 0.05, tear: 0.1, ghosting: 0.4, humBar: 0.25,
      sparkle: 0.75, sparkleBand: 0.3, grit: 0.5,
      phosphor: 0.3, soften: 0.2, geoCurve: 0.2, glow: 0.1,
    },
  },
  {
    name: 'BENT CIRCUIT',
    tagline: 'Rewired video enhancer ringing on every edge',
    set: {
      circuitBend: 0.85, bendMotion: 0.4, bendFrequencyMHz: 2.1, bendQ: 12, bendBoostDB: 36,
      bendThresholdLowIRE: 10, bendThresholdHighIRE: 120, bendFeedback: 0.05, bendFeedbackDelay: 0.3,
      bleed: 1.8, burn: 1.4, chromaBleed: 0.5, postSharpen: 0.6,
      phosphor: 0.4, glow: 0.25, geoCurve: 0.15,
    },
  },
  {
    name: 'LOST HOLD',
    tagline: 'Sync gives up and the picture rolls away',
    set: {
      vroll: 0.35, tear: 0.45, jitter: 0.12, humBar: 0.5, headSwitch: 0.3, topSpectral: 0.6,
      bleed: 1.1, drift: 0.2,
      screenPulseJitter: 0.5, phosphor: 0.3, soften: 0.15,
      geoCurve: 0.2,
    },
  },
  {
    name: 'FILMED TUBE',
    tagline: 'A camcorder pointed at a television',
    set: {
      rasterTier: 1, bleed: 1.2,
      screenPulse: 0.8, screenPulseShutter: 60, screenPulseRatio: 1.1, screenPulseReadout: 0.3,
      screenPulseAngle: 4, moire: 0.35, rainbowInterference: 0.2,
      phosphor: 0.65, maskScale: 0.6, screenPulsePersistence: 0.5,
      fringe: 0.15, geoCurve: 0.5, lensFisheye: 0.15, glow: 0.2, transparentOutside: 0,
    },
  },
  {
    name: 'WAVE PRISM',
    tagline: 'Picture folded through coloured wave bands',
    set: {
      bleed: 1.4, drift: 0.3,
      modMix: 0.7, modWaves: 36, modReact: 0.12, modLowpass: 2, modOrient: 0, modColor: 1, modDir: 0, modBlend: 1,
      phosphor: 0.25, phosphorBloom: 0.3,
      spectral: 0.45, glow: 0.35,
    },
  },
  {
    name: 'HOT PHOSPHOR',
    tagline: 'Overdriven tube glowing and smearing',
    set: {
      burn: 1.5, postGlow: 0.5, halation: 0.45,
      displayType: 3, phosphor: 0.55, phosphorBloom: 0.7, screenPulsePersistence: 0.75, screenPulseEdge: 0.5,
      fringe: 0.3, beamConvergeAngle: 300, phosphorConverge: 0.3,
      glow: 0.6, geoCurve: 0.3, outputContrast: 1.1,
    },
  },
];

function stamp(d: Draft): TubesetPreset {
  for (const k of Object.keys(d.set)) {
    if (!TUBESET_STAMP_KEYS.includes(k)) throw new Error(`TUBESET preset ${d.name}: unknown key ${k}`);
    const p = TUBESET_PARAM_BY_KEY.get(k)!;
    const v = d.set[k];
    if (!(v >= p.min && v <= p.max)) throw new Error(`TUBESET preset ${d.name}: ${k}=${v} out of range`);
  }
  const values = Object.fromEntries(TUBESET_STAMP_KEYS.map((k) => [k, d.set[k] ?? TUBESET_DEFAULTS[k]]));
  return { name: d.name, tagline: d.tagline, values: Object.freeze(values) };
}

export const TUBESET_PRESETS: readonly TubesetPreset[] = DRAFTS.map(stamp);

/** Full stamp for a slot, or null for an unknown slot. */
export function tubesetPresetValues(slot: number): Readonly<Record<string, number>> | null {
  if (!Number.isInteger(slot)) return null;
  return TUBESET_PRESETS[slot]?.values ?? null;
}

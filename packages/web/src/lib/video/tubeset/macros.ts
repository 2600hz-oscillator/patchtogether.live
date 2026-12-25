// packages/web/src/lib/video/tubeset/macros.ts
//
// TUBESET — raw graph params → resolved values the passes read as `ctx.p`.
//
// Own-code, clean-room. Pure and deterministic: no state, no clock, no random.
//
// Order of operations in `resolveParams`:
//   1. Fill missing keys with UI defaults; drop unknown keys.
//   2. Sanitise: clamp every param to its range, round + clamp discrete params.
//   3. Group macros (stateless form of the voicing model, see below).
//   4. `tube` coupling: add the tube terms into the coupled keys, clamp to 1,
//      and derive `crtVignette`.
//   5. Append fixed internal values (inert feedback, legacy pass-throughs).
//
// GROUP MACRO, STATELESS FORM. Each group has primary axes (key, neutral, lower,
// upper) and support axes (key, neutral, canonical). The group's "voicing" is
// read from the detail values themselves: voice = signed, normalised distance
// from neutral, m = max |voice|. The macro knob u (0..1) maps to an intensity I:
//   voiced group (m > 0):  u ≤ ½ → I = m·2u ;  u > ½ → I = m + (1 − m)(2u − 1)
//   dormant group (m = 0): u ≤ ½ → I = 0    ;  u > ½ → I = 2u − 1, canonical voicing
// and each primary axis is re-placed at clamp(I·voice/m) (or I·canonical).
// u = ½ is therefore exactly "as set" (identity), u = 0 returns the group to
// neutral, u = 1 drives the strongest axis to its bound. In the dormant case the
// continuous support axes are interpolated from their current value toward their
// canonical value by I; discrete support axes are left alone.

import type { TubesetResolved } from './types';
import { TUBESET_DEFAULTS, TUBESET_MACRO_KEYS, TUBESET_PARAMS, type TubesetGroupId } from './params';

type MacroGroup = Exclude<TubesetGroupId, 'master'>;

export interface PrimaryAxis {
  readonly key: string;
  readonly neutral: number;
  readonly lower: number;
  readonly upper: number;
  /** Voice used when the whole group sits at neutral (our own voicing). */
  readonly canonical: number;
}

export interface SupportAxis {
  readonly key: string;
  readonly neutral: number;
  readonly canonical: number;
}

export interface MacroGroupDef {
  readonly primary: readonly PrimaryAxis[];
  readonly support: readonly SupportAxis[];
}

const ax = (key: string, canonical: number, neutral = 0, lower = 0, upper = 1): PrimaryAxis => ({
  key,
  neutral,
  lower,
  upper,
  canonical,
});
const sup = (key: string, neutral: number, canonical = neutral): SupportAxis => ({ key, neutral, canonical });

/** Axis tables per 50-host-params §2.1. Canonical voicings are our own (the
 *  reference leaves them UNCERTAIN); each group's largest canonical voice is 1. */
export const TUBESET_MACRO_GROUPS: Readonly<Record<MacroGroup, MacroGroupDef>> = {
  color: {
    primary: [
      ax('bleed', 0.25, 1, 0, 2.5),
      ax('drift', 0.08, 0, 0, 1.2),
      ax('burn', 0.2, 1, 0.4, 2),
      ax('signalClean', 0),
      ax('chromaBleed', 1),
      ax('rgbShift', 0.12),
      ax('postSharpen', 0.45),
    ],
    support: [],
  },
  bend: {
    primary: [ax('circuitBend', 1)],
    support: [
      sup('bendMotion', 0, 0.15),
      sup('bendFrequencyMHz', 0.914),
      sup('bendQ', 5, 7),
      sup('bendBoostDB', 24),
      sup('bendThresholdLowIRE', 18),
      sup('bendThresholdHighIRE', 160),
      sup('bendFeedback', 0.009),
      sup('bendFeedbackDelay', 0),
    ],
  },
  damage: {
    primary: [
      ax('jitter', 0.3),
      ax('tear', 0.45),
      ax('vroll', 0),
      ax('exposureFlash', 0),
      ax('dropouts', 0.6),
      ax('humBar', 0.5),
      ax('ghosting', 0.25),
      ax('headSwitch', 1),
      ax('leftEdge', 0),
    ],
    support: [sup('dropoutStyle', 0)],
  },
  noise: {
    primary: [ax('sparkle', 1), ax('grit', 0.6), ax('analogSnow', 0), ax('rfNoise', 0)],
    support: [sup('sparkleBand', 0.5)],
  },
  waves: {
    primary: [ax('modMix', 1)],
    support: [
      sup('modWaves', 50, 72),
      sup('modReact', 0, 0.08),
      sup('modLowpass', 3),
      sup('modOrient', 1),
      sup('modColor', 1),
      sup('modDir', 0),
      sup('modBlend', 2),
    ],
  },
  screen: {
    primary: [
      ax('tube', 0.5),
      ax('screenPulsePersistence', 0, 0.35, 0, 1),
      ax('screenPulseJitter', 0),
      ax('screenPulseEdge', 0, 0.25, 0, 1),
      ax('soften', 0.3),
      ax('geoZoom', 0.15),
      ax('phosphor', 1),
      ax('phosphorBloom', 0.35),
      ax('flicker', 0),
    ],
    support: [sup('screenPulseRefresh', 59.94)],
  },
  capture: {
    primary: [ax('screenPulse', 1), ax('moire', 0.35), ax('rainbowInterference', 0.25)],
    support: [
      sup('screenPulseShutter', 48, 96),
      sup('screenPulseAngle', 0),
      sup('screenPulseReadout', 0),
      sup('screenPulseRatio', 1),
    ],
  },
  converge: {
    primary: [ax('fringe', 1), ax('phosphorConverge', 0.6), ax('convergeShift', 0)],
    support: [sup('beamConvergeAngle', 333.4349)],
  },
  glass: {
    primary: [
      ax('glow', 0.5),
      ax('spectral', 0.3),
      ax('geoCurve', 1),
      ax('geoStretch', 0, 0, -1, 1),
      ax('lensFisheye', 0, 0, -1, 2),
      ax('vignette', 0),
    ],
    support: [sup('transparentOutside', 1), sup('extendEdges', 0)],
  },
};

/** tube coupling: key → coefficient on tubeT = min(tube, 1); result clamped to 1. */
export const TUBE_COUPLING: Readonly<Record<string, number>> = {
  phosphor: 1,
  geoCurve: 0.55,
  moire: 0.5,
  jitter: 0.12,
  fringe: 0.35,
  flicker: 0.2,
  phosphorBloom: 0.32,
};
/** crtVignette = min(TUBE_VIGNETTE · tubeT + vignette, 1): Character's share plus the GLASS knob. */
export const TUBE_VIGNETTE = 0.7;

/** Fixed values appended to every resolved set. Not user params. */
export const TUBESET_INTERNAL: Readonly<Record<string, number>> = {
  // Frame feedback is inert in the reference: mix forced 0, so the pass is skipped.
  feedbackMix: 0,
  fbZoom: 1,
  fbRotate: 0,
  fbHue: 0,
  fbTrails: 0.94,
  // Legacy capture speed, superseded by the physical beat; pass-through only.
  screenPulseSpeed: 0.35,
};

const SPEC = new Map(TUBESET_PARAMS.map((p) => [p.key, p]));
const MACRO_EPS = 1e-9;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function toVoice(v: number, a: PrimaryAxis): number {
  if (v >= a.neutral) return a.upper === a.neutral ? 0 : (v - a.neutral) / (a.upper - a.neutral);
  return a.neutral === a.lower ? 0 : (v - a.neutral) / (a.neutral - a.lower);
}

function fromVoice(voice: number, a: PrimaryAxis): number {
  const v = clamp(voice, -1, 1);
  return v >= 0 ? a.neutral + v * (a.upper - a.neutral) : a.neutral + v * (a.neutral - a.lower);
}

/** Apply one group's macro in place on sanitised values. Exported for tests. */
export function applyGroupMacro(vals: Record<string, number>, group: MacroGroup, u: number): void {
  const g = TUBESET_MACRO_GROUPS[group];
  const knob = clamp(Number.isFinite(u) ? u : 0.5, 0, 1);
  if (knob === 0.5) return; // exactly "as set"
  const voices = g.primary.map((a) => toVoice(vals[a.key], a));
  const m = voices.reduce((acc, v) => Math.max(acc, Math.abs(v)), 0);

  if (m >= MACRO_EPS) {
    const I = knob <= 0.5 ? m * 2 * knob : m + (1 - m) * (2 * knob - 1);
    g.primary.forEach((a, i) => {
      vals[a.key] = fromVoice((I * voices[i]) / m, a);
    });
    return;
  }

  // Dormant: the lower half has nothing to fade; the upper half dials in the canonical look.
  if (knob <= 0.5) return;
  const I = 2 * knob - 1;
  for (const a of g.primary) vals[a.key] = fromVoice(I * a.canonical, a);
  for (const s of g.support) {
    if (SPEC.get(s.key)?.curve === 'discrete') continue;
    vals[s.key] = vals[s.key] + (s.canonical - vals[s.key]) * I;
  }
}

/** Clamp to range; round discrete params. Non-finite → default. */
function sanitise(key: string, v: number): number {
  const p = SPEC.get(key);
  if (!p) return v;
  const x = Number.isFinite(v) ? v : p.defaultValue;
  const c = clamp(x, p.min, p.max);
  return p.curve === 'discrete' ? clamp(Math.round(c), p.min, p.max) : c;
}

/**
 * Raw graph params → resolved values for `ctx.p`.
 *
 * Output keys: every TUBESET_PARAMS key (macro keys reported as 0.5 = applied),
 * `crtVignette` (tube share + the user `vignette`), and TUBESET_INTERNAL. The seven TUBE_COUPLING keys already
 * contain their tube terms — pass builders must not add them again.
 */
export function resolveParams(raw: Readonly<Record<string, number>>): TubesetResolved {
  const vals: Record<string, number> = {};
  for (const p of TUBESET_PARAMS) {
    let v = raw[p.key];
    // Legacy quality flag, honoured only when rasterTier is absent.
    if (p.key === 'rasterTier' && v === undefined && raw.rasterSource !== undefined) {
      v = raw.rasterSource > 0.5 ? 2 : 0;
    }
    vals[p.key] = sanitise(p.key, v === undefined ? TUBESET_DEFAULTS[p.key] : v);
  }

  for (const group of Object.keys(TUBESET_MACRO_GROUPS) as MacroGroup[]) {
    const mk = TUBESET_MACRO_KEYS[group];
    applyGroupMacro(vals, group, vals[mk]);
    vals[mk] = 0.5;
  }

  const tubeT = Math.min(vals.tube, 1);
  for (const [k, coef] of Object.entries(TUBE_COUPLING)) {
    vals[k] = Math.min(vals[k] + coef * tubeT, 1);
  }
  vals.crtVignette = Math.min(TUBE_VIGNETTE * tubeT + vals.vignette, 1);

  return Object.freeze({ ...vals, ...TUBESET_INTERNAL });
}

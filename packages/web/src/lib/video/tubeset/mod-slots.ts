// packages/web/src/lib/video/tubeset/mod-slots.ts
//
// TUBESET — ASSIGNABLE MOD SLOTS (owner ruling: slots, not one jack per control).
//
// Eight CV jacks, MOD 1..8. Each jack writes a hidden `modIn<N>`; each slot has
// a user-set DESTINATION (`modDest<N>`, an index into TUBESET_MOD_DESTINATIONS,
// 0 = OFF), a bipolar DEPTH (`modDepth<N>`, −1..+1) and a SLEW (`modSmooth<N>`,
// ms). Per frame the factory slews each slot's CV, then `applyModSlots` adds
// `depth · cv` to the destination in the param's NORMALISED (curved) domain —
// i.e. `depth · cv · (max − min)` of the knob's travel — and clamps. It runs on
// the raw params BEFORE `resolveParams`, so group macros, coupling and the
// preset model all still see an ordinary param record.
//
// BRIDGE SEMANTICS (why the MOD jacks declare NO `cvScale`): the cv → video
// bridge (cv-bridge-map.ts) branches on the hint. With a `cvScale` it maps the
// sample across the target param's range centred on the stored knob, runs the
// idle/active detector and yields to clip automation when the source parks —
// right for a knob, wrong for a slot input, whose stored "knob" is meaningless
// and whose value must be the source itself every frame. With no hint the
// bridge passes the RAW sample straight through on every tick (the gate arm),
// so `modIn<N>` holds exactly the cable's value: −1..+1 from a bipolar LFO,
// 0..1 from a unipolar envelope. We clamp to ±1 here. On unpatch the engine
// restores the param's base (its default, 0), so a removed cable stops
// modulating at once.
//
// THE DESTINATION LIST IS FROZEN AND APPEND-ONLY. A saved rack stores the
// INDEX, so reordering or deleting an entry silently re-routes every saved
// patch. `mod-slots.test.ts` pins the current list as a prefix; new params go
// on the END.

import type { NoUserControlParam, ParamDef, ParamOption, PortDef } from '$lib/graph/types';
import { TUBESET_PARAM_BY_KEY, type TubesetParamSpec } from './params';

export const TUBESET_MOD_SLOT_COUNT = 8;

/** Slot numbers 1..8, in jack order. */
export const TUBESET_MOD_SLOTS: readonly number[] = Array.from({ length: TUBESET_MOD_SLOT_COUNT }, (_, i) => i + 1);

/**
 * Modulation destinations, by param key. Index `i` here is option value `i + 1`
 * on `modDest<N>` (0 = OFF). ⚠ APPEND-ONLY — see the header.
 */
export const TUBESET_MOD_DESTINATIONS: readonly string[] = Object.freeze([
  // MASTER
  'dryWet', 'outputBrightness', 'outputContrast',
  // COLOR
  'macroColor', 'chromaBleed', 'bleed', 'burn', 'signalClean', 'drift', 'rgbShift', 'postSharpen', 'postGlow', 'halation',
  // BEND
  'macroBend', 'circuitBend', 'bendFrequencyMHz', 'bendQ', 'bendBoostDB', 'bendMotion',
  'bendThresholdLowIRE', 'bendThresholdHighIRE', 'bendFeedback', 'bendFeedbackDelay',
  // DAMAGE
  'macroDamage', 'tear', 'jitter', 'vroll', 'dropouts', 'headSwitch', 'humBar', 'ghosting', 'exposureFlash', 'topSpectral',
  // NOISE
  'macroNoise', 'sparkle', 'grit', 'sparkleBand',
  // WAVES
  'macroWaves', 'modMix', 'modWaves', 'modReact', 'modLowpass',
  // SCREEN
  'macroScreen', 'phosphor', 'maskScale', 'soften', 'phosphorBloom', 'screenPulsePersistence', 'flicker', 'geoZoom',
  'screenPulseRefresh', 'screenPulseJitter', 'screenPulseEdge', 'tube',
  // CAPTURE
  'macroCapture', 'screenPulse', 'screenPulseShutter', 'screenPulseAngle', 'screenPulseReadout', 'screenPulseRatio',
  'moire', 'rainbowInterference',
  // CONVERGE
  'macroConverge', 'fringe', 'beamConvergeAngle', 'phosphorConverge',
  // GLASS
  'macroGlass', 'geoCurve', 'glow', 'spectral', 'lensFisheye', 'geoStretch',
  // GRANULAR SUB-CONTROLS (appended)
  'rgbShiftAngle', 'postGlowSpread', 'halationRadius', 'halationTint', 'glowThreshold',
  'tearRate', 'jitterRate', 'leftEdge', 'rollSpeed', 'agcSpeed', 'dropoutLength', 'dropoutRate',
  'headSwitchHeight', 'humSpeed', 'humBands', 'ghostDelay', 'flashRate',
  'gritSize', 'rfNoise', 'analogSnow', 'analogSnowSize', 'analogSnowPool', 'snowFloor',
  'modSpeed', 'softenRadius', 'scanBlend', 'phosphorBloomRadius', 'flickerSpeed',
  'screenPulseSoft', 'moireBeat', 'moireSpeed', 'rainbowStripes', 'rainbowSpeed',
  'convergeShift', 'glowCore', 'glowTail', 'spectralSpread', 'vignette', 'vignetteSize',
]);

/** Params that can never be a destination even though they are continuous. */
const NEVER_DESTINATION = new Set(['freeze']);

/** Is this param a legal modulation destination? Continuous, user-facing, not a mod param. */
export function isModEligible(p: Pick<TubesetParamSpec, 'key' | 'curve'>): boolean {
  return p.curve !== 'discrete' && !NEVER_DESTINATION.has(p.key) && !isModParamKey(p.key);
}

const MOD_KEY_RE = /^mod(In|Dest|Depth|Smooth)[1-9]\d*$/;
/** True for the slot params themselves (`modIn3`, `modDest1`…), never for the WAVES `mod*` effect params. */
export function isModParamKey(key: string): boolean {
  return MOD_KEY_RE.test(key);
}

export const modInKey = (n: number): string => `modIn${n}`;
export const modDestKey = (n: number): string => `modDest${n}`;
export const modDepthKey = (n: number): string => `modDepth${n}`;
export const modSmoothKey = (n: number): string => `modSmooth${n}`;
export const modPortId = (n: number): string => `mod${n}`;

/** Destination key for a stored `modDest` value, or null for OFF / out-of-list / non-finite. */
export function modDestinationKey(v: number | undefined): string | null {
  if (v === undefined || !Number.isFinite(v)) return null;
  const idx = Math.round(v);
  if (idx < 1 || idx > TUBESET_MOD_DESTINATIONS.length) return null;
  return TUBESET_MOD_DESTINATIONS[idx - 1] ?? null;
}

const GROUP_LABEL: Readonly<Record<string, string>> = {
  master: 'MASTER', color: 'COLOR', bend: 'BEND', damage: 'DAMAGE', noise: 'NOISE',
  waves: 'WAVES', screen: 'SCREEN', capture: 'CAPTURE', converge: 'CONVERGE', glass: 'GLASS',
};

const DEST_OPTIONS: readonly ParamOption[] = [
  { value: 0, label: 'OFF', title: 'Slot does nothing' },
  ...TUBESET_MOD_DESTINATIONS.map((key, i) => {
    const p = TUBESET_PARAM_BY_KEY.get(key);
    const group = p ? (GROUP_LABEL[p.group] ?? p.group.toUpperCase()) : '';
    return { value: i + 1, label: p ? p.label : key, title: p ? `${group} · ${p.label}` : key };
  }),
];

// ── param defs ─────────────────────────────────────────────────────────────

export const MOD_SMOOTH_MAX_MS = 2000;

/** Slot params, slot by slot: modIn (hidden), modDest, modDepth, modSmooth. */
export const TUBESET_MOD_PARAM_DEFS: readonly ParamDef[] = TUBESET_MOD_SLOTS.flatMap((n): ParamDef[] => [
  { id: modInKey(n), label: `Mod ${n} In`, defaultValue: 0, min: -1, max: 1, curve: 'linear' },
  {
    id: modDestKey(n), label: `Mod ${n} Dest`, defaultValue: 0, min: 0, max: TUBESET_MOD_DESTINATIONS.length,
    curve: 'discrete', options: DEST_OPTIONS,
  },
  {
    id: modDepthKey(n), label: `Mod ${n} Depth`, defaultValue: 0, min: -1, max: 1, curve: 'linear',
    landmarks: [{ value: -1, label: '−' }, { value: 0, label: 'off' }, { value: 1, label: '+' }],
  },
  { id: modSmoothKey(n), label: `Mod ${n} Slew`, defaultValue: 0, min: 0, max: MOD_SMOOTH_MAX_MS, curve: 'exp', units: 'ms' },
]);

export const TUBESET_MOD_DEFAULTS: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries(TUBESET_MOD_PARAM_DEFS.map((p) => [p.id, p.defaultValue])),
);

/** User-facing slot params (face order), slot by slot. */
export const TUBESET_MOD_FACE_KEYS: readonly string[] = TUBESET_MOD_SLOTS.flatMap((n) => [
  modDestKey(n), modDepthKey(n), modSmoothKey(n),
]);

/** MOD 1..8 jacks: raw passthrough (no cvScale — see header) into modIn<N>. */
export const TUBESET_MOD_INPUTS: readonly PortDef[] = TUBESET_MOD_SLOTS.map((n) => ({
  id: modPortId(n),
  type: 'cv',
  label: `MOD ${n}`,
  paramTarget: modInKey(n),
}));

export const TUBESET_MOD_NO_USER_CONTROL: readonly NoUserControlParam[] = TUBESET_MOD_SLOTS.map((n) => ({
  param: modInKey(n),
  writer: 'cv-port',
  why: `Raw value of the MOD ${n} jack, written every frame by the cv bridge (no cvScale, so the cable's own −1..+1 arrives untouched). The player routes it with Mod ${n} Dest and scales it with Mod ${n} Depth; there is no knob for the input itself.`,
}));

// ── the math ───────────────────────────────────────────────────────────────

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Value → 0..1 knob travel under the param's curve (mirrors knob-conic-model). */
export function toNorm(v: number, p: Pick<ParamDef, 'min' | 'max' | 'curve'>): number {
  const { min, max } = p;
  if (max === min) return 0;
  const c = clamp(v, min, max);
  if (p.curve === 'log' && min > 0 && max > 0) return Math.log(c / min) / Math.log(max / min);
  const f = (c - min) / (max - min);
  return p.curve === 'exp' ? f * f : f;
}

/** 0..1 knob travel → value under the param's curve. */
export function fromNorm(f: number, p: Pick<ParamDef, 'min' | 'max' | 'curve'>): number {
  const { min, max } = p;
  const n = clamp(f, 0, 1);
  if (p.curve === 'log' && min > 0 && max > 0) return min * Math.pow(max / min, n);
  if (p.curve === 'exp') return min + Math.sqrt(n) * (max - min);
  return min + n * (max - min);
}

/** Any slot routed AND non-zero depth? (Cheap per-frame early-out.) */
export function modSlotsActive(raw: Readonly<Record<string, number>>): boolean {
  for (const n of TUBESET_MOD_SLOTS) {
    if ((raw[modDepthKey(n)] ?? 0) !== 0 && modDestinationKey(raw[modDestKey(n)]) !== null) return true;
  }
  return false;
}

/**
 * Apply every slot to a raw param record. `modValues[n − 1]` is slot n's CV
 * (already slewed; clamped to ±1 here). Slots sharing a destination SUM in the
 * normalised domain before one clamp. A destination that is not an eligible
 * param (an enum, an unknown key) is skipped, never written. Pure: returns a
 * new record, or `raw` itself when nothing applies.
 */
export function applyModSlots(
  raw: Readonly<Record<string, number>>,
  modValues: readonly number[],
): Readonly<Record<string, number>> {
  let offsets: Map<string, number> | null = null;
  for (const n of TUBESET_MOD_SLOTS) {
    const depth = clamp(raw[modDepthKey(n)] ?? 0, -1, 1);
    const cvRaw = modValues[n - 1] ?? 0;
    const cv = Number.isFinite(cvRaw) ? clamp(cvRaw, -1, 1) : 0;
    if (depth === 0 || cv === 0 || !Number.isFinite(depth)) continue;
    const key = modDestinationKey(raw[modDestKey(n)]);
    if (key === null) continue;
    const spec = TUBESET_PARAM_BY_KEY.get(key);
    if (!spec || !isModEligible(spec)) continue;
    offsets ??= new Map();
    offsets.set(key, (offsets.get(key) ?? 0) + depth * cv);
  }
  if (!offsets) return raw;
  const out: Record<string, number> = { ...raw };
  for (const [key, off] of offsets) {
    const spec = TUBESET_PARAM_BY_KEY.get(key)!;
    const base = raw[key] ?? spec.defaultValue;
    out[key] = fromNorm(toNorm(base, spec) + off, spec);
  }
  return out;
}

/**
 * Per-slot one-pole slew on the incoming CV. `smoothMs` is the time constant
 * (0 = none: the output IS the input). Driven by the module's own `dt`, so a
 * frozen clock (dt = 0) holds the slewed value.
 */
export class ModSlew {
  readonly values: number[] = new Array<number>(TUBESET_MOD_SLOT_COUNT).fill(0);

  /** Advance every slot by `dt` seconds toward its target. Returns true when any slot is still moving. */
  step(raw: Readonly<Record<string, number>>, dt: number): boolean {
    let moving = false;
    for (const n of TUBESET_MOD_SLOTS) {
      const i = n - 1;
      const t = raw[modInKey(n)] ?? 0;
      const target = Number.isFinite(t) ? clamp(t, -1, 1) : 0;
      const ms = raw[modSmoothKey(n)] ?? 0;
      const cur = this.values[i]!;
      if (!(ms > 0)) {
        this.values[i] = target;
        continue;
      }
      const a = 1 - Math.exp(-Math.max(0, dt) / (ms / 1000));
      let next = cur + (target - cur) * a;
      if (Math.abs(target - next) < 1e-4) next = target;
      this.values[i] = next;
      if (next !== target) moving = true;
    }
    return moving;
  }
}

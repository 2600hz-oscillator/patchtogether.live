import { describe, expect, it } from 'vitest';
import { TUBESET_DEFAULTS, TUBESET_PARAMS, TUBESET_PARAM_BY_KEY } from './params';
import {
  ModSlew,
  TUBESET_MOD_DEFAULTS,
  TUBESET_MOD_DESTINATIONS,
  TUBESET_MOD_INPUTS,
  TUBESET_MOD_PARAM_DEFS,
  TUBESET_MOD_SLOT_COUNT,
  applyModSlots,
  fromNorm,
  isModEligible,
  isModParamKey,
  modDestinationKey,
  toNorm,
} from './mod-slots';

const base = (): Record<string, number> => ({ ...TUBESET_DEFAULTS, ...TUBESET_MOD_DEFAULTS });
const destIdx = (key: string): number => TUBESET_MOD_DESTINATIONS.indexOf(key) + 1;
const cvs = (...v: number[]): number[] => Array.from({ length: TUBESET_MOD_SLOT_COUNT }, (_, i) => v[i] ?? 0);

describe('TUBESET mod slots — destination list', () => {
  // ⚠ APPEND-ONLY. A saved rack stores the INDEX into this list, so this pin
  // may only ever grow at the END. Never edit an entry or its position here —
  // add new destinations after the last one, in mod-slots.ts AND here.
  const PINNED_PREFIX = [
    'dryWet', 'outputBrightness', 'outputContrast',
    'macroColor', 'chromaBleed', 'bleed', 'burn', 'signalClean', 'drift', 'rgbShift', 'postSharpen', 'postGlow', 'halation',
    'macroBend', 'circuitBend', 'bendFrequencyMHz', 'bendQ', 'bendBoostDB', 'bendMotion',
    'bendThresholdLowIRE', 'bendThresholdHighIRE', 'bendFeedback', 'bendFeedbackDelay',
    'macroDamage', 'tear', 'jitter', 'vroll', 'dropouts', 'headSwitch', 'humBar', 'ghosting', 'exposureFlash', 'topSpectral',
    'macroNoise', 'sparkle', 'grit', 'sparkleBand',
    'macroWaves', 'modMix', 'modWaves', 'modReact', 'modLowpass',
    'macroScreen', 'phosphor', 'maskScale', 'soften', 'phosphorBloom', 'screenPulsePersistence', 'flicker', 'geoZoom',
    'screenPulseRefresh', 'screenPulseJitter', 'screenPulseEdge', 'tube',
    'macroCapture', 'screenPulse', 'screenPulseShutter', 'screenPulseAngle', 'screenPulseReadout', 'screenPulseRatio',
    'moire', 'rainbowInterference',
    'macroConverge', 'fringe', 'beamConvergeAngle', 'phosphorConverge',
    'macroGlass', 'geoCurve', 'glow', 'spectral', 'lensFisheye', 'geoStretch',
    // GRANULAR SUB-CONTROLS (appended)
    'rgbShiftAngle', 'postGlowSpread', 'halationRadius', 'halationTint', 'glowThreshold',
    'tearRate', 'jitterRate', 'leftEdge', 'rollSpeed', 'agcSpeed', 'dropoutLength', 'dropoutRate',
    'headSwitchHeight', 'humSpeed', 'humBands', 'ghostDelay', 'flashRate',
    'gritSize', 'rfNoise', 'analogSnow', 'analogSnowSize', 'analogSnowPool', 'snowFloor',
    'modSpeed', 'softenRadius', 'scanBlend', 'phosphorBloomRadius', 'flickerSpeed',
    'screenPulseSoft', 'moireBeat', 'moireSpeed', 'rainbowStripes', 'rainbowSpeed',
    'convergeShift', 'glowCore', 'glowTail', 'spectralSpread', 'vignette', 'vignetteSize',
  ];

  it('is append-only: the pinned prefix is unchanged', () => {
    expect(TUBESET_MOD_DESTINATIONS.slice(0, PINNED_PREFIX.length)).toEqual(PINNED_PREFIX);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(TUBESET_MOD_DESTINATIONS)).toBe(true);
  });

  it('holds unique, eligible params only (no enums, preset, freeze or mod params)', () => {
    expect(new Set(TUBESET_MOD_DESTINATIONS).size).toBe(TUBESET_MOD_DESTINATIONS.length);
    for (const key of TUBESET_MOD_DESTINATIONS) {
      const p = TUBESET_PARAM_BY_KEY.get(key);
      expect(p, `${key} is a TUBESET param`).toBeDefined();
      expect(isModEligible(p!), `${key} eligible`).toBe(true);
    }
  });

  it('covers every eligible param in TUBESET_PARAMS (append new ones to the END)', () => {
    const missing = TUBESET_PARAMS.filter((p) => isModEligible(p) && !TUBESET_MOD_DESTINATIONS.includes(p.key)).map((p) => p.key);
    expect(missing).toEqual([]);
  });

  it('every modDest param offers OFF plus every destination, by index', () => {
    for (const d of TUBESET_MOD_PARAM_DEFS.filter((p) => p.id.startsWith('modDest'))) {
      expect(d.curve).toBe('discrete');
      expect(d.max).toBe(TUBESET_MOD_DESTINATIONS.length);
      expect(d.options?.map((o) => o.value)).toEqual(Array.from({ length: TUBESET_MOD_DESTINATIONS.length + 1 }, (_, i) => i));
      expect(d.options?.[0]?.label).toBe('OFF');
    }
  });

  it('isModParamKey names slot params, never the WAVES mod* effect params', () => {
    expect(isModParamKey('modIn1')).toBe(true);
    expect(isModParamKey('modDepth8')).toBe(true);
    for (const k of ['modMix', 'modWaves', 'modReact', 'modLowpass', 'modOrient', 'modColor', 'modDir', 'modBlend']) {
      expect(isModParamKey(k), k).toBe(false);
    }
  });

  it('MOD jacks are raw passthrough (no cvScale) into modIn<N>', () => {
    expect(TUBESET_MOD_INPUTS).toHaveLength(TUBESET_MOD_SLOT_COUNT);
    TUBESET_MOD_INPUTS.forEach((p, i) => {
      expect(p.paramTarget).toBe(`modIn${i + 1}`);
      expect(p.cvScale).toBeUndefined();
    });
  });
});

describe('TUBESET mod slots — applyModSlots', () => {
  it('OFF / zero depth / zero cv leave the record untouched (same object)', () => {
    const r = base();
    expect(applyModSlots(r, cvs(1, 1, 1))).toBe(r);
    r.modDest1 = destIdx('geoCurve');
    expect(applyModSlots(r, cvs(1))).toBe(r); // depth 0
    r.modDepth1 = 1;
    expect(applyModSlots(r, cvs(0))).toBe(r); // cv 0
    r.modDest1 = 0;
    expect(applyModSlots(r, cvs(1))).toBe(r); // OFF
  });

  it('adds depth·cv·(max−min) on a linear param and clamps', () => {
    const r = base();
    r.modDest1 = destIdx('bleed'); // 0..2.5, default 1
    r.modDepth1 = 0.2;
    expect(applyModSlots(r, cvs(1)).bleed).toBeCloseTo(1 + 0.2 * 2.5, 9);
    expect(applyModSlots(r, cvs(-1)).bleed).toBeCloseTo(1 - 0.5, 9);
    r.modDepth1 = 1;
    expect(applyModSlots(r, cvs(1)).bleed).toBe(2.5);
    expect(applyModSlots(r, cvs(-1)).bleed).toBe(0);
    // out-of-range cv clamps to ±1
    r.modDepth1 = 0.2;
    expect(applyModSlots(r, cvs(5)).bleed).toBeCloseTo(1.5, 9);
  });

  it('slots on one destination SUM before the clamp', () => {
    const r = base();
    r.modDest1 = destIdx('geoCurve');
    r.modDest2 = destIdx('geoCurve');
    r.modDepth1 = 0.3;
    r.modDepth2 = 0.2;
    expect(applyModSlots(r, cvs(1, 1)).geoCurve).toBeCloseTo(0.5, 9);
    expect(applyModSlots(r, cvs(1, -1)).geoCurve).toBeCloseTo(0.1, 9);
    r.modDepth2 = 0.9;
    expect(applyModSlots(r, cvs(1, 1)).geoCurve).toBe(1);
  });

  it('modulates a log param in its curved (knob-travel) domain', () => {
    const r = base();
    const p = TUBESET_PARAM_BY_KEY.get('bendQ')!; // log 0.25..30
    r.modDest1 = destIdx('bendQ');
    r.modDepth1 = 0.2;
    const out = applyModSlots(r, cvs(1)).bendQ!;
    expect(toNorm(out, p)).toBeCloseTo(toNorm(5, p) + 0.2, 9);
    // multiplicative in value space, not +0.2·span
    expect(out).toBeCloseTo(5 * Math.pow(30 / 0.25, 0.2), 6);
  });

  it('toNorm/fromNorm round-trip for every curve', () => {
    for (const curve of ['linear', 'log', 'exp'] as const) {
      const p = { min: 0.5, max: 40, curve };
      for (const v of [0.5, 1, 7, 39.9, 40]) expect(fromNorm(toNorm(v, p), p)).toBeCloseTo(v, 9);
    }
  });

  it('is enum-safe: an index outside the list, a fraction or NaN never writes', () => {
    const r = base();
    r.modDepth1 = 1;
    for (const bad of [TUBESET_MOD_DESTINATIONS.length + 1, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
      r.modDest1 = bad;
      expect(applyModSlots(r, cvs(1)), String(bad)).toBe(r);
    }
    expect(modDestinationKey(0.6)).toBe(TUBESET_MOD_DESTINATIONS[0]);
    // discrete params are never in reach, whatever the index
    for (const p of TUBESET_PARAMS.filter((q) => q.curve === 'discrete')) {
      expect(TUBESET_MOD_DESTINATIONS.includes(p.key), p.key).toBe(false);
    }
  });

  it('touches nothing but its destinations', () => {
    const r = base();
    r.modDest3 = destIdx('tear');
    r.modDepth3 = 0.5;
    const out = applyModSlots(r, cvs(0, 0, 1));
    for (const k of Object.keys(r)) if (k !== 'tear') expect(out[k], k).toBe(r[k]);
    expect(out.tear).toBeCloseTo(0.5, 9);
  });
});

describe('TUBESET mod slots — ModSlew', () => {
  it('passes straight through at 0 ms', () => {
    const s = new ModSlew();
    const r = base();
    r.modIn1 = 0.7;
    expect(s.step(r, 0)).toBe(false);
    expect(s.values[0]).toBe(0.7);
  });

  it('approaches the target with a one-pole and holds at dt = 0', () => {
    const s = new ModSlew();
    const r = base();
    r.modIn2 = 1;
    r.modSmooth2 = 100;
    expect(s.step(r, 0)).toBe(true);
    expect(s.values[1]).toBe(0);
    s.step(r, 0.1);
    expect(s.values[1]).toBeCloseTo(1 - Math.exp(-1), 6);
    for (let i = 0; i < 200; i++) s.step(r, 0.016);
    expect(s.values[1]).toBe(1);
    expect(s.step(r, 0.016)).toBe(false);
  });
});

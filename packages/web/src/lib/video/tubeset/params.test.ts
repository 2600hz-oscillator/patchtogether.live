import { describe, expect, it } from 'vitest';
import {
  TUBESET_DEFAULTS,
  TUBESET_GROUPS,
  TUBESET_MACRO_KEYS,
  TUBESET_NO_USER_CONTROL,
  TUBESET_PARAMS,
  TUBESET_PARAM_DEFS,
  TUBESET_PRESET_NAMES,
  TUBESET_STAMP_KEYS,
} from './params';
import { TUBESET_INTERNAL, TUBESET_MACRO_GROUPS, TUBE_COUPLING, resolveParams } from './macros';
import { TUBESET_PRESETS, tubesetPresetValues } from './presets';

const KEYS = TUBESET_PARAMS.map((p) => p.key);

/** Keys the pass builders read; must stay exactly these (50-host-params §1). */
const SPEC_KEYS = [
  'burn', 'bleed', 'postSharpen', 'postGlow', 'halation', 'signalClean', 'drift', 'chromaBleed', 'rgbShift',
  'circuitBend', 'bendMotion', 'bendFrequencyMHz', 'bendQ', 'bendBoostDB', 'bendThresholdLowIRE',
  'bendThresholdHighIRE', 'bendFeedback', 'bendFeedbackDelay',
  'jitter', 'tear', 'vroll', 'dropouts', 'dropoutStyle', 'ghosting', 'exposureFlash', 'humBar', 'headSwitch', 'topSpectral',
  'sparkle', 'sparkleBand', 'grit',
  'modMix', 'modWaves', 'modReact', 'modLowpass', 'modOrient', 'modColor', 'modDir', 'modBlend',
  'screenPulse', 'screenPulseShutter', 'screenPulseRatio', 'moire', 'rainbowInterference', 'screenPulseAngle', 'screenPulseReadout',
  'displayType', 'maskScale', 'phosphor', 'screenPulseRefresh', 'screenPulsePersistence', 'screenPulseJitter',
  'screenPulseEdge', 'flicker', 'soften', 'phosphorBloom', 'geoZoom',
  'fringe', 'beamConvergeAngle', 'phosphorConverge',
  'glow', 'spectral', 'geoCurve', 'geoStretch', 'lensFisheye', 'transparentOutside', 'extendEdges',
  'dryWet', 'outputBrightness', 'outputContrast', 'rasterTier', 'tube',
];

describe('TUBESET params', () => {
  it('keys are unique and id === key', () => {
    expect(new Set(KEYS).size).toBe(KEYS.length);
    for (const p of TUBESET_PARAMS) expect(p.id).toBe(p.key);
  });

  it('contains every spec key, the macros, preset and freeze', () => {
    for (const k of SPEC_KEYS) expect(KEYS).toContain(k);
    for (const k of Object.values(TUBESET_MACRO_KEYS)) expect(KEYS).toContain(k);
    expect(KEYS).toContain('preset');
    expect(KEYS).toContain('freeze');
  });

  it('defaults lie within range, labels and help are non-empty', () => {
    for (const p of TUBESET_PARAMS) {
      expect(p.min).toBeLessThan(p.max);
      expect(p.defaultValue).toBeGreaterThanOrEqual(p.min);
      expect(p.defaultValue).toBeLessThanOrEqual(p.max);
      expect(p.label.trim().length).toBeGreaterThan(0);
      expect(p.help.trim().length).toBeGreaterThan(5);
      if (p.curve === 'log') expect(p.min).toBeGreaterThan(0);
    }
  });

  it('discrete params name every integer step and default to one', () => {
    for (const p of TUBESET_PARAMS.filter((q) => q.curve === 'discrete')) {
      expect(Number.isInteger(p.min) && Number.isInteger(p.max)).toBe(true);
      const values = (p.options ?? []).map((o) => o.value);
      const steps = Array.from({ length: p.max - p.min + 1 }, (_, i) => p.min + i);
      expect(values).toEqual(steps);
      expect(steps).toContain(p.defaultValue);
      for (const o of p.options ?? []) expect(o.label.trim().length).toBeGreaterThan(0);
    }
    // options only on discrete params
    for (const p of TUBESET_PARAMS) if (p.options) expect(p.curve).toBe('discrete');
  });

  it('quality, mask type and preset enums', () => {
    const tier = TUBESET_PARAMS.find((p) => p.key === 'rasterTier')!;
    expect(tier.options!.map((o) => o.label)).toEqual(['SD', 'HI', 'SOURCE']);
    expect(TUBESET_PARAMS.find((p) => p.key === 'displayType')!.max).toBe(4);
    const preset = TUBESET_PARAMS.find((p) => p.key === 'preset')!;
    expect(preset.max).toBe(TUBESET_PRESETS.length - 1);
    expect(preset.options!.map((o) => o.label)).toEqual(TUBESET_PRESETS.map((x) => x.name));
  });

  it('ParamDef projection mirrors the specs without host-only fields', () => {
    expect(TUBESET_PARAM_DEFS.map((d) => d.id)).toEqual(KEYS);
    for (const d of TUBESET_PARAM_DEFS) {
      expect(d).not.toHaveProperty('help');
      expect(d).not.toHaveProperty('group');
      expect(d).not.toHaveProperty('key');
    }
  });

  it('groups cover every param except freeze exactly once, macro first', () => {
    const grouped = TUBESET_GROUPS.flatMap((g) => g.keys);
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...grouped].sort()).toEqual(KEYS.filter((k) => k !== 'freeze').sort());
    for (const g of TUBESET_GROUPS) {
      for (const k of g.keys) expect(TUBESET_PARAMS.find((p) => p.key === k)!.group).toBe(g.id);
      if (g.id !== 'master') expect(g.keys[0]).toBe(TUBESET_MACRO_KEYS[g.id]);
    }
    expect(TUBESET_NO_USER_CONTROL.map((n) => n.param)).toEqual(['freeze']);
  });

  it('macro axis tables reference real keys; neutrals equal defaults', () => {
    for (const g of Object.values(TUBESET_MACRO_GROUPS)) {
      for (const a of g.primary) {
        expect(KEYS).toContain(a.key);
        expect(a.neutral).toBe(TUBESET_DEFAULTS[a.key]);
        expect(Math.abs(a.canonical)).toBeLessThanOrEqual(1);
      }
      for (const s of g.support) {
        expect(KEYS).toContain(s.key);
        expect(s.neutral).toBe(TUBESET_DEFAULTS[s.key]);
      }
      expect(Math.max(...g.primary.map((a) => Math.abs(a.canonical)))).toBe(1);
    }
  });
});

describe('resolveParams', () => {
  const base = resolveParams({});

  it('fills defaults and appends internal values', () => {
    for (const k of KEYS) expect(base[k]).toBe(TUBESET_DEFAULTS[k]);
    for (const [k, v] of Object.entries(TUBESET_INTERNAL)) expect(base[k]).toBe(v);
    expect(base.crtVignette).toBe(0);
    expect(base.feedbackMix).toBe(0);
  });

  it('is idempotent on defaults', () => {
    expect(resolveParams(base)).toEqual(base);
    expect(resolveParams({ ...TUBESET_DEFAULTS })).toEqual(base);
  });

  it('neutral macros (0.5) are identity on arbitrary detail values', () => {
    const raw: Record<string, number> = { ...TUBESET_PRESETS[2].values, tube: 0 };
    const r = resolveParams(raw);
    for (const k of TUBESET_STAMP_KEYS) expect(r[k]).toBe(raw[k]);
  });

  it('clamps, rounds discrete values, ignores unknown keys', () => {
    const r = resolveParams({ burn: 99, bleed: -5, displayType: 3.6, modBlend: 9, bogus: 1, dryWet: Number.NaN });
    expect(r.burn).toBe(2);
    expect(r.bleed).toBe(0);
    expect(r.displayType).toBe(4);
    expect(r.modBlend).toBe(3);
    expect(r.dryWet).toBe(1);
    expect(r).not.toHaveProperty('bogus');
  });

  it('maps legacy rasterSource only when rasterTier is absent', () => {
    expect(resolveParams({ rasterSource: 1 }).rasterTier).toBe(2);
    expect(resolveParams({ rasterSource: 1, rasterTier: 1 }).rasterTier).toBe(1);
  });

  it('macro = 1 from clean dials in the canonical voicing and support axes', () => {
    for (const [group, g] of Object.entries(TUBESET_MACRO_GROUPS)) {
      const mk = TUBESET_MACRO_KEYS[group as keyof typeof TUBESET_MACRO_KEYS];
      const r = resolveParams({ [mk]: 1 });
      for (const a of g.primary) {
        const expected = a.canonical >= 0
          ? a.neutral + a.canonical * (a.upper - a.neutral)
          : a.neutral + a.canonical * (a.neutral - a.lower);
        const coupled = TUBE_COUPLING[a.key] !== undefined
          ? Math.min(expected + TUBE_COUPLING[a.key] * Math.min(r.tube, 1), 1)
          : expected;
        expect(r[a.key]).toBeCloseTo(coupled, 12);
      }
      for (const s of g.support) expect(r[s.key]).toBeCloseTo(s.canonical, 12);
      expect(r[mk]).toBe(0.5);
    }
    // documented movers
    expect(resolveParams({ macroBend: 1 }).circuitBend).toBe(1);
    expect(resolveParams({ macroBend: 1 }).bendQ).toBeCloseTo(7, 12);
    expect(resolveParams({ macroWaves: 1 }).modWaves).toBeCloseTo(72, 12);
    expect(resolveParams({ macroWaves: 1 }).modReact).toBeCloseTo(0.08, 12);
    expect(resolveParams({ macroCapture: 1 }).screenPulseShutter).toBeCloseTo(96, 12);
    expect(resolveParams({ macroCapture: 1 }).screenPulse).toBe(1);
    expect(resolveParams({ macroScreen: 1 }).crtVignette).toBeGreaterThan(0);
  });

  it('macro below centre on a clean group does nothing', () => {
    for (const mk of Object.values(TUBESET_MACRO_KEYS)) expect(resolveParams({ [mk]: 0 })).toEqual(base);
  });

  it('voiced group: 0 returns to neutral, 1 drives the strongest axis to its bound, shape kept', () => {
    const raw = { tear: 0.2, dropouts: 0.1, burn: 0.7 };
    const off = resolveParams({ ...raw, macroDamage: 0, macroColor: 0 });
    expect(off.tear).toBe(0);
    expect(off.dropouts).toBe(0);
    expect(off.burn).toBe(1);
    const full = resolveParams({ ...raw, macroDamage: 1 });
    expect(full.tear).toBeCloseTo(1, 12);
    expect(full.dropouts).toBeCloseTo(0.5, 12);
    const half = resolveParams({ ...raw, macroDamage: 0.25 });
    expect(half.tear).toBeCloseTo(0.1, 12);
    // negative voice: burn below neutral moves toward its lower bound
    const fullColor = resolveParams({ burn: 0.7, macroColor: 1 });
    expect(fullColor.burn).toBeCloseTo(0.4, 12);
  });

  it('macros are continuous through centre', () => {
    const raw = { ...TUBESET_PRESETS[7].values };
    const a = resolveParams({ ...raw, macroBend: 0.5 - 1e-7 });
    const b = resolveParams({ ...raw, macroBend: 0.5 + 1e-7 });
    expect(Math.abs(a.circuitBend - b.circuitBend)).toBeLessThan(1e-5);
  });

  it('tube couples into the documented keys and vignette', () => {
    const r = resolveParams({ tube: 0.5, phosphor: 0.8 });
    expect(r.phosphor).toBe(1);
    expect(r.geoCurve).toBeCloseTo(0.275, 12);
    expect(r.moire).toBeCloseTo(0.25, 12);
    expect(r.jitter).toBeCloseTo(0.06, 12);
    expect(r.fringe).toBeCloseTo(0.175, 12);
    expect(r.flicker).toBeCloseTo(0.1, 12);
    expect(r.phosphorBloom).toBeCloseTo(0.16, 12);
    expect(r.crtVignette).toBeCloseTo(0.35, 12);
  });

  it('is deterministic and pure', () => {
    const raw = { ...TUBESET_PRESETS[9].values, macroCapture: 0.8 };
    const copy = { ...raw };
    expect(resolveParams(raw)).toEqual(resolveParams(raw));
    expect(raw).toEqual(copy);
  });
});

describe('TUBESET presets', () => {
  it('bank has 10–14 looks with names matching the preset param, slot 0 INIT', () => {
    expect(TUBESET_PRESETS.length).toBeGreaterThanOrEqual(10);
    expect(TUBESET_PRESETS.length).toBeLessThanOrEqual(14);
    expect(TUBESET_PRESETS.map((p) => p.name)).toEqual([...TUBESET_PRESET_NAMES]);
    expect(TUBESET_PRESETS[0].name).toBe('INIT');
    expect(new Set(TUBESET_PRESETS.map((p) => p.name)).size).toBe(TUBESET_PRESETS.length);
  });

  it('every preset is a total, in-range stamp over the user params', () => {
    for (const p of TUBESET_PRESETS) {
      expect(Object.keys(p.values).sort()).toEqual([...TUBESET_STAMP_KEYS].sort());
      for (const spec of TUBESET_PARAMS) {
        if (!TUBESET_STAMP_KEYS.includes(spec.key)) continue;
        const v = p.values[spec.key];
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(spec.min);
        expect(v).toBeLessThanOrEqual(spec.max);
        if (spec.curve === 'discrete') expect(Number.isInteger(v)).toBe(true);
      }
      for (const mk of Object.values(TUBESET_MACRO_KEYS)) expect(p.values[mk]).toBe(0.5);
    }
  });

  it('INIT equals the defaults', () => {
    for (const k of TUBESET_STAMP_KEYS) expect(TUBESET_PRESETS[0].values[k]).toBe(TUBESET_DEFAULTS[k]);
  });

  it('every non-INIT look differs from INIT and from every other look', () => {
    const sig = TUBESET_PRESETS.map((p) => JSON.stringify(TUBESET_STAMP_KEYS.map((k) => p.values[k])));
    expect(new Set(sig).size).toBe(sig.length);
  });

  it('slot lookup', () => {
    expect(tubesetPresetValues(0)).toBe(TUBESET_PRESETS[0].values);
    expect(tubesetPresetValues(TUBESET_PRESETS.length)).toBeNull();
    expect(tubesetPresetValues(-1)).toBeNull();
    expect(tubesetPresetValues(1.5)).toBeNull();
  });
});

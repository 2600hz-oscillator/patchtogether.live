// TUBESET sub-controls: every value that used to be hard-coded in a shader or
// folded into one knob, now a user param. The contract under test: each new
// param's DEFAULT reproduces the old constant exactly, so INIT and every preset
// render as before, and each one is actually wired (moving it moves a uniform).
// The full list lives in NOTES-subcontrols.md.
import { describe, expect, it } from 'vitest';
import type { PassCtx, RasterTier } from './types';
import { TUBESET_DEFAULTS, TUBESET_GROUPS, TUBESET_PARAM_BY_KEY } from './params';
import { resolveParams } from './macros';
import { TUBESET_PRESETS } from './presets';
import { buildSignalPasses, rasterGeometry } from './signal-passes';
import { buildDisplayPasses, bloomBlurUniforms, crtUniforms, glassUniforms, glowUniforms } from './display-passes';
import {
  DEG,
  beamStepPx,
  clamp01,
  convergenceOffset,
  flashState,
  flickerGain,
  fract,
  glowSigmas,
  humGain,
  mix,
  phosphorBloomSigma,
  rgbSplitOffset,
  screenPulseEps,
  vignetteGain,
} from './display-math';
import { RX_INITIAL, analyzeLine, halationTint, rateEpoch, resolveSignal, rollTarget } from './signal-math';

/** key → [group, the effect knob it follows on the page, stock constant it replaces]. */
const SUB: Record<string, [string, string, number]> = {
  rgbShiftAngle: ['color', 'rgbShift', 0],
  postGlowSpread: ['color', 'postGlow', 1],
  halationRadius: ['color', 'halation', 1],
  halationTint: ['color', 'halation', 1],
  glowThreshold: ['color', 'postGlow', 0.22],
  tearRate: ['damage', 'tear', 1],
  jitterRate: ['damage', 'jitter', 1],
  leftEdge: ['damage', 'jitter', 0],
  rollSpeed: ['damage', 'vroll', 1],
  agcSpeed: ['damage', 'vroll', 1],
  dropoutLength: ['damage', 'dropouts', 1],
  dropoutRate: ['damage', 'dropouts', 1],
  headSwitchHeight: ['damage', 'headSwitch', 1],
  humSpeed: ['damage', 'humBar', 1],
  humBands: ['damage', 'humBar', 1],
  ghostDelay: ['damage', 'ghosting', 1],
  flashRate: ['damage', 'exposureFlash', 1],
  gritSize: ['noise', 'grit', 1],
  rfNoise: ['noise', 'sparkle', 0],
  analogSnow: ['noise', 'sparkle', 0],
  analogSnowSize: ['noise', 'analogSnow', 1],
  analogSnowPool: ['noise', 'analogSnow', 0],
  snowFloor: ['noise', 'analogSnow', 0],
  modSpeed: ['waves', 'modMix', 1],
  softenRadius: ['screen', 'soften', 1],
  scanBlend: ['screen', 'soften', 1],
  phosphorBloomRadius: ['screen', 'phosphorBloom', 1],
  flickerSpeed: ['screen', 'flicker', 1],
  screenPulseSoft: ['capture', 'screenPulse', 1],
  moireBeat: ['capture', 'moire', 0.06],
  moireSpeed: ['capture', 'moire', 1.5],
  rainbowStripes: ['capture', 'rainbowInterference', 3.2],
  rainbowSpeed: ['capture', 'rainbowInterference', 1.25],
  convergeShift: ['converge', 'fringe', 0],
  glowCore: ['glass', 'glow', 1],
  glowTail: ['glass', 'glow', 1],
  spectralSpread: ['glass', 'spectral', 1],
  vignette: ['glass', 'geoCurve', 0],
  vignetteSize: ['glass', 'geoCurve', 1],
};

function ctxFor(tier: RasterTier, raw: Record<string, number> = {}, frame = 37, time = 3.25): PassCtx {
  return {
    p: resolveParams({ ...raw, rasterTier: tier }),
    tier,
    raster: rasterGeometry(tier, 1024, 768),
    outW: 1024,
    outH: 768,
    srcW: 1024,
    srcH: 768,
    time,
    frame,
    field: frame % 4,
    dt: 1 / 60,
  };
}

type Uni = Record<string, number | readonly number[]>;
function sigU(tier: RasterTier, id: string, raw: Record<string, number> = {}, frame = 37): Uni {
  const pass = buildSignalPasses(tier).find((p) => p.id === id)!;
  return pass.uniforms(ctxFor(tier, raw, frame)) as Uni;
}
const vec = (u: Uni, k: string): readonly number[] => u[k] as readonly number[];

describe('sub-control params', () => {
  it('are declared, in range, with the stock constant as default', () => {
    for (const [k, [group, , stock]] of Object.entries(SUB)) {
      const p = TUBESET_PARAM_BY_KEY.get(k);
      expect(p, k).toBeDefined();
      expect(p!.group, k).toBe(group);
      expect(p!.defaultValue, k).toBe(stock);
      expect(TUBESET_DEFAULTS[k], k).toBe(stock);
      expect(stock).toBeGreaterThanOrEqual(p!.min);
      expect(stock).toBeLessThanOrEqual(p!.max);
    }
  });

  it('sit on their effect page, after the effect knob they refine', () => {
    for (const [k, [group, after]] of Object.entries(SUB)) {
      const g = TUBESET_GROUPS.find((x) => x.id === group)!;
      expect(g.keys.indexOf(k), k).toBeGreaterThan(g.keys.indexOf(after));
      expect(g.keys.indexOf(after), after).toBeGreaterThanOrEqual(0);
    }
  });

  it('every preset stamps every sub-control at its default (looks unchanged)', () => {
    for (const pr of TUBESET_PRESETS) {
      for (const [k, [, , stock]] of Object.entries(SUB)) expect(pr.values[k], `${pr.name}.${k}`).toBe(stock);
    }
  });
});

describe('defaults reproduce the stock constants (signal chain)', () => {
  for (const tier of [0, 1, 2] as const) {
    it(`tier ${tier}`, () => {
      expect(sigU(tier, 'sig.glowExtract').u_glowKnee).toBe(0.22);
      const glow = sigU(tier, 'sig.glow', { postGlow: 0.5, halation: 0.5 });
      expect(vec(glow, 'u_glow')[2]).toBe(3.5); // min(mips − 1, 3.5) at 1024×768
      expect(vec(glow, 'u_glow')[3]).toBe(1); // trail spread ×1
      expect(vec(glow, 'u_haloTint')).toEqual([1.3, 0.62, 0.4]);
      for (const id of ['sig.encode', 'sig.transportPre', 'sig.fm']) {
        const u = sigU(tier, id, {}, 37);
        expect(vec(u, 'u_ep'), id).toEqual([37, 37, 37, 0]); // epoch == frame at rate 1
        expect(vec(u, 'u_dmg3')[3], id).toBe(0.004); // FM noise floor
        expect(vec(u, 'u_dmg4'), id).toEqual([1, 1, 1, 1]);
        expect(vec(u, 'u_dmg5')[0], id).toBe(1);
      }
      expect(sigU(tier, 'sig.encode').u_gritCell).toBe(26 * 4);
      for (const id of ['sig.analyze', 'sig.lineState']) {
        expect(vec(sigU(tier, id), 'u_an')[3], id).toBe(1);
        expect(vec(sigU(tier, id), 'u_an2')[0], id).toBe(1);
      }
      expect(vec(sigU(tier, 'sig.decode'), 'u_dec2')[1]).toBe(1);
      const mod = sigU(tier, 'sig.mod', { modMix: 0.5 });
      expect(vec(mod, 'u_mod')[3]).toBe(0.04 * 3.25);
    });
  }

  it('maths mirrors are identities at the defaults', () => {
    for (const tf of [0, 1, 7, 12345]) expect(rateEpoch(tf, 1)).toBe(tf);
    expect(rateEpoch(10, 0.25)).toBe(2);
    expect(halationTint(1)).toEqual([1.3, 0.62, 0.4]);
    for (const R of [0, 0.3, 1]) {
      expect(rollTarget(R, 0.2, true, 1, 1)).toBe(rollTarget(R, 0.2, true));
      expect(rollTarget(R, 0.2, false, 1.2, 1)).toBe((1 + 38 * Math.pow(R, 1.2) + 0.2 * (1 + 1.5 * R)) * 1.2);
    }
    const a = { ...RX_INITIAL, agc: 2 };
    const b = { ...RX_INITIAL, agc: 2 };
    for (let i = 0; i < 50; i++) expect(analyzeLine(a, [3, 0.3, 0.1, 0.8], 1, 1)).toEqual(analyzeLine(b, [3, 0.3, 0.1, 0.8]));
    const s = resolveSignal({});
    expect([s.tearRate, s.jitterRate, s.dropoutRate, s.dropoutLength, s.headSwitchHeight]).toEqual([1, 1, 1, 1, 1]);
    expect([s.humSpeed, s.humBands, s.ghostDelay, s.gritSize, s.modSpeed, s.scanBlend]).toEqual([1, 1, 1, 1, 1, 1]);
    expect([s.rollSpeed, s.agcSpeed, s.postGlowSpread, s.halationRadius, s.halationTint]).toEqual([1, 1, 1, 1, 1]);
    expect([s.glowThreshold, s.rfNoise, s.snowAmt, s.snowSize, s.snowPool, s.snowFloor, s.leftEdge]).toEqual([0.22, 0, 0, 1, 0, 0, 0]);
  });
});

describe('defaults reproduce the stock constants (display chain)', () => {
  const W = 1024;
  it('uniforms', () => {
    const c = ctxFor(0, { rgbShift: 0.4, soften: 0.5, humBar: 0.5, moire: 0.5, rainbowInterference: 0.5, fringe: 0.3 });
    const crt = crtUniforms(c) as Uni;
    expect(crt.u_softR).toBe(1);
    expect(vec(crt, 'u_humRate')).toEqual([1, 1]);
    expect(vec(crt, 'u_moireK')).toEqual([1.06, 1.5]);
    expect(vec(crt, 'u_rainbowK')).toEqual([3.2, 1.25]);
    expect(crt.u_convFlat).toBe(0);
    const phi = 0.35 + 2.4 * 0.4;
    const mag = (2 + 44 * 0.4) / W;
    expect(vec(crt, 'u_split')).toEqual([Math.cos(phi) * mag, Math.sin(phi) * mag]);
    const glass = glassUniforms(ctxFor(0, { spectral: 0.5, tube: 0.5 })) as Uni;
    expect(glass.u_specSpread).toBe(1);
    expect(glass.u_vigK).toBe(0.45);
    expect(glass.u_vignette).toBeCloseTo(0.35, 12);
  });

  it('maths mirrors are identities at the defaults', () => {
    expect(beamStepPx(0.4, 1)).toEqual([1.8 * (1 + 1.8 * 0.4), 1.0 * (1 + 1.8 * 0.4)]);
    for (const y of [0, 0.3, 0.77]) {
      const band = fract(y - 2.5 / 6);
      const T = Math.exp(-(((band - 0.5) * 3.6) ** 2));
      const C = Math.exp(-(((fract(band + 0.38) - 0.5) * 6.0) ** 2));
      let g = 1 + Math.pow(0.6, 1.8) * (0.45 * (C - 0.295) - 0.82 * (T - 0.487));
      if (g > 1) g = 1 + 0.35 * (1 - Math.exp(-(g - 1) / 0.35));
      expect(humGain(y, 2.5, 0.6, 1, 1)).toBe(g);
    }
    for (const mt of [0.1, 1.33, 9.9]) expect(flashState(mt, 30, 0.7, 1)).toEqual(flashState(mt, 30, 0.7));
    expect(phosphorBloomSigma(6, 0.5, 1)).toBe(Math.max(0.55, 6 * mix(0.18, 0.7, 0.5)));
    expect(glowSigmas(768, 0.6, 2, 1, 1)).toEqual(glowSigmas(768, 0.6, 2));
    expect(glowSigmas(768, 0.6, 2).core).toBe(Math.max(0.75, 768 * (0.004 + 0.007 * 0.6) * 0.96));
    for (const vf of [0, 3, 17.5]) expect(flickerGain(vf, vf / 30, 0.5, 1, 1)).toBe(flickerGain(vf, vf / 30, 0.5));
    expect(vignetteGain(0.6, 0.4, 0.7, 1)).toBe(clamp01(1 - 0.7 * (0.36 + 0.16000000000000003) * 0.45));
    expect(screenPulseEps(0.3, 0.8, 262.5, 1)).toBe((1.5 + 2.5 * 0.3) / 262.5 + mix(0.02, 0.05, 0.3) * 0.8);
    expect(convergenceOffset([0.9, 0.2], W, 768, 0.4, 1, 0)).toEqual(convergenceOffset([0.9, 0.2], W, 768, 0.4, 1));
    expect(rgbSplitOffset(0.4, W, 0)).toEqual(rgbSplitOffset(0.4, W));
    expect(DEG * 0).toBe(0);
  });
});

describe('every sub-control is wired (moving it moves its uniform)', () => {
  const tier: RasterTier = 1;
  const base = { postGlow: 0.5, halation: 0.5, humBar: 0.5, ghosting: 0.5, grit: 0.5, modMix: 0.5, soften: 0.5 };
  const sigCases: [string, number, string, string][] = [
    ['glowThreshold', 0.5, 'sig.glowExtract', 'u_glowKnee'],
    ['postGlowSpread', 2, 'sig.glow', 'u_glow'],
    ['halationRadius', 0.5, 'sig.glow', 'u_glow'],
    ['halationTint', 0, 'sig.glow', 'u_haloTint'],
    ['tearRate', 0.25, 'sig.fm', 'u_ep'],
    ['jitterRate', 0.25, 'sig.transportPre', 'u_ep'],
    ['dropoutRate', 0.25, 'sig.transportPre', 'u_ep'],
    ['dropoutLength', 2, 'sig.transportPre', 'u_dmg4'],
    ['headSwitchHeight', 2, 'sig.fm', 'u_dmg4'],
    ['ghostDelay', 2, 'sig.transportPre', 'u_dmg4'],
    ['humBands', 3, 'sig.transportPre', 'u_dmg4'],
    ['humSpeed', -1, 'sig.transportPre', 'u_dmg5'],
    ['rfNoise', 0.5, 'sig.fm', 'u_dmg3'],
    ['gritSize', 2, 'sig.encode', 'u_gritCell'],
    ['rollSpeed', 2, 'sig.analyze', 'u_an2'],
    ['agcSpeed', 2, 'sig.lineState', 'u_an'],
    ['scanBlend', 2, 'sig.decode', 'u_dec2'],
    ['modSpeed', 3, 'sig.mod', 'u_mod'],
    ['leftEdge', 0.5, 'sig.encode', 'u_enc'],
    ['analogSnow', 0.5, 'sig.snow', 'u_snow'],
    ['analogSnowSize', 0.2, 'sig.snow', 'u_snow'],
    ['analogSnowPool', 0.5, 'sig.snow', 'u_snow2'],
    ['snowFloor', 0.5, 'sig.snow', 'u_snow'],
  ];
  for (const [k, v, id, u] of sigCases) {
    it(`${k} → ${id}.${u}`, () => {
      const extra: Record<string, number> = k !== 'analogSnow' && (k.startsWith('analogSnow') || k === 'snowFloor') ? { analogSnow: 0.5 } : {};
      const a = sigU(tier, id, { ...base, ...extra }, 40)[u];
      const b = sigU(tier, id, { ...base, ...extra, [k]: v }, 40)[u];
      expect(JSON.stringify(b)).not.toBe(JSON.stringify(a));
    });
  }

  const disp = buildDisplayPasses();
  const dispCases: [string, number, string, string, Record<string, number>][] = [
    ['rgbShiftAngle', 90, 'disp.crt', 'u_split', { rgbShift: 0.5 }],
    ['softenRadius', 2, 'disp.crt', 'u_softR', {}],
    ['humSpeed', 2, 'disp.crt', 'u_humRate', {}],
    ['humBands', 2, 'disp.crt', 'u_humRate', {}],
    ['convergeShift', 0.5, 'disp.crt', 'u_convFlat', {}],
    ['moireBeat', 0.1, 'disp.crt', 'u_moireK', {}],
    ['moireSpeed', -1, 'disp.crt', 'u_moireK', {}],
    ['rainbowStripes', 6, 'disp.crt', 'u_rainbowK', {}],
    ['rainbowSpeed', -1, 'disp.crt', 'u_rainbowK', {}],
    ['screenPulseSoft', 2, 'disp.crt', 'u_spEps', { screenPulse: 0.5 }],
    ['phosphorBloomRadius', 2, 'disp.bloomBlur', 'u_sigma', { phosphorBloom: 0.5 }],
    ['glowCore', 2, 'disp.glow', 'u_core', { glow: 0.5 }],
    ['glowTail', 2, 'disp.glow', 'u_tail', { glow: 0.5 }],
    ['spectralSpread', 2, 'disp.glass', 'u_specSpread', {}],
    ['vignette', 0.5, 'disp.glass', 'u_vignette', {}],
    ['vignetteSize', 0.6, 'disp.glass', 'u_vigK', {}],
    ['flickerSpeed', 3, 'disp.glass', 'u_flicker', { flicker: 0.8 }],
  ];
  for (const [k, v, id, u, extra] of dispCases) {
    it(`${k} → ${id}.${u}`, () => {
      const pass = disp.find((p) => p.id === id)!;
      const a = (pass.uniforms(ctxFor(tier, extra)) as Uni)[u];
      const b = (pass.uniforms(ctxFor(tier, { ...extra, [k]: v })) as Uni)[u];
      expect(JSON.stringify(b)).not.toBe(JSON.stringify(a));
    });
  }

  it('flashRate retimes the flash events', () => {
    const on = (rate: number) =>
      Array.from({ length: 120 }, (_, i) => flashState(i / 30, 30, 0.8, rate).band1.lo).join(',');
    expect(on(2)).not.toBe(on(1));
  });

  it('bloom and glow uniforms keep their stock shape at defaults', () => {
    const c = ctxFor(0, { phosphorBloom: 0.5, glow: 0.5 });
    expect((bloomBlurUniforms(c) as Uni).u_sigma).toBeGreaterThan(0);
    expect((glowUniforms(c) as Uni).u_core).toBeGreaterThan(0);
  });
});

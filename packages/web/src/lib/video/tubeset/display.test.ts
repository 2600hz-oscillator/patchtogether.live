// TUBESET display chain: maths mirrors, procedural mask tile, pass-graph
// integrity and GLSL compile validation (glslangValidator via flox, skipped
// cleanly when the tool is not available).

import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BEAM_WEIGHTS,
  applyMask,
  beamWeightSum,
  convergenceOffset,
  convergencePx,
  crtBloomFromGlow,
  fisheyeScale,
  flashState,
  flickerGain,
  glowSigmas,
  hashU32,
  humGain,
  mainsFor,
  maskPitch,
  masterIsBypass,
  masterMix,
  p22DecayPerFrame,
  p22TauFields,
  phosphorBloomFrac,
  phosphorBloomSigma,
  resolveDisplayUniforms,
  rgbSplitOffset,
  screenPulseFrame,
  screenPulseLt,
  screenPulseMean,
  screenPulseN,
  screenPulseShoulder,
  slotColourRetention,
  snapRefresh,
  snapShutter,
  squareMean,
  warp,
  DISPLAY_PARAM_KEYS,
} from './display-math';
import { buildMaskTexture, maskMeanLuma, maskNormalisation, MASK_TILE_W, MASK_TILE_H } from './mask';
import { buildDisplayPasses, DISPLAY_FRAGS } from './display-passes';
import type { PassCtx, TubesetResolved } from './types';

const W = 1920;
const H = 1080;

describe('mask pitch (§3.3)', () => {
  it('maskScale 0.5 gives the documented defaults per type', () => {
    expect([0, 1, 2, 3, 4].map((t) => maskPitch(t, 0.5))).toEqual([6, 12, 6, 12, 4]);
  });
  it('ranges per type', () => {
    expect([0, 1, 2, 3, 4].map((t) => [maskPitch(t, 0), maskPitch(t, 1)])).toEqual([
      [3, 12],
      [6, 24],
      [3, 11],
      [6, 24],
      [2, 8],
    ]);
  });
  it('host preview scale shrinks the pitch, never below 1', () => {
    expect(maskPitch(0, 0.5, 0.5)).toBe(3);
    expect(maskPitch(0, 0, 0.01)).toBe(1);
    expect(maskPitch(0, 0.5, 0)).toBe(6); // ≤ 0 means 1
  });
  it('displayType is rounded and clamped', () => {
    expect(maskPitch(0.6, 0.5)).toBe(12);
    expect(maskPitch(9, 0.5)).toBe(4);
  });
  it('slot colour retention and square mean table', () => {
    expect(slotColourRetention(3)).toBeCloseTo(0.608, 2);
    expect(slotColourRetention(6)).toBeCloseTo(0.847, 2);
    expect(slotColourRetention(12)).toBeCloseTo(0.976, 2);
    expect(squareMean(2)).toBeCloseTo(0.7820955, 6); // pitch 2 reuses index 0
    expect(squareMean(24)).toBeCloseTo(0.6166315, 6);
  });
});

describe('geometry and convergence', () => {
  it('flat geometry is the identity', () => {
    const g = { curve: 0, zoom: 0, lin: 0, type: 0, aspect: W / H };
    expect(warp([0.25, 0.75], g)).toEqual([0.25, 0.75]);
  });
  it('curvature pushes corners outside the raster; linearity keeps edges pinned', () => {
    const c = warp([1, 1], { curve: 1, zoom: 0, lin: 0, type: 0, aspect: W / H });
    expect(c[0]).toBeGreaterThan(1);
    const l = warp([1, 0.5], { curve: 0, zoom: 0, lin: 1, type: 0, aspect: W / H });
    expect(l[0]).toBeCloseTo(1, 9);
  });
  it('convergence is quadratic in deflection and saturates at 0.75% of W', () => {
    expect(convergencePx(0, W, 1)).toBe(0);
    expect(convergencePx(0.5, W, 1)).toBeCloseTo(0.25 * 0.0075 * W, 9);
    expect(convergencePx(2, W, 1)).toBeCloseTo(0.0075 * W, 9);
    expect(convergenceOffset([0.5, 0.5], W, H, 1, 0)).toEqual([0, 0]);
    const d = convergenceOffset([1, 1], W, H, 1, (333.4349 * Math.PI) / 180);
    // default angle reproduces the legacy (1, -0.5) direction
    expect(d[0] * W).toBeCloseTo(0.0075 * W, 2);
    expect(d[1] * H).toBeCloseTo(-0.5 * 0.0075 * W, 2);
  });
  it('RGB split y is normalised by W (quirk)', () => {
    const [x, y] = rgbSplitOffset(1, W);
    expect(Math.hypot(x, y)).toBeCloseTo(46 / W, 12);
    expect(rgbSplitOffset(0, W)).toEqual([0, 0]);
  });
  it('beam weights sum to 1.01', () => {
    expect(beamWeightSum()).toBeCloseTo(1.01, 12);
    expect(BEAM_WEIGHTS.c).toBe(0.24);
  });
});

describe('hum, mask helper, persistence', () => {
  it('hum is near mean-neutral over the screen', () => {
    let s = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) s += humGain((i + 0.5) / n, 1.3, 0.5);
    // mean-centred AC term; the crest soft knee makes it slightly sub-unity
    expect(Math.abs(s / n - 1)).toBeLessThan(0.01);
    expect(humGain(0.3, 0, 0)).toBe(1);
  });
  it('applyMask preserves mean brightness of a uniform field', () => {
    for (const L of [0.05, 0.3, 0.7, 1]) {
      // two-valued mask with mean 0.5 → output mean equals input
      const out = 0.5 * (applyMask(L, 0, 1, 0.5) + applyMask(L, 1, 1, 0.5));
      expect(out).toBeCloseTo(L, 9);
    }
    expect(applyMask(0.4, 0.2, 0, 0.5)).toBeCloseTo(0.4, 12);
  });
  it('P22 tau and per-frame decay', () => {
    const t = p22TauFields(1, 60);
    expect(t[0]).toBeGreaterThan(t[1]);
    expect(t[1]).toBeGreaterThan(t[2]); // red slowest, blue fastest
    expect(p22DecayPerFrame(0.5, 0)).toEqual([0, 0, 0]);
    const d = p22DecayPerFrame(1, 1 / 60);
    expect(d[0]).toBeLessThan(1e-3);
    const fast = p22DecayPerFrame(1, 1e-4);
    expect(fast[0]).toBeGreaterThan(fast[2]);
    expect(fast[0]).toBeLessThan(1);
  });
});

describe('screen pulse', () => {
  it('ladders, mains rule, N', () => {
    expect(snapRefresh(59.5)).toBe(59.94);
    expect(snapRefresh(118)).toBe(120);
    expect(snapShutter(47)).toBe(48);
    expect(snapShutter(400)).toBe(500);
    expect(mainsFor(50)).toBe(50);
    expect(mainsFor(100)).toBe(50);
    expect(mainsFor(59.94)).toBe(60);
    expect(screenPulseN(60, 48)).toBeCloseTo(1.25, 12);
    expect(screenPulseN(75, 500)).toBeCloseTo(0.15, 12);
    expect(screenPulseN(120, 24)).toBe(5);
  });
  it('analytic mean matches the integral averaged over beam phase', () => {
    for (const [N, P] of [
      [1.25, 0.35],
      [0.15, 1],
      [2.5, 0.8],
    ] as const) {
      const tau = p22TauFields(P, 60)[1];
      const mean = screenPulseMean(N, tau);
      let s = 0;
      const n = 4000;
      for (let i = 0; i < n; i++) s += screenPulseLt((i + 0.5) / n, N, tau, 1e-4);
      expect(s / n / mean).toBeCloseTo(1, 1);
    }
  });
  it('band ratio (floor N + 1) : floor N for small tau', () => {
    const tau = 1e-3;
    const N = 1.25;
    const bright = screenPulseLt(0.1, N, tau, 1e-4); // two passes inside the window
    const dark = screenPulseLt(0.6, N, tau, 1e-4); // one pass
    expect(bright / dark).toBeCloseTo(2, 1);
  });
  it('shoulder is continuous and compressive above 2.9', () => {
    expect(screenPulseShoulder(2.9)).toBeCloseTo(2.9, 12);
    expect(screenPulseShoulder(10)).toBeLessThan(4.1);
    expect(screenPulseShoulder(-1)).toBe(0);
  });
  it('frame state is deterministic and slips only when locked loosely', () => {
    const a = screenPulseFrame(1234, 30, 60, 0.9, 1.25);
    const b = screenPulseFrame(1234, 30, 60, 0.9, 1.25);
    expect(a).toEqual(b);
    expect(screenPulseFrame(1234, 30, 60, 0, 1.25).slipC).toBe(-1);
    let slips = 0;
    for (let f = 0; f < 2000; f++) if (screenPulseFrame(f, 30, 60, 1, 1.25).slipC >= 0) slips++;
    expect(slips / 2000).toBeGreaterThan(0.3);
    expect(slips / 2000).toBeLessThan(0.5);
  });
});

describe('hash, flashes, flicker', () => {
  it('hash is in [0,1) and wraps negative inputs as uint32', () => {
    const h = hashU32(-1, 5, 11, 1);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(1);
    expect(hashU32(-1, 5, 11, 1)).toBe(hashU32(0xffffffff, 5, 11, 1));
  });
  it('flashes off at amount 0, frame-quantised otherwise', () => {
    expect(flashState(3.2, 30, 0).active).toBe(false);
    let on = 0;
    for (let i = 0; i < 300; i++) if (flashState(i / 30, 30, 1).active) on++;
    expect(on).toBeGreaterThan(0);
    expect(on).toBeLessThan(300);
  });
  it('flicker is identity at 0 and bounded', () => {
    expect(flickerGain(12, 0.4, 0)).toBe(1);
    for (let f = 0; f < 50; f++) {
      const g = flickerGain(f, f / 30, 1);
      expect(g).toBeGreaterThan(0.7);
      expect(g).toBeLessThan(1.3);
    }
  });
});

describe('bloom / glow / glass / master', () => {
  it('phosphor bloom sigma and blend fraction', () => {
    expect(phosphorBloomSigma(6, 0)).toBeCloseTo(1.08, 12);
    expect(phosphorBloomSigma(1, 0)).toBe(0.55);
    expect(phosphorBloomFrac(0)).toBe(0);
    expect(phosphorBloomFrac(1)).toBeCloseTo(0.62, 12);
  });
  it('glow mapping and sigmas', () => {
    expect(crtBloomFromGlow(0)).toBe(0);
    expect(crtBloomFromGlow(1)).toBe(1);
    expect(crtBloomFromGlow(0.25)).toBeCloseTo(Math.pow(0.25, 0.72), 12);
    const g = glowSigmas(1080, 1, 0);
    expect(g.core).toBeCloseTo(1080 * 0.011, 9);
    expect(g.tail).toBeCloseTo(1080 * 0.05, 9);
    expect(g.tailMix).toBeCloseTo(0.28, 12);
  });
  it('fisheye scale', () => {
    expect(fisheyeScale(0, 1)).toBe(1);
    expect(fisheyeScale(1, 1)).toBeCloseTo(3, 12);
    expect(fisheyeScale(-1, 1)).toBeCloseTo(1 / 3.55, 12);
  });
  it('master mix: exact bypass at neutral, pivot, brightness boost', () => {
    const raw = [0.2, 0.3, 0.4, 1] as const;
    const wet = [0.6, 0.5, 0.1, 1] as const;
    expect(masterIsBypass({ wet: 1, brightness: 0, contrast: 1 })).toBe(true);
    expect(masterIsBypass({ wet: 0.9, brightness: 0, contrast: 1 })).toBe(false);
    expect(masterMix(raw, wet, { wet: 1, brightness: 0, contrast: 1 })).toEqual([0.6, 0.5, 0.1, 1]);
    const c = masterMix([0.5, 0.5, 0.5, 1], [0.5, 0.5, 0.5, 1], { wet: 1, brightness: 0, contrast: 2 });
    expect(c[0]).toBeCloseTo(0.5, 12);
    const b = masterMix([0, 0, 0, 1], [0, 0, 0, 1], { wet: 1, brightness: 0.25, contrast: 1 });
    expect(b[0]).toBe(0); // black untouched
    const half = masterMix([0.4, 0.4, 0.4, 0.5], [0.4, 0.4, 0.4, 0.5], { wet: 1, brightness: 0, contrast: 1.5 });
    expect(half[3]).toBe(0.5);
    expect(half[0]).toBeCloseTo(((0.8 - 0.5) * 1.5 + 0.5) * 0.5, 12);
  });
});

describe('param resolution', () => {
  it('converts degrees and applies the glow curve; tube terms are left to HOST', () => {
    const u = resolveDisplayUniforms({ beamConvergeAngle: 180, screenPulseAngle: 90, glow: 0.5, phosphor: 0.3, tube: 1 });
    expect(u.beamConvergeAngle).toBeCloseTo(Math.PI, 12);
    expect(u.spAngle).toBeCloseTo(Math.PI / 2, 12);
    expect(u.crtBloom).toBeCloseTo(Math.pow(0.5, 0.72), 12);
    expect(u.crtMask).toBe(0.3);
  });
  it('defaults are neutral when keys are missing', () => {
    const u = resolveDisplayUniforms({});
    expect(u.crtMask).toBe(0);
    expect(u.dryWet).toBe(1);
    expect(u.transparentOutside).toBe(1);
    expect(u.spRefresh).toBe(59.94);
    expect(DISPLAY_PARAM_KEYS).toContain('crtVignette');
  });
});

describe('procedural slot-mask tile', () => {
  const tex = buildMaskTexture();
  const px = (x: number, y: number, c: number): number =>
    tex.data[(((y % tex.height) + tex.height) % tex.height * tex.width + (((x % tex.width) + tex.width) % tex.width)) * 4 + c] as number;
  const lumaAt = (x: number, y: number): number => 0.299 * px(x, y, 0) + 0.587 * px(x, y, 1) + 0.114 * px(x, y, 2);

  it('is a 384×96 repeat-wrapped mipmapped RGBA float texture named mask', () => {
    expect(tex.name).toBe('mask');
    expect([tex.width, tex.height]).toEqual([MASK_TILE_W, MASK_TILE_H]);
    expect(tex.data.length).toBe(384 * 96 * 4);
    expect(tex.wrap).toBe('repeat');
    expect(tex.mips).toBe(true);
  });
  it('luma repeats every 128 texels; colour only every 384', () => {
    let lumaErr = 0;
    let colourDiff = 0;
    for (let y = 0; y < 96; y += 3)
      for (let x = 0; x < 384; x += 3) {
        lumaErr = Math.max(lumaErr, Math.abs(lumaAt(x, y) - lumaAt(x + 128, y)));
        colourDiff = Math.max(colourDiff, Math.abs(px(x, y, 0) - px(x + 128, y, 0)));
      }
    expect(lumaErr).toBeLessThan(0.05); // only the ±2 % per-capsule variance differs
    expect(colourDiff).toBeGreaterThan(0.5);
  });
  it('capsule columns are R,G,B and alternate columns are staggered by half a row', () => {
    const dom = (x: number, y: number): number => {
      const c = [px(x, y, 0), px(x, y, 1), px(x, y, 2)];
      return c.indexOf(Math.max(...c));
    };
    expect([dom(32, 48), dom(96, 0), dom(160, 48)]).toEqual([0, 1, 2]);
    expect(lumaAt(96, 0)).toBeGreaterThan(0.5); // column 1 centred at row 0 (wrap)
    expect(lumaAt(96, 48)).toBeLessThan(0.02); // black matrix between staggered capsules
    expect(Math.abs(lumaAt(32, 48) - lumaAt(160, 48))).toBeLessThan(0.03); // equal-luma peaks
    expect(px(0, 48, 0) + px(0, 48, 1) + px(0, 48, 2)).toBeLessThan(0.01); // column gap
  });
  it('duty cycle matches the measured half-max extents', () => {
    // horizontal half-max width along the centre row of column 0
    let w = 0;
    const peak = px(32, 48, 0);
    for (let x = 0; x < 64; x++) if (px(x, 48, 0) > peak / 2) w++;
    expect(w).toBeGreaterThanOrEqual(41);
    expect(w).toBeLessThanOrEqual(45);
    let h = 0;
    for (let y = 0; y < 96; y++) if (px(32, y, 0) > peak / 2) h++;
    expect(h).toBeGreaterThanOrEqual(73);
    expect(h).toBeLessThanOrEqual(77);
  });
  it('mean luma and normalisation put the structure mean at 0.5', () => {
    const m = maskMeanLuma(tex);
    expect(m).toBeGreaterThan(0.2);
    expect(m).toBeLessThan(0.32);
    expect(m * maskNormalisation()).toBeCloseTo(0.5, 6);
  });
});

// ---------------------------------------------------------------------------
// Pass graph
// ---------------------------------------------------------------------------

const raster = { width: 910, lines: 525, activeX0: 135, activeX1: 887, activeY0: 20, activeY1: 500, samplesPerCycle: 4, interlaced: true };
function ctxWith(p: TubesetResolved, extra: Partial<PassCtx> = {}): PassCtx {
  return { p, tier: 0, raster, outW: W, outH: H, srcW: W, srcH: H, time: 2.5, frame: 150, field: 1, dt: 1 / 60, ...extra };
}

describe('display pass graph', () => {
  const passes = buildDisplayPasses();

  it('unique ids, disp. prefixes, last out is final', () => {
    const ids = passes.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(passes[passes.length - 1]!.out).toBe('final');
    for (const p of passes) {
      expect(p.id.startsWith('disp.')).toBe(true);
      if (p.out !== 'final') expect(p.out.startsWith('disp.')).toBe(true);
    }
    expect(passes[0]!.inputs).toContain('decoded');
  });

  it('every input resolves to an earlier out, an external, or prev: of a persistent target', () => {
    const persistent = new Set(passes.filter((p) => p.target.persistent).map((p) => p.out));
    const seen = new Set<string>(['decoded', 'source', 'mask']);
    for (const p of passes) {
      for (const i of p.inputs) {
        if (i.startsWith('prev:')) expect(persistent.has(i.slice(5))).toBe(true);
        else expect(seen.has(i)).toBe(true);
      }
      if (p.bypass) expect(p.inputs).toContain(p.bypass);
      seen.add(p.out);
    }
  });

  it('every sampler a frag declares is bound by an input', () => {
    for (const p of passes) {
      const declared = [...p.frag.matchAll(/uniform\s+sampler2D\s+(\w+)/g)].map((m) => m[1]);
      const bound = p.inputs.map((i) => 'u_' + i.replace(/[:.]/g, '_'));
      expect(declared.sort()).toEqual([...bound].sort());
    }
  });

  it('uniforms are finite numbers for neutral and heavy settings', () => {
    const heavy: TubesetResolved = {
      phosphor: 0.7, maskScale: 0.3, geoCurve: 1, geoZoom: 0.4, geoStretch: 0.5, fringe: 0.9, rgbShift: 0.15,
      soften: 0.7, humBar: 0.8, phosphorConverge: 0.6, screenPulse: 1, screenPulseJitter: 0.95, screenPulseEdge: 1,
      moire: 0.7, rainbowInterference: 1, exposureFlash: 1, phosphorBloom: 0.5, glow: 1, spectral: 0.3,
      lensFisheye: 0.04, flicker: 1, crtVignette: 0.4, dryWet: 0.8, outputBrightness: 0.1, outputContrast: 1.2,
    };
    for (const p of [{}, heavy] as TubesetResolved[]) {
      for (const pass of passes) {
        const u = pass.uniforms(ctxWith(p));
        for (const [k, v] of Object.entries(u)) {
          const arr = typeof v === 'number' ? [v] : [...v];
          for (const x of arr) expect(Number.isFinite(x), `${pass.id}.${k}`).toBe(true);
          // each uniform the builder sets is declared by the shader
          expect(pass.frag.includes(` ${k};`), `${pass.id} declares ${k}`).toBe(true);
        }
      }
    }
  });

  it('optional passes skip at neutral and run when used', () => {
    const byId = Object.fromEntries(passes.map((p) => [p.id, p]));
    const neutral = ctxWith({});
    expect(byId['disp.bloom']!.enabled!(neutral)).toBe(false);
    expect(byId['disp.glow']!.enabled!(neutral)).toBe(false);
    expect(byId['disp.master']!.enabled!(neutral)).toBe(false);
    const used = ctxWith({ phosphorBloom: 0.3, glow: 0.2, dryWet: 0.5 });
    expect(byId['disp.bloom']!.enabled!(used)).toBe(true);
    expect(byId['disp.glow']!.enabled!(used)).toBe(true);
    expect(byId['disp.master']!.enabled!(used)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// GLSL validation
// ---------------------------------------------------------------------------

function findGlslang(): string | null {
  const flox = '/Users/2600hz/Documents/workspace';
  try {
    const out = execFileSync('flox', ['activate', '-d', flox, '--', 'which', 'glslangValidator'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 60_000,
    }).trim();
    const path = out.split('\n').pop() ?? '';
    return path && existsSync(path) ? path : null;
  } catch {
    try {
      return execFileSync('which', ['glslangValidator'], { encoding: 'utf8' }).trim() || null;
    } catch {
      return null;
    }
  }
}

const glslang = findGlslang();

describe.skipIf(!glslang)('GLSL ES 3.00 compile check (glslangValidator)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tubeset-display-'));
  for (const [name, src] of Object.entries(DISPLAY_FRAGS)) {
    it(`${name} compiles`, () => {
      expect(src.startsWith('#version 300 es\n')).toBe(true);
      const file = join(dir, `${name}.frag`);
      writeFileSync(file, src);
      let out: string;
      let ok = true;
      try {
        out = execFileSync(glslang as string, ['-S', 'frag', file], { encoding: 'utf8' });
      } catch (e) {
        ok = false;
        out = String((e as { stdout?: string }).stdout ?? e);
      }
      expect(ok, out).toBe(true);
    });
  }
});

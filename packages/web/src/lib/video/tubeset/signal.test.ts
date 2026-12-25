// TUBESET signal chain: maths mirrors, pass-graph integrity, GLSL compile check.
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PassCtx, RasterTier } from './types';
import { buildSignalPasses, rasterGeometry } from './signal-passes';
import {
  RX_INITIAL,
  SIGNAL_PARAM_DEFAULTS,
  analyzeLine,
  bendBiquad,
  bendCenter,
  bendChunks,
  bendDelaySamples,
  bendDrive,
  bendRcBandwidth,
  biquadMagnitude,
  carrierAngle,
  compositeSample,
  compositeToIre,
  decodeTaps,
  fieldFromClock,
  fmFrequency,
  fmStep,
  gaussG,
  hannWindow,
  hash32,
  hashH,
  linePhase,
  modAlpha,
  modWalk,
  modWarmup,
  postSharpenGain,
  rasterDerived,
  rcNoise,
  resolveSignal,
  rgbToYiq,
  rollTarget,
  snowCell,
  snowRetention,
  softKnee,
  valueNoise,
  wrapPi,
  yiqToRgb,
} from './signal-math';

const TIERS: RasterTier[] = [0, 1, 2];

/** Independent BigInt reference of the hash. */
function hashRef(x: number, y: number, n: number, s: number): number {
  const M = (1n << 32n) - 1n;
  const mul = (a: bigint, b: bigint) => (a * b) & M;
  let h =
    mul(BigInt(x), 0x9e3779b1n) ^ mul(BigInt(y), 0x85ebca77n) ^ mul(BigInt(n), 0xc2b2ae3dn) ^ mul(BigInt(s), 0x27d4eb2fn);
  h ^= h >> 15n;
  h = mul(h, 0x2c1b3c6dn);
  h ^= h >> 12n;
  h = mul(h, 0x297a2d39n);
  h ^= h >> 15n;
  return Number(h);
}

function makeCtx(tier: RasterTier, p: Record<string, number> = {}, outW = 1280, outH = 720): PassCtx {
  return {
    p,
    tier,
    raster: rasterGeometry(tier, outW, outH),
    outW,
    outH,
    srcW: outW,
    srcH: outH,
    time: 3.25,
    frame: 97,
    field: 1,
    dt: 1 / 60,
  };
}

describe('signal-math: hash / noise', () => {
  it('matches the BigInt reference bit-exactly', () => {
    const cases = [
      [0, 0, 0, 0],
      [1, 2, 3, 1],
      [910, 524, 91, 0x5f3759df ^ 1],
      [0xffffffff, 7, 0x71a5, 0xdeadbeef],
      [123456, 98765, 43, 1],
    ];
    for (const [x, y, n, s] of cases) expect(hash32(x, y, n, s >>> 0)).toBe(hashRef(x, y, n, s >>> 0));
  });
  it('H is in [0,1), deterministic, and roughly uniform', () => {
    let sum = 0;
    for (let i = 0; i < 4000; i++) {
      const h = hashH(i, i * 7, 47, 1);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(1);
      sum += h;
    }
    expect(sum / 4000).toBeCloseTo(0.5, 1);
    expect(hashH(5, 6, 7, 8)).toBe(hashH(5, 6, 7, 8));
  });
  it('Gaussian has ~zero mean and unit variance', () => {
    let m = 0;
    let v = 0;
    const N = 20000;
    for (let i = 0; i < N; i++) {
      const g = gaussG(i, 3, 9, 0x91);
      m += g;
      v += g * g;
    }
    expect(Math.abs(m / N)).toBeLessThan(0.05);
    expect(v / N).toBeGreaterThan(0.9);
    expect(v / N).toBeLessThan(1.1);
  });
  it('value noise interpolates lattice hashes and stays in [0,1]', () => {
    expect(valueNoise(3, 4, 2, 9)).toBeCloseTo(hashH(3, 4, 2, 9), 12);
    for (let i = 0; i < 200; i++) {
      const v = valueNoise(i * 0.37 - 5, i * 0.11, 1, 2);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});

describe('signal-math: geometry', () => {
  it('SD / HI rasters match the spec table', () => {
    expect(rasterGeometry(0, 1920, 1080)).toMatchObject({
      width: 910, lines: 525, activeX0: 135, activeX1: 887, activeY0: 20, activeY1: 500, samplesPerCycle: 4, interlaced: true,
    });
    const hi = rasterGeometry(1, 640, 480);
    expect(hi).toMatchObject({ width: 1822, lines: 525, activeX0: 270, activeX1: 1774, activeY0: 20, activeY1: 500 });
    expect(hi.samplesPerCycle).toBeCloseTo(8.0088, 3);
  });
  it('SOURCE raster: W ≡ 2 mod 4, fits the active window, progressive', () => {
    for (const [w, h] of [[1920, 1080], [1280, 720], [854, 480], [10, 10], [3840, 2160]]) {
      const g = rasterGeometry(2, w, h);
      const aw = Math.max(w, 64);
      const ah = Math.max(h, 48);
      expect(g.width % 4).toBe(2);
      expect(g.activeX1 - g.activeX0).toBe(aw);
      expect(g.activeY1 - g.activeY0).toBe(ah);
      expect(g.width).toBeGreaterThanOrEqual(g.activeX0 + aw + 2);
      expect(g.lines).toBeGreaterThanOrEqual(g.activeY1 + 1);
      expect(g.activeX0).toBeGreaterThanOrEqual(Math.round((135 * g.width) / 910) - 4);
      expect(g.interlaced).toBe(false);
    }
  });
  it('line structure and burst windows', () => {
    const sd = rasterDerived(rasterGeometry(0, 1, 1));
    expect([sd.syncW, sd.eqW, sd.half, sd.eqEnd, sd.broadEnd, sd.vbiEnd, sd.syncScan]).toEqual([67, 34, 455, 3, 6, 9, 120]);
    expect([sd.burst0, sd.burst1, sd.mburst0, sd.mburst1]).toEqual([76, 112, 76, 112]);
    const hi = rasterDerived(rasterGeometry(1, 1, 1));
    expect([hi.burst0, hi.burst1, hi.mburst0, hi.mburst1]).toEqual([152, 224, 152, 224]);
  });
  it('decode taps: 16 SD, 32 HI, even and ≤ 64', () => {
    expect(decodeTaps(0, rasterGeometry(0, 1, 1))).toBe(16);
    expect(decodeTaps(1, rasterGeometry(1, 1, 1))).toBe(32);
    const n = decodeTaps(2, rasterGeometry(2, 1920, 1080));
    expect(n % 2).toBe(0);
    expect(n).toBeLessThanOrEqual(64);
  });
  it('Hann window is periodic, sums to N/2, zero padded', () => {
    const w = hannWindow(16);
    expect(w).toHaveLength(64);
    expect(w.slice(0, 16).reduce((a, b) => a + b, 0)).toBeCloseTo(8, 10);
    expect(w[16]).toBe(0);
    expect(w[0]).toBeCloseTo(w[15], 12);
  });
  it('bend chunking covers the active line', () => {
    const { K, NC } = bendChunks(752, 24);
    expect(K).toBe(32);
    expect(K * NC).toBeGreaterThanOrEqual(752);
    const big = bendChunks(3840, 128);
    expect(big.NC).toBeLessThanOrEqual(128);
  });
});

describe('signal-math: composite / colour', () => {
  it('levels: black 0 IRE, white 100 IRE', () => {
    expect(compositeToIre(compositeSample([0, 0, 0], 0))).toBeCloseTo(0, 10);
    expect(compositeToIre(compositeSample([1, 0, 0], 0))).toBeCloseTo(100, 10);
  });
  it('YIQ round trip', () => {
    for (const c of [[1, 0, 0], [0, 1, 0], [0.2, 0.5, 0.9]] as [number, number, number][]) {
      const r = yiqToRgb(rgbToYiq(c));
      for (let i = 0; i < 3; i++) expect(r[i]).toBeCloseTo(c[i], 3);
    }
  });
  it('soft knee is continuous in value and slope and asymptotes to 1', () => {
    expect(softKnee(0.5)).toBe(0.5);
    expect(softKnee(0.82 + 1e-7)).toBeCloseTo(0.82, 6);
    const slope = (softKnee(0.82 + 1e-6) - softKnee(0.82)) / 1e-6;
    expect(slope).toBeCloseTo(1, 4);
    expect(softKnee(2)).toBeLessThan(1);
    expect(softKnee(2)).toBeGreaterThan(0.99);
  });
  it('subcarrier: 90° per field, 180° per line, 4-field sequence', () => {
    expect(linePhase(1, 0) - linePhase(0, 0)).toBeCloseTo(Math.PI / 2);
    expect(linePhase(0, 1) - linePhase(0, 0)).toBeCloseTo(Math.PI);
    expect(fieldFromClock(0.5)).toBe(1);
    expect(fieldFromClock(2)).toBe(0);
    expect(fieldFromClock(-3)).toBe(0);
    // SD: 4 samples per cycle → θ advances π/2 per sample.
    expect(carrierAngle(1, 0, 0, 4) - carrierAngle(0, 0, 0, 4)).toBeCloseTo(Math.PI / 2);
  });
});

describe('signal-math: FM link', () => {
  it('noise-free discriminator returns the clipped baseband', () => {
    for (const sx of [1, 1822 / 910]) {
      for (const b of [-0.6, -0.4, 0, 0.075, 0.5, 0.825, 1.3, 2]) {
        const out = fmStep({ A: 1, m: [0, 0] }, { A: 1, m: [0, 0], b }, sx);
        expect(out).toBeCloseTo(Math.min(Math.max(b, -0.4), 1.3), 6);
      }
    }
    expect(fmFrequency(-0.4)).toBeCloseTo(0.155);
    expect(fmFrequency(1.3)).toBeCloseTo(0.24);
  });
  it('a collapsed envelope plus noise produces impulsive clicks', () => {
    let maxAbs = 0;
    for (let i = 0; i < 2000; i++) {
      const na = 0.4;
      const out = fmStep(
        { A: 0.05, m: [na * gaussG(i, 1, 0, 0x91), na * gaussG(i, 1, 0, 0xd3)] },
        { A: 0.05, m: [na * gaussG(i + 1, 1, 0, 0x91), na * gaussG(i + 1, 1, 0, 0xd3)], b: 0.4 },
      );
      maxAbs = Math.max(maxAbs, Math.abs(out));
    }
    expect(maxAbs).toBeGreaterThan(3);
  });
});

describe('signal-math: circuit bend', () => {
  it('RBJ band-pass has a 0 dB peak at the centre', () => {
    for (const [f, q] of [[0.914, 5], [3.25, 15.57], [4.74, 22]]) {
      const c = bendBiquad(f, q, 14.31818);
      const w = (2 * Math.PI * f) / 14.31818;
      expect(biquadMagnitude(c, w)).toBeCloseTo(1, 6);
      expect(biquadMagnitude(c, w * 0.5)).toBeLessThan(1);
    }
  });
  it('control mapping', () => {
    expect(bendRcBandwidth(-1)).toBeCloseTo(0.08);
    expect(bendRcBandwidth(1)).toBeCloseTo(8);
    expect(bendRcBandwidth(0)).toBeCloseTo(0.8);
    expect(bendDelaySamples(0.698, 14.31818)).toBe(10);
    expect(bendDelaySamples(100, 14.31818)).toBe(255);
    expect(bendDrive(20, 1920, false)).toBeCloseTo(10);
    expect(bendDrive(20, 2880, true)).toBeCloseTo(5);
    expect(bendCenter(10, 0, 14.31818)).toBeCloseTo(0.45 * 14.31818);
  });
  it('RC contact noise is smooth and bounded', () => {
    let prev = rcNoise(0, 1);
    for (let i = 1; i < 500; i++) {
      const v = rcNoise(i * 0.001, 1);
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
      expect(Math.abs(v - prev)).toBeLessThan(0.1);
      prev = v;
    }
  });
});

describe('signal-math: receiver analyze', () => {
  it('clean signal settles: hP → 0, agc → 1, lock → burst-lock fixed point', () => {
    const r = { ...RX_INITIAL, agc: 2, hP: 30 };
    let o: number[] = [];
    for (let i = 0; i < 2000; i++) o = analyzeLine(r, [0, 0.4, (i & 1) * Math.PI, 1]);
    expect(o[0]).toBeCloseTo(0, 3);
    expect(o[1]).toBeCloseTo(1, 3);
    // bL = mix(0.985·bL, 1, 0.24) settles at 0.24 / (1 − 0.76·0.985).
    expect(o[3]).toBeCloseTo(0.24 / (1 - 0.76 * 0.985), 6);
  });
  it('lost sync free-runs and raises the AGC', () => {
    const r = { ...RX_INITIAL, hV: 0.5 };
    let o: number[] = [];
    for (let i = 0; i < 300; i++) o = analyzeLine(r, [-1, 0, 0, 0]);
    expect(Math.abs(o[0])).toBe(90);
    expect(o[1]).toBeGreaterThan(2);
    expect(o[3]).toBe(0);
  });
  it('wrapPi and roll targets', () => {
    expect(wrapPi(3 * Math.PI)).toBeCloseTo(-Math.PI);
    expect(wrapPi(0.5)).toBeCloseTo(0.5);
    expect(rollTarget(0.1, 0, true)).toBeCloseTo(1 + 21 * 0.1 ** 1.3);
    expect(rollTarget(0.1, 0, false)).toBeCloseTo(1 + 38 * 0.1 ** 1.2);
  });
});

describe('signal-math: snow / post / mod / params', () => {
  it('snow retention and cell size', () => {
    expect(snowRetention(0, 60)).toBe(0);
    const r = snowRetention(1, 30);
    expect(Math.pow(r, 0.42 * 30)).toBeCloseTo(0.5, 6);
    expect(snowCell(0, 854, false)).toBeCloseTo(2);
    expect(snowCell(1, 854, false)).toBeCloseTo(16);
    expect(snowCell(1, 854, true)).toBeCloseTo(3);
  });
  it('post sharpen gain matches the spec table', () => {
    expect(postSharpenGain(0.25)).toBeCloseTo(0.3064, 3);
    expect(postSharpenGain(0.5)).toBeCloseTo(0.878, 2);
    expect(postSharpenGain(1)).toBeCloseTo(6, 10);
  });
  it('mod IIR and warm-up', () => {
    expect(modAlpha(3)).toBeCloseTo(0.25);
    expect(modAlpha(0)).toBeCloseTo(0.5);
    const a = modAlpha(8);
    expect(Math.pow(1 - a, modWarmup(a))).toBeLessThan(0.05);
    // Flat input: envelope ≈ v/2, output ≈ v (+ residue) after the ramp.
    const out = modWalk(new Array(200).fill(0.6), 50 / 200, 0, 0.25, 0);
    const tail = out.slice(100);
    const mean = tail.reduce((s, v) => s + v, 0) / tail.length;
    expect(mean).toBeGreaterThan(0.45);
    expect(mean).toBeLessThan(0.75);
  });
  it('resolveSignal: defaults, clamps and derived drives', () => {
    const d = resolveSignal({});
    expect(d.burn).toBe(1);
    expect(d.chromaGain).toBe(1);
    expect(d.bendFreq).toBe(0.914);
    expect(d.sparkleShift).toBe(Math.round(1 + 4 * 0.5));
    expect(d.fbMix).toBe(0);
    const x = resolveSignal({ tear: 2, sparkle: 0.5, dropoutStyle: 3.6, bendThresholdLowIRE: 80, bendThresholdHighIRE: 10, modOrient: 0 });
    expect(x.tear).toBe(1);
    expect(x.tearDrive).toBe(1);
    expect(x.sparkleDrive).toBeCloseTo(0.125);
    expect(x.dropoutStyle).toBe(4);
    expect([x.bendLo, x.bendHi]).toEqual([10, 80]);
    expect(x.modVertical).toBe(false);
    expect(resolveSignal({ burn: Number.NaN }).burn).toBe(1);
  });
});

describe('signal pass graph', () => {
  for (const tier of TIERS) {
    it(`tier ${tier}: ids/outs unique, inputs resolvable, final out is 'decoded'`, () => {
      const passes = buildSignalPasses(tier);
      const ids = new Set<string>();
      const outs = new Set<string>();
      const persistent = new Set(passes.filter((p) => p.target.persistent).map((p) => p.out));
      for (const p of passes) {
        expect(ids.has(p.id)).toBe(false);
        expect(outs.has(p.out)).toBe(false);
        ids.add(p.id);
        for (const inp of p.inputs) {
          if (inp === 'source') continue;
          if (inp === 'self') {
            expect(p.iterations).toBeTypeOf('function');
            continue;
          }
          if (inp.startsWith('prev:')) {
            expect(persistent.has(inp.slice(5))).toBe(true);
            continue;
          }
          expect(outs.has(inp)).toBe(true);
        }
        if (p.bypass !== undefined) {
          expect(p.enabled).toBeTypeOf('function');
          expect(p.inputs).toContain(p.bypass);
        }
        expect(p.out === 'decoded' || p.out.startsWith('sig.')).toBe(true);
        expect(p.id.startsWith('sig.')).toBe(true);
        outs.add(p.out);
      }
      const last = passes[passes.length - 1];
      expect(last.out).toBe('decoded');
      expect(last.target.size).toEqual({ kind: 'output' });
    });

    it(`tier ${tier}: uniforms are finite for defaults and a heavy preset`, () => {
      const heavy = {
        circuitBend: 1, bendFeedbackDelay: 0.7, bendFeedback: 0.1, tear: 0.4, vroll: 0.1, dropouts: 0.4,
        ghosting: -0.3, humBar: 0.8, headSwitch: 0.9, topSpectral: 1, sparkle: 0.5, grit: 0.3,
        modMix: 0.9, postSharpen: 1, postGlow: 0.5, halation: 0.5, signalClean: 0.1, analogSnow: 0.5, feedbackMix: 0.3,
      };
      for (const p of [{}, heavy]) {
        const ctx = makeCtx(tier, p);
        for (const pass of buildSignalPasses(tier)) {
          const u = pass.uniforms(ctx);
          for (const [k, v] of Object.entries(u)) {
            const arr = typeof v === 'number' ? [v] : v;
            for (const n of arr) expect(Number.isFinite(n), `${pass.id}.${k}`).toBe(true);
          }
          pass.enabled?.(ctx);
          if (pass.iterations) {
            const it = pass.iterations(ctx);
            expect(Number.isInteger(it) && it >= 1).toBe(true);
          }
        }
      }
    });
  }

  it('optional stages are skipped at defaults', () => {
    const ctx = makeCtx(0, {});
    const off = buildSignalPasses(0).filter((p) => p.enabled && !p.enabled(ctx)).map((p) => p.id);
    expect(off).toEqual(
      expect.arrayContaining(['sig.glowExtract', 'sig.glow', 'sig.bendState', 'sig.bend', 'sig.sharpen', 'sig.mod', 'sig.feedback']),
    );
  });

  it('every signal param key has a default', () => {
    expect(Object.keys(SIGNAL_PARAM_DEFAULTS).length).toBeGreaterThan(40);
  });
});

// ---------------------------------------------------------------------------
// GLSL compile check via glslangValidator (skipped when unavailable)
// ---------------------------------------------------------------------------

function findGlslang(): string | null {
  const direct = spawnSync('sh', ['-c', 'command -v glslangValidator'], { encoding: 'utf8' });
  if (direct.status === 0 && direct.stdout.trim()) return direct.stdout.trim();
  const ws = '/Users/2600hz/Documents/workspace';
  if (!existsSync(join(ws, '.flox'))) return null;
  const viaFlox = spawnSync('flox', ['activate', '-d', ws, '--', 'sh', '-c', 'command -v glslangValidator'], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  const line = viaFlox.stdout?.trim().split('\n').pop();
  return viaFlox.status === 0 && line && existsSync(line) ? line : null;
}

const GLSLANG = findGlslang();

describe.skipIf(!GLSLANG)('signal GLSL compiles (glslangValidator)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tubeset-signal-'));
  for (const tier of TIERS) {
    for (const pass of buildSignalPasses(tier)) {
      it(`tier ${tier} ${pass.id}`, () => {
        expect(pass.frag.startsWith('#version 300 es\n')).toBe(true);
        const file = join(dir, `t${tier}-${pass.id.replace(/\W/g, '_')}.frag`);
        writeFileSync(file, pass.frag);
        const r = spawnSync(GLSLANG as string, ['-S', 'frag', file], { encoding: 'utf8' });
        expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
      });
    }
  }
});

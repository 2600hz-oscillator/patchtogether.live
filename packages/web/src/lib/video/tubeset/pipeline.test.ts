// TUBESET pipeline contract that a GL-free test can hold: scaled padded
// targets, the lazy-mip declarations (every pass that samples a mip chain says
// so in `mipInputs`, or it would read stale levels), and the bend scan's
// grouped schedule. The GPU side of the lazy-mip claim (lazy and eager mips
// give identical pixels on every preset) is in e2e/tests/tubeset-render-smoke.

import { describe, it, expect } from 'vitest';
import { targetSize } from './pipeline';
import { buildDisplayPasses, bloomBlurScale, glowScale } from './display-passes';
import { buildSignalPasses, rasterGeometry } from './signal-passes';
import { bendChunks, bendDelaySamples, bendLookback, bendStateWidth, rasterDerived, FS_SD_MHZ } from './signal-math';
import { blurScale } from './display-math';
import { TUBESET_PRESETS } from './presets';
import { TUBESET_DEFAULTS } from './params';
import type { PassCtx, RasterTier, TubesetPass, TubesetResolved } from './types';

const TIERS: RasterTier[] = [0, 1, 2];

function ctxFor(tier: RasterTier, p: TubesetResolved, W = 1024, H = 768): PassCtx {
  return { p, tier, raster: rasterGeometry(tier, W, H), outW: W, outH: H, srcW: W, srcH: H, time: 1, frame: 60, field: 0, dt: 1 / 60 };
}

/** Defaults, every preset, and a wide output (the only case the encoder reads the source above mip 0). */
function ctxs(tier: RasterTier): PassCtx[] {
  const all = [{}, ...TUBESET_PRESETS.map((pr) => pr.values)].map((v) => ({ ...TUBESET_DEFAULTS, ...v }) as TubesetResolved);
  return [...all.map((p) => ctxFor(tier, p)), ...all.map((p) => ctxFor(tier, p, 2560, 1440))];
}

/** Top-level comma split of a call's argument list starting at `open` (index of '('). */
function callArgs(src: string, open: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) {
        args.push(src.slice(start, i).trim());
        return args;
      }
    } else if (ch === ',' && depth === 1) {
      args.push(src.slice(start, i).trim());
      start = i + 1;
    }
  }
  throw new Error('unbalanced call');
}

/**
 * Samplers a fragment reads above mip level 0: textureLod / zeroOut (this
 * codebase's guarded textureLod) with a LOD that is not the literal 0, and any
 * implicit-LOD texture() call (which may minify). texelFetch is level-explicit.
 */
export function mipReadSamplers(frag: string): Set<string> {
  const out = new Set<string>();
  for (const m of frag.matchAll(/\b(textureLod|zeroOut|texture)\s*\(\s*(u_\w+)/g)) {
    const fn = m[1]!;
    const sampler = m[2]!;
    if (fn === 'texture') {
      out.add(sampler);
      continue;
    }
    const args = callArgs(frag, m.index! + m[0].indexOf('('));
    const lod = args[2] ?? '';
    if (!/^0(\.0*)?$/.test(lod)) out.add(sampler);
  }
  return out;
}

const samplerOf = (input: string) => `u_${input.replace(/[:.]/g, '_')}`;

/** Inputs of `pass` that can resolve to a mip-chained pipeline target (directly or through bypass aliases). */
function mipCapableInputs(pass: TubesetPass, passes: readonly TubesetPass[]): string[] {
  const byOut = new Map(passes.map((p) => [p.out, p]));
  const capable = (name: string, seen = new Set<string>()): boolean => {
    const producer = byOut.get(name.replace(/^prev:/, ''));
    if (!producer || seen.has(name)) return false;
    seen.add(name);
    return producer.target.mips === true || (producer.bypass !== undefined && capable(producer.bypass, seen));
  };
  return pass.inputs.filter((i) => capable(i));
}

/**
 * A function-valued declaration names an input only for the frames whose LOD
 * uniform is above 0 (the encoder, at a wide HI / SOURCE output), and it is
 * built per tier, so at SD it never names it although the fragment text still
 * has the variable-LOD read. The scan cannot see uniform values, so it counts
 * the input as declared if that pass's function names it at any tier; the test
 * below holds the function to the uniform it gates.
 */
const everDeclared = new Map<string, Set<string>>();
for (const t of TIERS) {
  for (const pass of [...buildSignalPasses(t), ...buildDisplayPasses()]) {
    const mi = pass.mipInputs;
    if (typeof mi !== 'function') continue;
    const set = everDeclared.get(pass.id) ?? new Set<string>();
    for (const c of ctxs(t)) for (const i of mi(c)) set.add(i);
    everDeclared.set(pass.id, set);
  }
}

function declared(pass: TubesetPass): Set<string> {
  const mi = pass.mipInputs;
  if (!mi) return new Set();
  if (typeof mi !== 'function') return new Set(mi);
  return everDeclared.get(pass.id) ?? new Set();
}

/** Mip-read violations of one graph: [undeclared reads, declared-but-never-mip-read]. */
function mipViolations(passes: readonly TubesetPass[]): { undeclared: string[]; unread: string[] } {
  const undeclared: string[] = [];
  const unread: string[] = [];
  for (const pass of passes) {
    const reads = mipReadSamplers(pass.frag);
    const dec = declared(pass);
    for (const input of mipCapableInputs(pass, passes)) {
      if (reads.has(samplerOf(input)) && !dec.has(input)) undeclared.push(`${pass.id} reads ${input} through mips`);
    }
    for (const input of dec) {
      if (!reads.has(samplerOf(input))) unread.push(`${pass.id} declares ${input} but never reads it above mip 0`);
    }
  }
  return { undeclared, unread };
}

describe('TUBESET pipeline: scaled padded targets', () => {
  it('a scaled padded target stores the same field at that fraction of the size', () => {
    const c = ctxFor(0, { ...TUBESET_DEFAULTS } as TubesetResolved);
    const pass = (scale?: number | ((ctx: PassCtx) => number)) =>
      ({ target: { size: { kind: 'padded', pad: 0.07, scale }, format: 'rgba16f' } }) as unknown as TubesetPass;
    const p = Math.round(0.07 * 768);
    expect(targetSize(pass(), c)).toEqual([1024 + 2 * p, 768 + 2 * p]);
    expect(targetSize(pass(0.5), c)).toEqual([Math.round((1024 + 2 * p) / 2), Math.round((768 + 2 * p) / 2)]);
    expect(targetSize(pass(() => 0.5), c)).toEqual(targetSize(pass(0.5), c));
  });

  it('blurs go to half size only once their taps read mip 1 or above', () => {
    expect(blurScale(0)).toBe(1);
    expect(blurScale(0.99)).toBe(1);
    expect(blurScale(1)).toBe(0.5);
    expect(blurScale(5.9)).toBe(0.5);
  });

  it('the glow and bloom blurs take the scale their own LODs give (per preset)', () => {
    const scales = new Set<number>();
    for (const c of ctxs(0)) {
      scales.add(glowScale(c));
      scales.add(bloomBlurScale(c));
    }
    // Every preset's blurs read mip >= 1 at 1024x768; a scale outside {0.5, 1} would be a bug.
    for (const s of scales) expect([0.5, 1]).toContain(s);
    expect(scales.has(0.5)).toBe(true);
  });
});

describe('TUBESET pipeline: lazy mips', () => {
  for (const tier of TIERS) {
    it(`tier ${tier}: every pass that samples a mip chain declares it in mipInputs, and only those`, () => {
      const passes = [...buildSignalPasses(tier), ...buildDisplayPasses()];
      const v = mipViolations(passes);
      expect(v.undeclared, 'stale-mip reads').toEqual([]);
      expect(v.unread, 'declared mip reads the fragment never makes').toEqual([]);
    });
  }

  it('the encoder declares its source mip read exactly when its LOD uniform is above 0', () => {
    let wide = 0;
    for (const tier of TIERS) {
      const enc = buildSignalPasses(tier).find((p) => p.id === 'sig.encode')!;
      for (const c of ctxs(tier)) {
        const lod = (enc.uniforms(c).u_enc2 as readonly number[])[0]!;
        const mi = typeof enc.mipInputs === 'function' ? enc.mipInputs(c) : enc.mipInputs ?? [];
        expect(mi.includes('sig.glowOut'), `tier ${tier} ${c.outW}px lod ${lod}`).toBe(lod > 0);
        if (lod > 0) wide++;
      }
    }
    expect(wide, 'the wide-output case was exercised').toBeGreaterThan(0);
  });

  it('the scan sees an undeclared mip read (negative control of the instrument)', () => {
    const passes = buildDisplayPasses().map((p) => (p.id === 'disp.glow' ? { ...p, mipInputs: undefined } : p));
    expect(mipViolations(passes).undeclared).toEqual(['disp.glow reads disp.emission through mips']);
    const lod0 = 'uniform sampler2D u_x; void main() { o_color = zeroOut(u_x, f(a, b), 0.0) + textureLod(u_x, uv, 0.0); }';
    expect([...mipReadSamplers(lod0)]).toEqual([]);
    const lodN = 'uniform sampler2D u_x; void main() { o_color = zeroOut(u_x, f(a, b), u_lod); }';
    expect([...mipReadSamplers(lodN)]).toEqual(['u_x']);
    expect([...mipReadSamplers('void main() { o_color = texture(u_y, v_uv); }')]).toEqual(['u_y']);
  });
});

describe('TUBESET bend scan: grouped schedule', () => {
  // Mirrors the index maths of bendStateFrag: iteration `it` fills columns
  // first..last from states written by earlier iterations. Every column a
  // group reads (chunkStart(c - 1)) must lie before the group, and the groups
  // must cover columns 1..max(1, NC - 1) exactly once.
  for (const tier of TIERS) {
    it(`tier ${tier}: every delay setting reads only states earlier iterations wrote`, () => {
      const d = rasterDerived(rasterGeometry(tier, 1024, 768));
      const fs = FS_SD_MHZ * d.sx;
      const { K, NC } = bendChunks(d.activeW, bendStateWidth(tier));
      const lastCol = Math.max(1, NC - 1);
      for (let us = 0; us <= 255 / fs + 0.01; us += 0.05) {
        const D = bendDelaySamples(us, fs);
        const back = bendLookback(D, K);
        // The shader's formula before it moved here: (max(D - 2, 0) + K - 1) / K.
        expect(back).toBe(Math.floor((Math.max(D - 2, 0) + K - 1) / K));
        const step = back + 1;
        const iters = Math.ceil(lastCol / step);
        const filled = new Map<number, number>();
        for (let it = 0; it < iters; it++) {
          const first = 1 + it * step;
          const last = Math.min(first + step - 1, lastCol);
          for (let c = first; c <= last; c++) {
            const s = Math.max(0, c - 1 - back);
            if (s > 0) expect(filled.get(s), `column ${c} reads ${s} (D=${D})`).toBeLessThan(it);
            expect(filled.has(c)).toBe(false);
            filled.set(c, it);
          }
        }
        expect(filled.size).toBe(lastCol);
      }
    });
  }
});

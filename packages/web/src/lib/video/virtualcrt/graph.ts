// packages/web/src/lib/video/virtualcrt/graph.ts
//
// VIRTUAL CRT's pass graph: TUBESET's passes, unchanged, with two passes
// spliced in and the display chain gated on Output.
//
//   sig.transportPre ─(renamed out: vc.preRaw)→ vc.circuit ─(out: sig.pre)→ resonator …
//   sig.lineState    ─(renamed out: vc.linesRaw)→ vc.lock  ─(out: sig.lines)→ demod, decode
//
// A spliced pass takes over the name its neighbour used to write, so every
// TUBESET pass downstream reads exactly the name it always read and no TUBESET
// shader changes. Each spliced pass switches itself off at rest and aliases
// the raw name, so at rest the graph is TUBESET's.
//
// The display passes run only on TUBE. On LINE each one is off and aliases
// its first input, so `disp.glass` resolves to the decoded signal and the
// module reads one name, VC_WET, in both modes. TUBESET's `disp.master` (its
// mix and trims) is left out: VIRTUAL CRT mixes in its own finish pass, so Mix
// 0 is the untouched input. Switching Output never rebuilds the graph; the
// pipeline already reads black history for a pass that comes back on.

import type { PassCtx, RasterTier, TubesetPass } from '../tubeset/types';
import { buildSignalPasses } from '../tubeset/signal-passes';
import { buildDisplayPasses } from '../tubeset/display-passes';
import { LEVEL, rasterDerived } from '../tubeset/signal-math';
import { CIRCUIT_FRAG, LOCK_FRAG } from './shaders';
import { VC_OUTPUT_TUBE } from './params';

/** The pipeline output VIRTUAL CRT reads: the tube picture on TUBE, the decoded signal on LINE. */
export const VC_WET = 'disp.glass';

/** B3NTB0X's AC-coupling leak per frame (b3ntb0x-dsp.ts AC_LEAK_ALPHA). */
export const VC_AC_LEAK = 0.08;

/**
 * Bias at full travel, in TUBESET's composite volts: the sync depth
 * (blank − sync tip, `LEVEL` in tubeset/signal-math.ts), so the top of the knob
 * lifts the sync tip to the blanking level and the receiver loses lock.
 * B3NTB0X added its ±1 as raw volts; on TUBESET's levels that whited the
 * picture out by 0.4 of the travel (measured on the real GPU, 2026-12-25).
 */
export const VC_BIAS_VOLTS = LEVEL.blank - LEVEL.syncTip;

const num = (p: PassCtx['p'], k: string, d: number): number => {
  const v = p[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
};

/** How far the circuit controls sit from rest (0 = every one at rest). */
export function circuitActivity(p: PassCtx['p']): number {
  return Math.max(
    Math.abs(num(p, 'fold', 0)),
    Math.abs(num(p, 'comb', 0)),
    num(p, 'crush', 0),
    Math.abs(num(p, 'ripple', 0)),
    Math.abs(num(p, 'drive', 1) - 1),
    Math.abs(num(p, 'bias', 0)),
    num(p, 'ac', 0),
    num(p, 'enhance', 0),
    num(p, 'starve', 0),
  );
}

/** The clipper fades in over the first 0.15 of travel, so the first touch doesn't jump. */
export function circuitEngage(activity: number): number {
  const t = Math.min(1, Math.max(0, activity / 0.15));
  return t * t * (3 - 2 * t);
}

/** Comb delay in raster samples: B3NTB0X's 6/32 of a colour cycle, at least one sample. */
export function combDelaySamples(samplesPerCycle: number): number {
  return Math.max(1, Math.round((samplesPerCycle * 6) / 32));
}

export function isTube(p: PassCtx['p']): boolean {
  return Math.round(num(p, 'output', VC_OUTPUT_TUBE)) === VC_OUTPUT_TUBE;
}

/** The circuit takes over transportPre's raster target, widened to four channels for the AC baseline. */
function circuitPass(raw: TubesetPass): TubesetPass {
  return {
    id: 'vc.circuit',
    out: 'sig.pre',
    inputs: ['vc.preRaw', 'prev:sig.pre'],
    target: { ...raw.target, format: 'rgba32f' },
    frag: CIRCUIT_FRAG,
    uniforms: (ctx) => {
      const p = ctx.p;
      const d = rasterDerived(ctx.raster);
      return {
        u_c1: [num(p, 'drive', 1), num(p, 'bias', 0) * VC_BIAS_VOLTS, num(p, 'ac', 0), num(p, 'enhance', 0)],
        u_c2: [num(p, 'fold', 0), num(p, 'comb', 0), num(p, 'crush', 0), num(p, 'ripple', 0)],
        u_c3: [num(p, 'starve', 0), circuitEngage(circuitActivity(p)), combDelaySamples(d.spc), VC_AC_LEAK],
        u_burst: [d.burst0, d.burst1],
      };
    },
    enabled: (ctx) => circuitActivity(ctx.p) > 0,
    bypass: 'vc.preRaw',
  };
}

/** The lock takes over lineState's per-line target as it is. */
function lockPass(raw: TubesetPass): TubesetPass {
  return {
    id: 'vc.lock',
    out: 'sig.lines',
    inputs: ['vc.linesRaw'],
    target: raw.target,
    frag: LOCK_FRAG,
    uniforms: (ctx) => ({ u_lock: Math.min(1, Math.max(0, num(ctx.p, 'lock', 0))) }),
    enabled: (ctx) => num(ctx.p, 'lock', 0) > 0,
    bypass: 'vc.linesRaw',
  };
}

/** Every pass of the module for one raster tier, in execution order. */
export function virtualcrtPasses(tier: RasterTier): TubesetPass[] {
  const out: TubesetPass[] = [];
  for (const p of buildSignalPasses(tier)) {
    if (p.id === 'sig.transportPre') {
      out.push({ ...p, out: 'vc.preRaw' }, circuitPass(p));
    } else if (p.id === 'sig.lineState') {
      out.push({ ...p, out: 'vc.linesRaw' }, lockPass(p));
    } else {
      out.push(p);
    }
  }
  for (const p of buildDisplayPasses()) {
    if (p.id === 'disp.master') continue;
    const own = p.enabled;
    out.push({
      ...p,
      enabled: (ctx) => isTube(ctx.p) && (own ? own(ctx) : true),
      bypass: p.bypass ?? p.inputs[0]!,
    });
  }
  return out;
}

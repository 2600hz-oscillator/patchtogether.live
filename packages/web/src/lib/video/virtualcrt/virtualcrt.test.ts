// VIRTUAL CRT: the control table, the pass graph splices, the MOD slots and
// the shaders. The factory is covered in `../modules/virtualcrt.test.ts`; the
// picture itself on a real GPU in `e2e/tests/virtualcrt-render-smoke.spec.ts`.

import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PassCtx, RasterTier, TubesetPass } from '../tubeset/types';
import { TUBESET_DEFAULTS, TUBESET_PARAMS } from '../tubeset/params';
import { TUBESET_PRESETS } from '../tubeset/presets';
import { TUBESET_MOD_DESTINATIONS } from '../tubeset/mod-slots';
import { resolveParams } from '../tubeset/macros';
import { rasterGeometry } from '../tubeset/signal-passes';
import { samplerName } from '../tubeset/pipeline';
import { tubesetPasses } from '../modules/tubeset';
import { resolveVirtualCrt } from '../modules/virtualcrt';
import {
  VC_CV_PARAMS,
  VC_DEFAULTS,
  VC_MOD_DESTINATIONS,
  VC_NEW_PARAMS,
  VC_NO_USER_CONTROL,
  VC_PAGES,
  VC_PARAMS,
  VC_PARAM_BY_KEY,
  VC_PRESETS,
  VC_PRESET_NAMES,
  VC_STAMP_KEYS,
} from './params';
import { VC_MOD_PARAM_DEFS, applyVcModSlots, vcModDestinationKey, vcModEligible } from './mod-slots';
import { VC_WET, circuitActivity, circuitEngage, combDelaySamples, virtualcrtPasses } from './graph';
import { CIRCUIT_FRAG, FINISH_FRAG, LITE_FRAG, LOCK_FRAG, PRE_FRAG } from './shaders';

const TIERS: readonly RasterTier[] = [0, 1, 2];

function ctxOf(tier: RasterTier, p: Readonly<Record<string, number>>, W = 1024, H = 768): PassCtx {
  return {
    p,
    tier,
    raster: rasterGeometry(tier, W, H),
    outW: W,
    outH: H,
    srcW: W,
    srcH: H,
    time: 2,
    frame: 5,
    field: 1,
    dt: 1 / 60,
  };
}
const vcCtx = (tier: RasterTier, raw: Record<string, number> = {}) => ctxOf(tier, resolveVirtualCrt({ ...VC_DEFAULTS, ...raw }));
const tsCtx = (tier: RasterTier, raw: Record<string, number> = {}) => ctxOf(tier, resolveParams({ ...TUBESET_DEFAULTS, ...raw }));

const enabledIds = (passes: readonly TubesetPass[], ctx: PassCtx): string[] =>
  passes.filter((p) => !p.enabled || p.enabled(ctx)).map((p) => p.id);

/** What each pipeline name resolves to this frame: the id of the pass that drew it, or a static. */
function resolveNames(passes: readonly TubesetPass[], ctx: PassCtx): Map<string, string> {
  const bound = new Map<string, string>([['source', 'source'], ['mask', 'mask']]);
  for (const p of passes) {
    const on = p.enabled ? p.enabled(ctx) : true;
    bound.set(p.out, on ? p.id : bound.get(p.bypass!)!);
  }
  return bound;
}

// ── controls ────────────────────────────────────────────────────────────────

describe('VIRTUAL CRT controls', () => {
  it('keys are unique and every default sits in its range', () => {
    const keys = VC_PARAMS.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const p of VC_PARAMS) {
      expect(p.defaultValue, p.key).toBeGreaterThanOrEqual(p.min);
      expect(p.defaultValue, p.key).toBeLessThanOrEqual(p.max);
      expect(p.help.length, `${p.key} help`).toBeGreaterThan(10);
    }
  });

  it('keeps every TUBESET control with its range and default; only the preset bank grows', () => {
    for (const t of TUBESET_PARAMS) {
      const v = VC_PARAM_BY_KEY.get(t.key)!;
      expect(v, t.key).toBeDefined();
      expect([v.min, v.defaultValue, v.curve], t.key).toEqual([t.min, t.defaultValue, t.curve]);
      if (t.key === 'preset') expect(v.max).toBe(VC_PRESET_NAMES.length - 1);
      else expect(v.max, t.key).toBe(t.max);
    }
    const preset = VC_PARAM_BY_KEY.get('preset')!;
    expect(preset.options!.map((o) => o.label)).toEqual([...VC_PRESET_NAMES]);
    expect(VC_PRESET_NAMES.slice(-2)).toEqual(['BENTBOX', 'B3NTB0X']);
  });

  it('a fresh module resolves to exactly what TUBESET resolves at INIT', () => {
    const vc = resolveVirtualCrt(VC_DEFAULTS);
    const ts = resolveParams(TUBESET_DEFAULTS);
    for (const [k, v] of Object.entries(ts)) expect(vc[k], k).toBe(v);
  });

  it('LINE and Lite resolve Character as 0, so its jitter and bloom nudges cannot move a picture with no tube', () => {
    const raw = { ...VC_DEFAULTS, tube: 1 };
    const tube = resolveVirtualCrt({ ...raw, output: 0 });
    const line = resolveVirtualCrt({ ...raw, output: 1 });
    const lite = resolveVirtualCrt({ ...raw, lite: 1 });
    expect(tube.tube).toBe(1);
    expect([line.tube, lite.tube]).toEqual([0, 0]);
    expect(line.jitter).toBeLessThan(tube.jitter!);
    expect(line.jitter).toBe(resolveParams({ ...TUBESET_DEFAULTS, tube: 0 }).jitter);
    expect(lite.phosphorBloom, 'Lite reads Cell Bloom as set').toBe(resolveParams({ ...TUBESET_DEFAULTS, tube: 0 }).phosphorBloom);
    expect(tube.phosphorBloom, 'positive control: on TUBE Character adds bloom').toBeGreaterThan(lite.phosphorBloom!);
  });

  it('Bias at full travel lifts the signal by the sync depth, no more', () => {
    const c1 = (bias: number) => {
      const pass = virtualcrtPasses(0).find((p) => p.id === 'vc.circuit')!;
      return pass.uniforms(vcCtx(0, { bias })).u_c1 as number[];
    };
    expect(c1(1)[1]).toBeCloseTo(0.4, 9);
    expect(c1(-0.5)[1]).toBeCloseTo(-0.2, 9);
  });

  it('every visible control is on exactly one page; the hidden ones on none', () => {
    const hidden = new Set(['freeze', ...VC_NO_USER_CONTROL.map((n) => n.param)]);
    const onPages = VC_PAGES.flatMap((pg) => pg.keys);
    expect(new Set(onPages).size, 'no control twice').toBe(onPages.length);
    expect([...onPages].sort()).toEqual(VC_PARAMS.map((p) => p.key).filter((k) => !hidden.has(k)).sort());
    for (const pg of VC_PAGES) {
      for (const c of pg.clusters ?? []) for (const k of c.controls) expect(pg.keys, `${pg.id} cluster ${k}`).toContain(k);
    }
    expect(VC_PAGES[0]!.keys).toEqual([
      'preset', 'output', 'lite', 'dryWet', 'lineTear', 'wobble', 'tint', 'solar', 'fold', 'crush', 'mirrorX', 'mirrorY',
    ]);
  });

  it('CV jacks land on real continuous controls: TUBESET\'s twelve first', () => {
    expect(VC_CV_PARAMS.slice(0, 12)).toEqual([
      'dryWet', 'macroColor', 'macroBend', 'macroDamage', 'macroNoise', 'macroWaves',
      'macroScreen', 'macroCapture', 'macroConverge', 'macroGlass', 'circuitBend', 'geoCurve',
    ]);
    for (const k of VC_CV_PARAMS) expect(VC_PARAM_BY_KEY.get(k)?.curve, k).not.toBe('discrete');
  });
});

// ── presets ─────────────────────────────────────────────────────────────────

describe('VIRTUAL CRT presets', () => {
  it('fourteen full stamps, every value in range', () => {
    expect(VC_PRESETS.map((p) => p.name)).toEqual([...VC_PRESET_NAMES]);
    for (const p of VC_PRESETS) {
      expect(Object.keys(p.values).sort(), p.name).toEqual([...VC_STAMP_KEYS].sort());
      for (const [k, v] of Object.entries(p.values)) {
        const s = VC_PARAM_BY_KEY.get(k)!;
        expect(v >= s.min && v <= s.max, `${p.name} ${k}=${v}`).toBe(true);
      }
    }
  });

  it('TUBESET\'s twelve are TUBESET\'s looks with every new control at rest', () => {
    const fresh = new Set(VC_NEW_PARAMS.map((p) => p.key));
    TUBESET_PRESETS.forEach((t, i) => {
      const v = VC_PRESETS[i]!;
      expect(v.name).toBe(t.name);
      for (const [k, x] of Object.entries(t.values)) expect(v.values[k], `${t.name} ${k}`).toBe(x);
      for (const k of fresh) if (k in v.values) expect(v.values[k], `${t.name} ${k}`).toBe(VC_DEFAULTS[k]);
    });
  });

  it('BENTBOX recalls Lite at 240 lines; B3NTB0X the full set with the circuit on a grille', () => {
    const bb = VC_PRESETS.find((p) => p.name === 'BENTBOX')!.values;
    expect([bb.lite, bb.liteLines, bb.dryWet]).toEqual([1, 0, 1]);
    const b3 = VC_PRESETS.find((p) => p.name === 'B3NTB0X')!.values;
    expect([b3.lite, b3.output, b3.displayType]).toEqual([0, 0, 1]);
    expect(circuitActivity(resolveVirtualCrt(b3))).toBeGreaterThan(0.15);
  });
});

// ── MOD slots ───────────────────────────────────────────────────────────────

describe('VIRTUAL CRT MOD slots', () => {
  it('destinations are TUBESET\'s list in order, then the new continuous controls', () => {
    expect(VC_MOD_DESTINATIONS.slice(0, TUBESET_MOD_DESTINATIONS.length)).toEqual([...TUBESET_MOD_DESTINATIONS]);
    expect(new Set(VC_MOD_DESTINATIONS).size).toBe(VC_MOD_DESTINATIONS.length);
    for (const k of VC_MOD_DESTINATIONS) {
      const p = VC_PARAM_BY_KEY.get(k);
      expect(p, k).toBeDefined();
      expect(vcModEligible(p!), k).toBe(true);
    }
    // Every continuous new control is reachable.
    for (const p of VC_NEW_PARAMS) if (vcModEligible(p)) expect(VC_MOD_DESTINATIONS, p.key).toContain(p.key);
  });

  it('a slot on a new control moves it; depth 0 is the negative control', () => {
    const fold = VC_MOD_DESTINATIONS.indexOf('fold') + 1;
    const raw = { ...VC_DEFAULTS, modDest1: fold, modDepth1: 0.5 };
    expect(vcModDestinationKey(fold)).toBe('fold');
    // Depth 0.5 at full CV moves half the travel: Fold runs −1..1, so 0 → 1.
    expect(applyVcModSlots(raw, [1]).fold).toBeCloseTo(1, 9);
    expect(applyVcModSlots(raw, [-0.5]).fold).toBeCloseTo(-0.5, 9);
    const off = { ...raw, modDepth1: 0 };
    expect(applyVcModSlots(off, [1]), 'depth 0 returns the record untouched').toBe(off);
    const dest = VC_MOD_PARAM_DEFS.find((d) => d.id === 'modDest1')!;
    expect(dest.max).toBe(VC_MOD_DESTINATIONS.length);
    expect(dest.options!.length).toBe(VC_MOD_DESTINATIONS.length + 1);
  });
});

// ── pass graph ──────────────────────────────────────────────────────────────

describe('VIRTUAL CRT pass graph', () => {
  for (const tier of TIERS) {
    it(`tier ${tier}: every input resolves to an earlier out, a static or history`, () => {
      const passes = virtualcrtPasses(tier);
      const outs = new Set(passes.map((p) => p.out));
      const seen = new Set<string>(['source', 'mask']);
      for (const p of passes) {
        for (const i of p.inputs) {
          if (i === 'self') expect(p.iterations, p.id).toBeDefined();
          else if (i.startsWith('prev:')) expect(outs.has(i.slice(5)), `${p.id} ${i}`).toBe(true);
          else expect(seen.has(i), `${p.id} reads ${i} before it is produced`).toBe(true);
          expect(p.frag.includes(samplerName(i)), `${p.id} declares ${samplerName(i)}`).toBe(true);
        }
        if (p.enabled) expect(seen.has(p.bypass!), `${p.id} bypass ${p.bypass}`).toBe(true);
        seen.add(p.out);
      }
      expect(outs.has(VC_WET)).toBe(true);
      expect(passes.some((p) => p.id === 'disp.master'), 'VIRTUAL CRT mixes in its own finish pass').toBe(false);
    });

    it(`tier ${tier}: TUBESET's passes unchanged, the circuit after the tape and the lock after the line state`, () => {
      const ts = tubesetPasses(tier).filter((p) => p.id !== 'disp.master');
      const vc = virtualcrtPasses(tier);
      expect(vc.map((p) => p.id)).toEqual(
        ts.flatMap((p) => (p.id === 'sig.transportPre' ? [p.id, 'vc.circuit'] : p.id === 'sig.lineState' ? [p.id, 'vc.lock'] : [p.id])),
      );
      for (const t of ts) {
        const v = vc.find((p) => p.id === t.id)!;
        expect(v.frag, t.id).toBe(t.frag);
        expect(v.inputs, t.id).toEqual(t.inputs);
      }
      const byId = new Map(vc.map((p) => [p.id, p]));
      expect([byId.get('sig.transportPre')!.out, byId.get('vc.circuit')!.out]).toEqual(['vc.preRaw', 'sig.pre']);
      expect([byId.get('sig.lineState')!.out, byId.get('vc.lock')!.out]).toEqual(['vc.linesRaw', 'sig.lines']);
    });

    it(`tier ${tier}: at rest it runs exactly TUBESET's passes with TUBESET's uniforms`, () => {
      const vc = vcCtx(tier, { rasterTier: tier });
      const ts = tsCtx(tier, { rasterTier: tier });
      const tsPasses = tubesetPasses(tier);
      expect(enabledIds(virtualcrtPasses(tier), vc)).toEqual(enabledIds(tsPasses, ts).filter((id) => id !== 'disp.master'));
      expect(enabledIds(tsPasses, ts), 'TUBESET at rest skips its master too').not.toContain('disp.master');
      for (const p of virtualcrtPasses(tier)) {
        const t = tsPasses.find((x) => x.id === p.id);
        if (!t || (p.enabled && !p.enabled(vc))) continue;
        expect(p.uniforms(vc), p.id).toEqual(t.uniforms(ts));
      }
    });
  }

  it('LINE skips every display pass and hands out the decoded signal', () => {
    const passes = virtualcrtPasses(0);
    const line = vcCtx(0, { output: 1 });
    expect(enabledIds(passes, line).filter((id) => id.startsWith('disp.'))).toEqual([]);
    expect(resolveNames(passes, line).get(VC_WET)).toBe(resolveNames(passes, line).get('decoded'));
    // Positive control: TUBE draws the glass itself.
    expect(resolveNames(passes, vcCtx(0)).get(VC_WET)).toBe('disp.glass');
  });

  it('the circuit runs only once a circuit control moves; Lock only above 0', () => {
    const passes = virtualcrtPasses(0);
    const on = (raw: Record<string, number>) => enabledIds(passes, vcCtx(0, raw));
    expect(on({})).not.toContain('vc.circuit');
    expect(on({})).not.toContain('vc.lock');
    for (const [k, v] of [['fold', -0.2], ['comb', 0.3], ['crush', 0.1], ['ripple', -0.4], ['drive', 1.5], ['drive', 0.5],
      ['bias', 0.1], ['ac', 0.2], ['enhance', 0.2], ['starve', 0.3]] as const) {
      expect(on({ [k]: v }), `${k}=${v}`).toContain('vc.circuit');
    }
    expect(on({ lock: 0.5 })).toContain('vc.lock');
    // Picture bends do not touch the circuit (they run ahead of the encoder).
    expect(on({ lineTear: 1, solar: 1, tint: 90 })).not.toContain('vc.circuit');
  });

  it('the clipper fades in over the first 0.15 of travel', () => {
    expect(circuitEngage(0)).toBe(0);
    expect(circuitEngage(0.075)).toBeCloseTo(0.5, 9);
    expect(circuitEngage(0.15)).toBe(1);
    expect(circuitEngage(2)).toBe(1);
    expect(circuitActivity(resolveVirtualCrt(VC_DEFAULTS))).toBe(0);
  });

  it('comb delay scales with the raster: 6/32 of a colour cycle, at least one sample', () => {
    expect(combDelaySamples(4)).toBe(1);
    expect(combDelaySamples(8)).toBe(2);
    expect(combDelaySamples(0.1)).toBe(1);
  });

  it('every preset gives finite uniforms in every pass it runs, at its own tier', () => {
    for (const preset of VC_PRESETS) {
      const tier = preset.values.rasterTier as RasterTier;
      const ctx = vcCtx(tier, preset.values);
      for (const p of virtualcrtPasses(tier)) {
        if (p.enabled && !p.enabled(ctx)) continue;
        for (const [k, v] of Object.entries(p.uniforms(ctx))) {
          for (const x of typeof v === 'number' ? [v] : v) expect(Number.isFinite(x), `${preset.name} ${p.id}.${k}`).toBe(true);
        }
      }
    }
  });
});

// ── shaders ─────────────────────────────────────────────────────────────────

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

describe.skipIf(!GLSLANG)('VIRTUAL CRT GLSL compiles (glslangValidator)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'virtualcrt-'));
  for (const [name, src] of Object.entries({ PRE_FRAG, FINISH_FRAG, LITE_FRAG, CIRCUIT_FRAG, LOCK_FRAG })) {
    it(name, () => {
      expect(src.startsWith('#version 300 es\n')).toBe(true);
      const file = join(dir, `${name}.frag`);
      writeFileSync(file, src);
      const r = spawnSync(GLSLANG as string, ['-S', 'frag', file], { encoding: 'utf8' });
      expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    });
  }
});

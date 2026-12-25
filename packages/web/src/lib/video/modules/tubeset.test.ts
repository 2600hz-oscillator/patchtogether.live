import { describe, expect, it, vi } from 'vitest';
import type { VideoEngineContext, VideoFrameContext } from '$lib/video/engine';
import type { ModuleNode } from '$lib/graph/types';
import { tubesetDef, tubesetPasses, TUBESET_CV_PARAMS } from './tubeset';
import { TUBESET_GROUPS } from '../tubeset/params';
import { TUBESET_PRESETS } from '../tubeset/presets';
import { TUBESET_MOD_DESTINATIONS, TUBESET_MOD_FACE_KEYS, TUBESET_MOD_INPUTS, TUBESET_MOD_SLOTS } from '../tubeset/mod-slots';
import { resolveParams } from '../tubeset/macros';
import { rasterGeometry } from '../tubeset/signal-passes';
import { samplerName, targetSize } from '../tubeset/pipeline';
import type { PassCtx, RasterTier } from '../tubeset/types';

// ── def shape ───────────────────────────────────────────────────────────────

describe('tubesetDef shape', () => {
  it('is a video processor: one video in, one video out, CV jacks onto real params', () => {
    expect(tubesetDef.type).toBe('tubeset');
    expect(tubesetDef.domain).toBe('video');
    expect(tubesetDef.inputs.filter((p) => p.type === 'video').map((p) => p.id)).toEqual(['in']);
    expect(tubesetDef.outputs).toEqual([{ id: 'out', type: 'video' }]);
    const ids = new Set(tubesetDef.params.map((p) => p.id));
    for (const port of tubesetDef.inputs.filter((p) => p.type === 'cv')) {
      expect(ids.has(port.paramTarget!), `${port.id} → ${port.paramTarget}`).toBe(true);
    }
    expect(tubesetDef.inputs.filter((p) => p.type === 'cv').map((p) => p.id)).toEqual([
      ...TUBESET_CV_PARAMS,
      ...TUBESET_MOD_INPUTS.map((p) => p.id),
    ]);
    // No CV on the preset: CV would bypass the graph-macro recall.
    expect(tubesetDef.inputs.some((p) => p.paramTarget === 'preset')).toBe(false);
  });

  it('every default is inside its range; discrete params have an option per step', () => {
    for (const p of tubesetDef.params) {
      expect(p.defaultValue, p.id).toBeGreaterThanOrEqual(p.min);
      expect(p.defaultValue, p.id).toBeLessThanOrEqual(p.max);
      if (p.curve === 'discrete' && p.options) {
        expect(p.options.map((o) => o.value), p.id).toEqual(
          Array.from({ length: p.max - p.min + 1 }, (_, i) => p.min + i),
        );
      }
    }
  });

  it('face ranks every param except freeze / modIn exactly once, pages = the 10 groups + MOD', () => {
    const face = tubesetDef.face!;
    const hidden = ['freeze', ...TUBESET_MOD_SLOTS.map((n) => `modIn${n}`)];
    const ranked = [...face.order].sort();
    const expected = tubesetDef.params.map((p) => p.id).filter((id) => !hidden.includes(id)).sort();
    expect(ranked).toEqual(expected);
    expect(face.order.slice(0, 2)).toEqual(['preset', 'dryWet']);
    expect(face.pages!.map((p) => p.id)).toEqual([...TUBESET_GROUPS.map((g) => g.id), 'mod']);
    expect(face.pages!.at(-1)!.controls).toEqual(TUBESET_MOD_FACE_KEYS);
    expect(face.glyph).toBe('none');
    expect(face.extension).toBe('tubeset');
    expect(tubesetDef.noUserControl!.map((n) => n.param)).toEqual(hidden);
  });

  it('docs cover every port and every param', () => {
    const d = tubesetDef.docs!;
    for (const p of tubesetDef.inputs) expect(d.inputs?.[p.id], p.id).toBeTruthy();
    for (const p of tubesetDef.outputs) expect(d.outputs?.[p.id], p.id).toBeTruthy();
    for (const p of tubesetDef.params) expect(d.controls?.[p.id], p.id).toBeTruthy();
  });
});

// ── pass graph (what the pipeline executes) ─────────────────────────────────

function passCtx(tier: RasterTier, raw: Record<string, number> = {}, W = 1024, H = 768): PassCtx {
  return {
    p: resolveParams(raw),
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

describe('tubeset pass graph', () => {
  for (const tier of [0, 1, 2] as const) {
    it(`tier ${tier}: every input resolves to an earlier out / source / mask / prev: / self`, () => {
      const passes = tubesetPasses(tier);
      const outs = new Set(passes.map((p) => p.out));
      const seen = new Set<string>(['source', 'mask']);
      for (const p of passes) {
        for (const i of p.inputs) {
          if (i === 'self') {
            expect(p.iterations, `${p.id} reads self`).toBeDefined();
          } else if (i.startsWith('prev:')) {
            expect(outs.has(i.slice(5)), `${p.id} ${i}`).toBe(true);
          } else {
            expect(seen.has(i), `${p.id} reads ${i} before it is produced`).toBe(true);
          }
          // Every bound input has a sampler in the shader.
          expect(p.frag.includes(samplerName(i)), `${p.id} declares ${samplerName(i)}`).toBe(true);
        }
        if (p.bypass) expect(seen.has(p.bypass), `${p.id} bypass ${p.bypass}`).toBe(true);
        seen.add(p.out);
      }
      expect(passes[passes.length - 1]!.out).toBe('final');
      expect(outs.has('decoded')).toBe(true);
    });
  }

  it('padded display targets are out + 2·round(0.07·outH) per axis', () => {
    const crt = tubesetPasses(0).find((p) => p.id === 'disp.crt')!;
    const pad = Math.round(0.07 * 768);
    expect(targetSize(crt, passCtx(0))).toEqual([1024 + 2 * pad, 768 + 2 * pad]);
  });

  it('every preset resolves to finite uniforms in every enabled pass', () => {
    for (const preset of TUBESET_PRESETS) {
      const tier = preset.values.rasterTier as RasterTier;
      const ctx = passCtx(tier, preset.values);
      for (const p of tubesetPasses(tier)) {
        if (p.enabled && !p.enabled(ctx)) continue;
        for (const [k, v] of Object.entries(p.uniforms(ctx))) {
          const arr = typeof v === 'number' ? [v] : v;
          for (const x of arr) expect(Number.isFinite(x), `${preset.name} ${p.id}.${k}`).toBe(true);
        }
        if (p.iterations) expect(p.iterations(ctx)).toBeGreaterThanOrEqual(1);
      }
    }
  });
});

// ── factory with a fake GL ──────────────────────────────────────────────────

function makeFakeGl(): { gl: WebGL2RenderingContext; calls: Map<string, number> } {
  const calls = new Map<string, number>();
  const gl = new Proxy(
    {},
    {
      get: (_t, prop) => {
        const p = String(prop);
        if (/^[A-Z_0-9]+$/.test(p)) return p.length; // GL enums: any stable number
        return (...args: unknown[]) => {
          calls.set(p, (calls.get(p) ?? 0) + 1);
          if (p.startsWith('create') || p === 'getUniformLocation') return {};
          if (p === 'checkFramebufferStatus') return 'FRAMEBUFFER_COMPLETE'.length;
          if (p === 'getProgramParameter') return args[1] === 'ACTIVE_UNIFORMS'.length ? 0 : true;
          if (p === 'getShaderParameter') return true;
          if (p === 'getExtension') return {};
          return 0;
        };
      },
    },
  ) as unknown as WebGL2RenderingContext;
  return { gl, calls };
}

function makeCtx(gl: WebGL2RenderingContext): VideoEngineContext {
  return {
    gl,
    res: { width: 1024, height: 768 },
    compileFragment: () => ({}) as WebGLProgram,
    createFbo: () => ({ fbo: {} as WebGLFramebuffer, texture: {} as WebGLTexture }),
    drawFullscreenQuad: vi.fn(),
  };
}

const node = (params: Record<string, number> = {}) =>
  ({ id: 'ts', type: 'tubeset', domain: 'video', position: { x: 0, y: 0 }, params }) as unknown as ModuleNode;

function frame(gl: WebGL2RenderingContext, time: number, n: number): VideoFrameContext {
  return { gl, time, frame: n, getInputTexture: () => null };
}

describe('tubeset factory', () => {
  it('setParam → readParam round-trips; node params seed the engine', () => {
    const { gl } = makeFakeGl();
    const h = tubesetDef.factory(makeCtx(gl), node({ geoCurve: 0.4 }));
    try {
      expect(h.readParam('geoCurve')).toBe(0.4);
      h.setParam('phosphor', 0.7);
      expect(h.readParam('phosphor')).toBe(0.7);
      h.setParam('preset', 3);
      expect(h.readParam('preset')).toBe(3);
      h.setParam('notAParam', 1);
      expect(h.readParam('notAParam')).toBeUndefined();
    } finally {
      h.dispose();
    }
  });

  it('draws every enabled pass plus the present pass; tier switch rebuilds; dispose is idempotent', () => {
    const { gl } = makeFakeGl();
    const ctx = makeCtx(gl);
    const h = tubesetDef.factory(ctx, node());
    const quad = ctx.drawFullscreenQuad as ReturnType<typeof vi.fn>;
    h.surface.draw(frame(gl, 1, 0));
    const pc = passCtx(0);
    const expected = tubesetPasses(0)
      .filter((p) => !p.enabled || p.enabled(pc))
      .reduce((n, p) => n + (p.iterations ? p.iterations(pc) : 1), 0);
    expect(quad.mock.calls.length).toBe(expected + 1);
    expect(h.read?.('framesElapsed')).toBe(1);
    h.setParam('rasterTier', 2);
    h.surface.draw(frame(gl, 1.016, 1));
    expect(h.read?.('tier')).toBe(2);
    h.surface.resize?.(1366, 768);
    h.dispose();
    expect(() => h.dispose()).not.toThrow();
  });

  it('mod slots: a MOD jack value reaches its destination per frame; readParam keeps the base', () => {
    const { gl } = makeFakeGl();
    const h = tubesetDef.factory(makeCtx(gl), node());
    const eff = () => h.read?.('effective') as Record<string, number>;
    try {
      const geo = TUBESET_MOD_DESTINATIONS.indexOf('geoCurve') + 1;
      h.setParam('modDest1', geo);
      h.setParam('modDepth1', 0.5);
      h.surface.draw(frame(gl, 1, 0));
      expect(eff().geoCurve, 'no cable → no move').toBe(0);
      h.setParam('modIn1', 1); // what the cv bridge writes
      h.surface.draw(frame(gl, 1.016, 1));
      expect(eff().geoCurve).toBeCloseTo(0.5, 9);
      expect(h.readParam('geoCurve'), 'the stored knob is untouched').toBe(0);
      expect(h.readParam('modIn1')).toBe(1);
      h.setParam('modDepth1', 0);
      h.surface.draw(frame(gl, 1.032, 2));
      expect(eff().geoCurve, 'depth 0 = negative control').toBe(0);
    } finally {
      h.dispose();
    }
  });

  it('freeze holds the last frame (no redraw) until a param changes', () => {
    const { gl } = makeFakeGl();
    const ctx = makeCtx(gl);
    const h = tubesetDef.factory(ctx, node({ freeze: 1 }));
    const quad = ctx.drawFullscreenQuad as ReturnType<typeof vi.fn>;
    try {
      h.surface.draw(frame(gl, 1, 0));
      const after1 = quad.mock.calls.length;
      expect(after1).toBeGreaterThan(0);
      h.surface.draw(frame(gl, 2, 1));
      h.surface.draw(frame(gl, 3, 2));
      expect(quad.mock.calls.length, 'held while frozen').toBe(after1);
      h.setParam('phosphor', 0.5);
      h.surface.draw(frame(gl, 4, 3));
      expect(quad.mock.calls.length, 'one redraw after an edit').toBeGreaterThan(after1);
    } finally {
      h.dispose();
    }
  });
});

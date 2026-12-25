// VIRTUAL CRT: the def and the factory, with a fake GL that records every
// draw and every uniform write. The picture itself is checked on a real GPU in
// `e2e/tests/virtualcrt-render-smoke.spec.ts`.

import { describe, expect, it, vi } from 'vitest';
import type { VideoEngineContext, VideoFrameContext } from '$lib/video/engine';
import type { ModuleNode } from '$lib/graph/types';
import { rasterGeometry } from '../tubeset/signal-passes';
import { TUBESET_MOD_INPUTS, TUBESET_MOD_SLOTS } from '../tubeset/mod-slots';
import type { PassCtx, RasterTier } from '../tubeset/types';
import { VC_CV_PARAMS, VC_DEFAULTS, VC_MOD_DESTINATIONS, VC_PAGES } from '../virtualcrt/params';
import { VC_MOD_FACE_KEYS } from '../virtualcrt/mod-slots';
import { virtualcrtPasses } from '../virtualcrt/graph';
import { FINISH_FRAG, LITE_FRAG, PRE_FRAG } from '../virtualcrt/shaders';
import { resolveVirtualCrt, virtualcrtDef } from './virtualcrt';

// ── def shape ───────────────────────────────────────────────────────────────

describe('virtualcrtDef shape', () => {
  it('one video in, one video out; CV, MOD and mirror-gate jacks land on real params', () => {
    expect(virtualcrtDef.type).toBe('virtualcrt');
    expect(virtualcrtDef.palette).toEqual({ top: 'Video modules', sub: 'Processors' });
    expect(virtualcrtDef.inputs.filter((p) => p.type === 'video').map((p) => p.id)).toEqual(['in']);
    expect(virtualcrtDef.outputs).toEqual([{ id: 'out', type: 'video' }]);
    const ids = new Set(virtualcrtDef.params.map((p) => p.id));
    for (const port of virtualcrtDef.inputs.filter((p) => p.type === 'cv')) {
      expect(ids.has(port.paramTarget!), `${port.id} → ${port.paramTarget}`).toBe(true);
    }
    expect(virtualcrtDef.inputs.filter((p) => p.type === 'cv').map((p) => p.id)).toEqual([
      ...VC_CV_PARAMS,
      ...TUBESET_MOD_INPUTS.map((p) => p.id),
      'mirror_x_gate',
      'mirror_y_gate',
    ]);
    expect(virtualcrtDef.inputs.some((p) => p.paramTarget === 'preset'), 'no CV on the preset').toBe(false);
  });

  it('every default is inside its range; discrete params have an option per step or are 0/1', () => {
    for (const p of virtualcrtDef.params) {
      expect(p.defaultValue, p.id).toBeGreaterThanOrEqual(p.min);
      expect(p.defaultValue, p.id).toBeLessThanOrEqual(p.max);
      if (p.curve === 'discrete' && p.options) {
        expect(p.options.map((o) => o.value), p.id).toEqual(Array.from({ length: p.max - p.min + 1 }, (_, i) => p.min + i));
      }
    }
  });

  it('face ranks every visible param once; pages = the thirteen; lane tier is Mix, Tear, Fold', () => {
    const face = virtualcrtDef.face!;
    const hidden = virtualcrtDef.noUserControl!.map((n) => n.param);
    expect(hidden).toEqual(['freeze', 'mirrorXGate', 'mirrorYGate', ...TUBESET_MOD_SLOTS.map((n) => `modIn${n}`)]);
    const expected = virtualcrtDef.params.map((p) => p.id).filter((id) => !hidden.includes(id)).sort();
    expect([...face.order].sort()).toEqual(expected);
    expect(face.order.slice(0, 3)).toEqual(['dryWet', 'lineTear', 'fold']);
    expect(face.pages!.map((p) => p.id)).toEqual([...VC_PAGES.map((p) => p.id), 'mod']);
    expect(face.pages!.at(-1)!.controls).toEqual(VC_MOD_FACE_KEYS);
    expect(face.glyph).toBe('none');
    expect(face.extension).toBe('virtualcrt');
  });

  it('docs cover every port and every param', () => {
    const d = virtualcrtDef.docs!;
    for (const p of virtualcrtDef.inputs) expect(d.inputs?.[p.id], p.id).toBeTruthy();
    for (const p of virtualcrtDef.outputs) expect(d.outputs?.[p.id], p.id).toBeTruthy();
    for (const p of virtualcrtDef.params) expect(d.controls?.[p.id], p.id).toBeTruthy();
  });
});

// ── factory with a fake GL ──────────────────────────────────────────────────

interface Fake {
  gl: WebGL2RenderingContext;
  /** Uniform writes per program, by uniform name, last value wins. */
  uniforms: Map<WebGLProgram, Map<string, number[]>>;
}

function makeFakeGl(): Fake {
  const uniforms = new Map<WebGLProgram, Map<string, number[]>>();
  let current: WebGLProgram | null = null;
  const gl = new Proxy(
    {},
    {
      get: (_t, prop) => {
        const p = String(prop);
        if (/^[A-Z_0-9]+$/.test(p)) return p.length; // GL enums: any stable number
        return (...args: unknown[]) => {
          if (p === 'useProgram') current = args[0] as WebGLProgram;
          if (p === 'getUniformLocation') return { prog: args[0], name: args[1] };
          if (/^uniform[1-4][fi]$/.test(p)) {
            const loc = args[0] as { prog: WebGLProgram; name: string } | null;
            if (loc && loc.prog === current) {
              const m = uniforms.get(loc.prog) ?? new Map<string, number[]>();
              m.set(loc.name, args.slice(1) as number[]);
              uniforms.set(loc.prog, m);
            }
          }
          if (p.startsWith('create')) return {};
          if (p === 'checkFramebufferStatus') return 'FRAMEBUFFER_COMPLETE'.length;
          if (p === 'getProgramParameter') return args[1] === 'ACTIVE_UNIFORMS'.length ? 0 : true;
          if (p === 'getShaderParameter') return true;
          if (p === 'getExtension') return {};
          return 0;
        };
      },
    },
  ) as unknown as WebGL2RenderingContext;
  return { gl, uniforms };
}

interface Harness {
  ctx: VideoEngineContext;
  quad: ReturnType<typeof vi.fn>;
  programs: Map<string, WebGLProgram>;
}

function makeCtx(gl: WebGL2RenderingContext): Harness {
  const programs = new Map<string, WebGLProgram>();
  const quad = vi.fn();
  const ctx: VideoEngineContext = {
    gl,
    res: { width: 1024, height: 768 },
    compileFragment: (src: string) => {
      const prog = { src } as unknown as WebGLProgram;
      programs.set(src === PRE_FRAG ? 'pre' : src === FINISH_FRAG ? 'finish' : src === LITE_FRAG ? 'lite' : src, prog);
      return prog;
    },
    createFbo: () => ({ fbo: {} as WebGLFramebuffer, texture: {} as WebGLTexture }),
    drawFullscreenQuad: quad,
  };
  return { ctx, quad, programs };
}

const node = (params: Record<string, number> = {}) =>
  ({ id: 'vc', type: 'virtualcrt', domain: 'video', position: { x: 0, y: 0 }, params }) as unknown as ModuleNode;

const INPUT = {} as WebGLTexture;
function frame(gl: WebGL2RenderingContext, time: number, n: number, src: WebGLTexture | null = INPUT): VideoFrameContext {
  return { gl, time, frame: n, getInputTexture: () => src };
}

function passCtx(tier: RasterTier, raw: Record<string, number> = {}): PassCtx {
  return {
    p: resolveVirtualCrt({ ...VC_DEFAULTS, ...raw }),
    tier,
    raster: rasterGeometry(tier, 1024, 768),
    outW: 1024,
    outH: 768,
    srcW: 1024,
    srcH: 768,
    time: 1,
    frame: 0,
    field: 0,
    dt: 0,
  };
}

/** Quads the pipeline draws for these settings (iterated passes count once per iteration). */
function pipelineQuads(raw: Record<string, number> = {}, tier: RasterTier = 0): number {
  const pc = passCtx(tier, raw);
  return virtualcrtPasses(tier)
    .filter((p) => !p.enabled || p.enabled(pc))
    .reduce((n, p) => n + (p.iterations ? Math.max(1, Math.floor(p.iterations(pc))) : 1), 0);
}

function drawOnce(raw: Record<string, number>): { quads: number; h: ReturnType<typeof virtualcrtDef.factory>; fake: Fake; hx: Harness } {
  const fake = makeFakeGl();
  const hx = makeCtx(fake.gl);
  const h = virtualcrtDef.factory(hx.ctx, node(raw));
  h.surface.draw(frame(fake.gl, 1, 0));
  return { quads: hx.quad.mock.calls.length, h, fake, hx };
}

describe('virtualcrt factory', () => {
  it('setParam → readParam round-trips; node params seed the engine', () => {
    const { gl } = makeFakeGl();
    const h = virtualcrtDef.factory(makeCtx(gl).ctx, node({ fold: 0.4 }));
    try {
      expect(h.readParam('fold')).toBe(0.4);
      h.setParam('tint', 90);
      expect(h.readParam('tint')).toBe(90);
      h.setParam('notAParam', 1);
      expect(h.readParam('notAParam')).toBeUndefined();
    } finally {
      h.dispose();
    }
  });

  it('TUBE at rest: TUBESET\'s passes plus the finish; no picture-bend pass', () => {
    const r = drawOnce({});
    expect(r.quads).toBe(pipelineQuads() + 1);
    r.h.dispose();
  });

  it('a picture bend adds exactly the pre pass; a circuit control adds exactly the circuit pass', () => {
    const base = pipelineQuads();
    for (const raw of [{ tint: 45 }, { lineTear: 0.5 }, { solarGain: 1.2 }, { swim: 0.3 }] as Record<string, number>[]) {
      const r = drawOnce(raw);
      expect(r.quads, JSON.stringify(raw)).toBe(base + 2);
      r.h.dispose();
    }
    const c = drawOnce({ fold: 0.3 });
    expect(c.quads).toBe(base + 2);
    expect(pipelineQuads({ fold: 0.3 })).toBe(base + 1);
    c.h.dispose();
  });

  it('with no input the picture bends are skipped (nothing to bend)', () => {
    const fake = makeFakeGl();
    const hx = makeCtx(fake.gl);
    const h = virtualcrtDef.factory(hx.ctx, node({ tint: 45 }));
    h.surface.draw(frame(fake.gl, 1, 0, null));
    expect(hx.quad.mock.calls.length).toBe(pipelineQuads() + 1);
    h.dispose();
  });

  it('LINE skips the display passes; LITE draws one pass and nothing else', () => {
    const line = drawOnce({ output: 1 });
    expect(line.quads).toBe(pipelineQuads({ output: 1 }) + 1);
    expect(line.quads).toBeLessThan(pipelineQuads() + 1);
    line.h.dispose();
    const lite = drawOnce({ lite: 1 });
    expect(lite.quads).toBe(1);
    expect(lite.h.read?.('lite')).toBe(true);
    lite.h.dispose();
  });

  it('LITE uniforms: 240 lines or the output height; scanlines, fold, crush, bloom and grain reach the pass', () => {
    const r = drawOnce({ lite: 1, fold: 0.5, crush: 0.25, phosphorBloom: 0.4, grain: 0.1, scanDepth: 0.7 });
    const u = r.fake.uniforms.get(r.hx.programs.get('lite')!)!;
    expect(u.get('uRows')).toEqual([240]);
    expect(u.get('uLite')).toEqual([0.5, 0.25, 0.4, 0.1]);
    expect(u.get('uScan')![0]).toBeCloseTo(0.7, 9);
    r.h.setParam('liteLines', 1);
    r.h.surface.draw(frame(r.fake.gl, 1.016, 1));
    expect(r.fake.uniforms.get(r.hx.programs.get('lite')!)!.get('uRows')).toEqual([768]);
    r.h.dispose();
  });

  it('the pre pass steps in the raster\'s real line count: 480 at SD, the output height at SOURCE', () => {
    const sd = drawOnce({ wobble: 0.5 });
    expect(sd.fake.uniforms.get(sd.hx.programs.get('pre')!)!.get('uRows')).toEqual([480]);
    sd.h.dispose();
    const src = drawOnce({ wobble: 0.5, rasterTier: 2 });
    expect(src.fake.uniforms.get(src.hx.programs.get('pre')!)!.get('uRows')).toEqual([768]);
    src.h.dispose();
  });

  it('Solarize is inert at rest and engages once Solarize or Solar Gain moves', () => {
    const rest = drawOnce({ tint: 10 });
    expect(rest.fake.uniforms.get(rest.hx.programs.get('pre')!)!.get('uSolar')).toEqual([0, 1, 0]);
    rest.h.dispose();
    const on = drawOnce({ solar: 0.5 });
    expect(on.fake.uniforms.get(on.hx.programs.get('pre')!)!.get('uSolar')).toEqual([0.5, 1, 1]);
    on.h.dispose();
  });

  it('finish: Mix, trims (only when moved), crush, grain and mirrors reach the pass', () => {
    const r = drawOnce({ dryWet: 0.4, crush: 0.3, grain: 0.2, mirrorX: 1 });
    const u = r.fake.uniforms.get(r.hx.programs.get('finish')!)!;
    expect(u.get('uMix')![0]).toBeCloseTo(0.4, 9);
    expect(u.get('uTrim')).toEqual([0, 1, 0]);
    expect(u.get('uFx')!.slice(0, 2).map((x) => +x.toFixed(6))).toEqual([0.3, 0.2]);
    expect(u.get('uMirror')).toEqual([1, 0]);
    r.h.setParam('outputContrast', 1.2);
    r.h.surface.draw(frame(r.fake.gl, 1.016, 1));
    expect(r.fake.uniforms.get(r.hx.programs.get('finish')!)!.get('uTrim')![2]).toBe(1);
    r.h.dispose();
  });

  it('mirror gates toggle once per rising edge, with hysteresis; a held gate does nothing more', () => {
    const fake = makeFakeGl();
    const hx = makeCtx(fake.gl);
    const h = virtualcrtDef.factory(hx.ctx, node());
    let t = 1;
    const step = (gate: number): number => {
      h.setParam('mirrorXGate', gate);
      h.surface.draw(frame(fake.gl, (t += 0.016), 0));
      return h.readParam('mirrorX')!;
    };
    try {
      expect(step(0)).toBe(0);
      expect(step(1), 'rising edge').toBe(1);
      expect(step(1), 'held').toBe(1);
      expect(step(0.5), 'between thresholds: still high').toBe(1);
      expect(step(1), 'no fall below 0.4 yet, so no new edge').toBe(1);
      expect(step(0.2)).toBe(1);
      expect(step(0.7), 'second rising edge').toBe(0);
      expect(h.readParam('mirrorY'), 'Y untouched').toBe(0);
      expect(fake.uniforms.get(hx.programs.get('finish')!)!.get('uMirror')).toEqual([0, 0]);
    } finally {
      h.dispose();
    }
  });

  it('a patched trigger replayed inside one bridge tick (0, 1, 0, no draw between) toggles exactly once', () => {
    // installGateDispatch's wire protocol: each counted edge arrives as
    // setParam(0); setParam(1) and the tick ends with setParam(level), all
    // before the next draw. A draw-time level read would see 0 and miss it.
    const fake = makeFakeGl();
    const hx = makeCtx(fake.gl);
    const h = virtualcrtDef.factory(hx.ctx, node());
    try {
      h.surface.draw(frame(fake.gl, 1, 0));
      for (const v of [0, 1, 0]) h.setParam('mirrorYGate', v);
      h.surface.draw(frame(fake.gl, 1.016, 1));
      expect(h.readParam('mirrorY'), 'one trigger, one toggle').toBe(1);
      expect(fake.uniforms.get(hx.programs.get('finish')!)!.get('uMirror')).toEqual([0, 1]);
      for (const v of [0, 1, 0, 1, 0]) h.setParam('mirrorYGate', v);
      h.surface.draw(frame(fake.gl, 1.032, 2));
      expect(h.readParam('mirrorY'), 'two triggers in one tick toggle twice').toBe(1);
      expect(h.readParam('mirrorX'), 'X untouched').toBe(0);
    } finally {
      h.dispose();
    }
  });

  it('the mirror jacks are declared triggers, so a patched trigger reaches setParam as counted edges', () => {
    for (const id of ['mirror_x_gate', 'mirror_y_gate']) {
      const port = virtualcrtDef.inputs.find((p) => p.id === id)!;
      expect(port.edge, id).toBe('trigger');
      expect(port.cvScale, `${id} is raw passthrough`).toBeUndefined();
    }
  });

  it('mod slots reach a new destination per frame; readParam keeps the stored knob', () => {
    const { gl } = makeFakeGl();
    const h = virtualcrtDef.factory(makeCtx(gl).ctx, node());
    const eff = () => h.read?.('effective') as Record<string, number>;
    try {
      h.setParam('modDest1', VC_MOD_DESTINATIONS.indexOf('lineTear') + 1);
      h.setParam('modDepth1', 0.5);
      h.surface.draw(frame(gl, 1, 0));
      expect(eff().lineTear, 'no cable → no move').toBe(0);
      h.setParam('modIn1', 1);
      h.surface.draw(frame(gl, 1.016, 1));
      expect(eff().lineTear).toBeCloseTo(0.5, 9);
      expect(h.readParam('lineTear')).toBe(0);
    } finally {
      h.dispose();
    }
  });

  it('freeze holds the last frame until a param changes', () => {
    const fake = makeFakeGl();
    const hx = makeCtx(fake.gl);
    const h = virtualcrtDef.factory(hx.ctx, node({ freeze: 1 }));
    try {
      h.surface.draw(frame(fake.gl, 1, 0));
      const after1 = hx.quad.mock.calls.length;
      h.surface.draw(frame(fake.gl, 2, 1));
      expect(hx.quad.mock.calls.length, 'held while frozen').toBe(after1);
      h.setParam('fold', 0.5);
      h.surface.draw(frame(fake.gl, 3, 2));
      expect(hx.quad.mock.calls.length, 'one redraw after an edit').toBeGreaterThan(after1);
    } finally {
      h.dispose();
    }
  });

  it('a tier switch rebuilds the graph; dispose is idempotent', () => {
    const r = drawOnce({});
    r.h.setParam('rasterTier', 2);
    r.h.surface.draw(frame(r.fake.gl, 1.016, 1));
    expect(r.h.read?.('tier')).toBe(2);
    r.h.dispose();
    expect(() => r.h.dispose()).not.toThrow();
  });
});

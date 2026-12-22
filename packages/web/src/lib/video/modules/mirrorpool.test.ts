// MIRRORPOOL module-def + factory smoke test. jsdom can't run the GL render
// (that is covered by the deferred-baseline mirrorpool-composite.spec.ts +
// the pure physics in mirrorpool-core.test.ts), but the def contract and the
// factory's CHEAP synchronous construction (FBO alloc + float probe, deferred
// shader compile) are testable with a stub GL context.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { mirrorpoolDef, MIRRORPOOL_DEFAULTS } from './mirrorpool';
import { spawnDrops, WORLD_SCALE } from '$lib/video/mirrorpool-core';
import type { VideoEngineContext, VideoFrameContext, VideoNodeHandle } from '$lib/video/engine';

describe('mirrorpoolDef shape', () => {
  it('is a video source with two video inputs + one video output', () => {
    expect(mirrorpoolDef.domain).toBe('video');
    expect(mirrorpoolDef.category).toBe('sources');
    const vin = mirrorpoolDef.inputs.filter((p) => p.type === 'video').map((p) => p.id);
    expect(vin).toEqual(['pool', 'scene']);
    expect(mirrorpoolDef.outputs).toEqual([{ id: 'video_out', type: 'video' }]);
  });

  it('label is lowercase (guard-enforced) + pullExempt (real-time sim)', () => {
    expect(mirrorpoolDef.label).toBe('mirrorpool');
    expect(mirrorpoolDef.pullExempt).toBe(true);
  });

  // ⚠ THE SUBJECT IS "EVERY PLAYER-FACING PARAM", AND THE FILTER IS DERIVED —
  // never a name list. `noUserControl` is the def's own declaration that a param
  // is not a control (here: the VRT `freeze` toggle), so a param added tomorrow
  // is covered by exactly one of the two legs below without an edit.
  //
  // Splitting it this way is not bookkeeping. The old single leg would have been
  // satisfied by giving `freeze` a CV port, which is the WRONG fix — a
  // determinism toggle reachable from the patch surface is a control nobody
  // declared. Leg 2 is what makes that state RED instead of green.
  const internalParams = new Set((mirrorpoolDef.noUserControl ?? []).map((n) => n.param));

  it('LEG 1 — every player-facing param has a matching `<param>_cv` input carrying a cvScale', () => {
    const playerFacing = mirrorpoolDef.params.filter((p) => !internalParams.has(p.id));
    // The sweep must not be vacuous: if `noUserControl` ever grew to cover the
    // whole roster this leg would pass by measuring nothing.
    expect(playerFacing.length, 'params this leg actually sweeps').toBeGreaterThan(
      internalParams.size,
    );
    for (const param of playerFacing) {
      const cv = mirrorpoolDef.inputs.find(
        (i) => i.type === 'cv' && i.paramTarget === param.id,
      );
      expect(cv, `CV input for ${param.id}`).toBeTruthy();
      expect(cv!.cvScale, `cvScale for ${param.id}`).toBeTruthy();
      expect(cv!.id).toBe(`${param.id}_cv`);
    }
  });

  it('LEG 2 — no INTERNAL param is reachable from the patch surface', () => {
    expect(internalParams.size, 'the def declares at least one internal param').toBeGreaterThan(0);
    const patchable = [...internalParams].filter((id) =>
      mirrorpoolDef.inputs.some((i) => i.type === 'cv' && i.paramTarget === id),
    );
    expect(
      patchable,
      'noUserControl params that nevertheless carry a CV input — a hidden toggle a player can patch',
    ).toEqual([]);
  });

  it('surface_mode blends Refract(0)→Mirror(1); defaults match', () => {
    const mode = mirrorpoolDef.params.find((p) => p.id === 'surface_mode')!;
    expect(mode.min).toBe(0);
    expect(mode.max).toBe(1);
    expect(mode.defaultValue).toBe(0);
    expect(MIRRORPOOL_DEFAULTS.surface_mode).toBe(0);
    expect(MIRRORPOOL_DEFAULTS.brightness).toBe(1);
  });
});

// ── Factory construction (stub GL — no shader link, deferred to draw) ──
function makeFakeGl(): WebGL2RenderingContext {
  return {
    createTexture: () => ({}),
    bindTexture: () => undefined,
    texImage2D: () => undefined,
    texParameteri: () => undefined,
    createFramebuffer: () => ({}),
    bindFramebuffer: () => undefined,
    framebufferTexture2D: () => undefined,
    checkFramebufferStatus: () => 0x8cd5, // FRAMEBUFFER_COMPLETE
    viewport: () => undefined,
    clearColor: () => undefined,
    clear: () => undefined,
    deleteTexture: () => undefined,
    deleteFramebuffer: () => undefined,
    deleteProgram: () => undefined,
    getUniformLocation: () => ({}),
    TEXTURE_2D: 0, RGBA8: 0, RGBA: 0, UNSIGNED_BYTE: 0,
    TEXTURE_MIN_FILTER: 0, TEXTURE_MAG_FILTER: 0,
    TEXTURE_WRAP_S: 0, TEXTURE_WRAP_T: 0, LINEAR: 0, CLAMP_TO_EDGE: 0,
    FRAMEBUFFER: 0, COLOR_ATTACHMENT0: 0, FRAMEBUFFER_COMPLETE: 0x8cd5,
    COLOR_BUFFER_BIT: 0,
  } as unknown as WebGL2RenderingContext;
}

function makeCtx(isFloat: boolean): VideoEngineContext {
  const gl = makeFakeGl();
  return {
    gl,
    res: { width: 1024, height: 768 },
    compileFragment: () => ({}) as WebGLProgram,
    drawFullscreenQuad: () => undefined,
    createFbo: () => ({ fbo: {} as WebGLFramebuffer, texture: {} as WebGLTexture }),
    createFloatFbo: (w?: number, h?: number) => ({
      fbo: {} as WebGLFramebuffer,
      texture: {} as WebGLTexture,
      isFloat,
      width: w ?? 256,
      height: h ?? 256,
    }),
  } as unknown as VideoEngineContext;
}

describe('mirrorpool factory', () => {
  it('constructs without linking a shader; reports isFloat from the float probe', () => {
    const handle = mirrorpoolDef.factory(makeCtx(true), { id: 'mp1', type: 'mirrorpool', params: {} } as never);
    expect(handle.domain).toBe('video');
    expect(handle.surface.texture).toBeTruthy();
    expect(handle.read?.('isFloat')).toBe(true);
    handle.dispose?.();
  });

  it('degrades to isFloat=false when the GPU cannot allocate float targets', () => {
    const handle = mirrorpoolDef.factory(makeCtx(false), { id: 'mp2', type: 'mirrorpool', params: {} } as never);
    expect(handle.read?.('isFloat')).toBe(false);
    handle.dispose?.();
  });

  it('setParam / readParam round-trips a control', () => {
    const handle = mirrorpoolDef.factory(makeCtx(true), { id: 'mp3', type: 'mirrorpool', params: {} } as never);
    expect(handle.readParam('rain')).toBe(MIRRORPOOL_DEFAULTS.rain);
    handle.setParam('rain', 0.87);
    expect(handle.readParam('rain')).toBeCloseTo(0.87, 6);
    handle.dispose?.();
  });
});

// ── THE DRAW PATH, THROUGH A RECORDING GL ───────────────────────────────────
//
// The face VRT scene `face-mirrorpool-dock` pins the clock, the rain seed and
// the analytic height path, then writes `params.freeze`. The freeze stops the
// picture but does not choose WHICH picture: it is whatever the module had
// reached when the write landed. These tests drive the real `draw` and read the
// ring/impact uniforms it uploads, which is everything the rain contributes to
// the frame.
interface DrawRecord {
  rings: number[];
  ringCount: number;
  impacts: number[] | null;
  impactCount: number | null;
  time: number;
}

type Pins = { time?: number; seed?: number; forceAnalytic?: boolean };
type PinGlobals = {
  __videoEngineFreezeTime?: number;
  __mirrorpoolVrtSeed?: number;
  __mirrorpoolForceAnalytic?: boolean;
};

function setPins(p: Pins): void {
  const g = globalThis as unknown as PinGlobals;
  if (p.time !== undefined) g.__videoEngineFreezeTime = p.time;
  if (p.seed !== undefined) g.__mirrorpoolVrtSeed = p.seed;
  if (p.forceAnalytic !== undefined) g.__mirrorpoolForceAnalytic = p.forceAnalytic;
}
function clearPins(): void {
  const g = globalThis as unknown as PinGlobals;
  delete g.__videoEngineFreezeTime;
  delete g.__mirrorpoolVrtSeed;
  delete g.__mirrorpoolForceAnalytic;
}

/** A GL whose uniform locations carry their NAME, so a draw's uploads can be
 *  read back by uniform rather than by call order. Every other method is a
 *  no-op and every upper-case constant is 0. */
function makeRecordingCtx(isFloat: boolean): { ctx: VideoEngineContext; take: () => DrawRecord } {
  let cur: DrawRecord = { rings: [], ringCount: -1, impacts: null, impactCount: null, time: NaN };
  const known: Record<string, unknown> = {
    createTexture: () => ({}),
    createFramebuffer: () => ({}),
    checkFramebufferStatus: () => 0, // === FRAMEBUFFER_COMPLETE below (every constant is 0)
    getUniformLocation: (_p: unknown, name: string) => ({ name }),
    uniform4fv: (loc: { name: string } | null, v: Float32Array) => {
      if (loc?.name === 'uRings') cur.rings = Array.from(v);
    },
    uniform3fv: (loc: { name: string } | null, v: Float32Array) => {
      if (loc?.name === 'uImpacts') cur.impacts = Array.from(v);
    },
    uniform1i: (loc: { name: string } | null, v: number) => {
      if (loc?.name === 'uRingCount') cur.ringCount = v;
      if (loc?.name === 'uImpactCount') cur.impactCount = v;
    },
    uniform1f: (loc: { name: string } | null, v: number) => {
      if (loc?.name === 'uTime') cur.time = v;
    },
  };
  const gl = new Proxy(known, {
    get(t, p) {
      if (typeof p === 'string' && p in t) return t[p];
      if (typeof p === 'string' && /^[A-Z0-9_]+$/.test(p)) return 0;
      return () => undefined;
    },
  }) as unknown as WebGL2RenderingContext;
  const ctx = {
    gl,
    res: { width: 64, height: 48 },
    compileFragment: () => ({}) as WebGLProgram,
    drawFullscreenQuad: () => undefined,
    createFbo: () => ({ fbo: {} as WebGLFramebuffer, texture: {} as WebGLTexture }),
    createFloatFbo: (w?: number, h?: number) => ({
      fbo: {} as WebGLFramebuffer,
      texture: {} as WebGLTexture,
      isFloat,
      width: w ?? 256,
      height: h ?? 256,
    }),
  } as unknown as VideoEngineContext;
  return {
    ctx,
    take: () => {
      const r = cur;
      cur = { rings: [], ringCount: -1, impacts: null, impactCount: null, time: NaN };
      return r;
    },
  };
}

/** Build a node and draw it `draws` times; one record per draw. With
 *  `frameMs`, the module's wall clock reads `i * frameMs` ms after boot at
 *  draw `i` (the unpinned path), so its spawn times are known exactly. */
function drive(opts: { rain: number; draws: number; isFloat?: boolean; frameMs?: number }): DrawRecord[] {
  let nowMs = 1000;
  if (opts.frameMs !== undefined) vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
  const { ctx, take } = makeRecordingCtx(opts.isFloat ?? false);
  const handle: VideoNodeHandle = mirrorpoolDef.factory(ctx, {
    id: 'mp', type: 'mirrorpool', params: { rain: opts.rain },
  } as never);
  const out: DrawRecord[] = [];
  for (let i = 0; i < opts.draws; i++) {
    if (opts.frameMs !== undefined) nowMs = 1000 + i * opts.frameMs;
    const frame = { gl: ctx.gl, time: 0, frame: i, getInputTexture: () => null } as unknown as VideoFrameContext;
    handle.surface.draw(frame);
    out.push(take());
  }
  handle.dispose?.();
  return out;
}

// The roster's pins (`e2e/vrt/_shell-faces.ts`, `type: 'mirrorpool'`) and the
// rain settings of every scene that renders this module under them: the face
// dock scene at the default, and the three mirrorpool-composite scenes.
const VRT_PINS: Pins = { time: 1.0, seed: 0x51ee, forceAnalytic: true };
const PINNED_SCENES: { scene: string; rain: number }[] = [
  { scene: 'face-mirrorpool-dock', rain: MIRRORPOOL_DEFAULTS.rain },
  { scene: 'mirrorpool-refract', rain: 0.15 },
  { scene: 'mirrorpool-mirror', rain: 0.1 },
  { scene: 'mirrorpool-storm', rain: 0.95 },
];

describe('mirrorpool draw: the pinned picture does not depend on the draw count', () => {
  afterEach(() => { clearPins(); vi.restoreAllMocks(); });

  for (const { scene, rain } of PINNED_SCENES) {
    it(`${scene} (rain ${rain}): 3 draws and 40 draws upload the same rings`, () => {
      setPins(VRT_PINS);
      const few = drive({ rain, draws: 3 });
      const many = drive({ rain, draws: 40 });
      // Anti-vacuity: rain is in the pinned picture at all. Two empty ring sets
      // would agree for the wrong reason.
      expect(few.at(-1)!.ringCount, `${scene}: rings in the pinned picture`).toBeGreaterThan(0);
      expect(many.at(-1)!.rings).toEqual(few.at(-1)!.rings);
      expect(many.at(-1)!.ringCount).toBe(few.at(-1)!.ringCount);
      // Stronger than N vs M: every draw at the same pinned time uploads the
      // same thing, so it cannot matter which draw the freeze lands after.
      for (const r of many) expect(r.rings).toEqual(many[0]!.rings);
    });
  }
});

describe('mirrorpool draw: what the pinned picture holds', () => {
  afterEach(() => { clearPins(); vi.restoreAllMocks(); });

  // The pinned rings are not an arbitrary stand-in: they are what a LIVE run
  // drawing at 60 fps holds at the same instant. So the gated picture shows
  // rings part-way through expanding, as a person sees them, rather than a
  // pile of age-0 dimples.
  it('pinned at t = 1.0 equals an unpinned run drawn at 60 fps, at its draw for t = 1.0', () => {
    const rain = MIRRORPOOL_DEFAULTS.rain;
    setPins({ seed: 0x51ee, forceAnalytic: true });
    const live = drive({ rain, draws: 61, frameMs: 1000 / 60 }).at(-1)!;
    vi.restoreAllMocks();
    setPins({ time: 1.0 });
    const held = drive({ rain, draws: 1 }).at(-1)!;
    expect(held.ringCount).toBe(live.ringCount);
    expect(held.ringCount, 'the cap is reached, so every ring slot is compared').toBe(8);
    for (let i = 0; i < held.rings.length; i++) {
      expect(held.rings[i], `rings[${i}]`).toBeCloseTo(live.rings[i]!, 5);
    }
    // Anti-vacuity for "part-way through expanding": the held rings span ages.
    const ages = Array.from({ length: held.ringCount }, (_, i) => 1.0 - held.rings[i * 4 + 3]!);
    expect(Math.min(...ages), `ages ${ages.map((a) => a.toFixed(3)).join(' ')}`).toBeLessThan(0.1);
    expect(Math.max(...ages), `ages ${ages.map((a) => a.toFixed(3)).join(' ')}`).toBeGreaterThan(0.3);
  });
});

// ── NORMAL (UNPINNED) USE IS UNCHANGED ──────────────────────────────────────
//
// A frozen copy of the pre-fix per-draw rule, written out here rather than
// imported, so a change to the module's rule cannot also change the reference.
// The same tests were run against the pre-fix module, and passed.
const OLD_MAX_RINGS = 8;
const OLD_LIFETIME_S = 2.4;
const OLD_MAX_IMPACTS = 12;
function oldRule(rain: number, seed: number, times: readonly number[]): { rings: number[]; count: number }[] {
  const active: { cx: number; cz: number; amp: number; spawn: number }[] = [];
  return times.map((t, frameIndex) => {
    for (const d of spawnDrops(rain, seed, frameIndex, OLD_MAX_IMPACTS)) {
      active.push({ cx: (d.x - 0.5) * WORLD_SCALE, cz: (d.y - 0.5) * WORLD_SCALE, amp: d.amp, spawn: t });
    }
    while (active.length > OLD_MAX_RINGS) active.shift();
    for (let i = active.length - 1; i >= 0; i--) {
      if (t - active[i]!.spawn > OLD_LIFETIME_S) active.splice(i, 1);
    }
    const flat = new Float32Array(OLD_MAX_RINGS * 4);
    active.forEach((r, i) => flat.set([r.cx, r.cz, r.amp, r.spawn], i * 4));
    return { rings: Array.from(flat), count: active.length };
  });
}

describe('mirrorpool draw: unpinned use is unchanged', () => {
  afterEach(() => { clearPins(); vi.restoreAllMocks(); });

  // Three regimes of the rule: the cap evicting (heavy rain at 60 fps), age
  // evicting (light rain with half-second frames), and the default.
  const CASES = [
    { name: 'heavy rain, the ring cap evicts', rain: 0.95, frameMs: 1000 / 60, draws: 30 },
    { name: 'light rain, old rings expire', rain: 0.35, frameMs: 500, draws: 40 },
    { name: 'the default rain', rain: MIRRORPOOL_DEFAULTS.rain, frameMs: 1000 / 60, draws: 120 },
  ];
  for (const c of CASES) {
    it(`analytic path, ${c.name}: same rings at every frame index as the old rule`, () => {
      setPins({ seed: 0x51ee, forceAnalytic: true });
      const got = drive({ rain: c.rain, draws: c.draws, frameMs: c.frameMs });
      const want = oldRule(c.rain, 0x51ee, got.map((_, i) => (i * c.frameMs) / 1000));
      for (let i = 0; i < got.length; i++) {
        expect(got[i]!.ringCount, `draw ${i} ring count`).toBe(want[i]!.count);
        expect(got[i]!.rings, `draw ${i} rings`).toEqual(want[i]!.rings);
      }
      // Anti-vacuity: the regime under test actually happened.
      const counts = got.map((r) => r.ringCount);
      expect(Math.max(...counts), 'rings appeared').toBeGreaterThan(0);
      if (c.name.includes('cap')) expect(counts.filter((n) => n === OLD_MAX_RINGS).length).toBeGreaterThan(10);
      if (c.name.includes('expire')) {
        const drops = got.some((r, i) => i > 0 && r.ringCount < got[i - 1]!.ringCount);
        expect(drops, 'a ring count fell, so expiry ran').toBe(true);
      }
    });
  }

  it('float sim path: each draw injects spawnDrops(rain, seed, frameIndex), and no rings', () => {
    setPins({ seed: 0x51ee });
    const rain = 0.6;
    const got = drive({ rain, draws: 30, isFloat: true, frameMs: 1000 / 60 });
    let total = 0;
    got.forEach((r, i) => {
      const drops = spawnDrops(rain, 0x51ee, i, OLD_MAX_IMPACTS);
      const flat = new Float32Array(OLD_MAX_IMPACTS * 3);
      drops.forEach((d, j) => flat.set([d.x, d.y, d.amp], j * 3));
      expect(r.impactCount, `draw ${i} impact count`).toBe(drops.length);
      expect(r.impacts, `draw ${i} impacts`).toEqual(Array.from(flat));
      expect(r.ringCount, `draw ${i} rings`).toBe(0);
      total += drops.length;
    });
    expect(total, 'impacts were injected at all').toBeGreaterThan(0);
  });
});

// TOYBOX content-overhaul — pixel/data proofs for the NEW original content
// (Part B of the overhaul). Mirrors toybox-shadertoy.spec.ts' harness (live
// node.data writes via __ydoc + __toyboxFreeze, coarse canvas sampling).
//
//   1. each NEW GEN shader (growing-mountain, flow-field, interference,
//      spiral-bloom) compiles + renders NON-BLACK through the shim/engine,
//   2. each NEW GLITCH/utility FRAG (scanline-blinds, datamosh-wave, zoom-warp,
//      edge-glow) VISIBLY TRANSFORMS the layer below it (composite differs),
//   3. each NEW PRESET loads + renders NON-BLACK with no GLSL/console errors,
//      including the multi-buffer growing-peak (covered by toybox-shadertoy.spec)
//      and the cat-feedback DEMO WIRING (renders its background/feedback chain
//      even with NO user media).
//
// CI runs e2e on SwiftShader (slow) — generous per-test budgets per the
// ci-swiftshader-video-e2e-timeouts discipline. DOM/data + coarse-pixel only.
// Budgets bumped to 180s (#633): the toybox node-batch added 12 combine ops to
// shard 9, increasing the per-shard load enough that these video-domain renders
// occasionally crossed the old 90/120s ceilings on SwiftShader UNDER LOAD (they
// pass in <3s locally on a real GPU — verified — so this is the load-flake, not
// a regression). Lightening the work / reducing per-shard concurrency is the
// deeper task-#64/#65 fix; here we just give the loaded shard the headroom.

import { test, expect, type Page } from '@playwright/test';
import { spawnPatch, openToyboxDock } from './_helpers';

type STGlobal = {
  __patch: { nodes: Record<string, { data?: Record<string, unknown> }> };
  __ydoc: { transact: (fn: () => void) => void };
  __engine?: () => { getDomain: <T>(d: string) => T };
  __toyboxFreeze?: (t?: number) => void;
  __toyboxLoadPreset?: (id: string) => Promise<boolean>;
};
type VideoEngineLike = { step: () => void };

/** Sample the preview canvas: total lit pixels + a coarse colour signature. */
async function sampleCanvas(page: Page): Promise<{ lit: number; total: number; sig: string }> {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="toybox-canvas"], [data-testid="toybox-face-canvas"]') as HTMLCanvasElement | null;
    if (!canvas) return { lit: 0, total: 0, sig: '' };
    const c2d = canvas.getContext('2d');
    if (!c2d) return { lit: 0, total: 0, sig: '' };
    const { data } = c2d.getImageData(0, 0, canvas.width, canvas.height);
    let lit = 0, r = 0, g = 0, b = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i]! > 16 || data[i + 1]! > 16 || data[i + 2]! > 16) lit++;
      r += data[i]!; g += data[i + 1]!; b += data[i + 2]!;
    }
    return {
      lit,
      total: canvas.width * canvas.height,
      sig: `${Math.round(r / 3000)},${Math.round(g / 3000)},${Math.round(b / 3000)}`,
    };
  });
}

async function spawnToybox(page: Page): Promise<void> {
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnPatch(
    page,
    [{ id: 'tb', type: 'toybox', position: { x: 80, y: 40 }, domain: 'video' }],
    [],
  );
  await openToyboxDock(page);
}

/** Drive a few engine steps + freeze, then poll for a non-black frame. */
async function freezeAndWaitLit(page: Page, time: number, frac = 0.05): Promise<void> {
  await page.waitForFunction(
    ({ time, frac }) => {
      const w = globalThis as unknown as STGlobal;
      const ve = w.__engine?.().getDomain<VideoEngineLike>('video');
      for (let i = 0; i < 6; i++) ve?.step();
      w.__toyboxFreeze?.(time);
      const c = document.querySelector('[data-testid="toybox-canvas"], [data-testid="toybox-face-canvas"]') as HTMLCanvasElement | null;
      const d = c?.getContext('2d')?.getImageData(0, 0, c.width, c.height).data;
      if (!d) return false;
      let lit = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! > 16 || d[i + 1]! > 16 || d[i + 2]! > 16) lit++;
      return lit > (c!.width * c!.height) * frac;
    },
    { time, frac },
    { timeout: 30_000 },
  );
}

/** Seed layer 0 = a single GEN/FX content id; OUTPUT = layer 0. */
async function setSingleLayer(
  page: Page,
  kind: string,
  contentId: string,
  params: Record<string, number> = {},
): Promise<void> {
  await page.evaluate(
    ({ kind, contentId, params }) => {
      const w = globalThis as unknown as STGlobal;
      w.__toyboxFreeze?.();
      w.__ydoc.transact(() => {
        const n = w.__patch.nodes['tb'];
        if (!n) return;
        if (!n.data) n.data = {};
        n.data.layers = [
          { kind, contentId, params },
          { kind: 'off', contentId: null, params: {} },
          { kind: 'off', contentId: null, params: {} },
          { kind: 'off', contentId: null, params: {} },
        ];
        n.data.combine = {
          nodes: [
            { id: 'src0', kind: 'source', layer: 0, x: 14, y: 14 },
            { id: 'src1', kind: 'source', layer: 1, x: 14, y: 66 },
            { id: 'src2', kind: 'source', layer: 2, x: 14, y: 118 },
            { id: 'src3', kind: 'source', layer: 3, x: 14, y: 170 },
            { id: 'pass', kind: 'fade', x: 120, y: 40, params: { amount: 0 } },
            { id: 'out', kind: 'output', x: 286, y: 40 },
          ],
          edges: [
            { id: 'e0', from: 'src0', to: 'pass', toPort: 'in0' },
            { id: 'e1', from: 'pass', to: 'out', toPort: 'in0' },
          ],
        };
      });
    },
    { kind, contentId, params },
  );
}

// LEANED for the serialized real-GPU webgl-attest lane (fix/lean-webgl-attest):
// these used to be the FULL 18-GEN / 12-FRAG banks, rendered one shader per
// iteration in a serial loop = 30 heavy GL renders in one file. On the single
// real-GPU context the lane runs on, that sustained burst is what made this spec
// flake/retry under load. The EXHAUSTIVE "every shader COMPILES + its uniforms
// exist + its asset is on disk" guarantee is already UNIT-owned + fail-closed by
// toybox-manifest-integrity.test.ts (reads every referenced GLSL off disk) and
// toybox-content.test.ts, so the e2e's UNIQUE job is only to prove the real
// WebGL engine compiles + draws a shader of each KIND non-black / transforming.
// We keep a REPRESENTATIVE 3 per kind (a mix of the original + #794 banks) — the
// intent is unchanged, the load is cut ~6×. Run the full bank manually with
// FULL_TOYBOX_CONTENT=1 (it iterates ALL ids below); the SwiftShader shards do
// not re-run this file (it's pinned to the heavy lane), so use the env locally on
// a real GPU when validating a new content batch.
const ALL_GENS = [
  'growing-mountain', 'flow-field', 'interference', 'spiral-bloom',
  // #794 + follow-up GEN scenes — each proves its GLSL COMPILES + renders
  // non-black through the real engine.
  'seascape', 'octgrams', 'vangogh-sunset', 'raymarch-primitives', 'lava-lamp',
  'circuit-bloom', 'plasma-flow', 'kaleido-bloom', 'warp-tunnel', 'metaball-field',
  'warp-terrain', 'gyroid-slice', 'hyperspace', 'caustic-pool',
  // 2026-12 shader wave (ported CC0 / MIT shaders) — also drawn on every PR by
  // the @webgl-smoke wave tests at the end of this file.
  'star-nest', 'golden-apollian', 'alien-planet', 'topologica', 'hex-plasma',
  'neon-mandala', 'stripe-torus', 'aurora', 'lightning-storm', 'energy-orb',
];
const ALL_FRAGS = [
  'frag-scanline-blinds', 'frag-datamosh-wave', 'frag-zoom-warp', 'frag-edge-glow',
  // #794 + follow-up FRAG effects — each proves its GLSL COMPILES + visibly
  // TRANSFORMS the layer below (composite differs).
  'frag-chromatic-shift', 'frag-posterize', 'frag-bloom', 'frag-crt',
  'frag-halftone', 'frag-pixelate', 'frag-ascii', 'frag-mirror-fold',
  // 2026-12 shader wave.
  'frag-oil-paint', 'frag-ink', 'frag-old-film', 'frag-reflection', 'frag-led-wall',
];
// Representative subset for the serialized real-GPU lane (3 per kind): an early
// raymarch/SDF scene, a domain-warp scene, and a post-FX-style scene — enough to
// prove the engine compiles + renders a shader of each shape non-black.
const REP_GENS = ['growing-mountain', 'raymarch-primitives', 'warp-tunnel'];
const REP_FRAGS = ['frag-scanline-blinds', 'frag-chromatic-shift', 'frag-pixelate'];
const FULL = process.env.FULL_TOYBOX_CONTENT === '1';
const NEW_GENS = FULL ? ALL_GENS : REP_GENS;
const NEW_FRAGS = FULL ? ALL_FRAGS : REP_FRAGS;
// The NEW single-pass presets ('mountain-weather'…'cat-feedback') were a `.each`
// render loop here — PRUNED in Phase 2 (webgl-suite-optimization §2/§7-2). Their
// validity + "reaches OUTPUT renders not black" is unit-owned by
// toybox-presets.test.ts (declares the exact 12-preset list + per-preset combine
// topo-sort-to-OUTPUT), and the in-card preset-apply UI by toybox-presets.spec.
// The remaining GEN + FRAG cases each uniquely prove a NEW shader COMPILES + DRAWS
// through the real engine — they stay, but are now BATCHED multiple ids per BOOT
// (the per-case fresh boot was the cost driver). Each id is asserted with the id
// in the failure message so one bad shader can't hide in the shared boot.

test.describe('TOYBOX new content — GEN shaders render', () => {
  // BATCH-per-boot: ONE TOYBOX boot, every NEW GEN swapped onto layer 0 in turn.
  test('every new GEN shader compiles + renders non-black', async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

    await spawnToybox(page);

    for (const id of NEW_GENS) {
      await setSingleLayer(page, 'gen', id);
      await freezeAndWaitLit(page, 2.0, 0.05);
      const s = await sampleCanvas(page);
      // PER-ID assertion (id in the message) so a single bad shader is named.
      expect(s.lit, `GEN "${id}" renders non-black`).toBeGreaterThan(s.total * 0.05);
    }

    expect(errors.filter((e) => !e.includes('AudioContext')), 'no GLSL/console errors across all GENs').toEqual([]);
  });
});

test.describe('TOYBOX new content — FRAG shaders transform the layer below', () => {
  // BATCH-per-boot: ONE TOYBOX boot, every NEW FRAG layered over a worley base.
  test('every new FRAG shader compiles + transforms the layer below', async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

    await spawnToybox(page);

    // Base: worley GEN on layer 0, OUTPUT = layer 0. Capture its signature once.
    await setSingleLayer(page, 'gen', 'worley-cells');
    await freezeAndWaitLit(page, 2.0, 0.1);
    const below = await sampleCanvas(page);

    for (const id of NEW_FRAGS) {
      // Add the FRAG on layer 1 reading layer 0 as iChannel0; OUTPUT = layer 1.
      await page.evaluate(
        ({ id }) => {
          const w = globalThis as unknown as STGlobal;
          w.__toyboxFreeze?.();
          w.__ydoc.transact(() => {
            const n = w.__patch.nodes['tb'];
            if (!n || !n.data) return;
            n.data.layers = [
              { kind: 'gen', contentId: 'worley-cells', params: {} },
              { kind: 'frag', contentId: id, params: {} },
              { kind: 'off', contentId: null, params: {} },
              { kind: 'off', contentId: null, params: {} },
            ];
            n.data.combine = {
              nodes: [
                { id: 'src0', kind: 'source', layer: 0, x: 14, y: 14 },
                { id: 'src1', kind: 'source', layer: 1, x: 14, y: 66 },
                { id: 'src2', kind: 'source', layer: 2, x: 14, y: 118 },
                { id: 'src3', kind: 'source', layer: 3, x: 14, y: 170 },
                { id: 'pass', kind: 'fade', x: 120, y: 40, params: { amount: 0 } },
                { id: 'out', kind: 'output', x: 286, y: 40 },
              ],
              edges: [
                { id: 'e0', from: 'src1', to: 'pass', toPort: 'in0' },
                { id: 'e1', from: 'pass', to: 'out', toPort: 'in0' },
              ],
            };
          });
        },
        { id },
      );
      await freezeAndWaitLit(page, 2.0, 0.05);
      const fragged = await sampleCanvas(page);

      // PER-ID assertions (id in the message).
      expect(fragged.lit, `FRAG "${id}" renders non-black`).toBeGreaterThan(fragged.total * 0.05);
      expect(fragged.sig, `FRAG "${id}" visibly transforms the layer below`).not.toEqual(below.sig);
    }

    expect(errors.filter((e) => !e.includes('AudioContext')), 'no GLSL/console errors across all FRAGs').toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 2026-12 SHADER WAVE — every new shader and preset, drawn on EVERY PR.
//
// ⚠ WHY THESE ARE `@webgl-smoke`: this file matches the WEBGL_HEAVY glob
// `toybox-*.spec.ts`, and heavy specs are NOT RUN ON PRs (see
// e2e/webgl-heavy-globs.ts). The `webgl-smoke` job leaves E2E_WEBGL_HEAVY unset
// and selects by `--grep "@webgl-smoke"`, so the tag is the ONLY reason these
// run on a PR (SwiftShader). Without it the new content would be proven only by
// the real-GPU attest.
//
// WHAT IS PROVEN, per id (id in every failure message):
//   * it COMPILES and DRAWS through the real engine (a lit frame can only come
//     from the new program: a layer whose program is still loading is CLEARED,
//     so a content swap goes black until the new shader paints — no stale
//     frame can satisfy the wait);
//   * it is NOT BLANK (>5% lit, the same floor the batches above use);
//   * it MOVES: two frames frozen at different engine times differ on a real
//     share of pixels. Freezing pins `iTime`, so each frame is deterministic and
//     the comparison cannot pass on timing noise;
//   * a FRAG visibly TRANSFORMS the layer below (vs the base drawn alone at the
//     same frozen time).
// No millisecond waits: every wait is "freeze a frame, read the canvas".
//
// THRESHOLDS (measured, not guessed): the standalone SwiftShader harness used to
// tune these ports (1024×768, same wrapper as the engine) measured, between
// t=2 and t=5, a moved share of 0.105 (lightning-storm, the stillest) to 0.996,
// and a FRAG-vs-base share of 0.21 (oil-paint, the subtlest) to 0.97. The floors
// below sit well under those so the downscaled preview canvas still clears them,
// while a frozen (time-ignoring) or pass-through shader scores ~0 and fails.
// ---------------------------------------------------------------------------

const WAVE_GENS = [
  'star-nest', 'golden-apollian', 'alien-planet', 'topologica', 'hex-plasma',
  'neon-mandala', 'stripe-torus', 'aurora', 'lightning-storm', 'energy-orb',
];
const WAVE_FRAGS = ['frag-oil-paint', 'frag-ink', 'frag-old-film', 'frag-reflection', 'frag-led-wall'];
const WAVE_PRESETS = ['painted-sea', 'golden-lake', 'lost-planet-reel', 'electric-knot'];
const T0 = 2.0;
const T1 = 5.0;
const MOVED_FLOOR = 0.02;
const TRANSFORM_FLOOR = 0.03;

type SnapGlobal = { __tbSnaps?: Record<string, Uint8ClampedArray> };

/** Keep a copy of the current preview frame under `key`. */
async function snap(page: Page, key: string): Promise<void> {
  await page.evaluate((key) => {
    const c = document.querySelector('[data-testid="toybox-canvas"], [data-testid="toybox-face-canvas"]') as HTMLCanvasElement | null;
    const d = c?.getContext('2d')?.getImageData(0, 0, c.width, c.height).data;
    const w = globalThis as unknown as SnapGlobal;
    w.__tbSnaps ??= {};
    w.__tbSnaps[key] = d ? new Uint8ClampedArray(d) : new Uint8ClampedArray(0);
  }, key);
}

/** Share of pixels whose summed |ΔRGB| between two kept frames exceeds 24. */
async function diffShare(page: Page, a: string, b: string): Promise<number> {
  return page.evaluate(({ a, b }) => {
    const s = (globalThis as unknown as SnapGlobal).__tbSnaps ?? {};
    const x = s[a], y = s[b];
    if (!x || !y || x.length === 0 || x.length !== y.length) return -1;
    let n = 0;
    for (let i = 0; i < x.length; i += 4) {
      const d = Math.abs(x[i]! - y[i]!) + Math.abs(x[i + 1]! - y[i + 1]!) + Math.abs(x[i + 2]! - y[i + 2]!);
      if (d > 24) n++;
    }
    return n / (x.length / 4);
  }, { a, b });
}

/** Set layer 0 = `base` GEN and layer 1 = `frag` FRAG (or off); OUTPUT = the top one. */
async function setFragOver(
  page: Page,
  base: string,
  frag: string | null,
  fragParams: Record<string, number> = {},
): Promise<void> {
  await page.evaluate(
    ({ base, frag, fragParams }) => {
      const w = globalThis as unknown as STGlobal;
      w.__toyboxFreeze?.();
      w.__ydoc.transact(() => {
        const n = w.__patch.nodes['tb'];
        if (!n) return;
        if (!n.data) n.data = {};
        n.data.layers = [
          { kind: 'gen', contentId: base, params: {} },
          frag ? { kind: 'frag', contentId: frag, params: fragParams } : { kind: 'off', contentId: null, params: {} },
          { kind: 'off', contentId: null, params: {} },
          { kind: 'off', contentId: null, params: {} },
        ];
        n.data.combine = {
          nodes: [
            { id: 'src0', kind: 'source', layer: 0, x: 14, y: 14 },
            { id: 'src1', kind: 'source', layer: 1, x: 14, y: 66 },
            { id: 'src2', kind: 'source', layer: 2, x: 14, y: 118 },
            { id: 'src3', kind: 'source', layer: 3, x: 14, y: 170 },
            { id: 'pass', kind: 'fade', x: 120, y: 40, params: { amount: 0 } },
            { id: 'out', kind: 'output', x: 286, y: 40 },
          ],
          edges: [
            { id: 'e0', from: frag ? 'src1' : 'src0', to: 'pass', toPort: 'in0' },
            { id: 'e1', from: 'pass', to: 'out', toPort: 'in0' },
          ],
        };
      });
    },
    { base, frag, fragParams },
  );
}

/**
 * LEAN variant of `freezeAndWaitLit` for the wave tests: each poll renders ONE
 * engine frame (`__toyboxFreeze(t)` steps the engine once and presents it)
 * instead of six extra steps + the freeze. On CI's SwiftShader the 7-render poll
 * made these three tests cost ~4.6 min of the required webgl-smoke job (measured
 * on this PR's first run); a pending shader still compiles on the first render
 * that reaches it, so the extra steps bought nothing here.
 */
async function freezeLit(page: Page, time: number, frac = 0.05): Promise<void> {
  await page.waitForFunction(
    ({ time, frac }) => {
      (globalThis as unknown as STGlobal).__toyboxFreeze?.(time);
      const c = document.querySelector('[data-testid="toybox-canvas"], [data-testid="toybox-face-canvas"]') as HTMLCanvasElement | null;
      const d = c?.getContext('2d')?.getImageData(0, 0, c.width, c.height).data;
      if (!d) return false;
      let lit = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! > 16 || d[i + 1]! > 16 || d[i + 2]! > 16) lit++;
      return lit > (c!.width * c!.height) * frac;
    },
    { time, frac },
    { timeout: 30_000 },
  );
}

/**
 * Pause the video engine's own rAF loop BEFORE the app boots (the render-smoke
 * pattern, e2e/tests/_render-smoke.ts): the engine then renders ONLY the frames
 * this test drives through `__toyboxFreeze(t)`. Without it the loop keeps
 * re-rendering every layer at 1024×768 behind the test, which on SwiftShader is
 * where most of the wall-clock went (the heavy scenes cost 40-190 ms a frame
 * there) — and it is not part of what these tests prove.
 */
async function pauseEngineLoop(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (globalThis as unknown as { __videoEnginePause?: boolean }).__videoEnginePause = true;
  });
}

/** Freeze at T0 and T1 (each waits for a lit frame); keep both; return lit + moved share. */
async function drawTwoTimes(page: Page, key: string): Promise<{ lit: number; total: number; moved: number }> {
  await freezeLit(page, T0, 0.05);
  const s = await sampleCanvas(page);
  await snap(page, `${key}@0`);
  await freezeLit(page, T1, 0.05);
  await snap(page, `${key}@1`);
  return { lit: s.lit, total: s.total, moved: await diffShare(page, `${key}@0`, `${key}@1`) };
}

test.describe('TOYBOX 2026-12 shader wave', () => {
  test('@webgl-smoke every new GEN draws a non-blank, moving picture', async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await pauseEngineLoop(page);
    await spawnToybox(page);

    for (const id of WAVE_GENS) {
      await setSingleLayer(page, 'gen', id);
      const r = await drawTwoTimes(page, id);
      expect(r.lit, `GEN "${id}" renders non-blank`).toBeGreaterThan(r.total * 0.05);
      expect(r.moved, `GEN "${id}" moves between t=${T0} and t=${T1}`).toBeGreaterThan(MOVED_FLOOR);
    }

    // NEGATIVE CONTROL for the motion instrument: hex-plasma reads time ONLY as
    // `iTime * speed`, so at SPEED 0 its two frozen frames are the same picture.
    // If this ever scores above the floor, the "moves" checks above are
    // measuring noise, not motion.
    await setSingleLayer(page, 'gen', 'hex-plasma', { speed: 0, zoom: 1 });
    const still = await drawTwoTimes(page, 'hex-plasma-still');
    expect(still.moved, 'a time-frozen GEN (hex-plasma SPEED 0) must NOT read as moving').toBeLessThan(MOVED_FLOOR);

    expect(errors.filter((e) => !e.includes('AudioContext')), 'no GLSL/console errors').toEqual([]);
  });

  test('@webgl-smoke every new FRAG transforms the layer below and moves', async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await pauseEngineLoop(page);
    await spawnToybox(page);

    // The base alone, at T0: what each FRAG must visibly change.
    await setFragOver(page, 'worley-cells', null);
    await freezeLit(page, T0, 0.1);
    await snap(page, 'base');

    for (const id of WAVE_FRAGS) {
      await setFragOver(page, 'worley-cells', id);
      const r = await drawTwoTimes(page, id);
      expect(r.lit, `FRAG "${id}" renders non-blank`).toBeGreaterThan(r.total * 0.05);
      expect(await diffShare(page, 'base', `${id}@0`), `FRAG "${id}" visibly transforms the layer below`)
        .toBeGreaterThan(TRANSFORM_FLOOR);
      expect(r.moved, `FRAG "${id}" picture moves between t=${T0} and t=${T1}`).toBeGreaterThan(MOVED_FLOOR);
    }

    // NEGATIVE CONTROL for the transform instrument: oil-paint at AMOUNT 0 mixes
    // all the way back to the layer below, so it must NOT read as a change.
    await setFragOver(page, 'worley-cells', 'frag-oil-paint', { size: 4, spread: 1.5, amount: 0 });
    await freezeLit(page, T0, 0.05);
    await snap(page, 'oil-off');
    expect(await diffShare(page, 'base', 'oil-off'), 'a pass-through FRAG (oil-paint AMOUNT 0) must NOT read as a transform')
      .toBeLessThan(TRANSFORM_FLOOR);

    expect(errors.filter((e) => !e.includes('AudioContext')), 'no GLSL/console errors').toEqual([]);
  });

  test('@webgl-smoke every new preset loads and draws a non-blank, moving picture', async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await pauseEngineLoop(page);
    await spawnToybox(page);

    for (const id of WAVE_PRESETS) {
      const ok = await page.evaluate(async (id) => {
        const w = globalThis as unknown as STGlobal;
        w.__toyboxFreeze?.();
        return (await w.__toyboxLoadPreset?.(id)) ?? false;
      }, id);
      expect(ok, `preset "${id}" loads`).toBe(true);
      const r = await drawTwoTimes(page, `preset-${id}`);
      expect(r.lit, `preset "${id}" renders non-blank`).toBeGreaterThan(r.total * 0.05);
      expect(r.moved, `preset "${id}" moves between t=${T0} and t=${T1}`).toBeGreaterThan(MOVED_FLOOR);
    }

    expect(errors.filter((e) => !e.includes('AudioContext')), 'no GLSL/console errors').toEqual([]);
  });
});

// The OBJ models this project makes itself (scripts/toybox-models/generate.mjs).
// The unit test (toybox-made-models.test.ts) owns the file rules (finite, unit
// normals, faces in range, centred, size); this proves each one FETCHES, PARSES
// and DRAWS through the real engine as a lit shape that sits in the frame — and
// that each draws its OWN shape (the silhouette changes from model to model, so
// a model that failed to load cannot pass on the previous model's pixels).
const MADE_MODELS = ['cat', 'music-note', 'treble-clef', 'inshallah'];

test.describe('TOYBOX made-here models draw', () => {
  test('cat, music note, treble clef and inshallah each draw a lit, framed silhouette', async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

    await spawnToybox(page);

    const seen: string[] = [];
    for (const modelId of MADE_MODELS) {
      await page.evaluate(
        ({ modelId }) => {
          const w = globalThis as unknown as STGlobal & { __madeModelSig?: string };
          w.__madeModelSig = '';
          w.__toyboxFreeze?.();
          w.__ydoc.transact(() => {
            const n = w.__patch.nodes['tb'];
            if (!n) return;
            if (!n.data) n.data = {};
            n.data.layers = [
              {
                kind: 'obj',
                contentId: null,
                params: {},
                // Fixed pose (spin 0) so every poll draws the same frame.
                material: {
                  modelId, rotX: 0.3, rotY: 0.6, rotZ: 0, scale: 1, spin: 0,
                  matcap: 0, tintR: 1, tintG: 1, tintB: 1,
                },
              },
              { kind: 'off', contentId: null, params: {} },
              { kind: 'off', contentId: null, params: {} },
              { kind: 'off', contentId: null, params: {} },
            ];
          });
        },
        { modelId },
      );

      // Page-side: render a frozen frame per poll and measure the lit
      // silhouette. Ready = lit AND the same silhouette on two polls in a row
      // (the async OBJ fetch + parse + upload has landed).
      const handle = await page.waitForFunction(
        () => {
          const w = globalThis as unknown as STGlobal & { __madeModelSig?: string };
          w.__toyboxFreeze?.(1.0);
          const c = document.querySelector('[data-testid="toybox-canvas"], [data-testid="toybox-face-canvas"]') as HTMLCanvasElement | null;
          const d = c?.getContext('2d')?.getImageData(0, 0, c.width, c.height).data;
          if (!c || !d) return null;
          let lit = 0, x0 = c.width, x1 = -1, y0 = c.height, y1 = -1;
          for (let y = 0; y < c.height; y++) {
            for (let x = 0; x < c.width; x++) {
              const i = (y * c.width + x) * 4;
              if (d[i]! > 16 || d[i + 1]! > 16 || d[i + 2]! > 16) {
                lit++;
                if (x < x0) x0 = x;
                if (x > x1) x1 = x;
                if (y < y0) y0 = y;
                if (y > y1) y1 = y;
              }
            }
          }
          const total = c.width * c.height;
          if (lit <= total * 0.02) return null;
          const sig = `${lit}:${x0},${y0},${x1},${y1}`;
          const prev = w.__madeModelSig;
          w.__madeModelSig = sig;
          if (prev !== sig) return null;
          return {
            sig,
            litFrac: lit / total,
            cx: (x0 + x1) / 2 / c.width,
            cy: (y0 + y1) / 2 / c.height,
            touchesEdge: x0 === 0 || y0 === 0 || x1 === c.width - 1 || y1 === c.height - 1,
          };
        },
        undefined,
        { timeout: 30_000 },
      );
      const s = (await handle.jsonValue())!;
      // A framed model: lit but not a full-frame fill, centred, inside the frame.
      expect(s.litFrac, `${modelId} lit fraction`).toBeGreaterThan(0.02);
      expect(s.litFrac, `${modelId} is a silhouette, not a fill`).toBeLessThan(0.6);
      expect(Math.abs(s.cx - 0.5), `${modelId} centred across`).toBeLessThan(0.1);
      expect(Math.abs(s.cy - 0.5), `${modelId} centred down`).toBeLessThan(0.1);
      expect(s.touchesEdge, `${modelId} fits inside the frame`).toBe(false);
      expect(seen, `${modelId} draws its own shape`).not.toContain(s.sig);
      seen.push(s.sig);
    }

    expect(errors.filter((e) => !e.includes('AudioContext')), 'no console errors across the made models').toEqual([]);
  });
});

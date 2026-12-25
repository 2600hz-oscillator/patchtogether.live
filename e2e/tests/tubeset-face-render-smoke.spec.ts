// TUBESET's faceplate, on the real GPU, in place of its two CI screenshots.
//
// The owner asked for this on 2026-12-25, about the face-tubeset-compact and
// face-tubeset-dock scenes: "for 6 can we make these tests part of the
// real-GPU attest set instead?". Under CI's SwiftShader those two scenes took
// 54 s and 2.8 min a run, almost all of it TUBESET's pass graph drawing on a
// software rasteriser. A screenshot baseline cannot move with them: Linux CI
// authors the only baseline set (AGENTS boundary 3) and a Metal capture would
// not match it anyway. So this spec asserts what the two scenes stood for,
// without a baseline, through the scenes' own helpers (`_shell-faces.ts`):
//
//   1. COMPACT: the lane tile boots, its video well paints TUBESET's picture,
//      the face's `freeze` holds it (the well is still and the module draws no
//      more frames), and a second boot paints the same picture.
//   2. DOCK: the full view opens with nothing clipped (no faceplate hidden
//      right of or below the pane), one tab chip per page (eleven: MASTER, nine
//      groups, MOD) and one band shown at a time; the preview paints, holds,
//      and a second boot paints the same picture.
//
// "The same picture" is within BOOT_TOLERANCE, not byte-equal, and that is
// measured, not assumed. On Apple M5 / ANGLE Metal the FIRST boot in a browser
// computes TUBESET's receiver state (`sig.rxState`) one float ULP away from
// every later boot, with byte-identical inputs and uniforms (2026-12-25: boot 0
// differs from boots 1 and 2, which agree; same in every run). A shader compiled
// fresh and one loaded from the GPU process's program cache do not round alike.
// That reaches 1 of 19 200 tile pixels and 8 of 172 800 dock pixels, each by one
// level. The CI screenshot's per-pixel threshold (0.1) would not count those.
//
// The control shows the tolerance can still fail: a different speck level on
// the same frozen face must move far more than the tolerance allows.
//
// What this cannot see, stated because a green run looks the same either way:
// a pure layout change (a cell moving, a colour shifting) that keeps every
// count and geometry check above true. The CI screenshot saw that; nothing does
// now. The picture itself is covered by tubeset-render-smoke.spec.ts.
//
// Frame-driven throughout: the helpers wait on published state and counted
// frames, never on a delay (AGENTS boundary 2).

import { test, expect } from './_fixtures';
import { type Page } from '@playwright/test';
import {
  FACES,
  awaitFaceVideoPainted,
  bootWithFace,
  foldViewportFor,
  frameMember,
  freezeFaceVideo,
  openDock,
  readFoldGeometry,
  unfoldDockPane,
  type BootFaceOptions,
  type FoldGeometry,
} from '../vrt/_shell-faces';

const TYPE = 'tubeset';
const entry = FACES.find((f) => f.type === TYPE) as { type: string; pages: number; videoFaceWhy?: string } | undefined;

// With nothing patched in, the CI scenes showed the raster of a black input:
// near-black, with 4 of 172 800 dock pixels above 24/255 and none on the tile.
// Two boots agreeing on that says little. Weak-reception specks put a picture
// on the tube with nothing patched, and the frozen frame is canonical (fresh
// history, clocks at 0), so the specks land in the same places on every boot.
const PICTURE = { sparkle: 0.8 } as const;
// The control: a different speck level on the same frozen face.
const CONTROL = { sparkle: 0.3 } as const;

/** Boot-to-boot allowance, from the measurement in the header (one level, at most 8 px). */
const BOOT_TOLERANCE = { maxLevel: 2, maxDifferingRatio: 0.001 } as const;
/** The control must move at least this share of pixels by more than BOOT_TOLERANCE.maxLevel. */
const CONTROL_MIN_MOVED_RATIO = 0.01;

const TILE_ROOT = (memberId: string): string => `.svelte-flow__node[data-id="${memberId}"]`;
const DOCK_ROOT = '[data-testid="dock-full-view"]';

interface Shot {
  name: string;
  w: number;
  h: number;
  /** RGBA bytes, or null if the canvas has no 2D context to read. */
  px: Buffer | null;
  /** Pixels with any RGB channel above 24/255. */
  lit: number;
  /** FNV-1a of the bytes, for the in-page change wait. */
  sig: string;
}

/** Every canvas under `root`, read through its 2D context. */
async function readCanvases(page: Page, root: string): Promise<Shot[]> {
  const raw = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`no capture root ${sel}`);
    return (Array.from(el.querySelectorAll('canvas')) as HTMLCanvasElement[]).map((c, i) => {
      const name = c.getAttribute('data-testid') ?? `canvas#${i}`;
      let g: CanvasRenderingContext2D | null = null;
      try {
        g = c.getContext('2d');
      } catch {
        /* a context of another kind owns it */
      }
      if (!g || !c.width || !c.height) return { name, w: c.width, h: c.height, b64: null, lit: 0, sig: 'unreadable' };
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let h = 0x811c9dc5;
      let lit = 0;
      let bin = '';
      for (let i = 0; i < d.length; i++) {
        h = Math.imul(h ^ d[i]!, 0x01000193) >>> 0;
        bin += String.fromCharCode(d[i]!);
      }
      for (let p = 0; p < d.length; p += 4) if (Math.max(d[p]!, d[p + 1]!, d[p + 2]!) > 24) lit++;
      return { name, w: c.width, h: c.height, b64: btoa(bin), lit, sig: h.toString(16) };
    });
  }, root);
  return raw.map((r) => ({ ...r, px: r.b64 === null ? null : Buffer.from(r.b64, 'base64') }));
}

interface Diff {
  pixels: number;
  differing: number;
  overTolerance: number;
  maxLevel: number;
}

function diff(a: Shot, b: Shot): Diff {
  if (!a.px || !b.px || a.w !== b.w || a.h !== b.h) throw new Error(`cannot compare ${a.name} ${a.w}x${a.h} with ${b.name} ${b.w}x${b.h}`);
  let differing = 0;
  let overTolerance = 0;
  let maxLevel = 0;
  for (let i = 0; i < a.px.length; i += 4) {
    const d = Math.max(Math.abs(a.px[i]! - b.px[i]!), Math.abs(a.px[i + 1]! - b.px[i + 1]!), Math.abs(a.px[i + 2]! - b.px[i + 2]!), Math.abs(a.px[i + 3]! - b.px[i + 3]!));
    if (d > 0) differing++;
    if (d > BOOT_TOLERANCE.maxLevel) overTolerance++;
    if (d > maxLevel) maxLevel = d;
  }
  return { pixels: a.w * a.h, differing, overTolerance, maxLevel };
}

function expectSamePicture(a: Shot[], b: Shot[], what: string): void {
  expect(b.map((s) => [s.name, s.w, s.h]), `${what}: the same canvases`).toEqual(a.map((s) => [s.name, s.w, s.h]));
  a.forEach((s, i) => {
    const d = diff(s, b[i]!);
    const msg = `${what} ${s.name}: ${d.differing} of ${d.pixels} px differ, ${d.overTolerance} by more than ${BOOT_TOLERANCE.maxLevel}, max ${d.maxLevel}`;
    expect(d.overTolerance, msg).toBe(0);
    expect(d.differing / d.pixels, msg).toBeLessThanOrEqual(BOOT_TOLERANCE.maxDifferingRatio);
  });
}

/** Write node params the way the face does: through the shared doc. */
async function setNodeParams(page: Page, nodeId: string, values: Record<string, number>): Promise<void> {
  await page.evaluate(
    ({ id, values }) => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { params: Record<string, number> } | undefined> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      const n = w.__patch.nodes[id];
      if (!n) throw new Error(`no node ${id}`);
      w.__ydoc.transact(() => {
        for (const [k, v] of Object.entries(values)) n.params[k] = v;
      });
    },
    { id: nodeId, values },
  );
}

/**
 * Over `engineFrames` engine frames, counted in the page, how many frames
 * TUBESET drew. Frozen and held, that is 0.
 */
async function framesDrawnOver(page: Page, nodeId: string, engineFrames: number): Promise<{ drawn: number; engineFrames: number; rafs: number }> {
  return page.evaluate(
    async ({ id, n }) => {
      type Vid = { currentFrameCount: () => number; getNodeHandle: (id: string) => { read?: (k: string) => unknown } | null };
      const vid = (globalThis as unknown as { __engine: () => { getDomain: (d: string) => Vid } }).__engine().getDomain('video');
      const drawn = (): number => Number(vid.getNodeHandle(id)?.read?.('framesElapsed') ?? NaN);
      const f0 = vid.currentFrameCount();
      const d0 = drawn();
      let rafs = 0;
      while (vid.currentFrameCount() - f0 < n && rafs < n * 20) {
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        rafs++;
      }
      return { drawn: drawn() - d0, engineFrames: vid.currentFrameCount() - f0, rafs };
    },
    { id: nodeId, n: engineFrames },
  );
}

/** Wait in the page, frame by frame, until a canvas under `root` stops matching `before`. */
async function framesUntilChanged(page: Page, root: string, before: string[], maxFrames: number): Promise<{ frames: number; samples: number }> {
  return page.evaluate(
    async ({ sel, before, maxFrames }) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`no capture root ${sel}`);
      const canvases = Array.from(el.querySelectorAll('canvas')) as HTMLCanvasElement[];
      const sig = (c: HTMLCanvasElement): string => {
        const g = c.getContext('2d');
        if (!g || !c.width || !c.height) return 'unreadable';
        const d = g.getImageData(0, 0, c.width, c.height).data;
        let h = 0x811c9dc5;
        for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i]!, 0x01000193) >>> 0;
        return h.toString(16);
      };
      let samples = 0;
      for (let f = 1; f <= maxFrames; f++) {
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        samples++;
        if (canvases.some((c, i) => sig(c) !== before[i])) return { frames: f, samples };
      }
      if (samples === 0) throw new Error('framesUntilChanged took no samples');
      return { frames: -1, samples };
    },
    { sel: root, before, maxFrames },
  );
}

async function expectHeld(page: Page, memberId: string, what: string): Promise<void> {
  const held = await framesDrawnOver(page, memberId, 30);
  expect(held.engineFrames, `${what}: the engine kept running (${held.rafs} rAFs)`).toBeGreaterThanOrEqual(30);
  expect(held.drawn, `${what}: frozen TUBESET draws no more frames over ${held.engineFrames} engine frames`).toBe(0);
}

async function expectControlMoves(page: Page, memberId: string, root: string, before: Shot[], what: string): Promise<void> {
  await setNodeParams(page, memberId, CONTROL);
  const moved = await framesUntilChanged(page, root, before.map((s) => s.sig), 240);
  expect(moved.frames, `${what}: a different speck level repaints (${moved.samples} in-page samples)`).toBeGreaterThan(0);
  const after = await readCanvases(page, root);
  const d = diff(before[0]!, after[0]!);
  expect(
    d.overTolerance / d.pixels,
    `${what}: the control moves ${d.overTolerance} of ${d.pixels} px by more than ${BOOT_TOLERANCE.maxLevel}`,
  ).toBeGreaterThanOrEqual(CONTROL_MIN_MOVED_RATIO);
}

const bootOpts = (): BootFaceOptions => (entry?.videoFaceWhy ? { videoFaceWhy: entry.videoFaceWhy } : {});

async function bootFrozenTile(page: Page): Promise<{ memberId: string; shots: Shot[] }> {
  const memberId = await bootWithFace(page, TYPE, bootOpts());
  await setNodeParams(page, memberId, PICTURE);
  await frameMember(page, memberId, 0.45, 'compact');
  await awaitFaceVideoPainted(page, memberId, TILE_ROOT(memberId), `${TYPE}-gpu-compact`);
  await freezeFaceVideo(page, memberId, `${TYPE}-gpu-compact`);
  return { memberId, shots: await readCanvases(page, TILE_ROOT(memberId)) };
}

async function bootFrozenDock(page: Page): Promise<{ memberId: string; geometry: FoldGeometry; shots: Shot[] }> {
  const memberId = await bootWithFace(page, TYPE, bootOpts());
  await setNodeParams(page, memberId, PICTURE);
  await frameMember(page, memberId, 0.7, 'full');
  await openDock(page, memberId, entry!.pages);
  await unfoldDockPane(page);
  const geometry = await readFoldGeometry(page);
  await awaitFaceVideoPainted(page, memberId, DOCK_ROOT, `${TYPE}-gpu-dock`);
  await freezeFaceVideo(page, memberId, `${TYPE}-gpu-dock`);
  return { memberId, geometry, shots: await readCanvases(page, DOCK_ROOT) };
}

const realErrors = (errors: string[]): string[] => errors.filter((e) => !/getUserMedia|audio/i.test(e));

test.describe('TUBESET face on the real GPU (replaces the CI screenshots)', () => {
  test('the roster still describes this face (pages, video boot path)', () => {
    expect(entry, 'tubeset is in the FACES roster').toBeTruthy();
    expect(entry!.pages, 'MASTER, nine groups, MOD').toBe(11);
    expect(entry!.videoFaceWhy, 'boots through the video zone').toBeTruthy();
  });

  test('compact tile: paints, holds frozen, and a second boot paints the same picture', async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    const a = await bootFrozenTile(page);
    expect(a.shots.map((s) => s.name), 'the tile has its video well').toEqual(['video-tile-thumb']);
    expect(a.shots[0]!.px, 'the well is readable').not.toBeNull();
    expect(a.shots[0]!.lit, 'the well shows a picture, so the comparison below means something').toBeGreaterThan(1000);
    await expectHeld(page, a.memberId, 'compact');

    const b = await bootFrozenTile(page);
    expectSamePicture(a.shots, b.shots, 'compact, boot 2 vs boot 1');
    await expectControlMoves(page, b.memberId, TILE_ROOT(b.memberId), b.shots, 'compact');
    expect(realErrors(errors), `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('dock: nothing clipped, one tab per page, one band shown, holds frozen, and a second boot paints the same picture', async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize(foldViewportFor(TYPE));

    const a = await bootFrozenDock(page);
    const g = a.geometry;
    expect(g.hiddenY, `faceplate below the pane: content ${g.scrollH}, shown ${g.clientH}`).toBe(0);
    expect(g.hiddenX, `faceplate right of the pane: content ${g.scrollW}, shown ${g.clientW}`).toBe(0);
    expect(g.tabs, 'one tab chip per page').toBe(entry!.pages);
    expect(g.renderedBands, `a tab-railed face shows one band at a time (bands: ${g.bands.length})`).toBe(1);
    expect(a.shots.map((s) => s.name), 'the dock has its preview').toEqual(['tubeset-face-canvas']);
    expect(a.shots[0]!.px, 'the preview is readable').not.toBeNull();
    expect(a.shots[0]!.lit, 'the preview shows a picture, so the comparison below means something').toBeGreaterThan(10_000);
    await expectHeld(page, a.memberId, 'dock');

    const b = await bootFrozenDock(page);
    expect(b.geometry.tabs, 'boot 2: one tab chip per page').toBe(g.tabs);
    expect(b.geometry.hiddenX + b.geometry.hiddenY, 'boot 2: nothing clipped').toBe(0);
    expectSamePicture(a.shots, b.shots, 'dock, boot 2 vs boot 1');
    await expectControlMoves(page, b.memberId, DOCK_ROOT, b.shots, 'dock');
    expect(realErrors(errors), `pageerrors: ${errors.join(' | ')}`).toEqual([]);
  });
});

// e2e/tests/scene-looks-toybox-layer-videos.spec.ts
//
// TOYBOX VIDEO LAYERS KEEP THEIR FILE — after a reload, and from scene to scene.
//
// Owner ruling 2026-12-20 (video scene clips design, question 8): "Store Toybox
// layer video files the way other video modules store theirs, so they survive a
// reload and looks can swap them." The owner named TOYBOX as the module to test
// hardest.
//
// The flow, on the shipping surface — the default rack, TOYBOX in the purple
// video area, its real face in the dock, the pinned clip player opened with `c`:
//
//   1. KIND → VIDEO on layer 1, pick clip X through the face's own file input.
//      Scene 1's purple cell is double-clicked: look 1 = "layer 1 plays X".
//   2. Layer 2's KIND → GEN (the rest of the look), pick clip Y into layer 1.
//      Scene 2 is saved: look 2 = "layer 1 plays Y, layer 2 is on".
//   3. Each scene is launched, and the layer's video swaps with it.
//   4. The page is RELOADED. With TOYBOX's face never opened again, the layer
//      plays the file it had, and launching the other scene swaps it again —
//      both files are read back from this browser's storage.
//   5. A COLLABORATOR — a second browser with none of the files — gets the same
//      rack. Launching a scene brings the rest of the look (layer 2) with no
//      error, and the face says the video is not loaded here.
//
// ⚠ WHAT "PLAYS X" MEANS HERE, because a stored id that never reaches the
// picture would be a green test and a dead feature. Three readings, each from
// what the module itself holds or draws, never from the stored data alone:
//   * the layer's own <video> element (node-owned, parked when the face is
//     closed): its blob is fetched back and must be X's exact byte length, it
//     is not paused, and its clock moves;
//   * TOYBOX's OUTPUT, read off the engine: the main colour of the picture
//     (the clips' backgrounds differ, #101418 vs #101830) must match the
//     reading taken for that clip when it was picked — and the instrument is
//     first proven to tell X, Y and "no video" apart;
//   * on the collaborator, the console's own words.
//
// DETERMINISM: the engine draw loop is paused (the DRS harness, _render-smoke.ts)
// and this file steps it a fixed number of frames per read, in ONE evaluate —
// mark, step, read — for the reason clipplayer-video-looks-picture.spec.ts gives
// (the engine skips a module nobody watched in the last 1.5 s). The <video>
// elements play in real time; each read polls until the picture is the expected
// one or the bound runs out with a message saying what it was. One read is
// event-driven instead: at a loop point of Y, inside the clip's own `seeking`
// event (see "Y LOOPS WITH NO FLASH").
//
// ⚠ THE FILE NAME MATCHES NO HEAVY-WEBGL GLOB, ON PURPOSE (`toybox-*`,
// `video-*` are not run on pull requests — e2e/webgl-heavy-globs.ts). The reads
// are a handful of small frames with the loop paused, like the picture spec.

import { test, expect, type Page } from './_fixtures';
import type { Browser, Locator } from '@playwright/test';
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { waitForMounted } from './_helpers';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { installRenderSmokeHooks } from './_render-smoke';

const CLIP = 'pinned-clipplayer';
const TB = 'sl-toybox';
const STEPS = 4;
/** Flow-space y of the video area's top edge (`COLUMN_BASELINE_Y`). */
const AREA_TOP = 4320;
/** Inside the area and on screen once `v` has framed it (as LINES is in
 *  clipplayer-video-looks-picture.spec.ts). */
const TB_POS = { x: 60, y: AREA_TOP + 400 };

const X_PATH = fileURLToPath(new URL('../fixtures/lobby-clip.webm', import.meta.url));
const Y_PATH = fileURLToPath(new URL('../fixtures/av-clip.webm', import.meta.url));
const X_BYTES = statSync(X_PATH).size;
const Y_BYTES = statSync(Y_PATH).size;

/** The video layer under test (0-indexed; the face calls it L1). */
const VLAYER = 0;
/** The layer whose KIND is the "rest of the look" (the face's L2). */
const OTHER = 1;

const SCRATCH_STORAGE_KEY = 'pt:local-scratch-id';
const VIDEO_DB = 'patchtogether-video-handles';
const VIDEO_STORE = 'handles';

interface StoredLayer {
  kind?: string;
  videoSource?: string;
  videoMeta?: { name?: string | null; handleId?: string };
}
interface PageGlobals {
  __patch: { nodes: Record<string, { type?: string; data?: { layers?: StoredLayer[]; videoLooks?: unknown } } | undefined> };
  __ydoc: { transact: (fn: () => void) => void };
  __openDockFullView: (id: string) => void;
  __ensureEngine: () => Promise<unknown>;
  __persistence: { save: () => unknown; load: (env: unknown) => unknown };
  __toyboxLayerVideo: (id: string) => Array<{ layer: number; heldId: string | null; readingId: string | null; missingId: string | null }>;
  __engine: () => {
    getDomain: (d: string) => {
      gl: WebGL2RenderingContext;
      step: () => void;
      currentFrameCount: () => number;
      outputTexture: (id: string) => WebGLTexture | null;
      res: { width: number; height: number };
      pullStats: () => { framesDrawn: Record<string, number>; cardVisible: Record<string, boolean> };
    };
  } | null;
}

// ───────────────────────────── boot ─────────────────────────────

async function boot(page: Page, opts: { addToybox: boolean }): Promise<void> {
  await page.goto('/rack');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
  await page.waitForFunction(
    (id) => {
      const w = globalThis as unknown as Partial<PageGlobals>;
      return (
        !!w.__patch?.nodes[id] &&
        !!w.__patch.nodes['pinned-mixmstrs'] &&
        typeof w.__openDockFullView === 'function' &&
        typeof w.__ensureEngine === 'function' &&
        typeof w.__toyboxLayerVideo === 'function'
      );
    },
    CLIP,
    { timeout: BOOT_MS },
  );
  // Sound on: the same seam `spawnPatch` uses. From here a launch is queued
  // and the clip engine applies it.
  await page.evaluate(() => (globalThis as unknown as PageGlobals).__ensureEngine());
  if (opts.addToybox) {
    await page.evaluate(
      ({ id, pos }) => {
        const w = globalThis as unknown as PageGlobals;
        w.__ydoc.transact(() => {
          (w.__patch.nodes as Record<string, unknown>)[id] = { id, type: 'toybox', domain: 'video', position: pos, params: {} };
        });
      },
      { id: TB, pos: TB_POS },
    );
  }
  await waitForMounted(page, [TB]);
}

/** Frame the video area the way a person would — the `v` key — so TOYBOX's
 *  tile is on screen and the engine draws it. */
async function frameVideoArea(page: Page): Promise<void> {
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('v');
  await expect(page.locator(`.svelte-flow__node[data-id="${TB}"]`), 'after `v`, TOYBOX is on screen').toBeInViewport({
    timeout: BOOT_MS,
  });
}

const tbPane = (page: Page): Locator => page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${TB}"]`);
const clipPane = (page: Page): Locator => page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${CLIP}"]`);

/** TOYBOX's real face, in the dock. */
async function openToyboxFace(page: Page): Promise<Locator> {
  await page.evaluate((id) => (globalThis as unknown as PageGlobals).__openDockFullView(id), TB);
  const body = tbPane(page).getByTestId('toybox-face-body');
  await expect(body).toBeVisible({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS });
  return body;
}

async function openClipPlayer(page: Page): Promise<Locator> {
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('c');
  const pane = clipPane(page);
  await expect(pane.getByTestId('clipplayer-face-grid')).toBeVisible({ timeout: BOOT_MS });
  return pane;
}

/** Pick a layer tab, then set its KIND with the face's own select. */
async function setKind(body: Locator, layer: number, kind: string): Promise<void> {
  const tab = body.getByTestId(`toybox-layer-tab-${layer}`);
  await expect(tab).toBeVisible({ timeout: 15_000 });
  await tab.dispatchEvent('click');
  await expect(tab).toHaveAttribute('data-active', 'true');
  // { force } — TOYBOX's compositor keeps the main thread busy, and the
  // option list is not the subject (toybox-video-inputs.spec.ts, same call).
  await body.getByTestId('toybox-kind-select').selectOption(kind, { force: true });
}

/** Pick `path` into the active layer through the face's real file input. */
async function pickFile(body: Locator, path: string): Promise<void> {
  const input = body.getByTestId('toybox-video-input');
  // display:none inside its label — setInputFiles works on a hidden input.
  await expect(input).toHaveCount(1, { timeout: 20_000 });
  await input.setInputFiles(path);
}

// ───────────────────────── what the module holds ─────────────────────────

interface LayerEl {
  present: boolean;
  /** Byte length of the blob the element plays (-1: none / unreadable). */
  bytes: number;
  paused: boolean;
  readyState: number;
  where: 'parking' | 'dock' | 'other' | 'absent';
}

/** The layer's node-owned <video>, read in the page. */
function layerEl(page: Page, layer = VLAYER): Promise<LayerEl> {
  return page.evaluate(
    async ({ id, layer }) => {
      const v = document.querySelector(
        `video[data-testid="toybox-layer-video-${layer}"][data-node-id="${id}"]`,
      ) as HTMLVideoElement | null;
      if (!v) return { present: false, bytes: -1, paused: true, readyState: 0, where: 'absent' as const };
      let bytes = -1;
      const src = v.currentSrc || v.getAttribute('src') || '';
      if (src.startsWith('blob:')) {
        try {
          bytes = (await (await fetch(src)).blob()).size;
        } catch {
          bytes = -1;
        }
      }
      return {
        present: true,
        bytes,
        paused: v.paused,
        readyState: v.readyState,
        where: v.closest('[data-testid="node-media-parking"]')
          ? ('parking' as const)
          : v.closest('[data-testid="dock-full-view"]')
            ? ('dock' as const)
            : ('other' as const),
      };
    },
    { id: TB, layer },
  );
}

/** The layer element plays the file of `bytes` length: it holds exactly those
 *  bytes, it is not paused, and its clock moves (any change counts — the clip
 *  loops, so a wrap is movement too). */
async function expectLayerPlays(page: Page, bytes: number, what: string): Promise<void> {
  await expect
    .poll(async () => {
      const s = await layerEl(page);
      return s.bytes === bytes && !s.paused && s.readyState >= 2 ? 'playing it' : JSON.stringify(s);
    }, { timeout: 30_000, message: `${what}: the layer's own <video> holds the ${bytes}-byte file and plays` })
    .toBe('playing it');
  await page.waitForFunction(
    ({ id, layer }) => {
      const v = document.querySelector(
        `video[data-testid="toybox-layer-video-${layer}"][data-node-id="${id}"]`,
      ) as HTMLVideoElement | null;
      if (!v) return false;
      const w = globalThis as unknown as { __slT0?: { src: string; t: number } };
      if (!w.__slT0 || w.__slT0.src !== v.src) {
        w.__slT0 = { src: v.src, t: v.currentTime };
        return false;
      }
      if (v.currentTime === w.__slT0.t) return false;
      delete w.__slT0;
      return true;
    },
    { id: TB, layer: VLAYER },
    { timeout: 20_000 },
  );
}

const layers = (page: Page): Promise<StoredLayer[]> =>
  page.evaluate((id) => {
    const l = (globalThis as unknown as PageGlobals).__patch.nodes[id]?.data?.layers;
    return l ? (JSON.parse(JSON.stringify(l)) as StoredLayer[]) : [];
  }, TB);

/** The stored-file id the video layer names. */
const namedId = async (page: Page): Promise<string | null> => (await layers(page))[VLAYER]?.videoMeta?.handleId ?? null;

/** Byte length of the file stored under `id` in this browser (null: none). */
function storedBytes(page: Page, id: string): Promise<number | null> {
  return page.evaluate(
    ({ db, store, id }) =>
      new Promise<number | null>((resolve) => {
        const req = indexedDB.open(db);
        req.onerror = () => resolve(null);
        req.onsuccess = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains(store)) {
            d.close();
            resolve(null);
            return;
          }
          const get = d.transaction(store, 'readonly').objectStore(store).get(id);
          get.onsuccess = () => {
            d.close();
            const rec = get.result as { blob?: Blob } | undefined;
            resolve(rec?.blob instanceof Blob ? rec.blob.size : null);
          };
          get.onerror = () => {
            d.close();
            resolve(null);
          };
        };
      }),
    { db: VIDEO_DB, store: VIDEO_STORE, id },
  );
}

// ───────────────────────── what the module draws ─────────────────────────

interface Frame {
  framesDelta: number;
  drawn: number;
  cardVisible: boolean | undefined;
  fbComplete: boolean;
  glErrors: number[];
  /** The most common colour of the picture (8-level buckets, bucket centre). */
  main: [number, number, number];
  /** Share of the picture in that bucket, 0..1. */
  share: number;
  /** For a read at a loop point: the layer element's readyState then. */
  gapReadyState?: number;
}

/** Bounds the wait for a loop point (Y is a ~2 s loop). A failure bound only:
 *  the read itself is triggered by the element's own `seeking` event. */
const LOOP_POINT_BOUND_MS = 20_000;

/** Mark, step, read — ONE evaluate (see the header). With `atLoopPoint`, the
 *  same read runs inside the layer element's next `seeking` event while the
 *  element is below HAVE_CURRENT_DATA — the gap a loop opens (Chromium holds
 *  readyState at HAVE_METADATA for the whole seek back to 0). The steps run in
 *  that one task, so the element cannot leave the gap between them. */
function readFrame(page: Page, opts: { atLoopPoint?: boolean } = {}): Promise<Frame> {
  return page.evaluate(
    ({ id, steps, layer, atLoopPoint, boundMs }) => {
      const eng = (globalThis as unknown as PageGlobals).__engine();
      if (!eng) throw new Error('no engine');
      const vid = eng.getDomain('video');
      const gl = vid.gl;
      const measure = (): Frame => {
        while (gl.getError() !== gl.NO_ERROR) { /* drain what was there before */ }
        const tex = vid.outputTexture(id); // the watch mark
        const drawnBefore = vid.pullStats().framesDrawn[id] ?? 0;
        const before = vid.currentFrameCount();
        for (let i = 0; i < steps; i++) vid.step();
        const framesDelta = vid.currentFrameCount() - before;
        const stats = vid.pullStats();
        const glErrors: number[] = [];
        let e: number;
        while ((e = gl.getError()) !== gl.NO_ERROR) glErrors.push(e);
        const { width: W, height: H } = vid.res;
        const fb = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        const fbComplete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        const px = new Uint8Array(W * H * 4);
        if (fbComplete) gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteFramebuffer(fb);
        while (gl.getError() !== gl.NO_ERROR) { /* drain the readback */ }
        const counts = new Map<number, number>();
        for (let i = 0; i < px.length; i += 4) {
          const key = ((px[i]! >> 3) << 10) | ((px[i + 1]! >> 3) << 5) | (px[i + 2]! >> 3);
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        let best = 0;
        let bestN = -1;
        for (const [k, n] of counts) if (n > bestN) { best = k; bestN = n; }
        const centre = (b: number): number => (b << 3) + 4;
        return {
          framesDelta,
          drawn: (stats.framesDrawn[id] ?? 0) - drawnBefore,
          cardVisible: stats.cardVisible[id],
          fbComplete,
          glErrors,
          main: [centre((best >> 10) & 31), centre((best >> 5) & 31), centre(best & 31)] as [number, number, number],
          share: px.length ? bestN / (px.length / 4) : 0,
        };
      };
      if (!atLoopPoint) return measure();
      const v = document.querySelector(
        `video[data-testid="toybox-layer-video-${layer}"][data-node-id="${id}"]`,
      ) as HTMLVideoElement | null;
      if (!v) throw new Error('no layer <video> to read a loop point of');
      return new Promise<Frame>((resolve, reject) => {
        let seekingEvents = 0;
        const done = (): void => {
          v.removeEventListener('seeking', onSeeking);
          clearTimeout(bound);
        };
        const onSeeking = (): void => {
          seekingEvents++;
          // Already back above the gap: this event cannot test the gap, wait
          // for the next loop.
          const gapReadyState = v.readyState;
          if (gapReadyState >= 2) return;
          done();
          resolve({ ...measure(), gapReadyState });
        };
        const bound = setTimeout(() => {
          done();
          reject(new Error(`no loop point below HAVE_CURRENT_DATA within ${boundMs} ms (${seekingEvents} seeking events, readyState ${v.readyState}, paused ${v.paused})`));
        }, boundMs);
        v.addEventListener('seeking', onSeeking);
      });
    },
    { id: TB, steps: STEPS, layer: VLAYER, atLoopPoint: !!opts.atLoopPoint, boundMs: LOOP_POINT_BOUND_MS },
  );
}

/** The picture's main colour, after requiring that TOYBOX was really drawn in
 *  every frame stepped (a skipped module hands back a stale frame). */
async function mainColour(page: Page, opts: { atLoopPoint?: boolean } = {}): Promise<[number, number, number]> {
  const f = await readFrame(page, opts);
  expect(f.fbComplete, 'the TOYBOX output can be read').toBe(true);
  expect(f.glErrors, 'no GL errors while drawing').toEqual([]);
  expect(f.framesDelta, 'the engine stepped exactly the frames asked for').toBe(STEPS);
  expect(
    f.drawn,
    `TOYBOX was drawn in every one of those frames (its tile is ${
      f.cardVisible === undefined ? 'of unknown visibility' : f.cardVisible ? 'on screen' : 'OFF SCREEN'
    })`,
  ).toBe(STEPS);
  return f.main;
}

const dist = (a: readonly number[], b: readonly number[]): number =>
  Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

/** Two readings this far apart are different pictures (more than one 8-level
 *  bucket in one channel). */
const APART = 12;

/** Is `c` the picture `want` rather than any of `others`? NEARER to it than to
 *  each of them; the references are proven far apart first.
 *
 *  ⚠ RELATIVE, NOT A TIGHT ABSOLUTE MATCH, on measurement: clip X's main colour
 *  is not one fixed value. Across six local runs its reference read
 *  [92,20,44], [84,20,44] and [76,20,36] — which frame of the clip is sampled
 *  moves it by up to ~18. Y read [12,28,44] and "no video" [12,20,28] every
 *  time, ~70 away from X. A ±12 match would turn that frame-to-frame drift into
 *  a flake; "nearest reference wins" cannot, and still cannot be met by the
 *  other clip or by no video. The loose absolute bound only rejects a picture
 *  that is none of the three. */
const isPicture = (c: number[], want: number[], others: number[][]): boolean =>
  dist(c, want) <= 3 * APART && others.every((o) => dist(c, want) < dist(c, o));

/** Poll until TOYBOX draws the picture `want`, or fail saying what it drew. */
async function expectPicture(page: Page, want: number[], others: number[][], what: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const c = await mainColour(page);
        return isPicture(c, want, others) ? 'match' : `main colour ${JSON.stringify(c)}`;
      },
      { timeout: 30_000, message: `${what}: TOYBOX draws ${JSON.stringify(want)}, not any of ${JSON.stringify(others)}` },
    )
    .toBe('match');
}

// ───────────────────────────── the launcher ─────────────────────────────

const cell = (clip: Locator, scene: number): Locator => clip.getByTestId(`clipplayer-video-${scene}`);

async function expectOn(clip: Locator, scene: number): Promise<void> {
  await expect(cell(clip, scene)).toHaveAttribute('data-state', 'active', { timeout: 20_000 });
}

/** The TOYBOX layers stored in the look on `scene`, straight from the patch. */
const lookLayers = (page: Page, scene: number): Promise<StoredLayer[] | null> =>
  page.evaluate(
    ({ clip, tb, scene }) => {
      const looks = (globalThis as unknown as PageGlobals).__patch.nodes[clip]?.data?.videoLooks as
        | Record<string, { modules: Record<string, { data?: { layers?: StoredLayer[] } }> } | undefined>
        | undefined;
      const l = looks?.[String(scene)]?.modules?.[tb]?.data?.layers;
      return l ? (JSON.parse(JSON.stringify(l)) as StoredLayer[]) : null;
    },
    { clip: CLIP, tb: TB, scene },
  );

/** Rows in the scratch replica's update log — a rise means the latest edit
 *  reached IndexedDB, so a reload will bring it back. */
async function replicaRows(page: Page): Promise<number> {
  return page.evaluate(async (key) => {
    const id = localStorage.getItem(key);
    if (!id) return 0;
    const name = `pt-rack-v1-${id}`;
    const list = (await (indexedDB as unknown as { databases?: () => Promise<{ name?: string }[]> }).databases?.()) ?? [];
    if (!list.some((d) => d.name === name)) return 0;
    return new Promise<number>((resolve) => {
      const req = indexedDB.open(name);
      req.onerror = () => resolve(0);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('updates')) {
          db.close();
          resolve(0);
          return;
        }
        const keys = db.transaction('updates', 'readonly').objectStore('updates').getAllKeys();
        keys.onsuccess = () => {
          db.close();
          resolve((keys.result as unknown[]).length);
        };
        keys.onerror = () => {
          db.close();
          resolve(0);
        };
      };
    });
  }, SCRATCH_STORAGE_KEY);
}

// ───────────────────────────── the collaborator ─────────────────────────────

async function collaborator(
  browser: Browser,
  envelope: unknown,
  ids: { x: string; y: string },
  refs: { x: number[]; y: number[]; idle: number[] },
): Promise<void> {
  // A fresh context is a fresh browser profile: its file store is empty.
  const ctx = await browser.newContext();
  const errors: string[] = [];
  try {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await installRenderSmokeHooks(page);
    await boot(page, { addToybox: true });
    // The SAME rack, as a rack-mate's browser receives it: the encoded doc.
    await page.evaluate((env) => (globalThis as unknown as PageGlobals).__persistence.load(env), envelope);
    await expect
      .poll(async () => (await lookLayers(page, 1))?.[VLAYER]?.videoMeta?.handleId ?? null, {
        timeout: SLOW_BOOT_TEST_TIMEOUT_MS,
        message: 'the collaborator has the rack, scene 2\'s look included',
      })
      .toBe(ids.y);
    expect(await storedBytes(page, ids.x), 'the collaborator has NOT got file X').toBeNull();
    expect(await storedBytes(page, ids.y), 'the collaborator has NOT got file Y').toBeNull();

    await frameVideoArea(page);
    const clip = await openClipPlayer(page);

    // Scene 2: the rest of the look comes (layer 2 on), the file cannot.
    await cell(clip, 1).click();
    await expectOn(clip, 1);
    await expect
      .poll(async () => (await layers(page))[OTHER]?.kind, { timeout: 20_000, message: 'scene 2: layer 2 is on (the rest of the look)' })
      .toBe('gen');
    expect(await namedId(page), 'the layer names scene 2\'s file').toBe(ids.y);
    await expect
      .poll(async () => (await page.evaluate((id) => (globalThis as unknown as PageGlobals).__toyboxLayerVideo(id), TB))[VLAYER]?.missingId ?? null, {
        timeout: 20_000,
        message: 'the layer registry looked for Y in this browser and found nothing',
      })
      .toBe(ids.y);
    // Scene 1: and back.
    await cell(clip, 0).click();
    await expectOn(clip, 0);
    await expect
      .poll(async () => (await layers(page))[OTHER]?.kind, { timeout: 20_000, message: 'scene 1: layer 2 is off again' })
      .toBe('off');
    expect(await namedId(page)).toBe(ids.x);
    const el = await layerEl(page);
    expect(el.bytes, 'no file plays on the collaborator\'s layer').toBe(-1);
    // The picture is neither clip: it is the layer's idle picture.
    await expectPicture(page, refs.idle, [refs.x, refs.y], 'the collaborator, scene 1');

    // The face says so, in the words it already has.
    const body = await openToyboxFace(page);
    await body.getByTestId(`toybox-layer-tab-${VLAYER}`).dispatchEvent('click');
    await expect(body.getByTestId('toybox-video-filename')).toHaveText('lobby-clip.webm');
    await expect(body.getByTestId('toybox-video-filename')).toHaveAttribute('data-has-local-file', 'false');
    await expect(body.getByTestId('toybox-video-relink')).toBeVisible();

    expect(errors, `no errors on the collaborator's page: ${errors.join('; ')}`).toEqual([]);
  } finally {
    await ctx.close();
  }
}

// ───────────────────────────── the test ─────────────────────────────

test.describe('TOYBOX video layers — the file survives a reload and swaps with the scene', () => {
  test.beforeEach(async ({ page }) => {
    // OPT IN to the scratch replica (default OFF under webdriver), so a reload
    // brings the rack back. addInitScript runs before every document.
    await page.addInitScript(() => {
      (window as unknown as { __ptScratchReplica?: boolean }).__ptScratchReplica = true;
    });
    await installRenderSmokeHooks(page);
  });

  test('pick X, save scene 1; pick Y, save scene 2; launch, reload, launch; a collaborator without the files', async ({
    page,
    browser,
    errorWatch,
  }) => {
    void errorWatch;
    test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS * 5);
    expect(X_BYTES, 'the two clips can be told apart by size').not.toBe(Y_BYTES);

    await boot(page, { addToybox: true });
    await frameVideoArea(page);
    const body = await openToyboxFace(page);

    // ── 1. LAYER 1 → VIDEO. With no file it draws the idle picture. ──
    await setKind(body, VLAYER, 'video');
    await expect(body.getByTestId('toybox-video-input')).toHaveCount(1, { timeout: 20_000 });
    await expect
      .poll(async () => (await readFrame(page)).drawn, { timeout: BOOT_MS, message: 'TOYBOX is drawn in every frame stepped' })
      .toBe(STEPS);
    const idle = await mainColour(page);

    // ── 2. PICK X through the face. ──
    await pickFile(body, X_PATH);
    await expectLayerPlays(page, X_BYTES, 'X picked');
    await expect.poll(() => namedId(page), { timeout: 20_000, message: 'the layer names a stored file' }).not.toBeNull();
    const idX = (await namedId(page))!;
    await expect
      .poll(() => storedBytes(page, idX), { timeout: 20_000, message: 'X\'s bytes are in this browser\'s video file store' })
      .toBe(X_BYTES);
    await expect(body.getByTestId('toybox-video-local')).toBeVisible();
    let refX: number[] = [];
    await expect
      .poll(async () => dist((refX = await mainColour(page)), idle), {
        timeout: 30_000,
        message: `X reaches TOYBOX's output (idle picture ${JSON.stringify(idle)})`,
      })
      .toBeGreaterThanOrEqual(APART);

    // ── 3. SCENE 1 = X: double-click its empty purple cell. ──
    const clip = await openClipPlayer(page);
    await expect(cell(clip, 0)).toHaveAttribute('data-state', 'empty');
    await cell(clip, 0).dblclick();
    await expectOn(clip, 0);
    expect((await lookLayers(page, 0))?.[VLAYER]?.videoMeta?.handleId, 'look 1 names X').toBe(idX);

    // ── 4. LAYER 2 → GEN, then PICK Y into layer 1. ──
    await setKind(body, OTHER, 'gen');
    await expect.poll(async () => (await layers(page))[OTHER]?.kind, { timeout: 10_000 }).toBe('gen');
    await body.getByTestId(`toybox-layer-tab-${VLAYER}`).dispatchEvent('click');
    await pickFile(body, Y_PATH);
    await expectLayerPlays(page, Y_BYTES, 'Y picked');
    await expect.poll(() => namedId(page), { timeout: 20_000 }).not.toBe(idX);
    const idY = (await namedId(page))!;
    expect(idY).toBeTruthy();
    await expect.poll(() => storedBytes(page, idY), { timeout: 20_000, message: 'Y\'s bytes are stored' }).toBe(Y_BYTES);
    // THE DELETE GUARD: Y replaced X in the layer, and scene 1's look still
    // wants X — its bytes must still be here.
    expect(await storedBytes(page, idX), 'X is kept: a look still names it').toBe(X_BYTES);
    // Y's OWN picture: apart from X AND from the idle picture, in the same
    // reading. ⚠ "Apart from X" alone is met by the idle picture too (~70 from
    // X). The old wait checked only that, so a read that landed on an idle
    // frame became Y's reference (CI run 50938079544: "[12,20,28] vs
    // [12,20,28]", read while Y had been playing for 6 s — a loop point, see
    // below). A new file is idle until its first frame is uploaded, by design,
    // so an idle reading here is simply "not Y yet".
    let refY: number[] = [];
    await expect
      .poll(
        async () => {
          refY = await mainColour(page);
          const fromX = dist(refY, refX);
          const fromIdle = dist(refY, idle);
          return fromX >= APART && fromIdle >= APART
            ? 'Y'
            : `main colour ${JSON.stringify(refY)}: ${fromX.toFixed(1)} from X, ${fromIdle.toFixed(1)} from idle`;
        },
        {
          timeout: 30_000,
          message: `Y reaches TOYBOX's output: a picture apart from X ${JSON.stringify(refX)} and from idle ${JSON.stringify(idle)}`,
        },
      )
      .toBe('Y');
    // ── Y LOOPS WITH NO FLASH. ── At each loop point Chromium holds the
    // element below HAVE_CURRENT_DATA while it seeks back to 0. Before the
    // same-source hold (video-frame-upload.ts), every engine frame in that gap
    // drew the idle picture: a flash at every loop, on screen and here (the CI
    // failure above was a read that landed in one). Read INSIDE the gap, at the
    // loop's own `seeking` event: TOYBOX must still draw Y.
    const atLoop = await mainColour(page, { atLoopPoint: true });
    expect(
      isPicture(atLoop, refY, [refX, idle]),
      `at Y's loop point TOYBOX still draws Y ${JSON.stringify(refY)}, not idle ${JSON.stringify(idle)}: drew ${JSON.stringify(atLoop)}`,
    ).toBe(true);
    // The instrument's own readings, kept on the report: what "X", "Y" and
    // "no video" looked like on this machine.
    test.info().annotations.push({
      type: 'toybox main colour',
      description: `idle ${JSON.stringify(idle)} · X ${JSON.stringify(refX)} · Y ${JSON.stringify(refY)}`,
    });

    // ── 5. SCENE 2 = Y: right-click → save video state. ──
    await cell(clip, 1).click({ button: 'right' });
    await page.getByTestId(`clipplayer-video-menu-save-${CLIP}`).click();
    await expectOn(clip, 1);
    expect((await lookLayers(page, 1))?.[VLAYER]?.videoMeta?.handleId, 'look 2 names Y').toBe(idY);

    // ── 6. LAUNCH EACH SCENE: the layer's video swaps with it. ──
    await cell(clip, 0).click();
    await expectOn(clip, 0);
    await expectLayerPlays(page, X_BYTES, 'scene 1 launched');
    await expectPicture(page, refX, [refY, idle], 'scene 1 launched');
    expect((await layers(page))[OTHER]?.kind, 'scene 1: layer 2 is off').toBe('off');
    await expect(body.getByTestId('toybox-video-filename')).toHaveText('lobby-clip.webm');
    await expect(body.getByTestId('toybox-video-local'), 'the face says the file is loaded').toBeVisible();

    await clip.getByTestId('clipplayer-scene-launch-1').click();
    await expectOn(clip, 1);
    await expectLayerPlays(page, Y_BYTES, 'scene 2 play button');
    await expectPicture(page, refY, [refX, idle], 'scene 2 play button');
    expect((await layers(page))[OTHER]?.kind, 'scene 2: layer 2 is on').toBe('gen');

    // Leave scene 1 on, and make sure that reached IndexedDB before the reload.
    const rowsBefore = await replicaRows(page);
    await cell(clip, 0).click();
    await expectOn(clip, 0);
    await expectLayerPlays(page, X_BYTES, 'scene 1 again');
    await expect.poll(() => replicaRows(page), { timeout: 15_000, message: 'the launch reached the scratch replica' }).toBeGreaterThan(rowsBefore);

    // The rack as a rack-mate would receive it (for step 8).
    const envelope = await page.evaluate(() => (globalThis as unknown as PageGlobals).__persistence.save());
    expect(envelope, '__persistence.save() is available (E2E-hooks build)').toBeTruthy();

    // ── 7. RELOAD. TOYBOX's face is not opened again. ──
    await page.reload();
    await boot(page, { addToybox: false });
    expect(await namedId(page), 'the reloaded rack names X on the layer').toBe(idX);
    await expect(tbPane(page), 'nothing has mounted TOYBOX\'s face').toHaveCount(0);
    await expectLayerPlays(page, X_BYTES, 'after the reload');
    expect((await layerEl(page)).where, 'the element is the node\'s own, parked').toBe('parking');
    await frameVideoArea(page);
    await expectPicture(page, refX, [refY, idle], 'after the reload');

    // Launching scene 2 swaps it — Y comes from this browser's storage too.
    const clip2 = await openClipPlayer(page);
    await cell(clip2, 1).click();
    await expectOn(clip2, 1);
    await expectLayerPlays(page, Y_BYTES, 'after the reload, scene 2 launched');
    await expectPicture(page, refY, [refX, idle], 'after the reload, scene 2 launched');
    await cell(clip2, 0).click();
    await expectOn(clip2, 0);
    await expectLayerPlays(page, X_BYTES, 'after the reload, scene 1 launched');
    await expectPicture(page, refX, [refY, idle], 'after the reload, scene 1 launched');
    await expect(tbPane(page), 'still with no TOYBOX face mounted').toHaveCount(0);

    // ── 8. A COLLABORATOR WITHOUT THE FILES. ──
    await collaborator(browser, envelope, { x: idX, y: idY }, { x: refX, y: refY, idle });
  });
});

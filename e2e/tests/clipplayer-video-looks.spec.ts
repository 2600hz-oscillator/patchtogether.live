// e2e/tests/clipplayer-video-looks.spec.ts
//
// VIDEO SCENE CLIPS — the purple column at the far right of the clip launcher.
//
// Each scene row has one video clip. It holds a LOOK: how every module in the
// purple video area was set when it was saved. This file walks the flow the
// owner described, through the real controls:
//
//   set up a look → double-click the purple cell of scene 1 (it fills in, and
//   you stay on the launcher) → right-click, copy → right-click scene 2, paste
//   → bring scene 2's look on → change it → right-click, "save video state" →
//   launch each scene and see its own look come back.
//
// ⚠ WHAT IS ASSERTED, AND WHY IT IS NOT "THE DATA WAS WRITTEN". A look that is
// stored correctly and never reaches the modules would be a green test and a
// dead feature. So after every launch this reads the module's OWN CONTROL on
// its faceplate (`aria-valuenow`, the number the knob draws) as well as the
// stored value. The picture itself is read in
// clipplayer-video-looks-picture.spec.ts.
//
// ⚠ EVERY CHANGE TO A MODULE HERE IS MADE WITH THAT MODULE'S REAL CONTROL — a
// key press on a focused fader, or a drag on a knob. A store write would skip
// the face's own writer, and one of the bugs this work fixed (the TOYBOX CV
// SCALE knob jumping back when let go) lived exactly there.
//
// Driven on the shipping surface: the default rack, the pinned clip player,
// opened with the `c` key. The video engine's draw loop is paused before boot
// (the picture is not this file's subject), so nothing here depends on how
// fast the renderer is.
//
// ⚠ TWO LAUNCH PATHS, AND BOTH ARE WALKED. Before sound is switched on there
// is no clip engine, so a look is applied by the click itself. Once the engine
// is up, the click only QUEUES the look and the engine brings it on (at the
// bar line when clips are playing). The two describes below are those two.
//
// WHAT THIS FILE CANNOT SEE: the exact moment of a switch against the music
// (that is clipplayer-video-look.test.ts, on a fake audio clock), two browsers
// at once (video-looks-convergence.test.ts), and the picture.

import { test, expect, type Page } from './_fixtures';
import type { Locator } from '@playwright/test';
import { waitForMounted } from './_helpers';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { installRenderSmokeHooks } from './_render-smoke';

const CLIP = 'pinned-clipplayer';
/** Flow-space y of the video area's top edge (`COLUMN_BASELINE_Y`). */
const AREA_TOP = 4320;
/** A row in the LOWER half of the area — the half that only exists since the
 *  area was made twice as tall. A module here must be part of a look. */
const AREA_ROW_Y = AREA_TOP + 620;

interface StoredNode {
  type?: string;
  position?: { x: number; y: number };
  params?: Record<string, number>;
  data?: Record<string, unknown>;
}
interface PageGlobals {
  __patch: { nodes: Record<string, StoredNode> };
  __ydoc: { transact: (fn: () => void) => void };
  __engine?: () => unknown;
  __ensureEngine: () => Promise<unknown>;
  __openDockFullView: (id: string) => void;
}

/** One module under test: where its control is and how to turn it. */
interface ModCase {
  id: string;
  type: string;
  domain: 'video' | 'audio';
  /** The faceplate tab the control is on, when the face has tabs. */
  tab?: string;
  /** Extra steps to reach the control (TOYBOX: its own CV tab). */
  reach?: (pane: Locator) => Promise<void>;
  /** The `role="slider"` element of the control. */
  control: (pane: Locator) => Locator;
  /** `fader` takes Home / End from the keyboard; `knob` is dragged. */
  kind: 'fader' | 'knob';
  /** The stored value the control writes (null = never written yet). */
  read: (page: Page) => Promise<number | null>;
}

const param = (id: string, pid: string) => (page: Page) =>
  page.evaluate(
    ({ id, pid }) => {
      const w = globalThis as unknown as PageGlobals;
      const v = w.__patch.nodes[id]?.params?.[pid];
      return typeof v === 'number' ? v : null;
    },
    { id, pid },
  );

const BACKDRAFT: ModCase = {
  id: 'vl-backdraft',
  type: 'backdraft',
  domain: 'video',
  tab: 'feedback',
  control: (pane) => pane.locator('[data-testid="control-zoom"]:visible').first(),
  kind: 'fader',
  read: param('vl-backdraft', 'zoom'),
};
const LINES: ModCase = {
  id: 'vl-lines',
  type: 'lines',
  domain: 'video',
  control: (pane) => pane.locator('[data-testid="control-thickness"]:visible').first(),
  kind: 'fader',
  read: param('vl-lines', 'thickness'),
};
const CAMERA: ModCase = {
  id: 'vl-camera',
  type: 'cameraInput',
  domain: 'video',
  control: (pane) => pane.locator('[data-testid="control-gain"]:visible').first(),
  kind: 'fader',
  read: param('vl-camera', 'gain'),
};
const LFO: ModCase = {
  id: 'vl-lfo',
  type: 'lfo',
  domain: 'audio',
  control: (pane) => pane.locator('[data-testid="control-depth"]:visible').first(),
  kind: 'knob',
  read: param('vl-lfo', 'depth'),
};
const TOYBOX: ModCase = {
  id: 'vl-toybox',
  type: 'toybox',
  domain: 'video',
  reach: async (pane) => {
    await expect(pane.getByTestId('toybox-face-body')).toBeVisible({ timeout: 60_000 });
    await pane.getByTestId('toybox-face-tab-cv').click();
    await expect(pane.getByTestId('toybox-face-pane')).toHaveAttribute('data-tab', 'cv');
  },
  // THE KNOB THE OWNER REPORTED: "when i twist the knobs to attenuate CV
  // scaling, they don't stay where i let them go".
  control: (pane) => pane.locator('[data-testid="toybox-dial-cv1:scale"]'),
  kind: 'knob',
  read: (page) =>
    page.evaluate(() => {
      const w = globalThis as unknown as PageGlobals;
      const cv = w.__patch.nodes['vl-toybox']?.data?.cvInputs as
        | Record<string, { scale?: number } | undefined>
        | undefined;
      const v = cv?.cv1?.scale;
      return typeof v === 'number' ? v : null;
    }),
};

/** CI has no camera. Give the page one unlabelled camera and a refusal, which
 *  is what a browser shows before permission is granted, so the camera module
 *  sits idle the same way on every machine (see
 *  camerainput-shell-source.spec.ts for the long version). Every other device
 *  the machine reports is passed through untouched. */
async function stubCamera(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const nav = navigator as Navigator & { mediaDevices?: unknown };
    if (!nav.mediaDevices) {
      Object.defineProperty(nav, 'mediaDevices', { value: {}, configurable: true });
    }
    const md = nav.mediaDevices as {
      enumerateDevices: () => Promise<unknown[]>;
      getUserMedia: (c?: unknown) => Promise<MediaStream>;
      addEventListener?: (t: string, f: () => void) => void;
      removeEventListener?: (t: string, f: () => void) => void;
    };
    const real = md.enumerateDevices?.bind(md);
    md.enumerateDevices = async () => {
      const others = real ? await real().catch(() => [] as unknown[]) : [];
      return [
        ...others.filter((d) => (d as { kind?: string }).kind !== 'videoinput'),
        { deviceId: 'fake-cam-1', kind: 'videoinput', label: '', groupId: 'g1' },
      ];
    };
    md.getUserMedia = () =>
      Promise.reject(new DOMException('e2e: camera denied by design', 'NotAllowedError'));
    md.addEventListener ??= () => {};
    md.removeEventListener ??= () => {};
  });
}

/** Boot the default rack with the video draw loop paused, put `mods` in the
 *  video area and open the clip player with the `c` key. */
async function boot(page: Page, mods: ModCase[], opts: { engine: boolean }): Promise<Locator> {
  await installRenderSmokeHooks(page);
  await stubCamera(page);
  await page.goto('/rack');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
  await page.waitForFunction(
    (id) => {
      const w = globalThis as unknown as Partial<PageGlobals>;
      return (
        !!w.__patch?.nodes[id] &&
        !!w.__patch.nodes['pinned-timelorde'] &&
        typeof w.__openDockFullView === 'function' &&
        typeof w.__ensureEngine === 'function'
      );
    },
    CLIP,
    { timeout: BOOT_MS },
  );
  if (opts.engine) {
    // The same seam `spawnPatch` uses. In the app the engine comes up when a
    // module is added from the palette or sound is switched on.
    await page.evaluate(() => (globalThis as unknown as PageGlobals).__ensureEngine());
  }
  await page.evaluate(
    ({ mods, y }) => {
      const w = globalThis as unknown as PageGlobals;
      w.__ydoc.transact(() => {
        mods.forEach((m, i) => {
          w.__patch.nodes[m.id] = {
            id: m.id,
            type: m.type,
            domain: m.domain,
            position: { x: 60 + i * 330, y },
            params: {},
          } as StoredNode;
        });
      });
    },
    { mods: mods.map((m) => ({ id: m.id, type: m.type, domain: m.domain })), y: AREA_ROW_Y },
  );
  await waitForMounted(page, mods.map((m) => m.id));
  await page.keyboard.press('c');
  const pane = page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${CLIP}"]`);
  await expect(pane.getByTestId('clipplayer-face-deck')).toBeVisible({ timeout: BOOT_MS });
  await expect(pane.getByTestId(`clipplayer-video-chip-${CLIP}`)).toHaveText('VID');
  return pane;
}

const hasEngine = (page: Page) =>
  page.evaluate(() => !!(globalThis as unknown as PageGlobals).__engine?.());

/** Open `mod`'s faceplate beside the clip player and return its pane. */
async function openModule(page: Page, mod: ModCase): Promise<Locator> {
  await page.evaluate((id) => (globalThis as unknown as PageGlobals).__openDockFullView(id), mod.id);
  const pane = page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${mod.id}"]`);
  await expect(pane).toBeVisible({ timeout: BOOT_MS });
  if (mod.tab) await pane.getByTestId(`faceplate-tab-${mod.tab}`).click();
  await mod.reach?.(pane);
  await expect(mod.control(pane)).toBeVisible({ timeout: BOOT_MS });
  // The dock holds two panes; opening a third drops the oldest. The launcher
  // was opened first, so each module pane is closed before the next one opens.
  await expect(
    page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${CLIP}"]`),
    'the launcher stays open beside the module',
  ).toBeVisible();
  return pane;
}

async function closeModule(page: Page, mod: ModCase): Promise<void> {
  const pane = page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${mod.id}"]`);
  await pane.getByTestId('faceplate-close').click();
  await expect(pane).toHaveCount(0);
}

const faceValue = async (slider: Locator): Promise<number> =>
  Number(await slider.getAttribute('aria-valuenow'));

/**
 * Turn `mod`'s control with a real gesture and return the value it was left
 * at. `to` picks the end of the range for a fader (Home = bottom, End = top);
 * a knob is dragged toward whichever side has more room.
 *
 * It then requires the two things the TOYBOX bug broke: the value is stored,
 * and the control still SHOWS it after the gesture ends.
 */
async function turn(page: Page, mod: ModCase, pane: Locator, to: 'top' | 'bottom'): Promise<number> {
  const slider = mod.control(pane);
  const before = await slider.evaluate((el) => ({
    now: Number(el.getAttribute('aria-valuenow')),
    min: Number(el.getAttribute('aria-valuemin')),
    max: Number(el.getAttribute('aria-valuemax')),
  }));
  const tol = Math.max(1e-3, (before.max - before.min) * 0.02);
  if (mod.kind === 'fader') {
    await slider.focus();
    await page.keyboard.press(to === 'top' ? 'End' : 'Home');
  } else {
    await slider.scrollIntoViewIfNeeded();
    // Wait until the knob has stopped moving on screen (the pane slides in and
    // the face lays out) — a count of FRAMES in which its box did not change,
    // not a delay. Resolves with the box, so the drag needs no second read.
    const box = await slider.evaluate(
      (el, need) =>
        new Promise<{ x: number; y: number; width: number; height: number }>((resolve) => {
          let last = el.getBoundingClientRect();
          let still = 0;
          let seen = 0;
          const tick = (): void => {
            const r = el.getBoundingClientRect();
            if (Math.abs(r.x - last.x) >= 1 || Math.abs(r.y - last.y) >= 1) still = 0;
            else still++;
            last = r;
            // Bounded: a layout that never settles fails in the drag's own
            // assertion below with a real message instead of hanging here.
            if (still >= need || ++seen >= 600) {
              return resolve({ x: r.x, y: r.y, width: r.width, height: r.height });
            }
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }),
      20,
    );
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    // Up raises the value. Go toward the side with more room, so the value
    // always changes whatever it started at.
    const dy = before.now <= (before.min + before.max) / 2 ? -55 : 55;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy + dy, { steps: 2 });
    await page.mouse.up();
  }

  // The gesture was STORED (a first gesture starts from "never written")…
  let stored = before.now;
  await expect
    .poll(
      async () => {
        stored = (await mod.read(page)) ?? before.now;
        return Math.abs(stored - before.now);
      },
      { timeout: 10_000, message: `${mod.type}: the gesture changed the stored value (was ${before.now})` },
    )
    .toBeGreaterThan(tol);
  // …and the control STAYS WHERE IT WAS LET GO.
  await expect
    .poll(async () => Math.abs((await faceValue(slider)) - stored), {
      timeout: 10_000,
      message: `${mod.type}: the control still shows ${stored} after the gesture ends`,
    })
    .toBeLessThan(tol);
  return stored;
}

const cell = (clip: Locator, scene: number): Locator => clip.getByTestId(`clipplayer-video-${scene}`);

/** A look coming ON. With the engine running the click only queues the look
 *  and the engine's next tick brings it on, so this is a wait on the cell's
 *  own state, bounded generously for a loaded CI shard. */
async function expectOn(clip: Locator, scene: number): Promise<void> {
  await expect(cell(clip, scene)).toHaveAttribute('data-state', 'active', { timeout: 20_000 });
}

/** Right-click a purple cell and pick a row of its menu. */
async function menu(page: Page, clip: Locator, scene: number, row: 'save' | 'copy' | 'paste' | 'clear'): Promise<void> {
  await cell(clip, scene).click({ button: 'right' });
  const item = page.getByTestId(`clipplayer-video-menu-${row}-${CLIP}`);
  await expect(item).toBeEnabled();
  await item.click();
  await expect(page.getByTestId(`clipplayer-video-menu-${CLIP}`)).toHaveCount(0);
}

/** What the look stored on `scene` holds, straight from the patch. */
const storedLook = (page: Page, scene: number) =>
  page.evaluate(
    ({ id, scene }) => {
      const w = globalThis as unknown as PageGlobals;
      const looks = w.__patch.nodes[id]?.data?.videoLooks as
        | Record<string, { id: string; modules: Record<string, { type: string }> } | undefined>
        | undefined;
      const look = looks?.[String(scene)];
      if (!look) return null;
      const plain = JSON.parse(JSON.stringify(look)) as { id: string; modules: Record<string, { type: string }> };
      return { id: plain.id, modules: Object.keys(plain.modules).sort(), types: Object.values(plain.modules).map((m) => m.type) };
    },
    { id: CLIP, scene },
  );

/** The types of every module sitting in the video area right now. */
const typesInArea = (page: Page) =>
  page.evaluate((top) => {
    const w = globalThis as unknown as PageGlobals;
    return Object.values(w.__patch.nodes)
      .filter((n) => {
        const p = n.position;
        return !!p && p.x >= 0 && p.x < 1800 && p.y >= top && p.y < top + 1080;
      })
      .map((n) => String(n.type));
  }, AREA_TOP);

/**
 * THE OWNER'S FLOW, for every module in `mods`. Each `expectFace` reads the
 * module's own control back off its faceplate.
 */
async function ownerFlow(page: Page, clip: Locator, mods: ModCase[]): Promise<void> {
  const a: Record<string, number> = {};
  const b: Record<string, number> = {};

  // ── 1. Set up look A with each module's own control. ──
  for (const mod of mods) {
    const pane = await openModule(page, mod);
    a[mod.id] = await turn(page, mod, pane, 'top');
    await closeModule(page, mod);
  }

  // ── 2. DOUBLE-CLICK the empty purple cell of scene 1: it fills in, it is
  //       the look that is on, and we are STILL ON THE LAUNCHER (no note grid).
  await expect(cell(clip, 0)).toHaveAttribute('data-state', 'empty');
  await cell(clip, 0).dblclick();
  await expectOn(clip, 0);
  await expect(clip.getByTestId('faceplate-tab-play')).toHaveAttribute('aria-selected', 'true');
  await expect(clip.getByTestId('faceplate-tab-edit')).toHaveAttribute('aria-selected', 'false');
  await expect(clip.getByTestId('clipplayer-face-grid')).toBeVisible();
  await expect(clip.getByTestId(`clipplayer-video-selected-${CLIP}`)).toHaveText('VID·S1');

  const look1 = await storedLook(page, 0);
  expect(look1, 'scene 1 holds a look').not.toBeNull();
  for (const mod of mods) expect(look1!.modules, `${mod.type} is in the look`).toContain(mod.id);
  // The area also holds things a look must NOT take: the video output and the
  // recorder are the rack's plumbing, not part of a look. They are in the
  // area (first line: the instrument can see them) and not in the look.
  const inArea = await typesInArea(page);
  expect(inArea, 'the default rack keeps its video output in the video area').toContain('videoOut');
  expect(look1!.types).not.toContain('videoOut');
  expect(look1!.types).not.toContain('recorderbox');
  expect(look1!.types).not.toContain('clipplayer');
  await expect(cell(clip, 0)).toHaveAttribute('data-modules', String(look1!.modules.length));
  // Nothing has been touched since the save, so there is no "changed" dot.
  await expect(cell(clip, 0)).not.toHaveAttribute('data-changed', '1');

  // ── 3. COPY scene 1, PASTE onto scene 2. The paste fills the cell and does
  //       not switch the picture.
  await menu(page, clip, 0, 'copy');
  await expect(cell(clip, 1)).toHaveAttribute('data-state', 'empty');
  await menu(page, clip, 1, 'paste');
  await expect(cell(clip, 1)).toHaveAttribute('data-state', 'look');
  await expect(cell(clip, 0)).toHaveAttribute('data-state', 'active');
  const look2 = await storedLook(page, 1);
  expect(look2!.modules).toEqual(look1!.modules);
  expect(look2!.id, 'the pasted look is its own look, not a second name for the first').not.toBe(look1!.id);

  // ── 4. Bring scene 2's look on, then TWEAK it with the real controls. ──
  await cell(clip, 1).click();
  await expectOn(clip, 1);
  await expect(cell(clip, 0)).toHaveAttribute('data-state', 'look');
  for (const mod of mods) {
    const pane = await openModule(page, mod);
    b[mod.id] = await turn(page, mod, pane, 'bottom');
    expect(Math.abs(b[mod.id]! - a[mod.id]!), `${mod.type}: the tweak is a different setting`).toBeGreaterThan(1e-3);
    // The cell shows that the look that is on no longer matches what is saved.
    await expect(cell(clip, 1), `${mod.type}: an unsaved change shows on the cell`).toHaveAttribute('data-changed', '1');
    await closeModule(page, mod);
  }

  // ── 5. RIGHT-CLICK → SAVE VIDEO STATE on scene 2. ──
  await menu(page, clip, 1, 'save');
  await expectOn(clip, 1);
  await expect(cell(clip, 1)).not.toHaveAttribute('data-changed', '1');

  // ── 6. LAUNCH EACH SCENE: its own look comes back, on the faces. ──
  //
  // `faces: true` also opens every module and reads its own control. It is
  // asked for once per launch route (the purple cell, the scene's play
  // button) and once per look, rather than on all four launches: each read
  // opens and closes a dock pane, and four rounds of that would double this
  // test's time for no new information.
  const expectLook = async (want: Record<string, number>, what: string, faces: boolean): Promise<void> => {
    for (const mod of mods) {
      await expect
        .poll(() => mod.read(page), { timeout: 20_000, message: `${what}: ${mod.type} is stored at its saved value` })
        .toBeCloseTo(want[mod.id]!, 3);
    }
    if (!faces) return;
    for (const mod of mods) {
      const pane = await openModule(page, mod);
      await expect
        .poll(() => faceValue(mod.control(pane)), { timeout: 10_000, message: `${what}: the ${mod.type} control shows its saved value` })
        .toBeCloseTo(want[mod.id]!, 3);
      await closeModule(page, mod);
    }
  };

  await cell(clip, 0).click();
  await expectOn(clip, 0);
  await expectLook(a, 'scene 1 video clip', true);
  await expect(cell(clip, 0)).not.toHaveAttribute('data-changed', '1');

  await cell(clip, 1).click();
  await expectOn(clip, 1);
  await expectLook(b, 'scene 2 video clip', false);

  // ── 7. THE SCENE'S OWN PLAY BUTTON brings the look with it — this is the
  //       point of the feature: the look changes with the scene.
  await clip.getByTestId('clipplayer-scene-launch-0').click();
  await expectOn(clip, 0);
  await expectLook(a, 'scene 1 play button', false);
  await clip.getByTestId('clipplayer-scene-launch-1').click();
  await expectOn(clip, 1);
  await expectLook(b, 'scene 2 play button', true);

  // ── 8. A SCENE WITH NO VIDEO CLIP leaves the picture as it is. ──
  await clip.getByTestId('clipplayer-scene-launch-2').click();
  await expect(cell(clip, 2)).toHaveAttribute('data-state', 'empty');
  await expect(cell(clip, 1), 'scene 2\'s look stays on').toHaveAttribute('data-state', 'active');
  for (const mod of mods) expect(await mod.read(page)).toBeCloseTo(b[mod.id]!, 3);

  // ── 9. CLEAR empties the cell and leaves the modules as they are. ──
  await menu(page, clip, 0, 'clear');
  await expect(cell(clip, 0)).toHaveAttribute('data-state', 'empty');
  expect(await storedLook(page, 0)).toBeNull();
  for (const mod of mods) expect(await mod.read(page)).toBeCloseTo(b[mod.id]!, 3);
  // A click on the emptied cell has nothing to bring on.
  await cell(clip, 0).click();
  await expect(cell(clip, 1)).toHaveAttribute('data-state', 'active');
}

// ── THE THREE TESTS RUN ONE AFTER ANOTHER, NOT SIDE BY SIDE ────────────────
//
// Same reason, same fix as the heavy sweep in io-spec-consistency.spec.ts.
// Each test here is about 190 clicks and reads on a rack that is drawing video
// modules, and on CI that drawing is done by the software renderer. The suite
// runs four workers, so left alone these three start together and take the
// renderer from each other.
//
// MEASURED, same code both times (CI runs 50623754665 and 50630234601, e2e
// shard 2): on an ordinary runner the two engine tests took 102 s and 99 s.
// On a slow runner, where the whole shard took 1.6 times as long, they took
// 220 s and 235 s: 2.2 times as long, so they slowed down more than the shard
// did, against a 270 s limit. They passed, with 35 s to spare.
//
// `mode: 'default'`, not `'serial'`: in order in one worker, and a failure in
// one does not skip the others. This changes when they run. No limit was
// raised.
test.describe.configure({ mode: 'default' });

test.describe('video scene clips — before sound is switched on', () => {
  test('BACKDRAFT and LINES: save scene 1, copy, paste to scene 2, tweak, save again, and each scene brings its own look back', async ({
    page,
    errorWatch,
  }) => {
    test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS * 3);
    const clip = await boot(page, [BACKDRAFT, LINES], { engine: false });
    // The premise of this describe: no engine, so the click itself applies the
    // look. If the app ever boots the engine on its own here, this says so
    // instead of silently testing the other path twice.
    expect(await hasEngine(page), 'no audio engine yet').toBe(false);
    await ownerFlow(page, clip, [BACKDRAFT, LINES]);
    expect(await hasEngine(page), 'nothing in the flow switched sound on').toBe(false);
  });
});

test.describe('video scene clips — with the clip engine running', () => {
  test('TOYBOX (the CV SCALE knob) and CAMERA: the same flow, with the engine bringing each look on', async ({
    page,
    errorWatch,
  }) => {
    test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS * 3);
    const clip = await boot(page, [TOYBOX, CAMERA], { engine: true });
    expect(await hasEngine(page), 'the audio engine is up').toBe(true);
    await ownerFlow(page, clip, [TOYBOX, CAMERA]);
  });

  test('BACKDRAFT, LINES and an LFO (modulation sitting in the video area) through the engine', async ({
    page,
    errorWatch,
  }) => {
    test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS * 3);
    const clip = await boot(page, [BACKDRAFT, LINES, LFO], { engine: true });
    expect(await hasEngine(page)).toBe(true);
    await ownerFlow(page, clip, [BACKDRAFT, LINES, LFO]);
  });
});

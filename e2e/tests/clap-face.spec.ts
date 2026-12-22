// CLAP's FACE, driven for real. Three claims that only a browser can settle.
//
//   1. THE STRIKE PAD MAKES SOUND, ON BOTH SIDES OF THE STEREO PAIR. The pad
//      is a `face.momentary` param, and a press writes the engine only (never
//      the saved rack). faces-parity proves the press reaches that seam; it is
//      structurally unable to hear anything. This presses the real pad on an
//      UNPATCHED clap and listens at scope taps on `stereo_l` and `stereo_r`.
//      It carries its own negative control: both taps are first shown to read
//      SILENCE, so a silent-before / loud-after pair fails on a dead pad AND on
//      a tap that was never measuring this module.
//   2. THE PRESS LEAVES NOTHING IN THE RACK. A pad that wrote `strike: 1` into
//      the saved graph and lost its release would hold the trigger high for
//      good, and no sequencer could strike the clap again.
//   3. A CONTROL THE REWORK ADDED READS OUT IN WORDS AND WRITES THE RACK. The
//      dial paints no number; its `aria-valuetext` is the def's `format`.
//      LOW CUT must say `off` at rest (the stage is bypassed there), and
//      dragging BODY must commit a value to the patch graph.
//
// AUDIO-AVAILABILITY: audio-only, no WebGL and no renderer tolerance needed.
// The video engine's frame loop is paused outright (installRenderSmokeHooks)
// so the software rasterizer does not compete for the main thread; nothing
// here is a claim about a rendered frame.
//
// ⚠ THE LISTENING WINDOW IS OPENED BEFORE THE PRESS, NOT AFTER IT. A clap is
// over in a fraction of a second. "Press, then start listening" is a race
// against the runner: on a loaded machine the round trip can be longer than
// the clap. So each tap's observation is started first (one in-page loop that
// ends the moment the jack is audible, with a cap that only bounds the
// failure), the pad is pressed while those loops run, and then they are
// awaited. The press lands inside the observed window by construction.

import { test, expect, type Page, type Locator } from '@playwright/test';
import { spawnPatch } from './_helpers';
import { installRenderSmokeHooks } from './_render-smoke';
import { readScopePeakOverWindow, describeScopeWindow } from './_module-coverage-helpers';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';

test.describe.configure({ mode: 'parallel', timeout: SLOW_BOOT_TEST_TIMEOUT_MS });

const AUDIBLE_FLOOR = 0.01;
const SUSTAINED_RMS = 0.001;
/** CAP that BOUNDS THE FAILURE; it is NOT the gate. */
const AUDIBLE_CAP_MS = 8_000;
/** Full-window observation for the silence leg — no early exit. */
const SILENCE_WINDOW_MS = 600;

const TAPS = [
  { port: 'stereo_l', scope: 'scp-l' },
  { port: 'stereo_r', scope: 'scp-r' },
] as const;

/** Read the live graph value of one param (null when unset). */
function readParam(page: Page, nodeId: string, pid: string): Promise<number | null> {
  return page.evaluate(
    ({ nodeId, pid }) => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { params?: Record<string, number> } | undefined> };
      };
      return w.__patch.nodes[nodeId]?.params?.[pid] ?? null;
    },
    { nodeId, pid },
  );
}

/**
 * Scroll a control to the middle of the viewport and return its centre, in ONE
 * in-page round trip (the faces-parity idiom). A dock faceplate with this many
 * controls runs below the fold, and a pointer aimed at an off-screen box hits
 * nothing and writes nothing.
 */
async function centreOf(control: Locator): Promise<{ cx: number; cy: number }> {
  return await control.evaluate((el) => {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    return { cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
  });
}

/** Open the clap's dock faceplate and return the dock-tier shell inside it. */
async function openDock(page: Page, nodeId: string): Promise<Locator> {
  const shell = page.locator(`.svelte-flow__node[data-id="${nodeId}"] [data-testid="module-shell"]`);
  await expect(shell).toBeVisible();
  await shell.getByTestId('shell-open-dock').click();
  const faceplate = page.getByTestId('dock-full-view');
  await expect(faceplate).toBeVisible();
  const dockShell = faceplate.locator('[data-testid="module-shell"][data-shell-tier="dock"]');
  await expect(dockShell).toBeVisible();
  return dockShell;
}

test('clap face: the STRIKE pad plays an unpatched clap on both sides, and leaves nothing in the rack', async ({ page }) => {
  await installRenderSmokeHooks(page);
  await page.goto('/rack');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });

  // NOTHING is patched into trigger_in — that is the whole point. The only
  // wires are the module's own stereo pair into two scope taps.
  await spawnPatch(
    page,
    [
      { id: 'cl', type: 'clap', position: { x: 360, y: 60 }, domain: 'audio', params: { level: 0 } },
      { id: 'scp-l', type: 'scope', position: { x: 820, y: 60 }, domain: 'audio', params: { timeMs: 50 } },
      { id: 'scp-r', type: 'scope', position: { x: 820, y: 320 }, domain: 'audio', params: { timeMs: 50 } },
    ],
    TAPS.map((t) => ({
      id: `e-${t.port}`,
      from: { nodeId: 'cl', portId: t.port },
      to: { nodeId: t.scope, portId: 'ch1' },
    })),
  );

  const faceplate = await openDock(page, 'cl');

  // ── NEGATIVE CONTROL, in-test: an unpatched, un-struck clap is SILENT on
  // both sides. If either window were already loud, the "loud after" assert
  // below would prove nothing about the pad. No `until…` target: watch the
  // whole window. ──
  for (const tap of TAPS) {
    const before = await readScopePeakOverWindow(page, tap.scope, SILENCE_WINDOW_MS);
    expect(
      before.peak,
      `clap.${tap.port} makes no sound until the clap is struck — ${describeScopeWindow(before)}`,
    ).toBeLessThan(AUDIBLE_FLOOR);
  }

  // ── The real pad, pressed while both taps are already listening. ──
  const pad = faceplate.locator('[data-testid="control-strike"]');
  await expect(pad, 'the strike pad is on the faceplate').toBeVisible();
  expect(await readParam(page, 'cl', 'strike'), 'a fresh clap stores no strike value').toBeNull();

  // Aim first, so nothing but the press itself happens once the taps listen.
  const padAt = await centreOf(pad);
  await page.mouse.move(padAt.cx, padAt.cy);

  const listening = TAPS.map((tap) =>
    readScopePeakOverWindow(page, tap.scope, AUDIBLE_CAP_MS, {
      untilPeak: AUDIBLE_FLOOR,
      untilRms: SUSTAINED_RMS,
    }),
  );

  // If an assertion below fails first, these are never awaited; mark them
  // handled so the real failure is the one reported.
  for (const l of listening) l.catch(() => {});

  await page.mouse.down();
  await expect(pad, 'the pad reports that it is held').toHaveAttribute('aria-pressed', 'true');
  // Read WHILE STILL HELD: if the press wrote the saved graph, this is where
  // it shows.
  expect(
    await readParam(page, 'cl', 'strike'),
    'the press must reach the engine only — a stored value here is the stuck-pad defect',
  ).toBeNull();
  await page.mouse.up();
  await expect(pad, 'the pad is not left pressed').toHaveAttribute('aria-pressed', 'false');

  const heard = await Promise.all(listening);
  for (const [i, tap] of TAPS.entries()) {
    const w = heard[i]!;
    expect(
      w.peak,
      `pressing STRIKE plays the clap on clap.${tap.port} — ${describeScopeWindow(w)}`,
    ).toBeGreaterThan(AUDIBLE_FLOOR);
    expect(
      w.rms,
      `clap.${tap.port} carries a clap, not a single stray sample — ${describeScopeWindow(w)}`,
    ).toBeGreaterThan(SUSTAINED_RMS);
  }
  expect(await readParam(page, 'cl', 'strike'), 'the gesture left nothing in the rack').toBeNull();
});

test('clap face: a control the rework added reads out in words and writes the rack', async ({ page }) => {
  await installRenderSmokeHooks(page);
  await page.goto('/rack');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
  await spawnPatch(page, [{ id: 'cl', type: 'clap', position: { x: 360, y: 60 }, domain: 'audio' }]);

  const faceplate = await openDock(page, 'cl');

  // ── The dials speak the def's `format`, not a bare number. Two that say
  // something a number cannot: LOW CUT is bypassed at rest, and SNAP is a
  // balance between two layers. ──
  await expect(
    faceplate.locator('[data-testid="control-low_cut"]'),
    'LOW CUT at rest is OFF (the stage is skipped, not run at 20 Hz)',
  ).toHaveAttribute('aria-valuetext', 'off');
  await expect(
    faceplate.locator('[data-testid="control-snap"]'),
    'SNAP reads as a balance between the hands and the room',
  ).toHaveAttribute('aria-valuetext', '50% hands');

  // ── Dragging a control the rework added changes the GRAPH. ──
  const body = faceplate.locator('[data-testid="control-body"]');
  const spokenAtRest = await body.getAttribute('aria-valuetext');
  expect(await readParam(page, 'cl', 'body'), 'a fresh clap stores no BODY value').toBeNull();
  const { cx, cy } = await centreOf(body);
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy - 60, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(() => readParam(page, 'cl', 'body'), {
      message: 'dragging BODY commits a value into the shared patch graph',
    })
    .not.toBeNull();
  expect(
    await readParam(page, 'cl', 'body'),
    'an upward drag raises BODY above its resting 0',
  ).toBeGreaterThan(0);
  // …and the spoken value follows it.
  await expect(body).not.toHaveAttribute('aria-valuetext', spokenAtRest ?? '');
});

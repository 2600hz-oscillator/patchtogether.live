// CYMBAL's FACE, driven for real in the default shell. Three claims that only
// a browser can settle, and none of them is "the DOM re-labelled itself":
//
//   1. THE AUDITION MAKES SOUND. `cymbal-strike` is a family cell with no
//      backing ParamDef, so every def-reading gate (contract-lock,
//      module-face-lint, module-docs-lint) is blind to whether it does
//      anything: a dead button passes all three. This clicks the real cell
//      and listens at a SCOPE tap on the module's own output.
//      The test carries its OWN negative control: it first proves the tap
//      reads SILENCE with nothing cabled to any trigger input, then strikes.
//      Silent-before / loud-after fails on a dead button AND on a tap that
//      was never measuring this module.
//   2. THE AUDITION IS NOT A PATCH EDIT. The strike is a host-side source, so
//      the node's params must be the same after it as before.
//   3. THE VOICE SWITCH CHANGES THE GRAPH, and the picture follows it. The
//      switch is the hero's control; clicking a position must reach `__patch`
//      (the durable, shared, undoable state), and the decay graph must then
//      fill in that sound's curve.
//
// ── HOW THE STRIKE IS OBSERVED ──────────────────────────────────────────────
//
// One click is one hit, and a default closed hat is over in about 50 ms. A
// read that started after the click returned could miss it on a loaded
// runner. So the cymbal is spawned with VOICE on CRASH and a long crash decay:
// the hit rings for seconds, and the read waits UNTIL audible with a cap that
// only bounds the failure. No window here is a wall-clock assertion.
//
// Audio only: no WebGL, no rendered frame is asserted.
//
// FILENAME: `cymbal-face.spec.ts` matches none of WEBGL_HEAVY_GLOBS, so it
// runs in the sharded `e2e` matrix.

import { test, expect, type Page } from './_fixtures';
import { spawnPatch } from './_helpers';
import { readScopePeakOverWindow, describeScopeWindow } from './_module-coverage-helpers';
import { SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';

const NODE = 'cy';
const SCOPE = 'scp';

const AUDIBLE_FLOOR = 0.05;
/** An unstruck cymbal writes exact zeros. */
const SILENCE_CEILING = 0.001;
/** Full window for the silence half: no early exit. */
const SILENCE_WINDOW_MS = 800;
/** Cap that BOUNDS a failure on the audible half; `untilPeak` is the gate. */
const AUDIBLE_CAP_MS = 8_000;

// A BOUND, not a gate (the invisible 30 s default is too short for a cold
// default-shell boot on a loaded runner).
test.describe.configure({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS + AUDIBLE_CAP_MS + SILENCE_WINDOW_MS });

/** The node's stored params, read off the patch store. */
async function storedParams(page: Page): Promise<Record<string, number>> {
  return page.evaluate((id) => {
    const w = globalThis as unknown as {
      __patch: { nodes: Record<string, { params: Record<string, number> }> };
    };
    return { ...(w.__patch.nodes[id]?.params ?? {}) };
  }, NODE);
}

test('cymbal face: STRIKE auditions an uncabled cymbal without editing the patch, and the VOICE switch writes the graph', async ({
  page,
  rack,
  errorWatch,
}) => {
  void rack; // the fixture has already opened the rack

  // NOTHING is cabled to a trigger input: that is the point. The only wire is
  // the module's own output into a scope tap. VOICE starts on CRASH with a
  // long decay so one strike stays audible for seconds (see the header).
  await spawnPatch(
    page,
    [
      { id: NODE, type: 'cymbal', position: { x: 360, y: 60 }, domain: 'audio', params: { voice: 2, crash_decay: 6000, bloom: 0 } },
      { id: SCOPE, type: 'scope', position: { x: 820, y: 320 }, domain: 'audio', params: { timeMs: 200 } },
    ],
    [
      {
        id: 'e1',
        from: { nodeId: NODE, portId: 'audio_l' },
        to: { nodeId: SCOPE, portId: 'ch1' },
        sourceType: 'audio',
        targetType: 'audio',
      },
    ],
  );

  const shell = page.locator(`.svelte-flow__node[data-id="${NODE}"] [data-testid="module-shell"]`);
  await expect(shell).toBeVisible();
  await shell.getByTestId('shell-open-dock').click();
  const faceplate = page.getByTestId('dock-full-view');
  await expect(faceplate).toBeVisible();

  // ── The hero: the picture, the VOICE switch and STRIKE, once each. ──
  const hero = faceplate.getByTestId('cymbal-hero');
  await expect(hero, 'the decay graph is on the faceplate').toBeVisible();
  for (const name of ['closed', 'open', 'crash']) {
    await expect(hero.getByTestId(`cymbal-curve-${name}`), `the ${name} curve is drawn`).toHaveCount(1);
  }
  const voice = faceplate.locator('[data-testid="control-voice"]');
  await expect(voice, 'exactly one VOICE switch').toHaveCount(1);
  await expect(voice.getByRole('radio'), 'three named positions, not a dial').toHaveText(['CLOSED', 'OPEN', 'CRASH']);
  await expect(voice.getByRole('radio', { name: 'CRASH', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(hero, 'the picture fills in the sound VOICE selects').toHaveAttribute('data-selected', 'crash');
  const strike = faceplate.getByTestId('shell-cell-cymbal-strike');
  await expect(strike, 'exactly one audition cell').toHaveCount(1);
  await expect(strike, 'the audition cell is a real enabled button').toBeEnabled();

  // ── NEGATIVE CONTROL, in-test: an uncabled, un-struck cymbal is SILENT. If
  // this window were already loud, "loud after" would prove nothing about the
  // button. Deliberately NO `untilPeak`: the whole window is watched. ──
  const before = await readScopePeakOverWindow(page, SCOPE, SILENCE_WINDOW_MS);
  expect(before.polls, 'the silence window was really observed').toBeGreaterThan(5);
  expect(
    before.peak,
    `an uncabled cymbal makes no sound until it is struck: ${describeScopeWindow(before)}`,
  ).toBeLessThan(SILENCE_CEILING);

  // ── The real cell, clicked once. ──
  const paramsBefore = await storedParams(page);
  await strike.click();
  const after = await readScopePeakOverWindow(page, SCOPE, AUDIBLE_CAP_MS, { untilPeak: AUDIBLE_FLOOR });
  expect(
    after.peak,
    `STRIKE should play a real hit at the module output: ${describeScopeWindow(after)}`,
  ).toBeGreaterThan(AUDIBLE_FLOOR);

  // ── The audition wrote nothing to the graph. ──
  expect(await storedParams(page), 'STRIKE is not a patch edit').toEqual(paramsBefore);

  // ── The VOICE switch is a real GRAPH write, and the picture follows it. ──
  await voice.getByRole('radio', { name: 'OPEN', exact: true }).click();
  await expect
    .poll(async () => (await storedParams(page)).voice, {
      message: 'picking OPEN commits voice = 1 to the shared patch graph',
    })
    .toBe(1);
  await expect(voice.getByRole('radio', { name: 'OPEN', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(hero, 'the decay graph now fills in the open hat').toHaveAttribute('data-selected', 'open');

  // ── The plot window is private view state: it changes the axis and leaves
  // the patch alone. ──
  // Asserted on the labels each window PRINTS (the axis is warped, so the
  // three-quarter tick of a 2 s plot is 1125 ms and of an 8 s plot 4500 ms),
  // not on "the text changed", which a whitespace difference could satisfy.
  const axis = hero.getByTestId('cymbal-graph-axis');
  await expect(axis, 'the plot opens on the 2 s window').toContainText('1125 ms');
  const paramsBeforeZoom = await storedParams(page);
  await hero.getByTestId('cymbal-graph-window').click();
  await expect(axis, 'the window button switches the axis to the 8 s window').toContainText('4500 ms');
  await expect(axis).not.toContainText('1125 ms');
  expect(await storedParams(page), 'zooming the plot is not a patch edit').toEqual(paramsBeforeZoom);

  errorWatch.assertClean();
});

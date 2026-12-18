import { test, expect, type Page } from './_fixtures';
import { installMidiMock } from '../_helpers/midi';
import { pollScopeBandAmp } from '../_helpers/scope-poll';
import { spawnPatch } from './_helpers';
import { readScopePeakOverWindow, describeScopeWindow } from './_module-coverage-helpers';

const synth = { id: 'ridge', type: 'ridgeline', position: { x: 360, y: 60 } };
const scope = { id: 'sc', type: 'scope', position: { x: 680, y: 60 } };
const audio = {
  id: 'audio', from: { nodeId: 'ridge', portId: 'out_l' }, to: { nodeId: 'sc', portId: 'ch1' },
  sourceType: 'audio', targetType: 'audio',
};

test('ridgeline plays both pitches from a default MIDI Lane and stays quiet before note-on', async ({ page, errorWatch }) => {
  await installMidiMock(page);
  await page.goto('/rack?seed=none');
  await spawnPatch(page, [
    { id: 'keys', type: 'midiLane', position: { x: 40, y: 60 } }, synth, scope,
  ], [
    { id: 'notes', from: { nodeId: 'keys', portId: 'poly' }, to: { nodeId: 'ridge', portId: 'poly' },
      sourceType: 'polyPitchGate', targetType: 'polyPitchGate' },
    audio,
  ]);
  await page.getByTestId('shell-cell-midi-lane-connect').click();
  await page.waitForFunction(() =>
    (window as unknown as { __mockMidi: { handlerCount(): number } }).__mockMidi.handlerCount() > 0,
  );
  // A free-running fallback would also pass a simple positive level check.
  const quiet = await readScopePeakOverWindow(page, 'sc', 600);
  expect(quiet.peak, describeScopeWindow(quiet)).toBeLessThan(1e-5);
  await page.evaluate(() => {
    const midi = (window as unknown as { __mockMidi: { noteOn(ch: number, note: number, v: number): void } }).__mockMidi;
    midi.noteOn(1, 57, 100);
    midi.noteOn(1, 64, 100);
  });
  for (const hz of [220, 329.63]) {
    const band = await pollScopeBandAmp(page, 'sc', hz, 0.04, 8000);
    expect(band.best, `${hz} Hz over ${band.samples} samples in ${band.elapsedMs} ms`).toBeGreaterThan(0.04);
  }
});

// Observe the factory's loaded table independently of the face and its labels.
async function loadedSample(page: Page, label: string, previous: number | null) {
  const sample = await page.waitForFunction(({ label, previous }) => {
    const w = window as unknown as {
      __patch: { nodes: { ridge: unknown } };
      __engine: () => { read(node: unknown, key: string): unknown } | null;
    };
    const engine = w.__engine();
    const node = w.__patch.nodes.ridge;
    if (engine?.read(node, 'wavetableLabel') !== label) return false;
    const frames = engine.read(node, 'wavetableFrames') as Float32Array[];
    const value = frames[32]![110]!;
    return Number.isFinite(value) && value !== previous ? { value } : false;
  }, { label, previous });
  const result = await sample.jsonValue();
  if (!result) throw new Error('Wavecel has no terrain loaded');
  return result.value;
}

test('ridgeline dock changes the playing table, and dragging the mountain moves Morph', async ({ page, rack, errorWatch }) => {
  await spawnPatch(page, [synth, scope], [audio]);
  const sounding = await readScopePeakOverWindow(page, 'sc', 8000, { untilRms: 0.05 });
  expect(sounding.rms, describeScopeWindow(sounding)).toBeGreaterThan(0.05);
  await page.evaluate(() => (window as unknown as { __openDockFullView(id: string): void }).__openDockFullView('ridge'));
  const dock = page.locator('[data-pane-node="ridge"]');
  const canvas = dock.getByTestId('ridgeline-terrain');
  await expect(canvas).toBeVisible();
  const initial = await loadedSample(page, 'Killington · VT', null);
  await dock.getByTestId('shell-cell-ridgeline-area').click();
  await page.getByRole('option', { name: /Cannon/ }).click();
  const changed = await loadedSample(page, 'Cannon · NH', initial);
  await expect(canvas).toHaveAccessibleName(/Cannon/);
  await dock.getByTestId('ridgeline-profile-1').click();
  await loadedSample(page, 'Cannon · NH', changed);
  await expect(dock.getByTestId('ridgeline-profile-1')).toHaveAttribute('aria-pressed', 'true');

  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(x, box.y + box.height * 0.75, { steps: 4 });
  await page.mouse.up();
  await expect(canvas).toHaveAttribute('aria-valuenow', /^0\.7[45]/);
  const picture = await canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  await canvas.press('Home');
  await expect(canvas).toHaveAttribute('aria-valuenow', '0');
  await page.waitForFunction((before) => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="ridgeline-terrain"]');
    return c && c.toDataURL() !== before;
  }, picture);
});

test('ridgeline terrain view follows Morph CV, not just the knob', async ({ page, rack, errorWatch }) => {
  // The knob never moves in this test. If the picture changes, it is because
  // the panel followed the modulation on the morph_cv cable.
  await spawnPatch(page, [
    synth, scope,
    { id: 'lfo', type: 'lfo', position: { x: 40, y: 320 }, params: { rate: 2 } },
  ], [
    audio,
    { id: 'mod', from: { nodeId: 'lfo', portId: 'phase0' }, to: { nodeId: 'ridge', portId: 'morph_cv' },
      sourceType: 'cv', targetType: 'cv' },
  ]);
  await page.evaluate(() => (window as unknown as { __openDockFullView(id: string): void }).__openDockFullView('ridge'));
  const canvas = page.locator('[data-pane-node="ridge"]').getByTestId('ridgeline-terrain');
  await expect(canvas).toBeVisible();
  await loadedSample(page, 'Killington · VT', null);
  const knob = await canvas.getAttribute('aria-valuenow');

  // Count distinct pictures across animation frames. One picture means the
  // view is frozen on the knob position while the sound moves.
  await page.waitForFunction(() => {
    const w = window as unknown as { __ridgelinePictures?: Set<string> };
    const c = document.querySelector<HTMLCanvasElement>('[data-pane-node="ridge"] [data-testid="ridgeline-terrain"]');
    if (!c) return false;
    (w.__ridgelinePictures ??= new Set()).add(c.toDataURL());
    return w.__ridgelinePictures.size >= 4;
  }, undefined, { polling: 'raf' });
  await expect(canvas).toHaveAttribute('aria-valuenow', knob!);
});

test('ridgeline terrain view follows clip automation, which never writes the patch', async ({ page, rack, errorWatch }) => {
  // Clip automation plays back through engine.scheduleParam: the sound and the
  // knob move, the stored param does not. A view that reads only the patch
  // sits still under automation — the owner's 2026-12-18 recording.
  await spawnPatch(page, [synth, scope], [audio]);
  await page.evaluate(() => (window as unknown as { __openDockFullView(id: string): void }).__openDockFullView('ridge'));
  const canvas = page.locator('[data-pane-node="ridge"]').getByTestId('ridgeline-terrain');
  await expect(canvas).toBeVisible();
  await loadedSample(page, 'Killington · VT', null);
  const stored = await canvas.getAttribute('aria-valuenow');
  const before = await canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());

  // The same seam ClipPlayer's automation controller drives. No Y.Doc write.
  await page.evaluate(() => {
    const w = window as unknown as {
      __engine: () => { getDomain(d: string): {
        scheduleParam(id: string, param: string, value: number, at: number, ramp: boolean): void;
      } };
    };
    w.__engine().getDomain('audio').scheduleParam('ridge', 'morph', 0.95, 0, false);
  });
  await page.waitForFunction((picture) => {
    const c = document.querySelector<HTMLCanvasElement>('[data-pane-node="ridge"] [data-testid="ridgeline-terrain"]');
    return c && c.toDataURL() !== picture;
  }, before, { polling: 'raf' });
  // The patch value did not move, so the picture changed for the right reason.
  await expect(canvas).toHaveAttribute('aria-valuenow', stored!);
});

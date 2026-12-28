// The LinnStrument's velocity jack against a voice that takes each note's
// loudness as its gate rises.
//
//   [simulated LinnStrument] → keys_poly → TIDYVCO.poly
//                            → keys_vel1 → TIDYVCO.vel → SCOPE

import { test, expect } from './_fixtures';
import { spawnPatch } from './_helpers';
import { readScopePeakOverWindow, describeScopeWindow } from './_module-coverage-helpers';
import { KEY_A, SILENCE_WINDOW_MS, installSim, keysLanes, linnState, sim, timeoutFor } from './_linnstrument-helpers';

const FLOOR = 0.05;

test('@linnstrument a first held key is heard when audio is rendered in the middle of the note-on', async ({ page, rack, errorWatch }) => {
  void rack;
  test.setTimeout(timeoutFor(4));
  await spawnPatch(
    page,
    [
      { id: 'ln', type: 'linnstrument', position: { x: 60, y: 60 }, domain: 'audio' },
      { id: 'tv', type: 'tidyVco', position: { x: 420, y: 60 }, domain: 'audio' },
      { id: 'scp', type: 'scope', position: { x: 900, y: 60 }, domain: 'audio', params: { timeMs: 200 } },
    ],
    [
      { id: 'e-poly', from: { nodeId: 'ln', portId: 'keys_poly' }, to: { nodeId: 'tv', portId: 'poly' }, sourceType: 'polyPitchGate', targetType: 'polyPitchGate' },
      { id: 'e-vel', from: { nodeId: 'ln', portId: 'keys_vel1' }, to: { nodeId: 'tv', portId: 'vel' }, sourceType: 'cv', targetType: 'cv' },
      { id: 'e-out', from: { nodeId: 'tv', portId: 'out_l' }, to: { nodeId: 'scp', portId: 'ch1' }, sourceType: 'audio', targetType: 'audio' },
    ],
  );
  expect(await installSim(page)).toBe(true);
  await sim(page, 'ackUserMode', true);
  await expect.poll(() => linnState(page, 'ln').then((s) => s?.session.userMode)).toBe(true);
  const quiet = await readScopePeakOverWindow(page, 'scp', SILENCE_WINDOW_MS);
  expect(quiet.polls, 'the SCOPE was sampled').toBeGreaterThan(0);
  expect(quiet.peak, `silent before a key: ${describeScopeWindow(quiet)}`).toBeLessThan(0.005);

  // The audio thread does not wait for the page: it can render between any two
  // of a note-on's writes. Hold the page after each write so that it does,
  // every time. A velocity written after the gate leaves this note silent.
  await page.evaluate(() => {
    const w = globalThis as unknown as { __heldWrites: number };
    w.__heldWrites = 0;
    const real = AudioParam.prototype.setValueAtTime;
    AudioParam.prototype.setValueAtTime = function (value, time) {
      const out = real.call(this, value, time);
      w.__heldWrites++;
      const until = performance.now() + 30; // several output buffers
      while (performance.now() < until) { /* the page is busy */ }
      return out;
    };
  });
  await sim(page, 'touch', KEY_A.col, KEY_A.row, { velocity: 127, x: 500 });
  const held = await readScopePeakOverWindow(page, 'scp', 3000, { untilPeak: FLOOR, minMs: 400 });
  expect(await page.evaluate(() => (globalThis as unknown as { __heldWrites: number }).__heldWrites)).toBeGreaterThan(0);
  expect((await keysLanes(page, 'ln')).map((l) => l.lane), 'one key held, on the lane whose velocity is patched').toEqual([0]);
  expect(held.peak, `the held key is heard: ${describeScopeWindow(held)}`).toBeGreaterThan(FLOOR);
  errorWatch.assertClean();
});

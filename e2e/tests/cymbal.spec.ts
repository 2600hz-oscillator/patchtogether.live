// CYMBAL through the REAL SOURCE CHAIN.
//
// The cymbal is struck by trigger edges, so its real default-mode source is a
// real sequencer's gate output. Nothing here drives the engine class or
// injects a synthetic gate: a KRIA runs on its own clock and its `gate1` jack
// is cabled into the module.
//
// ── WHAT ONLY A BROWSER CAN SETTLE ──────────────────────────────────────────
//
// The processor tests prove what each worklet input does. The factory tests
// prove which input index each port is given. Neither proves that a real
// cable, through the real engine, into the real worklet node, makes sound.
// The cymbal has FOUR trigger inputs on four node-input indices, so this
// checks all four, and both legs of the stereo output.
//
// ── ONE RACK, AND THE NEGATIVE CONTROL LIVES IN IT ──────────────────────────
//
// Five cymbals share one running clock:
//
//   KRIA.gate1 → cy-trig.trigger_in      (plays the VOICE selection: closed)
//   KRIA.gate1 → cy-closed.closed_in
//   KRIA.gate1 → cy-open.open_in
//   KRIA.gate1 → cy-crash.crash_in
//   (nothing)  → cy-none                 ← MUST READ ZERO
//
// `cy-none` is the same module, in the same rack, at the same moment, beside
// four siblings that are sounding. The only difference is the missing cable.
// Without it, "the cymbal sounds" and "the scope tap is stuck high" would
// print the same thing. It is read LAST and over its WHOLE window, because
// "it never got loud" only means something if we never stopped looking.
//
// ── THE OBSERVATION IS A BOUNDED CONDITION, NOT A FIXED WINDOW ──────────────
//
// A struck voice cannot sound until the main-thread step scheduler has ticked
// past its lookahead, and how many ticks fit in a wall-clock window is a
// property of the runner. So the audible reads wait UNTIL audible, with a cap
// that only bounds the failure; `readScopePeakOverWindow` samples inside the
// page, so a loaded runner cannot stretch the gaps between samples.
//
// Audio only: no WebGL, no rendered frame is asserted.
//
// The per-sample behaviour (ring times, the closed-over-open choke, every
// control) is pinned in packages/dsp/src/cymbal.test.ts and the raw audio in
// art/scenarios/cymbal/profile.test.ts.

import { test, expect } from './_fixtures';
import { spawnPatch, seedKriaGate, type SpawnEdge, type SpawnNode } from './_helpers';
import { readScopePeakOverWindow, describeScopeWindow } from './_module-coverage-helpers';
import { SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';

test.describe.configure({ mode: 'parallel' });

/** A default hit peaks near 0.6, so this floor is far below a real hit and far
 *  above anything an idle voice (exact digital silence) can read. */
const AUDIBLE_FLOOR = 0.05;
/** An unstruck cymbal writes exact zeros. This leaves room for nothing but
 *  float dust, and is fifty times below the audible floor. */
const SILENCE_CEILING = 0.001;
/** CAP that BOUNDS THE FAILURE on an audible read; the `untilPeak` target is
 *  the gate. A sounding voice ends its window the moment it crosses the floor. */
const AUDIBLE_CAP_MS = 8_000;
/** Full-window observation for the silence leg: no early exit. Long enough to
 *  span several clock steps at any tempo used here. */
const SILENCE_WINDOW_MS = 1_500;

/** The four struck cymbals: node id suffix → the input the clock is cabled to. */
const STRUCK = [
  { id: 'trig', port: 'trigger_in' },
  { id: 'closed', port: 'closed_in' },
  { id: 'open', port: 'open_in' },
  { id: 'crash', port: 'crash_in' },
] as const;

function buildRack(): { nodes: SpawnNode[]; edges: SpawnEdge[] } {
  const nodes: SpawnNode[] = [
    // The REAL trigger source: a sequencer on its own internal clock.
    { id: 'clk', type: 'kria', position: { x: 40, y: 40 }, domain: 'audio', params: { bpm: 120, running: 1 } },
  ];
  const edges: SpawnEdge[] = [];
  const all = [...STRUCK.map((s) => s.id), 'none'];
  all.forEach((id, row) => {
    const y = 40 + row * 240;
    nodes.push(
      { id: `cy-${id}`, type: 'cymbal', position: { x: 420, y }, domain: 'audio' },
      { id: `sc-${id}`, type: 'scope', position: { x: 900, y }, domain: 'audio', params: { timeMs: 200 } },
    );
    edges.push({
      id: `e-out-${id}`,
      from: { nodeId: `cy-${id}`, portId: 'audio_l' },
      to: { nodeId: `sc-${id}`, portId: 'ch1' },
      sourceType: 'audio',
      targetType: 'audio',
    });
  });
  for (const s of STRUCK) {
    edges.push({
      id: `e-trig-${s.id}`,
      from: { nodeId: 'clk', portId: 'gate1' },
      to: { nodeId: `cy-${s.id}`, portId: s.port },
      sourceType: 'gate',
      targetType: 'gate',
    });
  }
  // The RIGHT leg of the stereo output gets its own tap. A factory that mapped
  // both jacks onto one node, or left the second splitter leg unwired, reads
  // exactly zero here while the left leg sounds.
  nodes.push({ id: 'sc-right', type: 'scope', position: { x: 1240, y: 40 }, domain: 'audio', params: { timeMs: 200 } });
  edges.push({
    id: 'e-out-right',
    from: { nodeId: 'cy-trig', portId: 'audio_r' },
    to: { nodeId: 'sc-right', portId: 'ch1' },
    sourceType: 'audio',
    targetType: 'audio',
  });
  return { nodes, edges };
}

test('CYMBAL real chain: a sequencer gate plays all four trigger inputs, both stereo legs sound, and an uncabled cymbal stays silent', async ({
  page,
  rack,
  errorWatch,
}) => {
  void rack; // the fixture has already opened the rack
  // A BOUND, not a gate: boot, plus one capped read per tap, plus the silence
  // window. Nothing green depends on it.
  test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS + (STRUCK.length + 1) * AUDIBLE_CAP_MS + SILENCE_WINDOW_MS);

  const { nodes, edges } = buildRack();
  // spawnPatch waits for every node to mount before it returns.
  await spawnPatch(page, nodes, edges);
  // Every step ON, so the clock fires a trigger on each one.
  await seedKriaGate(page, 'clk');

  // ── 1. Each of the four inputs, cabled to the same real gate, makes sound. ──
  for (const s of STRUCK) {
    const w = await readScopePeakOverWindow(page, `sc-${s.id}`, AUDIBLE_CAP_MS, { untilPeak: AUDIBLE_FLOOR });
    expect(
      w.peak,
      `a sequencer gate into ${s.port} should play the cymbal: ${describeScopeWindow(w)}`,
    ).toBeGreaterThan(AUDIBLE_FLOOR);
  }

  // ── 2. The right output leg carries audio too. ──
  const right = await readScopePeakOverWindow(page, 'sc-right', AUDIBLE_CAP_MS, { untilPeak: AUDIBLE_FLOOR });
  expect(right.peak, `audio_r should carry the cymbal: ${describeScopeWindow(right)}`).toBeGreaterThan(AUDIBLE_FLOOR);

  // ── 3. MUST READ ZERO: the same module with no cable, while its four
  // siblings play off the same clock. Deliberately NO `untilPeak`. ──
  const none = await readScopePeakOverWindow(page, 'sc-none', SILENCE_WINDOW_MS);
  expect(none.polls, 'the silence window was really observed').toBeGreaterThan(5);
  expect(
    none.peak,
    `a cymbal with nothing cabled to a trigger input must stay silent: ${describeScopeWindow(none)}`,
  ).toBeLessThan(SILENCE_CEILING);

  // …and the clock was still striking the others when that window closed, so
  // the silence was not the whole rack going quiet.
  const still = await readScopePeakOverWindow(page, 'sc-crash', AUDIBLE_CAP_MS, { untilPeak: AUDIBLE_FLOOR });
  expect(
    still.peak,
    `the rack was still playing after the silence window: ${describeScopeWindow(still)}`,
  ).toBeGreaterThan(AUDIBLE_FLOOR);

  errorWatch.assertClean();
});

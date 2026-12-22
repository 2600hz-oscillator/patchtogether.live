// CLAP — REAL-SOURCE-CHAIN e2e (the CLAUDE.md discipline: a per-port
// "edge materializes" assert does NOT count as chain coverage). One test
// drives the full default-mode chain:
//
//   SEQUENCER (internal clock, ON steps) → clap.trigger_in
//   clap.audio_out → AUDIOOUT.L / R (mono voice into both sides)
//   clap.audio_out → SCOPE.ch1 (the _module-coverage-helpers scope tap)
//
// and asserts (1) AUDIBLE RMS at the output via windowed MAX-HOLD
// (readScopePeakOverWindow — flake-safe for percussive/decaying voices: a
// single analyser snapshot can land in the inter-hit gap), and (2) a
// SPECTRAL check that the CLAP BAND (the 1 kHz default band-pass center
// ± its width) dominates both the LOW (kick/tom) band and the HIGH band —
// real strikes producing the band-passed noise voice, not just "some
// signal" — measured with windowed max-hold Goertzel band energies on the
// scope's time-domain tap.
//
// This is an audio-only spec — no WebGL/renderer tolerance needed. The
// spectral assert is gated on the SAME captured frames having real energy
// (the RMS liveness assert runs FIRST on the max-hold window, and the
// spectral loop only scores frames above an energy floor), so a CI
// environment where the audio graph genuinely didn't run fails the
// liveness assert loudly rather than passing a vacuous spectral check.
//
// Per-sample clap SHAPE (burst scheduler, control laws, the sonic-range
// proofs) is pinned deterministically in the DSP unit tier
// (packages/dsp/src/lib/clap-dsp.test.ts) and the raw audio profile in
// ART (art/scenarios/clap/profile.test.ts); this e2e proves the LIVE
// trigger→clap→audible-band-passed-noise chain.

import { test, expect } from './_fixtures';
import { spawnPatch, seedKriaWith, buildKriaMidiData, seedKriaGate, type SpawnNode } from './_helpers';
import { readScopePeakOverWindow, readScopeSnapshot, describeScopeWindow } from './_module-coverage-helpers';

test.describe.configure({ mode: 'parallel' });

/** Hann-windowed Goertzel power at `hz` (the kickdrum/tomtom spec helper). */
function goertzelPower(buf: ArrayLike<number>, sampleRate: number, hz: number): number {
  const n = buf.length;
  const omega = (2 * Math.PI * hz) / sampleRate;
  const coeff = 2 * Math.cos(omega);
  let q1 = 0;
  let q2 = 0;
  for (let i = 0; i < n; i++) {
    const win = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
    const q0 = coeff * q1 - q2 + (buf[i] as number) * win;
    q2 = q1;
    q1 = q0;
  }
  return q1 * q1 + q2 * q2 - q1 * q2 * coeff;
}

// Band probes: the CLAP band (default tone 1000 Hz band-pass at width 0.5
// — roughly 600-1700 Hz of energy) vs the LOW band (kick/tom territory,
// which a band-passed noise voice must NOT fill) and the HIGH band well
// above the filter skirt.
const CLAP_BAND_HZ = [700, 850, 1000, 1200, 1500];
const LOW_BAND_HZ = [60, 90, 130, 200];
const HIGH_BAND_HZ = [5000, 6400, 8000];

// ⏸ FLAKE-PARK #1847 — parked with `test.fixme`; the body and its assertions are UNCHANGED.
// NONDETERMINISM: 6 recovered-on-retry observation(s) across 6 SHA(s) / 6 branch(es) in the
// 96 h CI census to 2026-08-18 — never a hard failure, so every one of those jobs reported SUCCESS.
// LOST WHILE PARKED: CLAP's REAL default-mode source chain (SEQUENCER → trigger_in → AUDIOOUT) proving audible RMS and a clap-band-dominant spectrum — the poly/MIDI discipline that exists because engine-direct substitutes shipped POLYHELM green-but-silent.
// Re-enable only on a root cause (#1847); "it passes now" is not one.
test.fixme('CLAP real chain: SEQUENCER → trigger_in → AUDIOOUT — audible RMS + clap-band-dominant spectrum', { annotation: { type: 'fixme', description: 'FLAKE-PARK #1847 — nondeterministic on CI: 6 recovered-on-retry observations in the 96 h census to 2026-08-18; parked until root-caused' } }, async ({ page, rack, errorWatch }) => {
  await spawnPatch(
    page,
    [
      // The REAL default-mode trigger source: the sequencer's own internal
      // clock (isPlaying=1), not a synthetic gate injection.
      { id: 'a-seq', type: 'kria', position: { x: 60,  y: 60 }, domain: 'audio',
        params: { bpm: 120, running: 1 } },
      { id: 'a-clp', type: 'clap',      position: { x: 360, y: 60 }, domain: 'audio',
        params: { level: 0 } }, // shipping defaults otherwise (808 canonical)
      { id: 'a-out', type: 'audioOut',  position: { x: 820, y: 60 }, domain: 'audio',
        params: { master: 0.3 } },
      { id: 'a-scp', type: 'scope',     position: { x: 820, y: 320 }, domain: 'audio',
        params: { timeMs: 200 } },
    ],
    [
      { id: 'e1', from: { nodeId: 'a-seq', portId: 'gate1' },      to: { nodeId: 'a-clp', portId: 'trigger_in' },
        sourceType: 'gate', targetType: 'gate' },
      { id: 'e2', from: { nodeId: 'a-clp', portId: 'audio_out' }, to: { nodeId: 'a-out', portId: 'L' },
        sourceType: 'audio', targetType: 'audio' },
      { id: 'e3', from: { nodeId: 'a-clp', portId: 'audio_out' }, to: { nodeId: 'a-out', portId: 'R' },
        sourceType: 'audio', targetType: 'audio' },
      { id: 'e4', from: { nodeId: 'a-clp', portId: 'audio_out' }, to: { nodeId: 'a-scp', portId: 'ch1' } },
    ],
  );

  const card = page.locator('.svelte-flow__node:has([data-shell-type="clap"])');
  await expect(card).toHaveCount(1);
  // The title renders the auto-assigned node name (type-uppercased →
  // "CLAP", possibly numbered) — the def label is also "clap".
  await expect(card).toContainText(/CLAP/);

  // Seed a few ON steps so the internal clock fires the clap (steps 0 + 2
  // → one strike every second at BPM 120 / length 4).
  await seedKriaWith(page, 'a-seq', buildKriaMidiData([60, null, 60, null], { duration: 0.25 }));

  // ── 1. AUDIBLE RMS at the output (windowed MAX-HOLD — a strike lands
  // every ~1 s, so a 2.5 s capture always straddles ≥2 attacks; max-hold
  // deterministically observes the loud attack frame regardless of
  // analyser phase). A silent / wire-broken / never-triggered clap never
  // crosses these floors in ANY frame. ──
  const CAPTURE_MS = 2500;
  const hold = await readScopePeakOverWindow(page, 'a-scp', CAPTURE_MS);
  expect(hold.polls, 'SCOPE was polled across the capture window').toBeGreaterThan(0);
  expect(hold.peak).toBeGreaterThan(0.05);
  expect(hold.rms).toBeGreaterThan(0.001);
  expect(hold.nonzeroSamples).toBeGreaterThan(50);

  // ── 2. SPECTRAL: the clap band dominates BOTH the low band and the
  // high band (windowed max-hold band energies). Only frames with real
  // energy are scored — the liveness assert above already proved audio is
  // available, so requiring scored frames here keeps the spectral claim
  // non-vacuous. ──
  const SPECTRAL_MS = 2500;
  const deadline = Date.now() + SPECTRAL_MS;
  let scored = 0;
  let sumClap = 0;
  let sumLow = 0;
  let sumHigh = 0;
  let maxClap = 0;
  let maxOther = 0;
  let bestRatio = 0;
  while (Date.now() < deadline) {
    const snap = await readScopeSnapshot(page, 'a-scp');
    if (snap) {
      const buf = snap.ch1;
      let energy = 0;
      for (let i = 0; i < buf.length; i++) energy += (buf[i] as number) ** 2;
      const rms = Math.sqrt(energy / Math.max(1, buf.length));
      if (rms > 1e-3) {
        let clapE = 0;
        for (const hz of CLAP_BAND_HZ) clapE += goertzelPower(buf, snap.sampleRate, hz);
        let lowE = 0;
        for (const hz of LOW_BAND_HZ) lowE += goertzelPower(buf, snap.sampleRate, hz);
        let highE = 0;
        for (const hz of HIGH_BAND_HZ) highE += goertzelPower(buf, snap.sampleRate, hz);
        scored++;
        sumClap += clapE;
        sumLow += lowE;
        sumHigh += highE;
        if (clapE > maxClap) maxClap = clapE;
        const other = lowE + highE;
        if (other > maxOther) maxOther = other;
        const ratio = clapE / Math.max(1e-12, clapE + other);
        if (ratio > bestRatio) bestRatio = ratio;
      }
    }
    await page.waitForTimeout(60);
  }
  expect(scored, 'at least one energetic frame was spectrally scored').toBeGreaterThan(0);
  // The best-observed frame is overwhelmingly the band-passed clap voice…
  expect(bestRatio).toBeGreaterThan(0.8);
  // …and across ALL scored frames the clap band out-carries each fringe
  // band — "the 1 kHz band-pass dominates", not just "noise exists".
  expect(sumClap).toBeGreaterThan(sumLow);
  expect(sumClap).toBeGreaterThan(sumHigh);
  // Max-hold agreement: the loudest clap-band frame beats the loudest
  // fringe-band frame.
  expect(maxClap).toBeGreaterThan(maxOther);
});

// ── THE REWORKED CLAP ON ITS REAL SOURCE CHAIN ──────────────────────────────
//
// The test above is parked (FLAKE-PARK #1847) and is left exactly as it was.
// These are NEW tests, not a re-enable: they ask a smaller question with a
// different instrument, so the reason that one was parked does not carry over.
//
//   * That test watched a FIXED 2.5 s window and then scored spectra frame by
//     frame from the test process. These observe UNTIL AUDIBLE, inside the
//     page, with a cap that only bounds the failure
//     (readScopePeakOverWindow's `until…` targets). How many sequencer ticks
//     fit in a wall-clock window depends on the runner; whether the jack ever
//     carries audio does not.
//   * No spectral claim is made here. What the clap sounds like is pinned
//     sample for sample in the DSP unit tier and in ART. What only a browser
//     can settle is whether a real trigger reaches the worklet and whether
//     each of the three jacks carries it.
//
// THE RACK IS WHAT A RACK SAVED WITH THE FIRST CLAP LOOKS LIKE: only the first
// clap's params are stored, the trigger arrives on `trigger_in`, and the mono
// voice leaves on `audio_out`. The stereo pair the rework added is tapped
// beside it.
//
//   1. STRUCK — a running sequencer's gate strikes the clap; `audio_out`,
//      `stereo_l` and `stereo_r` all carry audio.
//   2. MUST-READ-ZERO — the SAME rack minus exactly one cable (the trigger).
//      The clap is silent until struck, so all three taps read silence. This
//      is the permanent negative control on the instrument: without it "the
//      clap sounds" and "the scope is stuck high" print the same.

const AUDIBLE_FLOOR = 0.01;
const SUSTAINED_RMS = 0.001;
/** CAP that BOUNDS THE FAILURE; it is NOT the gate. A sounding clap ends the
 *  window the moment it crosses the floor. */
const AUDIBLE_CAP_MS = 8_000;
/** Full-window observation for the silence leg — no early exit. */
const SILENCE_WINDOW_MS = 600;

/** The three jacks and the scope tapping each. */
const TAPS = [
  { port: 'audio_out', scope: 'c-scp-m' },
  { port: 'stereo_l', scope: 'c-scp-l' },
  { port: 'stereo_r', scope: 'c-scp-r' },
] as const;

function reworkNodes(): SpawnNode[] {
  return [
    { id: 'c-seq', type: 'kria', position: { x: 60, y: 60 }, domain: 'audio',
      params: { bpm: 120, running: 1 } },
    // Stored params are from the FIRST clap's set only. Everything the rework
    // added is left unset, which is what an old rack hands the engine.
    { id: 'c-clp', type: 'clap', position: { x: 360, y: 60 }, domain: 'audio',
      params: { pulses: 4, tail: 300, level: 0 } },
    ...TAPS.map((t, i) => ({
      id: t.scope, type: 'scope', position: { x: 820, y: 60 + i * 260 }, domain: 'audio' as const,
      params: { timeMs: 50 },
    })),
  ];
}

const TAP_EDGES = TAPS.map((t) => ({
  id: `c-e-${t.port}`,
  from: { nodeId: 'c-clp', portId: t.port },
  to: { nodeId: t.scope, portId: 'ch1' },
  sourceType: 'audio' as const,
  targetType: 'audio' as const,
}));

const TRIGGER_EDGE = {
  id: 'c-e-trig',
  from: { nodeId: 'c-seq', portId: 'gate1' },
  to: { nodeId: 'c-clp', portId: 'trigger_in' },
  sourceType: 'gate' as const,
  targetType: 'gate' as const,
};

test('CLAP struck by a real sequencer gate: the mono jack and the stereo pair all carry audio', async ({
  page, rack, errorWatch,
}) => {
  test.setTimeout(30_000 + TAPS.length * 12_000);
  await spawnPatch(page, reworkNodes(), [TRIGGER_EDGE, ...TAP_EDGES]);
  // Every step ON: the sequencer's own clock is the trigger source.
  await seedKriaGate(page, 'c-seq');

  for (const tap of TAPS) {
    // Both targets are named because both are asserted on: a peak alone is
    // satisfied by a single sample.
    const w = await readScopePeakOverWindow(page, tap.scope, AUDIBLE_CAP_MS, {
      untilPeak: AUDIBLE_FLOOR,
      untilRms: SUSTAINED_RMS,
    });
    expect(
      w.peak,
      `clap.${tap.port} should carry audio when a sequencer gate strikes trigger_in — ${describeScopeWindow(w)}`,
    ).toBeGreaterThan(AUDIBLE_FLOOR);
    expect(
      w.rms,
      `clap.${tap.port} should carry a clap, not a single stray sample — ${describeScopeWindow(w)}`,
    ).toBeGreaterThan(SUSTAINED_RMS);
  }
});

test('CLAP MUST-READ-ZERO: the same rack with no cable into trigger_in is silent on all three jacks', async ({
  page, rack, errorWatch,
}) => {
  test.setTimeout(30_000 + TAPS.length * 12_000);
  // The SAME rack minus exactly one edge. The sequencer still runs beside it.
  await spawnPatch(page, reworkNodes(), TAP_EDGES);
  await seedKriaGate(page, 'c-seq');

  for (const tap of TAPS) {
    // Deliberately NO `until…` target: watch the whole window, because "it
    // never got loud" only means something if we never stopped looking.
    const w = await readScopePeakOverWindow(page, tap.scope, SILENCE_WINDOW_MS);
    expect(w.polls, `the scope on clap.${tap.port} was really read`).toBeGreaterThan(0);
    expect(
      w.peak,
      `clap.${tap.port} must stay silent until the clap is struck — ${describeScopeWindow(w)}`,
    ).toBeLessThan(AUDIBLE_FLOOR);
  }
});

// AUDIO PROFILE for HOLIDAY CHEER (id `holidayCheer`), the gate + pitch
// carol player. It ships with the module, as the audio-profile gate asks.
//
// Category: CV SOURCE. Nothing is patched in, so it runs on its own clock at
// the def's defaults (MEDLEY, 120 BPM, KEY 0, LENGTH 0.8). The first song in
// the book is the one heard. Both outputs carry their own information, so both
// are captured: `pitch` (1 V/oct, C4 = 0 V) and `gate` (0 | 1).
//
// Rendered from the pure core (packages/dsp/src/lib/holiday-cheer-core.ts),
// the same code the worklet runs, in 128-sample blocks as the worklet gets
// them. No RNG, so the render is the same every time.
//
// The .sha pins the worklet, the core and the song book, so a change to any
// of them needs an intentional `task art:update`.

import { describe, expect, it } from 'vitest';
import { HolidayCheerCore, type HolidayCheerParams } from '../../../packages/dsp/src/lib/holiday-cheer-core';
import { SONGS } from '../../../packages/dsp/src/lib/holiday-cheer-songs';
import { captureOutputs, dspSourceSha, pinAll, SAMPLE_RATE } from '../../setup/capture';

const SR = SAMPLE_RATE;
const DURATION_S = 5.0;
const BLOCK = 128;
const DEFAULTS: HolidayCheerParams = { tempo: 120, song: 0, transpose: 0, length: 0.8, clockConnected: 0 };
/** One 16th step at 120 BPM. */
const STEP_SAMPLES = (SR * 60) / (120 * 4);

function renderProfile(): Record<string, Float32Array> {
  const n = Math.round(SR * DURATION_S);
  const pitch = new Float32Array(n);
  const gate = new Float32Array(n);
  const core = new HolidayCheerCore(SR);
  for (let off = 0; off < n; off += BLOCK) {
    const len = Math.min(BLOCK, n - off);
    core.process(pitch.subarray(off, off + len), gate.subarray(off, off + len), undefined, undefined, len, DEFAULTS);
  }
  return captureOutputs({ durationS: DURATION_S, outputs: ['pitch', 'gate'] }, (i) => ({
    pitch: pitch[i]!,
    gate: gate[i]!,
  }));
}

/** The first song's notes that start inside the render, with their start sample. */
function expectedNotes(): Array<{ start: number; midi: number; steps: number }> {
  const out: Array<{ start: number; midi: number; steps: number }> = [];
  let step = 0;
  for (const note of SONGS[0]!.notes) {
    const start = Math.round(step * STEP_SAMPLES);
    if (start >= Math.round(SR * DURATION_S)) break;
    if (note.midi >= 0) out.push({ start, midi: note.midi, steps: note.steps });
    step += note.steps;
  }
  return out;
}

describe('ART holiday-cheer / audio profile (defaults, internal clock, medley opens on song 1)', () => {
  it('plays the first song note for note, re-striking every note', () => {
    const { pitch, gate } = renderProfile() as { pitch: Float32Array; gate: Float32Array };
    expect(gate.length).toBe(Math.round(SR * DURATION_S));
    expect(gate.every((v) => v === 0 || v === 1)).toBe(true);
    expect(pitch.every(Number.isFinite)).toBe(true);

    // One rising gate edge per sounding note, each at that note's step.
    const rises: number[] = [];
    for (let i = 0; i < gate.length; i++) {
      if (gate[i] === 1 && (i === 0 || gate[i - 1] === 0)) rises.push(i);
    }
    const notes = expectedNotes();
    expect(notes.length).toBeGreaterThan(8);
    expect(rises.length).toBe(notes.length);
    for (let k = 0; k < notes.length; k++) {
      const { start, midi, steps } = notes[k]!;
      // The internal clock lands on the sample after the step boundary at most.
      expect(Math.abs(rises[k]! - start)).toBeLessThanOrEqual(1);
      expect(pitch[rises[k]!]).toBeCloseTo((midi - 60) / 12, 6);
      // LENGTH 0.8: open at 70% of the note, shut by 90%.
      expect(gate[start + Math.floor(steps * STEP_SAMPLES * 0.7)]).toBe(1);
      expect(gate[start + Math.floor(steps * STEP_SAMPLES * 0.9)]).toBe(0);
    }

    // The same render every time.
    const again = renderProfile();
    let diff = 0;
    for (let i = 0; i < gate.length; i++) {
      diff = Math.max(diff, Math.abs(again.gate![i]! - gate[i]!), Math.abs(again.pitch![i]! - pitch[i]!));
    }
    expect(diff).toBe(0);
  });

  it('pins the pitch + gate profile baselines (SHA-gated, RMS tier B)', async () => {
    const srcSha = await dspSourceSha('holiday-cheer.ts', 'lib/holiday-cheer-core.ts', 'lib/holiday-cheer-songs.ts');
    await pinAll('holiday-cheer', srcSha, renderProfile());
  });
});

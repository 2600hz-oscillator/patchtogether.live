import { describe, expect, it } from 'vitest';
import { HolidayCheerCore, type HolidayCheerParams } from './holiday-cheer-core';
import { SONGS, MEDLEY_GAP_STEPS, parseScore } from './holiday-cheer-songs';

const SR = 48000;
const base: HolidayCheerParams = { tempo: 120, song: 1, transpose: 0, length: 0.8, clockConnected: 0 };

/** Render `seconds` and return the pitch at every gate rising edge, plus edge count. */
function render(core: HolidayCheerCore, p: HolidayCheerParams, frames: number, clock?: Float32Array) {
  const pitch = new Float32Array(frames);
  const gate = new Float32Array(frames);
  core.process(pitch, gate, clock, undefined, frames, p);
  return { pitch, gate };
}

function noteOns(pitch: Float32Array, gate: Float32Array) {
  const ons: { at: number; v: number }[] = [];
  let prev = 0;
  for (let i = 0; i < gate.length; i++) {
    if (gate[i]! >= 0.5 && prev < 0.5) ons.push({ at: i, v: pitch[i]! });
    prev = gate[i]!;
  }
  return ons;
}

describe('song book', () => {
  it('parses every score and every note is in a singable range', () => {
    expect(SONGS.length).toBeGreaterThanOrEqual(6);
    for (const s of SONGS) {
      expect(s.notes.length).toBeGreaterThan(10);
      for (const n of s.notes) {
        expect(n.steps).toBeGreaterThanOrEqual(1);
        if (n.midi >= 0) {
          expect(n.midi).toBeGreaterThanOrEqual(53);
          expect(n.midi).toBeLessThanOrEqual(79);
        }
      }
    }
  });

  it('rejects a malformed token instead of guessing', () => {
    expect(() => parseScore('C4:4 H4:4')).toThrow();
    expect(() => parseScore('C4:0')).toThrow();
    expect(parseScore('C4:4 | F#4:2 Bb3:2 R:4')).toEqual([
      { midi: 60, steps: 4 },
      { midi: 66, steps: 2 },
      { midi: 58, steps: 2 },
      { midi: -1, steps: 4 },
    ]);
  });

  it('Jingle Bells chorus opens on E E E (the hook) at 0V/oct = C4', () => {
    const jb = SONGS[0]!;
    expect(jb.title).toBe('Jingle Bells');
    const chorusAt = jb.notes.findIndex((n, i) => n.midi === 64 && jb.notes[i + 1]?.midi === 64 && jb.notes[i + 2]?.midi === 64);
    expect(chorusAt).toBeGreaterThan(0);
  });
});

describe('internal clock', () => {
  it('plays the first song note-for-note at the set tempo', () => {
    const core = new HolidayCheerCore(SR);
    const notes = SONGS[0]!.notes.slice(0, 8);
    const steps = notes.reduce((a, n) => a + n.steps, 0);
    const stepSamples = (SR * 60) / (120 * 4);
    const { pitch, gate } = render(core, base, Math.ceil(steps * stepSamples) + 10);
    const ons = noteOns(pitch, gate);
    const sounding = notes.filter((n) => n.midi >= 0);
    expect(ons.length).toBeGreaterThanOrEqual(sounding.length);
    let t = 0;
    let k = 0;
    for (const n of notes) {
      if (n.midi >= 0) {
        expect(Math.abs(ons[k]!.at - t)).toBeLessThanOrEqual(1);
        expect(ons[k]!.v).toBeCloseTo((n.midi - 60) / 12, 6);
        k++;
      }
      t += n.steps * stepSamples;
    }
  });

  it('re-strikes repeated notes even at LENGTH = 1', () => {
    const core = new HolidayCheerCore(SR);
    // Jingle Bells verse starts G3 E4 D4 C4 G3 G3 G3 — the last three repeat.
    const { pitch, gate } = render(core, { ...base, length: 1 }, SR * 4);
    const ons = noteOns(pitch, gate);
    expect(ons.slice(4, 7).map((o) => o.v)).toEqual([-5 / 12, -5 / 12, -5 / 12].map(Math.fround));
  });

  it('transpose shifts the pitch CV by semitones', () => {
    const a = render(new HolidayCheerCore(SR), base, 2000);
    const b = render(new HolidayCheerCore(SR), { ...base, transpose: 12 }, 2000);
    expect(b.pitch[100]! - a.pitch[100]!).toBeCloseTo(1, 6);
  });

  it('medley moves to the next song after a silent bar', () => {
    const core = new HolidayCheerCore(SR);
    const stepSamples = (SR * 60) / (120 * 4);
    const first = SONGS[0]!.notes.reduce((a, n) => a + n.steps, 0) + MEDLEY_GAP_STEPS;
    const p = { ...base, song: 0 };
    render(core, p, Math.ceil((first - 1) * stepSamples));
    expect(core.currentSongIndex()).toBe(0);
    render(core, p, Math.ceil(2 * stepSamples));
    expect(core.currentSongIndex()).toBe(1);
  });
});

describe('external clock', () => {
  it('advances exactly one 16th step per rising edge and ignores the tempo knob', () => {
    const core = new HolidayCheerCore(SR);
    const period = 3000;
    const edges = 40;
    const clock = new Float32Array(period * edges);
    for (let e = 0; e < edges; e++) clock.fill(1, e * period, e * period + 200);
    const { pitch, gate } = render(core, { ...base, clockConnected: 1, tempo: 300 }, clock.length, clock);
    const ons = noteOns(pitch, gate);
    // Every note-on lands on a clock edge, in score order.
    let step = 0;
    let k = 0;
    for (const n of SONGS[0]!.notes) {
      if (step >= edges) break;
      if (n.midi >= 0) {
        expect(ons[k]!.at).toBe(step * period);
        k++;
      }
      step += n.steps;
    }
    expect(ons.length).toBe(k);
  });

  it('holds still with no clock edges', () => {
    const core = new HolidayCheerCore(SR);
    const clock = new Float32Array(SR);
    clock.fill(1, 0, 100); // one edge only
    const { pitch, gate } = render(core, { ...base, clockConnected: 1 }, SR, clock);
    expect(noteOns(pitch, gate).length).toBe(1);
  });
});

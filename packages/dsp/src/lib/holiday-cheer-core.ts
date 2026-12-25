// HOLIDAY CHEER — the pure per-sample melody player. The AudioWorklet wrapper
// (../holiday-cheer.ts) only moves buffers and params in and out of this.
//
// TIMEBASE: one STEP is a 16th note.
//   • clock UNPATCHED → an internal clock advances one step every
//     60 / (tempo · 4) seconds (tempo is in quarter-note BPM).
//   • clock PATCHED   → every rising edge of the clock input advances one step
//     (so TIMELORDE's 4x output drives it at the rack tempo). The internal clock
//     is idle. The step period used to size gates is measured from the spacing
//     of incoming edges.
//
// OUTPUT, per sample:
//   • pitch: V/oct, C4 (MIDI 60) = 0 V, held between notes and through rests.
//   • gate:  1 while the current note sounds, 0 otherwise. A note's gate is
//            LENGTH × its duration, so repeated notes always re-strike.
//
// SONG: 0 = MEDLEY (every song in order, one silent bar between, then loop);
// 1..N = loop that one song. A change of the song param restarts playback at
// that song's first note. A rising edge on RESET does the same.

import { SONGS, MEDLEY_GAP_STEPS, type SongNote } from './holiday-cheer-songs';

export const HOLIDAY_CHEER_GATE_THRESHOLD = 0.5;
export const HOLIDAY_CHEER_C4_MIDI = 60;

export interface HolidayCheerParams {
  /** Internal tempo, quarter-note BPM. */
  tempo: number;
  /** 0 = medley, 1..SONGS.length = one song. */
  song: number;
  /** Semitones added to every note. */
  transpose: number;
  /** Gate length as a fraction of each note's duration (0.05..1). */
  length: number;
  /** 1 when the clock input is patched (decided at graph level). */
  clockConnected: number;
}

/** The playlist for a song param value: an array of note lists, played in order. */
function playlistFor(song: number): SongNote[][] {
  const idx = Math.round(song);
  if (idx >= 1 && idx <= SONGS.length) return [SONGS[idx - 1]!.notes];
  return SONGS.map((s) => [...s.notes, { midi: -1, steps: MEDLEY_GAP_STEPS }]);
}

export class HolidayCheerCore {
  private readonly sr: number;
  private playlist: SongNote[][] = playlistFor(0);
  private songSel = 0;
  private listIdx = 0;
  private noteIdx = 0;
  /** Steps already elapsed inside the current note. */
  private stepInNote = 0;
  /** Samples until the gate of the current note closes. */
  private gateLeft = 0;
  private pitch = 0;
  /** Internal clock phase, in samples since the last step. */
  private phase = 0;
  private prevClock = 0;
  private prevReset = 0;
  /** Samples since the last external clock edge, and the measured period. */
  private sinceEdge = 0;
  private extPeriod = 0;
  /** True until the first step of a (re)start has been struck. */
  private pendingStart = true;

  constructor(sampleRate: number) {
    this.sr = sampleRate > 0 ? sampleRate : 48000;
  }

  /** Index into SONGS of the song now playing (for tests / readouts). */
  currentSongIndex(): number {
    return this.playlist.length === 1 ? Math.round(this.songSel) - 1 : this.listIdx;
  }

  private restart(): void {
    this.listIdx = 0;
    this.noteIdx = 0;
    this.stepInNote = 0;
    this.gateLeft = 0;
    this.phase = 0;
    this.pendingStart = true;
  }

  private internalStepSamples(p: HolidayCheerParams): number {
    const bpm = Math.min(300, Math.max(20, p.tempo || 120));
    return (this.sr * 60) / (bpm * 4);
  }

  /** Strike the current note: set pitch, open its gate. */
  private strike(p: HolidayCheerParams, stepSamples: number): void {
    const note = this.playlist[this.listIdx]![this.noteIdx]!;
    if (note.midi < 0) {
      this.gateLeft = 0;
      return;
    }
    this.pitch = (note.midi - HOLIDAY_CHEER_C4_MIDI + p.transpose) / 12;
    const len = Math.min(1, Math.max(0.05, p.length));
    // Always leave at least ~2 ms of low gate before the next note so a
    // repeated pitch re-triggers the envelope, even at LENGTH = 1.
    const total = note.steps * stepSamples;
    this.gateLeft = Math.max(1, Math.min(total * len, total - this.sr * 0.002));
  }

  /** Advance one 16th step; strike when a new note begins. */
  private step(p: HolidayCheerParams, stepSamples: number): void {
    if (this.pendingStart) {
      this.pendingStart = false;
      this.strike(p, stepSamples);
      return;
    }
    this.stepInNote++;
    const list = this.playlist[this.listIdx]!;
    if (this.stepInNote < list[this.noteIdx]!.steps) return;
    this.stepInNote = 0;
    this.noteIdx++;
    if (this.noteIdx >= list.length) {
      this.noteIdx = 0;
      this.listIdx = (this.listIdx + 1) % this.playlist.length;
    }
    this.strike(p, stepSamples);
  }

  process(
    pitchOut: Float32Array,
    gateOut: Float32Array,
    clockIn: Float32Array | undefined,
    resetIn: Float32Array | undefined,
    frames: number,
    p: HolidayCheerParams,
  ): void {
    if (Math.round(p.song) !== Math.round(this.songSel)) {
      this.songSel = p.song;
      this.playlist = playlistFor(p.song);
      this.restart();
    }
    const external = p.clockConnected >= 0.5;
    const internalStep = this.internalStepSamples(p);
    const n = Math.min(frames, pitchOut.length, gateOut.length);
    for (let i = 0; i < n; i++) {
      const r = resetIn ? resetIn[i]! : 0;
      if (r >= HOLIDAY_CHEER_GATE_THRESHOLD && this.prevReset < HOLIDAY_CHEER_GATE_THRESHOLD) {
        this.restart();
      }
      this.prevReset = r;

      if (external) {
        const c = clockIn ? clockIn[i]! : 0;
        this.sinceEdge++;
        if (c >= HOLIDAY_CHEER_GATE_THRESHOLD && this.prevClock < HOLIDAY_CHEER_GATE_THRESHOLD) {
          // Ignore implausible periods (< 5 ms) and long pauses (> 4 s) when
          // measuring; fall back to the internal tempo until two edges land.
          if (this.sinceEdge > this.sr * 0.005 && this.sinceEdge < this.sr * 4) {
            this.extPeriod = this.sinceEdge;
          }
          this.sinceEdge = 0;
          this.step(p, this.extPeriod > 0 ? this.extPeriod : internalStep);
        }
        this.prevClock = c;
      } else {
        this.prevClock = 0;
        if (this.pendingStart || this.phase >= internalStep) {
          if (!this.pendingStart) this.phase -= internalStep;
          this.step(p, internalStep);
        }
        this.phase++;
      }

      pitchOut[i] = this.pitch;
      if (this.gateLeft > 0) {
        gateOut[i] = 1;
        this.gateLeft--;
      } else {
        gateOut[i] = 0;
      }
    }
  }
}

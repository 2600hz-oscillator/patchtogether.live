// MASCHINE+ RECORD — the rack side of record mode (owner, 2026-12-23):
//
//   (2026-12-24: "we should just enter Rec by pressing rec, not shift+rec, and
//    this enters one-off mode. if we shift+rec then this puts us straight into
//    overdub mode.")
//
//   "shift+rec starts to record a new clip … if transport is stopped, it will
//    start playing at beat 1 as soon as we hit a note; if transport is playing,
//    the currently playing note is highlighted. new clips default to 16 steps …
//    by default we play through the clip once and then stop recording. if we
//    tap Shift again while we're already in record (whether or not transport is
//    running), it switches back and forth between overdub."
//
// The modes (control/maschine/maschine-modes.ts) decide WHAT to do; this file
// does it to the rack. It writes the same synced record state (`noteRec`) and
// the same clip edits the Launchpad's KEYS view writes, through the same pure
// helpers (clip-record, clip-record-capture, clip-record-machine), so a take
// recorded here plays back exactly like one recorded there:
//
//   start      a new 16-step clip in the lane's first empty slot, in the lane's
//              key, and the record state ARMED. What the lane plays goes on.
//   first note the lane goes onto the new clip, from its top, and the note
//              lands on step 1. A stopped transport starts at beat 1.
//   one pass   a plain take stops itself after the clip's length in steps.
//   overdub    loops until it is switched off, then stops at the loop end.
//   no notes   a take that ends with nothing in it takes its empty clip away.
//
// Recording only ADDS notes (owner-locked for every surface): nothing is
// replaced. Only the take this session started is serviced here; a take the
// Launchpad started is the Launchpad's.

import {
  clipIndex,
  laneMono,
  lanePlaying,
  laneQueued,
  readNoteRec,
  doubleNoteClip,
  halveNoteClip,
  clampStepCount,
  defaultNoteClip,
  type ClipPlayerData,
  type NoteClipRecord,
  type NoteRecState,
} from '$lib/audio/modules/clip-types';
import { CLIP_LANES } from '$lib/audio/modules/clip-types';
import { RATE_LABELS, RATE_MULTS, clipDivIndex } from '$lib/audio/modules/clip-clock';
import { recordNoteAt, extendRecordedNote } from '$lib/audio/modules/clip-record';
import { captureStep, captureGateLength, RECORD_GRID_STEPS_DEFAULT } from '$lib/audio/modules/clip-record-capture';
import { overdubToggle, recPhase } from '$lib/audio/modules/clip-record-machine';
import { getLanePlayhead, setLanePlayhead } from '$lib/audio/modules/clip-playhead';
import { getLanePhase, setLanePhase } from '$lib/audio/modules/clip-lane-phase';
import { reconcileClipRemoval } from '$lib/audio/modules/clip-reconcile';
import {
  clipplayerClipAt,
  clipplayerData,
  queueClipplayerLane,
  writeClipplayerClip,
  writeClipplayerData,
} from '$lib/ui/modules/clipplayer/clipplayer-face-actions';
import type { MaschineRecordSetting, MaschineRecordWorld } from '$lib/control/maschine/maschine-modes';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SCALE_SHORT: Record<string, string> = {
  major: 'maj',
  minor: 'min',
  pentatonic: 'pent',
  dorian: 'dor',
  phrygian: 'phr',
  mixolydian: 'mix',
};

/** "C maj", "F# min", "D" (no scale). */
export function recordKeyLabel(clip: Pick<NoteClipRecord, 'root' | 'scale'>): string {
  const pc = ((Math.round(clip.root) % 12) + 12) % 12;
  const s = clip.scale ? SCALE_SHORT[clip.scale] ?? clip.scale : '';
  return s ? `${NOTE_NAMES[pc]} ${s}` : NOTE_NAMES[pc]!;
}

export interface MaschineRecordSeams {
  /** The clip player the Maschine plays, or null. */
  clipNodeId(): string | null;
  transportRunning(): boolean;
  /** Start the transport from the top. */
  startTransport(): void;
  /** performance.now(), the clock the lane phase is published against. */
  nowMs(): number;
}

interface Onset {
  step: number;
  onMs: number;
  laneDur: number | undefined;
}

export class MaschineRecorder {
  /** The take this session started, or null. */
  private take: { lane: number; slot: number } | null = null;
  private readonly onsets = new Map<number, Onset>();
  /** Steps the playhead has moved since the take started recording. */
  private advanced = 0;
  private prevStep = -1;
  private stopAtWrap = false;

  constructor(private readonly seams: MaschineRecordSeams) {}

  // ── the state ──

  private node(): string | null {
    return this.seams.clipNodeId();
  }

  private data(node: string): ClipPlayerData | undefined {
    return clipplayerData(node);
  }

  /** The record state, when it is still this session's take. */
  private rec(node: string): NoteRecState | null {
    const t = this.take;
    if (!t) return null;
    const rec = readNoteRec(this.data(node));
    if (!rec || rec.lane !== t.lane || rec.slot !== t.slot || (!rec.armed && !rec.recording)) {
      // Someone else ended it (a Launchpad, a peer, the clip being deleted).
      this.forget();
      return null;
    }
    if (!this.data(node)?.clips?.[String(clipIndex(t.slot, t.lane))]) {
      // The take's clip was deleted: there is nothing to record into.
      this.writeRec(node, null);
      this.forget();
      return null;
    }
    return rec;
  }

  private forget(): void {
    this.take = null;
    this.onsets.clear();
    this.advanced = 0;
    this.prevStep = -1;
    this.stopAtWrap = false;
  }

  private writeRec(node: string, rec: NoteRecState | null): void {
    writeClipplayerData(node, (d) => {
      d.noteRec = rec;
    });
  }

  /** The lane goes onto the take's clip now, from its top, and nothing queued
   *  can take it off. The step published for the lane is still the old clip's
   *  until the clip player's next tick, so it is cleared: a chord's other notes
   *  land on step 1 with the first. */
  private activate(node: string, lane: number, slot: number): void {
    setLanePlayhead(node, lane, -1);
    setLanePhase(node, lane, null);
    writeClipplayerData(node, (d) => {
      const playing: (number | null)[] = new Array(CLIP_LANES).fill(null);
      if (Array.isArray(d.playing)) for (let i = 0; i < d.playing.length && i < CLIP_LANES; i++) playing[i] = d.playing[i];
      playing[lane] = slot;
      d.playing = playing;
      const queued: (number | 'stop' | null)[] = new Array(CLIP_LANES).fill(null);
      if (Array.isArray(d.queued)) for (let i = 0; i < d.queued.length && i < CLIP_LANES; i++) queued[i] = d.queued[i];
      queued[lane] = null;
      d.queued = queued;
      const imm = new Array<boolean>(CLIP_LANES).fill(false);
      if (Array.isArray(d.queuedImmediate)) for (let i = 0; i < d.queuedImmediate.length && i < CLIP_LANES; i++) imm[i] = !!d.queuedImmediate[i];
      imm[lane] = false;
      d.queuedImmediate = imm;
    });
  }

  // ── what the modes ask for ──

  /** Arm a new clip in `slot` of `lane`, in the key of the clip the lane is
   *  on; an overdub take (SHIFT+REC) keeps going round until switched off. The
   *  lane goes on playing what it plays until the first note (owner,
   *  2026-12-26). The empty clip is not an edit, so it is not on the undo. */
  start(lane: number, slot: number, key: { root: number; scale: NoteClipRecord['scale'] } | null, overdub = false): void {
    const node = this.node();
    if (!node) return;
    this.stop(); // one take at a time
    const index = clipIndex(slot, lane);
    if (this.data(node)?.clips?.[String(index)]) return; // the modes pick an EMPTY slot
    const fresh: NoteClipRecord = defaultNoteClip();
    if (key) {
      fresh.root = key.root;
      if (key.scale) fresh.scale = key.scale;
      else delete fresh.scale;
    }
    writeClipplayerData(node, (d) => {
      const k = String(index);
      if (!d.clips) d.clips = {};
      d.clips[k] = fresh;
      if (d.audio?.[k] != null) delete d.audio[k];
      if (d.auto && d.auto[k] !== undefined && d.auto[k] !== null) delete d.auto[k];
    });
    this.take = { lane, slot };
    this.writeRec(node, { lane, slot, armed: true, recording: false, overdub });
  }

  /** End the take now. Notes still held get their length; a take with no notes
   *  takes its empty clip away. */
  stop(): void {
    const node = this.node();
    if (!node || !this.take) {
      this.forget();
      return;
    }
    const rec = this.rec(node);
    if (rec) {
      this.finishOnsets(node, rec);
      this.writeRec(node, null);
      this.dropEmptyClip(node, rec.lane, rec.slot);
    }
    this.forget();
  }

  /** The take's clip goes when nothing was recorded in it; one with notes
   *  stays. A lane that was put on it, or waits for it, stops. */
  private dropEmptyClip(node: string, lane: number, slot: number): void {
    const index = clipIndex(slot, lane);
    if (clipplayerClipAt(node, index)?.steps.length !== 0) return;
    const d = this.data(node);
    if (lanePlaying(d, lane) === slot || laneQueued(d, lane) === slot) queueClipplayerLane(node, lane, 'stop', true);
    writeClipplayerData(node, (dd) => {
      if (dd.clips) delete dd.clips[String(index)];
    });
  }

  /** The take is still waiting for its first note: move it to `slot` of
   *  `lane` (a lane button, review accepted 2026-12-24). */
  move(lane: number, slot: number, key: { root: number; scale: NoteClipRecord['scale'] } | null): void {
    const node = this.node();
    if (!node || !this.take) return;
    const rec = this.rec(node);
    if (!rec || rec.recording) return;
    this.stop();
    this.start(lane, slot, key, rec.overdub);
  }

  /** SHIFT tapped during a take: overdub on or off. Turned off mid-take, the
   *  take stops at the loop end. */
  toggleOverdub(): void {
    const node = this.node();
    if (!node) return;
    const rec = this.rec(node);
    const t = overdubToggle(rec);
    if (!rec || !t) return;
    this.writeRec(node, { ...rec, ...t.patch });
    this.stopAtWrap = t.stopAtWrap;
  }

  /** A keyboard note, already sounding through the audition. */
  note(lane: number, midi: number, velocity: number, on: boolean): void {
    const node = this.node();
    if (!node || !this.take || lane !== this.take.lane) return;
    let rec = this.rec(node);
    if (!rec) return;
    const index = clipIndex(rec.slot, lane);
    const at = this.seams.nowMs();
    if (!on) {
      const onset = this.onsets.get(midi);
      if (!onset) return;
      this.onsets.delete(midi);
      const clip = clipplayerClipAt(node, index);
      const off = this.captureAt(node, lane, at);
      if (clip && off >= 0) {
        const next = extendRecordedNote(clip, onset.step, midi, off, captureGateLength(onset.onMs, at, onset.laneDur ?? getLanePhase(node, lane)?.laneDur));
        if (next !== clip) writeClipplayerClip(node, index, next);
      }
      return;
    }
    let step: number;
    if (rec.armed && !rec.recording) {
      // The first note starts the take: the lane goes onto its clip, from the
      // top, and the note is step 1, with the clock stopped or running.
      this.activate(node, lane, rec.slot);
      rec = { ...rec, armed: false, recording: true };
      this.writeRec(node, rec);
      this.advanced = 0;
      this.prevStep = -1;
      if (!this.seams.transportRunning()) this.seams.startTransport();
      step = 0;
    } else {
      step = this.captureAt(node, lane, at);
      // The lane has not sounded a step of the take's clip yet: the note is
      // still on step 1.
      if (step < 0 && this.prevStep < 0) step = 0;
    }
    const clip = clipplayerClipAt(node, index);
    if (!clip || step < 0) return;
    const next = recordNoteAt(clip, step % clip.lengthSteps, midi, {
      mono: laneMono(this.data(node), lane),
      velocity: Math.max(1, Math.min(127, Math.round(velocity))),
    });
    if (next !== clip) {
      writeClipplayerClip(node, index, next);
      this.onsets.set(midi, { step: step % clip.lengthSteps, onMs: at, laneDur: getLanePhase(node, lane)?.laneDur });
    }
  }

  /** Division, length, key, and the x2 encoder (double one way, halve the other). */
  setting(setting: MaschineRecordSetting, delta: number): void {
    const node = this.node();
    if (!node || !delta) return;
    const rec = this.rec(node);
    if (!rec) return;
    const index = clipIndex(rec.slot, rec.lane);
    const clip = clipplayerClipAt(node, index);
    if (!clip) return;
    const dir = Math.sign(delta);
    let next: NoteClipRecord = clip;
    switch (setting) {
      case 'div': {
        const cur = clipDivIndex(clip, this.data(node), rec.lane);
        const div = Math.max(0, Math.min(RATE_MULTS.length - 1, cur + dir));
        if (div !== cur || clip.div === undefined) next = { ...clip, div };
        break;
      }
      case 'length': {
        const len = clampStepCount(clip.lengthSteps + delta);
        if (len !== clip.lengthSteps) next = { ...clip, lengthSteps: len };
        break;
      }
      case 'key': {
        const root = Math.max(0, Math.min(127, clip.root + delta));
        if (root !== clip.root) next = { ...clip, root };
        break;
      }
      case 'double':
        next = doubleNoteClip(clip);
        break;
      case 'halve':
        next = halveNoteClip(clip);
        break;
    }
    if (next === clip) return;
    writeClipplayerClip(node, index, next);
    reconcileClipRemoval(node, clip, next, index, this.data(node));
  }

  /** Once per refresh tick: count the take's steps and stop it when it is done. */
  service(): void {
    const node = this.node();
    if (!node || !this.take) return;
    const rec = this.rec(node);
    if (!rec || !rec.recording) return;
    const clip = clipplayerClipAt(node, clipIndex(rec.slot, rec.lane));
    if (!clip) {
      this.stop();
      return;
    }
    const step = getLanePlayhead(node, rec.lane);
    if (step < 0) return;
    if (this.prevStep < 0) {
      this.prevStep = step;
      return;
    }
    if (step === this.prevStep) return;
    const len = Math.max(1, clip.lengthSteps);
    const wrapped = step < this.prevStep;
    this.advanced += (((step - this.prevStep) % len) + len) % len;
    this.prevStep = step;
    if (rec.overdub) return; // an overdub loops until it is switched off
    if (this.stopAtWrap ? wrapped : this.advanced >= len) this.stop();
  }

  /** What the screens show about the take, or null when there is none. */
  world(): MaschineRecordWorld | null {
    const node = this.node();
    if (!node || !this.take) return null;
    const rec = this.rec(node);
    if (!rec) return null;
    const data = this.data(node);
    const clip = clipplayerClipAt(node, clipIndex(rec.slot, rec.lane));
    if (!clip) return null;
    const head = getLanePlayhead(node, rec.lane);
    const step = this.seams.transportRunning() && lanePlaying(data, rec.lane) === rec.slot && head >= 0 ? head : null;
    const div = clipDivIndex(clip, data, rec.lane);
    const phase = recPhase(rec);
    return {
      lane: rec.lane,
      slot: rec.slot,
      phase: phase === 'idle' ? 'armed' : phase,
      overdub: rec.overdub,
      step,
      length: clip.lengthSteps,
      div,
      divLabel: RATE_LABELS[div] ?? '1',
      divCount: RATE_MULTS.length,
      root: clip.root,
      keyLabel: recordKeyLabel(clip),
      sounding:
        step === null
          ? []
          : clip.steps.filter((e) => e.step <= step && step < e.step + (e.lengthSteps ?? 1)).map((e) => e.midi),
    };
  }

  // ── helpers ──

  /** The step a note played at `at` lands on: the nearest step on the lane's
   *  published clock, else the step sounding now, else -1. */
  private captureAt(node: string, lane: number, at: number): number {
    const q = captureStep(at, getLanePhase(node, lane), RECORD_GRID_STEPS_DEFAULT);
    if (q !== null && q >= 0) return q;
    return getLanePlayhead(node, lane);
  }

  /** Give every note still held its length, as if it were let go now. */
  private finishOnsets(node: string, rec: NoteRecState): void {
    if (this.onsets.size === 0) return;
    const index = clipIndex(rec.slot, rec.lane);
    const at = this.seams.nowMs();
    const off = getLanePlayhead(node, rec.lane);
    for (const [midi, onset] of this.onsets) {
      const clip = clipplayerClipAt(node, index);
      if (!clip) break;
      const next = extendRecordedNote(clip, onset.step, midi, off < 0 ? onset.step : off, captureGateLength(onset.onMs, at, onset.laneDur));
      if (next !== clip) writeClipplayerClip(node, index, next);
    }
    this.onsets.clear();
  }
}

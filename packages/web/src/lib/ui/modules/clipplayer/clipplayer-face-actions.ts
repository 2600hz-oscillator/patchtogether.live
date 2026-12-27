// The clip player's WRITE seam — one plain-TypeScript action per gesture, used
// by BOTH surfaces (the legacy card and the v2 face's panels).
//
// ⚠ THIS IS THE `livecode` RULE APPLIED TO A LAUNCHER. The module-surfaces
// skill states it plainly: one-shot behaviour belongs in ONE action seam that
// both the legacy card and the v2 surface call, because promotion stops
// rendering the card on normal surfaces and any gesture that lives only in a
// component disappears with it while every registry test stays green. Every
// function below was a private closure inside `ClipplayerCard.svelte`; the card
// now calls these, so the two surfaces cannot drift.
//
// ⚠ SEPARATE FILE FROM THE MODEL NEXT DOOR, DELIBERATELY. `clipplayer-face-
// model.ts` is store-free and unit-testable as plain data; this half needs
// `patch` + `ydoc`. Keeping the reads pure is what lets the face's projections
// be tested without a Y.Doc, which is most of what there is to get wrong here.
//
// ⚠ EVERY MUTATION GOES THROUGH `clip-types` / `clip-scene-repeats`. Nothing
// here reimplements a write the engine or the Launchpad also performs — the
// array rebuilds below exist only because SyncedStore Y.Arrays reject index
// assignment, which is a storage fact, not a policy this file owns.

import { patch, ydoc } from '$lib/graph/store';
import { clipUndoBreak, clipUndoTransact } from '$lib/control/clip-undo';
import { getActiveEngine } from '$lib/audio/engine-ref';
import { recallQueuedVideoLook } from '$lib/graph/video-looks-store';
import {
  CLIP_LANES,
  SCENE_STRIDE,
  audioRecState,
  readClipAudio,
  clipIndex,
  clampSwing,
  coerceClipRecord,
  coerceCustomScale,
  coerceLaneColor,
  cycleVelocity,
  VEL_DEFAULT,
  defaultNoteClip,
  doubleNoteClip,
  laneMono,
  laneOf,
  lanePlaying,
  laneQueued,
  laneRecArm,
  readClip,
  plainCloneClip,
  slotOf,
  setNoteSpan,
  noteCovering,
  noteEffProb,
  playEveryEff,
  setNoteProb,
  setNotePlayEvery,
  PLAY_EVERY_MAX,
  toggleCustomScaleNote,
  toggleLaneAutomationArm,
  toggleNoteAt,
  copyClip,
  pasteApplies,
  plainCloneAutoClip,
  readAutoClip,
  type ClipPlayerData,
  type ClipRecord,
  type NoteClipRecord,
} from '$lib/audio/modules/clip-types';
import {
  clipboardClip,
  clipboardClipAudio,
  clipboardClipAuto,
  clipboardKind,
  setClipboardBuffer,
} from '$lib/audio/modules/clip-clipboard';
import { reconcileClipRemoval } from '$lib/audio/modules/clip-reconcile';
import { coerceSongRecState } from '$lib/audio/modules/clip-song';
import type { ScaleName } from '$lib/mike/music-theory';
import {
  RATE_DEFAULT_INDEX,
  RATE_MULTS,
  clipDivIndex,
  coerceRateIndex,
} from '$lib/audio/modules/clip-clock';
import {
  applySceneLaunchWrite,
  sceneRepeatCount,
  setSceneRepeat,
} from '$lib/audio/modules/clip-scene-repeats';
import { nextSceneRepeat } from './clipplayer-face-model';
import { clipplayerSelectedSlotForLane, clipplayerSelectLaneSlot } from './clipplayer-face-selection.svelte';

/** The live `ClipPlayerData` of a clip-player node, or undefined. READ-ONLY —
 *  callers project it through `clipplayer-face-model`; mutation goes through
 *  the writers below. */
export function clipplayerData(nodeId: string): ClipPlayerData | undefined {
  return patch.nodes[nodeId]?.data as ClipPlayerData | undefined;
}

/** TRANSIENT write — launches, queues, arms, view state. Never undoable: the
 *  clip-undo stack is for CONTENT, and putting a launch on it would make ↶
 *  silently stop the music. */
export function writeClipplayerData(nodeId: string, mut: (d: ClipPlayerData) => void): void {
  const target = patch.nodes[nodeId];
  if (!target) return;
  ydoc.transact(() => {
    if (!target.data) target.data = {};
    mut(target.data as ClipPlayerData);
  });
}

/** PERSISTENT, UNDOABLE content write — notes, scale, length, clip-div, swing,
 *  scene repeats. Per-NODE stack (keyed by nodeId), so undoing here never
 *  reverts a sibling clip player's edit. */
export function writeClipplayerDataUndoable(
  nodeId: string,
  mut: (d: ClipPlayerData) => void,
): void {
  const target = patch.nodes[nodeId];
  if (!target) return;
  clipUndoTransact(nodeId, () => {
    if (!target.data) target.data = {};
    mut(target.data as ClipPlayerData);
  });
}

/** Rebuild-and-assign a per-lane array. SyncedStore Y.Arrays reject index
 *  assignment, so every per-lane write in this file takes this shape; it is
 *  here once rather than five times. */
function writeLaneArray<T>(
  d: ClipPlayerData,
  key: 'rate' | 'mono' | 'queued' | 'queuedImmediate' | 'laneColor',
  fill: T,
  coerce: (v: unknown) => T,
  lane: number,
  value: T,
): void {
  const base = new Array<T>(CLIP_LANES).fill(fill);
  const raw = (d as unknown as Record<string, unknown>)[key];
  if (Array.isArray(raw)) {
    for (let i = 0; i < CLIP_LANES && i < raw.length; i++) base[i] = coerce(raw[i]);
  }
  base[lane] = value;
  (d as unknown as Record<string, unknown>)[key] = base;
}

/** Set lane L's clock RATE (an index into `RATE_MULTS`). */
export function setClipplayerLaneRate(nodeId: string, lane: number, idx: number): void {
  writeClipplayerData(nodeId, (d) => {
    writeLaneArray(d, 'rate', RATE_DEFAULT_INDEX, coerceRateIndex, lane, coerceRateIndex(idx));
  });
}

/** Pick lane L's clip colour — tints its whole column, its Launchpad LEDs and
 *  (through `node.data.laneColor`) every mixmstrs channel accent in the rack. */
export function setClipplayerLaneColor(nodeId: string, lane: number, color: string): void {
  writeClipplayerData(nodeId, (d) => {
    writeLaneArray<string | null>(d, 'laneColor', null, coerceLaneColor, lane, coerceLaneColor(color));
  });
}

/** Flip lane L between MONO (replace-on-add) and POLY (stacked chord). */
export function toggleClipplayerLaneMono(nodeId: string, lane: number): void {
  writeClipplayerData(nodeId, (d) => {
    const base = new Array<boolean>(CLIP_LANES).fill(false);
    if (Array.isArray(d.mono)) {
      for (let i = 0; i < CLIP_LANES && i < d.mono.length; i++) base[i] = !!d.mono[i];
    }
    base[lane] = !base[lane];
    d.mono = base;
  });
}

/** Flip lane L's automation record ARM. Claims (or releases) that lane's
 *  single-writer through the shared seam the Launchpad gesture also uses. */
export function toggleClipplayerLaneArm(nodeId: string, lane: number): void {
  writeClipplayerData(nodeId, (d) => {
    toggleLaneAutomationArm(d, lane, ydoc.clientID);
  });
}

/** CLAUSE 3 — toggle a lane's AUDIO RECORD button.
 *
 *  ⚠ NOT UNDOABLE, and deliberately so. An arm is a PERFORMANCE gesture, not
 *  content: the same rule the automation arm above follows. Undo on this
 *  launcher belongs to the take itself — the commit lands as one undo unit, and
 *  undoing it restores the previous audio layer without removing the notes.
 *
 *  Toggling ON does NOT start the transport (clause 4): the button can be set
 *  while paused or stopped and the recorder punches in when it plays. Toggling
 *  OFF while an ENDLESS take is running is the owner's "tap it again" — the
 *  take stops at the end of the CURRENT loop, keeping every whole loop. */
export function toggleClipplayerLaneRecArm(
  nodeId: string,
  lane: number,
  replaceMediaId?: string,
): string | null {
  if (!Number.isInteger(lane) || lane < 0 || lane >= CLIP_LANES) return 'Invalid recording lane';
  const data = clipplayerData(nodeId);
  const active = audioRecState(data, lane);
  const request = data?.recRequest?.[String(lane)];
  if ((active && active.recorderId !== ydoc.clientID) ||
      (laneRecArm(data, lane) && request && request.recorderId !== ydoc.clientID)) {
    return `Lane ${lane + 1} is armed by another collaborator`;
  }
  if (active?.phase === 'stopping') return 'The take is finishing at the loop boundary';
  const turningOn = !laneRecArm(data, lane);
  const slot = clipplayerSelectedSlotForLane(nodeId, lane);
  const clip = readClip(data, clipIndex(slot, lane));
  if (turningOn) {
    if (active) return 'Wait for the current take to finish';
    if (!clip || (clip.kind !== 'note' && clip.kind !== 'audio')) return 'Choose an existing clip to record its audio layer';
    const take = readClipAudio(data, clipIndex(slot, lane));
    if (take && take.mediaId !== replaceMediaId) return 'This clip already has a take. Use REPLACE AND ARM on the Audio Recorder tab, or REPLACE on a Launchpad';
  }
  writeClipplayerData(nodeId, (d) => {
    // ⚠ MUTATE IN PLACE. `d` is a Y.Doc proxy; rebuilding the map and
    // reassigning re-inserts values already in the tree, which Yjs rejects.
    // Writing one key is also what lets two peers toggle different lanes
    // without clobbering each other — the reason this is a record, not an array.
    if (!d.recArm) d.recArm = {};
    // ⚠ WRITE `false`, NEVER `delete` — the Y.Doc proxy's deleteProperty trap
    // refuses a nested key and throws. `laneRecArm` tests `=== true`, so a
    // stored `false` is exactly as disarmed as an absent key.
    if (!d.recRequest) d.recRequest = {};
    if (turningOn) d.recRequest[String(lane)] = {
      slot, recorderId: ydoc.clientID,
      ...(readClipAudio(data, clipIndex(slot, lane)) ? { replaceMediaId: readClipAudio(data, clipIndex(slot, lane))!.mediaId } : {}),
    };
    d.recArm[String(lane)] = turningOn;
  });
  return null;
}

/** Explicit record-target selection. Playback and editor selection are untouched. */
export function setClipplayerAudioTarget(nodeId: string, lane: number, slot: number): string | null {
  if (!Number.isInteger(lane) || lane < 0 || lane >= CLIP_LANES ||
      !Number.isInteger(slot) || slot < 0 || slot >= SCENE_STRIDE) return 'Invalid recording target';
  const data = clipplayerData(nodeId);
  if (laneRecArm(data, lane) || audioRecState(data, lane)) return 'Disarm or finish this lane before changing its recording target';
  clipplayerSelectLaneSlot(nodeId, lane, slot);
  return null;
}

/** CLAUSE 5 — flip a lane between CLIP (one loop) and ENDLESS.
 *
 *  UNDOABLE: unlike the arm, this is a SETTING that survives the session and
 *  travels with a duplicated player, so it belongs on the content stack. */
export function toggleClipplayerLaneRecMode(nodeId: string, lane: number): void {
  if (laneRecArm(clipplayerData(nodeId), lane) || audioRecState(clipplayerData(nodeId), lane)) return;
  writeClipplayerDataUndoable(nodeId, (d) => {
    // A fresh array of PRIMITIVES is safe to assign (nothing in it is already
    // in the tree), and a whole-array write is right here: unlike the arm, the
    // mode is a setting, and the per-lane concurrency the arm needs does not
    // apply to a control two peers are not racing to flip mid-take.
    const modes = Array.from(
      { length: CLIP_LANES },
      (_, i) => (d.recMode?.[i] === 'endless' ? 'endless' : 'single') as 'single' | 'endless',
    );
    modes[lane] = modes[lane] === 'endless' ? 'single' : 'endless';
    d.recMode = modes;
  });
}

/** Choose one clip's source while leaving all of its content intact. */
export function toggleClipplayerClipLive(nodeId: string, index: number): void {
  const take = readClipAudio(clipplayerData(nodeId), index);
  if (take) setClipplayerClipLive(nodeId, index, !take.live);
}

export function setClipplayerClipLive(nodeId: string, index: number, live: boolean): void {
  writeClipplayerDataUndoable(nodeId, (d) => {
    const take = readClipAudio(d, index);
    if (!take) return;
    const lane = laneOf(index);
    if (laneRecArm(d, lane) && d.recRequest?.[String(lane)]?.slot === slotOf(index)) return;
    if (readClip(d, index)?.kind === 'audio') {
      d.clips![String(index)] = { ...take, live }; // saved standalone take
    } else {
      if (!d.audio) d.audio = {};
      d.audio[String(index)] = { ...take, live };
    }
  });
}

/** Cycle scene S's repeat count (∞ → 2 → 3 → 4 → 8 → ∞). UNDOABLE: a repeat
 *  count is content — a whole-scene copy carries it. */
export function cycleClipplayerSceneRepeat(nodeId: string, slot: number): void {
  // ⚠ THE CURRENT COUNT IS READ THROUGH THE SHARED SEAM, never off the raw map:
  // `sceneRepeatCount` is what coerces a corrupt or out-of-range stored value
  // to INFINITE, and a local re-read would let the two surfaces start their
  // cycle from different places on exactly the data that is already wrong.
  const next = nextSceneRepeat(sceneRepeatCount(clipplayerData(nodeId), slot));
  writeClipplayerDataUndoable(nodeId, (d) => {
    setSceneRepeat(d, slot, next);
  });
}

/** Queue (or stop) a lane. `immediate` is the NOW override — the launch drops
 *  next tick regardless of QNT. */
export function queueClipplayerLane(
  nodeId: string,
  lane: number,
  action: number | 'stop' | null,
  immediate = false,
): void {
  writeClipplayerData(nodeId, (d) => {
    const base: (number | 'stop' | null)[] = new Array(CLIP_LANES).fill(null);
    if (Array.isArray(d.queued)) {
      for (let i = 0; i < d.queued.length && i < CLIP_LANES; i++) base[i] = d.queued[i];
    }
    base[lane] = action;
    d.queued = base;
    if (immediate) {
      const imm = new Array<boolean>(CLIP_LANES).fill(false);
      if (Array.isArray(d.queuedImmediate)) {
        for (let i = 0; i < d.queuedImmediate.length && i < CLIP_LANES; i++) {
          imm[i] = !!d.queuedImmediate[i];
        }
      }
      imm[lane] = true;
      d.queuedImmediate = imm;
    }
  });
}

/** Create the clip at a flat index if the slot is empty. A FRESH clip owns
 *  fresh automation, so any stale sibling `auto[k]` is cleared with it.
 *  `undoable` makes it an edit undo can take back, which is what the screen
 *  asks for; a controller that makes a slot to record into does not. */
export function ensureClipplayerClip(nodeId: string, index: number, undoable = false): void {
  const d0 = clipplayerData(nodeId);
  if ((d0?.clips ?? {})[String(index)]) return;
  if (undoable) clipUndoBreak(nodeId);
  (undoable ? writeClipplayerDataUndoable : writeClipplayerData)(nodeId, (d) => {
    if (!d.clips) d.clips = {};
    d.clips[String(index)] = defaultNoteClip();
    const key = String(index);
    if (d.audio?.[key] != null) delete d.audio[key];
    if (d.auto && d.auto[key] !== undefined && d.auto[key] !== null) delete d.auto[key];
  });
}

/** A press on a pad: stop the clip if it is playing, else queue it. An EMPTY
 *  pad does nothing here. The press selects it (the panel's half) and the
 *  double-click is what makes a clip; creating one on a single press silenced
 *  the lane and left a blank clip that scenes counted as content. */
export function launchClipplayerPad(nodeId: string, index: number, immediate = false): void {
  const lane = laneOf(index);
  const slot = slotOf(index);
  const d = clipplayerData(nodeId);
  if (lanePlaying(d, lane) === slot) queueClipplayerLane(nodeId, lane, 'stop', immediate);
  else if ((d?.clips ?? {})[String(index)]) queueClipplayerLane(nodeId, lane, slot, immediate);
}

/** The second of two quick taps on a controller's clip pad: launch the clip NOW,
 *  whatever NOW and QNT say (owner, 2026-12-26). It replaces what the first tap
 *  queued, so nothing is left to fire later. If the first tap asked a playing
 *  clip to stop, the stop is dropped and the clip plays on; if it has already
 *  stopped, it starts again. False on an empty pad: there is nothing to launch. */
export function launchClipplayerPadNow(nodeId: string, index: number): boolean {
  if (!(clipplayerData(nodeId)?.clips ?? {})[String(index)]) return false;
  queueClipplayerLane(nodeId, laneOf(index), slotOf(index), true);
  return true;
}

/** What one lane is doing and is about to do. */
export interface ClipplayerLaneMoment {
  playing: number | null;
  queued: number | 'stop' | null;
  immediate: boolean;
}

/** Remember a lane before a press changes it, for `restoreClipplayerLane`. */
export function clipplayerLaneMoment(nodeId: string, lane: number): ClipplayerLaneMoment {
  const d = clipplayerData(nodeId);
  return {
    playing: lanePlaying(d, lane),
    queued: laneQueued(d, lane),
    immediate: d?.queuedImmediate?.[lane] === true,
  };
}

/** Put a lane back as it was at `before`: the first press of a double-click
 *  has already launched (or stopped) something, and opening the editor must not
 *  change what plays.
 *
 *  Usually the launch is still waiting and is taken off the queue. When it has
 *  already happened (NOW, QNT off, or the loop came round between the two
 *  clicks) the lane goes straight to what would have been playing. */
export function restoreClipplayerLane(nodeId: string, lane: number, before: ClipplayerLaneMoment): void {
  const playing = lanePlaying(clipplayerData(nodeId), lane);
  let queued = before.queued;
  let immediate = before.immediate;
  if (playing !== before.playing) {
    const due = before.queued ?? before.playing ?? 'stop';
    const there = due === 'stop' ? playing === null : playing === due;
    queued = there ? null : due;
    immediate = !there;
  }
  writeClipplayerData(nodeId, (d) => {
    writeLaneArray<number | 'stop' | null>(d, 'queued', null, (v) => (v as number | 'stop' | null) ?? null, lane, queued);
    writeLaneArray<boolean>(d, 'queuedImmediate', false, (v) => v === true, lane, immediate);
  });
}

/** Fire slot S across every CONTENT lane — the grid row is the scene. */
export function launchClipplayerScene(nodeId: string, slot: number, immediate = false): void {
  writeClipplayerData(nodeId, (d) => {
    applySceneLaunchWrite(d, slot, immediate);
  });
  // The scene's VIDEO LOOK was queued together with the lanes. The clip engine
  // is what brings a queued look on, and there is no engine until sound is
  // switched on. Clips can wait for that; a look is picture, not sound, so it
  // comes on here instead — the same rule the purple cell follows
  // (`launchClipplayerVideoLook`).
  if (!getActiveEngine()) recallQueuedVideoLook(nodeId);
}

/** Stop every lane. `immediate` is the NOW override, as on a launch: without it
 *  each lane plays its loop to the end first. */
export function stopAllClipplayerLanes(nodeId: string, immediate = false): void {
  writeClipplayerData(nodeId, (d) => {
    d.queued = new Array(CLIP_LANES).fill('stop');
    if (immediate) d.queuedImmediate = new Array<boolean>(CLIP_LANES).fill(true);
  });
}

/** RESET — bump the synced nonce; every peer's engine snaps ACTIVE lanes back
 *  to step 1 and re-anchors the shared rate-phase origin. Queued launches keep. */
export function resetClipplayerLanes(nodeId: string): void {
  writeClipplayerData(nodeId, (d) => {
    d.resetNonce = (typeof d.resetNonce === 'number' ? d.resetNonce : 0) + 1;
  });
}

/** Arm/disarm SONG-REC.
 *
 * ⚠ ARMING STAMPS THIS CLIENT AS THE RECORDER, and that is not optional: the
 * song print is SINGLE-WRITER, so exactly one peer commits it. An arm written
 * without a `recorderId` arms a take nobody owns. */
export function toggleClipplayerSongRec(nodeId: string): void {
  writeClipplayerData(nodeId, (d) => {
    const cur = coerceSongRecState(d.songRec);
    if (cur?.armed) d.songRec = null;
    else d.songRec = { armed: true, mode: cur?.mode ?? 'replace', recorderId: ydoc.clientID };
  });
}

/** REPLACE ⇄ OVERDUB for SONG-REC (REPLACE = arming clears + restarts at bar 1). */
export function toggleClipplayerSongRecMode(nodeId: string): void {
  writeClipplayerData(nodeId, (d) => {
    const cur = coerceSongRecState(d.songRec) ?? {};
    d.songRec = { ...cur, mode: cur.mode === 'overdub' ? 'replace' : 'overdub' };
  });
}

/** MUTE a lane — it keeps advancing (and keeps its playhead) but emits no
 *  audio. A property of the whole lane, not a per-step value. */
export function toggleClipplayerLaneMute(nodeId: string, lane: number): void {
  writeClipplayerData(nodeId, (d) => {
    const m = new Array<boolean>(CLIP_LANES).fill(false);
    if (Array.isArray(d.muted)) {
      for (let i = 0; i < CLIP_LANES && i < d.muted.length; i++) m[i] = !!d.muted[i];
    }
    m[lane] = !m[lane];
    d.muted = m;
  });
}

/** Queue a STOP on one lane — the dedicated per-lane stop, distinct from
 *  clicking its playing pad. `immediate` stops it now. */
export function stopClipplayerLane(nodeId: string, lane: number, immediate = false): void {
  queueClipplayerLane(nodeId, lane, 'stop', immediate);
}

/** The NOTE clip at a flat index, or null. */
export function clipplayerClipAt(nodeId: string, index: number): NoteClipRecord | null {
  const rec = coerceClipRecord((clipplayerData(nodeId)?.clips ?? {})[String(index)]);
  return rec && rec.kind === 'note' ? rec : null;
}

/** Write one clip's record — undoable, and normalised to PLAIN objects so a
 *  SyncedStore proxy is never stored inside another node's document. */
export function writeClipplayerClip(nodeId: string, index: number, next: NoteClipRecord): void {
  const key = String(index);
  writeClipplayerDataUndoable(nodeId, (d) => {
    if (!d.clips) d.clips = {};
    d.clips[key] = { ...next, steps: next.steps.map((s) => ({ ...s })) };
  });
}

/**
 * DELETE the clip at a flat index — notes AND its sibling automation, in one
 * undoable transaction.
 *
 * Three deliberate choices, carried over verbatim from the card's own
 * `deleteClipAt` (its comment is the authority):
 *   1. NO CONFIRM — the write is undoable through the clip-undo stack.
 *   2. A PLAYING (or QUEUED) clip is STOPPED FIRST and IMMEDIATELY, so the lane
 *      is never left pointing at a slot whose clip no longer exists — a pad
 *      that reads lit while nothing sounds.
 *   3. The envelope belongs to the clip, so `auto[k]` goes with it.
 */
export function deleteClipplayerClip(nodeId: string, index: number): void {
  const lane = laneOf(index);
  const slot = slotOf(index);
  const d0 = clipplayerData(nodeId);
  if (lanePlaying(d0, lane) === slot || laneQueued(d0, lane) === slot) {
    queueClipplayerLane(nodeId, lane, 'stop', true);
  }
  clipUndoBreak(nodeId); // its own undo step, so undoing it brings back only this
  writeClipplayerDataUndoable(nodeId, (d) => {
    const key = String(index);
    if (d.clips) delete d.clips[key];
    if (d.audio?.[key] != null) delete d.audio[key];
    if (d.auto && d.auto[key] !== undefined && d.auto[key] !== null) delete d.auto[key];
  });
}

/** The clip LENGTHS the editor's step-count button cycles through, and the
 *  SCALES its scale tag cycles through. Both imported by every surface that
 *  performs the gesture rather than re-typed beside it. */
export const CLIP_LENGTH_CYCLE = [16, 32, 64, 128, 8] as const;
export const CLIP_SCALE_CYCLE: readonly (ScaleName | undefined)[] = [
  'major',
  'minor',
  'pentatonic',
  undefined,
];
/** The swing nudge — matches the Launchpad's SWING± step (coarser than 1%). */
export const SWING_STEP = 0.02;

/** Mutate one stored clip record in place, undoably. Returns nothing; a caller
 *  that needs the previous record for a scheduler reconcile reads it first. */
function editClipRecord(
  nodeId: string,
  index: number,
  mut: (c: NoteClipRecord) => void,
): void {
  const key = String(index);
  writeClipplayerDataUndoable(nodeId, (d) => {
    const c = (d.clips ?? {})[key] as NoteClipRecord | undefined;
    if (c) mut(c);
  });
}

/** Cycle the clip's SCALE (major → minor → pentatonic → chromatic). */
export function cycleClipplayerClipScale(nodeId: string, index: number): void {
  const clip = clipplayerClipAt(nodeId, index);
  if (!clip) return;
  const i = CLIP_SCALE_CYCLE.indexOf(clip.scale);
  const next = CLIP_SCALE_CYCLE[(i + 1) % CLIP_SCALE_CYCLE.length];
  editClipRecord(nodeId, index, (c) => {
    if (next) c.scale = next;
    else delete c.scale;
  });
}

/** Cycle the clip's LENGTH in steps. */
export function cycleClipplayerClipLength(nodeId: string, index: number): void {
  const clip = clipplayerClipAt(nodeId, index);
  if (!clip) return;
  const i = CLIP_LENGTH_CYCLE.indexOf(clip.lengthSteps as (typeof CLIP_LENGTH_CYCLE)[number]);
  const next = CLIP_LENGTH_CYCLE[(i + 1) % CLIP_LENGTH_CYCLE.length]!;
  editClipRecord(nodeId, index, (c) => {
    c.lengthSteps = next;
  });
}

/** Cycle the clip's OWN division (overrides the lane rate; the engine latches
 *  it at the loop boundary so a mid-loop edit never moves the current loop). */
export function cycleClipplayerClipDiv(nodeId: string, index: number): void {
  const clip = clipplayerClipAt(nodeId, index);
  if (!clip) return;
  const cur = clipDivIndex(clip, clipplayerData(nodeId), laneOf(index));
  const next = (cur + 1) % RATE_MULTS.length;
  editClipRecord(nodeId, index, (c) => {
    c.div = next;
  });
}

/** DOUBLE — copy the clip's notes into a clip of twice the length. */
export function doubleClipplayerClip(nodeId: string, index: number): void {
  const clip = clipplayerClipAt(nodeId, index);
  if (!clip) return;
  writeClipplayerClip(nodeId, index, doubleNoteClip(clip));
}

/** Nudge the clip's LANE swing by ±`SWING_STEP`, clamped into [0, MAX_SWING]. */
export function nudgeClipplayerLaneSwing(nodeId: string, index: number, dir: 1 | -1): void {
  const lane = laneOf(index);
  writeClipplayerDataUndoable(nodeId, (d) => {
    const base = new Array<number>(CLIP_LANES).fill(0);
    if (Array.isArray(d.swing)) {
      for (let i = 0; i < CLIP_LANES && i < d.swing.length; i++) base[i] = clampSwing(d.swing[i]);
    }
    base[lane] = clampSwing((base[lane] ?? 0) + dir * SWING_STEP);
    d.swing = base;
  });
}

/** EMPTY the clip's notes (and, atomically, its automation — the envelope
 *  belongs to the clip) while KEEPING the clip record. Distinct from
 *  `deleteClipplayerClip`, which removes the clip itself. */
export function emptyClipplayerClip(nodeId: string, index: number): void {
  const prev = clipplayerClipAt(nodeId, index);
  const key = String(index);
  writeClipplayerDataUndoable(nodeId, (d) => {
    const c = (d.clips ?? {})[key] as NoteClipRecord | undefined;
    if (c) c.steps = [];
    if (d.auto && d.auto[key] !== undefined && d.auto[key] !== null) delete d.auto[key];
  });
  // Every note removed → reconcile the scheduler so a voice sounding on a
  // PLAYING clip is cut NOW rather than at the next loop.
  if (prev) reconcileClipRemoval(nodeId, prev, { ...prev, steps: [] }, index, clipplayerData(nodeId));
}

/** A chance nudge per detent: 5%. */
export const NOTE_CHANCE_STEP = 0.05;

/** Nudge the CHANCE of the `midi` note on each of `steps` by `delta` detents
 *  (5% each), from what it plays at now — its own chance, else the clip's.
 *  One undoable write; a step without that note is left alone. */
export function nudgeClipplayerNoteChance(nodeId: string, index: number, steps: readonly number[], midi: number, delta: number): void {
  const clip = clipplayerClipAt(nodeId, index);
  if (!clip || !delta) return;
  let next = clip;
  for (const step of steps) {
    const cov = noteCovering(next, step, midi);
    if (!cov) continue;
    const cur = noteEffProb(next, cov);
    const p = Math.round(Math.max(0, Math.min(1, cur + delta * NOTE_CHANCE_STEP)) / NOTE_CHANCE_STEP) * NOTE_CHANCE_STEP;
    next = setNoteProb(next, step, midi, p);
  }
  if (next !== clip) writeClipplayerClip(nodeId, index, next);
}

/** Step how often the `midi` note on each of `steps` plays — every loop, every
 *  2nd … every 8th — by one per turn, in the direction of `delta`. */
export function nudgeClipplayerNoteEvery(nodeId: string, index: number, steps: readonly number[], midi: number, delta: number): void {
  const clip = clipplayerClipAt(nodeId, index);
  if (!clip || !delta) return;
  let next = clip;
  for (const step of steps) {
    const cov = noteCovering(next, step, midi);
    if (!cov) continue;
    const n = Math.max(1, Math.min(PLAY_EVERY_MAX, playEveryEff(cov) + Math.sign(delta)));
    next = setNotePlayEvery(next, step, midi, n);
  }
  if (next !== clip) writeClipplayerClip(nodeId, index, next);
}

/** A velocity nudge per detent. */
export const NOTE_VELOCITY_STEP = 2;

/** Nudge the VELOCITY of the `midi` note on each of `steps` by `delta` detents
 *  (NOTE_VELOCITY_STEP each, kept in 1..127), from what it plays at now. One
 *  undoable write; a step without that note is left alone. */
export function nudgeClipplayerNoteVelocity(nodeId: string, index: number, steps: readonly number[], midi: number, delta: number): void {
  const clip = clipplayerClipAt(nodeId, index);
  if (!clip || !delta) return;
  const anchors = new Set(steps.map((s) => noteCovering(clip, s, midi)).filter((e) => e !== undefined));
  let changed = false;
  const out = clip.steps.map((e) => {
    if (!anchors.has(e)) return e;
    const v = Math.max(1, Math.min(127, Math.round((e.velocity ?? VEL_DEFAULT) + delta * NOTE_VELOCITY_STEP)));
    if (v === e.velocity) return e;
    changed = true;
    return { ...e, velocity: v };
  });
  if (changed) writeClipplayerClip(nodeId, index, { ...clip, steps: out });
}

/** Make the `midi` note on each of `steps` one step longer or shorter per turn
 *  (in the direction of `delta`): at least one step, never past the clip's
 *  end. Its chance, every and velocity stay. A note that grows over a later
 *  note of the same pitch takes it in, as a tie does. */
export function nudgeClipplayerNoteLength(nodeId: string, index: number, steps: readonly number[], midi: number, delta: number): void {
  const clip = clipplayerClipAt(nodeId, index);
  if (!clip || !delta) return;
  const mono = laneMono(clipplayerData(nodeId), laneOf(index));
  let next = clip;
  const done = new Set<number>();
  for (const step of steps) {
    const anchor = noteCovering(next, step, midi);
    if (!anchor || done.has(anchor.step)) continue;
    done.add(anchor.step);
    const was = anchor.lengthSteps ?? 1;
    const len = Math.max(1, Math.min(next.lengthSteps - anchor.step, was + Math.sign(delta)));
    if (len === was) continue;
    const spanned = setNoteSpan(next, anchor.step, anchor.step + len - 1, midi, { mono, velocity: anchor.velocity });
    const made = spanned.steps.at(-1)!;
    const { gateLen: _capturedDuration, ...attributes } = anchor;
    spanned.steps[spanned.steps.length - 1] = { ...attributes, ...made };
    next = spanned;
  }
  if (next === clip) return;
  writeClipplayerClip(nodeId, index, next);
  reconcileClipRemoval(nodeId, clip, next, index, clipplayerData(nodeId));
}

/** Move every note in the clip one step earlier (`delta` < 0) or later, the
 *  end wrapping round to the start (Maschine's SHIFT+pad 7 and 8, NUDGE). A
 *  held note keeps its length up to the clip's end. One undoable write. */
export function nudgeClipplayerClipNotes(nodeId: string, index: number, delta: number): void {
  const clip = clipplayerClipAt(nodeId, index);
  const d = Math.sign(delta);
  if (!clip || !d || clip.steps.length === 0) return;
  const len = Math.max(1, clip.lengthSteps);
  const steps = clip.steps.map((e) => {
    const step = (((e.step + d) % len) + len) % len;
    const moved = { ...e, step };
    if ((e.lengthSteps ?? 1) > len - step) moved.lengthSteps = len - step;
    return moved;
  });
  const next = { ...clip, steps };
  writeClipplayerClip(nodeId, index, next);
  reconcileClipRemoval(nodeId, clip, next, index, clipplayerData(nodeId));
}

/** Delete the clip's automation and keep its notes (Maschine's SHIFT+pad 10,
 *  CLEAR AUTO). Undoable. */
export function clearClipplayerClipAuto(nodeId: string, index: number): void {
  const key = String(index);
  const d0 = clipplayerData(nodeId);
  if (!d0?.auto || d0.auto[key] === undefined || d0.auto[key] === null) return;
  writeClipplayerDataUndoable(nodeId, (d) => {
    if (d.auto) delete d.auto[key];
  });
}

/** Set every lane's mute at once (the Maschine's SOLO). */
export function setClipplayerLaneMutes(nodeId: string, muted: readonly boolean[]): void {
  writeClipplayerData(nodeId, (d) => {
    d.muted = Array.from({ length: CLIP_LANES }, (_, i) => !!muted[i]);
  });
}

/** Toggle one note on/off, honouring the lane's MONO (replace-on-add) rule, and
 *  reconcile the scheduler when the edit REMOVED a note. */
export function toggleClipplayerNote(
  nodeId: string,
  index: number,
  step: number,
  midi: number,
): void {
  const clip = clipplayerClipAt(nodeId, index);
  if (!clip) return;
  const data = clipplayerData(nodeId);
  const next = toggleNoteAt(clip, step, midi, { mono: laneMono(data, laneOf(index)) });
  writeClipplayerClip(nodeId, index, next);
  reconcileClipRemoval(nodeId, clip, next, index, clipplayerData(nodeId));
}

export function tieClipplayerNote(nodeId: string, index: number, start: number, end: number, midi: number): void {
  const clip = clipplayerClipAt(nodeId, index);
  if (!clip || end < start || end >= clip.lengthSteps) return;
  const anchor = noteCovering(clip, start, midi);
  if (!anchor) return;
  const next = setNoteSpan(clip, anchor.step, end, midi, {
    mono: laneMono(clipplayerData(nodeId), laneOf(index)),
    velocity: anchor.velocity,
  });
  const tied = next.steps.at(-1)!;
  const { gateLen: _capturedDuration, ...attributes } = anchor;
  next.steps[next.steps.length - 1] = { ...attributes, ...tied };
  writeClipplayerClip(nodeId, index, next);
  reconcileClipRemoval(nodeId, clip, next, index, clipplayerData(nodeId));
}

/** Cycle one cell's VELOCITY level (Alt-click or VEL mode). Places a note at
 *  the default level on an empty cell, matching the Launchpad's VEL hold. */
export function cycleClipplayerNoteVelocity(
  nodeId: string,
  index: number,
  step: number,
  midi: number,
): void {
  const clip = clipplayerClipAt(nodeId, index);
  if (!clip) return;
  writeClipplayerClip(nodeId, index, cycleVelocity(clip, step, midi));
}

/** Check/uncheck one row in a lane's CUSTOM SCALE membership. */
export function toggleClipplayerScaleRow(nodeId: string, lane: number, midi: number): void {
  writeClipplayerDataUndoable(nodeId, (d) => {
    const base: (number[] | null)[] = new Array(CLIP_LANES).fill(null);
    if (Array.isArray(d.customScale)) {
      for (let i = 0; i < CLIP_LANES && i < d.customScale.length; i++) {
        base[i] = coerceCustomScale(d.customScale[i]);
      }
    }
    base[lane] = toggleCustomScaleNote(coerceCustomScale(base[lane]), midi);
    d.customScale = base;
  });
}

/** APPLY (hide every unchecked row) ⇄ REMOVE (unhide them). REMOVE KEEPS the
 *  membership set, so re-applying is one click. */
export function setClipplayerCustomScaleOn(nodeId: string, lane: number, on: boolean): void {
  writeClipplayerDataUndoable(nodeId, (d) => {
    const base = new Array<boolean>(CLIP_LANES).fill(false);
    if (Array.isArray(d.customScaleOn)) {
      for (let i = 0; i < CLIP_LANES && i < d.customScaleOn.length; i++) {
        base[i] = !!d.customScaleOn[i];
      }
    }
    base[lane] = on;
    d.customScaleOn = base;
  });
}

/** PASTE a clipboard clip (and its automation) over the slot at `index` —
 *  notes and envelopes atomically, the card's mirror of the Launchpad's
 *  `writeClipWithAuto`. A source that carried NO automation deletes the
 *  target's stale record: the envelope belongs to the clip. */
export function pasteClipplayerClip(
  nodeId: string,
  index: number,
  next: ClipRecord,
  auto: unknown,
  audio?: unknown,
): void {
  const key = String(index);
  writeClipplayerDataUndoable(nodeId, (d) => {
    if (!d.clips) d.clips = {};
    d.clips[key] = plainCloneClip(next)!;
    if (!d.auto) d.auto = {};
    if (auto && next.kind === 'note') d.auto[key] = auto as never;
    else if (d.auto[key] !== undefined && d.auto[key] !== null) delete d.auto[key];
    const take = coerceClipRecord(audio);
    if (next.kind === 'note' && take?.kind === 'audio') {
      if (!d.audio) d.audio = {};
      d.audio[key] = take;
    } else if (d.audio?.[key] != null) delete d.audio[key];
  });
}

/** COPY the clip at a flat index, with its automation and audio take, onto the
 *  SHARED typed clipboard (the one the Launchpad and Push 2 use): the card
 *  menu's COPY and the Maschine's SCENE+pad. False when there is no clip. */
export function copyClipplayerClipToClipboard(nodeId: string, index: number): boolean {
  const data = clipplayerData(nodeId);
  const clip = readClip(data, index);
  if (!clip) return false;
  setClipboardBuffer(
    { kind: 'clip', clip: copyClip(clip), auto: clip.kind === 'note' ? readAutoClip(data, index) : null, audio: readClipAudio(data, index) },
    index,
  );
  return true;
}

/** True when the clipboard holds something a clip can be pasted from. A SCENE
 *  buffer is not: the menu leaves PASTE disabled rather than a silent no-op. */
export function clipplayerCanPasteClip(): boolean {
  const kind = clipboardKind();
  return kind !== null && pasteApplies(kind, 'clip') && clipboardClip() !== null;
}

/** PASTE the clipboard's clip over the slot at `index`: the card menu's PASTE
 *  and the Maschine's PATTERN+pad. False when there was nothing to paste. */
export function pasteClipboardIntoClipplayer(nodeId: string, index: number): boolean {
  const bc = clipboardClip();
  if (!bc || !clipplayerCanPasteClip()) return false;
  const before = clipplayerClipAt(nodeId, index);
  const next = copyClip(bc);
  pasteClipplayerClip(nodeId, index, next, plainCloneAutoClip(clipboardClipAuto()), clipboardClipAudio());
  // A paste REPLACES every note, so it is a note REMOVAL for anything the old
  // clip left sounding — cut those voices NOW rather than next loop.
  if (before) reconcileClipRemoval(nodeId, before, next.kind === 'note' ? next : defaultNoteClip(), index, clipplayerData(nodeId));
  return true;
}

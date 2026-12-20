// The pure model behind the clip player's AUDIO RECORDER tab.
//
// The tab answers three questions per lane before the player commits to
// anything: where will the take land, will it replace one that is already
// there, and why is an armed lane not recording. Each answer is a plain
// function of `node.data` (plus the per-lane selected slot, which is view
// state and is passed in), so it is tested here with no browser.
//
// Nothing in this file writes. The writes are the shared actions in
// `clipplayer-face-actions.ts`; this file only decides which one a press means.

import {
  CLIP_LANES,
  audioRecState,
  clipIndex,
  laneRecArm,
  readClip,
  readClipAudio,
  type ClipPlayerData,
} from '$lib/audio/modules/clip-types';

/** Where one lane's take will land. */
export interface RecorderLaneTarget {
  lane: number;
  /** The slot the take lands in. */
  slot: number;
  /** That slot's flat clip key. */
  index: number;
  /** A clip exists there. The recorder refuses an empty slot. */
  hasClip: boolean;
  /** The media id of the take that clip already holds, or null. */
  takeMediaId: string | null;
  /** The lane is armed or mid-take, so the target can no longer move. */
  locked: boolean;
}

/**
 * The slot each lane records into.
 *
 * The SAME rule the recorder itself follows, in the same order, so the tab
 * cannot name a slot the take will not land in:
 *   1. a take in flight names its own slot;
 *   2. an armed lane froze its slot when it was armed (`recRequest`);
 *   3. otherwise the lane's selected slot, which a pad click on the Play tab
 *      aims (`selectedSlots[lane]`).
 * Not the PLAYING slot: `toggleClipplayerLaneRecArm` reads the selected one,
 * and the two differ whenever a scene launch moved a lane the player has not
 * clicked.
 */
export function recorderLaneTargets(
  data: ClipPlayerData | undefined,
  selectedSlots: readonly number[],
): RecorderLaneTarget[] {
  const out: RecorderLaneTarget[] = [];
  for (let lane = 0; lane < CLIP_LANES; lane++) {
    const active = audioRecState(data, lane);
    const armed = laneRecArm(data, lane);
    const requested = armed ? data?.recRequest?.[String(lane)]?.slot : undefined;
    const picked = selectedSlots[lane];
    const slot =
      active?.slot ??
      (typeof requested === 'number' ? requested : undefined) ??
      (typeof picked === 'number' && Number.isInteger(picked) && picked >= 0 ? picked : 0);
    const index = clipIndex(slot, lane);
    out.push({
      lane,
      slot,
      index,
      hasClip: readClip(data, index) !== null,
      takeMediaId: readClipAudio(data, index)?.mediaId ?? null,
      locked: armed || active !== null,
    });
  }
  return out;
}

/** What pressing a lane's arm button means right now. */
export type RecorderArmIntent =
  /** Arm, disarm, or finish the take: the shared toggle decides. */
  | 'toggle'
  /** The target clip already holds a take: ask before replacing it. */
  | 'ask-replace';

/**
 * Arming a lane whose target clip already holds a take asks first. Every other
 * press goes straight to the toggle, which owns its own refusals (an empty
 * slot, another collaborator's arm, a take that is still finishing).
 */
export function recorderArmIntent(target: RecorderLaneTarget | undefined): RecorderArmIntent {
  if (!target) return 'toggle';
  return !target.locked && target.takeMediaId !== null ? 'ask-replace' : 'toggle';
}

/** A replacement the player was asked about and has not answered yet. */
export interface RecorderPendingReplace {
  lane: number;
  index: number;
  mediaId: string;
}

/**
 * Is the question still about the same take? Between asking and answering, the
 * lane may have been re-aimed or a collaborator may have recorded over the
 * take. Confirming then would erase something the player never saw.
 */
export function recorderReplaceStillValid(
  pending: RecorderPendingReplace,
  target: RecorderLaneTarget | undefined,
): boolean {
  return (
    !!target &&
    !target.locked &&
    target.lane === pending.lane &&
    target.index === pending.index &&
    target.takeMediaId === pending.mediaId
  );
}

/** What the status line needs to know about one lane. */
export interface RecorderLaneStatus {
  lane: number;
  recArmed: boolean;
  recPhase: 'idle' | 'armed' | 'recording' | 'stopping';
  recRefusal: string | null;
  /** The slot sounding in this lane, or null. */
  playing: number | null;
}

export interface RecorderStatus {
  text: string;
  /** `idle` is the resting hint, `live` is armed or recording, `warn` is a refusal. */
  tone: 'idle' | 'live' | 'warn';
}

function lanesWord(lanes: readonly number[]): string {
  return `${lanes.length === 1 ? 'Lane' : 'Lanes'} ${lanes.map((l) => l + 1).join(', ')}`;
}

/**
 * The tab's one status line.
 *
 * In order: the refusal of the press the player just made; an armed lane the
 * recorder is not taking, with its reason; what is recording; what is armed
 * and what will start it; otherwise how to begin.
 */
export function recorderStatus(
  lanes: readonly RecorderLaneStatus[],
  targets: readonly RecorderLaneTarget[],
  data: ClipPlayerData | undefined,
  message: string,
): RecorderStatus {
  if (message) return { text: message, tone: 'warn' };

  const refused = lanes.find((l) => l.recRefusal !== null);
  if (refused) {
    return { text: `Lane ${refused.lane + 1} is not recording: ${refused.recRefusal}.`, tone: 'warn' };
  }

  const recording = lanes.filter((l) => l.recPhase === 'recording').map((l) => l.lane);
  const stopping = lanes.filter((l) => l.recPhase === 'stopping').map((l) => l.lane);
  const waiting = lanes
    .filter((l) => l.recArmed && (l.recPhase === 'idle' || l.recPhase === 'armed'))
    .map((l) => l.lane);

  const parts: string[] = [];
  if (recording.length > 0) parts.push(`${lanesWord(recording)} recording.`);
  if (stopping.length > 0) parts.push(`${lanesWord(stopping)} finishing at the loop end.`);
  if (waiting.length > 0) {
    // A lane starts when its target clip is the one sounding. Until then the
    // arm is waiting on a launch, and the line says so.
    const needsLaunch = waiting.some((lane) => lanes[lane]?.playing !== targets[lane]?.slot);
    const replaces = waiting.some((lane) => !!data?.recRequest?.[String(lane)]?.replaceMediaId);
    parts.push(
      `${lanesWord(waiting)} armed. ${
        needsLaunch
          ? 'Launch the clip shown above; capture starts at its next loop'
          : 'Capture starts at the clip’s next loop'
      }${replaces ? ' and replaces the existing take' : ''}.`,
    );
  }
  if (parts.length > 0) return { text: parts.join(' '), tone: 'live' };

  return {
    text: 'Arm a lane to record its mixer channel into the clip shown above it.',
    tone: 'idle',
  };
}

/**
 * The spoken detail behind the ASSIGNED lamp: how many modules feed the
 * automation recorder, and on which lanes. The count is painted; the per-lane
 * breakdown is not.
 */
export function recorderAssignedDetail(perLane: readonly number[]): string {
  const total = perLane.reduce((a, b) => a + b, 0);
  if (total === 0) {
    return 'no modules assigned — right-click a module card and choose Assign to automation lane';
  }
  const lanes = perLane
    .map((n, lane) => (n > 0 ? `lane ${lane + 1}: ${n}` : null))
    .filter((s): s is string => s !== null)
    .join(', ');
  return `${total} module${total === 1 ? '' : 's'} assigned across the eight automation lanes (${lanes})`;
}

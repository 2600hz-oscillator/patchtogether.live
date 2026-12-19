// The AUDIO RECORDER tab's model: where a take lands, when arming must ask,
// and what the one status line says.

import { describe, expect, it } from 'vitest';
import {
  CLIP_LANES,
  clipIndex,
  defaultNoteClip,
  type ClipPlayerData,
} from '$lib/audio/modules/clip-types';
import {
  recorderArmIntent,
  recorderAssignedDetail,
  recorderLaneTargets,
  recorderReplaceStillValid,
  recorderStatus,
  type RecorderLaneStatus,
} from './clipplayer-recorder-model';

const NO_SELECTION = new Array<number>(CLIP_LANES).fill(0);

function take(mediaId: string) {
  return {
    kind: 'audio',
    mediaId,
    lengthSteps: 16,
    frames: 48_000,
    sampleRate: 48_000,
    channels: 2,
    format: 'pcm-f32',
    takeAt: 1,
  };
}

function data(d: Record<string, unknown>): ClipPlayerData {
  return d as unknown as ClipPlayerData;
}

/** Eight idle, unarmed lanes, with overrides by lane. */
function lanes(over: Record<number, Partial<RecorderLaneStatus>> = {}): RecorderLaneStatus[] {
  return Array.from({ length: CLIP_LANES }, (_, lane) => ({
    lane,
    recArmed: false,
    recPhase: 'idle' as const,
    recRefusal: null,
    playing: null,
    ...over[lane],
  }));
}

describe('recorderLaneTargets — where the take lands', () => {
  it('an idle lane targets its SELECTED slot, not its playing one', () => {
    const d = data({
      clips: { [String(clipIndex(2, 1))]: defaultNoteClip(), [String(clipIndex(5, 1))]: defaultNoteClip() },
      playing: [null, 5, null, null, null, null, null, null],
    });
    const selected = [...NO_SELECTION];
    selected[1] = 2;
    const t = recorderLaneTargets(d, selected)[1]!;
    expect(t.slot).toBe(2);
    expect(t.index).toBe(clipIndex(2, 1));
    expect(t.hasClip).toBe(true);
    expect(t.locked).toBe(false);
  });

  it('eight targets, and a lane with nothing selected falls to slot 1', () => {
    const t = recorderLaneTargets(undefined, []);
    expect(t).toHaveLength(CLIP_LANES);
    expect(t.map((x) => x.slot)).toEqual(NO_SELECTION);
    expect(t.every((x) => !x.hasClip && x.takeMediaId === null && !x.locked)).toBe(true);
  });

  it('an ARMED lane keeps the slot it was armed on when the selection moves', () => {
    const d = data({
      clips: { [String(clipIndex(3, 0))]: defaultNoteClip() },
      recArm: { '0': true },
      recRequest: { '0': { slot: 3, recorderId: 7 } },
    });
    const selected = [...NO_SELECTION];
    selected[0] = 6; // the player clicked another pad after arming
    const t = recorderLaneTargets(d, selected)[0]!;
    expect(t.slot).toBe(3);
    expect(t.locked).toBe(true);
  });

  it('a stale request on a DISARMED lane is ignored', () => {
    const d = data({ recArm: { '0': false }, recRequest: { '0': { slot: 3, recorderId: 7 } } });
    const selected = [...NO_SELECTION];
    selected[0] = 6;
    expect(recorderLaneTargets(d, selected)[0]!.slot).toBe(6);
  });

  it('a take in flight names its own slot, over both the request and the selection', () => {
    const d = data({
      recArm: { '2': true },
      recRequest: { '2': { slot: 1, recorderId: 7 } },
      audioRec: {
        '2': { lane: 2, slot: 4, mode: 'single', phase: 'recording', startFrame: 0, stopFrame: 10, unitFrames: 10, recorderId: 7 },
      },
    });
    const t = recorderLaneTargets(d, NO_SELECTION)[2]!;
    expect(t.slot).toBe(4);
    expect(t.locked).toBe(true);
  });

  it('reports the take a note clip already holds, and the take of an audio clip', () => {
    const d = data({
      clips: { '0': defaultNoteClip(), [String(clipIndex(0, 1))]: take('whole-clip') },
      audio: { '0': take('layer') },
    });
    const t = recorderLaneTargets(d, NO_SELECTION);
    expect(t[0]!.takeMediaId).toBe('layer');
    expect(t[1]!.takeMediaId).toBe('whole-clip');
    expect(t[2]!.takeMediaId).toBeNull();
  });
});

describe('recorderArmIntent — arming over a take asks first', () => {
  const base = { lane: 0, slot: 0, index: 0, hasClip: true };

  it('asks when the idle target already holds a take', () => {
    expect(recorderArmIntent({ ...base, takeMediaId: 'm1', locked: false })).toBe('ask-replace');
  });

  it('goes straight to the toggle when there is no take', () => {
    expect(recorderArmIntent({ ...base, takeMediaId: null, locked: false })).toBe('toggle');
  });

  it('never asks on an armed or recording lane: that press is a DISARM or a finish', () => {
    expect(recorderArmIntent({ ...base, takeMediaId: 'm1', locked: true })).toBe('toggle');
  });

  it('an empty slot goes to the toggle, which owns that refusal', () => {
    expect(recorderArmIntent({ ...base, hasClip: false, takeMediaId: null, locked: false })).toBe('toggle');
    expect(recorderArmIntent(undefined)).toBe('toggle');
  });
});

describe('recorderReplaceStillValid — the answer must be about the take that was asked about', () => {
  const pending = { lane: 0, index: 0, mediaId: 'm1' };
  const target = { lane: 0, slot: 0, index: 0, hasClip: true, takeMediaId: 'm1', locked: false };

  it('holds while nothing moved', () => {
    expect(recorderReplaceStillValid(pending, target)).toBe(true);
  });

  it('fails when a collaborator recorded a different take meanwhile', () => {
    expect(recorderReplaceStillValid(pending, { ...target, takeMediaId: 'm2' })).toBe(false);
  });

  it('fails when the take is gone, the lane was re-aimed, or the lane got armed', () => {
    expect(recorderReplaceStillValid(pending, { ...target, takeMediaId: null })).toBe(false);
    expect(recorderReplaceStillValid(pending, { ...target, slot: 3, index: 3 })).toBe(false);
    expect(recorderReplaceStillValid(pending, { ...target, locked: true })).toBe(false);
    expect(recorderReplaceStillValid(pending, undefined)).toBe(false);
  });
});

describe('recorderStatus — the one status line', () => {
  const targets = recorderLaneTargets(undefined, NO_SELECTION);

  it('at rest it says how to begin', () => {
    const s = recorderStatus(lanes(), targets, undefined, '');
    expect(s.tone).toBe('idle');
    expect(s.text).toBe('Arm a lane to record its mixer channel into the clip shown above it.');
  });

  it('the refusal of the press just made wins over everything', () => {
    const s = recorderStatus(
      lanes({ 0: { recArmed: true } }),
      targets,
      undefined,
      'Choose an existing clip to record its audio layer',
    );
    expect(s).toEqual({ text: 'Choose an existing clip to record its audio layer', tone: 'warn' });
  });

  it('an armed lane the recorder is not taking says why', () => {
    const s = recorderStatus(
      lanes({ 2: { recArmed: true, recRefusal: 'add a MIXMSTRS to record audio' } }),
      targets,
      undefined,
      '',
    );
    expect(s.tone).toBe('warn');
    expect(s.text).toBe('Lane 3 is not recording: add a MIXMSTRS to record audio.');
  });

  it('an armed lane whose clip is sounding starts at the next loop', () => {
    const s = recorderStatus(lanes({ 0: { recArmed: true, playing: 0 } }), targets, undefined, '');
    expect(s.tone).toBe('live');
    expect(s.text).toBe('Lane 1 armed. Capture starts at the clip’s next loop.');
  });

  it('an armed lane whose clip is NOT sounding asks for the launch', () => {
    const s = recorderStatus(lanes({ 0: { recArmed: true, playing: null } }), targets, undefined, '');
    expect(s.text).toBe('Lane 1 armed. Launch the clip shown above; capture starts at its next loop.');
    // …and a lane sounding a DIFFERENT slot than its target is the same case.
    const other = recorderStatus(lanes({ 0: { recArmed: true, playing: 5 } }), targets, undefined, '');
    expect(other.text).toContain('Launch the clip shown above');
  });

  it('says so when an armed lane will replace a take', () => {
    const d = data({ recRequest: { '0': { slot: 0, recorderId: 7, replaceMediaId: 'm1' } } });
    const s = recorderStatus(lanes({ 0: { recArmed: true, playing: 0 } }), targets, d, '');
    expect(s.text).toBe('Lane 1 armed. Capture starts at the clip’s next loop and replaces the existing take.');
  });

  it('names several lanes in the plural, and recording before armed', () => {
    const s = recorderStatus(
      lanes({
        0: { recArmed: true, recPhase: 'recording', playing: 0 },
        1: { recArmed: true, playing: 0 },
        3: { recArmed: true, playing: 0 },
        4: { recArmed: false, recPhase: 'stopping', playing: 0 },
      }),
      targets,
      undefined,
      '',
    );
    expect(s.tone).toBe('live');
    expect(s.text).toBe(
      'Lane 1 recording. Lane 5 finishing at the loop end. Lanes 2, 4 armed. Capture starts at the clip’s next loop.',
    );
  });
});

describe('recorderAssignedDetail — the spoken half of the ASSIGNED lamp', () => {
  it('nothing assigned says how to assign', () => {
    expect(recorderAssignedDetail([0, 0, 0, 0, 0, 0, 0, 0])).toMatch(/^no modules assigned/);
  });

  it('counts, pluralises, and lists only the lanes that have something', () => {
    expect(recorderAssignedDetail([1, 0, 0, 0, 0, 0, 0, 0])).toBe(
      '1 module assigned across the eight automation lanes (lane 1: 1)',
    );
    expect(recorderAssignedDetail([2, 0, 1, 0, 0, 0, 0, 0])).toBe(
      '3 modules assigned across the eight automation lanes (lane 1: 2, lane 3: 1)',
    );
  });
});

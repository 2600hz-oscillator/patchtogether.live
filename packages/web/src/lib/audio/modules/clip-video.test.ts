// The purple column's fields on the clip player: which rows hold a look, which
// one is on, which one waits, and how a scene launch carries the look along.

import { describe, it, expect } from 'vitest';
import { SCENE_STRIDE, type ClipPlayerData } from './clip-types';
import {
  applyVideoLaunchWrite,
  clearVideoQueued,
  hasVideoLook,
  markVideoApplied,
  rawVideoLook,
  readVideoApplied,
  readVideoPlaying,
  readVideoQueued,
  videoCellState,
  videoLookKey,
  videoQueuedImmediate,
} from './clip-video';
import {
  CLIP_PLAYER_TRANSIENT_DATA_FIELDS,
  clipPlayerDataNeedsLoadSeam,
  scrubClipPlayerTransientData,
} from './clip-types';

const LOOK = { v: 1, id: 'L', modules: {} };

function data(extra: Partial<ClipPlayerData> = {}): ClipPlayerData {
  return { clips: {}, videoLooks: {}, videoMedia: {}, ...extra } as ClipPlayerData;
}

describe('reading the look fields', () => {
  it('a slot key is the scene slot as a string, and only for a real slot', () => {
    expect(videoLookKey(0)).toBe('0');
    expect(videoLookKey(63)).toBe('63');
    expect(videoLookKey(SCENE_STRIDE)).toBeNull();
    expect(videoLookKey(-1)).toBeNull();
    expect(videoLookKey(Number.NaN)).toBeNull();
  });

  it('hasVideoLook is true only for a stored object', () => {
    const d = data({ videoLooks: { '2': LOOK, '3': null as unknown as object, '4': 'x' as unknown as object } });
    expect(hasVideoLook(d, 2)).toBe(true);
    expect(hasVideoLook(d, 3)).toBe(false);
    expect(hasVideoLook(d, 4)).toBe(false);
    expect(hasVideoLook(d, 5)).toBe(false);
    expect(hasVideoLook(undefined, 2)).toBe(false);
    expect(rawVideoLook(d, 2)).toBe(LOOK);
    expect(rawVideoLook(d, 5)).toBeUndefined();
  });

  it('playing / queued coerce anything that is not a scene slot to null', () => {
    expect(readVideoPlaying(data({ videoPlaying: 3 }))).toBe(3);
    expect(readVideoPlaying(data({ videoPlaying: 64 }))).toBeNull();
    expect(readVideoPlaying(data({ videoPlaying: 1.5 }))).toBeNull();
    expect(readVideoPlaying(data())).toBeNull();
    expect(readVideoQueued(data({ videoQueued: 0 }))).toBe(0);
    expect(readVideoQueued(data({ videoQueued: null }))).toBeNull();
    expect(readVideoQueued(undefined)).toBeNull();
  });

  it('the cell state: a waiting look outranks the one that is on', () => {
    const d = data({ videoLooks: { '0': LOOK, '1': LOOK, '2': LOOK }, videoPlaying: 0, videoQueued: 1 });
    expect(videoCellState(d, 0)).toBe('active');
    expect(videoCellState(d, 1)).toBe('queued');
    expect(videoCellState(d, 2)).toBe('look');
    expect(videoCellState(d, 3)).toBe('empty');
    // re-launching the look that is on shows it waiting, like a pad
    d.videoQueued = 0;
    expect(videoCellState(d, 0)).toBe('queued');
    // a stale "playing" pointer at an emptied row paints empty, not on
    expect(videoCellState(data({ videoPlaying: 4 }), 4)).toBe('empty');
  });
});

describe('queueing and applying', () => {
  it('queues a look, with the NOW flag', () => {
    const d = data({ videoLooks: { '2': LOOK } });
    expect(applyVideoLaunchWrite(d, 2, false)).toBe(true);
    expect(readVideoQueued(d)).toBe(2);
    expect(videoQueuedImmediate(d)).toBe(false);
    expect(applyVideoLaunchWrite(d, 2, true)).toBe(true);
    expect(videoQueuedImmediate(d)).toBe(true);
  });

  it('a row with no look queues nothing and leaves a waiting look alone', () => {
    const d = data({ videoLooks: { '2': LOOK }, videoQueued: 2 });
    expect(applyVideoLaunchWrite(d, 5, false)).toBe(false);
    expect(readVideoQueued(d)).toBe(2);
  });

  it('applied: it is on, nothing waits, the counter moves', () => {
    const d = data({ videoLooks: { '2': LOOK }, videoQueued: 2, videoQueuedImmediate: true });
    markVideoApplied(d, 2);
    expect(readVideoPlaying(d)).toBe(2);
    expect(readVideoQueued(d)).toBeNull();
    expect(videoQueuedImmediate(d)).toBe(false);
    expect(readVideoApplied(d)).toEqual({ slot: 2, n: 1 });
    markVideoApplied(d, 2);
    expect(readVideoApplied(d)).toEqual({ slot: 2, n: 2 });
  });

  it('two browsers marking the same apply write the same values', () => {
    const a = data({ videoLooks: { '1': LOOK }, videoQueued: 1, videoApplied: { slot: 0, n: 7 } });
    const b = data({ videoLooks: { '1': LOOK }, videoQueued: 1, videoApplied: { slot: 0, n: 7 } });
    markVideoApplied(a, 1);
    markVideoApplied(b, 1);
    expect(a).toEqual(b);
  });

  it('clearVideoQueued drops the wait and the NOW flag', () => {
    const d = data({ videoQueued: 3, videoQueuedImmediate: true });
    clearVideoQueued(d);
    expect(readVideoQueued(d)).toBeNull();
    expect(videoQueuedImmediate(d)).toBe(false);
  });
});

describe('save, duplicate and old racks', () => {
  it('which look is on / waiting is live state; the looks and the pool are content', () => {
    for (const f of ['videoPlaying', 'videoQueued', 'videoQueuedImmediate', 'videoApplied']) {
      expect(CLIP_PLAYER_TRANSIENT_DATA_FIELDS).toContain(f);
    }
    expect(CLIP_PLAYER_TRANSIENT_DATA_FIELDS).not.toContain('videoLooks');
    expect(CLIP_PLAYER_TRANSIENT_DATA_FIELDS).not.toContain('videoMedia');
    const copy: Record<string, unknown> = {
      videoLooks: { '0': LOOK }, videoMedia: { k: 'v' }, videoPlaying: 0, videoQueued: 1, videoQueuedImmediate: true,
      videoApplied: { slot: 0, n: 2 },
    };
    scrubClipPlayerTransientData(copy);
    expect(copy).toEqual({ videoLooks: { '0': LOOK }, videoMedia: { k: 'v' } });
  });

  it('a rack saved before the purple column existed is sent through the load seam once', () => {
    const complete = {
      sv: 2, audio: {}, auto: {}, autoAssign: {}, automation: {}, sceneRepeats: {}, song: {},
    };
    // No look containers yet → the seam has to run…
    expect(clipPlayerDataNeedsLoadSeam({ ...complete })).toBe(true);
    // …and once they exist it does not run again.
    expect(clipPlayerDataNeedsLoadSeam({ ...complete, videoLooks: {}, videoMedia: {} })).toBe(false);
  });
});

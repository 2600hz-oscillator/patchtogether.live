// A scene launch carries the row's video look: the one shared launch write
// (`applySceneLaunchWrite`) queues the look together with the lanes, so the
// card's play button, both grids and the repeat auto-advance all change the
// picture with the music.

import { describe, it, expect } from 'vitest';
import { CLIP_LANES, clipIndex, type ClipPlayerData, type ClipRecord } from './clip-types';
import { readVideoPlaying, readVideoQueued, videoQueuedImmediate } from './clip-video';
import {
  applySceneLaunchWrite,
  nextContentScene,
  readSceneLaunch,
  sceneHasContent,
  sceneLaunchPlan,
} from './clip-scene-repeats';

const LOOK = { v: 1, id: 'L', modules: {} };
const NOTE_CLIP = { kind: 'note', notes: [] } as unknown as ClipRecord;

function data(extra: Partial<ClipPlayerData> = {}): ClipPlayerData {
  return { clips: {}, videoLooks: {}, videoMedia: {}, ...extra } as ClipPlayerData;
}

describe('a scene launch carries the row\'s look', () => {
  it('a row with clips AND a look: lanes are planned as before and the look is queued', () => {
    const d = data({ clips: { [String(clipIndex(1, 0))]: NOTE_CLIP, [String(clipIndex(1, 3))]: NOTE_CLIP }, videoLooks: { '1': LOOK } });
    expect(applySceneLaunchWrite(d, 1, false)).toBe(true);
    const queued = d.queued as (number | 'stop')[];
    expect(queued).toHaveLength(CLIP_LANES);
    expect(queued[0]).toBe(1);
    expect(queued[3]).toBe(1);
    expect(queued[1]).toBe('stop');
    expect(readVideoQueued(d)).toBe(1);
    expect(videoQueuedImmediate(d)).toBe(false);
    expect(readSceneLaunch(d)).toEqual({ slot: 1, n: 1 });
  });

  it('NOW reaches the look too', () => {
    const d = data({ clips: { [String(clipIndex(1, 0))]: NOTE_CLIP }, videoLooks: { '1': LOOK } });
    applySceneLaunchWrite(d, 1, true);
    expect(videoQueuedImmediate(d)).toBe(true);
  });

  it('a row with clips and NO look leaves the picture alone', () => {
    const d = data({ clips: { [String(clipIndex(2, 0))]: NOTE_CLIP }, videoLooks: { '1': LOOK }, videoPlaying: 1 });
    expect(applySceneLaunchWrite(d, 2, false)).toBe(true);
    expect(readVideoQueued(d)).toBeNull();
    expect(readVideoPlaying(d)).toBe(1);
  });

  it('a row with ONLY a look can be launched by hand: the look is queued and every lane stops', () => {
    const d = data({ videoLooks: { '4': LOOK } });
    const plan = sceneLaunchPlan(d, 4);
    expect(plan.anyContent).toBe(true);
    expect(plan.queued.every((q) => q === 'stop')).toBe(true);
    expect(applySceneLaunchWrite(d, 4, false)).toBe(true);
    expect(readVideoQueued(d)).toBe(4);
  });

  it('NEGATIVE CONTROL: a truly empty row is still a no-op', () => {
    const d = data({ videoLooks: { '4': LOOK } });
    expect(sceneHasContent(d, 5)).toBe(false);
    expect(applySceneLaunchWrite(d, 5, false)).toBe(false);
    expect(d.queued).toBeUndefined();
    expect(d.sceneLaunch).toBeUndefined();
    expect(readVideoQueued(d)).toBeNull();
  });

  it('the repeat auto-advance never targets a look-only row (it would stop every lane and end the chain)', () => {
    const d = data({
      clips: { [String(clipIndex(0, 0))]: NOTE_CLIP, [String(clipIndex(5, 2))]: NOTE_CLIP },
      videoLooks: { '3': LOOK, '5': LOOK },
    });
    expect(sceneHasContent(d, 3)).toBe(false);
    expect(nextContentScene(d, 0)).toBe(5); // skips the look-only row 3
    expect(nextContentScene(d, 5)).toBeNull();
  });
});

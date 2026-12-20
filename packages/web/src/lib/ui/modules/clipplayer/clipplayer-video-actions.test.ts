// The purple column's gestures, against the real store: launch (with and
// without an engine), save, copy, paste, clear.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { patch, ydoc } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import type { PatchEngine } from '$lib/audio/engine';
import type { ClipPlayerData } from '$lib/audio/modules/clip-types';
import { setActiveEngine } from '$lib/audio/engine-ref';
import { readVideoPlaying, readVideoQueued, videoQueuedImmediate } from '$lib/audio/modules/clip-video';
import { __test_resetClipUndo } from '$lib/control/clip-undo';
import { COLUMN_BASELINE_Y } from '$lib/graph/channel-columns';
import { launchClipplayerScene } from './clipplayer-face-actions';
import {
  __test_resetVideoLookClipboard,
  clearClipplayerVideoLook,
  copyClipplayerVideoLook,
  launchClipplayerVideoLook,
  pasteClipplayerVideoLook,
  saveClipplayerVideoLook,
  videoAreaModuleCount,
  videoLookClipboardLoaded,
} from './clipplayer-video-actions';

const CLIP = 'act-clip';
const BD = 'act-bd';
const OWN = [CLIP, BD, 'act-clip-2'];
const IN_Y = COLUMN_BASELINE_Y + 200;

const data = (id = CLIP): ClipPlayerData => patch.nodes[id]!.data as ClipPlayerData;
const feedback = (): number => (patch.nodes[BD]!.params as Record<string, number>).feedback!;
const setFeedback = (v: number): void => {
  ydoc.transact(() => {
    (patch.nodes[BD]!.params as Record<string, number>).feedback = v;
  });
};
function addClip(id: string): void {
  ydoc.transact(() => {
    patch.nodes[id] = {
      id, type: 'clipplayer', domain: 'audio', position: { x: 0, y: 0 }, params: {},
      data: { videoLooks: {}, videoMedia: {} },
    } as unknown as ModuleNode;
  });
}

beforeEach(() => {
  __test_resetClipUndo();
  __test_resetVideoLookClipboard();
  setActiveEngine(null);
  ydoc.transact(() => {
    for (const id of OWN) if (patch.nodes[id]) delete patch.nodes[id];
  });
  addClip(CLIP);
  ydoc.transact(() => {
    patch.nodes[BD] = {
      id: BD, type: 'backdraft', domain: 'video', position: { x: 100, y: IN_Y }, params: { feedback: 0.25 },
    } as unknown as ModuleNode;
  });
});

afterEach(() => {
  setActiveEngine(null);
  ydoc.transact(() => {
    for (const id of OWN) if (patch.nodes[id]) delete patch.nodes[id];
  });
});

describe('save', () => {
  it('saves what is in the video area and says how many modules', () => {
    expect(videoAreaModuleCount(CLIP)).toBe(1);
    expect(saveClipplayerVideoLook(CLIP, 0)).toBe(1);
    expect(readVideoPlaying(data())).toBe(0);
  });

  it('with nothing in the video area it saves nothing and leaves the cell empty', () => {
    ydoc.transact(() => {
      patch.nodes[BD]!.position = { x: 100, y: 0 }; // out of the video area
    });
    expect(videoAreaModuleCount(CLIP)).toBe(0);
    expect(saveClipplayerVideoLook(CLIP, 0)).toBeNull();
    expect(Object.keys(data().videoLooks!)).toEqual([]);
  });
});

describe('launch', () => {
  it('an empty cell does nothing', () => {
    expect(launchClipplayerVideoLook(CLIP, 4)).toBe(false);
    expect(readVideoQueued(data())).toBeNull();
  });

  it('WITH NO ENGINE (sound not switched on yet) the look comes on at once', () => {
    saveClipplayerVideoLook(CLIP, 0);
    setFeedback(0.9);
    saveClipplayerVideoLook(CLIP, 1);
    expect(launchClipplayerVideoLook(CLIP, 0)).toBe(true);
    expect(feedback(), 'applied directly: nothing else would ever consume a queue').toBe(0.25);
    expect(readVideoPlaying(data())).toBe(0);
    expect(readVideoQueued(data())).toBeNull();
  });

  it('WITH AN ENGINE it only queues: the engine brings it on at the bar line', () => {
    saveClipplayerVideoLook(CLIP, 0);
    setFeedback(0.9);
    saveClipplayerVideoLook(CLIP, 1);
    setActiveEngine({} as unknown as PatchEngine);
    expect(launchClipplayerVideoLook(CLIP, 0)).toBe(true);
    expect(feedback(), 'not applied here').toBe(0.9);
    expect(readVideoQueued(data())).toBe(0);
    expect(videoQueuedImmediate(data())).toBe(false);
    expect(readVideoPlaying(data()), 'the look that is on stays on until the switch').toBe(1);
    // SHIFT / NOW asks for no wait.
    expect(launchClipplayerVideoLook(CLIP, 0, true)).toBe(true);
    expect(videoQueuedImmediate(data())).toBe(true);
  });
});

describe('the scene\'s own play button', () => {
  const twoLooks = (): void => {
    saveClipplayerVideoLook(CLIP, 0); // feedback 0.25
    setFeedback(0.9);
    saveClipplayerVideoLook(CLIP, 1); // feedback 0.9
  };

  it('WITH NO ENGINE the scene\'s look comes on at once (nothing else would ever bring it on)', () => {
    twoLooks();
    launchClipplayerScene(CLIP, 0);
    expect(feedback()).toBe(0.25);
    expect(readVideoPlaying(data())).toBe(0);
    expect(readVideoQueued(data())).toBeNull();
    // A scene with no video clip leaves the picture as it is.
    launchClipplayerScene(CLIP, 4);
    expect(feedback()).toBe(0.25);
    expect(readVideoPlaying(data())).toBe(0);
  });

  it('WITH AN ENGINE it queues the look with the lanes and leaves the switch to the engine', () => {
    twoLooks();
    setActiveEngine({} as unknown as PatchEngine);
    launchClipplayerScene(CLIP, 0);
    expect(feedback(), 'not applied here').toBe(0.9);
    expect(readVideoQueued(data())).toBe(0);
    expect(readVideoPlaying(data())).toBe(1);
  });
});

describe('copy, paste, clear', () => {
  it('nothing copied → paste does nothing', () => {
    expect(videoLookClipboardLoaded()).toBe(false);
    expect(pasteClipplayerVideoLook(CLIP, 1)).toBe(false);
    expect(copyClipplayerVideoLook(CLIP, 3), 'an empty cell cannot be copied').toBe(false);
    expect(videoLookClipboardLoaded()).toBe(false);
  });

  it('the owner\'s flow: save scene 1, copy, paste to scene 2, tweak, re-save, and each scene brings its own look', () => {
    saveClipplayerVideoLook(CLIP, 0);
    expect(copyClipplayerVideoLook(CLIP, 0)).toBe(true);
    expect(videoLookClipboardLoaded()).toBe(true);
    expect(pasteClipplayerVideoLook(CLIP, 1)).toBe(true);
    // paste fills the cell; it does not switch the picture
    expect(readVideoPlaying(data())).toBe(0);

    launchClipplayerVideoLook(CLIP, 1);
    expect(feedback()).toBe(0.25); // the copy is the same look
    setFeedback(0.8); // tweak
    saveClipplayerVideoLook(CLIP, 1); // re-save

    launchClipplayerVideoLook(CLIP, 0);
    expect(feedback()).toBe(0.25);
    launchClipplayerVideoLook(CLIP, 1);
    expect(feedback()).toBe(0.8);
  });

  it('the copy can be pasted more than once, and into another clip player', () => {
    saveClipplayerVideoLook(CLIP, 0);
    copyClipplayerVideoLook(CLIP, 0);
    addClip('act-clip-2');
    expect(pasteClipplayerVideoLook(CLIP, 2)).toBe(true);
    expect(pasteClipplayerVideoLook('act-clip-2', 5)).toBe(true);
    expect(Object.keys(data().videoLooks!).sort()).toEqual(['0', '2']);
    expect(Object.keys(data('act-clip-2').videoLooks!)).toEqual(['5']);
  });

  it('clear empties the cell; clearing an empty cell says so', () => {
    saveClipplayerVideoLook(CLIP, 0);
    expect(clearClipplayerVideoLook(CLIP, 0)).toBe(true);
    expect(Object.keys(data().videoLooks!)).toEqual([]);
    expect(clearClipplayerVideoLook(CLIP, 0)).toBe(false);
    // the copy buffer is not tied to the cell it came from
    saveClipplayerVideoLook(CLIP, 0);
    copyClipplayerVideoLook(CLIP, 0);
    clearClipplayerVideoLook(CLIP, 0);
    expect(pasteClipplayerVideoLook(CLIP, 0)).toBe(true);
  });
});

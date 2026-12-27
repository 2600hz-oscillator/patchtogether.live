// What a press on the Play tab writes: launch, stop, and putting a lane back
// after a double-click. The engine is not here; `play` stands in for it by
// carrying out what is queued.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { patch } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import { MASCHINE_PADS } from '$lib/control/maschine/maschine-protocol';
import { PINNED_CLIP_ID } from '$lib/graph/column-reconcile';
import { setLanePlayhead, clearPlayheads } from '$lib/audio/modules/clip-playhead';
import { undoLatestEdit } from '$lib/control/edit-undo';
import { maschineAct, maschineRecordService, maschineRecordStop, maschineWorld } from '$lib/ui/modules/maschine-world';
import { firstClipplayer as launchpadPlayer } from '$lib/ui/modules/launchpad-cell-actions';
import { firstClipplayer as pushPlayer } from '$lib/ui/modules/push2-cell-actions';
import {
  SCREEN_CLIP_SLOTS,
  clipIndex,
  defaultNoteClip,
  lanePlaying,
  laneQueued,
  readNoteRec,
  type ClipPlayerData,
} from '$lib/audio/modules/clip-types';
import { coerceArrangeData } from '$lib/audio/modules/clip-arrange';
import { clipUndo, __test_resetClipUndo } from '$lib/control/clip-undo';
import {
  clipplayerLaneMoment,
  ensureClipplayerClip,
  launchClipplayerPad,
  launchClipplayerScene,
  restoreClipplayerLane,
  stopAllClipplayerLanes,
  stopClipplayerLane,
  writeClipplayerData,
} from './clipplayer-face-actions';
import { clipplayerBankState, clipplayerPadViews, clipplayerSceneViews } from './clipplayer-face-model';
import { clipplayerSelectClip, clipplayerSetSlotBank, clipplayerSlotBank } from './clipplayer-face-selection.svelte';

const ID = 'cp-launch';
const data = () => patch.nodes[ID]!.data as ClipPlayerData;

/** The engine's half: carry out lane 0's queue. */
function play(): void {
  writeClipplayerData(ID, (d) => {
    const q = laneQueued(d, 0);
    if (q === null) return;
    const playing = Array.from({ length: 8 }, (_, i) => lanePlaying(d, i));
    playing[0] = q === 'stop' ? null : q;
    d.playing = playing;
    d.queued = new Array(8).fill(null);
    d.queuedImmediate = new Array(8).fill(false);
  });
}

beforeEach(() => {
  __test_resetClipUndo();
  if (patch.nodes[ID]) delete patch.nodes[ID];
  patch.nodes[ID] = {
    id: ID, type: 'clipplayer', domain: 'audio', position: { x: 0, y: 0 }, params: {},
    data: { clips: { '0': defaultNoteClip(), '1': defaultNoteClip(), '2': defaultNoteClip() } },
  } as unknown as ModuleNode;
});

describe('an empty pad', () => {
  it('a press neither makes a clip nor queues anything', () => {
    launchClipplayerPad(ID, 5);
    expect(Object.keys(data().clips!)).toEqual(['0', '1', '2']);
    expect(laneQueued(data(), 0)).toBeNull();
  });

  it('making a clip from the screen can be undone', () => {
    ensureClipplayerClip(ID, 5, true);
    expect(data().clips!['5']).toBeTruthy();
    clipUndo(ID);
    expect(data().clips!['5']).toBeUndefined();
  });
});

describe('stops honour NOW', () => {
  it('one lane', () => {
    stopClipplayerLane(ID, 3);
    expect([laneQueued(data(), 3), data().queuedImmediate?.[3] ?? false]).toEqual(['stop', false]);
    stopClipplayerLane(ID, 3, true);
    expect([laneQueued(data(), 3), data().queuedImmediate?.[3]]).toEqual(['stop', true]);
  });

  it('every lane', () => {
    stopAllClipplayerLanes(ID);
    expect(data().queuedImmediate ?? []).not.toContain(true);
    stopAllClipplayerLanes(ID, true);
    expect([...data().queued!]).toEqual(new Array(8).fill('stop'));
    expect([...data().queuedImmediate!]).toEqual(new Array(8).fill(true));
  });
});

describe('a double-click puts the lane back', () => {
  const start = (playing: number | null, queued: number | 'stop' | null = null) =>
    writeClipplayerData(ID, (d) => {
      d.playing = [playing, ...new Array(7).fill(null)];
      d.queued = [queued, ...new Array(7).fill(null)];
    });

  it('a launch still waiting is taken off the queue, and what waited before is back', () => {
    start(1, 2);
    const before = clipplayerLaneMoment(ID, 0);
    launchClipplayerPad(ID, 0, true);
    expect([laneQueued(data(), 0), data().queuedImmediate![0]]).toEqual([0, true]);
    restoreClipplayerLane(ID, 0, before);
    expect([laneQueued(data(), 0), data().queuedImmediate![0]]).toEqual([2, false]);
  });

  it.each([
    ['nothing was playing', null, 0, null],
    ['another clip was playing', 1, 0, 1],
    ['the pad itself was playing and the press stopped it', 0, 0, 0],
  ])('the launch already happened: %s', (_name, was, pad, back) => {
    start(was);
    const before = clipplayerLaneMoment(ID, 0);
    launchClipplayerPad(ID, pad, true);
    play();
    expect(lanePlaying(data(), 0)).not.toBe(was);
    restoreClipplayerLane(ID, 0, before);
    expect(data().queuedImmediate![0]).toBe(true);
    play();
    expect(lanePlaying(data(), 0)).toBe(back);
  });

  it('leaves the other lanes alone', () => {
    writeClipplayerData(ID, (d) => {
      d.clips![String(clipIndex(0, 1))] = defaultNoteClip();
    });
    const before = clipplayerLaneMoment(ID, 0);
    launchClipplayerPad(ID, 0);
    launchClipplayerPad(ID, clipIndex(0, 1));
    restoreClipplayerLane(ID, 0, before);
    expect([laneQueued(data(), 0), laneQueued(data(), 1)]).toEqual([null, 0]);
  });
});

describe('the second bank', () => {
  it('reaches exactly the slots the Maschine+ shows', () => {
    expect(SCREEN_CLIP_SLOTS).toBe(MASCHINE_PADS);
    const slots = [0, 1].flatMap((b) => clipplayerPadViews(undefined, b).filter((p) => p.lane === 7).map((p) => p.slot));
    expect(slots).toEqual(Array.from({ length: MASCHINE_PADS }, (_, i) => i));
    expect(clipplayerSceneViews(undefined, 1).map((s) => s.slot)).toEqual([8, 9, 10, 11, 12, 13, 14, 15]);
  });

  it('says what the bank you cannot see is doing; a waiting clip wins', () => {
    const d = (playing: number | null, queued: number | 'stop' | null) =>
      ({ playing: [playing], queued: [queued] }) as unknown as ClipPlayerData;
    expect(clipplayerBankState(d(null, null), 1)).toBe('idle');
    expect(clipplayerBankState(d(8, null), 1)).toBe('playing');
    expect(clipplayerBankState(d(8, null), 0)).toBe('idle');
    expect(clipplayerBankState(d(8, 15), 1)).toBe('queued');
    expect(clipplayerBankState(d(3, 'stop'), 1)).toBe('idle');
    expect(clipplayerBankState(d(16, null), 1), 'slot 17 is in neither bank').toBe('idle');
  });

  it('row 1 of the second bank is scene 9', () => {
    writeClipplayerData(ID, (d) => {
      d.clips![String(clipIndex(8, 2))] = defaultNoteClip();
    });
    launchClipplayerScene(ID, 8);
    expect([...data().queued!]).toEqual(['stop', 'stop', 8, 'stop', 'stop', 'stop', 'stop', 'stop']);
  });

  it('selecting a clip turns the grid to its bank', () => {
    clipplayerSelectClip(ID, clipIndex(9, 3));
    expect(clipplayerSlotBank(ID)).toBe(1);
    clipplayerSelectClip(ID, clipIndex(40, 3)); // on neither bank: the grid stays
    expect(clipplayerSlotBank(ID)).toBe(1);
    clipplayerSelectClip(ID, clipIndex(2, 3));
    expect(clipplayerSlotBank(ID)).toBe(0);
    clipplayerSetSlotBank(ID, 2);
    expect(clipplayerSlotBank(ID)).toBe(0);
  });

  it('a note take and a recorded launch keep a slot past 8', () => {
    const rec = { lane: 0, slot: 11, armed: true, recording: false, overdub: false };
    expect(readNoteRec({ noteRec: rec } as ClipPlayerData)?.slot).toBe(11);
    expect(coerceArrangeData({ events: [{ beat: 0, lane: 0, slot: 11 }] }).events).toHaveLength(1);
  });
});

describe('two clip players: the pinned one drives the lanes, the other was added first and sorts first', () => {
  const pinned = () => patch.nodes[PINNED_CLIP_ID]!.data as ClipPlayerData;
  let other = '';
  beforeEach(() => {
    expect(ID < PINNED_CLIP_ID, 'the other one sorts first').toBe(true);
    patch.nodes[PINNED_CLIP_ID] = {
      id: PINNED_CLIP_ID, type: 'clipplayer', domain: 'audio', position: { x: 0, y: 0 }, params: {},
      data: { pinned: true, clips: { [String(clipIndex(8, 0))]: defaultNoteClip(), [String(clipIndex(8, 1))]: defaultNoteClip() } },
    } as unknown as ModuleNode;
    other = JSON.stringify(data());
  });
  afterEach(() => {
    maschineRecordStop();
    clearPlayheads(PINNED_CLIP_ID);
    delete patch.nodes[PINNED_CLIP_ID];
  });

  it('the screen and the controllers mean the same player, slots 9 to 16 included', () => {
    expect([launchpadPlayer(), pushPlayer()]).toEqual([PINNED_CLIP_ID, PINNED_CLIP_ID]);
    launchClipplayerPad(PINNED_CLIP_ID, clipIndex(8, 0));
    expect(maschineWorld().lanes[0]!.clips[8], 'a click on the screen shows on the pads').toBe('queued');
    expect(clipplayerBankState(pinned(), 1)).toBe('queued');
    stopClipplayerLane(PINNED_CLIP_ID, 0, true);
    maschineAct({ kind: 'launchScene', slot: 8, immediate: true });
    expect([0, 1].map((l) => laneQueued(pinned(), l)), 'scene pad 9 is row 1 of the second bank').toEqual([8, 8]);
    stopAllClipplayerLanes(PINNED_CLIP_ID, true);
    expect(pinned().queuedImmediate?.slice(0, 2)).toEqual([true, true]);
    expect(JSON.stringify(data()), 'the other player is untouched').toBe(other);
  });

  it('a take in slot 10 goes to the pinned player, start to finish', () => {
    maschineAct({ kind: 'recStart', lane: 0, slot: 9, overdub: false });
    maschineAct({ kind: 'note', lane: 0, midi: 62, velocity: 90, on: true });
    for (const step of [...Array(16).keys(), 0]) {
      setLanePlayhead(PINNED_CLIP_ID, 0, step);
      maschineRecordService();
    }
    expect(readNoteRec(pinned())).toBeNull();
    expect(lanePlaying(pinned(), 0)).toBe(9);
    expect((pinned().clips![String(clipIndex(9, 0))] as { steps: unknown[] }).steps).toHaveLength(1);
    expect(JSON.stringify(data())).toBe(other);
  });

  it('Cmd-Z takes back a clip deleted from the Maschine', () => {
    maschineAct({ kind: 'deleteClip', lane: 1, slot: 8 });
    expect(pinned().clips![String(clipIndex(8, 1))]).toBeUndefined();
    undoLatestEdit();
    expect(pinned().clips![String(clipIndex(8, 1))]).toBeDefined();
    expect(JSON.stringify(data())).toBe(other);
  });
});

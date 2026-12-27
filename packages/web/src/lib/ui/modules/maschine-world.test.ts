// The rack as the Maschine's modes read it, and the actions they take, against
// the REAL patch store and module registries.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '$lib/audio/modules';
import '$lib/video/modules';
import { patch } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import { columnPitch, videoAreaBand } from '$lib/graph/channel-columns';
import { clipIndex, defaultNoteClip, type ClipPlayerData } from '$lib/audio/modules/clip-types';
import { DEVICE_SLOTS, deviceSlotForName, outputSlotPosition } from '$lib/graph/device-slots';
import { timelordeDef } from '$lib/audio/modules/timelorde';
import { drainAudition } from '$lib/audio/modules/clip-audition';
import { PINNED_CLIP_ID } from '$lib/graph/column-reconcile';
import { PUSH_CARD_CONTROLS } from '$lib/control/push2/push-card-config';
import { __test_resetClipboard } from '$lib/audio/modules/clip-clipboard';
import { __test_resetClipUndo } from '$lib/control/clip-undo';
import { undoLatestEdit } from '$lib/control/edit-undo';
import { flushGraphCcCommits } from '$lib/midi/graph-param-dispatch';
import { maschineAct, maschineWorld } from './maschine-world';

const CLIP = 'mw-clipplayer';
const TL = 'mw-timelorde';
const VCO = 'mw-vco';
const IDS = [CLIP, TL, VCO, 'mw-doom', 'mw-shapes', 'mw-shapes-2'];

function makeNode(
  id: string,
  type: string,
  domain: string,
  over: { position?: { x: number; y: number }; params?: Record<string, number>; data?: Record<string, unknown> } = {},
): void {
  patch.nodes[id] = {
    id,
    type,
    domain,
    position: over.position ?? { x: 0, y: 0 },
    params: over.params ?? {},
    data: over.data ?? {},
  } as unknown as ModuleNode;
}

const clipData = () => patch.nodes[CLIP]!.data as ClipPlayerData;

beforeEach(() => {
  __test_resetClipboard();
  __test_resetClipUndo();
  const melody = { ...defaultNoteClip(), root: 57, scale: 'minor' as const, steps: [{ step: 2, midi: 69 }] };
  makeNode(CLIP, 'clipplayer', 'audio', {
    data: {
      clips: { [String(clipIndex(0, 0))]: defaultNoteClip(), [String(clipIndex(3, 0))]: melody },
      playing: [3, null, null, null, null, null, null, null],
      videoLooks: { '2': { nodes: {} } },
    },
  });
  makeNode(TL, 'timelorde', 'audio', { params: { running: 0 } });
  makeNode(VCO, 'tidyVco', 'audio', { data: { channel: 1 } });
});

afterEach(() => {
  __test_resetClipboard();
  for (const id of IDS) if (patch.nodes[id]) delete patch.nodes[id];
  drainAudition(CLIP);
});

describe('maschineWorld: the clip STEP edits (owner, 2026-12-24: SHIFT+pad opens a clip)', () => {
  it('is the clip SHIFT+pad opened; the key stays the playing clip’s', () => {
    expect(maschineWorld().lanes[0]!.step?.slot).toBe(3); // the playing clip
    const opened = maschineWorld([0]).lanes[0]!;
    expect(opened.step?.slot).toBe(0);
    expect(opened.step?.notes).toEqual([]);
    expect([opened.keyRoot, opened.keyScale.length]).toEqual([9, 7]); // A minor, from clip 4
    // a slot with no clip falls back to the playing one
    expect(maschineWorld([7]).lanes[0]!.step?.slot).toBe(3);
    // another lane's pick does not move lane 1
    expect(maschineWorld([null, 0]).lanes[0]!.step?.slot).toBe(3);
  });

  it('new, emptied, copied and pasted clips go through the clip player', () => {
    maschineAct({ kind: 'newClip', lane: 0, slot: 5 });
    expect(clipData().clips?.[String(clipIndex(5, 0))]).toBeDefined();
    expect(maschineWorld().canPaste).toBe(false);
    maschineAct({ kind: 'copyClip', lane: 0, slot: 3 });
    expect(maschineWorld().canPaste).toBe(true);
    maschineAct({ kind: 'pasteClip', lane: 0, slot: 6 });
    expect((clipData().clips?.[String(clipIndex(6, 0))] as { steps: unknown[] }).steps).toEqual([{ step: 2, midi: 69 }]);
    maschineAct({ kind: 'emptyClip', lane: 0, slot: 3 });
    expect((clipData().clips?.[String(clipIndex(3, 0))] as { steps: unknown[] }).steps).toEqual([]);
  });
});

describe('maschineWorld', () => {
  it("reads lane 1's module, clips, playing clip and key", () => {
    const w = maschineWorld();
    const lane = w.lanes[0];
    expect(w.lanes).toHaveLength(8);
    expect(lane.modules.map((m) => m.id)).toEqual([VCO]);
    // the Push card's eight first, then the rest of the face ranking
    const controls = lane.modules[0].controls.map((c) => c.paramId);
    expect(controls.slice(0, 8)).toEqual([...PUSH_CARD_CONTROLS.tidyVco!]);
    expect(controls.length).toBeGreaterThan(8);
    expect(new Set(controls).size).toBe(controls.length);
    expect(lane.clips[0]).toBe('loaded');
    expect(lane.clips[3]).toBe('playing');
    expect(lane.clips[1]).toBe('empty');
    expect(lane.playing).toBe(3);
    // the key comes from the playing clip: A minor
    expect(lane.keyRoot).toBe(9);
    expect(lane.keyScale).toEqual([0, 2, 3, 5, 7, 8, 10]);
    expect(lane.step).toMatchObject({ slot: 3, notes: [{ step: 2, midi: 69 }], playhead: null });
    expect(w.lanes[1].modules).toEqual([]);
  });

  it('reads scenes, looks and the transport', () => {
    const w = maschineWorld();
    expect(w.scenes[0]).toBe(true);
    expect(w.scenes[3]).toBe(true);
    expect(w.scenes[1]).toBe(false);
    expect(w.scenePlaying).toBe(3);
    expect(w.looks[2]).toBe(true);
    expect(w.looks[0]).toBe(false);
    expect(w.running).toBe(false);
  });

  it('a scene is what the app launches: a lit scene launches, a dark one does not, a look alone counts', () => {
    const w = maschineWorld();
    // slot 2 holds only a video look: the app launches it, so it is a scene
    expect(w.scenes[2]).toBe(true);
    for (let slot = 0; slot < 16; slot++) {
      const before = clipData().sceneLaunch?.n ?? 0;
      maschineAct({ kind: 'launchScene', slot, immediate: false });
      const launched = (clipData().sceneLaunch?.n ?? 0) > before;
      expect(launched, `scene ${slot + 1}`).toBe(w.scenes[slot]);
    }
  });

  it('a look-only scene plays and waits through its look; a look left from a stopped scene does not', () => {
    const d = clipData();
    d.playing = new Array(8).fill(null);
    d.videoPlaying = 2;
    expect(maschineWorld().scenePlaying).toBe(2);
    d.videoPlaying = 0; // slot 0 has a clip: its lanes say whether it plays
    expect(maschineWorld().scenePlaying).toBeNull();
    d.queued = new Array(8).fill('stop');
    d.videoQueued = 2;
    expect(maschineWorld().sceneQueued).toBe(2);
    d.playing = [3, null, null, null, null, null, null, null];
    d.videoPlaying = 2;
    expect(maschineWorld().scenePlaying).toBe(3);
  });

  it('lists the video area by position, DOOM included (owner, 2026-12-23: "yes to doom")', () => {
    const b = videoAreaBand(columnPitch());
    makeNode('mw-shapes-2', 'shapes', 'video', { position: { x: b.x0 + 10, y: b.y0 + 300 } });
    makeNode('mw-shapes', 'shapes', 'video', { position: { x: b.x0 + 10, y: b.y0 + 10 } });
    makeNode('mw-doom', 'doom', 'video', { position: { x: b.x0 + 300, y: b.y0 + 10 } });
    expect(maschineWorld().videoModules.map((m) => m.id)).toEqual(['mw-shapes', 'mw-doom', 'mw-shapes-2']);
  });
});

describe('a fresh rack: its clock has no stored params (Canvas spawns pinned-timelorde with `params: {}`)', () => {
  beforeEach(() => makeNode(TL, 'timelorde', 'audio'));

  it('a clock that never had `running` written runs as its definition says', () => {
    expect(patch.nodes[TL]!.params.running, 'nothing is stored').toBeUndefined();
    const def = (id: string) => timelordeDef.params.find((p) => p.id === id)!.defaultValue;
    expect(maschineWorld().running).toBe(def('running') >= 0.5);
    expect(maschineWorld().running, 'the clock is turning').toBe(true);
    expect(maschineWorld().bpm).toBe(def('bpm'));
  });

  it('the first note of a take does not start a clock that is already running', () => {
    maschineAct({ kind: 'recStart', lane: 1, slot: 0, overdub: false });
    maschineAct({ kind: 'note', lane: 1, midi: 60, velocity: 90, on: true });
    expect(maschineWorld().record?.phase).toBe('recording');
    expect(patch.nodes[TL]!.params.running, 'no transport write').toBeUndefined();
    maschineAct({ kind: 'recStop' });
  });

  it('controls: a stored 0 is stopped, and no clock at all is not running', () => {
    patch.nodes[TL]!.params.running = 0;
    expect(maschineWorld().running).toBe(false);
    delete patch.nodes[TL];
    expect(maschineWorld().running).toBe(false);
    expect(maschineWorld().bpm).toBeNull();
  });
});

describe('video mode: the main output is output 1', () => {
  const OUT1 = deviceSlotForName('output1')!.id;
  afterEach(() => {
    for (const s of DEVICE_SLOTS) if (patch.nodes[s.id]) delete patch.nodes[s.id];
    if (patch.nodes['a-video-out']) delete patch.nodes['a-video-out'];
  });
  const outputs = () =>
    maschineWorld().videoModules.map((m) => m.id).filter((id) => patch.nodes[id]?.type === 'videoOut');

  it('in a rack with every device slot, as every rack has, it is output 1 and the only output', () => {
    for (const s of DEVICE_SLOTS) {
      makeNode(s.id, s.type, s.domain, { position: s.kind === 'output' ? outputSlotPosition(s) : undefined });
    }
    expect(outputs()).toEqual([OUT1]);
    expect(maschineWorld().videoModules[0]!.id, 'and it comes first').toBe(OUT1);
  });

  it('a video out the player added does not take its place, and stands in only when there is no output 1', () => {
    makeNode('a-video-out', 'videoOut', 'video');
    expect(outputs()).toEqual(['a-video-out']);
    makeNode(OUT1, 'videoOut', 'video');
    expect(outputs()).toEqual([OUT1]);
  });
});

describe('a rack with two clip players', () => {
  // The rack's own clip player drives the lanes; the other was added first and
  // sorts first, so any "first one found" rule picks the wrong one.
  afterEach(() => {
    if (patch.nodes[PINNED_CLIP_ID]) delete patch.nodes[PINNED_CLIP_ID];
    drainAudition(PINNED_CLIP_ID);
  });

  it('reads and drives the pinned one, which the lanes are wired to', () => {
    makeNode(PINNED_CLIP_ID, 'clipplayer', 'audio', {
      data: { clips: { [String(clipIndex(7, 0))]: defaultNoteClip() }, pinned: true },
    });
    expect(maschineWorld().lanes[0]!.clips[7]).toBe('loaded');
    expect(maschineWorld().lanes[0]!.clips[3], "the other player's clip").toBe('empty');
    maschineAct({ kind: 'queueLane', lane: 0, slot: 7, immediate: false });
    expect((patch.nodes[PINNED_CLIP_ID]!.data as ClipPlayerData).queued?.[0]).toBe(7);
    expect(clipData().queued?.[0] ?? null).toBeNull();
    maschineAct({ kind: 'note', lane: 0, midi: 60, velocity: 90, on: true });
    expect(drainAudition(PINNED_CLIP_ID)).toHaveLength(1);
    expect(drainAudition(CLIP)).toHaveLength(0);
  });
});

describe('maschineAct', () => {
  it('queues a lane at the loop end, or now', () => {
    maschineAct({ kind: 'queueLane', lane: 0, slot: 0, immediate: false });
    expect(clipData().queued?.[0]).toBe(0);
    expect(clipData().queuedImmediate?.[0] ?? false).toBe(false);
    maschineAct({ kind: 'queueLane', lane: 0, slot: 'stop', immediate: true });
    expect(clipData().queued?.[0]).toBe('stop');
    expect(clipData().queuedImmediate?.[0]).toBe(true);
  });

  it('never makes a clip on an empty pad (the card does; the Maschine must not)', () => {
    maschineAct({ kind: 'queueLane', lane: 0, slot: 'stop', immediate: false });
    expect(clipData().clips?.[String(clipIndex(1, 0))]).toBeUndefined();
  });

  it('stops every lane', () => {
    maschineAct({ kind: 'stopAll' });
    expect(clipData().queued).toEqual(new Array(8).fill('stop'));
  });

  it('says a stop-all is waiting while every playing lane waits to stop, and not once it is over', () => {
    clipData().playing = [3, 3, null, null, null, null, null, null];
    expect(maschineWorld().stopping).toBe(false);
    maschineAct({ kind: 'queueLane', lane: 0, slot: 'stop', immediate: false });
    expect(maschineWorld().stopping, 'one lane plays on').toBe(false);
    maschineAct({ kind: 'stopAll' });
    expect(maschineWorld()).toMatchObject({ stopping: true, scenePlaying: 3 });
    clipData().playing = new Array(8).fill(null);
    expect(maschineWorld().stopping).toBe(false);
  });

  it('runs and stops the transport', () => {
    maschineAct({ kind: 'transport', running: true });
    expect(patch.nodes[TL]!.params.running).toBe(1);
    expect(maschineWorld().running).toBe(true);
    maschineAct({ kind: 'transport', running: false });
    expect(patch.nodes[TL]!.params.running).toBe(0);
  });

  it('Cmd-Z on the screen takes back a clip made here or a new tempo, never play or a launch', () => {
    const made = String(clipIndex(5, 0));
    maschineAct({ kind: 'tempo', bpm: 141 });
    maschineAct({ kind: 'newClip', lane: 0, slot: 5 });
    maschineAct({ kind: 'transport', running: true });
    maschineAct({ kind: 'queueLane', lane: 0, slot: 0, immediate: true });
    expect(undoLatestEdit()).toBe(true);
    expect(clipData().clips?.[made]).toBeUndefined();
    expect(undoLatestEdit()).toBe(true);
    expect(patch.nodes[TL]!.params.bpm).toBeUndefined();
    expect(patch.nodes[TL]!.params.running, 'still playing').toBe(1);
    expect(clipData().queued?.[0]).toBe(0);
  });

  it('plays a note on the lane through the clip player', () => {
    maschineAct({ kind: 'note', lane: 2, midi: 60, velocity: 90, on: true });
    maschineAct({ kind: 'note', lane: 2, midi: 60, velocity: 0, on: false });
    expect(drainAudition(CLIP)).toEqual([
      { lane: 2, midi: 60, velocity: 90, on: true },
      { lane: 2, midi: 60, velocity: 0, on: false },
    ]);
  });

  it('toggles a step note in the clip', () => {
    maschineAct({ kind: 'toggleStep', lane: 0, slot: 3, step: 5, midi: 64 });
    const clip = clipData().clips?.[String(clipIndex(3, 0))] as { steps: Array<{ step: number; midi: number }> };
    expect(clip.steps.some((n) => n.step === 5 && n.midi === 64)).toBe(true);
    maschineAct({ kind: 'toggleStep', lane: 0, slot: 3, step: 5, midi: 64 });
    const again = clipData().clips?.[String(clipIndex(3, 0))] as { steps: Array<{ step: number; midi: number }> };
    expect(again.steps.some((n) => n.step === 5 && n.midi === 64)).toBe(false);
  });
});

// ── the review the owner accepted on 2026-12-24 ──

describe('maschineAct and maschineWorld: the printed buttons', () => {
  const at = (slot: number) => clipData().clips?.[String(clipIndex(slot, 0))] as {
    steps: Array<{ step: number; midi: number; velocity?: number; lengthSteps?: number; prob?: number }>;
    lengthSteps: number;
  };
  const setNotes = (slot: number, steps: unknown[], lengthSteps = 16) => {
    clipData().clips![String(clipIndex(slot, 0))] = { ...defaultNoteClip(), lengthSteps, steps } as never;
  };

  it('step velocity and length: knobs 7 and 8 on a held step, attributes kept, never past the clip end', () => {
    setNotes(3, [{ step: 2, midi: 69, velocity: 100, prob: 0.5 }]);
    maschineAct({ kind: 'stepSetting', lane: 0, slot: 3, steps: [2], midi: 69, setting: 'velocity', delta: 3 });
    expect(at(3).steps[0]).toMatchObject({ step: 2, velocity: 106, prob: 0.5 });
    maschineAct({ kind: 'stepSetting', lane: 0, slot: 3, steps: [2], midi: 69, setting: 'velocity', delta: 50 });
    expect(at(3).steps[0]!.velocity).toBe(127);
    maschineAct({ kind: 'stepSetting', lane: 0, slot: 3, steps: [2], midi: 69, setting: 'length', delta: 1 });
    expect(at(3).steps).toEqual([expect.objectContaining({ step: 2, lengthSteps: 2, velocity: 127, prob: 0.5 })]);
    maschineAct({ kind: 'stepSetting', lane: 0, slot: 3, steps: [2], midi: 69, setting: 'length', delta: -1 });
    expect(at(3).steps).toEqual([expect.objectContaining({ step: 2, lengthSteps: 1 })]);
    maschineAct({ kind: 'stepSetting', lane: 0, slot: 3, steps: [2], midi: 69, setting: 'length', delta: -1 });
    expect(at(3).steps[0]!.lengthSteps).toBe(1); // at least one step
    setNotes(3, [{ step: 15, midi: 69 }]);
    maschineAct({ kind: 'stepSetting', lane: 0, slot: 3, steps: [15], midi: 69, setting: 'length', delta: 1 });
    expect(at(3).steps[0]!.lengthSteps ?? 1).toBe(1); // the clip ends there
    // the world shows them
    setNotes(3, [{ step: 2, midi: 69, velocity: 90, lengthSteps: 3 }]);
    expect(maschineWorld().lanes[0]!.step?.notes[0]).toMatchObject({ velocity: 90, length: 3 });
  });

  it('nudge moves every note a step, wrapping at the end; a long note is cut at the clip end', () => {
    setNotes(3, [{ step: 0, midi: 60 }, { step: 15, midi: 62 }, { step: 13, midi: 64, lengthSteps: 2 }]);
    maschineAct({ kind: 'nudgeNotes', lane: 0, slot: 3, delta: 1 });
    expect(at(3).steps.map((n) => [n.step, n.lengthSteps ?? 1])).toEqual([[1, 1], [0, 1], [14, 2]]);
    maschineAct({ kind: 'nudgeNotes', lane: 0, slot: 3, delta: 1 });
    expect(at(3).steps.map((n) => [n.step, n.lengthSteps ?? 1])).toEqual([[2, 1], [1, 1], [15, 1]]);
    maschineAct({ kind: 'nudgeNotes', lane: 0, slot: 3, delta: -1 });
    expect(at(3).steps.map((n) => n.step)).toEqual([1, 0, 14]);
  });

  it('clear auto deletes the clip’s automation and keeps its notes', () => {
    clipData().auto = { [String(clipIndex(3, 0))]: { points: [] } as never };
    maschineAct({ kind: 'clearAuto', lane: 0, slot: 3 });
    expect(clipData().auto?.[String(clipIndex(3, 0))]).toBeUndefined();
    expect(at(3).steps).toEqual([{ step: 2, midi: 69 }]);
  });

  it('undo and redo are the clip player’s own, and the world says when there is something to undo', () => {
    expect(maschineWorld().canUndo).toBe(false);
    maschineAct({ kind: 'toggleStep', lane: 0, slot: 3, step: 5, midi: 64 });
    expect(maschineWorld().canUndo).toBe(true);
    maschineAct({ kind: 'undo' });
    expect(at(3).steps).toEqual([{ step: 2, midi: 69 }]);
    expect(maschineWorld().canRedo).toBe(true);
    maschineAct({ kind: 'redo' });
    expect(at(3).steps.some((n) => n.step === 5)).toBe(true);
  });

  it('mute and solo reach the mixer, tempo and restart the clock and the clip player', () => {
    makeNode('pinned-mixmstrs', 'mixmstrs', 'audio');
    maschineAct({ kind: 'muteLane', lane: 1 });
    expect(maschineWorld().lanes.map((l) => l.muted)).toEqual([false, true, false, false, false, false, false, false]);
    maschineAct({ kind: 'soloLane', lane: 4 });
    expect(maschineWorld().lanes.map((l) => l.soloed)).toEqual([false, false, false, false, true, false, false, false]);
    maschineAct({ kind: 'soloLane', lane: null });
    expect(maschineWorld().lanes.some((l) => l.soloed)).toBe(false);
    expect(clipData().muted, 'the clip player is not touched').toBeUndefined();
    delete patch.nodes['pinned-mixmstrs'];
    expect(maschineWorld().bpm).toBe(120); // TIMELORDE's default
    maschineAct({ kind: 'tempo', bpm: 97.5 });
    flushGraphCcCommits();
    expect(patch.nodes[TL]!.params.bpm).toBe(97.5);
    expect(maschineWorld().bpm).toBe(97.5);
    const nonce = clipData().resetNonce ?? 0;
    maschineAct({ kind: 'restart' });
    expect(clipData().resetNonce).toBe(nonce + 1);
  });

  it('the clipboard says what is on it and where it came from; a lane’s volume is its mixer channel', () => {
    maschineAct({ kind: 'copyClip', lane: 0, slot: 3 });
    expect(maschineWorld().clipboard).toEqual({ lane: 0, slot: 3, steps: 16, notes: 1, audio: false });
    expect(maschineWorld().lanes[2]!.volume).toBeNull(); // no mixer here
    makeNode('pinned-mixmstrs', 'mixmstrs', 'audio');
    try {
      expect(maschineWorld().lanes[2]!.volume).toEqual({ moduleId: 'pinned-mixmstrs', paramId: 'ch3_volume' });
    } finally {
      delete patch.nodes['pinned-mixmstrs'];
    }
  });

  it('an armed take moves to another lane; the empty clip it waited in goes, a clip with notes stays', () => {
    maschineAct({ kind: 'recStart', lane: 0, slot: 5, overdub: false });
    expect(clipData().clips?.[String(clipIndex(5, 0))]).toBeDefined();
    maschineAct({ kind: 'recMove', lane: 2, slot: 0 });
    expect(clipData().clips?.[String(clipIndex(5, 0))]).toBeUndefined();
    expect(clipData().noteRec).toMatchObject({ lane: 2, slot: 0, armed: true, overdub: false });
    expect(maschineWorld().record).toMatchObject({ lane: 2, slot: 0, phase: 'armed' });
    maschineAct({ kind: 'recStop' });
  });
});

// Record mode's rack side (owner, 2026-12-23), against the REAL patch store:
// what a take writes, when it starts, and when it stops by itself.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '$lib/audio/modules';
import '$lib/video/modules';
import { patch } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import { clipIndex, defaultNoteClip, readNoteRec, type ClipPlayerData, type NoteClipRecord } from '$lib/audio/modules/clip-types';
import { drainAudition } from '$lib/audio/modules/clip-audition';
import { setLanePlayhead, clearPlayheads } from '$lib/audio/modules/clip-playhead';
import { maschineAct, maschineRecordService, maschineRecordStop, maschineWorld } from './maschine-world';
import { setLanePhase, clearLanePhases } from '$lib/audio/modules/clip-lane-phase';
import { recordKeyLabel } from './maschine-record';

const CLIP = 'mr-clipplayer';
const TL = 'mr-timelorde';
const IDS = [CLIP, TL];

function makeNode(id: string, type: string, over: { params?: Record<string, number>; data?: Record<string, unknown> } = {}) {
  patch.nodes[id] = {
    id,
    type,
    domain: 'audio',
    position: { x: 0, y: 0 },
    params: over.params ?? {},
    data: over.data ?? {},
  } as unknown as ModuleNode;
}

const data = () => patch.nodes[CLIP]!.data as ClipPlayerData;
const clipAt = (slot: number, lane = 0) => data().clips?.[String(clipIndex(slot, lane))] as NoteClipRecord | undefined;
const running = () => patch.nodes[TL]!.params.running;

/** The lane's playhead moves to `step` and a refresh tick runs. */
function tick(step: number, lane = 0) {
  setLanePlayhead(CLIP, lane, step);
  maschineRecordService();
}

beforeEach(() => {
  // Lane 1 plays an A minor clip in slot 1; slot 0 is taken, so a take goes in slot 2.
  const melody = { ...defaultNoteClip(), root: 57, scale: 'minor' as const, steps: [{ step: 2, midi: 69 }] };
  makeNode(CLIP, 'clipplayer', {
    data: {
      clips: { [String(clipIndex(0, 0))]: defaultNoteClip(), [String(clipIndex(1, 0))]: melody },
      playing: [1, null, null, null, null, null, null, null],
    },
  });
  makeNode(TL, 'timelorde', { params: { running: 0 } });
});

afterEach(() => {
  maschineRecordStop();
  clearPlayheads(CLIP);
  clearLanePhases(CLIP);
  drainAudition(CLIP);
  for (const id of IDS) if (patch.nodes[id]) delete patch.nodes[id];
});

describe('a take with the transport stopped', () => {
  it('arms a new 16-step clip in the lane key, and waits for a note', () => {
    maschineAct({ kind: 'recStart', lane: 0, slot: 2, overdub: false });
    const clip = clipAt(2)!;
    expect(clip.lengthSteps).toBe(16);
    expect(clip.steps).toEqual([]);
    expect([clip.root, clip.scale]).toEqual([57, 'minor']);
    expect(readNoteRec(data())).toEqual({ lane: 0, slot: 2, armed: true, recording: false, overdub: false });
    expect(data().playing?.[0]).toBe(1); // nothing moves until a note
    expect(running()).toBe(0);
    const rec = maschineWorld().record!;
    expect(rec).toMatchObject({ lane: 0, slot: 2, phase: 'armed', length: 16, keyLabel: 'A min', step: null });
  });

  it('the first note starts the transport from the top and lands on step 1, with its velocity', () => {
    maschineAct({ kind: 'recStart', lane: 0, slot: 2, overdub: false });
    maschineAct({ kind: 'note', lane: 0, midi: 62, velocity: 37, on: true });
    expect(running()).toBe(1);
    expect(data().playing?.[0]).toBe(2);
    expect(readNoteRec(data())).toMatchObject({ armed: false, recording: true });
    expect(clipAt(2)!.steps).toEqual([{ step: 0, midi: 62, velocity: 37, lengthSteps: 1 }]);
    // the note is heard too
    expect(drainAudition(CLIP)).toEqual([{ lane: 0, midi: 62, velocity: 37, on: true }]);
    expect(maschineWorld().record?.phase).toBe('recording');
  });

  it('plays through the clip once and then stops recording', () => {
    maschineAct({ kind: 'recStart', lane: 0, slot: 2, overdub: false });
    maschineAct({ kind: 'note', lane: 0, midi: 62, velocity: 90, on: true });
    for (let s = 0; s <= 5; s++) tick(s);
    maschineAct({ kind: 'note', lane: 0, midi: 65, velocity: 90, on: true });
    for (let s = 6; s < 16; s++) tick(s);
    expect(readNoteRec(data())?.recording, 'still recording on the last step').toBe(true);
    tick(0); // the wrap: one whole pass
    expect(readNoteRec(data())).toBeNull();
    expect(maschineWorld().record).toBeNull();
    // the clip keeps playing, with what was played
    expect(data().playing?.[0]).toBe(2);
    expect(clipAt(2)!.steps.map((n) => [n.step, n.midi])).toEqual([[0, 62], [5, 65]]);
  });
});

describe('a take with the transport running (owner, 2026-12-26: REC must not cut the lane)', () => {
  const oldPhase = () =>
    setLanePhase(CLIP, 0, { anchorStep: 5, anchorTime: 0, laneDur: 1000, lengthSteps: 16, ctxTime: 0, perfNow: performance.now() });

  it('the lane plays on until the first note; the new clip then takes over from its top', () => {
    patch.nodes[TL]!.params.running = 1;
    tick(5);
    oldPhase();
    maschineAct({ kind: 'recStart', lane: 0, slot: 2, overdub: false });
    expect(data().playing?.[0], 'still the melody').toBe(1);
    expect(data().queued?.[0] ?? null).toBeNull();
    tick(6);
    expect(maschineWorld().record).toMatchObject({ phase: 'armed', step: null });
    // a chord: every note of it lands on step 1, not on the melody's step
    for (const midi of [60, 64, 67]) maschineAct({ kind: 'note', lane: 0, midi, velocity: 100, on: true });
    expect(data().playing?.[0]).toBe(2);
    expect(clipAt(2)!.steps.map((n) => [n.step, n.midi])).toEqual([[0, 60], [0, 64], [0, 67]]);
    // one pass from there, then it stops and the clip plays on
    for (let s = 0; s < 16; s++) tick(s);
    expect(readNoteRec(data())?.recording).toBe(true);
    tick(0);
    expect(readNoteRec(data())).toBeNull();
    expect(data().playing?.[0]).toBe(2);
  });

  it('REC again before a note: the lane never left its clip, the empty one is gone, and undo does not bring it back', () => {
    patch.nodes[TL]!.params.running = 1;
    maschineAct({ kind: 'recStart', lane: 0, slot: 2, overdub: false });
    expect(clipAt(2)).toBeDefined();
    maschineAct({ kind: 'recStop' });
    expect(clipAt(2)).toBeUndefined();
    expect([data().playing?.[0], data().queued?.[0] ?? null]).toEqual([1, null]);
    maschineAct({ kind: 'undo' });
    expect(clipAt(2)).toBeUndefined();
  });

  it('a take whose clip is deleted is over: a note plays and the lane stays where it is', () => {
    patch.nodes[TL]!.params.running = 1;
    maschineAct({ kind: 'recStart', lane: 0, slot: 2, overdub: false });
    delete data().clips![String(clipIndex(2, 0))];
    maschineAct({ kind: 'note', lane: 0, midi: 60, velocity: 100, on: true });
    expect(data().playing?.[0]).toBe(1);
    expect(readNoteRec(data())).toBeNull();
  });
});

describe('a take in slot 9 or later', () => {
  // The record state used to be clamped to slot 8, so the take read back as
  // somebody else's and was dropped on its first tick.
  it.each([8, 15, 63])('slot index %i: armed, the lane plays on, first note on step 1, one pass, then it plays', (slot) => {
    patch.nodes[TL]!.params.running = 1;
    tick(5);
    maschineAct({ kind: 'recStart', lane: 0, slot, overdub: false });
    expect(readNoteRec(data())).toEqual({ lane: 0, slot, armed: true, recording: false, overdub: false });
    expect(data().playing?.[0], 'the lane is not cut').toBe(1);
    maschineRecordService();
    expect(maschineWorld().record).toMatchObject({ slot, phase: 'armed' });
    maschineAct({ kind: 'note', lane: 0, midi: 62, velocity: 90, on: true });
    expect(data().playing?.[0]).toBe(slot);
    for (let s = 0; s < 16; s++) tick(s);
    expect(readNoteRec(data())?.recording).toBe(true);
    tick(0);
    expect(readNoteRec(data())).toBeNull();
    expect(clipAt(slot)!.steps.map((n) => [n.step, n.midi])).toEqual([[0, 62]]);
    expect(data().playing?.[0]).toBe(slot);
  });

  it('overdubs there, and an empty take leaves no clip', () => {
    maschineAct({ kind: 'recStart', lane: 0, slot: 8, overdub: true });
    expect(readNoteRec(data())).toMatchObject({ slot: 8, armed: true, overdub: true });
    maschineAct({ kind: 'recStop' });
    expect(clipAt(8)).toBeUndefined();
    expect(data().playing?.[0]).toBe(1);
  });
});

describe('overdub', () => {
  it('a SHIFT tap makes the take loop; another tap stops it at the loop end', () => {
    maschineAct({ kind: 'recStart', lane: 0, slot: 2, overdub: false });
    maschineAct({ kind: 'note', lane: 0, midi: 62, velocity: 90, on: true });
    maschineAct({ kind: 'recOverdub' });
    expect(readNoteRec(data())?.overdub).toBe(true);
    for (let loop = 0; loop < 3; loop++) for (let s = 0; s < 16; s++) tick(s);
    expect(maschineWorld().record?.phase).toBe('overdubbing');
    tick(3);
    maschineAct({ kind: 'recOverdub' });
    expect(readNoteRec(data())).toMatchObject({ overdub: false, recording: true });
    for (let s = 4; s < 16; s++) tick(s);
    expect(readNoteRec(data())?.recording).toBe(true);
    tick(0);
    expect(readNoteRec(data())).toBeNull();
  });

  it('can be switched on before the first note too', () => {
    maschineAct({ kind: 'recStart', lane: 0, slot: 2, overdub: false });
    maschineAct({ kind: 'recOverdub' });
    expect(readNoteRec(data())).toMatchObject({ armed: true, overdub: true });
  });
});

describe('the take settings and the end', () => {
  it('Division, Length, Key and x2 change the clip being recorded', () => {
    maschineAct({ kind: 'recStart', lane: 0, slot: 2, overdub: false });
    maschineAct({ kind: 'recSetting', setting: 'div', delta: 1 });
    expect(clipAt(2)!.div).toBe(4);
    expect(maschineWorld().record?.divLabel).toBe('2x');
    maschineAct({ kind: 'recSetting', setting: 'length', delta: -4 });
    expect(clipAt(2)!.lengthSteps).toBe(12);
    maschineAct({ kind: 'recSetting', setting: 'key', delta: 2 });
    expect(maschineWorld().record?.keyLabel).toBe('B min');
    maschineAct({ kind: 'recSetting', setting: 'double', delta: -1 });
    expect(clipAt(2)!.lengthSteps).toBe(24);
    maschineAct({ kind: 'recSetting', setting: 'halve', delta: 1 });
    maschineAct({ kind: 'recSetting', setting: 'halve', delta: 1 });
    expect(clipAt(2)!.lengthSteps).toBe(6);
  });

  it('recStop ends the take at once and keeps a clip with notes in it', () => {
    maschineAct({ kind: 'recStart', lane: 0, slot: 2, overdub: false });
    maschineAct({ kind: 'note', lane: 0, midi: 62, velocity: 90, on: true });
    maschineAct({ kind: 'recStop' });
    expect(readNoteRec(data())).toBeNull();
    expect(clipAt(2)).toBeDefined();
  });

  it('a take something else ended is let go', () => {
    maschineAct({ kind: 'recStart', lane: 0, slot: 2, overdub: false });
    (patch.nodes[CLIP]!.data as ClipPlayerData).noteRec = null;
    expect(maschineWorld().record).toBeNull();
    maschineAct({ kind: 'note', lane: 0, midi: 62, velocity: 90, on: true });
    expect(clipAt(2)!.steps).toEqual([]);
    expect(running()).toBe(0);
  });

  it('never records over a clip that is there', () => {
    maschineAct({ kind: 'recStart', lane: 0, slot: 1, overdub: false });
    expect(readNoteRec(data())).toBeNull();
    expect(clipAt(1)!.steps).toEqual([{ step: 2, midi: 69 }]);
  });

  it('names the key the way the screen shows it', () => {
    expect(recordKeyLabel({ root: 48, scale: 'major' })).toBe('C maj');
    expect(recordKeyLabel({ root: 54, scale: 'minor' })).toBe('F# min');
    expect(recordKeyLabel({ root: 50, scale: undefined })).toBe('D');
  });
});

describe('STEP chance and every', () => {
  it('nudges the note chance 5% a detent from what it plays at, and how often it plays', () => {
    maschineAct({ kind: 'stepSetting', lane: 0, slot: 1, steps: [2], midi: 69, setting: 'chance', delta: -3 });
    expect(clipAt(1)!.steps[0]!.prob).toBeCloseTo(0.85, 10);
    maschineAct({ kind: 'stepSetting', lane: 0, slot: 1, steps: [2], midi: 69, setting: 'every', delta: 1 });
    maschineAct({ kind: 'stepSetting', lane: 0, slot: 1, steps: [2], midi: 69, setting: 'every', delta: 5 });
    expect(clipAt(1)!.steps[0]!.playEvery).toBe(3);
    const note = maschineWorld().lanes[0]!.step!.notes[0]!;
    expect(note).toMatchObject({ step: 2, midi: 69, ownChance: true, every: 3 });
    expect(note.chance).toBeCloseTo(0.85, 10);
    // a step without that note is left alone
    maschineAct({ kind: 'stepSetting', lane: 0, slot: 1, steps: [7], midi: 69, setting: 'chance', delta: -1 });
    expect(clipAt(1)!.steps).toHaveLength(1);
  });
});

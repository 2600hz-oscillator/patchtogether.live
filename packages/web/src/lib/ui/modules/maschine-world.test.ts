// The rack as the Maschine's modes read it, and the actions they take, against
// the REAL patch store and module registries.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '$lib/audio/modules';
import '$lib/video/modules';
import { patch } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import { columnPitch, videoAreaBand } from '$lib/graph/channel-columns';
import { clipIndex, defaultNoteClip, type ClipPlayerData } from '$lib/audio/modules/clip-types';
import { drainAudition } from '$lib/audio/modules/clip-audition';
import { PUSH_CARD_CONTROLS } from '$lib/control/push2/push-card-config';
import { __test_resetClipboard } from '$lib/audio/modules/clip-clipboard';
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

  it('runs and stops the transport', () => {
    maschineAct({ kind: 'transport', running: true });
    expect(patch.nodes[TL]!.params.running).toBe(1);
    expect(maschineWorld().running).toBe(true);
    maschineAct({ kind: 'transport', running: false });
    expect(patch.nodes[TL]!.params.running).toBe(0);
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

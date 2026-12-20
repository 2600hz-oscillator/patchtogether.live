// VIDEO LOOKS against the real store: which modules a save takes, save /
// recall / copy / paste / clear, what can be undone, and what a cell shows.
//
// Real `patch` + `ydoc` (the app's singletons), never a mock.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { patch, ydoc, undoManager } from './store';
import type { ModuleNode } from './types';
import type { ClipPlayerData } from '$lib/audio/modules/clip-types';
import { applyVideoLaunchWrite, readVideoApplied, readVideoPlaying, readVideoQueued } from '$lib/audio/modules/clip-video';
import { registerVideoModule, type VideoModuleDef } from '$lib/video/module-registry';
import { __test_resetClipUndo, clipCanUndo, clipUndo } from '$lib/control/clip-undo';
import { COLUMN_BASELINE_Y, VIDEO_AREA_HEIGHT, columnPitch, videoAreaBand } from './channel-columns';
import { VIDEO_LOOK_POOL_MIN_CHARS, plainClone, type VideoLook } from './video-looks';
import {
  VIDEO_LOOK_RECALL_ORIGIN,
  clearVideoLook,
  copyVideoLook,
  pasteVideoLook,
  recallVideoLook,
  saveVideoLook,
  setVideoLookPositionSource,
  videoAreaModuleIds,
  videoCellView,
  videoLookModuleIds,
} from './video-looks-store';

const CLIP = 'looks-clip';
const IN_Y = COLUMN_BASELINE_Y + 200; // inside the purple band
const PICTURE = 'IMG'.repeat(VIDEO_LOOK_POOL_MIN_CHARS);
const PICTURE_2 = 'JPG'.repeat(VIDEO_LOOK_POOL_MIN_CHARS);

// A video module type with declared knob defaults, so the capture can be seen
// to fill in a knob the store never wrote.
const FX_TYPE = 'looksTestFx';
registerVideoModule({
  type: FX_TYPE,
  domain: 'video',
  label: 'looks test fx',
  category: 'test',
  inputs: [],
  outputs: [],
  params: [
    { id: 'amount', label: 'Amount', defaultValue: 0.5, min: 0, max: 1, curve: 'linear' },
    { id: 'untouched', label: 'Untouched', defaultValue: 0.25, min: 0, max: 1, curve: 'linear' },
  ],
  factory: (() => {
    throw new Error('factory must not run in a store test');
  }) as unknown as VideoModuleDef['factory'],
} as VideoModuleDef);

function put(id: string, type: string, pos: { x: number; y: number }, extra: Partial<ModuleNode> = {}): void {
  patch.nodes[id] = { id, type, domain: 'video', position: pos, params: {}, ...extra } as unknown as ModuleNode;
}

function clip(): ClipPlayerData {
  return patch.nodes[CLIP]!.data as ClipPlayerData;
}

function look(slot: number): VideoLook {
  return plainClone(clip().videoLooks![String(slot)]) as VideoLook;
}

const OWN = [
  'looks-fx', 'looks-pb', 'looks-lfo', 'looks-out', 'looks-rec', 'looks-doom', 'looks-far', 'looks-above',
  'looks-meta', 'looks-pinned', 'looks-hidden', 'looks-cp2', CLIP,
];

beforeEach(() => {
  __test_resetClipUndo();
  setVideoLookPositionSource(null);
  ydoc.transact(() => {
    for (const id of OWN) if (patch.nodes[id]) delete patch.nodes[id];
    patch.nodes[CLIP] = {
      id: CLIP, type: 'clipplayer', domain: 'audio', position: { x: 0, y: IN_Y }, params: {},
      data: { videoLooks: {}, videoMedia: {} },
    } as unknown as ModuleNode;
    put('looks-fx', FX_TYPE, { x: 100, y: IN_Y }, { params: { amount: 0.9 }, data: { mode: 'soft', previewCollapsed: true } });
    put('looks-pb', 'picturebox', { x: 400, y: IN_Y }, { params: { gain: 1 }, data: { assets: [PICTURE, null, null] } });
    put('looks-lfo', 'lfo', { x: 700, y: IN_Y + 400 }, { domain: 'audio', params: { rate: 2 } } as Partial<ModuleNode>);
    // never captured, wherever they sit
    put('looks-out', 'videoOut', { x: 0, y: IN_Y }, { data: { detached: true } });
    put('looks-rec', 'recorderbox', { x: 50, y: IN_Y });
    put('looks-doom', 'doom', { x: 60, y: IN_Y }, { data: { anything: 1 } });
    put('looks-meta', 'controlSurface', { x: 70, y: IN_Y }, { domain: 'meta', data: { bindings: [] } } as Partial<ModuleNode>);
    // no card on the canvas → never "in the area", whatever position is stored
    put('looks-pinned', 'mixmstrs', { x: 80, y: IN_Y }, { domain: 'audio', data: { pinned: true } } as Partial<ModuleNode>);
    put('looks-hidden', 'lfo', { x: 90, y: IN_Y }, { domain: 'audio', data: { hiddenCard: true } } as Partial<ModuleNode>);
    // another clip player dropped in the area: never captured (its data is a whole launcher)
    put('looks-cp2', 'clipplayer', { x: 95, y: IN_Y }, { domain: 'audio', data: { clips: {} } } as Partial<ModuleNode>);
    // outside the band
    put('looks-far', FX_TYPE, { x: 100, y: COLUMN_BASELINE_Y + VIDEO_AREA_HEIGHT + 50 }, { params: { amount: 0.1 } });
    put('looks-above', FX_TYPE, { x: 100, y: COLUMN_BASELINE_Y - 400 }, { params: { amount: 0.1 } });
  });
});

afterEach(() => {
  setVideoLookPositionSource(null);
  ydoc.transact(() => {
    for (const id of OWN) if (patch.nodes[id]) delete patch.nodes[id];
  });
});

describe('which modules a save takes', () => {
  it('every module whose top-left corner is inside the purple band, minus the excluded types', () => {
    const ids = videoAreaModuleIds(CLIP).filter((id) => OWN.includes(id));
    expect(ids).toEqual(['looks-fx', 'looks-lfo', 'looks-pb']);
  });

  it('the band is the doubled one: a module 900px under the baseline is inside', () => {
    const b = videoAreaBand(columnPitch());
    expect(b.y1 - b.y0).toBe(1080);
    ydoc.transact(() => { patch.nodes['looks-far']!.position = { x: 100, y: COLUMN_BASELINE_Y + 900 }; });
    expect(videoAreaModuleIds(CLIP)).toContain('looks-far');
  });

  it('a module left of the band or right of it is outside', () => {
    const b = videoAreaBand(columnPitch());
    ydoc.transact(() => { patch.nodes['looks-fx']!.position = { x: b.x1 + 1, y: IN_Y }; });
    expect(videoAreaModuleIds(CLIP)).not.toContain('looks-fx');
    ydoc.transact(() => { patch.nodes['looks-fx']!.position = { x: b.x0 - 1, y: IN_Y }; });
    expect(videoAreaModuleIds(CLIP)).not.toContain('looks-fx');
  });

  it('asks the canvas where a module is on THIS screen when it can', () => {
    // The shared position says "far away"; this person's layout says "inside".
    setVideoLookPositionSource((id) => (id === 'looks-far' ? { x: 100, y: IN_Y } : null));
    expect(videoAreaModuleIds(CLIP)).toContain('looks-far');
  });

  it('DOOM is never captured, wherever it sits', () => {
    expect(videoAreaModuleIds(CLIP)).not.toContain('looks-doom');
    saveVideoLook(CLIP, 0);
    expect(Object.keys(look(0).modules)).not.toContain('looks-doom');
  });
});

describe('save video state', () => {
  it('stores the look on the slot, by module id, and it becomes the look that is on', () => {
    expect(saveVideoLook(CLIP, 2)).toEqual({ modules: 3 });
    const l = look(2);
    expect(Object.keys(l.modules).sort()).toEqual(['looks-fx', 'looks-lfo', 'looks-pb']);
    expect(l.modules['looks-fx']!.type).toBe(FX_TYPE);
    // the knob the store never wrote is captured at its declared default
    expect(l.modules['looks-fx']!.params).toEqual({ amount: 0.9, untouched: 0.25 });
    expect(l.modules['looks-fx']!.data).toEqual({ mode: 'soft' }); // previewCollapsed is view state
    expect(readVideoPlaying(clip())).toBe(2);
    expect(videoLookModuleIds(CLIP, 2).sort()).toEqual(['looks-fx', 'looks-lfo', 'looks-pb']);
  });

  it('the picture goes to the pool, once, however many scenes hold it', () => {
    for (const slot of [0, 1, 2, 3]) saveVideoLook(CLIP, slot);
    const pool = clip().videoMedia!;
    expect(Object.keys(pool)).toHaveLength(1);
    expect(Object.values(pool)[0]).toBe(PICTURE);
    expect(JSON.stringify(clip().videoLooks)).not.toContain(PICTURE);
  });

  it('refuses a slot that is not a scene, and a clip player that is not there', () => {
    expect(saveVideoLook(CLIP, 64)).toBeNull();
    expect(saveVideoLook('no-such-node', 0)).toBeNull();
  });

  it('saving again replaces the look and drops media nothing points at any more', () => {
    saveVideoLook(CLIP, 0);
    const firstId = look(0).id;
    ydoc.transact(() => { (patch.nodes['looks-pb']!.data as { assets: unknown[] }).assets = [PICTURE_2, null, null]; });
    saveVideoLook(CLIP, 0);
    expect(look(0).id).not.toBe(firstId);
    expect(Object.values(clip().videoMedia!)).toEqual([PICTURE_2]);
  });

  it('can be undone with the clip player\'s own undo', () => {
    saveVideoLook(CLIP, 0);
    ydoc.transact(() => { patch.nodes['looks-fx']!.params.amount = 0.2; });
    saveVideoLook(CLIP, 0);
    expect(look(0).modules['looks-fx']!.params.amount).toBe(0.2);
    expect(clipCanUndo(CLIP)).toBe(true);
    clipUndo(CLIP);
    // ⚠ the two saves may sit in one undo step (the manager merges edits made
    // within its capture window), so undo lands on the first look or on none.
    const after = clip().videoLooks!['0'] as VideoLook | undefined;
    if (after) expect(after.modules['looks-fx']!.params.amount).toBe(0.9);
    else expect(after).toBeUndefined();
  });
});

describe('recall', () => {
  it('right after a save nothing differs and a recall writes nothing into the modules', () => {
    // 'looks-fx' declares a knob (`untouched`) the store never wrote. The look
    // holds it at its default; the live module still has no key for it. That
    // must not read as a change, and a recall must not write it.
    saveVideoLook(CLIP, 0);
    expect(videoCellView(CLIP, 0).changed).toBe(false);
    const before = JSON.stringify(plainClone(patch.nodes['looks-fx']));
    let moduleWrites = 0;
    const onUpdate = (_u: Uint8Array, _o: unknown, _d: unknown, tr: { changed: Map<unknown, unknown> }): void => {
      moduleWrites += tr.changed.size;
    };
    ydoc.on('update', onUpdate);
    try {
      expect(recallVideoLook(CLIP, 0)).toBe(true);
    } finally {
      ydoc.off('update', onUpdate);
    }
    expect(JSON.stringify(plainClone(patch.nodes['looks-fx']))).toBe(before);
    expect(plainClone(patch.nodes['looks-fx']!.params)).toEqual({ amount: 0.9 });
    // Only the clip player's own "which look is on" record changed.
    expect(moduleWrites).toBeLessThanOrEqual(2);
  });

  it('puts every module back and marks the look as on', () => {
    saveVideoLook(CLIP, 1);
    ydoc.transact(() => {
      patch.nodes['looks-fx']!.params.amount = 0.1;
      patch.nodes['looks-fx']!.params.untouched = 0.8;
      (patch.nodes['looks-fx']!.data as Record<string, unknown>).mode = 'hard';
      (patch.nodes['looks-pb']!.data as { assets: unknown[] }).assets = [PICTURE_2, PICTURE, null];
      patch.nodes['looks-lfo']!.params.rate = 9;
      applyVideoLaunchWrite(clip(), 1, true);
      clip().videoPlaying = null;
    });
    expect(readVideoQueued(clip())).toBe(1);

    expect(recallVideoLook(CLIP, 1)).toBe(true);

    expect(plainClone(patch.nodes['looks-fx']!.params)).toEqual({ amount: 0.9, untouched: 0.25 });
    expect((patch.nodes['looks-fx']!.data as Record<string, unknown>).mode).toBe('soft');
    expect(plainClone((patch.nodes['looks-pb']!.data as { assets: unknown[] }).assets)).toEqual([PICTURE, null, null]);
    expect(patch.nodes['looks-lfo']!.params.rate).toBe(2);
    expect(readVideoPlaying(clip())).toBe(1);
    expect(readVideoQueued(clip())).toBeNull();
    expect(readVideoApplied(clip())).toEqual({ slot: 1, n: 1 });
  });

  it('does not touch view state, or a module that is not in the look', () => {
    saveVideoLook(CLIP, 0);
    ydoc.transact(() => {
      (patch.nodes['looks-fx']!.data as Record<string, unknown>).previewCollapsed = false;
      patch.nodes['looks-far']!.params.amount = 0.77;
      (patch.nodes['looks-out']!.data as Record<string, unknown>).detached = false;
    });
    recallVideoLook(CLIP, 0);
    expect((patch.nodes['looks-fx']!.data as Record<string, unknown>).previewCollapsed).toBe(false);
    expect(patch.nodes['looks-far']!.params.amount).toBe(0.77);
    expect((patch.nodes['looks-out']!.data as Record<string, unknown>).detached).toBe(false);
  });

  it('skips a module that was deleted since the save and still applies the rest', () => {
    saveVideoLook(CLIP, 0);
    ydoc.transact(() => {
      delete patch.nodes['looks-lfo'];
      patch.nodes['looks-fx']!.params.amount = 0.1;
    });
    expect(recallVideoLook(CLIP, 0)).toBe(true);
    expect(patch.nodes['looks-fx']!.params.amount).toBe(0.9);
    expect(patch.nodes['looks-lfo']).toBeUndefined();
  });

  it('an empty slot applies nothing and clears a stale queue entry', () => {
    ydoc.transact(() => { clip().videoQueued = 5; });
    expect(recallVideoLook(CLIP, 5)).toBe(false);
    expect(readVideoQueued(clip())).toBeNull();
    expect(readVideoPlaying(clip())).toBeNull();
  });

  it('runs under its own origin, in one transaction, and no undo stack records it', () => {
    saveVideoLook(CLIP, 0);
    ydoc.transact(() => { patch.nodes['looks-fx']!.params.amount = 0.1; });
    __test_resetClipUndo();
    const globalBefore = undoManager.undoStack.length;
    const origins: unknown[] = [];
    const onUpdate = (_u: Uint8Array, origin: unknown): void => { origins.push(origin); };
    ydoc.on('update', onUpdate);
    recallVideoLook(CLIP, 0);
    ydoc.off('update', onUpdate);
    expect(origins).toEqual([VIDEO_LOOK_RECALL_ORIGIN]);
    expect(undoManager.undoStack.length).toBe(globalBefore);
    expect(clipCanUndo(CLIP)).toBe(false);
  });

  it('a recall that changes nothing in the modules still marks the look as on', () => {
    saveVideoLook(CLIP, 0);
    ydoc.transact(() => { clip().videoPlaying = null; });
    expect(recallVideoLook(CLIP, 0)).toBe(true);
    expect(readVideoPlaying(clip())).toBe(0);
  });
});

describe('copy, paste, clear', () => {
  it('copy carries the look and the media it points at; an empty cell copies nothing', () => {
    saveVideoLook(CLIP, 0);
    const c = copyVideoLook(CLIP, 0)!;
    expect(Object.keys(c.look.modules)).toHaveLength(3);
    expect(Object.values(c.media)).toEqual([PICTURE]);
    expect(copyVideoLook(CLIP, 3)).toBeNull();
  });

  it('paste fills another cell with the same look under a new id, and leaves the modules alone', () => {
    saveVideoLook(CLIP, 0);
    const c = copyVideoLook(CLIP, 0)!;
    ydoc.transact(() => { patch.nodes['looks-fx']!.params.amount = 0.33; });
    expect(pasteVideoLook(CLIP, 1, c)).toBe(true);
    expect(look(1).modules).toEqual(look(0).modules);
    expect(look(1).id).not.toBe(look(0).id);
    // the modules were not touched: launching is what puts a look on screen
    expect(patch.nodes['looks-fx']!.params.amount).toBe(0.33);
    expect(readVideoPlaying(clip())).toBe(0);
  });

  it('paste still works after the source cell was cleared (the copy holds the picture)', () => {
    saveVideoLook(CLIP, 0);
    const c = copyVideoLook(CLIP, 0)!;
    clearVideoLook(CLIP, 0);
    expect(Object.keys(clip().videoMedia!)).toHaveLength(0); // pruned with the look
    pasteVideoLook(CLIP, 4, c);
    expect(Object.values(clip().videoMedia!)).toEqual([PICTURE]);
    ydoc.transact(() => { (patch.nodes['looks-pb']!.data as { assets: unknown[] }).assets = [null, null, null]; });
    recallVideoLook(CLIP, 4);
    expect(plainClone((patch.nodes['looks-pb']!.data as { assets: unknown[] }).assets)).toEqual([PICTURE, null, null]);
  });

  it('the owner\'s flow: save scene 1, copy, paste to scene 2, tweak, save again, switch between them', () => {
    saveVideoLook(CLIP, 0);
    pasteVideoLook(CLIP, 1, copyVideoLook(CLIP, 0)!);
    recallVideoLook(CLIP, 1);
    ydoc.transact(() => {
      patch.nodes['looks-fx']!.params.amount = 0.05;
      (patch.nodes['looks-pb']!.data as { assets: unknown[] }).assets = [PICTURE_2, null, null];
    });
    expect(videoCellView(CLIP, 1).changed).toBe(true);
    saveVideoLook(CLIP, 1);
    expect(videoCellView(CLIP, 1).changed).toBe(false);

    recallVideoLook(CLIP, 0);
    expect(patch.nodes['looks-fx']!.params.amount).toBe(0.9);
    expect((patch.nodes['looks-pb']!.data as { assets: unknown[] }).assets[0]).toBe(PICTURE);
    recallVideoLook(CLIP, 1);
    expect(patch.nodes['looks-fx']!.params.amount).toBe(0.05);
    expect((patch.nodes['looks-pb']!.data as { assets: unknown[] }).assets[0]).toBe(PICTURE_2);
    // two pictures, each stored once
    expect(Object.keys(clip().videoMedia!)).toHaveLength(2);
  });

  it('clear empties the cell, stops it being the look that is on, and leaves the modules alone', () => {
    saveVideoLook(CLIP, 0);
    expect(clearVideoLook(CLIP, 0)).toBe(true);
    expect(clip().videoLooks!['0']).toBeUndefined();
    expect(readVideoPlaying(clip())).toBeNull();
    expect(patch.nodes['looks-fx']!.params.amount).toBe(0.9);
    expect(clearVideoLook(CLIP, 0)).toBe(false); // nothing there any more
  });
});

describe('what a cell shows', () => {
  it('empty, has a look, waiting, on, on-and-changed, something missing', () => {
    expect(videoCellView(CLIP, 0)).toEqual({ slot: 0, state: 'empty', modules: 0, missing: 0, changed: false });
    saveVideoLook(CLIP, 0);
    expect(videoCellView(CLIP, 0)).toEqual({ slot: 0, state: 'active', modules: 3, missing: 0, changed: false });

    pasteVideoLook(CLIP, 1, copyVideoLook(CLIP, 0)!);
    expect(videoCellView(CLIP, 1).state).toBe('look');

    ydoc.transact(() => { applyVideoLaunchWrite(clip(), 1, false); });
    expect(videoCellView(CLIP, 1).state).toBe('queued');

    ydoc.transact(() => { patch.nodes['looks-fx']!.params.amount = 0.4; });
    expect(videoCellView(CLIP, 0).changed).toBe(true);
    // a look that is NOT on never shows the dot, whatever the modules hold
    expect(videoCellView(CLIP, 1).changed).toBe(false);

    ydoc.transact(() => { delete patch.nodes['looks-lfo']; });
    expect(videoCellView(CLIP, 0).missing).toBe(1);
    expect(videoCellView(CLIP, 1).missing).toBe(1);
  });

  it('folding a preview or renaming a module is not a change', () => {
    saveVideoLook(CLIP, 0);
    ydoc.transact(() => {
      const d = patch.nodes['looks-fx']!.data as Record<string, unknown>;
      d.previewCollapsed = false;
      d.name = 'renamed';
    });
    expect(videoCellView(CLIP, 0).changed).toBe(false);
  });
});

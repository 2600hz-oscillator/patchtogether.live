// Controller mappings in looks: what is captured, what a recall puts back and
// removes, what it must never touch, and that two browsers applying the same
// look at once still agree.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as Y from 'yjs';
import { syncedStore, getYjsDoc } from '@syncedstore/core';
import { patch, ydoc } from './store';
import type { ModuleNode } from './types';
import { __test_resetClipUndo } from '$lib/control/clip-undo';
import { COLUMN_BASELINE_Y } from './channel-columns';
import { plainClone, type LookNodeLike, type VideoLook, type VideoLookMaps } from './video-looks';
import { applyLookMaps, captureLookMaps, coerceLookBinding } from './video-looks-maps';
import { recallVideoLook, saveVideoLook, videoCellView, videoLookWatchIds } from './video-looks-store';

const IDS = new Set(['bd', 'tb']); // the look's modules
const has = (): boolean => true;

function electra(slots: Record<string, unknown>): LookNodeLike {
  return { id: 'el', type: 'electraControl', domain: 'meta', params: {}, data: { name: 'E1', slots } };
}
function surface(bindings: unknown[]): LookNodeLike {
  return { id: 'cs', type: 'controlSurface', domain: 'meta', params: {}, data: { bindings, locked: true } };
}

describe('capture', () => {
  it('keeps only the pointers at the look\'s modules, per controller', () => {
    const maps = captureLookMaps(
      [
        electra({
          '0': { moduleId: 'bd', paramId: 'feedback', name: 'FDBK' },
          '1': { moduleId: 'synth', paramId: 'cutoff' },
          '7': { moduleId: 'tb', paramId: 'mix', controlType: 'button' },
        }),
        surface([
          { moduleId: 'synth', paramId: 'res' },
          { moduleId: 'bd', paramId: 'zoom' },
        ]),
        { id: 'bd', type: 'backdraft', params: {} },
      ],
      IDS,
    );
    expect(maps).toEqual({
      electra: { el: { '0': { moduleId: 'bd', paramId: 'feedback', name: 'FDBK' }, '7': { moduleId: 'tb', paramId: 'mix', controlType: 'button' } } },
      surfaces: { cs: [{ moduleId: 'bd', paramId: 'zoom' }] },
    });
  });

  it('always returns an object: "recorded, and there were none" is an answer', () => {
    expect(captureLookMaps([electra({ '1': { moduleId: 'synth', paramId: 'cutoff' } })], IDS)).toEqual({});
    expect(captureLookMaps([], IDS)).toEqual({});
  });

  it('reads a pointer into its four known fields and nothing else', () => {
    expect(coerceLookBinding({ moduleId: 'a', paramId: 'b', name: '', controlType: 'knob', extra: 1 })).toEqual({ moduleId: 'a', paramId: 'b' });
    expect(coerceLookBinding({ moduleId: 'a' })).toBeNull();
    expect(coerceLookBinding(null)).toBeNull();
  });
});

describe('apply', () => {
  const SAVED: VideoLookMaps = {
    electra: { el: { '0': { moduleId: 'bd', paramId: 'feedback' }, '1': { moduleId: 'bd', paramId: 'zoom' } } },
    surfaces: { cs: [{ moduleId: 'bd', paramId: 'zoom' }] },
  };

  it('scene 2 pointed the same knobs at another module: the recall points them back', () => {
    const el = electra({
      '0': { moduleId: 'tb', paramId: 'mix' },
      '1': { moduleId: 'tb', paramId: 'speed' },
      '2': { moduleId: 'tb', paramId: 'extra' }, // made in scene 2, on a look module → removed
      '9': { moduleId: 'synth', paramId: 'cutoff' }, // not a look module → never touched
    });
    const cs = surface([
      { moduleId: 'synth', paramId: 'res' },
      { moduleId: 'tb', paramId: 'mix' },
    ]);
    expect(applyLookMaps(SAVED, [el, cs], IDS, has, { dryRun: true })).toBeGreaterThan(0);
    applyLookMaps(SAVED, [el, cs], IDS, has);
    expect(el.data!.slots).toEqual({
      '0': { moduleId: 'bd', paramId: 'feedback' },
      '1': { moduleId: 'bd', paramId: 'zoom' },
      '9': { moduleId: 'synth', paramId: 'cutoff' },
    });
    expect(cs.data!.bindings).toEqual([
      { moduleId: 'synth', paramId: 'res' },
      { moduleId: 'bd', paramId: 'zoom' },
    ]);
    // nothing but the mappings moved
    expect(el.data!.name).toBe('E1');
    expect(cs.data!.locked).toBe(true);
    // and it is now a no-op
    expect(applyLookMaps(SAVED, [el, cs], IDS, has)).toBe(0);
  });

  it('a look that recorded "no mappings" removes ones made later on its modules, and only those', () => {
    const el = electra({ '0': { moduleId: 'bd', paramId: 'feedback' }, '9': { moduleId: 'synth', paramId: 'cutoff' } });
    const cs = surface([{ moduleId: 'tb', paramId: 'mix' }, { moduleId: 'synth', paramId: 'res' }]);
    applyLookMaps({}, [el, cs], IDS, has);
    expect(el.data!.slots).toEqual({ '9': { moduleId: 'synth', paramId: 'cutoff' } });
    expect(cs.data!.bindings).toEqual([{ moduleId: 'synth', paramId: 'res' }]);
  });

  it('NEGATIVE CONTROL: a look with NO maps field leaves every mapping alone', () => {
    const el = electra({ '0': { moduleId: 'tb', paramId: 'mix' } });
    const cs = surface([{ moduleId: 'tb', paramId: 'mix' }]);
    expect(applyLookMaps(undefined, [el, cs], IDS, has)).toBe(0);
    expect(el.data!.slots).toEqual({ '0': { moduleId: 'tb', paramId: 'mix' } });
    expect(cs.data!.bindings).toEqual([{ moduleId: 'tb', paramId: 'mix' }]);
  });

  it('a saved pointer at a module that is gone is not put back', () => {
    const el = electra({});
    const gone = (id: string): boolean => id !== 'bd';
    expect(applyLookMaps(SAVED, [el], IDS, gone)).toBe(0);
    expect(el.data!.slots).toEqual({});
  });

  it('a saved slot wins the slot even over a pointer at a module outside the look', () => {
    const el = electra({ '0': { moduleId: 'synth', paramId: 'cutoff' } });
    applyLookMaps(SAVED, [el], IDS, has);
    expect((el.data!.slots as Record<string, unknown>)['0']).toEqual({ moduleId: 'bd', paramId: 'feedback' });
  });

  it('a renamed knob counts as a difference; an unchanged one does not', () => {
    const el = electra({ '0': { moduleId: 'bd', paramId: 'feedback' }, '1': { moduleId: 'bd', paramId: 'zoom' } });
    const cs = surface([{ moduleId: 'bd', paramId: 'zoom' }]);
    expect(applyLookMaps(SAVED, [el, cs], IDS, has, { dryRun: true })).toBe(0);
    ((el.data!.slots as Record<string, Record<string, unknown>>)['0']!).name = 'FB';
    expect(applyLookMaps(SAVED, [el, cs], IDS, has, { dryRun: true })).toBe(1);
  });

  it('makes the slot map on an Electra that has none yet', () => {
    const el: LookNodeLike = { id: 'el', type: 'electraControl', params: {} };
    applyLookMaps(SAVED, [el], IDS, has);
    expect(el.data).toEqual({ slots: SAVED.electra!.el });
  });
});

describe('two browsers put the same look\'s mappings back at once', () => {
  type Store = { nodes: Record<string, ModuleNode> };
  const peer = () => {
    const store = syncedStore<Store>({ nodes: {} });
    return { store, doc: getYjsDoc(store) };
  };
  const sync = (from: Y.Doc, to: Y.Doc): void => Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)));

  it('both end on the saved mappings, with no pointer doubled', () => {
    const a = peer();
    const b = peer();
    a.doc.transact(() => {
      a.store.nodes['el'] = {
        id: 'el', type: 'electraControl', domain: 'meta', position: { x: 0, y: 0 }, params: {},
        data: { slots: { '0': { moduleId: 'tb', paramId: 'mix' }, '2': { moduleId: 'tb', paramId: 'x' }, '9': { moduleId: 'synth', paramId: 'cutoff' } } },
      } as unknown as ModuleNode;
      a.store.nodes['cs'] = {
        id: 'cs', type: 'controlSurface', domain: 'meta', position: { x: 0, y: 0 }, params: {},
        data: { bindings: [{ moduleId: 'synth', paramId: 'res' }, { moduleId: 'tb', paramId: 'mix' }] },
      } as unknown as ModuleNode;
    });
    sync(a.doc, b.doc);
    const saved: VideoLookMaps = {
      electra: { el: { '0': { moduleId: 'bd', paramId: 'feedback' } } },
      surfaces: { cs: [{ moduleId: 'bd', paramId: 'zoom' }] },
    };
    const run = (p: ReturnType<typeof peer>): void => {
      p.doc.transact(() => {
        applyLookMaps(saved, Object.values(p.store.nodes) as unknown as LookNodeLike[], IDS, has);
      });
    };
    run(a);
    run(b); // concurrent: b has not heard from a
    sync(a.doc, b.doc);
    sync(b.doc, a.doc);
    const want = {
      el: { slots: { '0': { moduleId: 'bd', paramId: 'feedback' }, '9': { moduleId: 'synth', paramId: 'cutoff' } } },
      cs: { bindings: [{ moduleId: 'synth', paramId: 'res' }, { moduleId: 'bd', paramId: 'zoom' }] },
    };
    for (const p of [a, b]) {
      expect(plainClone(p.store.nodes['el']!.data)).toEqual(want.el);
      expect(plainClone(p.store.nodes['cs']!.data)).toEqual(want.cs);
    }
  });
});

describe('through save and recall on the real store', () => {
  const CLIP = 'maps-clip';
  const OWN = [CLIP, 'maps-bd', 'maps-tb', 'maps-el', 'maps-cs'];
  const IN_Y = COLUMN_BASELINE_Y + 200;
  const slots = (): Record<string, unknown> => (patch.nodes['maps-el']!.data as { slots: Record<string, unknown> }).slots;
  const look = (slot: number): VideoLook => plainClone((patch.nodes[CLIP]!.data as { videoLooks: Record<string, VideoLook> }).videoLooks[String(slot)]!);

  beforeEach(() => {
    __test_resetClipUndo();
    ydoc.transact(() => {
      for (const id of OWN) if (patch.nodes[id]) delete patch.nodes[id];
      const put = (id: string, type: string, domain: string, y: number, data: unknown): void => {
        patch.nodes[id] = { id, type, domain, position: { x: 100, y }, params: {}, data } as unknown as ModuleNode;
      };
      put(CLIP, 'clipplayer', 'audio', 0, { videoLooks: {}, videoMedia: {} });
      put('maps-bd', 'backdraft', 'video', IN_Y, {});
      put('maps-tb', 'toybox', 'video', IN_Y, {});
      // The controllers are NOT in the video area (the Electra is a pinned
      // module with no card): their mappings are found by what they point at.
      put('maps-el', 'electraControl', 'meta', 0, { pinned: true, slots: { '0': { moduleId: 'maps-bd', paramId: 'feedback' } } });
      put('maps-cs', 'controlSurface', 'meta', 0, { bindings: [{ moduleId: 'maps-bd', paramId: 'zoom' }] });
    });
  });
  afterEach(() => {
    ydoc.transact(() => {
      for (const id of OWN) if (patch.nodes[id]) delete patch.nodes[id];
    });
  });

  it('the owner\'s case: each scene puts its own module under the same Electra knob', () => {
    saveVideoLook(CLIP, 0); // scene 1: knob 0 → backdraft
    expect(look(0).maps).toEqual({
      electra: { 'maps-el': { '0': { moduleId: 'maps-bd', paramId: 'feedback' } } },
      surfaces: { 'maps-cs': [{ moduleId: 'maps-bd', paramId: 'zoom' }] },
    });
    expect(Object.keys(look(0).modules).sort(), 'the controllers themselves are not modules of the look').toEqual(['maps-bd', 'maps-tb']);

    ydoc.transact(() => { slots()['0'] = { moduleId: 'maps-tb', paramId: 'mix' }; });
    expect(videoCellView(CLIP, 0).changed, 'a remapped knob shows as a change').toBe(true);
    saveVideoLook(CLIP, 1); // scene 2: knob 0 → toybox

    recallVideoLook(CLIP, 0);
    expect(plainClone(slots()['0'])).toEqual({ moduleId: 'maps-bd', paramId: 'feedback' });
    expect(videoCellView(CLIP, 0).changed).toBe(false);
    recallVideoLook(CLIP, 1);
    expect(plainClone(slots()['0'])).toEqual({ moduleId: 'maps-tb', paramId: 'mix' });
  });

  it('the view watches the controllers as well as the modules', () => {
    saveVideoLook(CLIP, 0);
    expect(videoLookWatchIds(CLIP, 0).sort()).toEqual(['maps-bd', 'maps-cs', 'maps-el', 'maps-tb']);
    expect(videoLookWatchIds(CLIP, 5)).toEqual([]);
  });
});

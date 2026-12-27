// The first rack's synth and loop, put in the REAL store and wired by the REAL
// lane code, then judged by the same question the app asks before it replaces a
// rack.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '$lib/audio/modules';
import { getModuleDef } from '$lib/audio/module-registry';
import { clipIndex, coerceClipRecord, defaultNoteClip } from '$lib/audio/modules/clip-types';
import { rackHasContent } from '$lib/ui/canvas/replace-rack';
import { TUTORIAL_PICKS } from '$lib/ui/help/tutorial';
import { reconcileColumns, __resetColumnReconcileBudget } from './column-reconcile';
import { FIRST_CABLES, FIRST_CLIP_KEY, FIRST_VOICE, FIRST_VOICE_NAME, firstClip, firstRackUntouched } from './first-rack';
import { nextDefaultName } from '$lib/multiplayer/module-naming';
import { patch, ydoc } from './store';

type Json = { nodes: Record<string, any>; edges: Record<string, any> };
const read = (): Json => ({ nodes: ydoc.getMap('nodes').toJSON(), edges: ydoc.getMap('edges').toJSON() });
const cable = (e: any) => `${e.source.nodeId}.${e.source.portId}>${e.target.nodeId}.${e.target.portId}`;
const hasContent = (r: Json) => rackHasContent(Object.values(r.nodes), Object.values(r.edges));

function wipe(): void {
  for (const id of Object.keys(patch.nodes)) delete patch.nodes[id];
  for (const id of Object.keys(patch.edges)) delete patch.edges[id];
}
beforeEach(() => {
  wipe();
  __resetColumnReconcileBudget();
  const pinned = (type: string, data = {}) => {
    patch.nodes[`pinned-${type}`] = { id: `pinned-${type}`, type, domain: 'audio', position: { x: 0, y: 0 }, params: {}, data: { pinned: true, ...data } } as never;
  };
  pinned('mixmstrs');
  pinned('clipplayer', { clips: { [FIRST_CLIP_KEY]: firstClip() }, playing: [0] });
  patch.nodes[FIRST_VOICE.id] = {
    id: FIRST_VOICE.id, type: FIRST_VOICE.type, domain: 'audio', position: { x: 0, y: 0 }, params: {},
    data: { name: FIRST_VOICE_NAME, channel: FIRST_VOICE.lane },
  } as never;
  reconcileColumns((t) => getModuleDef(t) as never);
});
afterEach(wipe);

describe('what the first rack comes with', () => {
  it('gets exactly the cables this file says it does', () => {
    const got = Object.values(read().edges).map(cable).sort();
    expect(got).toEqual([...FIRST_CABLES].sort());
  });

  it('is a clip the clip player reads as it is, in lane 1 slot 1, in the key an empty clip has', () => {
    expect(FIRST_CLIP_KEY).toBe(String(clipIndex(0, FIRST_VOICE.lane - 1)));
    expect(coerceClipRecord(firstClip())).toMatchObject(firstClip());
    const { root, scale, lengthSteps } = defaultNoteClip();
    expect(firstClip()).toMatchObject({ root, scale, lengthSteps });
  });

  it('is the synth the tutorial asks for, under the name it would be given', () => {
    expect(FIRST_VOICE.type).toBe(TUTORIAL_PICKS.synth.type);
    expect(FIRST_VOICE_NAME).toBe(nextDefaultName({}, FIRST_VOICE.type));
  });
});

describe('is it still only that?', () => {
  it('untouched, it is nothing to lose', () => {
    const r = read();
    expect(firstRackUntouched(Object.values(r.nodes), Object.values(r.edges).map(cable))).toBe(true);
    expect(hasContent(r)).toBe(false);
  });

  it('playing it, stopping it and where it sits do not count', () => {
    const r = read();
    r.nodes['pinned-clipplayer'].data.playing = [null];
    r.nodes[FIRST_VOICE.id].position = { x: 9, y: 9 };
    expect(hasContent(r)).toBe(false);
  });

  const change: Record<string, (r: Json) => void> = {
    'a knob': (r) => { r.nodes[FIRST_VOICE.id].params.cutoff = 900; },
    'the name': (r) => { r.nodes[FIRST_VOICE.id].data.name = 'BASS'; },
    'another lane': (r) => { r.nodes[FIRST_VOICE.id].data.channel = 2; },
    'something new on the synth': (r) => { r.nodes[FIRST_VOICE.id].data.preset = 'x'; },
    'a note': (r) => { r.nodes['pinned-clipplayer'].data.clips['0'].steps[0].midi = 50; },
    'one note fewer': (r) => { r.nodes['pinned-clipplayer'].data.clips['0'].steps.pop(); },
    'the loop taken away': (r) => { r.nodes['pinned-clipplayer'].data.clips['0'] = null; },
    'another clip': (r) => { r.nodes['pinned-clipplayer'].data.clips['1'] = firstClip(); },
    'a recorded take': (r) => { r.nodes['pinned-clipplayer'].data.audio = { '0': { kind: 'audio' } }; },
    'a pulled cable': (r) => { delete r.edges[Object.keys(r.edges)[0]!]; },
    'the synth taken out, the loop left': (r) => { delete r.nodes[FIRST_VOICE.id]; r.edges = {}; },
    'another module': (r) => { r.nodes.mine = { id: 'mine', type: 'noise' }; },
  };
  it.each(Object.entries(change))('%s counts', (_what, edit) => {
    const r = read();
    edit(r);
    expect(hasContent(r)).toBe(true);
  });

  it('with the synth and the loop both gone there is nothing to lose', () => {
    const r = read();
    delete r.nodes[FIRST_VOICE.id];
    r.edges = {};
    r.nodes['pinned-clipplayer'].data.clips = {};
    expect(hasContent(r)).toBe(false);
  });
});

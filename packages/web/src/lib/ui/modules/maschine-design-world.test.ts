// The rack as Design reads it, with the real module definitions and the lanes'
// own wiring (settleColumns), so the words on the screens are held to cables the
// app really makes.
import { afterEach, describe, expect, it } from 'vitest';
import '$lib/audio/modules';
import '$lib/video/modules';
import '$lib/meta/modules';
import { patch } from '$lib/graph/store';
import type { Edge, ModuleNode } from '$lib/graph/types';
import type { RackGraph } from '$lib/graph/rack-graph';
import { PINNED_CLIP_ID, PINNED_MIXER_ID, settleColumns } from '$lib/graph/column-reconcile';
import { DEFAULT_RECORDERBOX_ID, DEFAULT_SYNESTHESIA_ID, columnPitch, videoAreaBand } from '$lib/graph/channel-columns';
import { OUTPUT_SLOTS, CAMERA_SLOTS } from '$lib/graph/device-slots';
import { getModuleDef } from '$lib/audio/module-registry';
import { getVideoModuleDef } from '$lib/video/module-registry';
import { getMetaModuleDef } from '$lib/meta/module-registry';
import type { MaschineDesignPlaceKey, MaschineDesignWorld } from '$lib/control/maschine/maschine-design';
import { maschineDesignWorldOf } from './maschine-design-world';
import { maschineDesignWorld } from './maschine-design-live';

const defs = (type: string) => (getModuleDef(type as never) ?? getVideoModuleDef(type as never) ?? getMetaModuleDef(type as never)) as never;
const OUT1 = OUTPUT_SLOTS[0]!.id;
const OUT2 = OUTPUT_SLOTS[1]!.id;
const band = videoAreaBand(columnPitch());
const VIDEO_AT = { x: band.x0 + 10, y: band.y0 + 10 };

function node(id: string, type: string, over: Partial<ModuleNode> = {}): ModuleNode {
  return { id, type, domain: 'audio', position: { x: 0, y: 0 }, params: {}, data: {}, ...over } as unknown as ModuleNode;
}
function cable(from: [string, string], to: [string, string], type: string): Edge {
  const id = `${from.join('.')}-${to.join('.')}`;
  return { id, source: { nodeId: from[0], portId: from[1] }, target: { nodeId: to[0], portId: to[1] }, sourceType: type, targetType: type } as Edge;
}
function rackOf(nodes: ModuleNode[], edges: Edge[] = []): RackGraph {
  const rack: RackGraph = {
    nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
    edges: Object.fromEntries(edges.map((e) => [e.id, e])),
  };
  settleColumns(rack, defs);
  return rack;
}
const PINS = [
  node(PINNED_MIXER_ID, 'mixmstrs', { data: { pinned: true, columns: { '3': ['tidy', 'filter', 'delay'] } } }),
  node(PINNED_CLIP_ID, 'clipplayer', { data: { pinned: true } }),
  node('pinned-audioOut', 'audioOut', { data: { pinned: true } }),
];
const MASTER = [cable([PINNED_MIXER_ID, 'masterL'], ['pinned-audioOut', 'L'], 'audio'), cable([PINNED_MIXER_ID, 'masterR'], ['pinned-audioOut', 'R'], 'audio')];
const inLane = (n: number) => ({ data: { channel: n } });
const read = (rack: RackGraph): MaschineDesignWorld => maschineDesignWorldOf(rack, { defs, laneHexes: Array.from({ length: 8 }, () => '#2060ff'), canUndo: false, canRedo: false });
const at = (w: MaschineDesignWorld, key: MaschineDesignPlaceKey) => w.places.find((p) => p.key === key)!;
const lineOf = (r: { left: string; right?: string }) => `${r.left} ${r.right ?? ''}`;

describe('maschineDesignWorldOf', () => {
  it('a lane: its modules bottom first with their slots, and the path from the clip to Audio Out', () => {
    const lane = at(read(rackOf([...PINS, node('tidy', 'tidyVco', inLane(3)), node('filter', 'filter', inLane(3)), node('delay', 'delay', inLane(3))], MASTER)), 'lane:3');
    expect(lane.modules.map((m) => [m.slot, m.id, m.tag])).toEqual([[1, 'tidy', 'Voice'], [2, 'filter', 'FX'], [3, 'delay', 'FX']]);
    expect(lane.modules.map((m) => m.status)).toEqual(['Reaches the Mixer', 'Reaches the Mixer', 'Reaches the Mixer']);
    const [tidy, filter, delay] = lane.modules.map((m) => m.name);
    const path = lane.route.map(lineOf);
    expect(path[0]).toBe(`Clip 3 → ${tidy} · notes`);
    expect(path.slice(1).map((r) => r.replace(' L+R', ''))).toEqual([`${tidy} → ${filter}`, `${filter} → ${delay}`, `${delay} → Mixer 3`, 'Master → Audio Out']);
    expect(path.at(-1)).toBe('Master → Audio Out L+R');
  });

  it('says what the cables say, not what the place suggests', () => {
    const rack = rackOf([...PINS, node('tidy', 'tidyVco', inLane(3)), node('fx', 'filter', inLane(4))], MASTER);
    // Pull the voice's cables to the mixer.
    for (const [id, e] of Object.entries(rack.edges)) if (e!.source.nodeId === 'tidy') delete rack.edges[id];
    const w = read(rack);
    expect(at(w, 'lane:3').modules[0]!.status).toBe('Notes only · Patch out');
    expect(at(w, 'lane:3').route.map(lineOf)).toContain(`${at(w, 'lane:3').modules[0]!.name} Goes nowhere yet`);
    expect(at(w, 'lane:4').modules[0]!.status).toBe('Needs a source');
    // Its sound goes somewhere, only not to the mixer: that is not "notes only".
    const heard = getModuleDef('tidyVco')!.outputs.find((p) => p.type === 'audio')!.id;
    const side = cable(['tidy', heard], ['scope', 'ch1'], 'audio');
    rack.nodes.scope = node('scope', 'scope');
    rack.edges[side.id] = side;
    expect(at(read(rack), 'lane:3').modules[0]!.status).toBe('No route to Mixer');
  });

  it('the video area by position, and on air only when a cable reaches an output', () => {
    const v = (id: string, type: string, x: number) => node(id, type, { domain: 'video', position: { x: VIDEO_AT.x + x, y: VIDEO_AT.y } });
    const w = read(rackOf(
      [...PINS, v(OUT1, 'videoOut', 0), v(OUT2, 'videoOut', 100), v('shapes', 'shapes', 300), v('acid', 'acidwarp', 200), v('far', 'shapes', -9000)],
      [cable(['shapes', 'out'], [OUT2, 'in'], 'video')],
    ));
    expect(at(w, 'video').modules.map((m) => m.id)).toEqual([OUT1, OUT2, 'acid', 'shapes']);
    const status = Object.fromEntries(at(w, 'video').modules.map((m) => [m.id, m.status]));
    expect(status).toEqual({ [OUT1]: 'Nothing patched in', [OUT2]: `Fed by ${at(w, 'video').modules[3]!.name}`, acid: 'Placed, not on air', shapes: 'On Output 2' });
    expect(at(w, 'loose').modules.map((m) => m.id)).toEqual(['far']);
  });

  it('the pads’ devices: the app’s own ones first, and a deleted one is named, not hidden', () => {
    const video = { domain: 'video' as const, position: VIDEO_AT };
    const some = read(rackOf([
      ...PINS, node('a-user-mixer', 'mixmstrs'), node('a-recorder', 'recorderbox', video), node(DEFAULT_RECORDERBOX_ID, 'recorderbox', video),
      node(OUT1, 'videoOut', video), node(CAMERA_SLOTS[1]!.id, 'cameraInput', { domain: 'video', data: { pinned: true, hiddenCard: true } }),
    ]));
    expect(some.devices).toEqual({ mixer: PINNED_MIXER_ID, clips: PINNED_CLIP_ID, output1: OUT1, recorderbox: DEFAULT_RECORDERBOX_ID, synesthesia: 'missing:synesthesia' });
    const list = at(some, 'builtins').modules;
    expect(list.map((m) => m.id)).toEqual([
      PINNED_MIXER_ID, PINNED_CLIP_ID, 'missing:synesthesia', DEFAULT_RECORDERBOX_ID, OUT1, CAMERA_SLOTS[1]!.id, 'a-recorder', 'pinned-audioOut',
    ]);
    expect(list.map((m) => m.name)).toEqual(expect.arrayContaining(['Mixer', 'Clip Player', 'Synesthesia', 'Output 1', 'Camera 2']));
    expect(list[2]).toMatchObject({ missing: true, status: 'Missing · Add to Video' });
    expect(at(some, 'loose').modules.map((m) => m.id)).toEqual(['a-user-mixer']);
    const renamed = read(rackOf([...PINS, node('mine', 'synesthesia', video), node(DEFAULT_SYNESTHESIA_ID, 'synesthesia', video)]));
    expect(renamed.devices.synesthesia).toBe(DEFAULT_SYNESTHESIA_ID);
  });

  it('no two modules read the same, and a player’s own name is kept', () => {
    const w = read(rackOf([
      ...PINS, node('a', 'filter', { data: { name: 'FILTER' } }), node('b', 'filter', { data: { name: 'FILTER2' } }), node('c', 'filter'), node('d', 'filter', { data: { name: 'My sweep' } }),
    ]));
    const names = Object.fromEntries(at(w, 'loose').modules.map((m) => [m.id, m.name]));
    expect(names.d).toBe('My sweep');
    expect(names.b).toBe(`${names.a} 2`);
    expect(new Set(Object.values(names)).size).toBe(4);
  });

  it('DOOM is not listed, and what sits above it keeps its slot', () => {
    // Left out by name: the device may not build with DOOM without the owner's
    // own approval. Nothing of DOOM's runs here; it is only a type on a node.
    const w = read(rackOf([...PINS, node('d', 'doom', { domain: 'video', ...inLane(3) }), node('filter', 'filter', inLane(3))]));
    const slots = at(w, 'lane:3').modules.map((m) => [m.id, m.slot]);
    expect(slots).toHaveLength(1);
    expect(slots[0]![0]).toBe('filter');
    expect(w.places.flatMap((p) => p.modules).some((m) => m.id === 'd')).toBe(false);
  });
});

describe('maschineDesignWorld (the live rack)', () => {
  afterEach(() => {
    if (patch.nodes['mdw-1']) delete patch.nodes['mdw-1'];
  });
  it('is the same object until the rack changes, then a new one', () => {
    const first = maschineDesignWorld();
    expect(maschineDesignWorld()).toBe(first);
    patch.nodes['mdw-1'] = node('mdw-1', 'filter');
    const next = maschineDesignWorld();
    expect(next).not.toBe(first);
    expect(at(next, 'loose').modules.map((m) => m.id)).toContain('mdw-1');
  });
});

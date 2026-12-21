// The live graph index must give EXACTLY the answers of the whole-graph scans
// it replaced on the scheduler tick (2026-12-19 performance review, finding 2),
// and must only re-read the live maps when they change.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { getYjsValue } from '@syncedstore/core';
import { patch, ydoc, bindRackspace } from './store';
import {
  firstLiveNodeOfType,
  liveInputConnected,
  liveNodeKeysOfType,
  liveOutputConnected,
  liveSourceOf,
  liveEdgeInto,
  __resetLiveGraphIndexForTest,
} from './live-graph-index';
import {
  isInputPortConnected,
  isOutputPortConnected,
} from '$lib/audio/modules/transport-helpers';

let rack = 0;
beforeEach(() => {
  // A fresh doc per test (the store is a singleton; bindRackspace swaps it).
  bindRackspace(`live-graph-index-${rack++}`);
  __resetLiveGraphIndexForTest();
});
afterEach(() => {
  vi.restoreAllMocks();
});

function node(id: string, type: string) {
  return { id, type, domain: 'audio' as const, position: { x: 0, y: 0 }, params: { a: 0 } };
}
function edge(id: string, src: string, sp: string, dst: string, dp: string) {
  return {
    id,
    source: { nodeId: src, portId: sp },
    target: { nodeId: dst, portId: dp },
    sourceType: 'audio' as const,
    targetType: 'audio' as const,
  };
}

/** Count enumerations of the live root maps through `Object.values` /
 *  `Object.entries` (the index's only way of reading them). */
function countReads() {
  const nodesMap = ydoc.getMap('nodes');
  const edgesMap = ydoc.getMap('edges');
  const counts = { nodes: 0, edges: 0 };
  let inside = false;
  const wrap = (name: 'values' | 'entries') => {
    const real = Object[name] as (o: object) => unknown[];
    vi.spyOn(Object, name).mockImplementation(((o: object) => {
      if (!inside) {
        inside = true;
        try {
          const y = getYjsValue(o as never);
          if (y === nodesMap) counts.nodes++;
          if (y === edgesMap) counts.edges++;
        } finally {
          inside = false;
        }
      }
      return real(o);
    }) as never);
  };
  wrap('values');
  wrap('entries');
  return counts;
}

describe('live graph index — the same answers as the scans', () => {
  function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  for (const seed of [11, 12, 13]) {
    it(`random edits (seed ${seed}): every query matches the whole-graph scan`, () => {
      const rand = mulberry32(seed);
      const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
      const TYPES = ['timelorde', 'mixmstrs', 'clipplayer', 'vco'];
      const PORTS = ['clock', 'gate', 'audio1L', 'audio1R', 'out', 'in'];
      let serial = 0;
      const keys = () => Object.keys(patch.nodes);
      const ops: Array<() => void> = [
        () => { const k = `n${serial++}`; patch.nodes[k] = node(k, pick(TYPES)); },
        () => { const k = pick(keys()); if (k) delete patch.nodes[k]; },
        () => { const k = pick(keys()); if (k) patch.nodes[k] = node(k, pick(TYPES)); },
        () => { const k = pick(keys()); if (k && patch.nodes[k]) patch.nodes[k]!.type = pick(TYPES); },
        () => { const k = pick(keys()); if (k && patch.nodes[k]) patch.nodes[k]!.params['a'] = rand(); },
        () => {
          const ks = keys();
          if (ks.length < 2) return;
          const id = `e${serial++}`;
          patch.edges[id] = edge(id, pick(ks), pick(PORTS), pick(ks), pick(PORTS));
        },
        () => { const ek = Object.keys(patch.edges); if (ek.length) delete patch.edges[pick(ek)]; },
      ];
      for (let i = 0; i < 6; i++) ops[0]!();
      for (let step = 0; step < 250; step++) {
        const n = 1 + Math.floor(rand() * 3);
        ydoc.transact(() => {
          for (let k = 0; k < n; k++) pick(ops)();
        });
        const edges = Object.values(patch.edges);
        for (const id of keys()) {
          for (const port of PORTS) {
            expect(liveInputConnected(id, port), `step ${step} in ${id}.${port}`)
              .toBe(isInputPortConnected(edges, id, port));
            expect(liveOutputConnected(id, port), `step ${step} out ${id}.${port}`)
              .toBe(isOutputPortConnected(edges, id, port));
            // node-frame-producers' old findSource: first edge in key order.
            // toybox's old inboundEdge: the same first edge, as the entry.
            let want: { nodeId: string; portId: string } | null = null;
            let wantEdge: unknown = undefined;
            for (const eid of Object.keys(patch.edges)) {
              const e = patch.edges[eid];
              if (e?.target?.nodeId === id && e.target?.portId === port) {
                want = { nodeId: e.source.nodeId, portId: e.source.portId };
                wantEdge = getYjsValue(e as never);
                break;
              }
            }
            expect(liveSourceOf(id, port), `step ${step} source of ${id}.${port}`).toEqual(want);
            const got = liveEdgeInto(id, port);
            expect(got === undefined ? undefined : getYjsValue(got as never), `step ${step} edge into ${id}.${port}`)
              .toBe(wantEdge);
          }
        }
        for (const type of TYPES) {
          const scanned = Object.entries(patch.nodes).filter(([, v]) => v?.type === type).map(([k]) => k);
          expect([...liveNodeKeysOfType(type)], `step ${step} keys of ${type}`).toEqual(scanned);
          const first = Object.values(patch.nodes).find((v) => v?.type === type);
          const got = firstLiveNodeOfType(type);
          expect(got ? getYjsValue(got as never) : undefined, `step ${step} first ${type}`)
            .toBe(first ? getYjsValue(first as never) : undefined);
        }
      }
    });
  }

  it('first-of-type follows the live map order, not the id order (MIXMSTRS is multi-instance)', () => {
    patch.nodes['zzz-mix'] = node('zzz-mix', 'mixmstrs');
    patch.nodes['aaa-mix'] = node('aaa-mix', 'mixmstrs');
    expect(firstLiveNodeOfType('mixmstrs')?.id).toBe(
      Object.values(patch.nodes).find((v) => v?.type === 'mixmstrs')?.id,
    );
  });
});

describe('live graph index — reads the live maps only when they change', () => {
  it('repeated questions read the edges once; a cable change reads them once more', () => {
    patch.nodes['tl'] = node('tl', 'timelorde');
    patch.edges['e1'] = edge('e1', 'x', 'out', 'tl', 'clock');
    const reads = countReads();
    for (let i = 0; i < 50; i++) {
      liveInputConnected('tl', 'clock');
      liveInputConnected('tl', 'gate');
      liveOutputConnected('tl', '1x');
    }
    expect(reads.edges, 'one build for fifty ticks').toBe(1);
    patch.edges['e2'] = edge('e2', 'x', 'out', 'tl', 'gate');
    expect(liveInputConnected('tl', 'gate')).toBe(true);
    liveInputConnected('tl', 'clock');
    expect(reads.edges, 'rebuilt once after the edit').toBe(2);
  });

  it('a knob drag (param writes) never re-reads the nodes; a type change does', () => {
    patch.nodes['tl'] = node('tl', 'timelorde');
    patch.nodes['mx'] = node('mx', 'mixmstrs');
    const reads = countReads();
    expect(firstLiveNodeOfType('timelorde')?.id).toBe('tl');
    for (let i = 0; i < 30; i++) {
      patch.nodes['mx']!.params['a'] = i / 30;
      patch.nodes['tl']!.params['bpm'] = 100 + i;
      firstLiveNodeOfType('timelorde');
      firstLiveNodeOfType('mixmstrs');
    }
    expect(reads.nodes, 'one build across thirty param writes').toBe(1);
    // In place, the way Canvas's pinned-node repair writes it.
    patch.nodes['tl']!.type = 'vco';
    expect(firstLiveNodeOfType('timelorde')).toBeUndefined();
    expect(reads.nodes).toBe(2);
  });

  it('NEGATIVE CONTROL — the read counter sees the scans the index replaced', () => {
    patch.edges['e1'] = edge('e1', 'x', 'out', 'tl', 'clock');
    const reads = countReads();
    for (let i = 0; i < 3; i++) isInputPortConnected(Object.values(patch.edges), 'tl', 'clock');
    expect(reads.edges).toBe(3);
  });
});

describe('live graph index — never stale', () => {
  it('inside a transaction, an uncommitted cable is already seen', () => {
    patch.nodes['tl'] = node('tl', 'timelorde');
    expect(liveInputConnected('tl', 'clock')).toBe(false); // cached: unpatched
    ydoc.transact(() => {
      patch.edges['e1'] = edge('e1', 'x', 'out', 'tl', 'clock');
      expect(liveInputConnected('tl', 'clock')).toBe(true);
    });
    expect(liveInputConnected('tl', 'clock')).toBe(true);
  });

  it('a rebound rackspace answers from the NEW doc', () => {
    patch.nodes['tl'] = node('tl', 'timelorde');
    patch.edges['e1'] = edge('e1', 'x', 'out', 'tl', 'clock');
    expect(liveInputConnected('tl', 'clock')).toBe(true);
    expect(firstLiveNodeOfType('timelorde')?.id).toBe('tl');
    bindRackspace(`live-graph-index-rebind-${rack++}`);
    expect(liveInputConnected('tl', 'clock')).toBe(false);
    expect(firstLiveNodeOfType('timelorde')).toBeUndefined();
    patch.nodes['tl2'] = node('tl2', 'timelorde');
    expect(firstLiveNodeOfType('timelorde')?.id).toBe('tl2');
  });

  it('a same-session load at a REUSED id (delete + re-insert) is seen', () => {
    patch.nodes['pinned-timelorde'] = node('pinned-timelorde', 'timelorde');
    patch.edges['e1'] = edge('e1', 'x', 'out', 'pinned-timelorde', 'gate');
    expect(liveInputConnected('pinned-timelorde', 'gate')).toBe(true);
    ydoc.transact(() => {
      for (const k of Object.keys(patch.edges)) delete patch.edges[k];
      for (const k of Object.keys(patch.nodes)) delete patch.nodes[k];
      patch.nodes['pinned-timelorde'] = { ...node('pinned-timelorde', 'timelorde'), params: { bpm: 90 } };
    });
    expect(liveInputConnected('pinned-timelorde', 'gate')).toBe(false);
    expect(firstLiveNodeOfType('timelorde')?.params?.bpm).toBe(90);
  });
});

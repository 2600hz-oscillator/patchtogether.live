// B3 — unit tests for the patch-snapshot bus. Pure SyncedStore + Yjs;
// no browser, no DOM. Verifies that:
//   - the snapshot is deterministic + id-sorted
//   - subscribers all receive the same reference on the same tick
//   - the bus only attaches one Y.Doc 'update' listener per bus instance

import { describe, it, expect, vi, afterEach } from 'vitest';
import * as Y from 'yjs';
import { syncedStore, getYjsDoc, getYjsValue } from '@syncedstore/core';
import {
  buildPatchSnapshot,
  createSnapshotBus,
  type PatchSnapshot,
} from './snapshot';
import type { ModuleNode, Edge } from './types';

type PatchStore = { nodes: Record<string, ModuleNode>; edges: Record<string, Edge> };

function freshPatch() {
  const patch = syncedStore<PatchStore>({ nodes: {}, edges: {} });
  const ydoc = getYjsDoc(patch);
  return { patch, ydoc };
}

function addNode(patch: ReturnType<typeof freshPatch>['patch'], id: string, type = 'analogVco') {
  patch.nodes[id] = {
    id,
    type,
    domain: 'audio',
    position: { x: 0, y: 0 },
    params: {},
  };
}

function addEdge(patch: ReturnType<typeof freshPatch>['patch'], id: string, src: string, dst: string) {
  patch.edges[id] = {
    id,
    source: { nodeId: src, portId: 'out' },
    target: { nodeId: dst, portId: 'in' },
    sourceType: 'audio',
    targetType: 'audio',
  };
}

describe('buildPatchSnapshot', () => {
  it('returns empty snapshot for an empty patch', () => {
    const { patch } = freshPatch();
    const snap = buildPatchSnapshot(patch as never);
    expect(snap.nodes).toEqual([]);
    expect(snap.edges).toEqual([]);
  });

  it('id-sorts nodes regardless of insertion order', () => {
    const { patch } = freshPatch();
    addNode(patch, 'zeta');
    addNode(patch, 'alpha');
    addNode(patch, 'mu');
    const snap = buildPatchSnapshot(patch as never);
    expect(snap.nodes.map((n) => n.id)).toEqual(['alpha', 'mu', 'zeta']);
  });

  it('id-sorts edges regardless of insertion order', () => {
    const { patch } = freshPatch();
    addNode(patch, 'a');
    addNode(patch, 'b');
    addEdge(patch, 'e-z', 'a', 'b');
    addEdge(patch, 'e-a', 'a', 'b');
    addEdge(patch, 'e-m', 'a', 'b');
    const snap = buildPatchSnapshot(patch as never);
    expect(snap.edges.map((e) => e.id)).toEqual(['e-a', 'e-m', 'e-z']);
  });

  it('produces identical snapshots from identical end-states regardless of ops order', () => {
    // Client A: insert in order [c, a, b]
    const a = freshPatch();
    addNode(a.patch, 'c');
    addNode(a.patch, 'a');
    addNode(a.patch, 'b');

    // Client B: insert in order [b, c, a]
    const b = freshPatch();
    addNode(b.patch, 'b');
    addNode(b.patch, 'c');
    addNode(b.patch, 'a');

    expect(buildPatchSnapshot(a.patch as never)).toEqual(buildPatchSnapshot(b.patch as never));
  });

  it('skips half-applied entries (defensive)', () => {
    const { patch } = freshPatch();
    addNode(patch, 'good');
    // Force a half-applied entry by mutating Y.Map directly to simulate a
    // tombstone / partial entry.
    const ydoc = getYjsDoc(patch);
    ydoc.getMap('nodes').set('partial', new Y.Map());
    const snap = buildPatchSnapshot(patch as never);
    expect(snap.nodes.map((n) => n.id)).toEqual(['good']);
  });
});

// ───────────────────── TYPE-TRANSPARENT pass-through (SCALER dead-knob fix) ─────────────────────
// buildPatchSnapshot accepts an injected def-lookup so the adoptsUpstreamFrom
// resolution is unit-testable without the real registry. A SCALER-like def
// declares `out` adopting `in`; the resolver rewrites the edge's sourceType to
// the UPSTREAM cable's type so a CV source → a CV out (the bug was an
// audio-typed out hitting the video bridge's RMS follower → dead AMOUNT knob).
describe('buildPatchSnapshot: adoptsUpstreamFrom output type resolution', () => {
  // Minimal def fixtures.
  const SCALER_DEF = {
    inputs: [{ id: 'in', type: 'audio', accepts: ['cv', 'pitch', 'gate'] }],
    outputs: [{ id: 'out', type: 'audio', adoptsUpstreamFrom: 'in' }],
  };
  const LFO_DEF = { inputs: [], outputs: [{ id: 'phase0', type: 'cv' }] };
  const VCO_DEF = { inputs: [{ id: 'in', type: 'audio' }], outputs: [{ id: 'out', type: 'audio' }] };
  // A video module with a cv-typed modulation input (LINES.orient shape).
  const LINES_DEF = { inputs: [{ id: 'orient', type: 'cv' }], outputs: [{ id: 'out', type: 'mono-video' }] };

  const defs: Record<string, unknown> = {
    scaler: SCALER_DEF,
    lfo: LFO_DEF,
    vco: VCO_DEF,
    lines: LINES_DEF,
  };
  const resolveDef = (t: string) => defs[t] as never;

  function node(patch: ReturnType<typeof freshPatch>['patch'], id: string, type: string) {
    patch.nodes[id] = { id, type, domain: 'audio', position: { x: 0, y: 0 }, params: {} } as ModuleNode;
  }
  function edge(
    patch: ReturnType<typeof freshPatch>['patch'],
    id: string,
    from: [string, string],
    to: [string, string],
    sourceType: string,
    targetType: string,
  ) {
    patch.edges[id] = {
      id,
      source: { nodeId: from[0], portId: from[1] },
      target: { nodeId: to[0], portId: to[1] },
      sourceType,
      targetType,
    } as Edge;
  }

  it('adopts a CV upstream: LFO(cv) → SCALER → LINES.orient makes SCALER.out emit cv', () => {
    const { patch } = freshPatch();
    node(patch, 'lfo', 'lfo');
    node(patch, 'sc', 'scaler');
    node(patch, 'ln', 'lines');
    // LFO → SCALER.in (the upstream that out should adopt).
    edge(patch, 'e1', ['lfo', 'phase0'], ['sc', 'in'], 'cv', 'audio');
    // SCALER.out → LINES.orient — stored as 'audio' (what a naive connect wrote);
    // the resolver must rewrite it to 'cv'.
    edge(patch, 'e2', ['sc', 'out'], ['ln', 'orient'], 'audio', 'cv');
    const snap = buildPatchSnapshot(patch as never, resolveDef);
    const out = snap.edges.find((e) => e.id === 'e2')!;
    expect(out.sourceType).toBe('cv'); // adopted from the LFO upstream — NOT 'audio'
  });

  it('falls back to the declared audio type when nothing is patched upstream', () => {
    const { patch } = freshPatch();
    node(patch, 'sc', 'scaler');
    node(patch, 'ln', 'lines');
    // No edge into SCALER.in. SCALER.out → LINES.orient.
    edge(patch, 'e2', ['sc', 'out'], ['ln', 'orient'], 'audio', 'cv');
    const snap = buildPatchSnapshot(patch as never, resolveDef);
    const out = snap.edges.find((e) => e.id === 'e2')!;
    // Declared fallback type — unchanged (canConnect audio→cv is false anyway,
    // so even if we tried we wouldn't coerce).
    expect(out.sourceType).toBe('audio');
  });

  it('keeps audio when an AUDIO source feeds it into an audio target (no spurious coercion)', () => {
    const { patch } = freshPatch();
    node(patch, 'vco', 'vco');
    node(patch, 'sc', 'scaler');
    node(patch, 'vco2', 'vco');
    edge(patch, 'e1', ['vco', 'out'], ['sc', 'in'], 'audio', 'audio');
    edge(patch, 'e2', ['sc', 'out'], ['vco2', 'in'], 'audio', 'audio');
    const snap = buildPatchSnapshot(patch as never, resolveDef);
    expect(snap.edges.find((e) => e.id === 'e2')!.sourceType).toBe('audio');
  });

  it('does NOT adopt when the upstream type can not legally reach the downstream target', () => {
    // CV into SCALER.in, but SCALER.out → an AUDIO input. canConnect(cv, audio)
    // is false, so we must NOT coerce out to cv (that would manufacture an
    // illegal cable the engine would reject) — keep the declared audio type.
    const { patch } = freshPatch();
    node(patch, 'lfo', 'lfo');
    node(patch, 'sc', 'scaler');
    node(patch, 'vco', 'vco');
    edge(patch, 'e1', ['lfo', 'phase0'], ['sc', 'in'], 'cv', 'audio');
    edge(patch, 'e2', ['sc', 'out'], ['vco', 'in'], 'audio', 'audio');
    const snap = buildPatchSnapshot(patch as never, resolveDef);
    expect(snap.edges.find((e) => e.id === 'e2')!.sourceType).toBe('audio');
  });

  it('resolves transitively through a chain of pass-throughs (SCALER → SCALER → video)', () => {
    const { patch } = freshPatch();
    node(patch, 'lfo', 'lfo');
    node(patch, 'sc1', 'scaler');
    node(patch, 'sc2', 'scaler');
    node(patch, 'ln', 'lines');
    edge(patch, 'e1', ['lfo', 'phase0'], ['sc1', 'in'], 'cv', 'audio');
    edge(patch, 'e2', ['sc1', 'out'], ['sc2', 'in'], 'audio', 'audio');
    edge(patch, 'e3', ['sc2', 'out'], ['ln', 'orient'], 'audio', 'cv');
    const snap = buildPatchSnapshot(patch as never, resolveDef);
    // The final hop into the video module must carry the original LFO's cv type.
    expect(snap.edges.find((e) => e.id === 'e3')!.sourceType).toBe('cv');
  });
});

describe('createSnapshotBus', () => {
  it('emits the current snapshot synchronously on subscribe', () => {
    const { patch, ydoc } = freshPatch();
    addNode(patch, 'first');
    const bus = createSnapshotBus({ patch: patch as never, ydoc });
    let received: PatchSnapshot | null = null;
    bus.subscribe((s) => {
      received = s;
    });
    expect(received).not.toBeNull();
    expect(received!.nodes.map((n) => n.id)).toEqual(['first']);
    bus.dispose();
  });

  it('emits the SAME snapshot reference to all subscribers on a doc update', () => {
    const { patch, ydoc } = freshPatch();
    const bus = createSnapshotBus({ patch: patch as never, ydoc });

    const aSnaps: PatchSnapshot[] = [];
    const bSnaps: PatchSnapshot[] = [];
    bus.subscribe((s) => aSnaps.push(s));
    bus.subscribe((s) => bSnaps.push(s));

    // First emit (initial subscribe) — equal but recomputed-per-subscribe is OK.
    expect(aSnaps).toHaveLength(1);
    expect(bSnaps).toHaveLength(1);

    addNode(patch, 'shared');
    // After the update, each subscriber should get the SAME ref.
    expect(aSnaps).toHaveLength(2);
    expect(bSnaps).toHaveLength(2);
    expect(aSnaps[1]).toBe(bSnaps[1]);
    expect(aSnaps[1].nodes.map((n) => n.id)).toEqual(['shared']);
    bus.dispose();
  });

  it('stops emitting after dispose()', () => {
    const { patch, ydoc } = freshPatch();
    const bus = createSnapshotBus({ patch: patch as never, ydoc });
    let count = 0;
    bus.subscribe(() => {
      count++;
    });
    expect(count).toBe(1);
    bus.dispose();
    addNode(patch, 'late');
    // No new emission.
    expect(count).toBe(1);
  });

  it('lets a subscriber unsubscribe without affecting others', () => {
    const { patch, ydoc } = freshPatch();
    const bus = createSnapshotBus({ patch: patch as never, ydoc });
    let aCount = 0;
    let bCount = 0;
    const offA = bus.subscribe(() => aCount++);
    bus.subscribe(() => bCount++);
    expect(aCount).toBe(1);
    expect(bCount).toBe(1);
    offA();
    addNode(patch, 'after-off');
    expect(aCount).toBe(1);
    expect(bCount).toBe(2);
    bus.dispose();
  });
});

describe('B3 determinism — clear+add ops sequence', () => {
  it('two clients applying identical ops in different orders produce identical snapshots', () => {
    // Client A: clear then load-example, in two transacts.
    const a = freshPatch();
    addNode(a.patch, 'leftover-1'); // Pre-existing.
    a.ydoc.transact(() => {
      for (const id of Object.keys(a.patch.nodes)) delete a.patch.nodes[id];
    });
    a.ydoc.transact(() => {
      addNode(a.patch, 'vd-vca');
      addNode(a.patch, 'vd-vco');
      addNode(a.patch, 'vd-out');
      addEdge(a.patch, 'e-vd-vco-vd-vca', 'vd-vco', 'vd-vca');
      addEdge(a.patch, 'e-vd-vca-vd-out', 'vd-vca', 'vd-out');
    });

    // Client B: same end-state, but inserts in a different order in the
    // load-example transact.
    const b = freshPatch();
    addNode(b.patch, 'leftover-1');
    b.ydoc.transact(() => {
      for (const id of Object.keys(b.patch.nodes)) delete b.patch.nodes[id];
    });
    b.ydoc.transact(() => {
      addNode(b.patch, 'vd-out'); // Different order.
      addNode(b.patch, 'vd-vca');
      addNode(b.patch, 'vd-vco');
      addEdge(b.patch, 'e-vd-vca-vd-out', 'vd-vca', 'vd-out');
      addEdge(b.patch, 'e-vd-vco-vd-vca', 'vd-vco', 'vd-vca');
    });

    expect(buildPatchSnapshot(a.patch as never)).toEqual(buildPatchSnapshot(b.patch as never));
  });
});

// ───────────────────── Identity-stable entries (per-commit-cascade fix, phase 2) ─────────────────────
//
// The bus feeds buildPatchSnapshot a SnapshotMemo built from observeDeep
// dirty-id sets, so a param write on ONE module emits a snapshot where every
// OTHER entry is reference-identical to the previous one. These tests pin:
//   - the yjs deep-observer-before-'update' cleanup ordering the memo relies on
//   - per-entry reuse/rebuild semantics for params, deep data, structure
//   - fresh wrapper arrays every emit (multiplayer layouts stay responsive)
//   - remote-transaction + rebind correctness
//   - copy-on-write for adoptsUpstreamFrom edges (never reused, never mutated)
describe('snapshot memo: yjs ordering pin', () => {
  it('deep observers fire BEFORE the doc-level update event in the same transaction cleanup', () => {
    // The memo is only correct if the dirty sets are complete when the bus's
    // onUpdate → recompute runs. Yjs calls deep observers (_dEH) during
    // transaction cleanup before doc.emit('update'). If a yjs upgrade
    // reorders that, this test fails loudly instead of the app serving
    // stale snapshot entries.
    const { patch, ydoc } = freshPatch();
    const order: string[] = [];
    ydoc.getMap('nodes').observeDeep(() => order.push('deep'));
    ydoc.on('update', () => order.push('update'));
    addNode(patch, 'n1');
    expect(order).toEqual(['deep', 'update']);

    // Nested (params) writes too — path-based deep events, same ordering.
    order.length = 0;
    ydoc.transact(() => {
      patch.nodes['n1']!.params['freq'] = 0.5;
    });
    expect(order).toEqual(['deep', 'update']);
  });
});

describe('snapshot bus: identity-stable entries', () => {
  function busWithLog(patch: ReturnType<typeof freshPatch>['patch'], ydoc: Y.Doc) {
    const bus = createSnapshotBus({ patch: patch as never, ydoc });
    const snaps: PatchSnapshot[] = [];
    bus.subscribe((s) => snaps.push(s));
    return { bus, snaps };
  }

  it('a param write rebuilds ONLY that node entry; all others identity-reused', () => {
    const { patch, ydoc } = freshPatch();
    addNode(patch, 'a');
    addNode(patch, 'b');
    addEdge(patch, 'e1', 'a', 'b');
    const { bus, snaps } = busWithLog(patch, ydoc);

    ydoc.transact(() => {
      patch.nodes['a']!.params['freq'] = 0.5;
    });

    expect(snaps).toHaveLength(2);
    const [prev, next] = [snaps[0]!, snaps[1]!];
    // Fresh wrapper + arrays every emit (bus contract unchanged).
    expect(next).not.toBe(prev);
    expect(next.nodes).not.toBe(prev.nodes);
    expect(next.edges).not.toBe(prev.edges);
    // The written node is a fresh entry carrying the new value…
    const nextA = next.nodes.find((n) => n.id === 'a')!;
    expect(nextA).not.toBe(prev.nodes.find((n) => n.id === 'a'));
    expect(nextA.params['freq']).toBe(0.5);
    // …every untouched entry is the SAME object.
    expect(next.nodes.find((n) => n.id === 'b')).toBe(prev.nodes.find((n) => n.id === 'b'));
    expect(next.edges[0]).toBe(prev.edges[0]);
    bus.dispose();
  });

  it('a deep data write under a STABLE data ref still dirties the node (sequencer steps reassign)', () => {
    // SequencerCard's write path REASSIGNS the `steps` KEY under a data
    // proxy whose REF stays stable — invisible to ref-compare, visible to
    // observeDeep path[0]. A regression here = cards render stale steps.
    const { patch, ydoc } = freshPatch();
    patch.nodes['seq'] = {
      id: 'seq',
      type: 'kria',
      domain: 'audio',
      position: { x: 0, y: 0 },
      params: {},
      data: { steps: [1, 2, 3] },
    } as never;
    addNode(patch, 'other');
    const { bus, snaps } = busWithLog(patch, ydoc);

    ydoc.transact(() => {
      (patch.nodes['seq']!.data as { steps: number[] }).steps = [7, 8, 9];
    });

    const [prev, next] = [snaps[0]!, snaps[1]!];
    expect(next.nodes.find((n) => n.id === 'seq')).not.toBe(prev.nodes.find((n) => n.id === 'seq'));
    expect(next.nodes.find((n) => n.id === 'other')).toBe(prev.nodes.find((n) => n.id === 'other'));
    bus.dispose();
  });

  it('layout-only changes preserve the graph snapshot; Canvas observes layouts separately', () => {
    const { patch, ydoc } = freshPatch();
    addNode(patch, 'a');
    addNode(patch, 'b');
    const { bus, snaps } = busWithLog(patch, ydoc);

    // multiplayer/layouts.ts stores per-user positions OUTSIDE the nodes map.
    ydoc.transact(() => {
      const layouts = ydoc.getMap('layouts');
      const mine = new Y.Map();
      layouts.set('user-1', mine);
    });

    expect(snaps).toHaveLength(1);
    expect(bus.current()).toBe(snaps[0]);
    bus.dispose();
  });

  it('node add/remove: the new entry is fresh, survivors are reused, deleted ids fall out', () => {
    const { patch, ydoc } = freshPatch();
    addNode(patch, 'a');
    const { bus, snaps } = busWithLog(patch, ydoc);

    addNode(patch, 'c');
    let [prev, next] = [snaps.at(-2)!, snaps.at(-1)!];
    expect(next.nodes.map((n) => n.id)).toEqual(['a', 'c']);
    expect(next.nodes.find((n) => n.id === 'a')).toBe(prev.nodes.find((n) => n.id === 'a'));

    ydoc.transact(() => {
      delete patch.nodes['a'];
    });
    [prev, next] = [snaps.at(-2)!, snaps.at(-1)!];
    expect(next.nodes.map((n) => n.id)).toEqual(['c']);
    expect(next.nodes[0]).toBe(prev.nodes.find((n) => n.id === 'c'));
    bus.dispose();
  });

  it('a REMOTE peer transaction dirties the right node (observeDeep covers applied updates)', () => {
    const a = freshPatch();
    const b = freshPatch();
    addNode(a.patch, 'x');
    addNode(a.patch, 'y');
    // Wire A → B like a provider relay, then seed B with A's state.
    a.ydoc.on('update', (u: Uint8Array) => Y.applyUpdate(b.ydoc, u));
    Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc));

    const { bus, snaps } = busWithLog(b.patch, b.ydoc);
    a.ydoc.transact(() => {
      a.patch.nodes['x']!.params['gain'] = 0.9;
    });

    expect(snaps.length).toBeGreaterThanOrEqual(2);
    const [prev, next] = [snaps.at(-2)!, snaps.at(-1)!];
    const nextX = next.nodes.find((n) => n.id === 'x')!;
    expect(nextX).not.toBe(prev.nodes.find((n) => n.id === 'x'));
    expect(nextX.params['gain']).toBe(0.9);
    expect(next.nodes.find((n) => n.id === 'y')).toBe(prev.nodes.find((n) => n.id === 'y'));
    bus.dispose();
  });

  it('rebind() drops the memo: same-id entries are NOT resurrected and the new doc dirties correctly', () => {
    const one = freshPatch();
    addNode(one.patch, 'a');
    const { bus, snaps } = busWithLog(one.patch, one.ydoc);
    const oldA = snaps[0]!.nodes.find((n) => n.id === 'a')!;

    const two = freshPatch();
    addNode(two.patch, 'a'); // SAME id in a different rackspace
    bus.rebind(two.patch as never, two.ydoc);

    const rebound = snaps.at(-1)!;
    const newA = rebound.nodes.find((n) => n.id === 'a')!;
    expect(newA).not.toBe(oldA); // full rebuild — never reuse across docs

    // Old doc is detached: its edits no longer emit.
    const count = snaps.length;
    addNode(one.patch, 'ghost');
    expect(snaps).toHaveLength(count);

    // New doc's observers are live: a param write reuses untouched entries.
    addNode(two.patch, 'b');
    two.ydoc.transact(() => {
      two.patch.nodes['b']!.params['p'] = 1;
    });
    const [prev, next] = [snaps.at(-2)!, snaps.at(-1)!];
    expect(next.nodes.find((n) => n.id === 'a')).toBe(prev.nodes.find((n) => n.id === 'a'));
    expect(next.nodes.find((n) => n.id === 'b')).not.toBe(prev.nodes.find((n) => n.id === 'b'));
    bus.dispose();
  });

  it('DEV aliasing tripwire: bus-emitted entries are frozen', () => {
    // Reused entries alias prior snapshots — any in-place mutation must
    // throw (strict mode) instead of silently corrupting older snapshots.
    const { patch, ydoc } = freshPatch();
    addNode(patch, 'a');
    addNode(patch, 'b');
    addEdge(patch, 'e1', 'a', 'b');
    const { bus, snaps } = busWithLog(patch, ydoc);
    const snap = snaps[0]!;
    expect(Object.isFrozen(snap.nodes[0])).toBe(true);
    expect(Object.isFrozen(snap.nodes[0]!.params)).toBe(true);
    expect(Object.isFrozen(snap.nodes[0]!.position)).toBe(true);
    expect(Object.isFrozen(snap.edges[0])).toBe(true);
    expect(() => {
      (snap.edges[0] as { sourceType: string }).sourceType = 'cv';
    }).toThrow();
    bus.dispose();
  });
});

describe('buildPatchSnapshot memo: adoptsUpstreamFrom edges are copy-on-write, never reused', () => {
  // Same fixtures as the pass-through describe above (redeclared locally —
  // that block's consts are scoped to it).
  const SCALER_DEF = {
    inputs: [{ id: 'in', type: 'audio', accepts: ['cv', 'pitch', 'gate'] }],
    outputs: [{ id: 'out', type: 'audio', adoptsUpstreamFrom: 'in' }],
  };
  const LFO_DEF = { inputs: [], outputs: [{ id: 'phase0', type: 'cv' }] };
  const LINES_DEF = { inputs: [{ id: 'orient', type: 'cv' }], outputs: [{ id: 'out', type: 'mono-video' }] };
  const defs: Record<string, unknown> = { scaler: SCALER_DEF, lfo: LFO_DEF, lines: LINES_DEF };
  const resolveDef = (t: string) => defs[t] as never;

  function memoFrom(snap: PatchSnapshot, dirty: { nodes?: string[]; edges?: string[] } = {}) {
    return {
      prevNodesById: new Map(snap.nodes.map((n) => [n.id, n])),
      prevEdgesById: new Map(snap.edges.map((e) => [e.id, e])),
      dirtyNodeIds: new Set(dirty.nodes ?? []),
      dirtyEdgeIds: new Set(dirty.edges ?? []),
      fullRebuild: false,
    };
  }

  function passThroughPatch() {
    const { patch, ydoc } = freshPatch();
    patch.nodes['sc'] = { id: 'sc', type: 'scaler', domain: 'audio', position: { x: 0, y: 0 }, params: {} } as never;
    patch.nodes['lfo'] = { id: 'lfo', type: 'lfo', domain: 'audio', position: { x: 0, y: 0 }, params: {} } as never;
    patch.nodes['ln'] = { id: 'ln', type: 'lines', domain: 'video', position: { x: 0, y: 0 }, params: {} } as never;
    // SCALER.out → LINES.orient, declared audio (what a naive connect wrote).
    patch.edges['e2'] = {
      id: 'e2',
      source: { nodeId: 'sc', portId: 'out' },
      target: { nodeId: 'ln', portId: 'orient' },
      sourceType: 'audio',
      targetType: 'cv',
    } as never;
    return { patch, ydoc };
  }

  it('an upstream RE-PATCH retypes the downstream pass-through edge even though it is not dirty', () => {
    const { patch } = passThroughPatch();
    const first = buildPatchSnapshot(patch as never, resolveDef);
    expect(first.edges.find((e) => e.id === 'e2')!.sourceType).toBe('audio');

    // Patch LFO → SCALER.in. Only e1 is dirty; e2 is untouched — but its
    // RESOLVED type must flip to cv on a NEW object (the reused-entry
    // aliasing hazard the copy-on-write resolver exists for).
    patch.edges['e1'] = {
      id: 'e1',
      source: { nodeId: 'lfo', portId: 'phase0' },
      target: { nodeId: 'sc', portId: 'in' },
      sourceType: 'cv',
      targetType: 'audio',
    } as never;
    const second = buildPatchSnapshot(patch as never, resolveDef, memoFrom(first, { edges: ['e1'] }));
    const e2 = second.edges.find((e) => e.id === 'e2')!;
    expect(e2.sourceType).toBe('cv');
    expect(e2).not.toBe(first.edges.find((e) => e.id === 'e2'));
    // The PREVIOUS snapshot's entry is untouched (no in-place retype).
    expect(first.edges.find((e) => e.id === 'e2')!.sourceType).toBe('audio');
  });

  it('an upstream UNPATCH reverts the pass-through edge to its declared type', () => {
    const { patch } = passThroughPatch();
    patch.edges['e1'] = {
      id: 'e1',
      source: { nodeId: 'lfo', portId: 'phase0' },
      target: { nodeId: 'sc', portId: 'in' },
      sourceType: 'cv',
      targetType: 'audio',
    } as never;
    const first = buildPatchSnapshot(patch as never, resolveDef);
    expect(first.edges.find((e) => e.id === 'e2')!.sourceType).toBe('cv');

    delete patch.edges['e1'];
    const second = buildPatchSnapshot(patch as never, resolveDef, memoFrom(first, { edges: ['e1'] }));
    // A naive identity-reuse of e2 would leave the stale adopted 'cv' here.
    expect(second.edges.find((e) => e.id === 'e2')!.sourceType).toBe('audio');
  });

  it('non-adopting edges ARE identity-reused when not dirty', () => {
    const { patch } = freshPatch();
    addNode(patch, 'a');
    addNode(patch, 'b');
    addEdge(patch, 'plain', 'a', 'b');
    const resolveNone = () => undefined;
    const first = buildPatchSnapshot(patch as never, resolveNone);
    const second = buildPatchSnapshot(patch as never, resolveNone, memoFrom(first, { nodes: ['a'] }));
    expect(second.edges[0]).toBe(first.edges[0]);
  });
});

// ───────────────────── The in-place patch (performance review finding 3) ─────────────────────
//
// A knob drag commits once per animation frame. The bus used to walk every node
// and edge through the SyncedStore proxy and re-sort on each commit; now, when
// every dirty id is an in-place change to an entry both builds hold, it copies
// the previous arrays and rebuilds only the dirty slots. The output must be the
// SAME as the walk's — entry for entry, and by identity — which these pin.
describe('snapshot bus: the in-place patch gives exactly the walk', () => {
  // A failed assertion must not leave Object.entries wrapped for the next test.
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Count walks of the live maps: `Object.entries(patch.nodes | patch.edges)`. */
  function countWalks(patch: ReturnType<typeof freshPatch>['patch']) {
    const nodesMap = getYjsDoc(patch).getMap('nodes');
    const edgesMap = getYjsDoc(patch).getMap('edges');
    const real = Object.entries;
    let walks = 0;
    let inside = false;
    const spy = vi.spyOn(Object, 'entries').mockImplementation((o: object) => {
      // A proxy over the root map — compare by the Y type behind it. Guarded:
      // the lookup itself may enumerate.
      if (!inside) {
        inside = true;
        try {
          const y = getYjsValue(o as never);
          if (y === nodesMap || y === edgesMap) walks++;
        } finally {
          inside = false;
        }
      }
      return real(o as never);
    });
    return { walks: () => walks, restore: () => spy.mockRestore() };
  }

  it('a param write does NOT walk the live maps, and reuses every other entry', () => {
    const { patch, ydoc } = freshPatch();
    for (const id of ['a', 'b', 'c']) addNode(patch, id);
    addEdge(patch, 'e1', 'a', 'b');
    const bus = createSnapshotBus({ patch: patch as never, ydoc });
    const before = bus.current();
    const counter = countWalks(patch);
    ydoc.transact(() => {
      patch.nodes['b']!.params['freq'] = 0.25;
    });
    const after = bus.current();
    counter.restore();
    expect(counter.walks(), 'no walk of nodes or edges').toBe(0);
    expect(after.nodes.map((n) => n.id)).toEqual(['a', 'b', 'c']);
    expect(after.nodes[1]!.params['freq']).toBe(0.25);
    expect(after.nodes[0]).toBe(before.nodes[0]);
    expect(after.nodes[2]).toBe(before.nodes[2]);
    expect(after.edges[0]).toBe(before.edges[0]);
    // Fresh wrapper arrays every emit, as before.
    expect(after.nodes).not.toBe(before.nodes);
    expect(after.edges).not.toBe(before.edges);
    bus.dispose();
  });

  it('NEGATIVE CONTROL — an add DOES walk (the counter can see a walk)', () => {
    const { patch, ydoc } = freshPatch();
    addNode(patch, 'a');
    const bus = createSnapshotBus({ patch: patch as never, ydoc });
    bus.current();
    const counter = countWalks(patch);
    addNode(patch, 'b');
    bus.current();
    counter.restore();
    expect(counter.walks()).toBeGreaterThan(0);
    expect(bus.current().nodes.map((n) => n.id)).toEqual(['a', 'b']);
    bus.dispose();
  });

  it('a consumer sorting or pushing the array it was handed cannot corrupt the next build', () => {
    const { patch, ydoc } = freshPatch();
    for (const id of ['a', 'b', 'c']) addNode(patch, id);
    const bus = createSnapshotBus({ patch: patch as never, ydoc });
    const handed = bus.current().nodes as ModuleNode[];
    handed.reverse();
    handed.push({ ...handed[0]!, id: 'ghost' });
    ydoc.transact(() => {
      patch.nodes['a']!.params['p'] = 1;
    });
    expect(bus.current().nodes.map((n) => n.id)).toEqual(['a', 'b', 'c']);
    bus.dispose();
  });

  it('an entry whose id disagrees with its key keeps the walk, and stays right', () => {
    // The patch finds a dirty KEY by entry ID, so a rack holding such an entry
    // walks on every build — even when the write is to a DIFFERENT node.
    const { patch, ydoc } = freshPatch();
    addNode(patch, 'a');
    patch.nodes['key-k'] = { id: 'not-k', type: 'analogVco', domain: 'audio', position: { x: 0, y: 0 }, params: {} };
    const bus = createSnapshotBus({ patch: patch as never, ydoc });
    bus.current();
    const counter = countWalks(patch);
    ydoc.transact(() => {
      patch.nodes['a']!.params['p'] = 0.5;
    });
    const snap = bus.current();
    counter.restore();
    expect(counter.walks(), 'a mismatched key anywhere forces the walk').toBeGreaterThan(0);
    expect(snap).toEqual(buildPatchSnapshot(patch as never));
    bus.dispose();
  });

  it('an in-place write of a node\'s id field walks and re-sorts', () => {
    const { patch, ydoc } = freshPatch();
    for (const id of ['a', 'k', 'm']) addNode(patch, id);
    const bus = createSnapshotBus({ patch: patch as never, ydoc });
    bus.current();
    ydoc.transact(() => {
      patch.nodes['k']!.id = 'zz';
    });
    expect(bus.current().nodes.map((n) => n.id)).toEqual(['a', 'm', 'zz']);
    expect(bus.current()).toEqual(buildPatchSnapshot(patch as never));
    bus.dispose();
  });

  it('a pass-through retyped IN PLACE drops its derived cable type (found by the test below)', () => {
    // SCALER.out adopts `cv` from an LFO upstream. Retyping the SCALER node in
    // place (cables left on) means its `out` no longer adopts, so the cable's
    // type must fall back to the stored `audio`. The resolver's copy carrying
    // `cv` used to be reused forever, by the walk as much as by the patch.
    const defs: Record<string, unknown> = {
      scaler: { inputs: [{ id: 'in', type: 'audio', accepts: ['cv'] }], outputs: [{ id: 'out', type: 'audio', adoptsUpstreamFrom: 'in' }] },
      lfo: { inputs: [], outputs: [{ id: 'phase0', type: 'cv' }] },
      lines: { inputs: [{ id: 'orient', type: 'cv' }], outputs: [] },
    };
    const resolveDef = (t: string) => defs[t] as never;
    const { patch, ydoc } = freshPatch();
    addNode(patch, 'lfo', 'lfo');
    addNode(patch, 'sc', 'scaler');
    addNode(patch, 'ln', 'lines');
    patch.edges['up'] = { id: 'up', source: { nodeId: 'lfo', portId: 'phase0' }, target: { nodeId: 'sc', portId: 'in' }, sourceType: 'cv', targetType: 'audio' };
    patch.edges['down'] = { id: 'down', source: { nodeId: 'sc', portId: 'out' }, target: { nodeId: 'ln', portId: 'orient' }, sourceType: 'audio', targetType: 'cv' };
    const bus = createSnapshotBus({ patch: patch as never, ydoc, resolveDef });
    expect(bus.current().edges.find((e) => e.id === 'down')!.sourceType).toBe('cv');
    ydoc.transact(() => {
      patch.nodes['sc']!.type = 'analogVco';
    });
    expect(bus.current().edges.find((e) => e.id === 'down')!.sourceType).toBe('audio');
    expect(bus.current()).toEqual(buildPatchSnapshot(patch as never, resolveDef));
    bus.dispose();
  });

  /** Deterministic PRNG so a failure replays exactly. */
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

  for (const seed of [1, 2, 3, 4, 5]) {
    it(`random edit sequence (seed ${seed}): content AND reuse identical to the walk`, () => {
      const rand = mulberry32(seed);
      const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
      const { patch, ydoc } = freshPatch();
      // The pass-through fixtures (SCALER's `out` adopts `in`), so retypes and
      // re-patches move resolved cable types and the copy-on-write path runs.
      const DEFS: Record<string, unknown> = {
        scaler: {
          inputs: [{ id: 'in', type: 'audio', accepts: ['cv', 'pitch', 'gate'] }],
          outputs: [{ id: 'out', type: 'audio', adoptsUpstreamFrom: 'in' }],
        },
        lfo: { inputs: [], outputs: [{ id: 'phase0', type: 'cv' }] },
        lines: { inputs: [{ id: 'orient', type: 'cv' }], outputs: [{ id: 'out', type: 'mono-video' }] },
        analogVco: { inputs: [], outputs: [{ id: 'out', type: 'audio' }] },
      };
      const resolveDef = (t: string) => DEFS[t] as never;
      const TYPES = ['analogVco', 'scaler', 'lfo', 'lines'];
      // [source type, port, target type, port, declared sourceType, targetType]
      const PORTS: [string, string, string, string, 'cv' | 'audio', 'cv' | 'audio'][] = [
        ['lfo', 'phase0', 'scaler', 'in', 'cv', 'audio'],
        ['scaler', 'out', 'lines', 'orient', 'audio', 'cv'],
        ['scaler', 'out', 'scaler', 'in', 'audio', 'audio'],
        ['analogVco', 'out', 'scaler', 'in', 'audio', 'audio'],
      ];
      let serial = 0;
      const spawn = (type: string, valid = true): void => {
        const id = `n${String(serial++).padStart(3, '0')}`;
        patch.nodes[id] = {
          id,
          ...(valid ? { type } : {}),
          domain: type === 'lines' ? 'video' : 'audio',
          position: { x: 0, y: 0 },
          params: { a: rand() },
          data: { k: 1 },
        } as never;
      };
      for (let i = 0; i < 12; i++) spawn(TYPES[i % TYPES.length]!);
      const bus = createSnapshotBus({ patch: patch as never, ydoc, resolveDef });

      // A reference memo fed by the SAME observeDeep rule the bus uses.
      const dirty = { nodes: new Set<string>(), edges: new Set<string>() };
      const collect = (which: 'nodes' | 'edges') => (events: Array<Y.YEvent<Y.AbstractType<unknown>>>) => {
        for (const ev of events) {
          if (ev.path.length === 0) for (const key of ev.changes.keys.keys()) dirty[which].add(key);
          else dirty[which].add(String(ev.path[0]));
        }
      };
      ydoc.getMap('nodes').observeDeep(collect('nodes'));
      ydoc.getMap('edges').observeDeep(collect('edges'));
      let prev = bus.current();
      const counter = countWalks(patch);

      const ids = () => Object.keys(patch.nodes);
      const ops: Array<() => void> = [
        // weighted toward the knob-drag shape
        () => { const id = pick(ids()); if (patch.nodes[id]?.params) patch.nodes[id]!.params['a'] = rand(); },
        () => { const id = pick(ids()); if (patch.nodes[id]?.params) patch.nodes[id]!.params['a'] = rand(); },
        () => { const id = pick(ids()); if (patch.nodes[id]?.params) patch.nodes[id]!.params[`p${serial % 3}`] = rand(); },
        () => { const id = pick(ids()); const d = patch.nodes[id]?.data as Record<string, unknown> | undefined; if (d) d.k = rand(); },
        () => { const id = pick(ids()); if (patch.nodes[id]?.position) patch.nodes[id]!.position.x = rand(); },
        () => spawn(pick(TYPES)),
        () => spawn(pick(TYPES), false), // half-applied: no type
        () => { const id = pick(ids()); const n = patch.nodes[id]; if (n && !n.type) n.type = pick(TYPES); },
        () => { const id = pick(ids()); if (patch.nodes[id] && rand() < 0.5) delete patch.nodes[id]; },
        () => { const id = pick(ids()); if (patch.nodes[id]) patch.nodes[id] = { id, type: pick(TYPES), domain: 'audio', position: { x: 1, y: 1 }, params: {} } as never; },
        () => { const id = pick(ids()); if (patch.nodes[id]?.type) patch.nodes[id]!.type = pick(TYPES); },
        () => {
          const [st, sp, tt, tp, sType, tType] = pick(PORTS);
          const src = ids().filter((k) => patch.nodes[k]?.type === st);
          const dst = ids().filter((k) => patch.nodes[k]?.type === tt);
          if (!src.length || !dst.length) return;
          const id = `e${String(serial++).padStart(3, '0')}`;
          patch.edges[id] = { id, source: { nodeId: pick(src), portId: sp }, target: { nodeId: pick(dst), portId: tp }, sourceType: sType, targetType: tType };
        },
        () => { const ek = Object.keys(patch.edges); if (ek.length) delete patch.edges[pick(ek)]; },
      ];

      let patched = 0;
      let adopted = 0;
      for (let step = 0; step < 300; step++) {
        dirty.nodes = new Set();
        dirty.edges = new Set();
        const n = 1 + Math.floor(rand() * 3);
        const walksBefore = counter.walks();
        ydoc.transact(() => {
          for (let k = 0; k < n; k++) pick(ops)();
        });
        if (counter.walks() === walksBefore) patched++;
        const snap = bus.current();
        // CONTENT: the same as a from-scratch build.
        expect(snap, `step ${step}`).toEqual(buildPatchSnapshot(patch as never, resolveDef));
        if (snap.edges.some((e, i) => e.sourceType !== (patch.edges[e.id]?.sourceType ?? 'audio') && i >= 0)) adopted++;
        // A transaction that changed nothing emits nothing: no new build.
        if (snap === prev) continue;
        // REUSE: the same identity decisions as the walk with the same memo.
        const ref = buildPatchSnapshot(patch as never, resolveDef, {
          prevNodesById: new Map(prev.nodes.map((x) => [x.id, x])),
          prevEdgesById: new Map(prev.edges.map((x) => [x.id, x])),
          dirtyNodeIds: dirty.nodes,
          dirtyEdgeIds: dirty.edges,
          fullRebuild: false,
        });
        expect(snap.nodes.length).toBe(ref.nodes.length);
        const prevN = new Set<unknown>(prev.nodes);
        const prevE = new Set<unknown>(prev.edges);
        snap.nodes.forEach((x, i) => {
          expect(prevN.has(x), `step ${step} node ${x.id} reuse`).toBe(prevN.has(ref.nodes[i]));
          if (prevN.has(x)) expect(x).toBe(ref.nodes[i]);
        });
        snap.edges.forEach((x, i) => {
          expect(prevE.has(x), `step ${step} edge ${x.id} reuse`).toBe(prevE.has(ref.edges[i]));
          if (prevE.has(x)) expect(x).toBe(ref.edges[i]);
        });
        prev = snap;
      }
      counter.restore();
      // The sequence must exercise the patch path (a transaction with no walk)
      // as well as the walk, or the equality above proves nothing about it.
      expect(patched, 'transactions served by the in-place patch').toBeGreaterThan(50);
      expect(300 - patched, 'transactions that walked').toBeGreaterThan(20);
      expect(adopted, 'snapshots carrying a re-typed pass-through cable').toBeGreaterThan(0);
      bus.dispose();
    });
  }
});

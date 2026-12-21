// LIVE GRAPH INDEX — O(1) answers to the questions the scheduler tick keeps
// asking the live patch: "is this jack patched?" and "which node is the
// TIMELORDE / the first MIXMSTRS?".
//
// ── WHY IT EXISTS ───────────────────────────────────────────────────────────
// Those questions used to be answered by `Object.values(livePatch.edges)` or
// `Object.values(livePatch.nodes)` straight off the SyncedStore proxy. The
// proxy materialises EVERY entry on each call, even when the loop exits on the
// first one, and the callers sit on the 25 ms scheduler tick (some on an 8 ms
// interval). The pinned CLIPPLAYER and TIMELORDE live in every rack, so every
// rack paid it, whether anything played or not: about 2 ms a tick on a 100-node
// rack (the 2026-12-19 performance review, finding 2). The answers only change
// when the graph does, so they are built once per change, in one pass, and
// looked up after that.
//
// ── EXACTLY THE OLD ANSWERS ─────────────────────────────────────────────────
// - `liveInputConnected` / `liveOutputConnected` answer what
//   `isInputPortConnected(Object.values(livePatch.edges), …)` and its output
//   mirror answered, from the same live doc.
// - `liveEdgeInto` / `liveSourceOf` return the edge (or its source) that a
//   scan stopping at the first edge landing on the port returned.
// - `liveNodeKeysOfType` lists node keys in the order
//   `Object.values(livePatch.nodes)` visits them, so "the first TIMELORDE" and
//   "the first MIXMSTRS" stay the SAME node the old scans returned (MIXMSTRS is
//   multi-instance; order is behaviour, not cosmetics).
//
// ── WHEN THE CACHE IS DROPPED ───────────────────────────────────────────────
// - Edges: any change at or under the edges map (`observeDeep`).
// - Nodes: a root-level add / replace / delete, or an in-place write of a
//   node's `type` key (Canvas repairs a pinned node's type in place).
//   A param write — a knob drag — leaves the node index alone.
// - A rebound doc (`bindRackspace`): the index belongs to one Y.Doc and is
//   rebuilt for the next one.
// - Inside a transaction, or while its observers are still running
//   (`_transactionCleanups` non-empty), the observers above may not have fired
//   yet, so the answer is computed fresh from the proxy and not stored. Every
//   caller today runs outside transactions; this keeps a future one correct.
//
// Reads go through the store's live `patch` / `ydoc` bindings, never a
// captured proxy, so a same-session load or a rackspace swap is seen at once.

import type * as Y from 'yjs';
import { patch as livePatch, ydoc as liveYdoc } from './store';

type LiveEdge = {
  source?: { nodeId?: string; portId?: string };
  target?: { nodeId?: string; portId?: string };
};
type LiveNode = { type?: string };

/** nodeId → the port ids on it that a cable touches. Nested rather than a
 *  joined string key so a lookup allocates nothing on the tick. */
type PortIndex = Map<string, Set<string>>;

interface Endpoint {
  nodeId: string;
  portId: string;
}

interface EdgeIndex {
  /** Every edge TARGET (patched inputs). */
  inputs: PortIndex;
  /** Every edge SOURCE (patched outputs). */
  outputs: PortIndex;
  /** target nodeId → target portId → the KEY of the FIRST edge (in live map
   *  order) landing there — the edge a scan returning on the first match
   *  found. */
  firstInto: Map<string, Map<string, string>>;
}

function addPort(index: PortIndex, nodeId: string, portId: string): void {
  const ports = index.get(nodeId);
  if (ports) ports.add(portId);
  else index.set(nodeId, new Set([portId]));
}

let boundDoc: Y.Doc | null = null;
let edgeIndex: EdgeIndex | null = null;
let nodeKeysByType: Map<string, readonly string[]> | null = null;

const EMPTY: readonly string[] = Object.freeze([]);

function onEdgesDeep(): void {
  edgeIndex = null;
}

function onNodesDeep(events: Array<Y.YEvent<Y.AbstractType<unknown>>>): void {
  if (!nodeKeysByType || !boundDoc) return;
  const nodesMap = boundDoc.getMap('nodes');
  for (const ev of events) {
    // Root-level add / replace / delete of a node entry.
    if (ev.target === nodesMap) {
      nodeKeysByType = null;
      return;
    }
    // An in-place write ON a node entry (its direct keys). Only `type`
    // changes what the index answers; params / data / position do not.
    if (ev.target._item?.parent === nodesMap) {
      const keys = (ev as Y.YMapEvent<unknown>).keysChanged;
      if (keys?.has('type')) {
        nodeKeysByType = null;
        return;
      }
    }
  }
}

/** Point the index at the store's current doc. Returns false while a
 *  transaction (or its observer phase) is open — the cache may be stale then. */
function bind(): boolean {
  const doc = liveYdoc;
  if (doc !== boundDoc) {
    if (boundDoc) {
      try {
        boundDoc.getMap('edges').unobserveDeep(onEdgesDeep);
        boundDoc.getMap('nodes').unobserveDeep(onNodesDeep);
      } catch {
        /* the previous doc may already be destroyed */
      }
    }
    boundDoc = doc;
    edgeIndex = null;
    nodeKeysByType = null;
    doc.getMap('edges').observeDeep(onEdgesDeep);
    doc.getMap('nodes').observeDeep(onNodesDeep);
  }
  return doc._transaction === null && doc._transactionCleanups.length === 0;
}

function buildEdgeIndex(): EdgeIndex {
  const inputs: PortIndex = new Map();
  const outputs: PortIndex = new Map();
  const firstInto = new Map<string, Map<string, string>>();
  for (const [key, edge] of Object.entries(livePatch.edges) as [string, LiveEdge | undefined][]) {
    if (!edge) continue;
    const t = edge.target;
    if (t && typeof t.nodeId === 'string' && typeof t.portId === 'string') {
      addPort(inputs, t.nodeId, t.portId);
      let ports = firstInto.get(t.nodeId);
      if (!ports) firstInto.set(t.nodeId, (ports = new Map()));
      // The FIRST edge wins, as the scans' early return did.
      if (!ports.has(t.portId)) ports.set(t.portId, key);
    }
    const s = edge.source;
    if (s && typeof s.nodeId === 'string' && typeof s.portId === 'string') {
      addPort(outputs, s.nodeId, s.portId);
    }
  }
  return { inputs, outputs, firstInto };
}

function buildNodeIndex(): Map<string, readonly string[]> {
  const byType = new Map<string, string[]>();
  for (const [key, n] of Object.entries(livePatch.nodes) as [string, LiveNode | undefined][]) {
    if (!n || typeof n.type !== 'string') continue;
    const list = byType.get(n.type);
    if (list) list.push(key);
    else byType.set(n.type, [key]);
  }
  return byType;
}

function edges(): EdgeIndex {
  if (!bind()) return buildEdgeIndex();
  return (edgeIndex ??= buildEdgeIndex());
}

function nodes(): Map<string, readonly string[]> {
  if (!bind()) return buildNodeIndex();
  return (nodeKeysByType ??= buildNodeIndex());
}

/** True iff some live edge lands on (nodeId, portId). The indexed form of
 *  `isInputPortConnected(Object.values(livePatch.edges), nodeId, portId)`. */
export function liveInputConnected(nodeId: string, portId: string): boolean {
  return edges().inputs.get(nodeId)?.has(portId) ?? false;
}

/** True iff some live edge leaves (nodeId, portId). The indexed form of
 *  `isOutputPortConnected(Object.values(livePatch.edges), nodeId, portId)`. */
export function liveOutputConnected(nodeId: string, portId: string): boolean {
  return edges().outputs.get(nodeId)?.has(portId) ?? false;
}

/** The first live edge (in live map order) landing on (nodeId, portId), read
 *  through the live proxy — the edge a scan returning on the first match
 *  found — or undefined when the port is unpatched. */
export function liveEdgeInto(nodeId: string, portId: string): (typeof livePatch.edges)[string] | undefined {
  const key = edges().firstInto.get(nodeId)?.get(portId);
  return key === undefined ? undefined : livePatch.edges[key];
}

/** The source of `liveEdgeInto(nodeId, portId)`, or null. A fresh object each
 *  call. */
export function liveSourceOf(nodeId: string, portId: string): Endpoint | null {
  const e = liveEdgeInto(nodeId, portId) as LiveEdge | undefined;
  const s = e?.source;
  if (!s || typeof s.nodeId !== 'string' || typeof s.portId !== 'string') return null;
  return { nodeId: s.nodeId, portId: s.portId };
}

/** Keys of the live nodes of `type`, in `Object.values(livePatch.nodes)`
 *  order. Read each node through `livePatch.nodes[key]`. The array is shared:
 *  do not mutate it. */
export function liveNodeKeysOfType(type: string): readonly string[] {
  return nodes().get(type) ?? EMPTY;
}

/** The first live node of `type` — the node `Object.values(livePatch.nodes)
 *  .find((n) => n?.type === type)` returned — read through the live proxy. */
export function firstLiveNodeOfType(type: string): (typeof livePatch.nodes)[string] | undefined {
  const key = liveNodeKeysOfType(type)[0];
  return key === undefined ? undefined : livePatch.nodes[key];
}

/** Drop the cache and detach — TEST ONLY. */
export function __resetLiveGraphIndexForTest(): void {
  if (boundDoc) {
    try {
      boundDoc.getMap('edges').unobserveDeep(onEdgesDeep);
      boundDoc.getMap('nodes').unobserveDeep(onNodesDeep);
    } catch {
      /* ignore */
    }
  }
  boundDoc = null;
  edgeIndex = null;
  nodeKeysByType = null;
}

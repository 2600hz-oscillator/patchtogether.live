// ORIGIN-TAGGED MUTATION SEAM (Phase 3a / FW2).
//
// The single shared primitive for editing a patch node's live Yjs state. Every
// write goes through one `ydoc.transact(fn, origin)` so it:
//   - rides the Y.Doc to rack-mates (collab), and
//   - registers on the local UndoManager — but ONLY when tagged LOCAL_ORIGIN.
//
// WHY THIS EXISTS — the undo bypass it closes
// The UndoManager (graph/store.ts) is configured with
// `trackedOrigins: new Set([LOCAL_ORIGIN])`. It therefore captures an edit for
// Cmd-Z ONLY when that edit's transaction was tagged with LOCAL_ORIGIN. Any
// write that does NOT pass LOCAL_ORIGIN — a bare `patch.nodes[id].params[p] = v`
// (SyncedStore's proxy transacts with NO origin), or a transact tagged with some
// other origin — is silently NOT undoable. Across ~141 card call-sites this is
// the difference between "Cmd-Z reverts my knob turn" and "Cmd-Z does nothing".
//
// `origin` is the real axis here, not a boolean "undoable" flag:
//   - default `LOCAL_ORIGIN`  → tracked → UNDOABLE (the overwhelmingly common case),
//   - any non-tracked origin  → not tracked → DELIBERATELY non-undoable (e.g. a
//     programmatic / reconciler write that must not pollute the user's undo stack).
//
// This GENERALIZES three partial helpers that already implement the exact
// pattern — control-surface.ts `mutateSurface`, control-surface-params.ts's
// in-transact re-resolve, and electra/host.ts `writeParam` — into one shared
// API. (Migrating those + the ~141 card call-sites onto this seam is Phase 5;
// this PR builds + tests the primitive only.)
//
// CRITICAL — never reassign an integrated Y type ([[yjs-save-load-real-ydoc]])
// `fn` receives the LIVE node, re-read from `patch.nodes[nodeId]` INSIDE the
// transaction, and MUST mutate it IN PLACE (set a key, push/splice an array).
// It must NEVER rebuild-and-reassign an array/object that holds already-
// integrated Y types (e.g. `live.data = {...live.data, x}` or
// `live.params = {...live.params}`) — Yjs throws "Type already integrated".
// Re-reading inside the transact also guards against a remote write having
// swapped the node's backing types out between render and mutation.
//
// `patch` / `ydoc` / `LOCAL_ORIGIN` are imported as LIVE ESM bindings from the
// store. `bindRackspace()` REASSIGNS the `patch` / `ydoc` `let` exports when the
// user enters a different rackspace, so we must read them live on every call —
// which importing the bindings (rather than capturing them once) gives us for
// free: each `ydoc.transact(...)` / `patch.nodes[...]` reads the current value.

import { patch, ydoc, LOCAL_ORIGIN } from '$lib/graph/store';
import { isDeviceSlotId } from '$lib/graph/device-slots';
import { leaveLanes } from '$lib/graph/lane-order';
import { recordingBlocksRemoval } from '$lib/graph/recording-lock';
import type { Edge, ModuleNode } from '$lib/graph/types';
import type { RackGraph } from '$lib/graph/rack-graph';
import {
  planDeleteBridge,
  type BridgeResolveDef,
  type RefusedBridge,
} from '$lib/graph/delete-bridge';

export type { BridgeResolveDef };

/** Options shared by the mutation helpers. */
export interface MutateOptions {
  /**
   * Yjs transaction origin. Defaults to `LOCAL_ORIGIN` (tracked by the
   * UndoManager → the edit is undoable). Pass a different (non-tracked) origin
   * to make a DELIBERATELY non-undoable write — e.g. a programmatic reconciler
   * edit that should not land on the user's Cmd-Z stack.
   */
  origin?: unknown;
}

/**
 * Mutate the live node `nodeId` inside one origin-tagged Yjs transaction.
 *
 * `fn` receives the LIVE node (re-read from `patch.nodes[nodeId]` INSIDE the
 * transaction) and must mutate it IN PLACE — never reassign an integrated Y
 * type (see the file header). When `nodeId` is absent, the call is a safe
 * no-op (and opens no transaction, so it adds no undo churn).
 *
 * @param nodeId  the patch node to edit
 * @param fn      in-place mutator, given the live node
 * @param options `{ origin = LOCAL_ORIGIN }` — the transaction origin
 */
export function mutateNode(
  nodeId: string,
  fn: (node: ModuleNode) => void,
  { origin = LOCAL_ORIGIN }: MutateOptions = {},
): void {
  ydoc.transact(() => {
    const live = patch.nodes[nodeId] as ModuleNode | undefined;
    if (!live) return; // node gone (deleted / not yet synced) → safe no-op
    fn(live);
  }, origin);
}

/**
 * Set a single flat param (`node.params[paramId] = value`) on `nodeId` inside
 * one origin-tagged transaction. The undoable common case for a knob/slider
 * write; equivalent to the bare proxy assignment but tagged so it lands on the
 * undo stack (or, with a non-tracked `origin`, deliberately does not). No-op
 * when the node is absent.
 *
 * Writes IN PLACE onto the live `params` map — never reassigns it.
 *
 * @param nodeId  the patch node
 * @param paramId the flat param key (`node.params[paramId]`)
 * @param value   the new numeric value
 * @param options `{ origin = LOCAL_ORIGIN }`
 */
export function setNodeParam(
  nodeId: string,
  paramId: string,
  value: number,
  options: MutateOptions = {},
): void {
  mutateNode(
    nodeId,
    (live) => {
      live.params[paramId] = value; // set a single key in place
    },
    options,
  );
}

/**
 * Set (or clear) the SOURCE module's "control colour" — `node.data.controlColor`
 * — a 6-digit uppercase hex string (e.g. `'F45C51'`). This is the per-module tag
 * colour that the Control Surface / ElectraControl stripes + the Electra preset
 * all read LIVE as PASSTHROUGH (they never copy it). A `null` hex deletes the
 * key, reverting the module to its auto default (control-color.ts
 * defaultColorFor). No-op when the node is absent.
 *
 * Writes a SINGLE key in place onto the live `data` map — never reassigns it
 * (the [[yjs-save-load-real-ydoc]] "Type already integrated" trap). It is a
 * one-time user action (right-click → pick), never a per-frame write, so there
 * is no update-storm risk ([[cv-modulation-live-store-write-storm]]).
 *
 * @param nodeId the SOURCE module whose tag colour to set
 * @param hex    the 6-digit uppercase hex, or `null` to clear (auto default)
 * @param options `{ origin = LOCAL_ORIGIN }` — the transaction origin
 */
export function setControlColor(
  nodeId: string,
  hex: string | null,
  options: MutateOptions = {},
): void {
  mutateNode(
    nodeId,
    (live) => {
      if (!live.data) live.data = {};
      if (hex === null) {
        delete live.data.controlColor; // clear → revert to auto default
      } else {
        live.data.controlColor = hex; // set a single key in place
      }
    },
    options,
  );
}

/**
 * Delete node `nodeId` + every edge touching it, in ONE origin-tagged
 * transaction — the shared DELETE path (workflow-mode P1).
 *
 * PINNED-NODE GUARD: a node carrying `data.pinned === true` (a workflow
 * rackspace's always-on M/E/C drawer singleton — see
 * graph/workflow-pins.ts) is REFUSED: the call is a no-op and returns
 * false. Pinned modules are structural to a workflow rack (like
 * TIMELORDE's def-level `undeletable`, but a NODE-level flag, since the
 * same types remain freely deletable as ordinary canvas cards). The
 * def-level `undeletable` check stays in Canvas.deleteNode (it needs the
 * registry); this guard is the layer every programmatic delete shares.
 *
 * RESERVED DEVICE-SLOT GUARD (native-shell P1): a node sitting at a reserved
 * slot id (`graph/device-slots.ts`) is refused the same way, and it is a
 * SEPARATE mechanism on purpose. `data.pinned` is not available to every slot:
 * it is also the canvas-HIDE bit (`isCanvasHiddenNode` = `pinned || hiddenCard`),
 * so pinning an OUTPUT slot would delete the card the operator presents from.
 * The reserved-id check is the one guard that works for both kinds — and unlike
 * a data flag it cannot be cleared by a peer write, because the id is the key
 * rather than a value stored under it.
 *
 * Both re-reads happen INSIDE the transaction (same discipline as
 * mutateNode) so a remote write can't slip a pinned node into a delete
 * that was validated against a stale render.
 *
 * @param nodeId  the patch node to delete
 * @param options `{ origin = LOCAL_ORIGIN }` — the transaction origin
 * @returns true when the node was deleted; false when absent, pinned, or a
 *          reserved device slot.
 */
export function removePatchNode(
  nodeId: string,
  { origin = LOCAL_ORIGIN }: MutateOptions = {},
): boolean {
  let removed = false;
  ydoc.transact(() => {
    removed = removeNodeFrom(patch as unknown as RackGraph, nodeId);
  }, origin);
  return removed;
}

/** `removePatchNode`'s write, on any rack: the live one inside a transact, or a
 *  plain copy for a preview. */
function removeNodeFrom(rack: RackGraph, nodeId: string): boolean {
  const live = rack.nodes[nodeId];
  if (!live) return false; // node gone → safe no-op
  if (live.data?.pinned === true) return false; // pinned → refuse
  if (isDeviceSlotId(nodeId)) return false; // reserved device slot → refuse
  if (recordingBlocksRemoval([nodeId])) return false; // a take is being recorded → refuse
  // Drop every edge touching the doomed node first so the engine sees a
  // clean disconnect before disposal (mirrors Canvas.deleteNode).
  for (const [eid, edge] of Object.entries(rack.edges)) {
    if (!edge) continue;
    if (edge.source.nodeId === nodeId || edge.target.nodeId === nodeId) {
      delete rack.edges[eid];
    }
  }
  leaveLanes([nodeId], rack);
  delete rack.nodes[nodeId];
  return true;
}

/**
 * Clear rack: every cable and every module, in one undo step. Two kinds of
 * module stay:
 *   - PINNED workflow singletons, which are structural to a rack. Their cables
 *     still go (Clear = unpatch everything).
 *   - RESERVED DEVICE SLOTS, by their id rather than a data flag: an OUTPUT slot
 *     cannot carry `data.pinned` without losing the card it presents from (see
 *     device-slots.ts), and deleting the id would retire the registries that own
 *     the camera's MediaStream.
 * While a module in the rack is recording, nothing is cleared at all.
 */
export function removeAllPatchNodes(): void {
  if (recordingBlocksRemoval(Object.keys(patch.nodes))) return;
  ydoc.transact(() => {
    for (const id of Object.keys(patch.edges)) delete patch.edges[id];
    for (const [id, node] of Object.entries(patch.nodes)) {
      if (node?.data?.pinned === true || isDeviceSlotId(id)) continue;
      leaveLanes([id]);
      delete patch.nodes[id];
    }
  }, LOCAL_ORIGIN);
}

/** What `removePatchNodeBridging` reports back to its caller. */
export interface BridgingDeleteOutcome {
  /** Edges written to re-join upstream directly to downstream. */
  bridged: Edge[];
  /** Bridge candidates the cable lattice refused, with the validator's reason. */
  refused: RefusedBridge[];
}

/**
 * Delete node `nodeId` and, when it is a scoped 1-in/1-out PASS-THROUGH with
 * BOTH sides patched, RE-JOIN its upstream directly to each of its downstream
 * targets — all inside ONE origin-tagged transaction (#1821).
 *
 * Owner: *"if a backdraft is patched through a video output into a sourcery, and
 * i delete the video output, now backdraft out is patched to sourcery."*
 *
 * ⚠ ONE UNDO ENTRY, and the mechanism is NESTING rather than a second policy.
 * `Y.UndoManager` opens a stack item per TRANSACTION, and `ydoc.transact(f, o)`
 * only creates a `Transaction` when none is open — an inner `transact` joins the
 * outer one. So the delete and the bridge are written in this one transact, a
 * caller already inside one adds no second entry, and a single Cmd-Z restores
 * the node AND removes the bridge. (Do NOT lean on the UndoManager's 500 ms
 * `captureTimeout` to merge two separate transacts — that is wall-clock
 * dependent and any `stopCapturing()` breaks it.)
 *
 * ⚠ THE PLAN IS COMPUTED INSIDE THE TRANSACTION, exactly like `mutateNode`'s
 * live re-read and for the same reason: a remote write may have moved a cable
 * between the render that offered the delete and the delete itself, and a plan
 * built outside would bridge a chain that no longer exists.
 *
 * Falls back to the plain delete — behaviour byte-identical to
 * `removePatchNode` — for every ordinary case: an out-of-scope type, a module
 * that is not a 1-in/1-out pass-through, either side unpatched, and the
 * SELF-PATCH case. See `delete-bridge.ts` for why each of those is not a bridge.
 *
 * @returns `null` when nothing happened (node absent, pinned, or recording); otherwise what
 *          was bridged and what the lattice refused, so the caller can surface it.
 */
export function removePatchNodeBridging(
  nodeId: string,
  resolveDef: BridgeResolveDef,
  { origin = LOCAL_ORIGIN }: MutateOptions = {},
): BridgingDeleteOutcome | null {
  let outcome: BridgingDeleteOutcome | null = null;
  ydoc.transact(() => {
    outcome = removeNodeBridgingFrom(patch as unknown as RackGraph, nodeId, resolveDef);
  }, origin);
  return outcome;
}

/** `removePatchNodeBridging`'s write, on any rack: the live one inside a
 *  transact, or a plain copy for a preview. */
export function removeNodeBridgingFrom(
  rack: RackGraph,
  nodeId: string,
  resolveDef: BridgeResolveDef,
): BridgingDeleteOutcome | null {
  const plan = planDeleteBridge(
    nodeId,
    Object.values(rack.nodes) as ModuleNode[],
    Object.values(rack.edges) as (Edge | undefined)[],
    resolveDef,
  );
  // The delete itself is ALWAYS the shared primitive, with its refusals (absent,
  // pinned, a reserved device slot) — this never re-implements "drop the edges,
  // then the node".
  if (!removeNodeFrom(rack, nodeId)) return null;
  // ⚠ THE BRIDGE IS WRITTEN AFTER THE DELETE. `removeNodeFrom` drops every
  // cable touching the doomed node; the bridge touches neither endpoint, so it
  // would survive either ordering — but the engine reconciler reads a clean
  // disconnect before it sees the replacement, which is the ordering the rest
  // of the delete path already promises.
  for (const edge of plan?.bridgeEdges ?? []) rack.edges[edge.id] = edge;
  return { bridged: plan?.bridgeEdges ?? [], refused: plan?.refused ?? [] };
}

/**
 * Set (or clear) a node's rack-lock flag — `node.data.rackLocked` — the
 * virtual-rack Phase-2 "screwed down" state. When `true`, the card is snapped
 * onto the rack grid and made non-draggable by the flowNodes derivation
 * (Canvas.svelte); when cleared, the card floats freely again.
 *
 * NOTE the key is `rackLocked`, NOT `locked` — the Control Surface already owns
 * `node.data.locked` for its own box-freeze lock, and the two must not collide.
 *
 * Lock state is SHARED patch data (lives on the node, synced to rack-mates) —
 * NOT a per-user layout entry — so every collaborator sees a module that's been
 * screwed into a slot. The Canvas owns the SEPARATE side effect of snapping the
 * position (which CAN be per-user in multiplayer); this helper only writes the
 * boolean.
 *
 * Writes / deletes a SINGLE key in place on the live `data` map — never
 * reassigns it (the [[yjs-save-load-real-ydoc]] "Type already integrated" trap).
 * A one-time user action (right-click → Lock), so no update-storm risk.
 *
 * @param nodeId the module to lock / unlock
 * @param locked `true` to screw down, `false` to free-float
 * @param options `{ origin = LOCAL_ORIGIN }` — the transaction origin
 */
export function setNodeLocked(
  nodeId: string,
  locked: boolean,
  options: MutateOptions = {},
): void {
  mutateNode(
    nodeId,
    (live) => {
      if (!live.data) live.data = {};
      if (locked) {
        live.data.rackLocked = true; // set a single key in place
      } else {
        delete live.data.rackLocked; // clear → free-floating (the default)
      }
    },
    options,
  );
}

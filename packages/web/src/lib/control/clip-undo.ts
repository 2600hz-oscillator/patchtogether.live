// A launchpad-STYLE, origin-scoped undo/redo seam for clip-player PERSISTENT
// edits, driven from the CARD's control-strip ↶/↷ buttons (control-strip
// buttons 6/7, computer keys 6/7). It mirrors the single-pad Launchpad's own
// CC96/CC97 undo (`lpUndo` in launchpad-control): a `Y.UndoManager` over the
// patch's `nodes` Y.Map, scoped to a dedicated ORIGIN so it captures ONLY the
// card's own persistent clip edits (notes / scale / length / clip-div / swing /
// paste / scene-repeat / double / reverse) and NEVER a collaborator's edit
// (different origin) or a transient launch (no origin — see the card's
// queueLane, which transacts un-tagged).
//
// PER-CARD SCOPE (adversarial-review fix): the manager + its tracked origin are
// keyed by NODE id, so each clip-player card has its OWN undo stack. Undoing on
// card A must never revert card B's edit. A single shared manager/origin (the
// original design) leaked across sibling cards: a `Y.UndoManager` filters by
// `trackedOrigins`, so two cards transacting under the SAME origin would each
// capture the other's edit — undo A would pop B's change. Every card therefore
// gets a distinct per-node origin Symbol AND its own manager tracking only that
// origin, so the stacks are fully independent.
//
// THE SCREEN'S Cmd-Z SEES THESE STEPS TOO (owner, 2026-12-26). Each manager joins
// the shared order in edit-undo.ts, so Cmd-Z takes the most recent edit, clip or
// canvas. ↶ ↷ on a clip player still undo that player alone. The paragraph below
// is why the managers are separate; "never joins Cmd-Z" in it no longer holds.
//
// CONTROLLERS EDIT THROUGH HERE TOO (owner, 2026-12-26: one undo). The Launchpad,
// the Push 2 and the monome grid wrap each key event in `clipUndoGesture`, so a
// press is one step on the same stack as an edit made on the screen, and the
// Launchpad's own undo and redo buttons walk that stack.

import * as Y from 'yjs';
import { getYjsValue } from '@syncedstore/core';
import { patch, ydoc } from '$lib/graph/store';
import { joinEditUndo, latestEdit } from './edit-undo';

/** Per-node undo state: a distinct origin Symbol (so the manager captures ONLY
 *  this card's edits — never a sibling card, a peer, or a transient launch) plus
 *  the manager built against the live `nodes` Y.Map, and the Y type it tracks
 *  (used to detect a rackspace rebind and rebuild against the fresh doc). */
interface NodeUndo {
  origin: symbol;
  mgr: Y.UndoManager | null;
  mgrYType: unknown;
  /** Takes the manager out of the screen-wide order (edit-undo.ts). */
  leave: (() => void) | null;
}

/** node id → its independent undo state. Created lazily on first use per card. */
const byNode = new Map<string, NodeUndo>();

function slotFor(id: string): NodeUndo {
  let s = byNode.get(id);
  if (!s) {
    s = { origin: Symbol(`clip-card-undo:${id}`), mgr: null, mgrYType: null, leave: null };
    byNode.set(id, s);
  }
  return s;
}

/** Lazily build (or rebuild after a doc rebind) THIS node's origin-scoped
 *  manager over the live `nodes` Y.Map. Must exist BEFORE an edit transacts for
 *  it to capture it, so every write path calls this first. Null on any failure
 *  (undo simply stays unavailable — never throws into the card). */
function ensureManager(id: string): Y.UndoManager | null {
  const s = slotFor(id);
  let yNodes: Y.AbstractType<unknown> | undefined;
  try {
    yNodes = getYjsValue(patch.nodes) as Y.AbstractType<unknown> | undefined;
  } catch {
    return s.mgr;
  }
  if (!yNodes) return s.mgr;
  if (s.mgr && s.mgrYType === yNodes) return s.mgr;
  // A fresh doc (or first use) → drop the stale manager + build against this one.
  if (s.mgr) {
    s.leave?.();
    s.leave = null;
    try { s.mgr.destroy(); } catch { /* ignore */ }
    s.mgr = null;
  }
  try {
    s.mgr = new Y.UndoManager(yNodes, {
      trackedOrigins: new Set<unknown>([s.origin]),
      captureTimeout: 300,
    });
    s.mgrYType = yNodes;
    s.leave = joinEditUndo(s.mgr);
  } catch {
    s.mgr = null;
    s.mgrYType = null;
  }
  return s.mgr;
}

/**
 * Run `mut` inside a ydoc transaction tagged with node `id`'s undo origin so this
 * edit lands on THAT card's undo stack (and no sibling's). Ensures the manager
 * exists FIRST (a manager built after the edit would miss it). Use ONLY for
 * persistent, undoable edits; transient launches / view state must transact
 * un-tagged (never undoable).
 */
export function clipUndoTransact(id: string, mut: () => void): void {
  const s = slotFor(id);
  ensureManager(id);
  ydoc.transact(mut, s.origin);
}

/** Is there a card-authored edit to undo on node `id`? */
export function clipCanUndo(id: string): boolean {
  const m = ensureManager(id);
  return !!m && m.undoStack.length > 0;
}
/** Is there an undone card edit to redo on node `id`? */
export function clipCanRedo(id: string): boolean {
  const m = ensureManager(id);
  return !!m && m.redoStack.length > 0;
}
/** Undo node `id`'s last card-authored persistent clip edit (no-op if empty). */
export function clipUndo(id: string): void {
  const m = ensureManager(id);
  if (m && m.undoStack.length > 0) m.undo();
}
/** Redo node `id`'s last undone card-authored clip edit (no-op if empty). */
export function clipRedo(id: string): void {
  const m = ensureManager(id);
  if (m && m.redoStack.length > 0) m.redo();
}

/** The next edit on node `id` starts its own undo step, however soon it comes
 *  (a press on a controller is one edit; a drag on the card is many, merged). */
export function clipUndoBreak(id: string): void {
  ensureManager(id)?.stopCapturing();
}

/** node id → the step the last controller press made, if it made one. */
const gestureStep = new Map<string, object>();

/** Let the next edit on node `id` join `step`, if nothing was edited since. */
function continueStep(id: string, step: object | undefined): void {
  const m = ensureManager(id);
  if (!m || !step || m.undoStack.at(-1) !== step || latestEdit() !== step) return;
  m.lastChange = Date.now();
}

/** Handle one key event of a controller. A press starts a new step, however soon
 *  it follows the last one; the release belongs to the press, however long the
 *  key was held (a recorded note gets its length when it is let go). */
export function clipUndoGesture(id: string, press: boolean, run: () => void): void {
  if (press) {
    clipUndoBreak(id);
    gestureStep.delete(id);
  } else {
    continueStep(id, gestureStep.get(id));
  }
  const before = ensureManager(id)?.undoStack.at(-1);
  run();
  const after = ensureManager(id)?.undoStack.at(-1);
  if (after && after !== before) gestureStep.set(id, after);
}

/** TEST-ONLY: drop every node's manager so the next use rebuilds fresh, empty
 *  stacks. (The card never resets mid-session; e2e runs on a fresh page.) */
export function __test_resetClipUndo(): void {
  for (const s of byNode.values()) {
    s.leave?.();
    if (s.mgr) {
      try { s.mgr.destroy(); } catch { /* ignore */ }
    }
  }
  byNode.clear();
  gestureStep.clear();
}

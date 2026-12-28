// ONE UNDO for the screen (owner, 2026-12-26): Cmd/Ctrl-Z undoes whichever edit
// was most recent, a clip edit or a canvas one.
//
// The edits stay in the managers that already hold them: the canvas in
// `undoManager` (store.ts), each clip player in its own (clip-undo.ts), whose
// ↶ ↷ buttons keep undoing that player alone. This file only knows the ORDER.
// Every step gets a number when it is made, and undo takes the step with the
// highest number, wherever it is.
//
// ⚠ A NEW EDIT IN ONE MANAGER CLOSES THE OPEN STEP IN THE OTHERS. A manager
// merges edits made close together into one step. Without this, canvas, clip,
// canvas inside half a second would be two steps, and the first undo would take
// back both canvas edits, the one before the clip edit included.
//
// ⚠ REDO NEEDS THE SAME ORDER AND ONE RULE MORE. A manager drops its redo steps
// when a new edit lands in IT, but not when one lands in another. So a step can
// be redone from here only if it was undone after the last new edit anywhere.

import type * as Y from 'yjs';
import * as store from '$lib/graph/store';
import { noFacts, readFacts, type EditFacts } from './edit-facts';

type StackItem = Y.UndoManager['undoStack'][number];
interface StackEvent {
  stackItem: StackItem;
  origin: unknown;
  type: 'undo' | 'redo';
  changedParentTypes: Map<unknown, Array<Y.YEvent<Y.AbstractType<unknown>>>>;
}

/** What a step did, and what its maker called it, if anything. */
export interface EditStep {
  facts: EditFacts;
  name?: string;
}

let clock = 0;
/** When each step was made (on an undo stack) or undone (on a redo stack). */
const madeAt = new WeakMap<StackItem, number>();
/** The last NEW edit in any manager; an undo or a redo is not one. */
let lastEditAt = 0;

const steps = new WeakMap<object, EditStep>();

const managers = new Set<Y.UndoManager>();
const listeners = new Set<() => void>();

/** Put a manager's steps in the shared order. Returns the way out of it. */
export function joinEditUndo(m: Y.UndoManager): () => void {
  const onStep = (e: StackEvent) => {
    const at = ++clock;
    madeAt.set(e.stackItem, at);
    if (e.origin === m) {
      // An undo makes the redo of the same thing, and the other way about.
      const same = m.currStackItem && steps.get(m.currStackItem);
      if (same) steps.set(e.stackItem, same);
    } else {
      // A step that grows is not what its maker called it any more.
      const facts = steps.get(e.stackItem)?.facts ?? noFacts();
      readFacts(facts, m.doc, e.changedParentTypes);
      steps.set(e.stackItem, { facts });
    }
    if (e.type === 'undo' && e.origin !== m) {
      lastEditAt = at;
      for (const other of managers) if (other !== m) other.stopCapturing();
    }
    for (const fn of listeners) fn();
  };
  managers.add(m);
  m.on('stack-item-added', onStep);
  m.on('stack-item-updated', onStep);
  return () => {
    managers.delete(m);
    m.off('stack-item-added', onStep);
    m.off('stack-item-updated', onStep);
  };
}

// The canvas manager is replaced whenever another rack is opened.
let leaveCanvas = joinEditUndo(store.undoManager);
store.onBindRackspace(() => {
  leaveCanvas();
  leaveCanvas = joinEditUndo(store.undoManager);
  for (const fn of listeners) fn();
});

/** The manager whose top step is the most recent one, or null. A clip player's
 *  manager can outlive the rack it was made for, so other docs are skipped. */
function latest(stack: 'undoStack' | 'redoStack'): { m: Y.UndoManager; item: StackItem } | null {
  let best: { m: Y.UndoManager; item: StackItem; at: number } | null = null;
  for (const m of managers) {
    if (m.doc !== store.ydoc) continue;
    const item = m[stack].at(-1);
    if (!item) continue;
    const at = madeAt.get(item) ?? 0;
    if (stack === 'redoStack' && at < lastEditAt) continue;
    if (!best || at > best.at) best = { m, item, at };
  }
  return best;
}

/** Undo or redo `step` and nothing else. A manager goes on to the step below when
 *  one turns out to change nothing, so the ones below are kept out of its reach. */
function only(stack: 'undoStack' | 'redoStack', step: object): boolean {
  const top = latest(stack);
  if (top?.item !== step) return false;
  const below = top.m[stack].splice(0, top.m[stack].length - 1);
  try {
    return !!(stack === 'undoStack' ? top.m.undo() : top.m.redo());
  } finally {
    top.m[stack].unshift(...below);
    // Whoever looked while they were away saw too little.
    for (const fn of listeners) fn();
  }
}

/** Undo the most recent edit. False when there is nothing to undo. With `step`,
 *  only that one, and only while it is the most recent. */
export function undoLatestEdit(step?: object): boolean {
  if (step) return only('undoStack', step);
  // A step can turn out to change nothing (its clip player was deleted by
  // somebody else). The manager drops it, and the next one is tried.
  for (let top = latest('undoStack'); top; top = latest('undoStack')) {
    if (top.m.undo()) return true;
  }
  return false;
}

/** Redo the edit undone last. False when there is nothing to redo. */
export function redoLatestEdit(step?: object): boolean {
  if (step) return only('redoStack', step);
  for (let top = latest('redoStack'); top; top = latest('redoStack')) {
    if (top.m.redo()) return true;
  }
  return false;
}

/** The step undo would take now, to compare later: while it is the same one,
 *  nothing has been edited or undone since. */
export function latestEdit(): object | null {
  return latest('undoStack')?.item ?? null;
}

/** The step redo would take now, or null. */
export function latestRedo(): object | null {
  return latest('redoStack')?.item ?? null;
}

/** What a step from `latestEdit` or `latestRedo` did. */
export function editStep(step: object): EditStep | null {
  return steps.get(step) ?? null;
}

/** Name the edit just made, for whoever offers to undo it. Undoing and redoing it
 *  keep the name. */
export function nameLatestEdit(name: string): void {
  const top = latest('undoStack');
  if (top) steps.set(top.item, { facts: steps.get(top.item)?.facts ?? noFacts(), name });
}

/** Called after every edit, undo and redo. Returns the way out. */
export function onEditUndoChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ── "Deleted", with an Undo button ─────────────────────────────────────────
// The message is painted by the canvas; a panel deep in the dock only says that
// something of the player's has just gone.

const deletedListeners = new Set<() => void>();

/** Say that the edit just made deleted something. */
export function announceDeleted(): void {
  for (const fn of deletedListeners) fn();
}

export function onDeleted(fn: () => void): () => void {
  deletedListeners.add(fn);
  return () => deletedListeners.delete(fn);
}

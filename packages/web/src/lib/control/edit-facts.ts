// WHAT AN UNDO STEP DID, read from the document as it was made: which modules
// were added, taken out, moved or turned, and how many cables came and went. The
// one undo (edit-undo.ts) keeps it with the step, so a controller with no canvas
// to look at can say what undo will undo.
//
// Ids, not names: a module's name is the reader's business.

import * as Y from 'yjs';

export interface EditFacts {
  added: Set<string>;
  removed: Set<string>;
  moved: Set<string>;
  /** A control was turned. */
  turned: Set<string>;
  /** Anything else in the module: its clips, its name, its settings. */
  edited: Set<string>;
  cablesIn: number;
  cablesOut: number;
  /** The order of a lane or a send changed. */
  lanes: boolean;
}

export const noFacts = (): EditFacts => ({
  added: new Set(), removed: new Set(), moved: new Set(), turned: new Set(), edited: new Set(), cablesIn: 0, cablesOut: 0, lanes: false,
});

/** Where a type is, from the top of the document: ['nodes', id, 'params']. */
function pathOf(type: Y.AbstractType<unknown>, doc: Y.Doc): string[] {
  const path: string[] = [];
  let at: Y.AbstractType<unknown> | null = type;
  while (at?._item) {
    path.unshift(at._item.parentSub ?? '');
    at = at._item.parent as Y.AbstractType<unknown> | null;
  }
  for (const root of ['nodes', 'edges', 'layouts']) if (at === doc.getMap(root)) return [root, ...path];
  return [];
}

function note(f: EditFacts, [root, id, field, sub]: string[], action: 'add' | 'update' | 'delete' | null): void {
  if (id === undefined) return;
  const whole = field === undefined && action !== null;
  if (root === 'edges') {
    if (whole && action !== 'delete') f.cablesIn++;
    if (whole && action !== 'add') f.cablesOut++;
  } else if (root === 'layouts') {
    // By person, then by module.
    if (field !== undefined) f.moved.add(field);
  } else if (root === 'nodes') {
    if (whole && action === 'add') f.added.add(id);
    else if (whole && action === 'delete') f.removed.add(id);
    else if (field === 'params') f.turned.add(id);
    else if (field === 'position') f.moved.add(id);
    else if (field === 'data' && (sub === 'columns' || sub === 'sends')) f.lanes = true;
    else f.edited.add(id);
  }
}

/** Add what one transaction did to `f`. Only while its events are being handed
 *  out: Yjs forgets the changes afterwards. */
export function readFacts(f: EditFacts, doc: Y.Doc, changed: ReadonlyMap<unknown, ReadonlyArray<Y.YEvent<Y.AbstractType<unknown>>>>): void {
  const seen = new Set<unknown>();
  for (const events of changed.values()) {
    for (const e of events) {
      // One event is handed to every type above it.
      if (seen.has(e.target)) continue;
      seen.add(e.target);
      const path = pathOf(e.target, doc);
      if (!path.length) continue;
      const keys = [...e.changes.keys];
      if (keys.length) for (const [key, { action }] of keys) note(f, [...path, key], action);
      else note(f, path, null);
    }
  }
}

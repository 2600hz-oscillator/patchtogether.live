// The saved private rack, read back from a REAL y-indexeddb replica.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { useFakeIndexedDB } from '../__fixtures__/fake-indexeddb';
import { attachLocalReplica, seedLocalReplica } from '../multiplayer/local-replica';
import { localScratchStorageKey, scratchReplicaDbName } from './local-scratch';
import { scratchRackHasContent } from './scratch-content';
import { keepUnsavedEdits, readUnsavedEdits } from './unsaved-edits';

useFakeIndexedDB();

let n = 0;
let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});

const useScratch = (): string => {
  const id = `local-scratch-test-${++n}`;
  store.set(localScratchStorageKey(), id);
  return id;
};

async function save(id: string, nodes: Record<string, { type: string; data?: object }>): Promise<void> {
  const doc = new Y.Doc();
  for (const [key, node] of Object.entries(nodes)) {
    const m = new Y.Map();
    doc.getMap('nodes').set(key, m);
    m.set('id', key);
    m.set('type', node.type);
    m.set('data', node.data ?? {});
  }
  expect(await seedLocalReplica(id, Y.encodeStateAsUpdate(doc))).toBe(true);
}

describe('scratchRackHasContent', () => {
  it('no rack was ever opened here', async () => {
    expect(await scratchRackHasContent()).toBe(false);
  });

  it('a saved rack nobody touched has nothing in it', async () => {
    await save(useScratch(), { 'pinned-mixmstrs': { type: 'mixmstrs', data: { pinned: true } } });
    expect(await scratchRackHasContent()).toBe(false);
  });

  it('a saved rack with a module in it does', async () => {
    await save(useScratch(), { mine: { type: 'analogVco' } });
    expect(await scratchRackHasContent()).toBe(true);
  });

  it('a module that was not saved before the page went still counts', async () => {
    const id = useScratch();
    await save(id, { 'pinned-mixmstrs': { type: 'mixmstrs', data: { pinned: true } } });
    const page = new EventTarget();
    vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
    vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
    const doc = new Y.Doc();
    const kept = keepUnsavedEdits(id, doc, () => false); // no database yet, so nothing is confirmed
    doc.getMap('nodes').set('mine', new Y.Map([['id', 'mine'], ['type', 'analogVco']]));
    page.dispatchEvent(new Event('pagehide'));
    kept.stop();
    expect(await scratchRackHasContent()).toBe(true);

    // Opening the rack puts it back, saves it, and lets go of the spare copy.
    const next = new Y.Doc();
    const replica = attachLocalReplica(id, next, { keepUnsaved: 'private' });
    expect(await replica.whenSeeded).toBe('seeded');
    expect(Object.keys(next.getMap('nodes').toJSON()).sort()).toEqual(['mine', 'pinned-mixmstrs']);
    await vi.waitFor(() => expect(readUnsavedEdits(id)).toBeNull());
    await replica.destroy();
    expect(await scratchRackHasContent()).toBe(true);
  });

  // Order, not timing. y-indexeddb starts an edit's save from its own handler,
  // which runs after ours; a check started first would finish first, and call an
  // edit safe whose save had not begun.
  describe('an edit is kept until a check started after its save is done', () => {
    /** Log each transaction on the edits, and press "leave" as each save finishes. */
    function watch(id: string) {
      const page = new EventTarget();
      vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
      vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
      const started: string[] = [];
      const keptAsSaved: boolean[] = [];
      const open = IDBDatabase.prototype.transaction;
      const spy = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
        this: IDBDatabase,
        ...args: Parameters<IDBDatabase['transaction']>
      ) {
        const tx = open.apply(this, args);
        started.push(tx.mode);
        if (tx.mode === 'readwrite') {
          tx.addEventListener('complete', () => {
            page.dispatchEvent(new Event('pagehide'));
            keptAsSaved.push(readUnsavedEdits(id) !== null);
          });
        }
        return tx;
      });
      return { page, started, keptAsSaved, spy };
    }

    it('one edit after a quiet moment', async () => {
      const id = useScratch();
      const doc = new Y.Doc();
      const w = watch(id);
      const replica = attachLocalReplica(id, doc, { keepUnsaved: 'private' });
      try {
        await replica.whenSeeded;
        await vi.waitFor(() => expect(w.keptAsSaved).toHaveLength(1)); // the first save of all
        w.started.length = 0;
        w.keptAsSaved.length = 0;
        doc.getMap('nodes').set('mine', new Y.Map());
        await vi.waitFor(() => expect(w.started).toContain('readonly'));
        await vi.waitFor(() => expect(w.keptAsSaved).toHaveLength(1));
        expect(w.started[0], 'the save starts before the check').toBe('readwrite');
        expect(w.keptAsSaved, 'still kept at the moment the save finished').toEqual([true]);
        await vi.waitFor(() => expect(readUnsavedEdits(id), 'let go once the check is done').toBeNull());
      } finally {
        await replica.destroy();
        w.spy.mockRestore();
      }
    });

    it('an edit whose save was thrown out, as on a full disk, stays kept', async () => {
      const id = useScratch();
      const doc = new Y.Doc();
      const w = watch(id);
      const replica = attachLocalReplica(id, doc, { keepUnsaved: 'private' });
      const add = IDBObjectStore.prototype.add;
      let aborted = 0;
      try {
        await replica.whenSeeded;
        await vi.waitFor(() => expect(w.keptAsSaved).toHaveLength(1)); // the first save of all
        // The browser takes the edit, then cannot commit it.
        const full = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
          this: IDBObjectStore,
          ...args: Parameters<IDBObjectStore['add']>
        ) {
          const request = add.apply(this, args);
          request.addEventListener('success', () => this.transaction.abort());
          this.transaction.addEventListener('abort', () => void aborted++);
          return request;
        });
        doc.getMap('nodes').set('lost', new Y.Map([['type', 'noise']]));
        await vi.waitFor(() => expect(aborted).toBe(1));
        full.mockRestore();
        // The next edit saves. That must not be taken to cover the lost one.
        doc.getMap('nodes').set('later', new Y.Map());
        await vi.waitFor(() => expect(w.keptAsSaved).toHaveLength(2));
        await new Promise<void>((done) => {
          const open = indexedDB.open(scratchReplicaDbName(id));
          open.onsuccess = () => {
            const tx = open.result.transaction('updates', 'readonly'); // after every check so far
            tx.objectStore('updates').count();
            tx.oncomplete = () => {
              open.result.close();
              done();
            };
          };
        });
        w.page.dispatchEvent(new Event('pagehide'));
        const next = new Y.Doc();
        Y.applyUpdate(next, readUnsavedEdits(id)!);
        expect(next.getMap('nodes').has('lost')).toBe(true);
      } finally {
        await replica.destroy();
        w.spy.mockRestore();
      }
    });

    it('edits put back from an earlier page', async () => {
      const id = useScratch();
      const w = watch(id);
      const before = new Y.Doc();
      const kept = keepUnsavedEdits(id, before, () => false);
      before.getMap('nodes').set('mine', new Y.Map());
      w.page.dispatchEvent(new Event('pagehide'));
      kept.stop();
      const replica = attachLocalReplica(id, new Y.Doc(), { keepUnsaved: 'private' });
      try {
        // The start of the saved copy itself, then the edits put back.
        await vi.waitFor(() => expect(w.keptAsSaved).toHaveLength(2));
        expect(w.started.slice(w.started.indexOf('readwrite'), w.started.indexOf('readwrite') + 2)).toEqual([
          'readwrite',
          'readwrite',
        ]);
        expect(w.keptAsSaved).toEqual([true, true]);
        await vi.waitFor(() => expect(readUnsavedEdits(id)).toBeNull());
      } finally {
        await replica.destroy();
        w.spy.mockRestore();
      }
    });
  });

  it('edits left by a rack that has been replaced are ignored', () => {
    const page = new EventTarget();
    vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
    vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
    const old = useScratch();
    const doc = new Y.Doc();
    const kept = keepUnsavedEdits(old, doc, () => false);
    doc.getMap('nodes').set('mine', new Y.Map());
    useScratch();
    page.dispatchEvent(new Event('pagehide'));
    kept.stop();
    expect(readUnsavedEdits(old)).toBeNull();
  });

  it('a rack id with no saved copy has nothing, and looking leaves no database behind', async () => {
    const id = useScratch();
    expect(await scratchRackHasContent()).toBe(false);
    const names = (await indexedDB.databases()).map((d) => d.name);
    expect(names).not.toContain(scratchReplicaDbName(id));
  });

  it('a copy that cannot be read counts as something to ask about', async () => {
    useScratch();
    const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(await scratchRackHasContent()).toBe(true);
    open.mockRestore();
  });
});

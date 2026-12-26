// The saved private rack, read back from a REAL y-indexeddb replica.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { useFakeIndexedDB } from '../__fixtures__/fake-indexeddb';
import { seedLocalReplica } from '../multiplayer/local-replica';
import { localScratchStorageKey, scratchReplicaDbName } from './local-scratch';
import { scratchRackHasContent } from './scratch-content';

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

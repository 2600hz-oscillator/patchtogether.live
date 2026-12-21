// fake-indexeddb for one test file, put back when the file is done.
//
// `import 'fake-indexeddb/auto'` writes `indexedDB` and the `IDB*` classes onto
// globalThis the first time the module loads and never takes them off. When
// several test files share one process the module only loads once, so two
// things go wrong depending on file order: a file that runs after another one
// removed `indexedDB` finds no IndexedDB at all (its import is a no-op the
// second time), and every file after it inherits a fake IndexedDB it never
// asked for.
//
// Call `useFakeIndexedDB()` at the top level of the test file instead. It stubs
// the globals before the file's first test and restores the real values (or
// their absence) after its last one. The fake's stored databases live in the
// module and outlive the file, so keep database names unique per test.
//
// Do not combine it with `vi.unstubAllGlobals()` in an `afterEach` of the same
// file: that would remove the fake after the first test.

import { afterAll, beforeAll, vi } from 'vitest';
import {
  IDBCursor,
  IDBCursorWithValue,
  IDBDatabase,
  IDBFactory,
  IDBIndex,
  IDBKeyRange,
  IDBObjectStore,
  IDBOpenDBRequest,
  IDBRecord,
  IDBRequest,
  IDBTransaction,
  IDBVersionChangeEvent,
  indexedDB,
} from 'fake-indexeddb';

/** Every global `fake-indexeddb/auto` installs, by the name it installs it under. */
export const FAKE_INDEXEDDB_GLOBALS: Readonly<Record<string, unknown>> = {
  indexedDB,
  IDBCursor,
  IDBCursorWithValue,
  IDBDatabase,
  IDBFactory,
  IDBIndex,
  IDBKeyRange,
  IDBObjectStore,
  IDBOpenDBRequest,
  IDBRecord,
  IDBRequest,
  IDBTransaction,
  IDBVersionChangeEvent,
};

export function useFakeIndexedDB(): void {
  beforeAll(() => {
    for (const [name, value] of Object.entries(FAKE_INDEXEDDB_GLOBALS)) vi.stubGlobal(name, value);
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });
}

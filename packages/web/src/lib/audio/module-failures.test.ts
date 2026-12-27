// A module that is not running: noticed, said, tried again. Through the REAL
// reconciler and the REAL worklet crash ledger; only the sound engine is a stub.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { syncedStore, getYjsDoc } from '@syncedstore/core';
import type { Edge, ModuleNode } from '$lib/graph/types';
import { createSnapshotBus } from '$lib/graph/snapshot';
import { registerMetaModule, type MetaModuleDef } from '$lib/meta/module-registry';
import { PatchEngine, type DomainEngine } from './engine';
import { attachReconciler } from './reconciler';
import { letWorkletFilesRetry, recordWorkletError } from './worklet-guard';
import {
  allModuleFailures, canRemoveFailedModule, canRetry, failureText, moduleFailure, noteModuleFailure, retryModule, setFailureActions,
} from './module-failures.svelte';

class StubEngine {
  readonly domain = 'audio';
  ops: string[] = [];
  live = new Set<string>();
  async addNode(n: ModuleNode): Promise<void> { this.ops.push(`+${n.id}`); this.live.add(n.id); }
  removeNode(id: string): void { this.ops.push(`-${id}`); this.live.delete(id); }
  addEdge(e: Edge): void {
    if (!this.live.has(e.source.nodeId) || !this.live.has(e.target.nodeId)) throw new Error('no such node');
    this.ops.push(`+${e.id}`);
  }
  removeEdge(id: string): void { this.ops.push(`-${id}`); }
  setParam(): void {}
  readParam(): undefined { return undefined; }
  read(): undefined { return undefined; }
  dispose(): void {}
}

const node = (id: string, type = 'noise'): ModuleNode =>
  ({ id, type, domain: 'audio', position: { x: 0, y: 0 }, params: {} }) as ModuleNode;
const cable = (id: string, from: string, to: string): Edge =>
  ({ id, source: { nodeId: from, portId: 'out' }, target: { nodeId: to, portId: 'in' }, sourceType: 'audio', targetType: 'audio' }) as Edge;

let taping: string | null;
let bad: Set<string>;
let eng: StubEngine;
let store: { nodes: Record<string, ModuleNode>; edges: Record<string, Edge> };
let doc: Y.Doc;
let handle: ReturnType<typeof attachReconciler>;

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  taping = null;
  bad = new Set();
  eng = new StubEngine();
  const s = syncedStore({ nodes: {} as Record<string, ModuleNode>, edges: {} as Record<string, Edge> });
  store = s as never;
  doc = getYjsDoc(s);
  const pe = new PatchEngine();
  pe.registerDomain(eng as unknown as DomainEngine);
  handle = attachReconciler(pe, {
    bus: createSnapshotBus({ patch: s as never, ydoc: doc }),
    beforeAdd: (n) => { if (bad.has(n.id)) throw new Error('on purpose'); },
  });
  setFailureActions({ retry: (id) => void handle.retry(id), mayRetry: (id) => id !== taping, remove: () => {}, canRemove: (id) => id !== 'mixer' });
});
afterEach(() => {
  handle.dispose();
  setFailureActions(null);
  vi.restoreAllMocks();
});

/** The bus and the reconciler each take a turn before a pass has the change. */
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
}

/** One module that fails, between two that work. */
async function rack(): Promise<void> {
  bad.add('b');
  doc.transact(() => {
    for (const id of ['a', 'b', 'c']) store.nodes[id] = node(id);
    store.edges['ab'] = cable('ab', 'a', 'b');
    store.edges['ac'] = cable('ac', 'a', 'c');
  });
  await settle();
}

describe('a module whose engine could not be made', () => {
  it('is the only one marked, and the others run', async () => {
    await rack();
    expect([...allModuleFailures().keys()]).toEqual(['b']);
    expect(moduleFailure('b')).toEqual({ kind: 'start', tries: 0, trying: false });
    expect(eng.ops).toEqual(['+a', '+c', '+ac']);
  });

  it('writes nothing into the shared rack', async () => {
    await rack();
    const before = Y.encodeStateVector(doc);
    bad.delete('b');
    retryModule('b');
    await settle();
    expect(moduleFailure('b')).toBeUndefined();
    expect(Y.encodeStateVector(doc)).toEqual(before);
  });

  it('tried again: it is made, its cables with it, and nothing else is touched', async () => {
    await rack();
    bad.delete('b');
    eng.ops = [];
    retryModule('b');
    expect(moduleFailure('b')?.trying).toBe(true);
    await settle();
    expect(moduleFailure('b')).toBeUndefined();
    // '-ab' is the cable that never got made; taking it out is harmless.
    expect(eng.ops).toEqual(['-ab', '+b', '+ab']);
  });

  it('tried again and still broken: it says so', async () => {
    await rack();
    retryModule('b');
    await settle();
    expect(moduleFailure('b')).toEqual({ kind: 'start', tries: 1, trying: false });
    expect(failureText(moduleFailure('b')!)).toBe('This module is still not running.');
  });

  it('removed, the mark goes with it', async () => {
    await rack();
    doc.transact(() => { delete store.nodes['b']; delete store.edges['ab']; });
    await settle();
    expect(allModuleFailures().size).toBe(0);
  });

  it('a control surface has no engine, so it is never marked', async () => {
    registerMetaModule({ type: 'testSurface', domain: 'meta' } as unknown as MetaModuleDef);
    bad.add('s');
    store.nodes['s'] = node('s', 'testSurface');
    await settle();
    expect(moduleFailure('s')).toBeUndefined();
  });

  it('a different module at the same place starts clean', async () => {
    await rack();
    bad.delete('b');
    doc.transact(() => { store.nodes['b'] = node('b', 'lfo'); });
    await settle();
    expect(allModuleFailures().size).toBe(0);
    expect(eng.live.has('b')).toBe(true);
  });
});

describe('a module whose sound code crashed', () => {
  it('is marked, and trying again makes it anew', async () => {
    await rack();
    recordWorkletError({ processor: 'p', moduleType: 'noise', nodeId: 'a', message: 'boom' });
    expect(moduleFailure('a')).toEqual({ kind: 'stopped', tries: 0, trying: false });
    eng.ops = [];
    retryModule('a');
    await settle();
    expect(moduleFailure('a')).toBeUndefined();
    expect(eng.ops).toEqual(['-ab', '-ac', '-a', '+a', '+ac']);
  });

  it('is left as it is when trying again would lose a take', async () => {
    await rack();
    recordWorkletError({ processor: 'p', moduleType: 'noise', nodeId: 'a', message: 'boom' });
    taping = 'a';
    eng.ops = [];
    retryModule('a');
    await settle();
    expect(eng.ops).toEqual([]);
    expect(moduleFailure('a')).toEqual({ kind: 'stopped', tries: 0, trying: false });
  });

  it('a crash while it is being made is not forgotten', async () => {
    const add = eng.addNode.bind(eng);
    eng.addNode = async (n) => {
      recordWorkletError({ processor: 'p', moduleType: n.type, nodeId: n.id, message: '' });
      await add(n);
    };
    store.nodes['x'] = node('x');
    await settle();
    expect(moduleFailure('x')?.kind).toBe('stopped');
  });

  it('AUDIO OUT is not marked: it carries on by itself', async () => {
    store.nodes['out'] = node('out', 'audioOut');
    await settle();
    recordWorkletError({ processor: 'master-limiter', moduleType: 'audioOut', nodeId: 'out', message: '' });
    expect(moduleFailure('out')).toBeUndefined();
  });
});

describe('what can be done about it', () => {
  it('a lost picture cannot be tried again, and says what to do', () => {
    noteModuleFailure({ id: 'v', type: 'lines' }, 'picture');
    const f = moduleFailure('v')!;
    expect(canRetry(f)).toBe(false);
    expect(failureText(f)).toContain('reload the page');
  });

  it('removing is offered only where it is allowed', () => {
    expect(canRemoveFailedModule('b')).toBe(true);
    expect(canRemoveFailedModule('mixer')).toBe(false);
  });
});

describe('a sound file that did not download', () => {
  /** Refuses an address for good once it has failed, as a browser does. */
  function browser() {
    const asked: string[] = [];
    const refused = new Set<string>();
    const net = { up: false };
    const worklet = {
      addModule: async (url: string | URL) => {
        const u = String(url);
        asked.push(u);
        if (refused.has(u) || !net.up) { refused.add(u); throw new Error('AbortError'); }
      },
    };
    letWorkletFilesRetry(worklet);
    return { worklet, asked, net };
  }

  it('is asked for under a new address, which keeps working', async () => {
    const { worklet, asked, net } = browser();
    await expect(worklet.addModule('/a.js?v=1')).rejects.toThrow();
    net.up = true;
    await worklet.addModule('/a.js?v=1');
    await worklet.addModule('/a.js?v=1');
    await worklet.addModule('/b.js');
    expect(asked).toEqual(['/a.js?v=1', '/a.js?v=1&retry=1', '/a.js?v=1&retry=1', '/b.js']);
  });
});

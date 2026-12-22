// Removing a module sends its worklet processors the dispose message — and
// never sends it to a processor that is still in use.
//
// The processor side (the dispose message makes a processor drop its buffers
// and return false) is pinned in packages/dsp/src/worklet-dispose.test.ts.
// This file pins the web side:
//   (1) the seam remembers each node under the object its factory was handed,
//       and `releaseOwnedWorklets` posts `{ type: 'dispose' }` exactly once;
//   (2) AudioEngine.removeNode / singleton eviction / dispose() call it, AFTER
//       the module's own dispose();
//   (3) the cases where a node id comes back — undo/redo, a rack reload, a
//       collaborator re-adding the same module, and two racing builds of one
//       id — never dispose a processor that is (or may become) live.
//
// What this CANNOT see: whether a real browser then collects the processor.
// That is the real-browser check in e2e/tests/worklet-dispose-memory.spec.ts.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AudioEngine } from './engine';
import { registerModule, getModuleDef, type AudioModuleDef } from './module-registry';
import type { ModuleNode } from '$lib/graph/types';
import {
  createWorkletNode,
  trackWorkletRelease,
  releaseOwnedWorklets,
  WORKLET_DISPOSE_MESSAGE,
  __ownedWorkletCount,
} from './worklet-guard';
import { isDisposeMessage } from '../../../../dsp/src/lib/worklet-dispose';

// ── A stub AudioWorkletNode that records what its port was sent ────────────
class FakeWorkletNode extends EventTarget {
  static all: FakeWorkletNode[] = [];
  readonly sent: unknown[] = [];
  readonly port = { postMessage: (m: unknown): void => { this.sent.push(m); }, onmessage: null };
  constructor(readonly context: BaseAudioContext, readonly processor: string) {
    super();
    FakeWorkletNode.all.push(this);
  }
  connect(): void { /* */ }
  disconnect(): void { /* */ }
  disposes(): number {
    return this.sent.filter((m) => isDisposeMessage(m)).length;
  }
}

const g = globalThis as unknown as { AudioWorkletNode?: unknown };
let savedAWN: unknown;
beforeEach(() => {
  savedAWN = g.AudioWorkletNode;
  g.AudioWorkletNode = FakeWorkletNode;
  FakeWorkletNode.all = [];
});
afterEach(() => {
  g.AudioWorkletNode = savedAWN;
});

function fakeCtx(): AudioContext {
  return { currentTime: 0, sampleRate: 48000 } as unknown as AudioContext;
}

describe('worklet-guard: owner-keyed release', () => {
  it('the message the web sends is one the DSP side recognises', () => {
    expect(isDisposeMessage(WORKLET_DISPOSE_MESSAGE)).toBe(true);
    // CONTROL: the recogniser is not "anything with a type".
    expect(isDisposeMessage({ type: 'disposed' })).toBe(false);
    expect(isDisposeMessage({ type: 'destroy' })).toBe(false);
  });

  it('posts { type: "dispose" } to every node built for the owner, once', () => {
    const ctx = fakeCtx();
    const owner = { id: 'm1', type: 'x' };
    const a = createWorkletNode(owner, ctx, 'p') as unknown as FakeWorkletNode;
    const b = createWorkletNode(owner, ctx, 'q') as unknown as FakeWorkletNode;
    expect(__ownedWorkletCount(owner)).toBe(2);
    expect(a.disposes() + b.disposes(), 'nothing sent before release').toBe(0);

    expect(releaseOwnedWorklets(owner, ctx)).toBe(2);
    expect(a.sent).toEqual([{ type: 'dispose' }]);
    expect(b.sent).toEqual([{ type: 'dispose' }]);
    expect(__ownedWorkletCount(owner)).toBe(0);
    expect(releaseOwnedWorklets(owner, ctx), 'a second release is a no-op').toBe(0);
    expect(a.disposes()).toBe(1);
  });

  it('another owner, even with the SAME id, is untouched', () => {
    const ctx = fakeCtx();
    const first = { id: 'same', type: 'x' };
    const second = { id: 'same', type: 'x' };
    const a = createWorkletNode(first, ctx, 'p') as unknown as FakeWorkletNode;
    const b = createWorkletNode(second, ctx, 'p') as unknown as FakeWorkletNode;
    releaseOwnedWorklets(first, ctx);
    expect(a.disposes()).toBe(1);
    expect(b.disposes(), 'keyed by object, not by id').toBe(0);
  });

  it('only releases nodes on the given context', () => {
    const live = fakeCtx();
    const other = fakeCtx();
    const owner = { id: 'm', type: 'x' };
    const a = createWorkletNode(owner, live, 'p') as unknown as FakeWorkletNode;
    const b = createWorkletNode(owner, other, 'p') as unknown as FakeWorkletNode;
    expect(releaseOwnedWorklets(owner, live)).toBe(1);
    expect(a.disposes()).toBe(1);
    expect(b.disposes()).toBe(0);
    expect(__ownedWorkletCount(owner), 'the other context’s node is still remembered').toBe(1);
  });

  it('a null owner is not tracked; a release that throws does not break the rest', () => {
    const ctx = fakeCtx();
    const loose = createWorkletNode(null, ctx, 'p') as unknown as FakeWorkletNode;
    expect(releaseOwnedWorklets(null, ctx)).toBe(0);
    expect(loose.disposes()).toBe(0);

    const owner = { id: 'm', type: 'x' };
    const ok = vi.fn();
    trackWorkletRelease(owner, { context: ctx }, () => { throw new Error('port closed'); });
    trackWorkletRelease(owner, { context: ctx }, ok);
    expect(() => releaseOwnedWorklets(owner, ctx)).not.toThrow();
    expect(ok).toHaveBeenCalledTimes(1);
  });
});

// ── Through the real AudioEngine ───────────────────────────────────────────

const log: string[] = [];
/** Per-build hold points: build k awaits gates[k] (if set) between making its
 *  two worklets, so a test can keep a build "in flight". */
const gates: Array<Promise<void> | undefined> = [];
let builds = 0;
const buildOf = new Map<FakeWorkletNode, number>();

const DEF: AudioModuleDef = {
  type: 'workletReleaseTest',
  domain: 'audio',
  label: 'Worklet Release Test',
  category: 'utilities',
  inputs: [],
  outputs: [],
  params: [],
  async factory(ctx, node) {
    const k = builds++;
    // Two worklets, like a module with a main processor and a tap.
    const main = createWorkletNode(node, ctx, 'release-test-main') as unknown as FakeWorkletNode;
    buildOf.set(main, k);
    const hold = gates[k];
    if (hold) await hold;
    const tap = createWorkletNode(node, ctx, 'release-test-tap') as unknown as FakeWorkletNode;
    buildOf.set(tap, k);
    return {
      domain: 'audio' as const,
      inputs: new Map(),
      outputs: new Map(),
      setParam() { /* */ },
      readParam() { return undefined; },
      dispose() {
        log.push(`module-dispose ${node.id} (main had ${main.disposes()}, tap had ${tap.disposes()})`);
      },
    };
  },
};

const SINGLETON: AudioModuleDef = { ...DEF, type: 'workletReleaseSingleton', maxInstances: 1 };

function register(): void {
  if (!getModuleDef(DEF.type)) registerModule(DEF);
  if (!getModuleDef(SINGLETON.type)) registerModule(SINGLETON);
}

function mk(id: string, type = DEF.type): ModuleNode {
  return { id, type, domain: 'audio', position: { x: 0, y: 0 }, params: {} } as ModuleNode;
}

/** The worklets made by build k. */
const ofBuild = (k: number): FakeWorkletNode[] => FakeWorkletNode.all.filter((w) => buildOf.get(w) === k);

describe('AudioEngine releases a removed module’s worklets', () => {
  beforeEach(() => {
    register();
    log.length = 0;
    gates.length = 0;
    builds = 0;
    buildOf.clear();
  });

  it('removeNode → each of the module’s worklets gets one dispose, after module dispose()', async () => {
    const eng = new AudioEngine(fakeCtx());
    await eng.addNode(mk('a'));
    await eng.addNode(mk('b'));
    const [aMain, aTap, bMain, bTap] = FakeWorkletNode.all;
    eng.removeNode('a');
    expect(log).toEqual(['module-dispose a (main had 0, tap had 0)']);
    expect(aMain!.disposes()).toBe(1);
    expect(aTap!.disposes()).toBe(1);
    expect(bMain!.disposes() + bTap!.disposes(), 'the module still in the rack is untouched').toBe(0);
    eng.dispose();
  });

  it('undo/redo with the SAME node object: the new build is live, only the old one was released', async () => {
    const eng = new AudioEngine(fakeCtx());
    const n = mk('a');
    await eng.addNode(n);
    const [oldMain, oldTap] = FakeWorkletNode.all;
    eng.removeNode('a'); // delete
    await eng.addNode(n); // undo: same id, same object
    const [, , newMain, newTap] = FakeWorkletNode.all;
    expect(oldMain!.disposes()).toBe(1);
    expect(oldTap!.disposes()).toBe(1);
    expect(newMain!.disposes() + newTap!.disposes(), 're-added build must stay live').toBe(0);
    eng.removeNode('a'); // redo the delete
    expect(newMain!.disposes()).toBe(1);
    expect(oldMain!.disposes(), 'the old one is not sent a second dispose').toBe(1);
    eng.dispose();
  });

  it('rack reload / collaborator re-add with a NEW node object for the same id', async () => {
    const eng = new AudioEngine(fakeCtx());
    await eng.addNode(mk('a'));
    eng.removeNode('a');
    await eng.addNode(mk('a'));
    const [, , main2, tap2] = FakeWorkletNode.all;
    expect(main2!.disposes() + tap2!.disposes()).toBe(0);
    eng.dispose();
    expect(main2!.disposes(), 'engine dispose releases what is installed').toBe(1);
  });

  it('two racing builds of one id: nothing is released while one is still in flight', async () => {
    // A double-spawn followed by an immediate delete. Both builds pass
    // addNode's "already installed?" guard and share the owner object. Build 0
    // installs; the module is removed while build 1 is still awaiting; build 1
    // then installs itself (the id is free again — existing engine behaviour).
    // Its main worklet was made BEFORE the removal, under the same owner, so a
    // release at that moment would have disposed a processor that goes live.
    const eng = new AudioEngine(fakeCtx());
    const n = mk('a');
    let open0!: () => void;
    let open1!: () => void;
    gates[0] = new Promise<void>((r) => { open0 = r; });
    gates[1] = new Promise<void>((r) => { open1 = r; });
    const p0 = eng.addNode(n);
    const p1 = eng.addNode(n);
    open0();
    await p0;
    expect(eng.nodes.has('a'), 'build 0 installed').toBe(true);
    expect(ofBuild(1).length, 'build 1 already made its first worklet').toBe(1);

    eng.removeNode('a');
    open1();
    await p1;
    expect(eng.nodes.has('a'), 'build 1 installed after the removal').toBe(true);
    for (const w of [...ofBuild(0), ...ofBuild(1)]) {
      expect(w.disposes(), `build ${buildOf.get(w)} ${w.processor}`).toBe(0);
    }

    // Removing it again (no build in flight now) releases everything filed
    // under the owner: build 1 (live until now) and build 0's leftovers.
    eng.removeNode('a');
    for (const w of [...ofBuild(0), ...ofBuild(1)]) expect(w.disposes()).toBe(1);
    eng.dispose();
  });

  it('singleton eviction releases the evicted module only', async () => {
    const eng = new AudioEngine(fakeCtx());
    await eng.addNode(mk('s-2', SINGLETON.type));
    await eng.addNode(mk('s-1', SINGLETON.type)); // sorts first → evicts s-2
    const [evMain, evTap, winMain, winTap] = FakeWorkletNode.all;
    expect(eng.nodes.has('s-1')).toBe(true);
    expect(eng.nodes.has('s-2')).toBe(false);
    expect(evMain!.disposes()).toBe(1);
    expect(evTap!.disposes()).toBe(1);
    expect(winMain!.disposes() + winTap!.disposes()).toBe(0);
    eng.dispose();
  });

  it('CONTROL: without a removal nothing is ever sent', async () => {
    const eng = new AudioEngine(fakeCtx());
    await eng.addNode(mk('a'));
    await eng.addNode(mk('b'));
    for (const w of FakeWorkletNode.all) expect(w.disposes()).toBe(0);
    eng.dispose();
  });
});


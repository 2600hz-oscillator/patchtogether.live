// Removing a module gives its audio-thread memory back.
//
// Before this guard, a removed module's AudioWorklet processor kept returning
// `true` from process(), and the browser keeps such a processor alive — with
// every buffer it holds — for the life of the page. The module's own dispose()
// only disconnected it. TWOTRACKS alone holds ~15 MB and CLOUDSEED ~43 MB, so
// adding and deleting a few of them grew the audio thread without limit.
//
// Now the engine sends `{ type: 'dispose' }` to the removed module's worklets
// (packages/web/src/lib/audio/worklet-guard.ts `releaseOwnedWorklets`) and the
// big-buffer processors drop their buffers and return false
// (packages/dsp/src/lib/worklet-dispose.ts).
//
// WHAT THIS MEASURES. The AudioWorklet runs in its own V8 isolate, which
// Chromium exposes to DevTools as a `worklet` target. We attach to it, force a
// GC there, and read `Runtime.getHeapUsage().backingStorageSize` — the bytes
// held by ArrayBuffers (every Float32Array delay line and tape buffer) in that
// isolate. A module that leaks shows no drop after removal; one that is
// released drops by the size of its buffers. The unit tests
// (worklet-release.test.ts, packages/dsp/src/worklet-dispose.test.ts) prove
// the message is sent and handled; only a real browser can show the memory
// actually comes back.
//
// CONTROLLED BOTH WAYS. The module still in the rack must KEEP its buffers
// (a release that freed everything would also "pass" a drop-only check), and
// the drop must come from the removal, not from the GC alone (we GC before
// the "before" reading too).

import { test, expect, type CDPSession, type Page } from '@playwright/test';
import { spawnPatch } from './_helpers';

const MiB = 1024 * 1024;

interface HeapUsage {
  usedSize: number;
  backingStorageSize?: number;
}

/** A DevTools session on the page's AudioWorklet isolate. */
async function attachToWorklet(page: Page): Promise<{
  backingBytes: () => Promise<number>;
}> {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const sessionId = await new Promise<string>((resolve, reject) => {
    cdp.on('Target.attachedToTarget', (e: { sessionId: string; targetInfo: { type: string } }) => {
      if (e.targetInfo.type === 'worklet') resolve(e.sessionId);
    });
    // flatten:false — Playwright's CDPSession cannot address a flattened child
    // session, so we talk to the worklet through sendMessageToTarget.
    cdp
      .send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: false })
      .catch(reject);
  });

  let seq = 0;
  const pending = new Map<number, (m: { result?: unknown; error?: unknown }) => void>();
  cdp.on('Target.receivedMessageFromTarget', (e: { sessionId: string; message: string }) => {
    if (e.sessionId !== sessionId) return;
    const m = JSON.parse(e.message) as { id?: number; result?: unknown; error?: unknown };
    if (typeof m.id === 'number') {
      pending.get(m.id)?.(m);
      pending.delete(m.id);
    }
  });
  const send = (method: string): Promise<{ result?: unknown; error?: unknown }> =>
    new Promise((resolve) => {
      const id = ++seq;
      pending.set(id, resolve);
      void cdp.send('Target.sendMessageToTarget', {
        sessionId,
        message: JSON.stringify({ id, method, params: {} }),
      });
    });

  return {
    async backingBytes() {
      await send('HeapProfiler.collectGarbage');
      await send('HeapProfiler.collectGarbage');
      const r = await send('Runtime.getHeapUsage');
      const usage = r.result as HeapUsage | undefined;
      if (typeof usage?.backingStorageSize !== 'number') {
        throw new Error(`worklet Runtime.getHeapUsage gave no backingStorageSize: ${JSON.stringify(r)}`);
      }
      return usage.backingStorageSize;
    },
  };
}

async function deleteNodes(page: Page, ids: string[]): Promise<void> {
  await page.evaluate((list) => {
    const w = globalThis as unknown as {
      __patch: { nodes: Record<string, unknown> };
      __ydoc: { transact: (fn: () => void) => void };
    };
    w.__ydoc.transact(() => {
      for (const id of list) delete w.__patch.nodes[id];
    });
  }, ids);
  // Observable state, not a delay: the audio engine has removed them.
  await page.waitForFunction((list) => {
    const w = globalThis as unknown as {
      __engine?: () => { getDomain?: (d: string) => { nodes?: Map<string, unknown> } | undefined } | null;
    };
    const nodes = w.__engine?.()?.getDomain?.('audio')?.nodes;
    return !!nodes && list.every((id) => !nodes.has(id));
  }, ids);
}

test.describe('worklet dispose: removing a module frees its audio-thread memory', () => {
  // No browser skip: every Playwright project here is Desktop Chrome, and a
  // runtime skip would let this guard go quiet on a green run. If the DevTools
  // worklet target ever disappears, attachToWorklet hangs and the test fails.

  test('TWOTRACKS and CLOUDSEED buffers come back on delete; the module left in the rack keeps its own', async ({ page }) => {
    await page.goto('/rack?seed=none');
    await page.waitForLoadState('domcontentloaded');

    // `keep` stays in the rack for the whole test (the control).
    await spawnPatch(page, [
      { id: 'keep', type: 'twotracks', position: { x: 80, y: 80 } },
      { id: 'tt', type: 'twotracks', position: { x: 80, y: 520 } },
      { id: 'cs', type: 'cloudseed', position: { x: 900, y: 80 } },
    ]);
    await page.waitForFunction(() => {
      const w = globalThis as unknown as {
        __engine?: () => { getDomain?: (d: string) => { nodes?: Map<string, unknown> } | undefined } | null;
      };
      const nodes = w.__engine?.()?.getDomain?.('audio')?.nodes;
      return !!nodes && ['keep', 'tt', 'cs'].every((id) => nodes.has(id));
    });

    const worklet = await attachToWorklet(page);
    const before = await worklet.backingBytes();
    // Sanity: the three processors' buffers are really in this isolate
    // (2 × ~14.7 MiB + ~43.4 MiB). If this fails we are reading the wrong heap.
    expect(before, `worklet ArrayBuffer bytes with all three loaded`).toBeGreaterThan(65 * MiB);

    await deleteNodes(page, ['tt', 'cs']);

    // The dispose message is handled on the audio thread's next message turn;
    // poll the observable (the isolate's bytes), bounded by the test timeout.
    let after = before;
    await expect
      .poll(async () => {
        after = await worklet.backingBytes();
        return before - after;
      }, { message: 'bytes freed in the worklet after deleting TWOTRACKS + CLOUDSEED' })
      .toBeGreaterThan(50 * MiB);

    // The control: the TWOTRACKS still in the rack keeps its ~14.7 MiB.
    expect(after, 'the module left in the rack must keep its buffers').toBeGreaterThan(13 * MiB);

    test.info().annotations.push({
      type: 'worklet-bytes',
      description: `before=${(before / MiB).toFixed(1)} MiB after=${(after / MiB).toFixed(1)} MiB freed=${((before - after) / MiB).toFixed(1)} MiB`,
    });
  });
});

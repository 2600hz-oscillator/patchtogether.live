// A module that is not running says so on its face, and can be started again,
// while the rest of the rack plays on (audio/module-failures.svelte.ts).
import { type Page } from '@playwright/test';
import { test, expect } from './_fixtures';
import { spawnPatch } from './_helpers';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';

test.describe.configure({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS });

type W = {
  __ptFailModules?: string[];
  __patch: { nodes: Record<string, unknown> };
  __engine: () => { read(n: unknown, k: string): unknown; getDomain(d: string): unknown } | null;
};

/** The loudest sample each speaker gets over `frames` drawn frames. */
const speakers = (page: Page, frames = 30) =>
  page.evaluate(
    (n) =>
      new Promise<{ left: number; right: number }>((resolve, reject) => {
        const peak = { left: 0, right: 0 };
        let reads = 0;
        const look = () => {
          const w = globalThis as unknown as W;
          const e = w.__engine();
          const out = w.__patch.nodes['out'];
          for (const [side, key] of [['left', 'outputSnapshotL'], ['right', 'outputSnapshotR']] as const) {
            const got = e?.read(out, key) as { samples: Float32Array } | undefined;
            if (!got) continue;
            reads++;
            for (const v of got.samples) peak[side] = Math.max(peak[side], Math.abs(v));
          }
          if (--n > 0) requestAnimationFrame(look);
          else if (reads) resolve(peak);
          else reject(new Error('the output was never read'));
        };
        look();
      }),
    frames,
  );

const tile = (page: Page, id: string) => page.locator(`.svelte-flow__node[data-id="${id}"] [data-testid="module-shell"]`);

/** `good` is in the left speaker only and `bad` in the right only. */
const twoVoices = (page: Page) =>
  spawnPatch(
    page,
    [
      { id: 'good', type: 'analogVco', position: { x: 40, y: 60 } },
      { id: 'bad', type: 'wavetableVco', position: { x: 300, y: 60 } },
      { id: 'out', type: 'audioOut', position: { x: 560, y: 60 }, params: { master: 0.3 } },
    ],
    [
      { id: 'l', from: { nodeId: 'good', portId: 'saw' }, to: { nodeId: 'out', portId: 'L' } },
      { id: 'r', from: { nodeId: 'bad', portId: 'audio' }, to: { nodeId: 'out', portId: 'R' } },
    ],
  );

test('its engine cannot be made: the face says so, the rest plays, Try again brings it back', async ({ page, rack }) => {
  void rack;
  await page.evaluate(() => { (globalThis as unknown as W).__ptFailModules = ['bad']; });
  await twoVoices(page);

  const notice = tile(page, 'bad').getByTestId('module-failure');
  await expect(notice).toContainText('This module did not start.', { timeout: BOOT_MS });
  await expect(tile(page, 'bad').locator('.tile-body'), 'no controls that do nothing').toHaveCount(0);
  await expect(tile(page, 'good').getByTestId('module-failure')).toHaveCount(0);

  // The pane says the same.
  await tile(page, 'bad').getByTestId('shell-open-dock').click();
  await expect(page.getByTestId('dock-full-view').getByTestId('module-failure')).toBeVisible();

  await expect.poll(async () => (await speakers(page)).left, { timeout: BOOT_MS }).toBeGreaterThan(0.02);
  expect((await speakers(page)).right, 'nothing from the one that failed').toBeLessThan(0.001);

  // Still broken: it says so and can be tried again.
  await notice.getByTestId('module-failure-retry').click();
  await expect(notice).toContainText('This module is still not running.');

  const inRack = () => page.evaluate(() => JSON.stringify((globalThis as unknown as W).__patch.nodes['bad']));
  const before = await inRack();
  await page.evaluate(() => { (globalThis as unknown as W).__ptFailModules = []; });
  await notice.getByTestId('module-failure-retry').click();
  await expect(notice).toHaveCount(0);
  await expect.poll(async () => (await speakers(page)).right, { timeout: BOOT_MS }).toBeGreaterThan(0.02);
  expect((await speakers(page)).left, 'the other one is still playing').toBeGreaterThan(0.02);
  expect(await inRack(), 'nothing about it is in the rack').toBe(before);
});

// Playwright cannot refuse a request made by an audio worklet, so the outage is
// made in the page: the module's own file is asked for at an address that is not
// there. As in a real browser, an address that failed once stays refused, so
// this passes only if Try again asks for the file anew.
test('its sound file did not download: Try again fetches it and it is heard', async ({ page, rack }) => {
  void rack;
  await page.evaluate(() => {
    const w = globalThis as unknown as { __netDown: boolean; __refused: string[] };
    w.__netDown = true;
    w.__refused = [];
    const real = AudioWorklet.prototype.addModule;
    AudioWorklet.prototype.addModule = function (url, options) {
      const u = String(url);
      const refuse = u.includes('wavetable-vco') && (w.__netDown || w.__refused.includes(u));
      if (!refuse) return real.call(this, url, options);
      w.__refused.push(u);
      return real.call(this, `/not-there/${w.__refused.length}.js`, options);
    };
  });
  await twoVoices(page);
  const notice = tile(page, 'bad').getByTestId('module-failure');
  await expect(notice).toContainText('This module did not start.', { timeout: BOOT_MS });

  await page.evaluate(() => { (globalThis as unknown as { __netDown: boolean }).__netDown = false; });
  await notice.getByTestId('module-failure-retry').click();
  await expect(notice).toHaveCount(0);
  await expect.poll(async () => (await speakers(page)).right, { timeout: BOOT_MS }).toBeGreaterThan(0.02);
});

test('Remove takes it out, with Undo', async ({ page, rack }) => {
  void rack;
  await page.evaluate(() => { (globalThis as unknown as W).__ptFailModules = ['bad']; });
  await twoVoices(page);
  await tile(page, 'bad').getByTestId('module-failure-remove').click({ timeout: BOOT_MS });
  await expect(tile(page, 'bad')).toHaveCount(0);
  await expect(page.getByTestId('dock-toast')).toContainText('Deleted');
});

test('the mixer has no face on the canvas: a toast says so, and starts it again', async ({ page, rack }) => {
  void rack;
  await page.evaluate(() => { (globalThis as unknown as W).__ptFailModules = ['mix']; });
  await spawnPatch(page, [{ id: 'good', type: 'analogVco', position: { x: 300, y: 60 } }]);
  // `spawnPatch` cannot pin a module.
  await page.evaluate(() => {
    const w = globalThis as unknown as W & { __ydoc: { transact(fn: () => void): void } };
    w.__ydoc.transact(() => {
      w.__patch.nodes['mix'] = {
        id: 'mix', type: 'mixmstrs', domain: 'audio', position: { x: 40, y: 60 }, params: {}, data: { pinned: true },
      };
    });
  });
  const toast = page.getByTestId('dock-toast');
  await expect(toast).toContainText('did not start.', { timeout: BOOT_MS });
  await page.evaluate(() => { (globalThis as unknown as W).__ptFailModules = []; });
  await toast.getByRole('button', { name: 'Try again' }).click();
  await expect(toast).toHaveCount(0);
  await page.waitForFunction(() => {
    const audio = (globalThis as unknown as W).__engine()?.getDomain('audio') as { nodes: Map<string, unknown> } | undefined;
    return audio?.nodes.has('mix');
  });
});

// Its tape is in the engine that Remove and Try again would both take away. A
// test for each, so that a refusal seen is that button's.
for (const [name, button] of [['Remove', 'module-failure-remove'], ['Try again', 'module-failure-retry']] as const)
test(`a TWOTRACKS that looks stopped but is recording keeps its take: ${name}`, async ({ page, rack }) => {
  void rack;
  await spawnPatch(page, [{ id: 'tt', type: 'twotracks', position: { x: 40, y: 60 } }]);
  await tile(page, 'tt').getByTestId('shell-open-dock').click({ timeout: BOOT_MS });
  const pane = page.getByTestId('dock-full-view');
  const reel = () =>
    page.evaluate(() => {
      const w = globalThis as unknown as W;
      const node = w.__patch.nodes['tt'] as { data?: { transportState_a?: string } } | undefined;
      return { state: node?.data?.transportState_a, head: Number(w.__engine()?.read(node, 'playheadA') ?? 0) };
    });
  await pane.getByTestId('faceplate-tab-a-transport').click();
  await pane.getByTestId('shell-cell-twotracks-rec-a').click();
  await expect.poll(async () => (await reel()).state).toBe('armed');
  await pane.getByTestId('shell-cell-twotracks-play-a').click();
  await expect.poll(async () => (await reel()).state).toBe('rec');
  // A plain recording stops where the tape ends, after 20 seconds, however slow
  // this machine is. An overdub goes round until it is stopped.
  await page.evaluate(() => {
    const tt = (globalThis as unknown as W).__patch.nodes['tt'] as { params: Record<string, number> };
    tt.params.overdub_flag_a = 1;
  });
  await expect.poll(async () => (await reel()).state).toBe('overdub');

  // The browser's own crash signal, without the crash: the tape runs on.
  await page.evaluate(() => {
    const audio = (globalThis as unknown as W).__engine()!.getDomain('audio') as {
      nodes: Map<string, { inputs: Map<string, { node: AudioNode }> }>;
    };
    audio.nodes.get('tt')!.inputs.get('audio_l_in_a')!.node.dispatchEvent(new Event('processorerror'));
  });
  const notice = tile(page, 'tt').getByTestId('module-failure');
  await expect(notice).toContainText('This module stopped working.');

  expect((await reel()).state, 'recording when the button is pressed').toBe('overdub');
  await notice.getByTestId(button).click();
  await expect(page.getByTestId('dock-toast')).toHaveText('TWOTRACKS is recording. Stop the recording first.');
  await expect(notice, 'not removed, and not being tried').toContainText('This module stopped working.');
  const before = await reel();
  expect(before.state).toBe('overdub');
  await expect.poll(async () => (await reel()).head, 'the tape still runs').not.toBe(before.head);
});

test('the browser takes the graphics away: a video module says so', async ({ page, rack }) => {
  void rack;
  await spawnPatch(page, [{ id: 'vid', type: 'lines', position: { x: 40, y: 60 }, domain: 'video' }]);
  await expect(tile(page, 'vid')).toBeVisible({ timeout: BOOT_MS });
  await page.waitForFunction(() => !!(globalThis as unknown as W).__engine()?.getDomain('video'));
  await page.evaluate(() => {
    const v = (globalThis as unknown as W).__engine()!.getDomain('video') as { gl: WebGL2RenderingContext };
    v.gl.getExtension('WEBGL_lose_context')!.loseContext();
  });
  await expect(tile(page, 'vid').getByTestId('module-failure')).toContainText('This module lost its picture.');
  await expect(tile(page, 'vid').getByTestId('module-failure-retry')).toHaveCount(0);
});

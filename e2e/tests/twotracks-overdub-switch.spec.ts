// The OVERDUB switch and the tape agree, always. The switch used to be sent as a
// 1 ms pulse that flipped the tape's own setting, and a pulse the audio thread
// had already passed was lost for good: the switch said overdub and the tape
// recorded over what was there (CI run 52186622182).
//
// The audio thread runs ahead of the time a page can read, by how much depends on
// the machine (lib/audio/gate-trigger.ts). Here the page's clock is made to read
// 10 ms late, so that a pulse timed from it is lost every time and not now and then.

import { test, expect, type Page } from '@playwright/test';
import { AUDIO_READY_MS } from '../_helpers/boot-budget';
import { spawnPatch } from './_helpers';

type Reel = 'a' | 'b';
type W = {
  __lateMs: number;
  __patch: {
    nodes: Record<string, { params: Record<string, number>; data?: Record<string, unknown> }>;
  };
  __ensureEngine: () => Promise<{ read(node: unknown, key: string): unknown }>;
};

/** What the tape itself says it is doing. */
const tape = (page: Page, reel: Reel) =>
  page.evaluate((r) => (globalThis as unknown as W).__patch.nodes.tt!.data?.[`transportState_${r}`], reel);

const setSwitch = (page: Page, reel: Reel, on: boolean) =>
  page.evaluate(([r, v]) => {
    (globalThis as unknown as W).__patch.nodes.tt!.params[`overdub_flag_${r}`] = v;
  }, [reel, on ? 1 : 0] as const);

const clockLateBy = (page: Page, ms: number) =>
  page.evaluate((v) => { (globalThis as unknown as W).__lateMs = v; }, ms);

/** A TWOTRACKS that is recording on `reel`. The tape runs slowly so that it does
 *  not come to its end, where recording stops. */
async function recording(page: Page, reel: Reel, params: Record<string, number> = {}): Promise<void> {
  await page.addInitScript(() => {
    const w = globalThis as unknown as W;
    w.__lateMs = 0;
    const real = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'currentTime')!;
    Object.defineProperty(BaseAudioContext.prototype, 'currentTime', {
      ...real,
      get() { return Math.max(0, (real.get!.call(this) as number) - w.__lateMs / 1000); },
    });
  });
  await page.goto('/rack?seed=none');
  await spawnPatch(page, [
    { id: 'tt', type: 'twotracks', position: { x: 200, y: 160 }, params: { [`rate_${reel}`]: 0.05, ...params } },
  ]);
  await expect.poll(() => page.evaluate(async (r) => {
    const w = globalThis as unknown as W;
    const port = (await w.__ensureEngine()).read(w.__patch.nodes.tt, 'workletPort') as MessagePort | undefined;
    for (const action of ['rec', 'play']) port?.postMessage({ type: 'transport', reel: r, action });
    return !!port;
  }, reel), { timeout: AUDIO_READY_MS }).toBe(true);
  await expect.poll(() => tape(page, reel)).toMatch(/^(rec|overdub)$/);
}

for (const reel of ['a', 'b'] as const) {
  test(`reel ${reel.toUpperCase()}: the tape follows every press, with the page's clock late`, async ({ page }) => {
    await recording(page, reel);
    expect(await tape(page, reel)).toBe('rec');
    await clockLateBy(page, 10);
    for (let press = 1; press <= 10; press++) {
      const on = press % 2 === 1;
      await setSwitch(page, reel, on);
      await expect.poll(() => tape(page, reel), { message: `press ${press}, switch ${on ? 'on' : 'off'}` })
        .toBe(on ? 'overdub' : 'rec');
    }
  });
}

test('a press made while the clock was late does not leave the switch and the tape the wrong way round', async ({ page }) => {
  await recording(page, 'a');
  await clockLateBy(page, 10);
  await setSwitch(page, 'a', true);
  // The switches are read ten times a second. Wait for a reading that has seen it.
  await page.evaluate(() => new Promise<void>((done) => {
    const w = globalThis as unknown as W;
    let left = 2;
    const node = w.__patch.nodes.tt!;
    const real = AudioParam.prototype.setValueAtTime;
    AudioParam.prototype.setValueAtTime = function (...args) {
      if (args[0] === 0.123 && --left === 0) {
        AudioParam.prototype.setValueAtTime = real;
        done();
      }
      return real.apply(this, args);
    };
    node.params.reso_a = 0.123;
  }));
  await clockLateBy(page, 0);
  await setSwitch(page, 'a', false);
  await expect.poll(() => tape(page, 'a')).toBe('rec');
  await setSwitch(page, 'a', true);
  await expect.poll(() => tape(page, 'a')).toBe('overdub');
});

test('a rack that arrives with overdub on records in overdub', async ({ page }) => {
  await recording(page, 'a', { overdub_flag_a: 1 });
  expect(await tape(page, 'a')).toBe('overdub');
  await setSwitch(page, 'a', false);
  await expect.poll(() => tape(page, 'a')).toBe('rec');
});

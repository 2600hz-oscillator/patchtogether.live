// The FREEZE switch and the sound agree, always. The switch used to be sent as a
// 5 ms pulse that flipped the module's own setting, and a pulse the audio thread
// had already passed was lost for good: from then on the switch said frozen when
// the sound was not, and the other way round. TWOTRACKS' OVERDUB had the same.
//
// The audio thread runs ahead of the time a page can read, by how much depends on
// the machine (lib/audio/gate-trigger.ts). Here the page's clock is made to read
// 10 ms late, so that a pulse timed from it is lost every time and not now and then.
//
// Whether it is frozen is told by ear: with its input cut, only a frozen CLOUDS
// goes on sounding. All waits are counted on the audio clock, since the module
// holds two seconds of audio whatever the machine.

import { test, expect, type Page } from '@playwright/test';
import { AUDIO_READY_MS } from '../_helpers/boot-budget';
import { spawnPatch } from './_helpers';

test.describe.configure({ timeout: 90_000 });

type Clouds = { inputs: Map<string, { node: AudioNode }>; readParam(id: string): number };
type W = {
  __lateMs: number;
  __frozen: () => Promise<boolean>;
  __soundsWithInput: () => Promise<boolean>;
  __patch: { nodes: Record<string, { params: Record<string, number> }> };
  __ensureEngine: () => Promise<{ getDomain(d: string): { nodes: Map<string, Clouds> } }>;
  __engine: () => { readParam(node: unknown, id: string): number };
};

const clockLateBy = (page: Page, ms: number) =>
  page.evaluate((v) => { (globalThis as unknown as W).__lateMs = v; }, ms);

/** A CLOUDS with a tone going in, and nothing of the dry sound coming out. Short
 *  grains read from just behind the newest audio, so it answers quickly. */
async function boot(page: Page, freeze: 0 | 1, lateMs: number): Promise<void> {
  await page.addInitScript((late) => {
    const w = globalThis as unknown as W;
    w.__lateMs = late;
    const real = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'currentTime')!;
    Object.defineProperty(BaseAudioContext.prototype, 'currentTime', {
      ...real,
      get() { return Math.max(0, (real.get!.call(this) as number) - w.__lateMs / 1000); },
    });
  }, lateMs);
  await page.goto('/rack?seed=none');
  await spawnPatch(page, [{
    id: 'cl', type: 'clouds', position: { x: 200, y: 160 },
    params: { blend: 1, density: 0.9, size: 0, position: 0, freeze },
  }]);
  await expect.poll(() => page.evaluate(async () => {
    const w = globalThis as unknown as W;
    return (await w.__ensureEngine()).getDomain('audio').nodes.has('cl');
  }), { timeout: AUDIO_READY_MS }).toBe(true);
  await page.evaluate(async () => {
    const w = globalThis as unknown as W;
    const clouds = (await w.__ensureEngine()).getDomain('audio').nodes.get('cl')!.inputs.get('in_l')!.node;
    const ctx = clouds.context as AudioContext;
    const tone = new OscillatorNode(ctx, { frequency: 440 });
    const input = new GainNode(ctx, { gain: 1 });
    const ear = new AnalyserNode(ctx, { fftSize: 2048 });
    tone.connect(input).connect(clouds, 0, 0);
    clouds.connect(ear, 0);
    tone.start();
    const buf = new Float32Array(2048);
    /** Is anything heard between `from` and `to` seconds of audio from now? */
    const heard = async (from: number, to: number): Promise<boolean> => {
      const start = ctx.currentTime;
      for (;;) {
        await new Promise((r) => setTimeout(r, 10));
        const gone = ctx.currentTime - start;
        if (gone >= from) {
          ear.getFloatTimeDomainData(buf);
          if (Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length) > 0.02) return true;
        }
        if (gone > to) return false;
      }
    };
    // A frozen ring is two seconds long and may hold a gap from an earlier look,
    // so listen for longer than the gap, and let the tone back in for the next.
    w.__frozen = async () => {
      input.gain.value = 0;
      const frozen = await heard(0.3, 1.8);
      input.gain.value = 1;
      const back = ctx.currentTime;
      while (ctx.currentTime - back < 0.8) await new Promise((r) => setTimeout(r, 10));
      return frozen;
    };
    w.__soundsWithInput = () => heard(0.3, 3);
  });
}

const frozen = (page: Page) => page.evaluate(() => (globalThis as unknown as W).__frozen());

/** Set the switch, and wait until the module has been told. */
async function setSwitch(page: Page, on: boolean): Promise<void> {
  await page.evaluate((v) => { (globalThis as unknown as W).__patch.nodes.cl!.params.freeze = v; }, on ? 1 : 0);
  await expect.poll(() => page.evaluate(() => {
    const w = globalThis as unknown as W;
    return w.__engine().readParam(w.__patch.nodes.cl, 'freeze');
  })).toBe(on ? 1 : 0);
}

test('the sound follows every press, with the page\'s clock late', async ({ page }) => {
  await boot(page, 0, 0);
  expect(await frozen(page)).toBe(false);
  await clockLateBy(page, 10);
  for (let press = 1; press <= 6; press++) {
    const on = press % 2 === 1;
    await setSwitch(page, on);
    expect(await frozen(page), `press ${press}, switch ${on ? 'on' : 'off'}`).toBe(on);
  }
});

test('a press made while the clock was late does not leave the switch and the sound the wrong way round', async ({ page }) => {
  await boot(page, 0, 0);
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as W).__soundsWithInput())).toBe(true);
  await clockLateBy(page, 10);
  await setSwitch(page, true);
  await clockLateBy(page, 0);
  await setSwitch(page, false);
  expect(await frozen(page)).toBe(false);
  await setSwitch(page, true);
  expect(await frozen(page)).toBe(true);
});

test('a rack that arrives frozen is frozen, and thaws', async ({ page }) => {
  // Later than the 50 ms the first pulse was given.
  await boot(page, 1, 80);
  const sounds = () => page.evaluate(() => (globalThis as unknown as W).__soundsWithInput());
  expect(await sounds(), 'nothing has been recorded, so a frozen one is silent').toBe(false);
  await setSwitch(page, false);
  expect(await sounds()).toBe(true);
});

// MUTE, SOLO and the SIGNAL LAMPS, measured on the shipped DSP.
//
// Assertions only, nothing pinned. The unit tests mock the Faust node, so they
// cannot tell whether a switch silences anything: this file is where it is
// heard. The last test goes through the real factory and its params.

import { describe, expect, it } from 'vitest';
import { OfflineAudioContext } from 'node-web-audio-api';
import { SAMPLE_RATE } from '../../setup/capture';
import { renderFaustOffline } from '../../setup/faust-offline';
import {
  MIXMSTRS_SIGNAL_OUTPUT,
  mixmstrsDef,
  mixmstrsPostFaderTap,
  mixmstrsSignalLamps,
} from '$lib/audio/modules/mixmstrs';

const SR = SAMPLE_RATE;
const N = Math.round(0.5 * SR);
const SETTLE = Math.round(0.2 * SR); // past the si.smoo ramp-in on the faders

const HZ = [220, 330, 470]; // channels 1, 2, 3
const tone = (hz: number, amp = 0.4) =>
  Float32Array.from({ length: N }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / SR));

/** Amplitude of one frequency over the settled window. */
function level(buf: Float32Array, hz: number): number {
  let re = 0;
  let im = 0;
  for (let i = SETTLE; i < N; i++) {
    const w = (2 * Math.PI * hz * i) / SR;
    re += buf[i]! * Math.cos(w);
    im += buf[i]! * Math.sin(w);
  }
  return (2 * Math.hypot(re, im)) / (N - SETTLE);
}
const peak = (buf: Float32Array) => {
  let p = 0;
  for (let i = SETTLE; i < N; i++) p = Math.max(p, Math.abs(buf[i]!));
  return p;
};

const OUTS = Array.from({ length: MIXMSTRS_SIGNAL_OUTPUT + 1 }, (_, i) => `o${i}`);

async function render(params: Record<string, number>, amps = [0.4, 0.4, 0.4]) {
  const inputs: (Float32Array | null)[] = new Array(20).fill(null);
  HZ.forEach((hz, ch) => {
    inputs[2 * ch] = tone(hz, amps[ch]);
    inputs[2 * ch + 1] = tone(hz, amps[ch]);
  });
  const sends = Object.fromEntries([1, 2, 3].flatMap((c) => [[`ch${c}_send1`, 1], [`ch${c}_send2`, 1]]));
  const o = await renderFaustOffline({
    name: 'mixmstrs', totalSamples: N, inputs, params: { ...sends, ...params }, outputs: OUTS,
  });
  return {
    masterL: o.o0!, masterR: o.o1!, send1L: o.o2!, send2L: o.o4!,
    tap: (ch0: number) => o[`o${mixmstrsPostFaderTap(ch0).l}`]!,
    lamps: o[`o${MIXMSTRS_SIGNAL_OUTPUT}`]!,
  };
}

/** Which of the three tones a buffer carries. */
const heard = (buf: Float32Array) => HZ.map((hz) => level(buf, hz) > 0.05);

describe('ART mixmstrs / mute', () => {
  it('a muted channel is silent in the master and its neighbours are untouched', async () => {
    const open = await render({});
    const m = await render({ ch1_mute: 1 });
    expect(heard(open.masterL), 'control: all three are heard').toEqual([true, true, true]);
    expect(heard(m.masterL)).toEqual([false, true, true]);
    expect(heard(m.masterR)).toEqual([false, true, true]);
    // Exactly zero, not merely quiet.
    expect(peak(m.tap(0))).toBe(0);
    expect(level(m.masterL, HZ[1]!)).toBeCloseTo(level(open.masterL, HZ[1]!), 5);
  });

  it('a POST send goes silent with the channel, a PRE send keeps carrying it', async () => {
    const b = await render({ ch1_mute: 1, send1Pre: 0, send2Pre: 1 });
    expect(heard(b.send1L), 'POST').toEqual([false, true, true]);
    expect(heard(b.send2L), 'PRE').toEqual([true, true, true]);
    expect(heard(b.masterL)).toEqual([false, true, true]);
  });
});

describe('ART mixmstrs / solo', () => {
  it('only the soloed channels are heard, and several can be soloed', async () => {
    expect(heard((await render({ ch2_solo: 1 })).masterL)).toEqual([false, true, false]);
    expect(heard((await render({ ch1_solo: 1, ch3_solo: 1 })).masterL)).toEqual([true, false, true]);
  });

  // Owner, 2026-12-27: solo does not close the other channels' sends.
  it('solo leaves both sends exactly as they were, PRE or POST', async () => {
    const pre = { send1Pre: 0, send2Pre: 1 };
    const open = await render(pre);
    const solo = await render({ ...pre, ch2_solo: 1 });
    expect(heard(solo.masterL), 'the solo is on').toEqual([false, true, false]);
    expect(heard(solo.send1L)).toEqual([true, true, true]);
    expect(Buffer.from(solo.send1L.buffer).equals(Buffer.from(open.send1L.buffer)), 'POST, sample for sample').toBe(true);
    expect(Buffer.from(solo.send2L.buffer).equals(Buffer.from(open.send2L.buffer)), 'PRE, sample for sample').toBe(true);
  });

  it('a channel that is muted and soloed stays silent, and so do the others; its sends follow the mute', async () => {
    const b = await render({ ch1_mute: 1, ch1_solo: 1, send1Pre: 0, send2Pre: 1 });
    expect(peak(b.masterL)).toBe(0);
    expect(heard(b.send1L), 'POST').toEqual([false, true, true]);
    expect(heard(b.send2L), 'PRE').toEqual([true, true, true]);
  });

  it('a channel that solo silences reads zero after its fader', async () => {
    const b = await render({ ch2_solo: 1 });
    expect(peak(b.tap(0))).toBe(0);
    expect(peak(b.tap(1))).toBeGreaterThan(0.05);
  });

  it('a soloed channel plays at the level it had, and the returns stay open', async () => {
    const open = await render({});
    const solo = await render({ ch2_solo: 1 });
    expect(level(solo.masterL, HZ[1]!)).toBeCloseTo(level(open.masterL, HZ[1]!), 5);

    const inputs: (Float32Array | null)[] = new Array(20).fill(null);
    inputs[16] = tone(220);
    const ret = await renderFaustOffline({
      name: 'mixmstrs', totalSamples: N, inputs, params: { ch2_solo: 1 }, outputs: ['masterL'],
    });
    expect(level(ret.masterL!, 220)).toBeGreaterThan(0.05);
  });
});

describe('ART mixmstrs / signal lamps', () => {
  const lit = (buf: Float32Array) => mixmstrsSignalLamps(buf[N - 1]!);

  it('lights exactly the channels that are being fed', async () => {
    const b = await render({}, [0.4, 0, 0.4]);
    expect(lit(b.lamps)).toEqual([true, false, true, false, false, false, false, false]);
  });

  it('still lights with the fader down, the channel muted, and another soloed', async () => {
    const b = await render({ ch1_mute: 1, ch2_volume: 0, ch4_solo: 1 });
    expect(peak(b.masterL), 'nothing is heard').toBe(0);
    expect(lit(b.lamps).slice(0, 4)).toEqual([true, true, true, false]);
  });

  it('holds after a short hit, then goes dark; one leg is enough', async () => {
    const inputs: (Float32Array | null)[] = new Array(20).fill(null);
    const click = new Float32Array(N);
    click[1000] = -0.5;
    inputs[15] = click; // channel 8, right leg only
    const o = await renderFaustOffline({ name: 'mixmstrs', totalSamples: N, inputs, outputs: OUTS });
    const lamps = o[`o${MIXMSTRS_SIGNAL_OUTPUT}`]!;
    const at = (i: number) => mixmstrsSignalLamps(lamps[i]!)[7];
    expect([at(999), at(1000), at(1000 + Math.round(0.1 * SR)), at(1000 + Math.round(0.15 * SR))])
      .toEqual([false, true, true, false]);
  });
});

describe('ART mixmstrs / the switches through the real factory', () => {
  /** Steady level in, `switchTo` applied half way. A constant input makes the
   *  output the gain itself, so a step in it IS the click. */
  async function gainOverTime(paramId: string, from: number, to: number): Promise<Float32Array> {
    const ctx = new OfflineAudioContext({ numberOfChannels: 1, length: N, sampleRate: SR });
    const handle = await mixmstrsDef.factory(ctx as unknown as AudioContext, {
      id: 'm', type: 'mixmstrs', position: { x: 0, y: 0 }, params: { [paramId]: from },
    } as never);
    const src = ctx.createConstantSource();
    src.offset.value = 1;
    src.connect(handle.inputs.get('ch1L')!.node);
    src.start(0);
    // The published AudioParam, which is where a CV cable or clip automation lands.
    handle.inputs.get(paramId)!.param!.setValueAtTime(to, 0.35);
    const out = handle.outputs.get('masterL')!;
    out.node.connect(ctx.destination, out.output);
    const buf = (await ctx.startRendering()).getChannelData(0).slice();
    handle.dispose?.();
    return buf;
  }

  for (const [name, id, from, to] of [
    ['mute on', 'ch1_mute', 0, 1],
    ['mute off', 'ch1_mute', 1, 0],
    ['another channel soloed', 'ch2_solo', 0, 1],
  ] as const) {
    it(`${name}: takes effect within 10 ms and never jumps`, async () => {
      const g = await gainOverTime(id, from, to);
      const before = g[Math.round(0.34 * SR)]!;
      const after = g[Math.round(0.36 * SR)]!;
      const [open, shut] = from ? [after, before] : [before, after];
      expect(open).toBeGreaterThan(0.5);
      expect(shut).toBe(0);
      let step = 0;
      for (let i = Math.round(0.33 * SR); i < Math.round(0.37 * SR); i++) {
        step = Math.max(step, Math.abs(g[i]! - g[i - 1]!));
      }
      // A 5 ms straight ramp moves 1/240 of the level per sample at 48 kHz; a
      // hard switch moves all of it at once.
      expect(step).toBeGreaterThan(0);
      expect(step / open).toBeLessThan(0.006);
    });
  }
});

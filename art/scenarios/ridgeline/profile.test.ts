// Play the same processor and table builder as the module. The browser
// spec covers the live factory, binding to MIDI Lane and the dock.
import { expect, it } from 'vitest';
import { loadTerrain } from '$lib/audio/ridgeline-terrain';
import { pinAll, repoSourceSha, SAMPLE_RATE } from '../../setup/capture';
import { captureWorkletProcessor, renderWorklet, type WorkletProcessorLike } from '../../setup/worklet';

interface Processor extends WorkletProcessorLike {
  port: { onmessage: (event: { data: unknown }) => void };
}

const length = SAMPLE_RATE;
async function sweep(skiArea: string, profile: string, spread = 4) {
  const Proc = await captureWorkletProcessor('wavecel', () => import('../../../packages/dsp/src/wavecel'), SAMPLE_RATE);
  const voice = new Proc() as Processor;
  const resolve = await loadTerrain();
  const { frames } = resolve({ skiArea, profile });
  voice.port.onmessage({ data: { type: 'loadWavetable', frames: frames.map((f) => Array.from(f)) } });
  return renderWorklet(voice, {
    totalSamples: length,
    inputs: [],
    params: {
      tune: -12, fine: 0, spread, fold: 0,
      morph: Float32Array.from({ length }, (_, i) => i / (length - 1)),
    },
    outputs: ['left', 'right'],
  });
}

function difference(a: Float32Array, b: Float32Array) {
  return Math.sqrt(a.reduce((sum, sample, i) => sum + (sample - b[i]!) ** 2, 0) / a.length);
}

it('renders a repeatable stereo traverse of Killington and distinguishes area, profile and width', async () => {
  const audio = await sweep('killington', 'height');
  const repeat = await sweep('killington', 'height');
  const mono = await sweep('killington', 'height', 1);
  for (const side of ['left', 'right']) {
    const samples = audio[side]!;
    expect(samples.every(Number.isFinite)).toBe(true);
    expect(difference(samples, new Float32Array(length))).toBeGreaterThan(0.1);
    expect(difference(samples, repeat[side]!)).toBe(0);
  }
  expect(difference(mono.left!, mono.right!)).toBe(0);
  expect(difference(audio.left!, audio.right!)).toBeGreaterThan(0.01);
  expect(difference(audio.left!, (await sweep('cannon', 'height')).left!)).toBeGreaterThan(0.1);
  expect(difference(audio.left!, (await sweep('killington', 'slope')).left!)).toBeGreaterThan(0.1);
  const sha = await repoSourceSha(
    'packages/web/src/lib/audio/ridgeline-terrain.ts',
    'packages/web/src/lib/audio/ridgeline-dem.json',
    'packages/dsp/src/wavecel.ts',
    'packages/dsp/src/lib/wavetable-osc.ts',
  );
  await pinAll('ridgeline', sha, audio);
});

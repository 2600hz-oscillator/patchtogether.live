import { describe, expect, it } from 'vitest';
import type { Es9OwnerSnapshot } from '$lib/audio/es9/bridge-owner';
import { browserDelayS, createDelaySmoother, es9DelayS } from './output-delay';

const device = { rate: 48000, bufferFrames: 128 } as Es9OwnerSnapshot['device'];
const meters = { outputBufferFrames: 512 } as Es9OwnerSnapshot['meters'];

describe('how long until a sample is at the jack', () => {
  it('adds up the ES-9 path while it is connected, and only then', () => {
    expect(es9DelayS({ state: 'connected', device, meters })).toBeCloseTo(0.005 + 640 / 48000, 9);
    expect(es9DelayS({ state: 'connected', device, meters: null })).toBeCloseTo(0.005 + 256 / 48000, 9);
    expect(es9DelayS({ state: 'connecting', device: null, meters: null })).toBeNull();
    expect(es9DelayS(null)).toBeNull();
  });

  it('uses what the browser reports otherwise, and zero when it says nothing', () => {
    expect(browserDelayS({ baseLatency: 0.005, outputLatency: 0.02 })).toBeCloseTo(0.025, 9);
    expect(browserDelayS({})).toBe(0);
  });

  it('eases a wobble and jumps to a new path', () => {
    const smooth = createDelaySmoother();
    expect(smooth(0.02)).toBe(0.02);
    expect(smooth(0.03)).toBeCloseTo(0.021, 9);
    expect(smooth(0.06)).toBe(0.06);
  });
});

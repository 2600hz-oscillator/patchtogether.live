// Test support: an AudioContext stand-in whose analysers return the newest
// samples of a wave the test wrote, as of a "now" the test sets. Lets a test push
// a known number of pulses through a module's REAL factory and count what it did.

import { TRIGGER_PULSE_S } from '$lib/audio/gate-trigger';

export const SR = 48000;
export const TICK_S = 0.025;

class FakeParam {
  value = 0;
  setValueAtTime(v: number) { this.value = v; return this; }
  setTargetAtTime(v: number) { this.value = v; return this; }
  linearRampToValueAtTime(v: number) { this.value = v; return this; }
  cancelScheduledValues() { return this; }
}

/** An input node (gain or analyser) that may carry a test signal. */
export class FakeNode {
  signal: Float32Array | null = null;
  upstream: FakeNode[] = [];
  gain = new FakeParam();
  delayTime = new FakeParam();
  pan = new FakeParam();
  connect(dst: unknown) { if (dst instanceof FakeNode) dst.upstream.push(this); }
  disconnect() {}
  sampleAt(i: number): number {
    const own = this.signal && i >= 0 && i < this.signal.length ? this.signal[i]! : 0;
    return this.upstream.reduce((sum, n) => sum + n.sampleAt(i), own);
  }
}
export class FakeConstant extends FakeNode {
  offset = new FakeParam();
  start() {}
  stop() {}
}
/** getFloatTimeDomainData hands back the newest `fftSize` samples as of `now`,
 *  exactly as the real ring does. */
export class FakeAnalyser extends FakeNode {
  fftSize = 2048;
  smoothingTimeConstant = 0;
  frequencyBinCount = 1024;
  constructor(private ctx: FakeCtx) { super(); }
  getFloatTimeDomainData(out: Float32Array) {
    const end = Math.round(this.ctx.currentTime * SR);
    for (let i = 0; i < out.length; i++) out[i] = this.sampleAt(end - out.length + i);
  }
  getFloatFrequencyData(out: Float32Array) { out.fill(-100); }
}
/** One signal per channel: `connect(dst, n)` hands on channel n's alone. */
export class FakeSplitter extends FakeNode {
  channels = Array.from({ length: 32 }, () => new FakeNode());
  override connect(dst: unknown, output = 0) { this.channels[output]!.connect(dst); }
}
export class FakeCtx {
  currentTime = 0;
  sampleRate = SR;
  createGain() { return new FakeNode(); }
  createConstantSource() { return new FakeConstant(); }
  createAnalyser() { return new FakeAnalyser(this); }
  createChannelSplitter() { return new FakeSplitter(); }
  createChannelMerger() { return new FakeNode(); }
  createStereoPanner() { return new FakeNode(); }
  createDelay() { return new FakeNode(); }
  audioWorklet = { addModule: () => Promise.resolve() };
}

export function pulses(startsS: number[], widthS = TRIGGER_PULSE_S): Float32Array {
  const wave = new Float32Array(Math.ceil((Math.max(...startsS) + widthS + 0.2) * SR));
  for (const s of startsS) {
    wave.fill(1, Math.round(s * SR), Math.round((s + widthS) * SR));
  }
  return wave;
}
/** N starts whose phase against the 25 ms tick walks, so some land wholly
 *  between two ticks (where the old detector was blind) and some do not. */
export const walkingStarts = (n: number): number[] => Array.from({ length: n }, (_, i) => 0.06 + i * 0.087);

/** How many of these pulses the SHIPPED-BEFORE detector would have seen: the
 *  newest sample at each tick, compared with the newest one at the last tick. */
export function tailSampleCount(wave: Float32Array, tickS = TICK_S): number {
  let last = 0;
  let n = 0;
  for (let k = 1; k * tickS * SR < wave.length; k++) {
    const cur = wave[Math.round(k * tickS * SR) - 1]!;
    if (last < 0.5 && cur >= 0.5) n++;
    last = cur;
  }
  return n;
}

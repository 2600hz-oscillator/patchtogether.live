// MM-TAP: the MetaModule bridge's ears on the audio thread. One input for each
// lane (eight jacks, then nine sync cables), no outputs. All the meaning is in lib/mm-tap-core.ts; this only moves buffers.
//
// Messages IN:  { type: 'config', classes?: number[], ranges?: number[] }
//               { type: 'dispose' }  stop, so the node can be collected.
// Messages OUT: { type: 'changes', frames, jacks, numbers }  at most one a block,
//               and none while nothing changes. The first one carries all eight
//               jacks.
//
// No top-level export: it would end up in dist/mm-tap.js and break the ART
// harness, which evaluates the bundle as a classic script (see seq-clock.ts).

import { MmTapCore, type MmTapConfig } from './lib/mm-tap-core';

class MmTapProcessor extends AudioWorkletProcessor {
  private core = new MmTapCore(sampleRate);
  private disposed = false;
  private channels: (Float32Array | undefined)[] = [];

  constructor(options?: { processorOptions?: Partial<MmTapConfig> }) {
    super(options);
    if (options?.processorOptions) this.core.setConfig(options.processorOptions);
    this.port.onmessage = (e: MessageEvent) => {
      const msg = e.data as ({ type?: string } & Partial<MmTapConfig>) | null;
      if (msg?.type === 'config') this.core.setConfig(msg);
      else if (msg?.type === 'dispose') this.disposed = true;
    };
  }

  process(inputs: Float32Array[][]): boolean {
    if (this.disposed) return false;
    let frames = 128;
    for (let j = 0; j < inputs.length; j++) {
      const samples = inputs[j]?.[0];
      this.channels[j] = samples;
      if (samples) frames = samples.length;
    }
    const report = this.core.process(this.channels, frames, currentFrame);
    if (report) this.port.postMessage({ type: 'changes', ...report });
    return true;
  }
}

registerProcessor('mm-tap', MmTapProcessor);

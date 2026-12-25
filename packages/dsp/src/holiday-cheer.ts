// HOLIDAY CHEER — the AudioWorklet processor. A gate + pitch melody player
// for public-domain Christmas carols; all musical logic lives in the pure
// ./lib/holiday-cheer-core.ts.
//
// Inputs:  inputs[0] = clock (rising edge = one 16th step, when patched)
//          inputs[1] = reset (rising edge restarts the song / medley)
// Outputs: outputs[0] = pitch (V/oct, C4 = 0 V)
//          outputs[1] = gate  (0 | 1)
//
// IMPORTANT: this file does NOT export anything at the top level — a top-level
// export leaks into the bundled dist/holiday-cheer.js and breaks the ART
// classic-script eval. The processor registers via its side effect only.

import { HolidayCheerCore } from './lib/holiday-cheer-core';

const G = globalThis as unknown as {
  AudioWorkletProcessor?: unknown;
  registerProcessor?: unknown;
};
if (typeof G.AudioWorkletProcessor === 'undefined') {
  G.AudioWorkletProcessor = class {};
}
if (typeof G.registerProcessor === 'undefined') {
  G.registerProcessor = () => {};
}

class HolidayCheerProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'tempo', defaultValue: 120, minValue: 20, maxValue: 300, automationRate: 'k-rate' as const },
      { name: 'song', defaultValue: 0, minValue: 0, maxValue: 64, automationRate: 'k-rate' as const },
      { name: 'transpose', defaultValue: 0, minValue: -48, maxValue: 48, automationRate: 'k-rate' as const },
      { name: 'length', defaultValue: 0.8, minValue: 0.05, maxValue: 1, automationRate: 'k-rate' as const },
      { name: 'clockConnected', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' as const },
    ];
  }

  private core = new HolidayCheerCore(typeof sampleRate === 'number' ? sampleRate : 48000);

  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean {
    const pitchOut = outputs[0]?.[0];
    const gateOut = outputs[1]?.[0];
    if (!pitchOut || !gateOut) return true;
    this.core.process(pitchOut, gateOut, inputs[0]?.[0], inputs[1]?.[0], pitchOut.length, {
      tempo: parameters.tempo![0]!,
      song: parameters.song![0]!,
      transpose: parameters.transpose![0]!,
      length: parameters.length![0]!,
      clockConnected: parameters.clockConnected![0]!,
    });
    return true;
  }
}

registerProcessor('holiday-cheer', HolidayCheerProcessor);

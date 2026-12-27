// One TRIGGER input for a module whose logic runs on the main thread: the node
// to register as the input port, and the number of rising edges that arrived
// since the last scheduler tick. The counting is `createEdgeCounter`'s; this
// only owns the three nodes around it, so a module with five trigger jacks does
// not spell them out five times.
//
// TRIGGER inputs only (`edge: 'trigger'`). A gate input acts on the level and
// must not be read through this.

import { createEdgeCounter } from './edge-detect';

/** ~341 ms at 48 kHz. The scheduler tick is 25 ms, but a busy main thread can
 *  hold it up for 80-150 ms, and an edge older than the ring is gone. Same
 *  size as TIMELORDE's start/stop inputs, for the same reason. */
export const TRIGGER_TAP_FFT_SIZE = 16384;

export interface TriggerTap {
  /** Register this as the input port's node. */
  node: AudioNode;
  /** Rising edges since the previous call. Call once per scheduler tick. */
  poll(): number;
  /** The same edges as audio-clock times. Call this or `poll` per tick, not both. */
  pollTimes(): number[];
  /** Forget everything before now. */
  reset(): void;
  dispose(): void;
}

export function createTriggerTap(ctx: BaseAudioContext): TriggerTap {
  const gain = ctx.createGain();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = TRIGGER_TAP_FFT_SIZE;
  analyser.smoothingTimeConstant = 0;
  gain.connect(analyser);
  // Keeps the analyser running with nothing patched, so a cable pulled while
  // high reads as a fall instead of freezing the ring at 1.
  const silence = ctx.createConstantSource();
  silence.offset.value = 0;
  silence.start();
  silence.connect(gain);
  const counter = createEdgeCounter({ ctx, analyser });
  return {
    node: gain,
    poll: () => counter.poll(ctx.currentTime),
    pollTimes: () => counter.pollTimes(ctx.currentTime),
    reset: () => counter.reset(),
    dispose() {
      try { silence.stop(); } catch { /* already stopped */ }
      silence.disconnect();
      gain.disconnect();
      analyser.disconnect();
    },
  };
}

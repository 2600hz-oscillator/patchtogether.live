// How long after its context time a sample comes out of a jack.
//
// The MetaModule's jacks should move together with the ES-9's, so when an ES-9
// is connected its path sets the delay. Otherwise it is the browser's own output,
// so the jacks move together with the speakers.
//
// THE ES-9 FIGURE IS AN ESTIMATE, not a measurement: it adds up what the es9
// bridge reports. The module's Delay knob covers what is left.

import type { Es9OwnerSnapshot } from '$lib/audio/es9/bridge-owner';

/** The bridge worker empties the ring every 10 ms, so a sample waits 5 on average. */
const ES9_DRAIN_WAIT_S = 0.005;

/** The ES-9's path, or null when it is not connected. */
export function es9DelayS(snap: Pick<Es9OwnerSnapshot, 'state' | 'device' | 'meters'> | null): number | null {
  if (!snap || snap.state !== 'connected' || !snap.device) return null;
  const { rate, bufferFrames } = snap.device;
  if (!(rate > 0)) return null;
  // Waiting in the helper program, then one buffer on its way to the jacks.
  const waiting = snap.meters?.outputBufferFrames ?? bufferFrames;
  return ES9_DRAIN_WAIT_S + (Math.max(0, waiting) + bufferFrames) / rate;
}

export function browserDelayS(ctx: { baseLatency?: number; outputLatency?: number }): number {
  return (ctx.baseLatency || 0) + (ctx.outputLatency || 0);
}

/** The helper's buffer level wobbles many times a second. Following it closely
 *  would wobble the jacks, so small changes are eased in and a big one, such as
 *  an ES-9 coming or going, is taken at once. */
export function createDelaySmoother(): (targetS: number) => number {
  let value: number | null = null;
  return (targetS) => {
    if (value === null || Math.abs(targetS - value) > 0.02) value = targetS;
    else value += (targetS - value) * 0.1;
    return value;
  };
}

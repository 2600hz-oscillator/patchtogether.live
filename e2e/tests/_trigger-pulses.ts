// A KNOWN number of short trigger pulses, on a real cable.
//
// No module in the rack says how many pulses it has sent, so a test that wants
// "N in, N out" cannot count with one. This puts a scheduled train on a SCALER's
// input (gain 1): the SCALER is the real source module and its cable is what
// carries the pulses to the module under test.

import type { Page } from '@playwright/test';
import { TRIGGER_PULSE_S } from '../../packages/web/src/lib/audio/gate-trigger';

/** Schedule `count` pulses of the rack's standard trigger width (5 ms) on
 *  `scalerId`'s input, and return once the audio clock has passed the last one.
 *  They are 87 ms apart, so their place against the 25 ms scheduler tick walks:
 *  most of them start and end between two ticks. */
export async function sendTriggers(page: Page, scalerId: string, count: number): Promise<void> {
  await page.evaluate(async ({ id, n, widthS }) => {
    const audio = (globalThis as unknown as {
      __engine: () => { getDomain: (d: string) => {
        ctx: AudioContext;
        getInputNode: (nodeId: string, portId: string) => { node: AudioNode; input: number } | null;
      } };
    }).__engine().getDomain('audio');
    const { ctx } = audio;
    const dst = audio.getInputNode(id, 'in');
    if (!dst) throw new Error(`sendTriggers: ${id} has no live input`);
    const src = ctx.createConstantSource();
    src.offset.value = 0;
    src.connect(dst.node, 0, dst.input);
    src.start();
    const first = ctx.currentTime + 0.2;
    let end = first;
    for (let i = 0; i < n; i++) {
      const at = first + i * 0.087;
      src.offset.setValueAtTime(1, at);
      src.offset.setValueAtTime(0, at + widthS);
      end = at + widthS;
    }
    // One more scheduler tick and a bit past the last fall.
    while (ctx.currentTime < end + 0.1) await new Promise((r) => requestAnimationFrame(r));
    src.stop();
    src.disconnect();
  }, { id: scalerId, n: count, widthS: TRIGGER_PULSE_S });
}

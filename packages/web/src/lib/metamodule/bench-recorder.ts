// A recorder for the bench page: one audio input, channel 1, into memory.
// Opened by a press, closed by a press or by leaving the page.

import tapWorkletUrl from '@patchtogether.live/dsp/dist/samsloop-tap.js?url';
import { buildAudioInConstraints } from '$lib/audio/devices';
import { createWorkletNode } from '$lib/audio/worklet-guard';

export interface BenchRecorder {
  readonly sampleRate: number;
  start(): void;
  stop(): Float32Array;
  close(): void;
}

/** Call from a press: the browser asks for permission here. */
export async function openRecorder(deviceId: string | null): Promise<BenchRecorder> {
  const ctx = new AudioContext();
  let stream: MediaStream | null = null;
  const close = (): void => {
    stream?.getTracks().forEach((t) => t.stop());
    if (ctx.state !== 'closed') void ctx.close();
  };
  try {
    stream = await navigator.mediaDevices.getUserMedia(
      buildAudioInConstraints(deviceId, { musicMode: true }),
    );
    await ctx.audioWorklet.addModule(tapWorkletUrl);
    await ctx.resume();
    const tap = createWorkletNode(null, ctx, 'samsloop-tap', {
      numberOfInputs: 2,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    const split = ctx.createChannelSplitter(2);
    ctx.createMediaStreamSource(stream).connect(split);
    split.connect(tap, 0, 0);
    // The tap writes nothing to its output, so this stays silent.
    tap.connect(ctx.destination);
    let chunks: Float32Array[] = [];
    tap.port.onmessage = (e: MessageEvent<{ type: string; l: Float32Array }>) => {
      if (e.data.type === 'chunk') chunks.push(e.data.l);
    };
    return {
      sampleRate: ctx.sampleRate,
      start() {
        chunks = [];
        tap.port.postMessage({ type: 'enable', enabled: true });
      },
      stop() {
        tap.port.postMessage({ type: 'enable', enabled: false });
        const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
        let at = 0;
        for (const c of chunks) {
          all.set(c, at);
          at += c.length;
        }
        chunks = [];
        return all;
      },
      close,
    };
  } catch (err) {
    close();
    throw err;
  }
}

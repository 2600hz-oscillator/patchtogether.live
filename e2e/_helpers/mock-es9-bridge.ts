// A stand-in for the ES-9's helper program: the real protocol over a real socket
// on a free local port. Only the hardware is missing. It keeps what the app sends
// to each hardware channel, so a test can listen to an ES-9 jack.
//
// `routeEs9ToMock` MUST run before the page opens. Without it the app would talk
// to a real helper on this computer, and through that to a real ES-9.
//
// `ws` is in the ROOT package.json on purpose, see mock-vst-bridge.ts.

import type { Page } from '@playwright/test';
import { WebSocketServer, type RawData } from 'ws';
import { decodeBlock } from '../../packages/web/src/lib/audio/es9/es9-protocol';

/** The hardware channel of jack 1. Jack n is this plus n - 1. */
export const ES9_JACK_1_CHANNEL = 8;

export interface MockEs9Bridge {
  url: string;
  /** The app's sample rate, once it said hello. */
  rate(): number;
  /** Everything sent to a channel so far. */
  heard(channel: number): number[];
  close(): Promise<void>;
}

export function startMockEs9Bridge(): Promise<MockEs9Bridge> {
  return new Promise((resolve, reject) => {
    let rate = 48000;
    const channels: number[][] = Array.from({ length: 16 }, () => []);
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    server.on('error', reject);
    server.on('connection', (socket) => {
      socket.on('message', (data: RawData, isBinary: boolean) => {
        const bytes = data as Buffer;
        if (isBinary) {
          const block = decodeBlock(new Uint8Array(bytes).buffer);
          block?.planes.forEach((plane, c) => channels[c]?.push(...plane));
          return;
        }
        const msg = JSON.parse(bytes.toString()) as { type: string; rate?: number; t?: number };
        if (msg.type === 'hello') {
          rate = msg.rate ?? rate;
          socket.send(JSON.stringify({
            type: 'deviceInfo', protocolVersion: 1, name: 'mock ES-9', uid: 'mock', rate,
            inputChannels: 16, outputChannels: 16, bufferFrames: 256,
            inputLabels: [], outputLabels: [],
          }));
        } else if (msg.type === 'ping') {
          socket.send(JSON.stringify({ type: 'pong', t: msg.t }));
        }
      });
    });
    server.on('listening', () => {
      const { port } = server.address() as { port: number };
      resolve({
        url: `ws://127.0.0.1:${port}/ws`,
        rate: () => rate,
        heard: (c) => channels[c]!,
        close: () =>
          new Promise((done) => {
            for (const c of server.clients) c.terminate();
            server.close(() => done());
          }),
      });
    });
  });
}

/** The socket lives in a worker, so the address is changed on its way there. */
export async function routeEs9ToMock(page: Page, url: string): Promise<void> {
  await page.addInitScript((mockUrl) => {
    const post = Worker.prototype.postMessage as (...args: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, message: unknown, ...rest: unknown[]) {
      const m = message as { type?: string; url?: string; outRing?: unknown } | null;
      const isEs9 = m?.type === 'start' && typeof m.url === 'string' && 'outputModes' in m;
      post.call(this, isEs9 ? { ...m, url: mockUrl } : message, ...rest);
    } as typeof Worker.prototype.postMessage;
  }, url);
}

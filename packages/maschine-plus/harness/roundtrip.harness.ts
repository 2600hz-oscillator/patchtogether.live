// MASCHINE+ ROUND TRIP — the app's real code against the real daemon.
//
// The daemon binary runs on its fake backend: an in-memory panel and screens,
// a TCP socket standing in for the USB MIDI port, and a debug HTTP API that
// shows what the screens show. The app side is not simulated: this drives the
// app's own MaschineController (handshake, legends, encoder turns), its
// MaschineScreenPump (frames, seq, FRAME ACK flow control) and both of its
// video links (the WebSocket and the SysEx fallback).
//
// What it cannot see: the Maschine+ itself. The panel's HID reports, the
// framebuffer driver, the USB gadget and Chrome's local-network prompt are all
// outside it. See packages/maschine-plus/README.md for what is still unproven.
//
// Run with `task maschine:roundtrip` (builds the daemon first). Local only.

import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ParamDef } from '$lib/graph/types';
import type { MaschineControlData } from '$lib/graph/maschine-control';
import { MaschineController, type MaschineSessionStatus } from '$lib/control/maschine/maschine-controller';
import type { ResolvedMaschineSlot } from '$lib/control/maschine/maschine-surface';
import { MaschineScreenPump, type MaschinePumpEngine } from '$lib/control/maschine/maschine-screen-pump';
import {
  createSysexVideoLink,
  openWebSocketVideoLink,
  type MaschineVideoLink,
  type WebSocketCtor,
  type WebSocketLike,
} from '$lib/control/maschine/maschine-video-link';
import { MASCHINE_VIDEO, MaschineScreenMode } from '$lib/control/maschine/maschine-protocol';

const here = dirname(fileURLToPath(import.meta.url));
const BIN = process.env.PTM_BIN ?? resolve(here, '../bin/pt-maschine');
const BLUE = new Uint8Array(readFileSync(join(here, '../testdata/frame-blue.jpg')));
const ORANGE = new Uint8Array(readFileSync(join(here, '../testdata/frame-orange.jpg')));

const cutoff: ParamDef = { id: 'cutoff', label: 'Cutoff', defaultValue: 0.5, min: 0, max: 1, curve: 'linear' };
const colours: Record<string, string> = { flt: '#00ff00', osc: '#ff8800' };
const data: MaschineControlData = {
  slots: {
    '2': { moduleId: 'flt', paramId: 'cutoff' },
    '5': { moduleId: 'osc', paramId: 'cutoff' },
  },
  screens: { '1': { moduleId: 'rec-1' } },
};

// ── the daemon ──────────────────────────────────────────────────────────────

let daemon: ChildProcess;
let exited: Promise<number | null>;
let videoUrl = '';
let debugBase = '';
let midi: Socket;

async function debug<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(debugBase + path, init);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return (r.status === 204 ? null : await r.json()) as T;
}

interface DebugState {
  state: {
    connected: boolean;
    hellos: number;
    slots: Array<{ assigned: boolean; label: string; text: string; position: number }>;
    screens: Array<{ mode: number; title: string }>;
  };
  stats: { screens: Array<{ acksShown: number; acksDropped: number; framesDecoded: number }> };
  sockets: number;
}
const state = () => debug<DebugState>('/debug/state');
const pixel = async (screen: number, x: number, y: number) =>
  (await debug<{ rgb: string }>(`/debug/pixel?screen=${screen}&x=${x}&y=${y}`)).rgb;
const turn = (slot: number, detents: number) =>
  debug<null>(`/debug/turn?slot=${slot}&detents=${detents}`, { method: 'POST' });

/** Within `tol` per channel of `#rrggbb` (JPEG is lossy). */
function near(rgb: string, want: string, tol = 16): boolean {
  const a = Number.parseInt(rgb.slice(1), 16);
  const b = Number.parseInt(want.slice(1), 16);
  return [16, 8, 0].every((s) => Math.abs(((a >> s) & 0xff) - ((b >> s) & 0xff)) <= tol);
}

/** Split the daemon's MIDI byte stream into whole messages. */
function midiMessages(onMessage: (m: number[]) => void): (chunk: Buffer) => void {
  let cur: number[] | null = null;
  let need = 0;
  return (chunk) => {
    for (const byte of chunk) {
      if (byte >= 0xf8) continue; // realtime
      if (byte === 0xf0) {
        cur = [byte];
        need = -1;
      } else if (byte & 0x80) {
        if (byte === 0xf7 && cur && need === -1) {
          cur.push(byte);
          onMessage(cur);
          cur = null;
          continue;
        }
        cur = [byte];
        need = (byte & 0xf0) === 0xc0 || (byte & 0xf0) === 0xd0 ? 2 : 3;
      } else if (cur) {
        cur.push(byte);
      }
      if (cur && need > 0 && cur.length === need) {
        onMessage(cur);
        cur = null;
      }
    }
  };
}

// ── the app ─────────────────────────────────────────────────────────────────

const store: Record<string, number> = {};
const delivered: Array<{ key: string; value: number }> = [];
const statuses: MaschineSessionStatus[] = [];
let link: MaschineVideoLink | null = null;
let frameFor: (screen: number) => Uint8Array = () => BLUE;

const engine: MaschinePumpEngine = {
  canvas: { width: 1280, height: 720 },
  blitOutputToDrawingBuffer: () => {},
  outputTexture: (id) => (id === 'rec-1' ? {} : null),
  acquireRenderLease: () => () => {},
};
const pump = new MaschineScreenPump<number>(
  {
    engine: () => engine,
    capture: (screen) => screen,
    encode: async (screen) => frameFor(screen),
    link: () => link,
    now: () => performance.now(),
  },
  2,
);

const controller = new MaschineController({
  data: () => data,
  resolveSlot: (moduleId, paramId): ResolvedMaschineSlot | null =>
    paramId === 'cutoff' && colours[moduleId]
      ? { moduleId, paramId, def: cutoff, value: store[`${moduleId}:${paramId}`] ?? 0.5, colorHex: colours[moduleId] }
      : null,
  resolveScreenTitle: (id) => (id === 'rec-1' ? 'RECORDERBOX' : null),
  deliver: (moduleId, paramId, value) => {
    delivered.push({ key: `${moduleId}:${paramId}`, value });
    store[`${moduleId}:${paramId}`] = value;
  },
  send: (frame) => midi.write(frame),
  now: () => performance.now(),
  onStatus: (s) => statuses.push(s),
  onFrameAck: (screen, seq, result) => pump.onAck(screen, seq, result),
});

/** The page's WebSocket, from a page served at `origin`. Node's WebSocket lets
 *  the harness say which origin it is; a browser sends its own. */
function pageWebSocket(origin: string): WebSocketCtor {
  const NodeWebSocket = globalThis.WebSocket as unknown as new (
    url: string,
    init: { headers: Record<string, string> },
  ) => WebSocketLike;
  return function (url: string) {
    return new NodeWebSocket(url, { headers: { Origin: origin } });
  } as unknown as WebSocketCtor;
}

/** Run the pump the way the page does, once per display frame, until `done`. */
async function pumpUntil(done: () => Promise<boolean> | boolean, what: string): Promise<void> {
  const ticker = setInterval(() => pump.tick(), 1000 / 60);
  try {
    await vi.waitFor(
      async () => {
        if (!(await done())) throw new Error(`still waiting for ${what}`);
      },
      { timeout: 15_000, interval: 20 },
    );
  } finally {
    clearInterval(ticker);
  }
}

beforeAll(async () => {
  daemon = spawn(BIN, ['--backend', 'fake', '--listen', '127.0.0.1:0', '--midi-tcp', '127.0.0.1:0'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  exited = new Promise((res) => daemon.once('exit', (code) => res(code)));
  const ready = await new Promise<string>((res, rej) => {
    daemon.once('error', rej);
    daemon.once('exit', (code) => rej(new Error(`the daemon exited (${code}) before it was ready; build it with task maschine:build`)));
    const lines = createInterface({ input: daemon.stdout! });
    lines.on('line', (l) => l.startsWith('pt-maschine ready') && res(l));
  });
  videoUrl = /video=(\S+)/.exec(ready)![1];
  debugBase = videoUrl.replace('ws://', 'http://').replace(/\/ptm$/, '');
  const [host, port] = /midi=tcp:\/\/(\S+)/.exec(ready)![1].split(':');
  midi = connect(Number(port), host);
  await new Promise<void>((res, rej) => midi.once('connect', res).once('error', rej));
  midi.on('data', midiMessages((m) => controller.onMessage(m)));
});

afterAll(async () => {
  pump.stop();
  link?.close();
  midi?.destroy();
  daemon?.kill('SIGTERM');
  expect(await exited, 'the daemon stops cleanly on SIGTERM').toBe(0);
});

describe('Maschine+ round trip: app ⇄ daemon (fake device)', () => {
  it('handshakes and paints the legends the rack resolves to', async () => {
    controller.start();
    await vi.waitFor(() => expect(controller.sessionStatus).toBe('ready'), { timeout: 5000, interval: 10 });
    expect(statuses).toEqual(['handshaking', 'ready']);
    await vi.waitFor(
      async () => {
        const s = (await state()).state;
        expect(s.connected).toBe(true);
        expect(s.slots[2]).toMatchObject({ assigned: true, label: 'Cutoff', text: '0.50' });
        expect(s.slots[5]).toMatchObject({ assigned: true, label: 'Cutoff' });
        expect(s.slots.filter((x) => x.assigned)).toHaveLength(2);
        expect(s.screens[0].mode).toBe(MaschineScreenMode.Legends);
        expect(s.screens[1]).toEqual({ mode: MaschineScreenMode.Video, title: 'RECORDERBOX' });
      },
      { timeout: 5000, interval: 20 },
    );
    // encoder 2 is the third column of the left screen; its colour bar is the module's colour
    await vi.waitFor(async () => expect(await pixel(0, 2 * 120 + 60, 242)).toBe('#00ff00'), { timeout: 5000, interval: 20 });
    expect(await pixel(0, 1 * 120 + 60, 242)).not.toBe('#00ff00');
  });

  it('turns an encoder on the panel into a param write, and shows the new value', async () => {
    await turn(2, 3);
    await vi.waitFor(() => expect(delivered.at(-1)?.key).toBe('flt:cutoff'), { timeout: 5000, interval: 10 });
    expect(delivered.at(-1)!.value).toBeCloseTo(0.53, 6);
    await vi.waitFor(async () => expect((await state()).state.slots[2].text).toBe('0.53'), { timeout: 5000, interval: 20 });

    // a fast twist: the daemon splits it into <= 4-detent messages, the app adds them up
    await turn(2, -9);
    await vi.waitFor(() => expect(store['flt:cutoff']).toBeCloseTo(0.44, 6), { timeout: 5000, interval: 10 });

    // an encoder with nothing assigned writes nothing
    const before = delivered.length;
    await turn(7, 2);
    await turn(5, 1); // a later, assigned turn proves the unassigned one was read and ignored
    await vi.waitFor(() => expect(delivered.at(-1)?.key).toBe('osc:cutoff'), { timeout: 5000, interval: 10 });
    expect(delivered.slice(before).map((d) => d.key)).toEqual(['osc:cutoff']);
  });

  it('refuses the video socket to a page from another site', async () => {
    const refused = await openWebSocketVideoLink({ url: videoUrl, WebSocket: pageWebSocket('https://evil.example') });
    expect(refused).toBeNull();
  });

  it('streams the screen module over the WebSocket, one frame in flight, every frame acked', async () => {
    link = await openWebSocketVideoLink({ url: videoUrl, WebSocket: pageWebSocket('https://patchtogether.live') });
    expect(link?.transport).toBe('websocket');
    pump.setSources(controller.screenStates.map((s) => s.sourceId));
    frameFor = () => BLUE;
    await pumpUntil(() => (pump.stats(1)?.shown ?? 0) >= 5, 'five frames shown');
    const st = pump.stats(1)!;
    expect(st.source).toBe('rec-1');
    expect(st.timedOut).toBe(0);
    expect(st.deviceDropped).toBe(0);
    expect(near(await pixel(1, 240, 100), '#2040e0')).toBe(true);
    // the covered rows stay black, and the legend strip sits over the picture
    expect(await pixel(1, 240, 271)).toBe('#000000');
    expect(near(await pixel(1, 240, 240), '#2040e0')).toBe(false);
    // the left screen, in legends mode, never got a frame
    expect(pump.stats(0)?.sent).toBe(0);
    const d = (await state()).stats.screens;
    expect(d[1].acksShown).toBeGreaterThanOrEqual(5);
    expect(d[0].acksShown + d[0].acksDropped).toBe(0);
  });

  it('falls back to SysEx chunks on the MIDI port and still gets acks', async () => {
    link?.close();
    link = createSysexVideoLink((frame) => midi.write(frame));
    pump.setSources([null, null]);
    pump.setSources(controller.screenStates.map((s) => s.sourceId)); // fresh counts
    frameFor = () => ORANGE;
    await pumpUntil(() => (pump.stats(1)?.shown ?? 0) >= 2, 'two chunked frames shown');
    expect(pump.stats(1)!.timedOut).toBe(0);
    expect(near(await pixel(1, 240, 100), '#ff8800', 20)).toBe(true);
    expect(MASCHINE_VIDEO.sysexMaxFps).toBeLessThan(MASCHINE_VIDEO.maxFps);
  });
});

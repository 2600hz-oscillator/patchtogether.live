// The CONNECT gesture against the REAL patch store and module registry, with a
// simulated device behind a fake MIDI access. Nothing above the MIDI ports is
// faked: the handshake, encoder routing, graph delivery and feedback are the
// shipping code.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '$lib/audio/modules';
import '$lib/video/modules';
import { patch } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import { getModuleDef } from '$lib/audio/module-registry';
import { flushGraphCcCommits } from '$lib/midi/graph-param-dispatch';
import {
  MASCHINE_CONTROL_TYPE,
  assignEncoder,
  assignScreen,
} from '$lib/graph/maschine-control';
import {
  MASCHINE_FRAME_HEADER_BYTES,
  MASCHINE_PORT_NAMES,
  MASCHINE_PROTOCOL_VERSION,
  MASCHINE_VIDEO,
  MaschineScreenMode,
} from '$lib/control/maschine/maschine-protocol';
import { maschineCaptureIntervalMs, type MaschinePumpEngine } from '$lib/control/maschine/maschine-screen-pump';
import {
  createSimulatedMaschine,
  type SimulatedMaschine,
} from '$lib/control/maschine/__fixtures__/simulated-maschine';
import { auditionLog, __resetAuditionLedger } from './audition-ledger';
import {
  __resetMaschineLink,
  __test_setMaschineAccess,
  isMaschinePortName,
  maschineConnect,
  maschineDisconnect,
  maschineHelloExpired,
  maschineLinkStatus,
  maschineRefresh,
  maschineScreenSources,
  maschineScreenTitle,
  maschineVideoStats,
  maschineVideoTick,
  maschineVideoTransport,
  maschineConnectButtonWords,
  maschineScreenView,
  selectMaschinePorts,
  type MaschineLinkSeam,
  type MaschineVideoSeam,
} from './maschine-cell-actions';
import { MASCHINE_CONNECT_LABEL, MASCHINE_CONNECT_TITLE } from './maschineControl/maschine-board-model';

const MID = 'maschine-action-test';
const SRC = 'maschine-action-src';
const VID = 'maschine-action-video';
const VID2 = 'maschine-action-video-2';
const SRC_TYPE = 'adsr';
const SRC_PARAM = 'attack';
const VIDEO_TYPE = 'recorderbox';
const VIDEO_TYPE_2 = 'shapes';

const enc = new TextEncoder();
const dec = new TextDecoder();

/** The picture edge, faked: the "engine" remembers which node it last drew,
 *  the "capture" keeps that name, and the "JPEG" is the name between JPEG
 *  start and end markers — so the device can say WHICH source a frame shows. */
function fakeVideo(sim: SimulatedMaschine) {
  let clock = 0;
  let drawn: string | null = null;
  const leases = new Map<string, number>();
  const engine: MaschinePumpEngine = {
    canvas: { width: 1024, height: 768 },
    blitOutputToDrawingBuffer(id) {
      drawn = id;
    },
    outputTexture: (id) => (maschineScreenTitle(id) !== null ? {} : null),
    acquireRenderLease(id) {
      leases.set(id, (leases.get(id) ?? 0) + 1);
      return () => leases.set(id, (leases.get(id) ?? 1) - 1);
    },
  };
  const seam: MaschineVideoSeam = {
    engine: () => engine,
    capture: () => drawn,
    encode: async (picture) =>
      Uint8Array.from([0xff, 0xd8, ...enc.encode(String(picture)), 0xff, 0xd9]),
    WebSocket: () => sim.WebSocket,
    everyFrame: () => () => {},
    now: () => clock,
  };
  return {
    seam,
    leases,
    /** One display frame later: advance the clock, run the pump, let the
     *  encode settle. */
    async frame(ms = maschineCaptureIntervalMs('websocket') + 1) {
      clock += ms;
      maschineVideoTick();
      await flush();
    },
  };
}

function pictureOf(frame: { payload: Uint8Array } | null): string | null {
  if (!frame) return null;
  return dec.decode(frame.payload.subarray(2, -2));
}

function makeNode(id: string, type: string, domain: string): void {
  patch.nodes[id] = {
    id,
    type,
    domain,
    position: { x: 0, y: 0 },
    params: {},
    data: {},
  } as unknown as ModuleNode;
}

const flush = () => new Promise<void>((r) => { setTimeout(r, 0); });

/** Point the live link at `sim` and press CONNECT. Returns the fake picture
 *  edge, whose `frame()` runs one display frame of the pump. */
async function connect(sim: SimulatedMaschine) {
  __test_setMaschineAccess(sim.access);
  const video = fakeVideo(sim);
  maschineConnect(MID, undefined, { tick: false, video: video.seam });
  await flush();
  return video;
}

const sourceParam = () => {
  flushGraphCcCommits();
  return patch.nodes[SRC]?.params[SRC_PARAM] as number | undefined;
};

beforeEach(() => {
  __resetAuditionLedger();
  __resetMaschineLink();
  makeNode(MID, MASCHINE_CONTROL_TYPE, 'meta');
  makeNode(SRC, SRC_TYPE, 'audio');
  makeNode(VID, VIDEO_TYPE, 'video');
  makeNode(VID2, VIDEO_TYPE_2, 'video');
});

afterEach(() => {
  __resetMaschineLink();
  for (const id of [MID, SRC, VID, VID2]) {
    if (patch.nodes[id]) delete patch.nodes[id];
  }
});

describe('maschine port selection', () => {
  it("matches NI's gadget name and ours, and nothing else", () => {
    expect(isMaschinePortName('MASCHINE Plus')).toBe(true);
    expect(isMaschinePortName('Maschine Plus MIDI 1')).toBe(true);
    expect(isMaschinePortName('PT Maschine')).toBe(true);
    for (const n of MASCHINE_PORT_NAMES) expect(isMaschinePortName(n.toLowerCase())).toBe(true);
    expect(isMaschinePortName('Maschine MK3')).toBe(false);
    expect(isMaschinePortName(null)).toBe(false);
  });

  it('needs both an input and an output, connected', () => {
    const sim = createSimulatedMaschine();
    expect(selectMaschinePorts(sim.access)).not.toBeNull();
    sim.access.outputs.clear();
    expect(selectMaschinePorts(sim.access)).toBeNull();
  });
});

describe('maschineConnect — outcomes', () => {
  it('reports no MIDI access and records an undelivered press', () => {
    const seam: MaschineLinkSeam = { midiAvailable: () => false, open: async () => 'no-device' };
    expect(maschineConnect(MID, seam)).toBe(false);
    expect(maschineLinkStatus()).toBe('no-midi-access');
    expect(auditionLog().at(-1)).toMatchObject({ nodeId: MID, delivered: false });
  });

  it('reports no device when no port has the name, and leaves no video socket open', async () => {
    const sim = createSimulatedMaschine({ portName: 'Some Other Controller' });
    await connect(sim);
    expect(maschineLinkStatus()).toBe('no-device');
    expect(auditionLog().at(-1)).toMatchObject({ nodeId: MID, delivered: true });
    expect(sim.socketsOpened()).toBe(1);
    expect(sim.openSockets()).toBe(0);
    expect(maschineVideoTransport()).toBeNull();
  });

  it('refuses a device speaking another protocol version', async () => {
    const sim = createSimulatedMaschine({ version: MASCHINE_PROTOCOL_VERSION + 1 });
    await connect(sim);
    expect(maschineLinkStatus()).toBe('version-mismatch');
    expect(sim.slots.size).toBe(0);
    expect(sim.screens.size).toBe(0);
  });

  it('never drives a stock Maschine+, which shares the port name but does not answer', async () => {
    const sim = createSimulatedMaschine({ answersHello: false });
    assignEncoder(MID, 0, SRC, SRC_PARAM);
    assignScreen(MID, 0, VID);
    const video = await connect(sim);
    expect(maschineLinkStatus()).toBe('connecting');
    maschineHelloExpired();
    expect(maschineLinkStatus()).toBe('no-answer');
    await video.frame();
    expect(sim.slots.size).toBe(0);
    expect(sim.frameCount(0)).toBe(0);
    const before = sourceParam();
    sim.turn(0, 4);
    expect(sourceParam()).toBe(before);
  });

  it('becomes ready against a matching device', async () => {
    await connect(createSimulatedMaschine());
    expect(maschineLinkStatus()).toBe('ready');
  });
});

describe('maschineConnect — the live rack', () => {
  it('uses a real registered param and real video modules for these tests', () => {
    // Guards the fixture: if this param is renamed, the tests below would pass
    // vacuously against an unresolvable binding.
    expect(getModuleDef(SRC_TYPE)?.params.some((p) => p.id === SRC_PARAM)).toBe(true);
    expect(maschineScreenTitle(VID)).not.toBeNull();
    expect(maschineScreenTitle(VID2)).not.toBeNull();
    expect(maschineScreenTitle(SRC)).toBeNull();
  });

  it('shows an assigned param on its encoder', async () => {
    const sim = createSimulatedMaschine();
    assignEncoder(MID, 3, SRC, SRC_PARAM);
    await connect(sim);
    const def = getModuleDef(SRC_TYPE)!.params.find((p) => p.id === SRC_PARAM)!;
    expect(sim.slots.get(3)?.label).toBe(def.label.slice(0, 16));
    expect(sim.slots.size).toBe(1);
  });

  it('turning the encoder writes the source module param in the store, and the device shows it', async () => {
    const sim = createSimulatedMaschine();
    assignEncoder(MID, 0, SRC, SRC_PARAM);
    await connect(sim);
    const def = getModuleDef(SRC_TYPE)!.params.find((p) => p.id === SRC_PARAM)!;
    const before = sim.slots.get(0)!.position!;
    const textBefore = sim.slots.get(0)!.text;
    sim.turn(0, 4);
    sim.turn(0, 4);
    const after = sourceParam();
    expect(after).toBeDefined();
    expect(after!).toBeGreaterThan(def.defaultValue);
    expect(after!).toBeLessThanOrEqual(def.max);
    expect(sim.slots.get(0)!.position!).toBeGreaterThan(before);
    // The value text is rounded for the panel, so a few detents can leave it
    // unchanged; a longer turn must move it.
    for (let i = 0; i < 10; i++) sim.turn(0, 8);
    expect(sim.slots.get(0)!.text).not.toBe(textBefore);
  });

  it('an unassigned encoder moves nothing (the control for the test above)', async () => {
    const sim = createSimulatedMaschine();
    assignEncoder(MID, 0, SRC, SRC_PARAM);
    await connect(sim);
    const before = sourceParam();
    sim.turn(1, 4);
    expect(sourceParam()).toBe(before);
  });

  it('follows an assignment made after connecting', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    expect(sim.slots.size).toBe(0);
    assignEncoder(MID, 7, SRC, SRC_PARAM);
    expect(maschineRefresh()).toBeGreaterThan(0);
    expect(sim.slots.has(7)).toBe(true);
  });

  it('puts a screen in video mode for a video module and exposes its source', async () => {
    const sim = createSimulatedMaschine();
    assignScreen(MID, 1, VID);
    await connect(sim);
    expect(sim.screens.get(0)?.mode).toBe(MaschineScreenMode.Legends);
    expect(sim.screens.get(1)?.mode).toBe(MaschineScreenMode.Video);
    expect(maschineScreenSources()).toEqual([null, VID]);
  });

  it('keeps a screen on legends when pointed at a non-video module', async () => {
    const sim = createSimulatedMaschine();
    assignScreen(MID, 0, SRC);
    await connect(sim);
    expect(sim.screens.get(0)?.mode).toBe(MaschineScreenMode.Legends);
    expect(maschineScreenSources()).toEqual([null, null]);
  });

  it('stops driving the device after disconnect', async () => {
    const sim = createSimulatedMaschine();
    assignEncoder(MID, 0, SRC, SRC_PARAM);
    await connect(sim);
    maschineDisconnect();
    expect(maschineLinkStatus()).toBe('idle');
    const before = sourceParam();
    sim.turn(0, 4);
    expect(sourceParam()).toBe(before);
    expect(maschineScreenSources()).toEqual([]);
  });
});

describe('maschineConnect — screens', () => {
  it('sends the assigned source to its screen over the socket, and nothing to the other', async () => {
    const sim = createSimulatedMaschine();
    assignScreen(MID, 1, VID);
    const video = await connect(sim);
    expect(maschineVideoTransport()).toBe('websocket');
    for (let i = 0; i < 3; i++) await video.frame();
    expect(sim.frameCount(1)).toBe(3);
    expect(sim.frameCount(0)).toBe(0);
    const last = sim.lastFrame(1)!;
    expect(last.transport).toBe('websocket');
    expect(last.header).toMatchObject({
      screen: 1,
      width: MASCHINE_VIDEO.width,
      height: MASCHINE_VIDEO.height,
      seq: 2,
    });
    expect(last.payload.length).toBe(last.header.length);
    expect(pictureOf(last)).toBe(VID);
    expect(maschineVideoStats(1)).toMatchObject({ source: VID, sent: 3, shown: 3 });
  });

  it('shows the NEW source after the screen is pointed elsewhere (positive control)', async () => {
    const sim = createSimulatedMaschine();
    assignScreen(MID, 0, VID);
    const video = await connect(sim);
    await video.frame();
    expect(pictureOf(sim.lastFrame(0))).toBe(VID);
    assignScreen(MID, 0, VID2);
    maschineRefresh();
    await video.frame();
    expect(pictureOf(sim.lastFrame(0))).toBe(VID2);
    expect(video.leases.get(VID)).toBe(0);
    expect(video.leases.get(VID2)).toBe(1);
  });

  it('sends no frames before the device is ready, nor after the screen goes back to legends', async () => {
    const sim = createSimulatedMaschine({ answersHello: false });
    assignScreen(MID, 0, VID);
    const video = await connect(sim);
    await video.frame();
    expect(sim.frameCount(0)).toBe(0);
    maschineDisconnect();

    const sim2 = createSimulatedMaschine();
    const video2 = await connect(sim2);
    await video2.frame();
    expect(sim2.frameCount(0)).toBe(1);
    assignScreen(MID, 0, SRC); // not a video module: legends
    maschineRefresh();
    await video2.frame();
    await video2.frame();
    expect(sim2.frameCount(0)).toBe(1);
  });

  it('keeps one frame in flight when the device is slow to acknowledge', async () => {
    const sim = createSimulatedMaschine({ ack: 'manual' });
    assignScreen(MID, 0, VID);
    const video = await connect(sim);
    await video.frame();
    await video.frame();
    await video.frame();
    expect(sim.frameCount(0)).toBe(1);
    expect(sim.ackAll()).toBe(1);
    await video.frame();
    expect(sim.frameCount(0)).toBe(2);
  });

  it('falls back to SysEx on the control port when the socket will not open', async () => {
    const sim = createSimulatedMaschine({ socketOpens: false });
    assignScreen(MID, 0, VID);
    const video = await connect(sim);
    expect(maschineVideoTransport()).toBe('sysex');
    await video.frame(maschineCaptureIntervalMs('sysex') + 1);
    expect(sim.frameCount(0)).toBe(1);
    const last = sim.lastFrame(0)!;
    expect(last.transport).toBe('sysex');
    expect(last.payload.length).toBe(last.header.length);
    expect(sim.midiBytes()).toBeGreaterThan(last.header.length + MASCHINE_FRAME_HEADER_BYTES);
    expect(pictureOf(last)).toBe(VID);
  });

  it('moves to SysEx when the socket drops mid-session', async () => {
    const sim = createSimulatedMaschine();
    assignScreen(MID, 0, VID);
    const video = await connect(sim);
    await video.frame();
    expect(sim.lastFrame(0)?.transport).toBe('websocket');
    sim.dropSockets();
    expect(maschineVideoTransport()).toBe('sysex');
    await video.frame(maschineCaptureIntervalMs('sysex') + 1);
    expect(sim.lastFrame(0)?.transport).toBe('sysex');
  });

  it('closes the socket and releases every lease on disconnect', async () => {
    const sim = createSimulatedMaschine();
    assignScreen(MID, 0, VID);
    const video = await connect(sim);
    await video.frame();
    expect(video.leases.get(VID)).toBe(1);
    maschineDisconnect();
    expect(video.leases.get(VID)).toBe(0);
    expect(maschineVideoTransport()).toBeNull();
  });
});

describe('maschineConnect — what the face shows (owner rulings 2026-12-22)', () => {
  it('the CONNECT button says its caption at rest', () => {
    expect(maschineConnectButtonWords()).toEqual({ label: MASCHINE_CONNECT_LABEL, title: MASCHINE_CONNECT_TITLE });
  });

  it('the CONNECT button follows each outcome in the approved words', async () => {
    const words = () => maschineConnectButtonWords();
    expect(maschineConnect(MID, { midiAvailable: () => false, open: async () => 'no-device' })).toBe(false);
    expect(words()).toMatchObject({ label: 'MIDI not allowed', tone: 'warn' });

    await connect(createSimulatedMaschine({ portName: 'Some Other Controller' }));
    expect(words()).toMatchObject({ label: 'No Maschine found', tone: 'warn' });

    await connect(createSimulatedMaschine({ version: MASCHINE_PROTOCOL_VERSION + 1 }));
    expect(words()).toMatchObject({ label: 'Update needed', tone: 'warn' });

    await connect(createSimulatedMaschine({ answersHello: false }));
    expect(words()).toEqual({ label: 'Connecting…', title: 'Waiting for the Maschine+ to answer.' });
    maschineHelloExpired();
    expect(words()).toMatchObject({ label: 'Maschine not ready', tone: 'warn' });
    expect(words().title).toMatch(/isn't running the patchtogether app/);

    await connect(createSimulatedMaschine());
    expect(words()).toEqual({
      label: 'Connected',
      title: 'Connected. Screens get video over the USB cable.',
      tone: 'ok',
    });

    maschineDisconnect();
    expect(words()).toEqual({ label: MASCHINE_CONNECT_LABEL, title: MASCHINE_CONNECT_TITLE });
  });

  it('says frames go over MIDI when the video socket will not open', async () => {
    await connect(createSimulatedMaschine({ socketOpens: false }));
    expect(maschineConnectButtonWords()).toMatchObject({ label: 'Connected', tone: 'ok' });
    expect(maschineConnectButtonWords().title).toMatch(/over MIDI, which is slower/);
  });

  it('each screen copy is dark until connected', async () => {
    assignScreen(MID, 0, VID);
    expect(maschineScreenView(0).kind).toBe('dark');
    expect(maschineScreenView(1).kind).toBe('dark');
    const sim = createSimulatedMaschine({ answersHello: false });
    await connect(sim);
    expect(maschineScreenView(0).kind).toBe('dark');
  });

  it('a video screen copy holds the exact bytes last sent, and follows a change of source', async () => {
    const sim = createSimulatedMaschine();
    assignScreen(MID, 0, VID);
    const video = await connect(sim);
    expect(maschineScreenView(0)).toMatchObject({ kind: 'frame', jpeg: null, frameNo: 0 });
    await video.frame();
    const one = maschineScreenView(0);
    expect(one.kind).toBe('frame');
    expect(one.frameNo).toBe(1);
    expect([...(one.jpeg ?? [])]).toEqual([...(sim.lastFrame(0)?.payload ?? [])]);
    expect(dec.decode(one.jpeg!.subarray(2, -2))).toBe(VID);

    assignScreen(MID, 0, VID2);
    maschineRefresh();
    await video.frame();
    const two = maschineScreenView(0);
    expect(two.frameNo).toBe(2);
    expect(dec.decode(two.jpeg!.subarray(2, -2))).toBe(VID2);
    expect([...two.jpeg!]).toEqual([...(sim.lastFrame(0)?.payload ?? [])]);
    // The other screen is on legends.
    expect(maschineScreenView(1).kind).toBe('legends');
  });

  it('a legends screen copy shows the names, values and colours the device was told', async () => {
    const sim = createSimulatedMaschine();
    assignEncoder(MID, 4, SRC, SRC_PARAM);
    await connect(sim);
    const view = maschineScreenView(1);
    expect(view.kind).toBe('legends');
    expect(view.legends).toHaveLength(4);
    const told = sim.slots.get(4);
    expect(view.legends[0]).toEqual({ label: told?.label, text: told?.text, colorHex: expect.any(String) });
    expect(view.legends.slice(1)).toEqual([null, null, null]);
    // A turn moves the value the copy shows, as it moves the device's.
    const before = view.legends[0]?.text;
    // (The value text is rounded for the panel, so the turn is a long one.)
    for (let i = 0; i < 10; i++) sim.turn(4, 8);
    maschineRefresh();
    expect(maschineScreenView(1).legends[0]?.text).toBe(sim.slots.get(4)?.text);
    expect(maschineScreenView(1).legends[0]?.text).not.toBe(before);
  });

  it('goes dark again on disconnect', async () => {
    const sim = createSimulatedMaschine();
    assignScreen(MID, 0, VID);
    const video = await connect(sim);
    await video.frame();
    expect(maschineScreenView(0).jpeg).not.toBeNull();
    maschineDisconnect();
    expect(maschineScreenView(0)).toMatchObject({ kind: 'dark', jpeg: null });
    expect(maschineScreenView(1).kind).toBe('dark');
  });
});

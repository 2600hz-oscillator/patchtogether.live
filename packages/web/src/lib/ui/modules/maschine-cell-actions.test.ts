// The CONNECT gesture against the REAL patch store and module registry, with a
// simulated device behind a fake MIDI access. Nothing above the MIDI ports is
// faked: the handshake, the modes, graph delivery and feedback are the
// shipping code. SRC sits in lane 1, so it is on the left screen and knobs in
// play mode; VID and VID2 sit in the video area, so video mode shows them in
// that order.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '$lib/audio/modules';
import '$lib/video/modules';
import { patch } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import { getModuleDef } from '$lib/audio/module-registry';
import { flushGraphCcCommits } from '$lib/midi/graph-param-dispatch';
import { MASCHINE_CONTROL_TYPE } from '$lib/graph/maschine-control';
import { columnPitch, videoAreaBand } from '$lib/graph/channel-columns';
import { resolvePushCardControls, type PushCardDefLike } from '$lib/control/push2/push-card-schema';
import {
  MASCHINE_FRAME_HEADER_BYTES,
  MASCHINE_PORT_NAMES,
  MASCHINE_PROTOCOL_VERSION,
  MASCHINE_VIDEO,
  MaschineButton,
  MaschineLed,
  MaschineLedState,
  MaschineScreenMode,
  maschineLedByte,
} from '$lib/control/maschine/maschine-protocol';
import { MaschineColour } from '$lib/control/maschine/maschine-modes';
import { clipIndex, defaultNoteClip, readClip, type ClipPlayerData, type NoteClipRecord } from '$lib/audio/modules/clip-types';
import { clipboardClip, __test_resetClipboard } from '$lib/audio/modules/clip-clipboard';
import { drainAudition } from '$lib/audio/modules/clip-audition';
import { __test_resetClipUndo } from '$lib/control/clip-undo';
import { nearestMaschineColour, MASCHINE_LED_PAD } from '$lib/control/maschine/maschine-protocol';
import { maschineCaptureIntervalMs, type MaschinePumpEngine } from '$lib/control/maschine/maschine-screen-pump';
import {
  createSimulatedMaschine,
  type SimulatedMaschine,
} from '$lib/control/maschine/__fixtures__/simulated-maschine';
import { auditionLog, __resetAuditionLedger } from './audition-ledger';
import {
  __resetMaschineLink,
  __test_setMaschineAccess,
  __test_setMaschineTabChannel,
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
  maschineModeLine,
  maschineScreenView,
  selectMaschinePorts,
  type MaschineLinkSeam,
  type MaschineTabChannel,
  type MaschineTabMessage,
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
    paintHelp: (screen, help) => `help ${screen}: ${help.title}`,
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

function makeNode(
  id: string,
  type: string,
  domain: string,
  position = { x: 0, y: 0 },
  data: Record<string, unknown> = {},
): void {
  patch.nodes[id] = { id, type, domain, position, params: {}, data } as unknown as ModuleNode;
}

/** The knob SRC_PARAM is under in play mode: its place in the module's face order. */
const KNOB = resolvePushCardControls(getModuleDef(SRC_TYPE) as unknown as PushCardDefLike, undefined, 64)
  .slots.findIndex((c) => c.kind === 'param' && c.paramId === SRC_PARAM);

/** Put SRC in lane 1 (or take it out). */
function inLane(on: boolean): void {
  (patch.nodes[SRC]!.data as Record<string, unknown>).channel = on ? 1 : undefined;
}

/** Video mode: one press of CHANNEL from play mode. */
function videoMode(sim: SimulatedMaschine): void {
  sim.press(MaschineButton.CHANNEL);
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
  const b = videoAreaBand(columnPitch());
  makeNode(MID, MASCHINE_CONTROL_TYPE, 'meta');
  makeNode(SRC, SRC_TYPE, 'audio', { x: 0, y: 0 }, { channel: 1 });
  makeNode(VID, VIDEO_TYPE, 'video', { x: b.x0 + 10, y: b.y0 + 10 });
  makeNode(VID2, VIDEO_TYPE_2, 'video', { x: b.x0 + 400, y: b.y0 + 10 });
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
    const video = await connect(sim);
    expect(maschineLinkStatus()).toBe('connecting');
    maschineHelloExpired();
    expect(maschineLinkStatus()).toBe('no-answer');
    videoMode(sim);
    await video.frame();
    expect(sim.slots.size).toBe(0);
    expect(sim.frameCount(0)).toBe(0);
    expect(sim.leds.every((b) => b === 0)).toBe(true);
    const before = sourceParam();
    sim.turn(KNOB, 4);
    expect(sourceParam()).toBe(before);
  });

  it('becomes ready against a matching device', async () => {
    await connect(createSimulatedMaschine());
    expect(maschineLinkStatus()).toBe('ready');
  });
});

describe('maschineConnect — the live rack', () => {
  it('uses a real registered param and real video modules for these tests', () => {
    // Guards the fixture: if this param is renamed or falls off the first
    // page, the tests below would pass vacuously.
    expect(getModuleDef(SRC_TYPE)?.params.some((p) => p.id === SRC_PARAM)).toBe(true);
    expect(KNOB).toBeGreaterThanOrEqual(0);
    expect(KNOB).toBeLessThan(4);
    expect(maschineScreenTitle(VID)).not.toBeNull();
    expect(maschineScreenTitle(VID2)).not.toBeNull();
    expect(maschineScreenTitle(SRC)).toBeNull();
  });

  it("shows lane 1's bottom module on the left screen and knobs", async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    const def = getModuleDef(SRC_TYPE)!.params.find((p) => p.id === SRC_PARAM)!;
    expect(sim.slots.get(KNOB)?.label).toBe(def.label.slice(0, 16));
    expect(sim.screens.get(0)?.title).toBe(`LANE 1 ${getModuleDef(SRC_TYPE)!.label!.toUpperCase()}`);
    expect([...sim.slots.keys()].every((k) => k < 4)).toBe(true);
    expect(maschineModeLine()).toBe('Play · Pad · Lane 1');
  });

  it('turning the knob writes the module param in the store, and the device shows it', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    const def = getModuleDef(SRC_TYPE)!.params.find((p) => p.id === SRC_PARAM)!;
    const before = sim.slots.get(KNOB)!.position!;
    const textBefore = sim.slots.get(KNOB)!.text;
    sim.turn(KNOB, 4);
    sim.turn(KNOB, 4);
    const after = sourceParam();
    expect(after).toBeDefined();
    expect(after!).toBeGreaterThan(def.defaultValue);
    expect(after!).toBeLessThanOrEqual(def.max);
    expect(sim.slots.get(KNOB)!.position!).toBeGreaterThan(before);
    // The value text is rounded for the panel, so a few detents can leave it
    // unchanged; a longer turn must move it.
    for (let i = 0; i < 10; i++) sim.turn(KNOB, 8);
    expect(sim.slots.get(KNOB)!.text).not.toBe(textBefore);
  });

  it('a knob with nothing under it moves nothing (the control for the test above)', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    const before = sourceParam();
    sim.turn(7, 4);
    expect(sourceParam()).toBe(before);
  });

  it('follows a module moved into the lane after connecting', async () => {
    inLane(false);
    const sim = createSimulatedMaschine();
    await connect(sim);
    expect(sim.slots.size).toBe(0);
    inLane(true);
    expect(maschineRefresh()).toBeGreaterThan(0);
    expect(sim.slots.has(KNOB)).toBe(true);
  });

  it('the screen buttons pick the lane', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    sim.press(MaschineButton.BUTTON_2);
    expect(sim.slots.size).toBe(0);
    expect(sim.screens.get(0)?.title).toBe('LANE 2');
    sim.press(MaschineButton.BUTTON_1);
    expect(sim.slots.has(KNOB)).toBe(true);
  });

  it('A-H launch scenes 1-8 from play mode, and light as the app sees the scenes (owner, 2026-12-23)', async () => {
    const CP = 'maschine-action-clips';
    // scene 1 has a clip on lane 1; scene 2 has only a video look; scene 3 is empty
    makeNode(CP, 'clipplayer', 'audio', { x: 0, y: 0 }, {
      clips: { [String(clipIndex(0, 0))]: defaultNoteClip() },
      videoLooks: { '1': { nodes: {} } },
    });
    try {
      const sim = createSimulatedMaschine();
      await connect(sim);
      const dim = maschineLedByte(MaschineColour.Green, MaschineLedState.Dim);
      expect([sim.leds[MaschineLed.A], sim.leds[MaschineLed.B], sim.leds[MaschineLed.C]]).toEqual([dim, dim, 0]);
      sim.press(MaschineButton.A);
      const d = patch.nodes[CP]!.data as ClipPlayerData;
      expect(d.queued?.[0]).toBe(0);
      expect(d.sceneLaunch).toMatchObject({ slot: 0, n: 1 });
      maschineRefresh();
      expect(sim.leds[MaschineLed.A]).toBe(maschineLedByte(MaschineColour.Green, MaschineLedState.BrightFlash)); // waiting: flashing
      sim.press(MaschineButton.B);
      expect(d.sceneLaunch).toMatchObject({ slot: 1, n: 2 });
      sim.press(MaschineButton.C);
      expect(d.sceneLaunch).toMatchObject({ slot: 1, n: 2 });
      expect(d.queued).toEqual(new Array(8).fill('stop'));
    } finally {
      delete patch.nodes[CP];
    }
  });

  it('video mode puts the first video module on the left screen and exposes it', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    expect(maschineScreenSources()).toEqual([null, null]);
    videoMode(sim);
    expect(sim.screens.get(0)?.mode).toBe(MaschineScreenMode.Picture);
    expect(sim.screens.get(1)?.mode).toBe(MaschineScreenMode.Legends8);
    expect(maschineScreenSources()).toEqual([VID, null]);
    sim.nav(1);
    expect(maschineScreenSources()).toEqual([VID2, null]);
  });

  it('stops driving the device after disconnect', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    maschineDisconnect();
    expect(maschineLinkStatus()).toBe('idle');
    const before = sourceParam();
    sim.turn(KNOB, 4);
    expect(sourceParam()).toBe(before);
    expect(maschineScreenSources()).toEqual([]);
  });
});

describe('maschineConnect — clips, record and help (owner, 2026-12-24)', () => {
  const CP = 'maschine-action-clips';
  const clip = (steps: number[]): NoteClipRecord => ({ ...defaultNoteClip(), steps: steps.map((step) => ({ step, midi: 60 })) });
  const data = () => patch.nodes[CP]!.data as ClipPlayerData;
  const notesAt = (slot: number) => (readClip(data(), clipIndex(slot, 0)) as NoteClipRecord | null)?.steps.map((n) => n.step) ?? null;
  const pad = (sim: SimulatedMaschine, n: number) => sim.leds[MASCHINE_LED_PAD + n];

  beforeEach(() => {
    __test_resetClipboard();
    __test_resetClipUndo();
    // lane 1: clip 1 has notes on steps 1 and 5, clip 3 one on step 9
    makeNode(CP, 'clipplayer', 'audio', { x: 0, y: 0 }, {
      clips: { [String(clipIndex(0, 0))]: clip([0, 4]), [String(clipIndex(2, 0))]: clip([8]) },
    });
  });
  afterEach(() => {
    delete patch.nodes[CP];
    __test_resetClipboard();
  });

  it('SELECT+pad opens that clip in STEP, and a dark pad gets a new clip', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    sim.hold(MaschineButton.SELECT);
    sim.hit(2);
    sim.release(2);
    sim.letGo(MaschineButton.SELECT);
    expect(maschineModeLine()).toBe('Play · Step · Lane 1 · Clip 3');
    // the steps are clip 3's: step 9 lit, step 1 empty
    const lane = nearestMaschineColour('#d92626');
    expect(pad(sim, 8)).toBe(maschineLedByte(lane, MaschineLedState.Bright));
    expect(pad(sim, 0)).toBe(maschineLedByte(MaschineColour.Grey, MaschineLedState.Dim));
    // a step pad now writes into clip 3
    sim.hit(1);
    sim.release(1);
    expect(notesAt(2)).toEqual([8, 1]);
    expect(notesAt(0)).toEqual([0, 4]);
    sim.press(MaschineButton.PAD_MODE);
    sim.hold(MaschineButton.SELECT);
    sim.hit(6);
    sim.release(6);
    sim.letGo(MaschineButton.SELECT);
    expect(notesAt(6)).toEqual([]);
    // the new clip is open in STEP: a step pad writes into it
    expect(maschineModeLine()).toBe('Play · Step · Lane 1 · Clip 7');
    sim.hit(3);
    sim.release(3);
    expect(notesAt(6)).toEqual([3]);
  });

  /** SHIFT + the pad Maschine numbers `n` (1 = bottom left). */
  const shiftPad = (sim: SimulatedMaschine, n: number) => {
    const p = [12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3][n - 1]!;
    sim.hold(MaschineButton.SHIFT);
    sim.hit(p);
    sim.release(p);
    sim.letGo(MaschineButton.SHIFT);
  };

  it('SHIFT+pad 1 undoes a step the Maschine wrote, through the clip player’s own undo; pad 2 redoes it', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    sim.press(MaschineButton.STEP); // clip 1: steps 1 and 5
    sim.hit(2);
    sim.release(2);
    expect(notesAt(0)).toEqual([0, 4, 2]);
    shiftPad(sim, 1);
    expect(notesAt(0)).toEqual([0, 4]);
    expect(sim.overlays.get(1)).toBe('Undone');
    shiftPad(sim, 2);
    expect(notesAt(0)).toEqual([0, 4, 2]);
    // 8 nudges the notes a step later; 9 clears them; undo brings them back
    shiftPad(sim, 8);
    expect(notesAt(0)).toEqual([1, 5, 3]);
    shiftPad(sim, 9);
    expect(notesAt(0)).toEqual([]);
    shiftPad(sim, 1);
    expect(notesAt(0)).toEqual([1, 5, 3]);
  });

  it('DUPLICATE: hold it, a clip, then a pad: the clip is copied there, as the clip menu does', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    sim.hold(MaschineButton.DUPLICATE);
    sim.hit(2);
    sim.hit(7);
    sim.hit(8);
    sim.letGo(MaschineButton.DUPLICATE);
    expect(notesAt(7)).toEqual([8]);
    expect(notesAt(8)).toEqual([8]);
    expect(notesAt(2)).toEqual([8]);
  });

  it('MUTE and SOLO + a lane button set the clip player’s lane mutes', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    sim.hold(MaschineButton.MUTE);
    sim.press(MaschineButton.BUTTON_3);
    sim.letGo(MaschineButton.MUTE);
    expect(data().muted?.[2]).toBe(true);
    sim.hold(MaschineButton.SOLO);
    sim.press(MaschineButton.BUTTON_2);
    expect(data().muted).toEqual([true, false, true, true, true, true, true, true]);
    sim.press(MaschineButton.BUTTON_2);
    sim.letGo(MaschineButton.SOLO);
    // the mute from before the solo is back
    expect(data().muted).toEqual([false, false, true, false, false, false, false, false]);
  });

  it('TEMPO + turn and TAP set the clock’s tempo; RESTART takes the lanes to their start', async () => {
    makeNode('maschine-action-tl', 'timelorde', 'audio');
    patch.nodes['maschine-action-tl']!.params = { bpm: 120, running: 1 };
    try {
      const sim = createSimulatedMaschine();
      const video = await connect(sim);
      sim.hold(MaschineButton.TEMPO);
      sim.nav(3);
      sim.letGo(MaschineButton.TEMPO);
      flushGraphCcCommits();
      expect(patch.nodes['maschine-action-tl']!.params.bpm).toBe(123);
      sim.press(MaschineButton.TAP);
      await video.frame(600);
      sim.press(MaschineButton.TAP);
      flushGraphCcCommits();
      expect(patch.nodes['maschine-action-tl']!.params.bpm, 'two taps set nothing').toBe(123);
      await video.frame(600);
      sim.press(MaschineButton.TAP);
      flushGraphCcCommits();
      expect(patch.nodes['maschine-action-tl']!.params.bpm).toBe(100);
      const nonce = data().resetNonce ?? 0;
      sim.press(MaschineButton.RESTART);
      expect(data().resetNonce).toBe(nonce + 1);
    } finally {
      delete patch.nodes['maschine-action-tl'];
    }
  });

  it('VOLUME + turn turns this lane’s volume on the mixer; the knobs are all eight', async () => {
    makeNode('pinned-mixmstrs', 'mixmstrs', 'audio');
    try {
      const sim = createSimulatedMaschine();
      await connect(sim);
      sim.press(MaschineButton.BUTTON_2);
      sim.hold(MaschineButton.VOLUME);
      expect(sim.screens.get(0)?.title).toBe('VOLUME LANES 1-4');
      const before = getModuleDef('mixmstrs' as never)!.params.find((p) => p.id === 'ch2_volume')!.defaultValue;
      sim.nav(2);
      flushGraphCcCommits();
      expect(patch.nodes['pinned-mixmstrs']!.params.ch2_volume).toBeGreaterThan(before);
      sim.letGo(MaschineButton.VOLUME);
    } finally {
      delete patch.nodes['pinned-mixmstrs'];
    }
  });

  it('NOTE REPEAT: a held key sounds again on the refresh tick, at the tempo', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    sim.press(MaschineButton.KEYBOARD);
    drainAudition(CP);
    sim.hold(MaschineButton.NOTE_REPEAT);
    sim.hit(12, 90);
    expect(drainAudition(CP)).toEqual([{ lane: 0, midi: 60, velocity: 90, on: true }]);
    // no clock here: 120 bpm, a 1/16 every 125 ms
    await video.frame(63);
    maschineRefresh();
    expect(drainAudition(CP)).toEqual([{ lane: 0, midi: 60, velocity: 0, on: false }]);
    await video.frame(62);
    maschineRefresh();
    expect(drainAudition(CP)).toEqual([{ lane: 0, midi: 60, velocity: 90, on: true }]);
    sim.release(12);
    sim.letGo(MaschineButton.NOTE_REPEAT);
    expect(drainAudition(CP)).toEqual([{ lane: 0, midi: 60, velocity: 0, on: false }]);
  });

  it('REC arms the lane on the screens; a lane button before the first note moves the take, and the empty clip goes', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    sim.press(MaschineButton.REC); // from PAD view: lane 1 at once
    expect(data().noteRec).toMatchObject({ lane: 0, slot: 1, armed: true });
    expect(readClip(data(), clipIndex(1, 0))).not.toBeNull();
    sim.press(MaschineButton.BUTTON_3);
    expect(data().noteRec).toMatchObject({ lane: 2, slot: 0, armed: true });
    expect(data().clips?.[String(clipIndex(1, 0))]).toBeUndefined();
    expect(maschineModeLine()).toBe('Play · Keyboard · Lane 3 · Armed');
  });

  it('in STEP, SHIFT+STOP asks first, then takes the clip off its pad; SHIFT+pad 1 brings it back (owner, 2026-12-26)', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    sim.press(MaschineButton.STEP); // the lane's first clip: clip 1
    const shiftStop = () => {
      sim.hold(MaschineButton.SHIFT);
      sim.press(MaschineButton.STOP);
      sim.letGo(MaschineButton.SHIFT);
    };
    shiftStop();
    expect(sim.overlays.get(0)).toBe('Delete clip?');
    expect(notesAt(0)).toEqual([0, 4]);
    shiftStop();
    expect(data().clips?.[String(clipIndex(0, 0))]).toBeUndefined();
    expect(sim.overlays.get(0)).toBe('Clip 1 deleted');
    expect(maschineModeLine()).toBe('Play · Pad · Lane 1');
    expect(pad(sim, 0), 'the pad is dark').toBe(0);
    shiftPad(sim, 1);
    expect(notesAt(0)).toEqual([0, 4]);
    expect(pad(sim, 0)).toBe(maschineLedByte(nearestMaschineColour('#d92626'), MaschineLedState.Dim));
  });

  it('SCENE+pad copies a clip as the clip menu does, PATTERN+pad pastes it', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    sim.hold(MaschineButton.SCENE);
    sim.hit(2);
    sim.letGo(MaschineButton.SCENE);
    expect((clipboardClip() as NoteClipRecord | null)?.steps).toEqual([{ step: 8, midi: 60 }]);
    sim.hold(MaschineButton.PATTERN);
    sim.hit(9);
    sim.letGo(MaschineButton.PATTERN);
    expect(notesAt(9)).toEqual([8]);
    expect(sim.overlays.get(1)).toBe('Pasted into 10');
    // and over a clip: it replaces it
    sim.hold(MaschineButton.PATTERN);
    sim.hit(0);
    sim.letGo(MaschineButton.PATTERN);
    expect(notesAt(0)).toEqual([8]);
  });

  it('REC records a new clip once through; SHIFT+REC as an overdub', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    sim.press(MaschineButton.KEYBOARD);
    sim.press(MaschineButton.REC);
    expect(data().noteRec).toMatchObject({ lane: 0, slot: 1, armed: true, overdub: false });
    sim.press(MaschineButton.REC);
    expect(data().noteRec ?? null).toBeNull();
    sim.hold(MaschineButton.SHIFT);
    sim.press(MaschineButton.REC);
    sim.letGo(MaschineButton.SHIFT);
    expect(data().noteRec).toMatchObject({ lane: 0, armed: true, overdub: true });
  });

  it('holding IDEAS puts a help picture on both screens, sent once; turning pages it; letting go brings the knobs back', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    const title = sim.screens.get(0)?.title;
    sim.hold(MaschineButton.IDEAS);
    expect(sim.screens.get(0)).toEqual({ mode: MaschineScreenMode.Picture, title: 'HELP PAD LANE 1' });
    expect(sim.screens.get(1)?.mode).toBe(MaschineScreenMode.Picture);
    const pages = Number(sim.screens.get(1)!.title.split('/')[1]);
    expect(pages).toBeGreaterThan(1);
    await video.frame();
    expect(pictureOf(sim.lastFrame(0))).toBe('help 0: HELP PAD LANE 1');
    expect(pictureOf(sim.lastFrame(1))).toBe(`help 1: HELP 1/${pages}`);
    await video.frame();
    await video.frame();
    expect([sim.frameCount(0), sim.frameCount(1)]).toEqual([1, 1]);
    expect(maschineScreenView(1).kind).toBe('frame');
    expect(maschineModeLine()).toBe(`Help 1/${pages} · Play · Pad · Lane 1`);
    sim.nav(1);
    await video.frame();
    expect(pictureOf(sim.lastFrame(1))).toBe(`help 1: HELP 2/${pages}`);
    sim.letGo(MaschineButton.IDEAS);
    expect(sim.screens.get(0)).toEqual({ mode: MaschineScreenMode.Legends, title });
    expect(maschineScreenView(0).kind).toBe('legends');
    await video.frame();
    expect(sim.frameCount(0)).toBe(2); // nothing more once the help is gone
  });
});

describe('maschineConnect — screens', () => {
  it('sends the video module to its screen over the socket, and nothing to the other', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    videoMode(sim);
    expect(maschineVideoTransport()).toBe('websocket');
    for (let i = 0; i < 3; i++) await video.frame();
    expect(sim.frameCount(0)).toBe(3);
    expect(sim.frameCount(1)).toBe(0);
    const last = sim.lastFrame(0)!;
    expect(last.transport).toBe('websocket');
    expect(last.header).toMatchObject({
      screen: 0,
      width: MASCHINE_VIDEO.width,
      height: MASCHINE_VIDEO.height,
      seq: 2,
    });
    expect(last.payload.length).toBe(last.header.length);
    expect(pictureOf(last)).toBe(VID);
    expect(maschineVideoStats(0)).toMatchObject({ source: VID, sent: 3, shown: 3 });
  });

  it('shows the NEW module after the 4-D encoder turns (positive control)', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    videoMode(sim);
    await video.frame();
    expect(pictureOf(sim.lastFrame(0))).toBe(VID);
    sim.nav(1);
    await video.frame();
    expect(pictureOf(sim.lastFrame(0))).toBe(VID2);
    expect(video.leases.get(VID)).toBe(0);
    expect(video.leases.get(VID2)).toBe(1);
  });

  it('sends no frames before the device is ready, nor after the screen goes back to legends', async () => {
    const sim = createSimulatedMaschine({ answersHello: false });
    const video = await connect(sim);
    videoMode(sim);
    await video.frame();
    expect(sim.frameCount(0)).toBe(0);
    maschineDisconnect();

    const sim2 = createSimulatedMaschine();
    const video2 = await connect(sim2);
    videoMode(sim2);
    await video2.frame();
    expect(sim2.frameCount(0)).toBe(1);
    sim2.press(MaschineButton.CHANNEL); // scene mode: the lane's legends
    await video2.frame();
    await video2.frame();
    expect(sim2.frameCount(0)).toBe(1);
  });

  it('keeps one frame in flight when the device is slow to acknowledge', async () => {
    const sim = createSimulatedMaschine({ ack: 'manual' });
    const video = await connect(sim);
    videoMode(sim);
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
    const video = await connect(sim);
    videoMode(sim);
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
    const video = await connect(sim);
    videoMode(sim);
    await video.frame();
    expect(sim.lastFrame(0)?.transport).toBe('websocket');
    sim.dropSockets();
    expect(maschineVideoTransport()).toBe('sysex');
    await video.frame(maschineCaptureIntervalMs('sysex') + 1);
    expect(sim.lastFrame(0)?.transport).toBe('sysex');
  });

  it('closes the socket and releases every lease on disconnect', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    videoMode(sim);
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
    expect(maschineScreenView(0).kind).toBe('dark');
    expect(maschineScreenView(1).kind).toBe('dark');
    const sim = createSimulatedMaschine({ answersHello: false });
    await connect(sim);
    expect(maschineScreenView(0).kind).toBe('dark');
  });

  it('a video screen copy holds the exact bytes last sent, and follows a change of source', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    videoMode(sim);
    expect(maschineScreenView(0)).toMatchObject({ kind: 'frame', jpeg: null, frameNo: 0 });
    await video.frame();
    const one = maschineScreenView(0);
    expect(one.kind).toBe('frame');
    expect(one.frameNo).toBe(1);
    expect([...(one.jpeg ?? [])]).toEqual([...(sim.lastFrame(0)?.payload ?? [])]);
    expect(dec.decode(one.jpeg!.subarray(2, -2))).toBe(VID);

    sim.nav(1);
    await video.frame();
    const two = maschineScreenView(0);
    expect(two.frameNo).toBe(2);
    expect(dec.decode(two.jpeg!.subarray(2, -2))).toBe(VID2);
    expect([...two.jpeg!]).toEqual([...(sim.lastFrame(0)?.payload ?? [])]);
    // The other screen shows the module's controls, all eight in two rows.
    expect(maschineScreenView(1)).toMatchObject({ kind: 'legends', rows: 2 });
    expect(maschineScreenView(1).legends).toHaveLength(8);
  });

  it('a legends screen copy shows the names, values and colours the device was told', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    const view = maschineScreenView(0);
    expect(view.kind).toBe('legends');
    expect(view.rows).toBe(1);
    expect(view.title).toBe(sim.screens.get(0)?.title);
    expect(view.legends).toHaveLength(4);
    const told = sim.slots.get(KNOB);
    expect(view.legends[KNOB]).toEqual({ label: told?.label, text: told?.text, colorHex: expect.any(String) });
    expect(maschineScreenView(1).legends).toEqual([null, null, null, null]);
    // A turn moves the value the copy shows, as it moves the device's.
    const before = view.legends[KNOB]?.text;
    // (The value text is rounded for the panel, so the turn is a long one.)
    for (let i = 0; i < 10; i++) sim.turn(KNOB, 8);
    maschineRefresh();
    expect(maschineScreenView(0).legends[KNOB]?.text).toBe(sim.slots.get(KNOB)?.text);
    expect(maschineScreenView(0).legends[KNOB]?.text).not.toBe(before);
  });

  it('the copy shows the mode name over the screen while the device does', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    sim.press(MaschineButton.KEYBOARD);
    expect(sim.overlays.get(0)).toBe('Keyboard');
    expect(maschineScreenView(0).overlay).toBe('Keyboard');
    expect(maschineModeLine()).toBe('Play · Keyboard · Lane 1');
  });

  it('goes dark again on disconnect', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    videoMode(sim);
    await video.frame();
    expect(maschineScreenView(0).jpeg).not.toBeNull();
    maschineDisconnect();
    expect(maschineScreenView(0)).toMatchObject({ kind: 'dark', jpeg: null });
    expect(maschineScreenView(1).kind).toBe('dark');
  });
});

describe('maschineConnect — one tab at a time (owner, 2026-12-23)', () => {
  it('a connect tells the other tabs; a connect from another tab lets this one go', async () => {
    const posted: MaschineTabMessage[] = [];
    const ch: MaschineTabChannel = { postMessage: (m) => posted.push(m), onmessage: null };
    __test_setMaschineTabChannel(ch);
    const sim = createSimulatedMaschine();
    await connect(sim);
    expect(maschineLinkStatus()).toBe('ready');
    expect(posted).toEqual([{ kind: 'connect', tab: expect.any(String) }]);

    // The tab's own message, and anything that is not a connect, change nothing.
    ch.onmessage!({ data: posted[0] });
    ch.onmessage!({ data: { kind: 'hello', tab: 'another' } });
    expect(maschineLinkStatus()).toBe('ready');

    ch.onmessage!({ data: { kind: 'connect', tab: 'another' } });
    expect(maschineLinkStatus()).toBe('other-tab');
    expect(maschineConnectButtonWords()).toMatchObject({ label: 'In another tab', tone: 'warn' });
    // Let go for real: the panel no longer reaches the rack.
    const before = sourceParam();
    sim.turn(KNOB, 4);
    expect(sourceParam()).toBe(before);

    // Pressing Connect here takes it back, and tells the others.
    await connect(sim);
    expect(maschineLinkStatus()).toBe('ready');
    expect(posted).toHaveLength(2);
  });

  it('a tab that is not connected ignores the others', () => {
    const ch: MaschineTabChannel = { postMessage: () => {}, onmessage: null };
    __test_setMaschineTabChannel(ch);
    ch.onmessage!({ data: { kind: 'connect', tab: 'another' } });
    expect(maschineLinkStatus()).toBe('idle');
  });
});

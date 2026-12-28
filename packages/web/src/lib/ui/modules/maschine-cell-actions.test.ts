// The CONNECT gesture against the REAL patch store and module registry, with a
// simulated device behind a fake MIDI access. Nothing above the MIDI ports is
// faked: the handshake, the modes, graph delivery and feedback are the
// shipping code. SRC sits in lane 1, so it is on the left screen and knobs in
// play mode; VID and VID2 sit in the video area, so video mode shows them in
// that order.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '$lib/audio/modules';
import '$lib/video/modules';
import * as Y from 'yjs';
import { LOCAL_ORIGIN, patch, undoManager, ydoc } from '$lib/graph/store';
import { setRackEditHost } from '$lib/graph/rack-edit-host';
import { audioEdgeId } from '$lib/graph/stereo-autowire';
import type { ModuleNode } from '$lib/graph/types';
import { getModuleDef } from '$lib/audio/module-registry';
import { flushGraphCcCommits } from '$lib/midi/graph-param-dispatch';
import { MASCHINE_CONTROL_TYPE } from '$lib/graph/maschine-control';
import { PINNED_CLIP_ID, PINNED_MIXER_ID, reconcileColumns } from '$lib/graph/column-reconcile';
import { columnPitch, videoAreaBand } from '$lib/graph/channel-columns';
import { resolvePushCardControls, type PushCardDefLike } from '$lib/control/push2/push-card-schema';
import {
  MASCHINE_FRAME_HEADER_BYTES,
  MASCHINE_HELLO_EVERY_MS,
  MASCHINE_HELLO_QUICK_MS,
  MASCHINE_HELLO_SLOW_EVERY_MS,
  MASCHINE_HELLO_TIMEOUT_MS,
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
  maschineCanDisconnect,
  maschineFrameRate,
  maschineResumeAfterReload,
  maschineSessionTick,
  maschineTileStatus,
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
  type MaschineLink,
  type MaschineLinkSeam,
  type MaschineTabChannel,
  type MaschineTabMessage,
  type MaschineVideoSeam,
} from './maschine-cell-actions';
import {
  MASCHINE_CONNECT_LABEL,
  MASCHINE_CONNECT_TITLE,
  maschineBrowser,
  maschineConnectWords,
} from './maschineControl/maschine-board-model';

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

/** The Design screens last drawn for the device. */
const painted: unknown[] = [];

/** The picture edge, faked: the "engine" remembers which node it last drew,
 *  the "capture" keeps that name, and the "JPEG" is the name between JPEG
 *  start and end markers — so the device can say WHICH source a frame shows. */
function fakeVideo(sim: SimulatedMaschine) {
  let clock = 0;
  let wall = 1_000_000;
  let quiet = true;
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
    paintDesign: (screen, design) => {
      painted[screen] = design;
      return `design ${screen}: ${design.title}`;
    },
    WebSocket: () => sim.WebSocket,
    everyFrame: () => () => {},
    now: () => clock,
    wallNow: () => wall,
    socketNeedsNoPrompt: async () => quiet,
  };
  return {
    seam,
    leases,
    /** The browser would ask before opening the socket (or would not). */
    wouldPrompt(on: boolean) {
      quiet = !on;
    },
    /** The laptop sleeps for `ms`: only wall time moves. */
    sleep(ms: number) {
      wall += ms;
    },
    /** `ms` later, one tick of the session. */
    async tick(ms = 33) {
      clock += ms;
      wall += ms;
      maschineSessionTick();
      await flush();
    },
    /** One display frame later: advance the clock, run the pump, let the
     *  encode settle. */
    async frame(ms = maschineCaptureIntervalMs('websocket') + 1) {
      clock += ms;
      wall += ms;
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

const NO_MIDI: MaschineLinkSeam = { midiAvailable: () => false, open: async () => 'unsupported' };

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

/** SHIFT + the pad Maschine numbers `n` (1 = bottom left). */
const shiftPad = (sim: SimulatedMaschine, n: number) => {
  const p = [12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3][n - 1]!;
  sim.hold(MaschineButton.SHIFT);
  sim.hit(p);
  sim.release(p);
  sim.letGo(MaschineButton.SHIFT);
};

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
  it('reports a browser with no Web MIDI and records an undelivered press', () => {
    expect(maschineConnect(MID, NO_MIDI)).toBe(false);
    expect(maschineLinkStatus()).toBe('unsupported');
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
    await video.tick(MASCHINE_HELLO_TIMEOUT_MS);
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

  it('MUTE and SOLO + a lane button are the mixer channel’s, and the clip player’s lane mutes are left alone', async () => {
    makeNode(PINNED_MIXER_ID, 'mixmstrs', 'audio');
    const on = (what: string) => [1, 2, 3, 4, 5, 6, 7, 8].filter((ch) => (patch.nodes[PINNED_MIXER_ID]?.params?.[`ch${ch}_${what}`] ?? 0) === 1);
    const before = JSON.stringify(data().muted ?? null);
    const sim = createSimulatedMaschine();
    await connect(sim);
    sim.hold(MaschineButton.MUTE);
    sim.press(MaschineButton.BUTTON_3);
    sim.letGo(MaschineButton.MUTE);
    expect(on('mute')).toEqual([3]);
    sim.hold(MaschineButton.SOLO);
    sim.press(MaschineButton.BUTTON_2);
    expect(on('solo')).toEqual([2]);
    expect(on('mute'), 'a solo never touches the mutes').toEqual([3]);
    sim.press(MaschineButton.BUTTON_2);
    sim.letGo(MaschineButton.SOLO);
    expect([on('solo'), on('mute')]).toEqual([[], [3]]);
    expect(JSON.stringify(data().muted ?? null)).toBe(before);
    delete patch.nodes[PINNED_MIXER_ID];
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

describe('Design (PLUG-IN) on the live rack', () => {
  // Two modules in lane 1 and the mixer the lanes live on, so that every edit can
  // be opened.
  const EXTRA = [PINNED_MIXER_ID, 'maschine-action-src-2'];
  beforeEach(() => {
    makeNode(EXTRA[0]!, 'mixmstrs', 'audio', { x: 0, y: 0 }, { pinned: true, columns: { '1': [SRC, EXTRA[1]!] } });
    makeNode(EXTRA[1]!, SRC_TYPE, 'audio', { x: 0, y: 0 }, { channel: 1 });
  });
  afterEach(() => {
    for (const id of EXTRA) if (patch.nodes[id]) delete patch.nodes[id];
  });

  // Each screen the walk starts from, the buttons that open it, and lines it must
  // have been through. One test each: a slow machine must not time one out.
  const { BUTTON_2, BUTTON_3, BUTTON_5, BUTTON_6, BUTTON_7, BUTTON_8, ERASE, BROWSER } = MaschineButton;
  it.each<[string, number[], string[]]>([
    ['Rack', [], ['Rack · Lane 1', 'Rack · Video area', 'Rack · Built-ins', 'Rack · Loose']],
    ['Patch in', [BUTTON_7], ['Matrix · L1 → L1']],
    ['Patch out', [BUTTON_8], ['Matrix · L1 → L1']],
    ['Matrix, From', [BUTTON_8, BUTTON_2], ['Pick from · Send 2']],
    ['Matrix, To', [BUTTON_8, BUTTON_5], ['Pick to · Lane 8']],
    ['Matrix, Cables', [BUTTON_8, BUTTON_3], ['Cables · L1 → L1']],
    ['Add', [BUTTON_5], ['Add · Lane 1']],
    ['Add, details', [BUTTON_5, BUTTON_6], ['Add · Lane 1']],
    ['Move', [BUTTON_6], ['Move · Lane 1']],
    ['Move, details', [BUTTON_6, BUTTON_6], ['Move · Lane 1']],
    ['Remove', [ERASE], ['Review · Lane 1']],
  ])('%s: the pads, knobs, encoder and screen buttons do not touch the rack', async (_name, open, wanted) => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    const rack = () => JSON.stringify(ydoc.toJSON());
    const before = rack();
    let writes = 0;
    const count = () => writes++;
    ydoc.on('update', count);
    const lines = new Set<string>();
    const seen = async () => {
      lines.add(maschineModeLine());
      await video.frame();
    };
    try {
      sim.press(MaschineButton.PLUGIN);
      await seen();
      expect(sim.screens.get(0)).toEqual({ mode: MaschineScreenMode.Picture, title: 'DESIGN / LANE 1' });
      expect(pictureOf(sim.lastFrame(0))).toBe('design 0: DESIGN / LANE 1');
      const back = () => {
        // A question, the picker, the Matrix, Rack: button 1 always gets there.
        for (let n = 0; n < 5 && !maschineModeLine().includes('Rack'); n++) sim.press(MaschineButton.BUTTON_1);
        expect(maschineModeLine()).toContain('Rack');
      };
      back();
      sim.hit(12, 100); // lane 1
      sim.release(12);
      for (const b of open) sim.press(b);
      for (let pad = 0; pad < 16; pad++) {
        sim.hit(pad, 100);
        sim.release(pad);
        for (let knob = 0; knob < 8; knob++) {
          sim.turn(knob, 1);
          sim.turn(knob, -1);
        }
        sim.nav(1);
        sim.nav(-1);
        sim.press(MaschineButton.ENCODER_UP);
        sim.press(MaschineButton.ENCODER_DOWN);
        await seen();
      }
      back();
      for (const b of [MaschineButton.PUSH_ENCODER, MaschineButton.MIXER, BROWSER, ERASE]) {
        sim.press(b);
        await seen();
        back();
      }
      // Other: send 1, send 2, the loose modules.
      for (let n = 0; n < 3; n++) {
        sim.press(MaschineButton.BUTTON_4);
        await seen();
      }
      // Every button above the screens; the first is Cancel in a picker.
      for (let b = 8; b >= 1; b--) {
        sim.press(MaschineButton[`BUTTON_${b}` as 'BUTTON_1']);
        await seen();
        back();
      }
      sim.press(MaschineButton.IDEAS);
      await seen();
      sim.press(MaschineButton.IDEAS);
      flushGraphCcCommits();
      expect(writes).toBe(0);
      expect(rack()).toBe(before);
      const text = [...lines].join('\n');
      for (const want of wanted) {
        expect(text).toContain(want);
      }
      // The counter works: the same knob outside Design is a write.
      sim.press(MaschineButton.PLUGIN);
      sim.press(MaschineButton.BUTTON_1);
      sim.press(MaschineButton.PAD_MODE);
      sim.turn(KNOB, 4);
      flushGraphCcCommits();
      expect(writes).toBeGreaterThan(0);
    } finally {
      ydoc.off('update', count);
    }
  });

  it('a pulled cable closes it, back in the view it was opened from', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    sim.press(MaschineButton.KEYBOARD);
    sim.press(MaschineButton.PLUGIN);
    sim.hit(8, 100); // lane 5
    sim.press(MaschineButton.BUTTON_2);
    expect(maschineModeLine()).toBe('Design · Rack · Video area');
    sim.unplug();
    sim.plugIn();
    await video.tick();
    expect(maschineModeLine()).toBe('Play · Keyboard · Lane 1');
  });

  it('a Maschine that restarts does too', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    sim.press(MaschineButton.PLUGIN);
    expect(maschineModeLine()).toContain('Design');
    sim.stopDaemon();
    await flush();
    await video.tick(2000);
    sim.startDaemon();
    await video.tick(5000);
    expect(maschineLinkStatus()).toBe('ready');
    expect(maschineModeLine()).toBe('Play · Pad · Lane 1');
  });

  // ── what the screens say is so ──

  // Design opens on SRC, the module on the screens.
  const SRC2 = EXTRA[1]!;
  const { PLUGIN, BUTTON_1, SHIFT } = MaschineButton;
  const says = (sim: SimulatedMaschine) => [sim.overlays.get(0) ?? '', sim.overlays.get(1) ?? ''];
  const lit = (sim: SimulatedMaschine, n: 6 | 7 | 8) => sim.leds[MaschineLed[`BUTTON_${n}`]] !== 0;
  const inRack = () => ydoc.toJSON() as { nodes: Record<string, unknown>; edges: Record<string, unknown> };

  /** Read the rack again, draw both screens, and light the buttons under them. */
  async function shown(video: Awaited<ReturnType<typeof connect>>) {
    await video.tick();
    await video.frame();
    await video.tick();
  }

  /** Another person in the room: an edit made in their own copy of the rack, and
   *  sent here. */
  function peer(edit: (nodes: Y.Map<unknown>, edges: Y.Map<unknown>) => void) {
    const theirs = new Y.Doc();
    Y.applyUpdate(theirs, Y.encodeStateAsUpdate(ydoc));
    theirs.transact(() => edit(theirs.getMap('nodes'), theirs.getMap('edges')));
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(theirs, Y.encodeStateVector(ydoc)), 'peer');
    theirs.destroy();
  }
  const cable = (from: string, to: string) => ({
    id: audioEdgeId(from, 'env', to, 'gate'), source: { nodeId: from, portId: 'env' }, target: { nodeId: to, portId: 'gate' }, sourceType: 'cv', targetType: 'gate',
  });
  afterEach(() => {
    for (const id of Object.keys(patch.edges)) delete patch.edges[id];
  });

  it('nothing changes, and nothing is said to have, until the device shows the screen that asks', async () => {
    const sim = createSimulatedMaschine({ ack: 'manual' });
    const video = await connect(sim);
    sim.press(PLUGIN);
    sim.press(ERASE);
    await shown(video);
    const before = JSON.stringify(inRack());
    expect(maschineModeLine()).toContain('Design · Review · Lane 1');
    expect(lit(sim, 6)).toBe(false);
    sim.press(BUTTON_6);
    expect(says(sim)).toEqual(['Wait for the screens', 'then press again']);
    // The device has the pictures now. The early press was dropped, not kept.
    sim.ackAll();
    await shown(video);
    sim.ackAll();
    await shown(video);
    expect(JSON.stringify(inRack())).toBe(before);
    expect(lit(sim, 6)).toBe(true);

    // At the moment the rack changes, the device has not been told it has.
    const at: string[] = [];
    const note = () => at.push(sim.overlays.get(0) ?? '');
    ydoc.on('update', note);
    sim.press(BUTTON_6);
    ydoc.off('update', note);
    expect(at.length).toBeGreaterThan(0);
    expect(at).not.toContain('Removed');
    expect(says(sim)[0]).toBe('Removed');
    expect(Object.keys(inRack().nodes)).not.toContain(SRC);
  });

  it('Group goes to a named part of the mixer, and a pad there patches that jack', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    sim.press(PLUGIN);
    sim.press(BUTTON_8); // Patch out
    for (let n = 0; n < 20 && sim.screens.get(1)?.title !== 'TO / MIXER'; n++) sim.turn(4, 1);
    expect(sim.screens.get(1)?.title).toBe('TO / MIXER');
    const group = () => (painted[1] as { detail: { left: string } }).detail.left;
    const met: string[] = [];
    for (let n = 0; n < 20 && met.at(-1) !== 'Mixer · Aux Sends'; n++) {
      sim.turn(6, 1);
      await shown(video);
      met.push(group());
    }
    // The kinds of signal come first.
    expect(met).toEqual(expect.arrayContaining(['Mixer · CV inputs', 'Mixer · Channels', 'Mixer · Aux Sends']));
    expect(met.indexOf('Mixer · CV inputs')).toBeLessThan(met.indexOf('Mixer · Channels'));
    const before = JSON.stringify(inRack());
    sim.hit(0, 100);
    sim.release(0);
    await shown(video);
    expect(JSON.stringify(inRack())).toBe(before);
    expect(lit(sim, 8)).toBe(true);
    sim.press(BUTTON_8);
    expect(says(sim)[0]).toBe('Connected');
    const [edge] = Object.values(inRack().edges) as Array<{ target: { nodeId: string; portId: string } }>;
    expect(edge!.target.nodeId).toBe(PINNED_MIXER_ID);
    expect(edge!.target.portId).toMatch(/send/);
  });

  it('a module that needs a file says Setup in app before Add and after it, and opens nothing', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    sim.press(PLUGIN);
    sim.press(BUTTON_2); // the video area
    sim.press(BUTTON_5);
    const screen = (i: number) => painted[i] as { heading: string; rows: Array<{ left: string; right: string; picked?: boolean }>; detail: { left: string } };
    const at = () => screen(1).rows.find((r) => r.picked);
    await shown(video);
    for (let n = 0; n < 60 && at()?.left !== 'Videobox'; n++) {
      sim.nav(1);
      await shown(video);
    }
    expect(at()).toMatchObject({ left: 'Videobox', right: 'Setup in app' });
    expect(screen(0).detail.left).toBe('Needs a video file from your computer');
    const before = Object.keys(inRack().nodes);
    sim.press(BUTTON_8);
    expect(says(sim)).toEqual(['Placed, not on air', 'Setup in app']);
    const added = Object.keys(inRack().nodes).filter((id) => !before.includes(id));
    expect(added).toHaveLength(1);
    delete patch.nodes[added[0]!];
  });

  it('the first ten minutes with the device: add a voice, patch it, take the cable back, take it out, bring it back', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    const screen = (i: number) => painted[i] as { rows: Array<{ left: string; picked?: boolean }>; detail: { left: string } };
    // The canvas wires the lanes when the rack changes; there is none here.
    const settle = async () => {
      reconcileColumns((t) => getModuleDef(t as never) as never);
      await shown(video);
    };
    const press = async (b: number) => {
      sim.press(b);
      await settle();
    };
    const bright = maschineLedByte(nearestMaschineColour('#38d3c8'), MaschineLedState.Bright);
    const before = Object.keys(inRack().nodes);
    try {
      await press(PLUGIN);
      sim.hit(14, 100); // printed pad 3
      sim.release(14);
      await press(BUTTON_5);
      for (let n = 0; n < 60 && screen(1).rows.find((r) => r.picked)?.left !== 'Tidy VCO'; n++) {
        sim.nav(1);
        await shown(video);
      }
      expect(lit(sim, 8)).toBe(true);
      await press(BUTTON_8);
      expect(says(sim)[0]).toBe('Added');
      await press(MaschineButton.KEYBOARD);
      await press(PLUGIN);
      await press(BUTTON_8);
      expect(sim.screens.get(1)?.title).toBe('TO / MIXER');
      // Printed pads 13 to 16 are the top row.
      const top = () => [0, 1, 2, 3].map((p) => (sim.leds[MASCHINE_LED_PAD + p] === bright ? 'bright' : sim.leds[MASCHINE_LED_PAD + p] ? 'dim' : 'dark'));
      expect(top()).toEqual(['dim', 'dim', 'bright', 'dim']);
      const group = async (want: string) => {
        for (let n = 0; n < 20 && !screen(1).detail.left.endsWith(want); n++) {
          sim.turn(6, want === 'Aux Sends' ? 1 : -1);
          await shown(video);
        }
        expect(screen(1).detail.left).toContain(want);
      };
      await group('Aux Sends');
      expect(top()).toEqual(['dark', 'dark', 'dark', 'dark']);
      await group('Signal, Mute, Solo');
      sim.hit(3, 100); // printed pad 16
      sim.release(3);
      await shown(video);
      await press(BUTTON_8);
      expect(top()[3]).toBe('bright');
      await video.tick(2500);
      sim.hold(SHIFT);
      expect(says(sim)[0]).toBe('Undo connect Tidy VC');
      sim.letGo(SHIFT);
      shiftPad(sim, 1);
      await settle();
      expect(top()[3]).toBe('dim');
      await press(BUTTON_1);
      await press(ERASE);
      expect(lit(sim, 6)).toBe(true);
      const withVoice = Object.keys(inRack().nodes);
      await press(BUTTON_6);
      await press(MaschineButton.KEYBOARD);
      expect(Object.keys(inRack().nodes)).toEqual(before);
      await press(PLUGIN);
      shiftPad(sim, 1);
      expect(Object.keys(inRack().nodes).sort()).toEqual(withVoice.sort());
    } finally {
      for (const id of Object.keys(patch.nodes)) if (!before.includes(id)) delete patch.nodes[id];
    }
  });

  it('SHIFT says what undo and redo will do, and an edit from the computer takes a second press', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    sim.press(PLUGIN);
    sim.press(ERASE);
    await shown(video);
    sim.press(BUTTON_6);
    expect(says(sim)[0]).toBe('Removed');
    await video.tick(2500);
    sim.hold(SHIFT);
    const [undo] = says(sim);
    expect(undo).toMatch(/^Undo remove \w/);
    sim.letGo(SHIFT);
    shiftPad(sim, 1);
    expect(says(sim)[0]).toBe('Undone');
    expect(says(sim)[1]).toMatch(/^Remove \w/);
    expect(Object.keys(inRack().nodes)).toContain(SRC);
    // Now one made on the screen.
    ydoc.transact(() => void (patch.nodes[SRC]!.params.attack = 0.5), LOCAL_ORIGIN);
    const turned = JSON.stringify(inRack());
    await video.tick(2500);
    shiftPad(sim, 1);
    expect(says(sim)[0]).toMatch(/^Undo turn \w/);
    expect(says(sim)[1]).toBe('Press again to undo');
    expect(JSON.stringify(inRack())).toBe(turned);
    shiftPad(sim, 1);
    expect(says(sim)[0]).toBe('Undone');
    expect(JSON.stringify(inRack())).not.toBe(turned);
  });

  it('an edit asked about on the old rack is refused after another person changes it', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    sim.press(PLUGIN);
    sim.press(ERASE);
    await shown(video);
    const theirs = cable(SRC2, SRC);
    peer((_, edges) => {
      const e = new Y.Map();
      for (const [k, v] of Object.entries(theirs)) e.set(k, v && typeof v === 'object' ? new Y.Map(Object.entries(v)) : v);
      edges.set(theirs.id, e);
    });
    // The device still shows the question about the rack as it was.
    sim.press(BUTTON_6);
    expect(says(sim)[0]).toBe('It changed: look');
    sim.press(BUTTON_6);
    expect(says(sim)[0]).toBe('Wait for the screens');
    expect(Object.keys(inRack().nodes)).toContain(SRC);
    expect(Object.keys(inRack().edges)).toEqual([theirs.id]);
    await shown(video);
    sim.press(BUTTON_6);
    expect(says(sim)[0]).toBe('Removed');
    expect(inRack().edges).toEqual({});
  });

  // Every screen that has a module picked, when somebody else takes that module
  // out: it says so, and no button does the edit to anything else.
  it.each<[string, number[], RegExp]>([
    ['Rack', [], /gone/],
    ['Remove', [ERASE], /gone/],
    ['Move', [BUTTON_6], /gone/],
    ['Matrix', [BUTTON_8], /gone/],
    ['Matrix, a cable about to be unplugged', [BUTTON_8, BUTTON_3, BUTTON_7], /gone/],
    ['Matrix, Cables', [BUTTON_8, BUTTON_3], /No cable|gone/],
    ['Matrix, picking the other end', [BUTTON_8, BUTTON_5], /gone/],
  ])('%s: the module another person takes out has gone, and nothing is done to another', async (_name, open, words) => {
    patch.edges[cable(SRC, SRC2).id] = cable(SRC, SRC2) as never;
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    sim.press(PLUGIN);
    for (const b of open) sim.press(b);
    await shown(video);
    peer((nodes, edges) => {
      nodes.delete(SRC);
      edges.delete(cable(SRC, SRC2).id);
    });
    const after = JSON.stringify(inRack());
    await shown(video);
    expect(JSON.stringify(painted)).toMatch(words);
    for (const b of [BUTTON_6, BUTTON_7, BUTTON_8, MaschineButton.PUSH_ENCODER]) {
      sim.press(b);
      await shown(video);
    }
    // One of those may have opened Move or Add on another module; none may do it.
    expect(JSON.stringify(inRack())).toBe(after);
    // And Back always leads out.
    for (let n = 0; n < 5 && !maschineModeLine().includes('Rack'); n++) sim.press(BUTTON_1);
    expect(maschineModeLine()).toBe('Design · Rack · Lane 1');
  });

  it('the cable goes or the Maschine restarts in the middle of an edit: the rack is as it was, and Design starts again on a true screen', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    const before = JSON.stringify(inRack());
    const drops: Array<() => Promise<void>> = [
      async () => {
        sim.unplug();
        sim.plugIn();
        await video.tick();
      },
      async () => {
        sim.stopDaemon();
        await flush();
        await video.tick(2000);
        sim.startDaemon();
        await video.tick(5000);
      },
    ];
    for (const drop of drops) {
      for (const open of [[ERASE], [BUTTON_5], [BUTTON_6], [BUTTON_8]]) {
        sim.press(PLUGIN);
        for (const b of open) sim.press(b);
        await shown(video);
        await drop();
        expect(maschineModeLine()).toBe('Play · Pad · Lane 1');
        // The answer to a question that is not there any more.
        sim.press(BUTTON_6);
        sim.press(BUTTON_8);
        sim.press(BUTTON_1); // lane 1 again
        flushGraphCcCommits();
        expect(JSON.stringify(inRack())).toBe(before);
      }
    }
    // Somebody took a module out while it was away: Design opens on what is left.
    sim.unplug();
    peer((nodes) => nodes.delete(SRC2));
    sim.plugIn();
    await video.tick();
    sim.press(PLUGIN);
    await shown(video);
    expect(maschineModeLine()).toBe('Design · Rack · Lane 1');
    sim.press(ERASE);
    await shown(video);
    expect(lit(sim, 6)).toBe(true);
    sim.press(BUTTON_6);
    expect(says(sim)[0]).toBe('Removed');
    expect(Object.keys(inRack().nodes)).not.toContain(SRC);
  });

  it('losing only the picture link holds the edit back until the pictures come the other way', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    sim.press(PLUGIN);
    await shown(video);
    sim.dropSockets();
    sim.setSocketOpens(false);
    sim.press(ERASE);
    sim.press(BUTTON_6);
    expect(says(sim)[0]).toBe('Wait for the screens');
    expect(Object.keys(inRack().nodes)).toContain(SRC);
    await video.frame(maschineCaptureIntervalMs('sysex') + 1);
    await video.tick();
    expect(sim.lastFrame(0)!.transport).toBe('sysex');
    sim.press(BUTTON_6);
    expect(says(sim)[0]).toBe('Removed');
  });

  it('a person who is only watching the room changes nothing, and is told so', async () => {
    let watching = false;
    const leave = setRackEditHost({
      who: () => ({ isRackOwner: undefined, userId: null }), watching: () => watching, positionOf: () => null, added: () => {}, removed: () => {},
    });
    try {
      const sim = createSimulatedMaschine();
      const video = await connect(sim);
      sim.press(PLUGIN);
      sim.press(ERASE);
      await shown(video);
      sim.press(BUTTON_6);
      expect(says(sim)[0]).toBe('Removed');
      // The seat went to somebody else after a reconnect.
      watching = true;
      const before = JSON.stringify(inRack());
      sim.hold(SHIFT);
      sim.hit(12); // undo
      sim.release(12);
      sim.letGo(SHIFT);
      expect(says(sim)).toEqual(['Undo', 'You are watching']);
      sim.press(ERASE);
      expect(says(sim)[0]).toBe('You are watching');
      expect(JSON.stringify(inRack())).toBe(before);
    } finally {
      leave();
      undoManager.clear();
    }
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
  it('the CONNECT button says its caption at rest, and the line under it names both prompts', () => {
    const w = maschineConnectButtonWords();
    expect(w).toMatchObject({ label: MASCHINE_CONNECT_LABEL, title: MASCHINE_CONNECT_TITLE });
    expect(w.tone).toBeUndefined();
    expect(w.note).toMatch(/MIDI/);
    expect(w.note).toMatch(/local network/);
    expect(maschineTileStatus()).toBeNull();
    expect(maschineCanDisconnect()).toBe(false);
  });

  it('the CONNECT button follows each outcome in the approved words, and every warning has a line and the guide', async () => {
    const words = () => maschineConnectButtonWords();
    const warns = (label: string) => {
      expect(words()).toMatchObject({ label, tone: 'warn', note: expect.any(String), guide: expect.stringMatching(/^\/docs\/modules\/maschineControl/) });
      expect(maschineTileStatus()).toEqual({ text: label, tone: 'warn' });
    };
    expect(maschineConnect(MID, NO_MIDI)).toBe(false);
    warns('Use Chrome or Edge');

    await connect(createSimulatedMaschine({ portName: 'Some Other Controller' }));
    warns('No Maschine found');
    expect(words().note).toMatch(/USB link is off/);

    await connect(createSimulatedMaschine({ version: MASCHINE_PROTOCOL_VERSION + 1 }));
    warns('Update needed');
    expect(words().note).toContain(`version ${MASCHINE_PROTOCOL_VERSION} `);
    expect(words().note).toContain(`version ${MASCHINE_PROTOCOL_VERSION + 1}.`);

    maschineDisconnect(); // a session keeps the clock it started with
    const video = await connect(createSimulatedMaschine({ answersHello: false }));
    expect(words()).toEqual({ label: 'Connecting…', title: 'Waiting for the Maschine+ to answer.' });
    await video.tick(MASCHINE_HELLO_TIMEOUT_MS);
    warns('Maschine not ready');
    expect(words().title).toMatch(/isn't running the patchtogether app/);

    maschineDisconnect();
    await connect(createSimulatedMaschine());
    expect(words()).toEqual({
      label: 'Connected',
      title: 'Connected. Screens get video over the USB cable.',
      tone: 'ok',
    });

    maschineDisconnect();
    expect(words()).toMatchObject({ label: MASCHINE_CONNECT_LABEL, title: MASCHINE_CONNECT_TITLE });
  });

  it('slow screens do not look like fast ones', async () => {
    await connect(createSimulatedMaschine({ socketOpens: false }));
    expect(maschineConnectButtonWords()).toMatchObject({ label: 'Connected · slow screens', tone: 'warn' });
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

describe('staying connected (usability item 21)', () => {
  /** Keyboard view on lane 2: somewhere that is not where a new session starts. */
  const goElsewhere = (sim: SimulatedMaschine) => {
    sim.press(MaschineButton.BUTTON_2);
    sim.press(MaschineButton.KEYBOARD);
  };
  const ELSEWHERE = 'Play · Keyboard · Lane 2';

  it('says so when the cable is pulled, and comes back in the same place without a press', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    goElsewhere(sim);
    expect(maschineModeLine()).toBe(ELSEWHERE);
    sim.unplug();
    expect(maschineLinkStatus()).toBe('unplugged');
    expect(maschineConnectButtonWords()).toMatchObject({ label: 'Maschine unplugged', tone: 'warn' });
    expect(maschineScreenView(0).kind).toBe('dark');
    const sent = sim.midiBytes();
    await video.tick();
    await video.frame();
    expect(sim.midiBytes()).toBe(sent);
    expect(maschineVideoTransport()).not.toBe('websocket');

    sim.slots.clear();
    sim.leds.fill(0);
    sim.plugIn();
    await video.tick();
    expect(maschineLinkStatus()).toBe('ready');
    expect(maschineModeLine()).toBe(ELSEWHERE);
    expect(sim.leds[MaschineLed.BUTTON_2]).not.toBe(0);
    expect(sim.screens.get(1)?.title).toBeTruthy();
    expect(maschineVideoTransport()).toBe('websocket');
    // And the panel is really back on the rack.
    sim.press(MaschineButton.BUTTON_1);
    const before = sourceParam();
    sim.turn(KNOB, 4);
    expect(sourceParam()).not.toBe(before);
  });

  it('a take in progress goes on through a pulled cable', async () => {
    const CP = 'maschine-take-clips';
    // Lane 1 is on its first clip: a take must not move it before a note.
    makeNode(CP, 'clipplayer', 'audio', { x: 0, y: 0 }, {
      clips: { [String(clipIndex(0, 0))]: defaultNoteClip() },
      playing: [0, null, null, null, null, null, null, null],
    });
    try {
      const sim = createSimulatedMaschine();
      const video = await connect(sim);
      sim.press(MaschineButton.REC);
      const data = () => patch.nodes[CP]!.data as ClipPlayerData;
      const take = () => data().noteRec;
      expect(take()).toMatchObject({ armed: true });
      sim.unplug();
      await video.tick();
      sim.plugIn();
      await video.tick();
      expect(take()).toMatchObject({ armed: true });
      const { lane, slot } = take()!;
      const clip = () => readClip(data(), clipIndex(slot, lane));
      expect(clip()).toBeTruthy();
      expect(data().playing?.[0]).toBe(0);
      // Disconnect does end it (the control for the lines above), and a take
      // with no notes takes its empty clip away.
      maschineDisconnect();
      expect(take()).toBeNull();
      expect(clip()).toBeFalsy();
      expect(data().playing?.[0]).toBe(0);

      // The first note after a replug still starts the take, on its own clip.
      await connect(sim);
      sim.press(MaschineButton.REC);
      sim.unplug();
      sim.plugIn();
      await video.tick();
      expect(data().playing?.[0]).toBe(0);
      sim.hit(12, 90);
      sim.release(12);
      expect(take()).toMatchObject({ recording: true });
      expect(data().playing?.[take()!.lane]).toBe(take()!.slot);
    } finally {
      delete patch.nodes[CP];
    }
  });

  it('after a replug the pads drive the clip player the lanes are wired to now, not the one from before', async () => {
    const OLD = 'a-clips';
    const clips = () => ({ clips: { [String(clipIndex(0, 0))]: defaultNoteClip() } });
    const queued = (id: string) => (patch.nodes[id]!.data as ClipPlayerData).queued?.[0] ?? null;
    makeNode(OLD, 'clipplayer', 'audio', { x: 0, y: 0 }, clips());
    try {
      const sim = createSimulatedMaschine();
      const video = await connect(sim);
      sim.hit(0);
      sim.release(0);
      expect(queued(OLD), 'the only clip player there is').toBe(0);
      (patch.nodes[OLD]!.data as ClipPlayerData).queued = new Array(8).fill(null);

      sim.unplug();
      await video.tick();
      makeNode(PINNED_CLIP_ID, 'clipplayer', 'audio', { x: 0, y: 0 }, clips());
      sim.plugIn();
      await video.tick(1000);
      expect(maschineLinkStatus()).toBe('ready');
      sim.hit(0);
      sim.release(0);
      expect(queued(PINNED_CLIP_ID)).toBe(0);
      expect(queued(OLD)).toBeNull();
    } finally {
      delete patch.nodes[OLD];
      if (patch.nodes[PINNED_CLIP_ID]) delete patch.nodes[PINNED_CLIP_ID];
    }
  });

  it('the stage lock stays on through a pulled cable, a restart and a press of Connect; Disconnect and another tab clear it', async () => {
    const ch: MaschineTabChannel = { postMessage: () => {}, onmessage: null };
    __test_setMaschineTabChannel(ch);
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    const locked = () => {
      expect(maschineLinkStatus()).toBe('ready');
      const bright = sim.leds[MaschineLed.LOCK] === maschineLedByte(MaschineColour.White, MaschineLedState.Bright);
      expect(/Locked$/.test(maschineModeLine()), 'the line and the light agree').toBe(bright);
      return bright;
    };
    expect(locked()).toBe(false);
    sim.press(MaschineButton.LOCK);
    expect(locked()).toBe(true);

    sim.unplug();
    sim.plugIn();
    await video.tick();
    expect(locked()).toBe(true);

    sim.stopDaemon();
    await flush();
    sim.startDaemon({ announces: false });
    await video.tick(5000);
    expect(locked()).toBe(true);

    await connect(sim);
    expect(locked()).toBe(true);

    ch.onmessage!({ data: { kind: 'connect', tab: 'another' } });
    await connect(sim);
    expect(locked()).toBe(false);

    sim.press(MaschineButton.LOCK);
    maschineDisconnect();
    await connect(sim);
    expect(locked()).toBe(false);
  });

  it('pressing Connect again keeps the place; Disconnect starts over', async () => {
    const sim = createSimulatedMaschine();
    await connect(sim);
    goElsewhere(sim);
    await connect(sim);
    expect(maschineModeLine()).toBe(ELSEWHERE);
    sim.unplug();
    await connect(sim);
    expect(maschineLinkStatus()).toBe('no-device');
    sim.plugIn();
    await flush();
    expect(maschineModeLine()).toBe(ELSEWHERE);
    maschineDisconnect();
    expect(maschineCanDisconnect()).toBe(false);
    await connect(sim);
    expect(maschineModeLine()).toBe('Play · Pad · Lane 1');
  });

  it('plugged in after the press, it connects by itself', async () => {
    const sim = createSimulatedMaschine();
    sim.unplug();
    await connect(sim);
    expect(maschineLinkStatus()).toBe('no-device');
    sim.plugIn();
    await flush();
    expect(maschineLinkStatus()).toBe('ready');
  });

  it('goes on saying HELLO, so a daemon that starts late connects', async () => {
    const sim = createSimulatedMaschine({ answersHello: false });
    const video = await connect(sim);
    expect(sim.hellos()).toBe(1);
    await video.tick(MASCHINE_HELLO_EVERY_MS);
    expect(sim.hellos()).toBe(2);
    await video.tick(MASCHINE_HELLO_TIMEOUT_MS);
    expect(maschineLinkStatus()).toBe('no-answer');
    // In steps: one long gap would read as the laptop having slept.
    for (let t = 0; t < MASCHINE_HELLO_QUICK_MS; t += MASCHINE_HELLO_EVERY_MS) await video.tick(MASCHINE_HELLO_EVERY_MS);
    const slow = sim.hellos();
    for (let t = 0; t < MASCHINE_HELLO_SLOW_EVERY_MS; t += MASCHINE_HELLO_EVERY_MS) await video.tick(MASCHINE_HELLO_EVERY_MS);
    expect(sim.hellos()).toBe(slow + 1); // one in five now
    sim.startDaemon({ announces: false });
    await video.tick(MASCHINE_HELLO_SLOW_EVERY_MS);
    expect(maschineLinkStatus()).toBe('ready');
    const done = sim.hellos();
    await video.tick(MASCHINE_HELLO_SLOW_EVERY_MS);
    expect(sim.hellos()).toBe(done);
  });

  it('a daemon that restarts is found by its socket coming back, and the place is kept', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    goElsewhere(sim);
    sim.stopDaemon();
    await flush();
    expect(maschineVideoTransport()).toBe('sysex');
    await video.tick(2000); // tries, refused
    sim.startDaemon({ announces: false });
    expect(sim.slots.size + sim.screens.size).toBe(0);
    await video.tick(5000);
    expect(maschineLinkStatus()).toBe('ready');
    expect(maschineVideoTransport()).toBe('websocket');
    expect(sim.screens.size).toBe(2);
    expect(maschineModeLine()).toBe(ELSEWHERE);
  });

  it('a daemon that says it started is repainted at once, with no socket, no video and no HELLO from here', async () => {
    const sim = createSimulatedMaschine({ socketOpens: false });
    const video = await connect(sim);
    goElsewhere(sim);
    await video.tick();
    const lit = Uint8Array.from(sim.leds);
    const hellos = sim.hellos();
    expect(lit.some((b) => b !== 0)).toBe(true);
    sim.stopDaemon();
    await video.tick(1000);
    expect(maschineLinkStatus(), 'nothing gives the restart away').toBe('ready');
    sim.startDaemon();
    expect(sim.screens.size).toBe(2);
    expect(Uint8Array.from(sim.leds)).toEqual(lit);
    expect(maschineLinkStatus()).toBe('ready');
    expect(maschineModeLine()).toBe(ELSEWHERE);
    await video.tick(1000);
    expect(sim.hellos(), 'an announcement is not answered with a HELLO').toBe(hellos);
  });

  it('a HELLO that leaves the lights on ends with every light right, the dark ones too', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    await video.tick();
    const want = Uint8Array.from(sim.leds);
    expect(want.some((b) => b === 0)).toBe(true);
    sim.unplug();
    sim.leds.fill(maschineLedByte(MaschineColour.White, MaschineLedState.Bright)); // left over from before
    sim.plugIn();
    await video.tick();
    expect(Uint8Array.from(sim.leds)).toEqual(want);
  });

  it('with no socket, frames nothing answers bring a HELLO', async () => {
    const sim = createSimulatedMaschine({ socketOpens: false });
    const video = await connect(sim);
    videoMode(sim);
    await video.frame(1000);
    sim.stopDaemon();
    for (let i = 0; i < 14; i++) await video.frame(MASCHINE_VIDEO.ackTimeoutMs);
    await video.tick();
    expect(maschineLinkStatus()).toBe('connecting');
    sim.startDaemon({ announces: false });
    await video.tick(MASCHINE_HELLO_EVERY_MS);
    expect(maschineLinkStatus()).toBe('ready');
    expect(maschineModeLine()).toMatch(/^Video/);
  });

  it('after a sleep it opens a new socket and says HELLO; a short gap does neither', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    goElsewhere(sim);
    await video.tick();
    const [hellos, sockets] = [sim.hellos(), sim.socketsOpened()];
    video.sleep(2000);
    await video.tick();
    expect([sim.hellos(), sim.socketsOpened()]).toEqual([hellos, sockets]);
    video.sleep(3_600_000);
    await video.tick();
    await video.tick();
    expect([sim.hellos(), sim.socketsOpened()]).toEqual([hellos + 1, sockets + 1]);
    expect(sim.openSockets()).toBe(1);
    expect(maschineModeLine()).toBe(ELSEWHERE);
  });
});

describe('slow screens (usability item 24)', () => {
  it('tries the socket again by itself, waiting longer each time, and upgrades when it opens', async () => {
    const sim = createSimulatedMaschine({ socketOpens: false });
    const video = await connect(sim);
    expect(sim.socketsOpened()).toBe(1);
    await video.tick(1000);
    expect(sim.socketsOpened()).toBe(1);
    await video.tick(1000);
    expect(sim.socketsOpened()).toBe(2);
    await video.tick(2000);
    expect(sim.socketsOpened()).toBe(2);
    sim.setSocketOpens(true);
    await video.tick(2000);
    expect(maschineVideoTransport()).toBe('websocket');
    expect(maschineConnectButtonWords()).toMatchObject({ label: 'Connected', tone: 'ok' });
  });

  it('never opens it in the background when the browser would ask; a press does', async () => {
    const sim = createSimulatedMaschine({ socketOpens: false });
    const video = await connect(sim);
    video.wouldPrompt(true);
    sim.setSocketOpens(true);
    await video.tick(60_000 - 1);
    await video.tick(60_000);
    expect(sim.socketsOpened()).toBe(1);
    maschineConnect(MID, undefined, { tick: false });
    await flush();
    expect(sim.socketsOpened()).toBe(2);
    expect(maschineVideoTransport()).toBe('websocket');
    // It has opened once, so there is nothing left to ask: a replug gets it back.
    sim.unplug();
    sim.plugIn();
    await video.tick();
    expect(maschineVideoTransport()).toBe('websocket');
  });

  it('gives up on a socket that takes nothing and opens another', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    sim.jamSockets();
    await video.tick();
    await video.tick(3000);
    expect(maschineVideoTransport()).toBe('sysex');
    await video.tick(2000);
    expect(maschineVideoTransport()).toBe('websocket');
  });

  it('counts the frames the device showed, and says nothing without video', async () => {
    const sim = createSimulatedMaschine();
    const video = await connect(sim);
    await video.tick(1000);
    expect(maschineFrameRate()).toBeNull();
    videoMode(sim);
    await video.tick(1000);
    for (let i = 0; i < 10; i++) await video.frame(100);
    await video.tick(0);
    expect(maschineFrameRate()).toBe(10);
    sim.unplug();
    expect(maschineFrameRate()).toBeNull();
  });

  it('gives the reason that fits the browser', () => {
    const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
    expect(maschineBrowser(UA)).toBe('chrome');
    expect(maschineBrowser(`${UA} Edg/147.0.0.0`)).toBe('edge-mac');
    expect(maschineBrowser(`${UA.replace('Macintosh; Intel Mac OS X 10_15_7', 'Windows NT 10.0')} Edg/147.0.0.0`)).toBe('other');
    expect(maschineBrowser(`${UA} OPR/120.0.0.0`)).toBe('other');
    const note = (browser: 'chrome' | 'edge-mac' | 'other') =>
      maschineConnectWords('ready', 'sysex', { browser, deviceVersion: 2 }).note!;
    expect(note('chrome')).toMatch(/local network access/);
    expect(note('edge-mac')).toMatch(/Edge on a Mac/);
    expect(note('other')).not.toMatch(/Chrome|Edge/);
  });
});

describe('connecting says what went wrong (usability item 25)', () => {
  it('a prompt the browser held back ends in words, a press starts again, and a late yes still connects', async () => {
    const sim = createSimulatedMaschine();
    const asks: Array<(l: MaschineLink) => void> = [];
    let answer: Awaited<ReturnType<MaschineLinkSeam['open']>> = 'no-prompt';
    const seam: MaschineLinkSeam = {
      midiAvailable: () => true,
      open: async (late) => {
        asks.push(late);
        return answer;
      },
    };
    const video = fakeVideo(sim);
    const opts = { tick: false, video: video.seam };
    maschineConnect(MID, seam, opts);
    await flush();
    expect(maschineConnectButtonWords()).toMatchObject({ label: 'Allow MIDI first', tone: 'warn' });
    answer = 'no-midi-access';
    maschineConnect(MID, seam, opts);
    expect(maschineLinkStatus()).toBe('connecting');
    // A second press while the first is still waiting is not ignored.
    maschineConnect(MID, seam, opts);
    expect(asks).toHaveLength(3);
    await flush();
    expect(maschineConnectButtonWords()).toMatchObject({ label: 'MIDI not allowed', tone: 'warn' });

    // The answer to an attempt since replaced is dropped; the last one counts.
    const plugged = { value: true, closed: 0, sent: 0 };
    const link: MaschineLink = {
      plugged: () => plugged.value,
      send: () => plugged.sent++,
      listen: () => {},
      onPlug: () => {},
      close: () => plugged.closed++,
    };
    asks[0]!(link);
    expect(plugged).toMatchObject({ closed: 1, sent: 0 });
    asks[2]!(link);
    expect(maschineLinkStatus()).toBe('connecting');
    expect(plugged.sent).toBe(1);
  });

  it('does not connect by itself in a tab that never was connected', async () => {
    const sim = createSimulatedMaschine();
    __test_setMaschineAccess(sim.access);
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    let state = 'granted';
    vi.stubGlobal('navigator', { permissions: { query: async () => ({ state }) } });
    try {
      const resume = () => maschineResumeAfterReload({ tick: false, video: fakeVideo(sim).seam });
      expect(await resume()).toBe(false);
      await connect(sim);
      const kept = new Map(store);
      expect(kept.size).toBe(1);
      maschineDisconnect(); // a press: not to come back
      expect(await resume()).toBe(false);

      // A reload: the page starts over and the tab's storage is still there.
      kept.forEach((v, k) => store.set(k, v));
      state = 'prompt';
      expect(await resume()).toBe(false);
      state = 'granted';
      expect(await resume()).toBe(true);
      await flush();
      expect(maschineLinkStatus()).toBe('ready');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

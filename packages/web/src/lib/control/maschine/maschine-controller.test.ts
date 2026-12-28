// The session, driven end to end against a SIMULATED DEVICE that speaks the
// real wire protocol: it decodes the frames the controller sends with the
// protocol's own decoders and answers HELLO the way the firmware does. The
// rack is a plain MaschineWorld; what each mode does is maschine-modes.test.ts.

import { describe, expect, it } from 'vitest';
import type { ClipPadState } from '$lib/audio/modules/clip-types';
import type { ParamDef } from '$lib/graph/types';
import {
  MASCHINE_LED_COUNT,
  MASCHINE_LED_PAD,
  MASCHINE_PROTOCOL_VERSION,
  MaschineButton,
  MaschineCmd,
  MaschineLed,
  MaschineScreenMode,
  decodeMaschineSysex,
  frameButton,
  frameEncoderTurn,
  frameFrameAck,
  frameMaschineSysex,
  framePad,
} from './maschine-protocol';
import {
  MASCHINE_LIVE_HOLD_MS,
  MaschineController,
  type MaschineRackAction,
  type MaschineSessionStatus,
} from './maschine-controller';
import type { MaschineLaneWorld, MaschineWorld } from './maschine-modes';
import type { ResolvedMaschineSlot } from './maschine-surface';

const cutoff: ParamDef = {
  id: 'cutoff',
  label: 'Cutoff',
  defaultValue: 0.5,
  min: 0,
  max: 1,
  curve: 'linear',
};

/** What the firmware would be showing, rebuilt from the frames it received. */
class SimulatedMaschine {
  slots = new Map<number, { label?: string; position?: number; text?: string }>();
  screens = new Map<number, { mode: number; title: string }>();
  accents = new Map<number, number[]>();
  overlays = new Map<number, string>();
  leds = new Uint8Array(MASCHINE_LED_COUNT);
  ledMessages = 0;
  hellos = 0;
  received = 0;
  version = MASCHINE_PROTOCOL_VERSION;
  controller!: MaschineController;

  receive(frame: Uint8Array): void {
    this.received++;
    const msg = decodeMaschineSysex(frame);
    if (!msg) throw new Error('device received an undecodable frame');
    switch (msg.cmd) {
      case 'hello':
        this.hellos++;
        this.leds.fill(0);
        this.controller.onMessage(frameMaschineSysex(MaschineCmd.HelloReply, [this.version]));
        break;
      case 'slotLegend':
        this.slots.set(msg.slot, { ...this.slots.get(msg.slot), label: msg.label });
        break;
      case 'slotValue':
        this.slots.set(msg.slot, { ...this.slots.get(msg.slot), position: msg.position, text: msg.text });
        break;
      case 'slotClear':
        this.slots.delete(msg.slot);
        break;
      case 'screenMode':
        this.screens.set(msg.screen, { mode: msg.mode, title: msg.title });
        break;
      case 'screenAccent':
        this.accents.set(msg.screen, msg.rgb);
        break;
      case 'overlay':
        this.overlays.set(msg.screen, msg.text);
        break;
      case 'leds':
        this.ledMessages++;
        msg.bytes.forEach((b, i) => {
          if (msg.first + i < MASCHINE_LED_COUNT) this.leds[msg.first + i] = b;
        });
        break;
    }
  }

  turn(slot: number, detents: number): void {
    this.controller.onMessage(frameEncoderTurn(slot, detents));
  }

  press(id: number): void {
    this.controller.onMessage(frameButton(id, true));
    this.controller.onMessage(frameButton(id, false));
  }
}

function lane(over: Partial<MaschineLaneWorld> = {}): MaschineLaneWorld {
  return {
    colorHex: '#ff2020',
    modules: [],
    clips: new Array<ClipPadState>(16).fill('empty'),
    playing: null,
    queued: null,
    mono: false,
    keyRoot: 0,
    keyScale: [],
    step: null,
    ...over,
  };
}

/** Lane 1 holds a filter whose third control is its cutoff, so knob 3 turns it. */
function rackWorld(): MaschineWorld {
  const lanes = Array.from({ length: 8 }, () => lane());
  lanes[0] = lane({
    modules: [{ id: 'flt', title: 'FILTER', controls: [{ paramId: 'a' }, { paramId: 'b' }, { paramId: 'cutoff' }], picture: false }],
  });
  return {
    lanes,
    scenes: new Array(16).fill(false),
    scenePlaying: null,
    sceneQueued: null,
    looks: new Array(16).fill(false),
    lookPlaying: null,
    lookQueued: null,
    videoModules: [{ id: 'rec-1', title: 'RECORDERBOX', controls: [{ paramId: 'cutoff' }], picture: true }],
    running: false,
  };
}

function rig(world: MaschineWorld = rackWorld()) {
  const device = new SimulatedMaschine();
  const store: Record<string, number> = {};
  const delivered: Array<{ key: string; value: number }> = [];
  const acted: MaschineRackAction[] = [];
  const statuses: MaschineSessionStatus[] = [];
  const acks: Array<{ screen: number; seq: number; result: number }> = [];
  const state = { world, clock: 0, storeLags: false };
  const controller = new MaschineController({
    world: () => state.world,
    resolveSlot: (moduleId, paramId): ResolvedMaschineSlot | null =>
      paramId === 'cutoff'
        ? { moduleId, paramId, def: cutoff, value: store[`${moduleId}:${paramId}`] ?? cutoff.defaultValue, colorHex: '#00ff00' }
        : null,
    deliver: (moduleId, paramId, value) => {
      delivered.push({ key: `${moduleId}:${paramId}`, value });
      if (!state.storeLags) store[`${moduleId}:${paramId}`] = value;
    },
    act: (a) => {
      acted.push(a);
    },
    send: (frame) => device.receive(frame),
    now: () => state.clock,
    onStatus: (s) => statuses.push(s),
    onFrameAck: (screen, seq, result) => acks.push({ screen, seq, result }),
  });
  device.controller = controller;
  return { device, controller, store, delivered, acted, statuses, state, acks };
}

describe('MaschineController — handshake', () => {
  it('sends nothing but HELLO until the device answers', () => {
    const { device, controller } = rig();
    device.version = MASCHINE_PROTOCOL_VERSION; // answers immediately
    controller.start();
    expect(device.hellos).toBe(1);
    expect(controller.sessionStatus).toBe('ready');
  });

  it('refuses a device on another protocol version and never drives it', () => {
    const { device, controller, statuses } = rig();
    device.version = MASCHINE_PROTOCOL_VERSION + 1;
    controller.start();
    expect(controller.sessionStatus).toBe('version-mismatch');
    expect(statuses).toEqual(['handshaking', 'version-mismatch']);
    expect(device.received).toBe(1); // the hello, and nothing after it
    expect(controller.refresh()).toBe(0);
    device.turn(2, 1);
    expect(device.slots.size).toBe(0);
  });

  it('ignores turns, buttons and pads before the handshake completes', () => {
    const { controller, delivered, acted } = rig();
    controller.onMessage(frameEncoderTurn(2, 1));
    controller.onMessage(frameButton(MaschineButton.PLAY, true));
    controller.onMessage(framePad(0, true, 100));
    expect(delivered).toEqual([]);
    expect(acted).toEqual([]);
  });

  it('paints the device as soon as it is ready: lane 1, its module, its knobs and the lights', () => {
    const { device, controller } = rig();
    controller.start();
    expect(device.slots.get(2)?.label).toBe('Cutoff');
    expect(device.slots.get(2)?.text).toBe('0.50');
    expect(device.screens.get(0)).toEqual({ mode: MaschineScreenMode.Legends, title: 'LANE 1 FILTER' });
    expect(device.screens.get(1)).toEqual({ mode: MaschineScreenMode.Legends, title: 'LANE 1' });
    expect(device.accents.get(0)).toEqual([255, 32, 32]);
    expect(device.leds[MaschineLed.CHANNEL]).not.toBe(0);
    expect(device.leds[MaschineLed.BUTTON_1]).not.toBe(0);
    expect(controller.line).toBe('Play · Pad · Lane 1');
  });

  it('streams the video module the modes put on a screen', () => {
    const { device, controller } = rig();
    controller.start();
    device.press(MaschineButton.CHANNEL);
    expect(device.screens.get(0)).toEqual({ mode: MaschineScreenMode.Picture, title: 'RECORDERBOX' });
    expect(device.screens.get(1)?.mode).toBe(MaschineScreenMode.Legends8);
    expect(controller.screenStates[0].sourceId).toBe('rec-1');
    expect(device.overlays.get(0)).toBe('Video');
  });

  it('repaints from scratch when the firmware restarts and says hello again', () => {
    const { device, controller } = rig();
    controller.start();
    device.slots.clear(); // the firmware lost its state
    controller.onMessage(frameMaschineSysex(MaschineCmd.HelloReply, [MASCHINE_PROTOCOL_VERSION]));
    expect(device.slots.get(2)?.label).toBe('Cutoff');
  });

  it('forgets the device on stop', () => {
    const { controller } = rig();
    controller.start();
    controller.stop();
    expect(controller.sessionStatus).toBe('idle');
    expect(controller.screenStates).toEqual([]);
    expect(controller.refresh()).toBe(0);
  });
});

describe('MaschineController — knobs', () => {
  it('writes the control under the knob and shows the new value on the device', () => {
    const { device, controller, delivered, store } = rig();
    controller.start();
    const before = device.slots.get(2)!.position!;
    device.turn(2, 1);
    expect(delivered).toHaveLength(1);
    expect(delivered[0].key).toBe('flt:cutoff');
    expect(store['flt:cutoff']).toBeGreaterThan(0.5);
    expect(device.slots.get(2)!.position!).toBeGreaterThan(before);
  });

  it('turns the other way', () => {
    const { device, controller, store } = rig();
    controller.start();
    device.turn(2, -2);
    expect(store['flt:cutoff']).toBeLessThan(0.5);
  });

  it('does nothing for a knob with nothing under it', () => {
    const { device, controller, delivered } = rig();
    controller.start();
    device.turn(0, 1);
    expect(delivered).toEqual([]);
  });

  it('does not write at an end stop', () => {
    const { device, controller, delivered, store } = rig();
    store['flt:cutoff'] = 1;
    controller.start();
    device.turn(2, 1);
    expect(delivered).toEqual([]);
  });

  it('keeps stepping from its own last value while the store lags', () => {
    const { device, controller, delivered, state } = rig();
    state.storeLags = true; // deliveries are coalesced; the store still reads 0.5
    controller.start();
    device.turn(2, 1);
    device.turn(2, 1);
    device.turn(2, 1);
    expect(delivered).toHaveLength(3);
    expect(delivered[1].value).toBeGreaterThan(delivered[0].value);
    expect(delivered[2].value).toBeGreaterThan(delivered[1].value);
  });

  it('returns to the store value once the hold window passes', () => {
    const { device, controller, state, store } = rig();
    state.storeLags = true;
    controller.start();
    device.turn(2, 4);
    const held = device.slots.get(2)!.position!;
    // Something else moved the param while the hold was live.
    store['flt:cutoff'] = 0;
    controller.refresh();
    expect(device.slots.get(2)!.position).toBe(held);
    state.clock += MASCHINE_LIVE_HOLD_MS;
    controller.refresh();
    expect(device.slots.get(2)!.position).toBe(0);
  });
});

describe('MaschineController — following the rack', () => {
  it('reflects a value changed elsewhere', () => {
    const { device, controller, store } = rig();
    controller.start();
    store['flt:cutoff'] = 1;
    expect(controller.refresh()).toBe(1);
    expect(device.slots.get(2)?.text).toBe('1.00');
  });

  it('follows the lane: a module moving out empties the screen and its knobs', () => {
    const { device, controller, state } = rig();
    controller.start();
    const next = rackWorld();
    (next.lanes as MaschineLaneWorld[])[0] = lane();
    state.world = next;
    controller.refresh();
    expect(device.slots.has(2)).toBe(false);
    expect(device.screens.get(0)?.title).toBe('LANE 1');
  });

  it('clears the overlay after two seconds', () => {
    const { device, controller, state } = rig();
    controller.start();
    device.press(MaschineButton.KEYBOARD);
    expect(device.overlays.get(0)).toBe('Keyboard');
    state.clock += 2000;
    controller.refresh();
    expect(device.overlays.get(0)).toBe('');
  });

  it('sends nothing on an idle tick', () => {
    const { device, controller } = rig();
    controller.start();
    const before = device.received;
    controller.refresh();
    controller.refresh();
    expect(device.received).toBe(before);
  });
});

describe('MaschineController — buttons, pads and lights', () => {
  it('hands the rack actions over and relights the pads', () => {
    const w = rackWorld();
    const clips = new Array<ClipPadState>(16).fill('empty');
    clips[3] = 'loaded';
    (w.lanes as MaschineLaneWorld[])[0] = { ...w.lanes[0], clips };
    const { device, controller, acted } = rig(w);
    controller.start();
    expect(device.leds[MASCHINE_LED_PAD + 3]).not.toBe(0);
    expect(device.leds[MASCHINE_LED_PAD + 2]).toBe(0);
    controller.onMessage(framePad(3, true, 90));
    expect(acted).toEqual([{ kind: 'queueLane', lane: 0, slot: 3, immediate: false }]);
    device.press(MaschineButton.PLAY);
    expect(acted.at(-1)).toEqual({ kind: 'transport', running: true });
  });

  it('sends only the LEDs that changed', () => {
    const { device, controller } = rig();
    controller.start();
    const before = device.ledMessages;
    device.press(MaschineButton.KEYBOARD);
    expect(device.ledMessages - before).toBeGreaterThan(0);
    const after = device.ledMessages;
    controller.refresh();
    expect(device.ledMessages).toBe(after);
  });

  it('lets go of held notes when it stops and when the device says hello again', () => {
    const { controller, acted } = rig();
    controller.start();
    controller.onMessage(frameButton(MaschineButton.KEYBOARD, true));
    controller.onMessage(framePad(12, true, 100));
    controller.onMessage(frameMaschineSysex(MaschineCmd.HelloReply, [MASCHINE_PROTOCOL_VERSION]));
    expect(acted.filter((a) => a.kind === 'note' && !a.on)).toHaveLength(1);
    controller.onMessage(framePad(13, true, 100));
    controller.stop();
    expect(acted.filter((a) => a.kind === 'note' && !a.on)).toHaveLength(2);
  });
});

describe('MaschineController — the same place after a lost device', () => {
  it('stop and start keep the mode, the lane and the view, and repaint', () => {
    const { device, controller } = rig();
    controller.start();
    device.press(MaschineButton.BUTTON_2);
    device.press(MaschineButton.KEYBOARD);
    controller.stop();
    expect(controller.line).toBe('');
    device.screens.clear();
    controller.start();
    expect(controller.line).toBe('Play · Keyboard · Lane 2');
    expect(device.screens.get(1)).toBeDefined();
  });

  it('a step held when the cable went is let go without taking its note out, and IDEAS does not keep the help up', () => {
    const w = rackWorld();
    const step = { slot: 0, length: 16, notes: [{ step: 0, midi: 60, chance: 100, every: 1, velocity: 100, length: 1 }], playhead: null };
    (w.lanes as MaschineLaneWorld[])[0] = lane({ step } as unknown as Partial<MaschineLaneWorld>);
    const { device, controller, acted, state } = rig(w);
    controller.start();
    device.press(MaschineButton.STEP);
    const removals = () => acted.filter((a) => a.kind === 'toggleStep').length;
    controller.onMessage(framePad(0, true, 100));
    controller.onMessage(framePad(0, false));
    expect(removals(), 'an ordinary tap does take the note out').toBe(1);
    controller.onMessage(framePad(0, true, 100));
    expect(controller.modes.heldPads()).toEqual([0]);
    acted.length = 0;
    controller.stop();
    expect(controller.modes.heldPads()).toEqual([]);
    expect(removals()).toBe(0);

    controller.start();
    controller.onMessage(frameButton(MaschineButton.IDEAS, true));
    expect(controller.modes.helpUp).toBe(true);
    state.clock += 10;
    controller.stop();
    expect(controller.modes.helpUp).toBe(false);
  });
});

describe('MaschineController — frame acks', () => {
  it('hands a frame ack to the pump once the device is ready, and not before', () => {
    const r = rig();
    r.device.version = MASCHINE_PROTOCOL_VERSION + 1;
    r.controller.start();
    r.controller.onMessage(frameFrameAck(0, 3, 0));
    expect(r.acks).toEqual([]);

    const ready = rig();
    ready.controller.start();
    ready.controller.onMessage(frameFrameAck(1, 7, 1));
    expect(ready.acks).toEqual([{ screen: 1, seq: 7, result: 1 }]);
    expect(ready.delivered).toEqual([]);
  });
});

describe('MaschineController — fine turns and the tick (review, 2026-12-24)', () => {
  it('SHIFT + a knob turns it finely: a smaller step than without', () => {
    const coarse = rig();
    coarse.controller.start();
    coarse.device.turn(2, 1);
    const fine = rig();
    fine.controller.start();
    fine.controller.onMessage(frameButton(MaschineButton.SHIFT, true));
    fine.device.turn(2, 1);
    fine.controller.onMessage(frameButton(MaschineButton.SHIFT, false));
    const step = (r: ReturnType<typeof rig>) => r.store['flt:cutoff']! - cutoff.defaultValue;
    expect(step(fine)).toBeGreaterThan(0);
    expect(step(fine)).toBeLessThan(step(coarse));
  });

  it('a refresh hands NOTE REPEAT’s hits to the rack, on the clock it is given', () => {
    const r = rig({ ...rackWorld(), bpm: 120 });
    r.controller.start();
    r.device.press(MaschineButton.KEYBOARD);
    r.controller.onMessage(frameButton(MaschineButton.NOTE_REPEAT, true));
    r.controller.onMessage(framePad(12, true, 80));
    r.acted.length = 0;
    r.state.clock = 125; // a 1/16 at 120 bpm
    r.controller.refresh();
    expect(r.acted).toEqual([
      { kind: 'note', lane: 0, midi: 60, velocity: 0, on: false },
      { kind: 'note', lane: 0, midi: 60, velocity: 80, on: true },
    ]);
    r.acted.length = 0;
    r.controller.onMessage(framePad(12, false, 0));
    r.controller.onMessage(frameButton(MaschineButton.NOTE_REPEAT, false));
    r.state.clock = 1000;
    r.controller.refresh();
    expect(r.acted).toEqual([{ kind: 'note', lane: 0, midi: 60, velocity: 0, on: false }]);
  });
});

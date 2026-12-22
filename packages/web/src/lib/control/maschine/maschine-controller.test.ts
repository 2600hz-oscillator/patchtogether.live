// The session, driven end to end against a SIMULATED DEVICE that speaks the
// real wire protocol: it decodes the frames the controller sends with the
// protocol's own decoders and answers HELLO the way the firmware does.

import { describe, expect, it } from 'vitest';
import type { ParamDef } from '$lib/graph/types';
import type { MaschineControlData } from '$lib/graph/maschine-control';
import {
  MASCHINE_ENCODER_CC_BASE,
  MASCHINE_PROTOCOL_VERSION,
  MaschineCmd,
  MaschineScreenMode,
  decodeMaschineSysex,
  frameFrameAck,
  frameMaschineSysex,
} from './maschine-protocol';
import {
  MASCHINE_LIVE_HOLD_MS,
  MaschineController,
  type MaschineSessionStatus,
} from './maschine-controller';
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
        this.controller.onMessage(frameMaschineSysex(MaschineCmd.HelloReply, [this.version]));
        break;
      case 'slotLegend':
        this.slots.set(msg.slot, { ...this.slots.get(msg.slot), label: msg.label });
        break;
      case 'slotValue':
        this.slots.set(msg.slot, {
          ...this.slots.get(msg.slot),
          position: msg.position,
          text: msg.text,
        });
        break;
      case 'slotClear':
        this.slots.delete(msg.slot);
        break;
      case 'screenMode':
        this.screens.set(msg.screen, { mode: msg.mode, title: msg.title });
        break;
    }
  }

  turn(slot: number, detents: number): void {
    const v = detents > 0 ? detents : 128 + detents;
    this.controller.onMessage([0xb0, MASCHINE_ENCODER_CC_BASE + slot, v]);
  }
}

function rig(initial: MaschineControlData | null = {}) {
  const device = new SimulatedMaschine();
  const store: Record<string, number> = {};
  const delivered: Array<{ key: string; value: number }> = [];
  const statuses: MaschineSessionStatus[] = [];
  const acks: Array<{ screen: number; seq: number; result: number }> = [];
  const state = { data: initial, clock: 0, storeLags: false };
  const controller = new MaschineController({
    data: () => state.data,
    resolveSlot: (moduleId, paramId): ResolvedMaschineSlot | null =>
      paramId === 'cutoff'
        ? {
            moduleId,
            paramId,
            def: cutoff,
            value: store[`${moduleId}:${paramId}`] ?? cutoff.defaultValue,
            colorHex: '#00ff00',
          }
        : null,
    resolveScreenTitle: (id) => (id === 'rec-1' ? 'RECORDERBOX' : null),
    deliver: (moduleId, paramId, value) => {
      delivered.push({ key: `${moduleId}:${paramId}`, value });
      if (!state.storeLags) store[`${moduleId}:${paramId}`] = value;
    },
    send: (frame) => device.receive(frame),
    now: () => state.clock,
    onStatus: (s) => statuses.push(s),
    onFrameAck: (screen, seq, result) => acks.push({ screen, seq, result }),
  });
  device.controller = controller;
  return { device, controller, store, delivered, statuses, state, acks };
}

const bound: MaschineControlData = { slots: { '2': { moduleId: 'flt', paramId: 'cutoff' } } };

describe('MaschineController — handshake', () => {
  it('sends nothing but HELLO until the device answers', () => {
    const { device, controller } = rig(bound);
    device.version = MASCHINE_PROTOCOL_VERSION; // answers immediately
    controller.start();
    expect(device.hellos).toBe(1);
    expect(controller.sessionStatus).toBe('ready');
  });

  it('refuses a device on another protocol version and never drives it', () => {
    const { device, controller, statuses } = rig(bound);
    device.version = MASCHINE_PROTOCOL_VERSION + 1;
    controller.start();
    expect(controller.sessionStatus).toBe('version-mismatch');
    expect(statuses).toEqual(['handshaking', 'version-mismatch']);
    expect(device.received).toBe(1); // the hello, and nothing after it
    expect(controller.refresh()).toBe(0);
    device.turn(2, 1);
    expect(device.slots.size).toBe(0);
  });

  it('ignores encoder turns before the handshake completes', () => {
    const { controller, delivered } = rig(bound);
    controller.onMessage([0xb0, MASCHINE_ENCODER_CC_BASE + 2, 1]);
    expect(delivered).toEqual([]);
  });

  it('paints the device as soon as it is ready', () => {
    const { device, controller } = rig({
      ...bound,
      screens: { '1': { moduleId: 'rec-1' } },
    });
    controller.start();
    expect(device.slots.get(2)?.label).toBe('Cutoff');
    expect(device.slots.get(2)?.text).toBe('0.50');
    expect(device.screens.get(0)?.mode).toBe(MaschineScreenMode.Legends);
    expect(device.screens.get(1)).toEqual({ mode: MaschineScreenMode.Video, title: 'RECORDERBOX' });
    expect(controller.screenStates[1].sourceId).toBe('rec-1');
  });

  it('repaints from scratch when the firmware restarts and says hello again', () => {
    const { device, controller } = rig(bound);
    controller.start();
    device.slots.clear(); // the firmware lost its state
    controller.onMessage(frameMaschineSysex(MaschineCmd.HelloReply, [MASCHINE_PROTOCOL_VERSION]));
    expect(device.slots.get(2)?.label).toBe('Cutoff');
  });

  it('forgets the device on stop', () => {
    const { controller } = rig(bound);
    controller.start();
    controller.stop();
    expect(controller.sessionStatus).toBe('idle');
    expect(controller.screenStates).toEqual([]);
    expect(controller.refresh()).toBe(0);
  });
});

describe('MaschineController — encoders', () => {
  it('writes the bound param and shows the new value on the device', () => {
    const { device, controller, delivered, store } = rig(bound);
    controller.start();
    const before = device.slots.get(2)!.position!;
    device.turn(2, 1);
    expect(delivered).toHaveLength(1);
    expect(delivered[0].key).toBe('flt:cutoff');
    expect(store['flt:cutoff']).toBeGreaterThan(0.5);
    expect(device.slots.get(2)!.position!).toBeGreaterThan(before);
  });

  it('turns the other way', () => {
    const { device, controller, store } = rig(bound);
    controller.start();
    device.turn(2, -2);
    expect(store['flt:cutoff']).toBeLessThan(0.5);
  });

  it('does nothing for an unbound encoder', () => {
    const { device, controller, delivered } = rig(bound);
    controller.start();
    device.turn(0, 1);
    expect(delivered).toEqual([]);
  });

  it('does not write at an end stop', () => {
    const { device, controller, delivered, store } = rig(bound);
    store['flt:cutoff'] = 1;
    controller.start();
    device.turn(2, 1);
    expect(delivered).toEqual([]);
  });

  it('keeps stepping from its own last value while the store lags', () => {
    const { device, controller, delivered, state } = rig(bound);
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
    const { device, controller, state, store } = rig(bound);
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
    const { device, controller, store } = rig(bound);
    controller.start();
    store['flt:cutoff'] = 1;
    expect(controller.refresh()).toBe(1);
    expect(device.slots.get(2)?.text).toBe('1.00');
  });

  it('reflects a new assignment and a removed one', () => {
    const { device, controller, state } = rig(bound);
    controller.start();
    state.data = { slots: { '6': { moduleId: 'flt', paramId: 'cutoff' } } };
    controller.refresh();
    expect(device.slots.has(2)).toBe(false);
    expect(device.slots.get(6)?.label).toBe('Cutoff');
  });

  it('switches a screen to video when a source is assigned, and back', () => {
    const { device, controller, state } = rig(bound);
    controller.start();
    state.data = { ...bound, screens: { '0': { moduleId: 'rec-1' } } };
    controller.refresh();
    expect(device.screens.get(0)?.mode).toBe(MaschineScreenMode.Video);
    state.data = bound;
    controller.refresh();
    expect(device.screens.get(0)?.mode).toBe(MaschineScreenMode.Legends);
    expect(controller.screenStates[0].sourceId).toBeNull();
  });

  it('clears the device when the maschineControl node is deleted', () => {
    const { device, controller, state } = rig(bound);
    controller.start();
    state.data = null;
    controller.refresh();
    expect(device.slots.size).toBe(0);
  });

  it('sends nothing on an idle tick', () => {
    const { device, controller } = rig(bound);
    controller.start();
    const before = device.received;
    controller.refresh();
    controller.refresh();
    expect(device.received).toBe(before);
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

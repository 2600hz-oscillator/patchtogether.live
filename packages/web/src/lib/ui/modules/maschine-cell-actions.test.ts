// The CONNECT gesture against the REAL patch store and module registry, with a
// simulated device behind a fake MIDI access. Nothing above the MIDI ports is
// faked: the handshake, encoder routing, graph delivery and feedback are the
// shipping code.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '$lib/audio/modules';
import '$lib/video/modules';
import { patch } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import type { MidiFullAccessLike } from '$lib/electra/broker';
import type { MidiEventLike, MidiInputLike } from '$lib/audio/modules/midi-cv-buddy';
import type { MidiOutputLike } from '$lib/audio/modules/midi-out-buddy';
import { getModuleDef } from '$lib/audio/module-registry';
import { flushGraphCcCommits } from '$lib/midi/graph-param-dispatch';
import {
  MASCHINE_CONTROL_TYPE,
  assignEncoder,
  assignScreen,
} from '$lib/graph/maschine-control';
import {
  MASCHINE_ENCODER_CC_BASE,
  MASCHINE_PORT_NAME,
  MASCHINE_PROTOCOL_VERSION,
  MaschineCmd,
  MaschineScreenMode,
  decodeMaschineSysex,
  frameMaschineSysex,
} from '$lib/control/maschine/maschine-protocol';
import { auditionLog, __resetAuditionLedger } from './audition-ledger';
import {
  __resetMaschineLink,
  __test_setMaschineAccess,
  isMaschinePortName,
  maschineConnect,
  maschineDisconnect,
  maschineLinkStatus,
  maschineRefresh,
  maschineScreenSources,
  maschineScreenTitle,
  selectMaschinePorts,
  type MaschineLinkSeam,
} from './maschine-cell-actions';

const MID = 'maschine-action-test';
const SRC = 'maschine-action-src';
const VID = 'maschine-action-video';
const SRC_TYPE = 'adsr';
const SRC_PARAM = 'attack';
const VIDEO_TYPE = 'recorderbox';

/** A device on a fake MIDI bus: decodes what the app sends with the protocol's
 *  own decoder and answers HELLO like the firmware. */
function simulatedBus(opts: { portName?: string; version?: number } = {}) {
  const name = opts.portName ?? `${MASCHINE_PORT_NAME} MIDI 1`;
  const slots = new Map<number, { label?: string; text?: string; position?: number }>();
  const screens = new Map<number, { mode: number; title: string }>();
  const input: MidiInputLike = { id: 'in', name, state: 'connected', onmidimessage: null };
  const toApp = (bytes: number[] | Uint8Array) => {
    const ev: MidiEventLike = { data: Uint8Array.from(bytes), timeStamp: 0 };
    input.onmidimessage?.(ev);
  };
  const output: MidiOutputLike = {
    id: 'out',
    name,
    state: 'connected',
    send(data) {
      const msg = decodeMaschineSysex(Uint8Array.from(data));
      if (!msg) throw new Error('device received an undecodable frame');
      if (msg.cmd === 'hello') {
        toApp(frameMaschineSysex(MaschineCmd.HelloReply, [opts.version ?? MASCHINE_PROTOCOL_VERSION]));
      } else if (msg.cmd === 'slotLegend') {
        slots.set(msg.slot, { ...slots.get(msg.slot), label: msg.label });
      } else if (msg.cmd === 'slotValue') {
        slots.set(msg.slot, { ...slots.get(msg.slot), text: msg.text, position: msg.position });
      } else if (msg.cmd === 'slotClear') {
        slots.delete(msg.slot);
      } else if (msg.cmd === 'screenMode') {
        screens.set(msg.screen, { mode: msg.mode, title: msg.title });
      }
    },
  };
  const access: MidiFullAccessLike = {
    inputs: new Map([[input.id, input]]),
    outputs: new Map([[output.id, output]]),
    onstatechange: null,
  };
  return {
    access,
    slots,
    screens,
    turn: (slot: number, detents: number) =>
      toApp([0xb0, MASCHINE_ENCODER_CC_BASE + slot, detents > 0 ? detents : 128 + detents]),
  };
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

async function connect(): Promise<void> {
  maschineConnect(MID, undefined, { tick: false });
  await flush();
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
});

afterEach(() => {
  __resetMaschineLink();
  for (const id of [MID, SRC, VID]) {
    if (patch.nodes[id]) delete patch.nodes[id];
  }
});

describe('maschine port selection', () => {
  it('matches our gadget name and nothing else', () => {
    expect(isMaschinePortName(`${MASCHINE_PORT_NAME} MIDI 1`)).toBe(true);
    expect(isMaschinePortName(MASCHINE_PORT_NAME.toLowerCase())).toBe(true);
    expect(isMaschinePortName('Maschine Plus Virtual Input')).toBe(false);
    expect(isMaschinePortName(null)).toBe(false);
  });

  it('needs both an input and an output, connected', () => {
    const bus = simulatedBus();
    expect(selectMaschinePorts(bus.access)).not.toBeNull();
    bus.access.outputs.clear();
    expect(selectMaschinePorts(bus.access)).toBeNull();
    const stock = simulatedBus({ portName: 'Maschine Plus' });
    expect(selectMaschinePorts(stock.access)).toBeNull();
  });
});

describe('maschineConnect — outcomes', () => {
  it('reports no MIDI access and records an undelivered press', () => {
    const seam: MaschineLinkSeam = { midiAvailable: () => false, open: async () => 'no-device' };
    expect(maschineConnect(MID, seam)).toBe(false);
    expect(maschineLinkStatus()).toBe('no-midi-access');
    expect(auditionLog().at(-1)).toMatchObject({ nodeId: MID, delivered: false });
  });

  it('reports no device when our port is absent', async () => {
    __test_setMaschineAccess(simulatedBus({ portName: 'Some Other Controller' }).access);
    await connect();
    expect(maschineLinkStatus()).toBe('no-device');
    expect(auditionLog().at(-1)).toMatchObject({ nodeId: MID, delivered: true });
  });

  it('refuses a device speaking another protocol version', async () => {
    const bus = simulatedBus({ version: MASCHINE_PROTOCOL_VERSION + 1 });
    __test_setMaschineAccess(bus.access);
    await connect();
    expect(maschineLinkStatus()).toBe('version-mismatch');
    expect(bus.slots.size).toBe(0);
    expect(bus.screens.size).toBe(0);
  });

  it('becomes ready against a matching device', async () => {
    __test_setMaschineAccess(simulatedBus().access);
    await connect();
    expect(maschineLinkStatus()).toBe('ready');
  });
});

describe('maschineConnect — the live rack', () => {
  it('uses a real registered param for these tests', () => {
    // Guards the fixture: if this param is renamed, the tests below would pass
    // vacuously against an unresolvable binding.
    expect(getModuleDef(SRC_TYPE)?.params.some((p) => p.id === SRC_PARAM)).toBe(true);
    expect(maschineScreenTitle(VID)).not.toBeNull();
    expect(maschineScreenTitle(SRC)).toBeNull();
  });

  it('shows an assigned param on its encoder', async () => {
    const bus = simulatedBus();
    __test_setMaschineAccess(bus.access);
    assignEncoder(MID, 3, SRC, SRC_PARAM);
    await connect();
    const def = getModuleDef(SRC_TYPE)!.params.find((p) => p.id === SRC_PARAM)!;
    expect(bus.slots.get(3)?.label).toBe(def.label.slice(0, 16));
    expect(bus.slots.size).toBe(1);
  });

  it('turning the encoder writes the source module param in the store', async () => {
    const bus = simulatedBus();
    __test_setMaschineAccess(bus.access);
    assignEncoder(MID, 0, SRC, SRC_PARAM);
    await connect();
    const def = getModuleDef(SRC_TYPE)!.params.find((p) => p.id === SRC_PARAM)!;
    const before = bus.slots.get(0)!.position!;
    bus.turn(0, 4);
    bus.turn(0, 4);
    const after = sourceParam();
    expect(after).toBeDefined();
    expect(after!).toBeGreaterThan(def.defaultValue);
    expect(after!).toBeLessThanOrEqual(def.max);
    expect(bus.slots.get(0)!.position!).toBeGreaterThan(before);
  });

  it('follows an assignment made after connecting', async () => {
    const bus = simulatedBus();
    __test_setMaschineAccess(bus.access);
    await connect();
    expect(bus.slots.size).toBe(0);
    assignEncoder(MID, 7, SRC, SRC_PARAM);
    expect(maschineRefresh()).toBeGreaterThan(0);
    expect(bus.slots.has(7)).toBe(true);
  });

  it('puts a screen in video mode for a video module and exposes its source', async () => {
    const bus = simulatedBus();
    __test_setMaschineAccess(bus.access);
    assignScreen(MID, 1, VID);
    await connect();
    expect(bus.screens.get(0)?.mode).toBe(MaschineScreenMode.Legends);
    expect(bus.screens.get(1)?.mode).toBe(MaschineScreenMode.Video);
    expect(maschineScreenSources()).toEqual([null, VID]);
  });

  it('keeps a screen on legends when pointed at a non-video module', async () => {
    const bus = simulatedBus();
    __test_setMaschineAccess(bus.access);
    assignScreen(MID, 0, SRC);
    await connect();
    expect(bus.screens.get(0)?.mode).toBe(MaschineScreenMode.Legends);
    expect(maschineScreenSources()).toEqual([null, null]);
  });

  it('stops driving the device after disconnect', async () => {
    const bus = simulatedBus();
    __test_setMaschineAccess(bus.access);
    assignEncoder(MID, 0, SRC, SRC_PARAM);
    await connect();
    maschineDisconnect();
    expect(maschineLinkStatus()).toBe('idle');
    const before = sourceParam();
    bus.turn(0, 4);
    expect(sourceParam()).toBe(before);
    expect(maschineScreenSources()).toEqual([]);
  });
});

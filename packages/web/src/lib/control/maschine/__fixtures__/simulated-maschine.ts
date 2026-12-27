// A SIMULATED Maschine+ running our daemon, for unit tests. It sits behind a
// fake Web MIDI access (the control plane, and the SysEx video fallback) and a
// fake WebSocket constructor (the video socket), and it reads everything the
// app sends with the protocol file's OWN decoders — the same definitions the
// real daemon is written against — so a test against it exercises the wire
// format rather than a second interpretation of it.
//
// It answers HELLO like the daemon, keeps what each encoder, screen and LED was
// told, reassembles and counts video frames per screen, and acknowledges each
// frame on the control plane (immediately, on demand, or never). Its panel can
// be turned, pressed and hit, sending what the daemon sends. It can also be
// unplugged and plugged back in, and its daemon can stop and start again.

import type { MidiFullAccessLike } from '$lib/electra/broker';
import type { MidiEventLike, MidiInputLike } from '$lib/audio/modules/midi-cv-buddy';
import type { MidiOutputLike } from '$lib/audio/modules/midi-out-buddy';
import {
  MASCHINE_FRAME_HEADER_BYTES,
  MASCHINE_LED_COUNT,
  MASCHINE_PORT_NAMES,
  MASCHINE_PROTOCOL_VERSION,
  MaschineChunkAssembler,
  MaschineCmd,
  MaschineFrameResult,
  decodeMaschineSysex,
  frameButton,
  frameEncoderTurn,
  frameFrameAck,
  frameMaschineSysex,
  frameNavTurn,
  framePad,
  readMaschineFrameHeader,
  type MaschineFrameHeader,
} from '../maschine-protocol';
import type { WebSocketCtor, WebSocketLike } from '../maschine-video-link';

export interface SimulatedFrame {
  header: MaschineFrameHeader;
  payload: Uint8Array;
  transport: 'websocket' | 'sysex';
}

export interface SimulatedMaschineOptions {
  portName?: string;
  /** The version the device answers HELLO with. */
  version?: number;
  /** False = a STOCK Maschine+: the port is there, nothing answers HELLO. */
  answersHello?: boolean;
  /** 'auto' acks each frame as it arrives; 'manual' waits for `ackAll()`;
   *  'never' never does. */
  ack?: 'auto' | 'manual' | 'never';
  /** False = the video socket refuses to open (no USB Ethernet). */
  socketOpens?: boolean;
}

export function createSimulatedMaschine(opts: SimulatedMaschineOptions = {}) {
  const name = opts.portName ?? `${MASCHINE_PORT_NAMES[0]} MIDI 1`;
  const ackMode = opts.ack ?? 'auto';
  const slots = new Map<number, { label?: string; text?: string; position?: number; rgb?: number[] }>();
  const screens = new Map<number, { mode: number; title: string }>();
  const accents = new Map<number, number[]>();
  const overlays = new Map<number, string>();
  const leds = new Uint8Array(MASCHINE_LED_COUNT);
  const frames = new Map<number, SimulatedFrame[]>();
  const pendingAcks: Array<{ screen: number; seq: number; result: number }> = [];
  let droppedChunked = 0;
  // A frame given up half-sent is acked as Dropped, as the daemon does.
  const assembler = new MaschineChunkAssembler((screen, seq) => {
    droppedChunked++;
    acknowledge(screen, seq, MaschineFrameResult.Dropped);
  });
  let midiBytes = 0;
  let hellos = 0;
  /** The daemon is running (the port is there either way). */
  let running = opts.answersHello !== false;
  let socketOpens = opts.socketOpens !== false;
  const version = opts.version ?? MASCHINE_PROTOCOL_VERSION;
  let sockets = 0;

  const input: MidiInputLike = { id: 'in', name, state: 'connected', onmidimessage: null };
  const toApp = (bytes: number[] | Uint8Array) => {
    if (input.state !== 'connected') return;
    const ev: MidiEventLike = { data: Uint8Array.from(bytes), timeStamp: 0 };
    input.onmidimessage?.(ev);
  };

  function receivePacket(packet: Uint8Array, transport: SimulatedFrame['transport']): void {
    const header = readMaschineFrameHeader(packet);
    if (!header) throw new Error('device received a video packet without a PTMF header');
    const payload = packet.subarray(MASCHINE_FRAME_HEADER_BYTES);
    if (payload.length !== header.length) throw new Error('video packet length does not match its header');
    const list = frames.get(header.screen) ?? [];
    list.push({ header, payload: Uint8Array.from(payload), transport });
    frames.set(header.screen, list);
    acknowledge(header.screen, header.seq, MaschineFrameResult.Shown);
  }

  function acknowledge(screen: number, seq: number, result: number): void {
    if (ackMode === 'auto') toApp(frameFrameAck(screen, seq, result));
    else if (ackMode === 'manual') pendingAcks.push({ screen, seq, result });
  }

  const output: MidiOutputLike = {
    id: 'out',
    name,
    state: 'connected',
    send(data) {
      if (output.state !== 'connected') throw new Error('InvalidStateError: the port is disconnected');
      const bytes = Uint8Array.from(data);
      midiBytes += bytes.length;
      const msg = decodeMaschineSysex(bytes);
      if (!msg) throw new Error('device received an undecodable frame');
      if (msg.cmd === 'hello') {
        hellos++;
        if (!running) return;
        overlays.clear();
        toApp(frameMaschineSysex(MaschineCmd.HelloReply, [version]));
      } else if (!running) {
        return; // nothing reads the port
      } else if (msg.cmd === 'slotLegend') {
        slots.set(msg.slot, { ...slots.get(msg.slot), label: msg.label, rgb: msg.rgb });
      } else if (msg.cmd === 'slotValue') {
        slots.set(msg.slot, { ...slots.get(msg.slot), text: msg.text, position: msg.position });
      } else if (msg.cmd === 'slotClear') {
        slots.delete(msg.slot);
      } else if (msg.cmd === 'screenMode') {
        screens.set(msg.screen, { mode: msg.mode, title: msg.title });
      } else if (msg.cmd === 'screenAccent') {
        accents.set(msg.screen, msg.rgb);
      } else if (msg.cmd === 'overlay') {
        overlays.set(msg.screen, msg.text);
      } else if (msg.cmd === 'leds') {
        msg.bytes.forEach((b, i) => {
          if (msg.first + i < MASCHINE_LED_COUNT) leds[msg.first + i] = b;
        });
      } else if (msg.cmd === 'frameChunk') {
        const whole = assembler.push(msg);
        if (whole) receivePacket(whole, 'sysex');
      }
    },
  };

  const access: MidiFullAccessLike = {
    inputs: new Map([[input.id, input]]),
    outputs: new Map([[output.id, output]]),
    onstatechange: null,
  };

  /** A WebSocket constructor whose sockets talk to this device. Opening and
   *  closing happen on a microtask, as a real socket's events never fire
   *  inside the constructor. */
  class SimSocket implements WebSocketLike {
    readyState = 0;
    bufferedAmount = 0;
    binaryType = 'blob';
    onopen: ((ev: unknown) => void) | null = null;
    onclose: ((ev: unknown) => void) | null = null;
    onerror: ((ev: unknown) => void) | null = null;
    readonly url: string;
    constructor(url: string) {
      this.url = url;
      sockets++;
      live.add(this);
      queueMicrotask(() => {
        if (this.readyState !== 0) return; // closed before it opened
        if (!socketOpens || !running) {
          this.readyState = 3;
          this.onerror?.({});
          this.onclose?.({});
          return;
        }
        this.readyState = 1;
        this.onopen?.({});
      });
    }
    send(data: ArrayBufferView | ArrayBuffer): void {
      if (this.readyState !== 1) throw new Error('send on a socket that is not open');
      const view = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      receivePacket(Uint8Array.from(view), 'websocket');
    }
    close(): void {
      if (this.readyState === 3) return;
      this.readyState = 3;
      live.delete(this);
      queueMicrotask(() => this.onclose?.({}));
    }
  }
  const live = new Set<SimSocket>();
  function dropSockets(): void {
    for (const s of [...live]) {
      s.readyState = 3;
      live.delete(s);
      s.onclose?.({});
    }
  }

  return {
    access,
    slots,
    screens,
    accents,
    overlays,
    leds,
    frames,
    WebSocket: SimSocket as unknown as WebSocketCtor,
    /** Frames received on `screen`, by any transport. */
    frameCount: (screen: number) => frames.get(screen)?.length ?? 0,
    lastFrame: (screen: number) => frames.get(screen)?.at(-1) ?? null,
    /** Bytes the app has sent on the MIDI port. */
    midiBytes: () => midiBytes,
    socketsOpened: () => sockets,
    /** Sockets the app has open right now. */
    openSockets: () => [...live].filter((s) => s.readyState === 1).length,
    /** Unplug USB Ethernet: every open socket closes. */
    dropSockets,
    /** HELLOs the app has sent, answered or not. */
    hellos: () => hellos,
    /** Let the video socket open, or refuse it, from now on. */
    setSocketOpens(on: boolean): void {
      socketOpens = on;
    },
    /** Every open socket stops taking bytes without closing, as after a sleep. */
    jamSockets(): void {
      for (const s of live) s.bufferedAmount = 1;
    },
    /** Pull the cable, as Web MIDI reports it: one event per port. */
    unplug(): void {
      input.state = 'disconnected';
      access.onstatechange?.({ port: input });
      output.state = 'disconnected';
      access.onstatechange?.({ port: output });
      dropSockets();
    },
    plugIn(): void {
      input.state = 'connected';
      access.onstatechange?.({ port: input });
      output.state = 'connected';
      access.onstatechange?.({ port: output });
    },
    /** The daemon stops: the port stays, nothing answers, it forgets. */
    stopDaemon(): void {
      running = false;
      slots.clear();
      screens.clear();
      overlays.clear();
      leds.fill(0);
      dropSockets();
    },
    /** The daemon starts, and says so with an unasked HELLO reply. One built
     *  before 2026-12-26 says nothing until it hears HELLO: `announces: false`. */
    startDaemon({ announces = true }: { announces?: boolean } = {}): void {
      running = true;
      if (announces) toApp(frameMaschineSysex(MaschineCmd.HelloReply, [version]));
    },
    /** Send every held ack ('manual' mode). */
    /** SysEx frames given up incomplete (each acked as Dropped). */
    get droppedChunked() {
      return droppedChunked;
    },
    ackAll(): number {
      const n = pendingAcks.length;
      for (const a of pendingAcks.splice(0)) toApp(frameFrameAck(a.screen, a.seq, a.result));
      return n;
    },
    turn: (slot: number, detents: number) => toApp(frameEncoderTurn(slot, detents)),
    /** Turn the 4-D encoder. */
    nav: (detents: number) => toApp(frameNavTurn(detents)),
    /** Press and release a button (NI's button number). */
    press(id: number): void {
      toApp(frameButton(id, true));
      toApp(frameButton(id, false));
    },
    /** Hold a button down; `letGo` releases it. */
    hold: (id: number) => toApp(frameButton(id, true)),
    letGo: (id: number) => toApp(frameButton(id, false)),
    /** Hit a pad (0 is the top left); `release` lets go of it. */
    hit: (pad: number, velocity = 100) => toApp(framePad(pad, true, velocity)),
    release: (pad: number) => toApp(framePad(pad, false)),
  };
}

export type SimulatedMaschine = ReturnType<typeof createSimulatedMaschine>;

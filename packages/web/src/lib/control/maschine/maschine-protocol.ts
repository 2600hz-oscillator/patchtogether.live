// MASCHINE CONTROL — the wire protocol between the app and OUR firmware daemon
// on the Maschine+. PURE: bytes in, bytes out, no Web MIDI, no DOM.
//
// We own both ends, so this file IS the specification the daemon implements.
// Bump `MASCHINE_PROTOCOL_VERSION` on any incompatible change; the app refuses
// to drive a device that reports a different one.
//
// TWO PLANES
//
//   CONTROL — USB MIDI, channel 1.
//     device → app   relative CC, one per encoder (two's complement, 7-bit:
//                    1..63 = clockwise, 65..127 = counter-clockwise).
//     app → device   SysEx, below. The device holds NO param knowledge: the app
//                    sends each encoder's label, colour, position (14-bit) and
//                    already-formatted value text, and the device draws them.
//
//   VIDEO — a bulk byte stream (transport chosen per rig; see
//     maschine-device). One self-describing packet per frame per screen.
//
// SysEx framing: F0 7D 'P' 'T' 'M' <cmd> <payload…> F7. 0x7D is the MIDI
// non-commercial manufacturer id; the 'PTM' signature keeps us clear of other
// 0x7D traffic on the bus — in particular the PTZ helper's 7D 'P' 'T' 'Z'
// frames ($lib/audio/ptz-midi.ts), which differ at the third signature byte
// so neither parser can mistake the other's frame. Every payload byte is 7-bit.

export const MASCHINE_PROTOCOL_VERSION = 1;

/** Substring of the MIDI port name our gadget advertises. */
export const MASCHINE_PORT_NAME = 'PT Maschine';

export const MASCHINE_MIDI_CHANNEL = 0; // channel 1, zero-based

/** First encoder's CC number; encoder n is `MASCHINE_ENCODER_CC_BASE + n`. */
export const MASCHINE_ENCODER_CC_BASE = 14;

export const MASCHINE_SYSEX_HEADER = [0xf0, 0x7d, 0x50, 0x54, 0x4d] as const; // F0 7D 'P' 'T' 'M'
const CMD_AT = MASCHINE_SYSEX_HEADER.length;
const PAYLOAD_AT = CMD_AT + 1;

export const MaschineCmd = {
  /** app → device: who are you? No payload. */
  Hello: 0x01,
  /** device → app: <protocolVersion>. */
  HelloReply: 0x02,
  /** app → device: <slot> <r hi/lo> <g hi/lo> <b hi/lo> <label ascii…>. */
  SlotLegend: 0x10,
  /** app → device: <slot> <pos msb> <pos lsb> <text ascii…>. pos is 0..16383. */
  SlotValue: 0x11,
  /** app → device: <slot>. The slot is unassigned. */
  SlotClear: 0x12,
  /** app → device: <screen> <mode> <title ascii…>. */
  ScreenMode: 0x20,
} as const;

export const MaschineScreenMode = {
  /** Draw the legends for the four encoders under this screen. */
  Legends: 0,
  /** Show the video stream, legends as an overlay strip. */
  Video: 1,
} as const;
export type MaschineScreenModeValue =
  (typeof MaschineScreenMode)[keyof typeof MaschineScreenMode];

/** Longest label / value text the device lays out; longer is truncated here so
 *  both ends agree on what was sent. */
export const MASCHINE_LABEL_MAX = 16;
export const MASCHINE_VALUE_TEXT_MAX = 12;
export const MASCHINE_TITLE_MAX = 24;

export const MASCHINE_POSITION_MAX = 0x3fff;

// ──────────────────────────── helpers ────────────────────────────

/** 7-bit-clean ASCII, truncated. Anything outside 0x20..0x7E becomes '?'. */
export function asciiBytes(text: string, max: number): number[] {
  const out: number[] = [];
  for (const ch of text) {
    if (out.length >= max) break;
    const c = ch.codePointAt(0) ?? 0x3f;
    out.push(c >= 0x20 && c <= 0x7e ? c : 0x3f);
  }
  return out;
}

function bytesToAscii(bytes: ArrayLike<number>, from: number, to: number): string {
  let s = '';
  for (let i = from; i < to; i++) s += String.fromCharCode(bytes[i] & 0x7f);
  return s;
}

/** An 8-bit channel as two 7-bit-clean bytes: high bit, then low seven. */
function split8(v: number): [number, number] {
  const b = Math.max(0, Math.min(255, Math.round(v)));
  return [b >> 7, b & 0x7f];
}

/** `#rrggbb` → [r, g, b]. Anything unparseable is white. */
export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [255, 255, 255];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/** A 0..1 fraction as a 14-bit position. Non-finite reads as 0. */
export function fracToPosition(frac: number): number {
  if (!Number.isFinite(frac)) return 0;
  return Math.round(Math.max(0, Math.min(1, frac)) * MASCHINE_POSITION_MAX);
}

export function frameMaschineSysex(cmd: number, payload: readonly number[] = []): Uint8Array {
  return Uint8Array.from([...MASCHINE_SYSEX_HEADER, cmd & 0x7f, ...payload.map((b) => b & 0x7f), 0xf7]);
}

// ──────────────────────────── app → device ────────────────────────────

export function frameHello(): Uint8Array {
  return frameMaschineSysex(MaschineCmd.Hello);
}

export function frameSlotLegend(slot: number, colorHex: string, label: string): Uint8Array {
  const [r, g, b] = hexToRgb(colorHex);
  return frameMaschineSysex(MaschineCmd.SlotLegend, [
    slot,
    ...split8(r),
    ...split8(g),
    ...split8(b),
    ...asciiBytes(label, MASCHINE_LABEL_MAX),
  ]);
}

export function frameSlotValue(slot: number, position: number, text: string): Uint8Array {
  const p = Math.max(0, Math.min(MASCHINE_POSITION_MAX, Math.round(position)));
  return frameMaschineSysex(MaschineCmd.SlotValue, [
    slot,
    p >> 7,
    p & 0x7f,
    ...asciiBytes(text, MASCHINE_VALUE_TEXT_MAX),
  ]);
}

export function frameSlotClear(slot: number): Uint8Array {
  return frameMaschineSysex(MaschineCmd.SlotClear, [slot]);
}

export function frameScreenMode(
  screen: number,
  mode: MaschineScreenModeValue,
  title = '',
): Uint8Array {
  return frameMaschineSysex(MaschineCmd.ScreenMode, [
    screen,
    mode,
    ...asciiBytes(title, MASCHINE_TITLE_MAX),
  ]);
}

// ──────────────────────────── device → app ────────────────────────────

export type MaschineRxEvent =
  | { kind: 'encoder'; slot: number; delta: number }
  | { kind: 'hello'; version: number };

/** Two's-complement 7-bit relative CC → signed detents. 0 and 64 are no-ops. */
export function decodeRelative(value: number): number {
  const v = value & 0x7f;
  if (v === 0 || v === 64) return 0;
  return v < 64 ? v : v - 128;
}

/** Decode one inbound MIDI message from the device, or null if it is not ours.
 *  `encoderCount` bounds the CC range so a stray CC is never read as a slot. */
export function decodeMaschineMessage(
  data: ArrayLike<number>,
  encoderCount: number,
): MaschineRxEvent | null {
  if (data.length === 3 && data[0] === (0xb0 | MASCHINE_MIDI_CHANNEL)) {
    const slot = data[1] - MASCHINE_ENCODER_CC_BASE;
    if (slot < 0 || slot >= encoderCount) return null;
    const delta = decodeRelative(data[2]);
    return delta === 0 ? null : { kind: 'encoder', slot, delta };
  }
  if (data.length >= PAYLOAD_AT + 2 && MASCHINE_SYSEX_HEADER.every((b, i) => data[i] === b)) {
    if (data[data.length - 1] !== 0xf7) return null;
    if (data[CMD_AT] === MaschineCmd.HelloReply) {
      return { kind: 'hello', version: data[PAYLOAD_AT] & 0x7f };
    }
  }
  return null;
}

// ──────────────────────────── decoders the daemon mirrors ────────────────────────────
//
// The daemon is written against this file. These decoders exist so the
// in-memory simulated device (and the round-trip tests) read frames with the
// same code the encoders were specified by, rather than a second hand-written
// interpretation.

export type MaschineTxMessage =
  | { cmd: 'hello' }
  | { cmd: 'slotLegend'; slot: number; rgb: [number, number, number]; label: string }
  | { cmd: 'slotValue'; slot: number; position: number; text: string }
  | { cmd: 'slotClear'; slot: number }
  | { cmd: 'screenMode'; screen: number; mode: number; title: string };

export function decodeMaschineSysex(data: ArrayLike<number>): MaschineTxMessage | null {
  if (data.length < PAYLOAD_AT + 1) return null;
  if (!MASCHINE_SYSEX_HEADER.every((b, i) => data[i] === b)) return null;
  if (data[data.length - 1] !== 0xf7) return null;
  const end = data.length - 1;
  const p = PAYLOAD_AT;
  switch (data[CMD_AT]) {
    case MaschineCmd.Hello:
      return { cmd: 'hello' };
    case MaschineCmd.SlotLegend:
      if (end < p + 7) return null;
      return {
        cmd: 'slotLegend',
        slot: data[p],
        rgb: [
          (data[p + 1] << 7) | data[p + 2],
          (data[p + 3] << 7) | data[p + 4],
          (data[p + 5] << 7) | data[p + 6],
        ],
        label: bytesToAscii(data, p + 7, end),
      };
    case MaschineCmd.SlotValue:
      if (end < p + 3) return null;
      return {
        cmd: 'slotValue',
        slot: data[p],
        position: (data[p + 1] << 7) | data[p + 2],
        text: bytesToAscii(data, p + 3, end),
      };
    case MaschineCmd.SlotClear:
      if (end < p + 1) return null;
      return { cmd: 'slotClear', slot: data[p] };
    case MaschineCmd.ScreenMode:
      if (end < p + 2) return null;
      return {
        cmd: 'screenMode',
        screen: data[p],
        mode: data[p + 1],
        title: bytesToAscii(data, p + 2, end),
      };
    default:
      return null;
  }
}

// ──────────────────────────── video plane ────────────────────────────
//
// One packet per frame per screen, little-endian:
//
//   0   4  magic 'PTMF'
//   4   1  screen (0 left, 1 right)
//   5   1  format (MaschineFrameFormat)
//   6   2  width
//   8   2  height
//   10  4  payload byte length
//   14  …  payload
//
// A length-prefixed header makes the stream self-delimiting on a transport with
// no message boundaries (a bulk endpoint, a TCP socket) and lets the daemon
// resynchronise on the magic after a dropped byte.

export const MASCHINE_FRAME_MAGIC = [0x50, 0x54, 0x4d, 0x46] as const; // 'PTMF'
export const MASCHINE_FRAME_HEADER_BYTES = 14;

export const MaschineFrameFormat = {
  Jpeg: 1,
} as const;
export type MaschineFrameFormatValue =
  (typeof MaschineFrameFormat)[keyof typeof MaschineFrameFormat];

export interface MaschineFrameHeader {
  screen: number;
  format: number;
  width: number;
  height: number;
  length: number;
}

export function packMaschineFrame(
  screen: number,
  format: MaschineFrameFormatValue,
  width: number,
  height: number,
  payload: Uint8Array,
): Uint8Array {
  const out = new Uint8Array(MASCHINE_FRAME_HEADER_BYTES + payload.length);
  out.set(MASCHINE_FRAME_MAGIC, 0);
  const view = new DataView(out.buffer);
  view.setUint8(4, screen);
  view.setUint8(5, format);
  view.setUint16(6, width, true);
  view.setUint16(8, height, true);
  view.setUint32(10, payload.length, true);
  out.set(payload, MASCHINE_FRAME_HEADER_BYTES);
  return out;
}

/** Read a frame header at `offset`, or null when the magic is absent or the
 *  buffer is too short to hold one. */
export function readMaschineFrameHeader(
  bytes: Uint8Array,
  offset = 0,
): MaschineFrameHeader | null {
  if (bytes.length - offset < MASCHINE_FRAME_HEADER_BYTES) return null;
  if (!MASCHINE_FRAME_MAGIC.every((b, i) => bytes[offset + i] === b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, MASCHINE_FRAME_HEADER_BYTES);
  return {
    screen: view.getUint8(4),
    format: view.getUint8(5),
    width: view.getUint16(6, true),
    height: view.getUint16(8, true),
    length: view.getUint32(10, true),
  };
}

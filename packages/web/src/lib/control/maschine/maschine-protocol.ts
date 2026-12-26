// MASCHINE CONTROL — the wire protocol between the app and OUR daemon on the
// Maschine+. PURE: bytes in, bytes out, no Web MIDI, no WebSocket, no DOM.
//
// We own both ends, so this file IS the specification the daemon implements.
// The prose version, for the daemon's authors, is docs/maschine-protocol.md;
// when the two disagree this file wins and the doc is fixed. Bump
// `MASCHINE_PROTOCOL_VERSION` on any incompatible change; the app refuses to
// drive a device that reports a different one.
//
// TWO PLANES
//
//   CONTROL — USB MIDI on the Maschine+'s own MIDI gadget port.
//     device → app   channel 1: relative CC, one per encoder, and one for the
//                    4-D encoder's turn (two's complement, 7-bit: 1..63 =
//                    clockwise, 65..127 = counter-clockwise).
//                    channel 2: every panel button as a note, its number NI's
//                    button number (MaschineButton); note on 127 = pressed,
//                    note off = released.
//                    channel 3: the 16 pads as notes 0..15 (pad id: 0 is the
//                    TOP LEFT pad, row = id >> 2), velocity 1..127 from the
//                    hit; note off on release.
//                    SysEx: the HELLO reply, and one FRAME ACK per video frame.
//     app → device   SysEx, below. The device holds NO param or mode knowledge:
//                    the app decides every light (MaschineCmd.Leds, one byte
//                    per LED in NI's `colour << 2 | state` form) and draws every
//                    screen picture; the device only shows them.
//
//   VIDEO — one self-describing 'PTMF' packet per frame per screen, carried by
//     a WebSocket to the daemon over USB Ethernet (MASCHINE_VIDEO_WS_URL), or,
//     when that socket cannot be opened, chunked into SysEx on the control port.
//     The device answers every frame with a FRAME ACK on the control plane, and
//     the app keeps at most MASCHINE_VIDEO.inFlight frames outstanding per
//     screen: a frame that cannot go now is dropped, never queued.
//
// SysEx framing: F0 7D 'P' 'T' 'M' <cmd> <payload…> F7. 0x7D is the MIDI
// non-commercial manufacturer id; the 'PTM' signature keeps us clear of other
// 0x7D traffic on the bus — in particular the PTZ helper's 7D 'P' 'T' 'Z'
// frames ($lib/audio/ptz-midi.ts), which differ at the third signature byte
// so neither parser can mistake the other's frame. Every payload byte is 7-bit.

/** 2: buttons, pads, the 4-D encoder and the LEDs (2026-12-23). A version-1
 *  daemon sends only the eight encoders, so the app refuses it. */
export const MASCHINE_PROTOCOL_VERSION = 2;

/** Substrings (case-insensitive) of the MIDI port names the device shows up
 *  under. The Maschine+'s own USB gadget is named "MASCHINE Plus" by NI, and a
 *  STOCK Maschine+ shows up under the same name — so a name match only finds a
 *  candidate. The HELLO handshake is what tells our daemon from the stock
 *  firmware: nothing else is sent until a matching HELLO reply arrives.
 *  "PT Maschine" is kept for a daemon that names its own gadget. */
export const MASCHINE_PORT_NAMES: readonly string[] = ['MASCHINE Plus', 'PT Maschine'];

/** How long the app waits for the HELLO reply before saying no daemon answered.
 *  It goes on saying HELLO afterwards, so a daemon that starts late still
 *  connects. */
export const MASCHINE_HELLO_TIMEOUT_MS = 2000;
/** While nothing answers, HELLO goes out this often for the first
 *  MASCHINE_HELLO_QUICK_MS … */
export const MASCHINE_HELLO_EVERY_MS = 1000;
export const MASCHINE_HELLO_QUICK_MS = 10_000;
/** … and this often after that, for as long as the port is there. */
export const MASCHINE_HELLO_SLOW_EVERY_MS = 5000;

export const MASCHINE_MIDI_CHANNEL = 0; // channel 1, zero-based

/** First encoder's CC number; encoder n is `MASCHINE_ENCODER_CC_BASE + n`. */
export const MASCHINE_ENCODER_CC_BASE = 14;

/** The 4-D encoder's turn: a relative CC on MASCHINE_MIDI_CHANNEL, the same
 *  form as the eight encoders. One count is one click. */
export const MASCHINE_NAV_CC = 22;

/** Panel buttons arrive as notes on this channel (zero-based: channel 2). */
export const MASCHINE_BUTTON_CHANNEL = 1;

/** Pads arrive as notes on this channel (zero-based: channel 3). */
export const MASCHINE_PAD_CHANNEL = 2;

export const MASCHINE_PADS = 16;

/**
 * NI's button numbers: bit n of the panel's controls report, as NI documents
 * them at the top of the developer image's /usr/bin/ni-maschine-plus-demo.
 * The daemon sends each one as a note of that number on
 * MASCHINE_BUTTON_CHANNEL. The ENCODER_* entries are the 4-D encoder: pushed
 * down, and tilted in four directions. Detection flags (pedal, mic, DC in) are
 * not buttons and are never sent.
 */
export const MaschineButton = {
  PUSH_ENCODER: 0,
  ENCODER_UP: 2,
  ENCODER_RIGHT: 3,
  ENCODER_DOWN: 4,
  ENCODER_LEFT: 5,
  SHIFT: 6,
  BUTTON_8: 7,
  A: 8, B: 9, C: 10, D: 11, E: 12, F: 13, G: 14, H: 15,
  NOTES: 16,
  VOLUME: 17, SWING: 18, TEMPO: 19, NOTE_REPEAT: 20, LOCK: 21,
  FOOTSWITCH_TIP: 22, FOOTSWITCH_RING: 23,
  PAD_MODE: 24, KEYBOARD: 25, CHORDS: 26, STEP: 27, FIXED_VEL: 28,
  SCENE: 29, PATTERN: 30, EVENTS: 31, VARIATION: 33, DUPLICATE: 34, SELECT: 35, SOLO: 36, MUTE: 37,
  PITCH: 38, MOD: 39, PERFORM: 40,
  RESTART: 41, ERASE: 42, TAP: 43, FOLLOW: 44, PLAY: 45, REC: 46, STOP: 47,
  MACRO: 48, SETTINGS: 49, RIGHT: 50, SAMPLING: 51, MIXER: 52, PLUGIN: 53,
  CHANNEL: 56, IDEAS: 57, BROWSER: 58, LEFT: 59, FILE: 60, AUTO: 61,
  BUTTON_1: 64, BUTTON_2: 65, BUTTON_3: 66, BUTTON_4: 67, BUTTON_5: 68, BUTTON_6: 69, BUTTON_7: 70,
  TOUCH_ENCODER: 71,
  TOUCH_KNOB_8: 72, TOUCH_KNOB_7: 73, TOUCH_KNOB_6: 74, TOUCH_KNOB_5: 75,
  TOUCH_KNOB_4: 76, TOUCH_KNOB_3: 77, TOUCH_KNOB_2: 78, TOUCH_KNOB_1: 79,
} as const;
export type MaschineButtonId = (typeof MaschineButton)[keyof typeof MaschineButton];

/** The eight buttons above the screens, left to right. */
export const MASCHINE_SCREEN_BUTTONS: readonly number[] = [
  MaschineButton.BUTTON_1, MaschineButton.BUTTON_2, MaschineButton.BUTTON_3, MaschineButton.BUTTON_4,
  MaschineButton.BUTTON_5, MaschineButton.BUTTON_6, MaschineButton.BUTTON_7, MaschineButton.BUTTON_8,
];

/** NI's detection flags, reported like buttons in the controls report; never sent. */
export const MASCHINE_FLAG_BITS: readonly number[] = [1, 32, 63];

/**
 * LED numbers: the index of each LED's byte across NI's two LED reports
 * (0x80 carries LEDs 0..61, 0x81 carries 62..102). The pads are
 * MASCHINE_LED_PAD + pad id. Buttons light white (palette 31) unless listed in
 * MASCHINE_COLOUR_LEDS.
 */
export const MaschineLed = {
  CHANNEL: 0, PLUGIN: 1, IDEAS: 2, MIXER: 3, BROWSER: 4, SAMPLING: 5, LEFT: 6, RIGHT: 7,
  FILE: 8, SETTINGS: 9, AUTO: 10, MACRO: 11,
  BUTTON_1: 12, BUTTON_2: 13, BUTTON_3: 14, BUTTON_4: 15,
  BUTTON_5: 16, BUTTON_6: 17, BUTTON_7: 18, BUTTON_8: 19,
  VOLUME: 20, SWING: 21, NOTE_REPEAT: 22, TEMPO: 23, LOCK: 24,
  PITCH: 25, MOD: 26, PERFORM: 27, NOTES: 28,
  A: 29, B: 30, C: 31, D: 32, E: 33, F: 34, G: 35, H: 36,
  RESTART: 37, ERASE: 38, TAP: 39, FOLLOW: 40, PLAY: 41, REC: 42, STOP: 43, SHIFT: 44,
  FIXED_VEL: 45, PAD_MODE: 46, KEYBOARD: 47, CHORDS: 48, STEP: 49,
  SCENE: 50, PATTERN: 51, EVENTS: 52, VARIATION: 53, DUPLICATE: 54, SELECT: 55, SOLO: 56, MUTE: 57,
  ENCODER_UP: 58, ENCODER_LEFT: 59, ENCODER_RIGHT: 60, ENCODER_DOWN: 61,
} as const;
export const MASCHINE_LED_TOUCHSTRIP = 62; // 25 LEDs, left to right
export const MASCHINE_LED_PAD = 87; // + pad id
export const MASCHINE_LED_COUNT = 103;
/** The first LED of the second LED report (0x81). */
export const MASCHINE_LED_REPORT_SPLIT = 62;

/** LEDs that take any palette colour; every other button LED is white only. */
export const MASCHINE_COLOUR_LEDS: readonly number[] = [
  MaschineLed.SAMPLING, MaschineLed.A, MaschineLed.B, MaschineLed.C, MaschineLed.D,
  MaschineLed.E, MaschineLed.F, MaschineLed.G, MaschineLed.H,
  MaschineLed.ENCODER_UP, MaschineLed.ENCODER_LEFT, MaschineLed.ENCODER_RIGHT, MaschineLed.ENCODER_DOWN,
];

/** An LED's state, the low two bits of its byte. */
export const MaschineLedState = { Dim: 0, DimFlash: 1, Bright: 2, BrightFlash: 3 } as const;
export type MaschineLedStateValue = (typeof MaschineLedState)[keyof typeof MaschineLedState];

/** NI's LED palette: index → an approximation in RGB, as NI documents it for
 *  drawing the pads on a screen. 0 is off. */
export const MASCHINE_PALETTE: Readonly<Record<number, number>> = {
  1: 0xff2020, 2: 0xff7a10, 3: 0xffa040, 4: 0xffc020, 5: 0xfff020, 6: 0xa0ff20, 7: 0x20ff40,
  8: 0x40ffa0, 9: 0x20ffff, 10: 0x20c0ff, 11: 0x2060ff, 12: 0x8060ff, 13: 0xa040ff, 14: 0xc020ff,
  15: 0xff20ff, 16: 0xff2090, 30: 0x808080, 31: 0xffffff,
};
export const MASCHINE_PALETTE_WHITE = 31;

/** One LED byte: `colour << 2 | state`; colour 0 is off whatever the state. */
export function maschineLedByte(colour: number, state: MaschineLedStateValue): number {
  const c = Math.max(0, Math.min(31, Math.round(colour)));
  return c === 0 ? 0 : ((c << 2) | (state & 3)) & 0x7f;
}

/** The palette colour nearest to `#rrggbb`, by squared RGB distance. Grey and
 *  white are only chosen for colours without much hue. */
export function nearestMaschineColour(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  let best = MASCHINE_PALETTE_WHITE;
  let bestD = Infinity;
  for (const [k, v] of Object.entries(MASCHINE_PALETTE)) {
    const pr = (v >> 16) & 0xff, pg = (v >> 8) & 0xff, pb = v & 0xff;
    const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
    if (d < bestD) {
      bestD = d;
      best = Number(k);
    }
  }
  return best;
}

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
  /** app → device: <screen> <r hi lo> <g hi lo> <b hi lo>. The colour of the
   *  screen's title; white until set, and again after HELLO. */
  ScreenAccent: 0x21,
  /** app → device: <screen> <r hi lo> <g hi lo> <b hi lo> <text ascii…>. A big
   *  message drawn over whatever the screen shows, in that colour, until an
   *  overlay with no text clears it. The app decides how long it stays. */
  Overlay: 0x22,
  /** app → device, video fallback: <screen> <seq> <chunk msb lsb>
   *  <count msb lsb> <8-to-7 packed slice of one PTMF packet…>. */
  FrameChunk: 0x30,
  /** device → app: <screen> <seq> <result>. One per video frame, on the
   *  control plane whichever way the frame came. */
  FrameAck: 0x31,
  /** app → device: <first led> <byte…>. Sets a run of LEDs starting at
   *  `first`, one byte each (`maschineLedByte`). A run past
   *  MASCHINE_LED_COUNT is cut there. */
  Leds: 0x40,
} as const;

/** What happened to a frame, in a FRAME ACK. */
export const MaschineFrameResult = {
  /** The frame is on the panel. */
  Shown: 0,
  /** The device threw it away (undecodable, incomplete, or superseded). */
  Dropped: 1,
} as const;

export const MaschineScreenMode = {
  /** Draw the legends for the four encoders under this screen. */
  Legends: 0,
  /** Show the video stream, legends as an overlay strip. */
  Video: 1,
  /** Show the video stream alone, no legends. */
  Picture: 2,
  /** Draw all eight encoders' legends on this screen, in two rows: encoders
   *  1 to 4 on top, 5 to 8 below. */
  Legends8: 3,
} as const;
export type MaschineScreenModeValue =
  (typeof MaschineScreenMode)[keyof typeof MaschineScreenMode];

/** Longest label / value text the device lays out; longer is truncated here so
 *  both ends agree on what was sent. */
export const MASCHINE_LABEL_MAX = 16;
export const MASCHINE_VALUE_TEXT_MAX = 12;
export const MASCHINE_TITLE_MAX = 24;
export const MASCHINE_OVERLAY_MAX = 20;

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

/** A run of LED bytes starting at LED `first`. */
export function frameLeds(first: number, bytes: ArrayLike<number>): Uint8Array {
  const payload: number[] = [first & 0x7f];
  for (let i = 0; i < bytes.length && first + i < MASCHINE_LED_COUNT; i++) payload.push(bytes[i] & 0x7f);
  return frameMaschineSysex(MaschineCmd.Leds, payload);
}

export function frameScreenAccent(screen: number, colorHex: string): Uint8Array {
  const [r, g, b] = hexToRgb(colorHex);
  return frameMaschineSysex(MaschineCmd.ScreenAccent, [screen, ...split8(r), ...split8(g), ...split8(b)]);
}

/** An overlay; empty `text` clears it. */
export function frameOverlay(screen: number, colorHex: string, text: string): Uint8Array {
  const [r, g, b] = hexToRgb(colorHex);
  return frameMaschineSysex(MaschineCmd.Overlay, [
    screen,
    ...split8(r),
    ...split8(g),
    ...split8(b),
    ...asciiBytes(text, MASCHINE_OVERLAY_MAX),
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
  | { kind: 'nav'; delta: number }
  | { kind: 'button'; id: number; down: boolean }
  | { kind: 'pad'; pad: number; down: boolean; velocity: number }
  | { kind: 'hello'; version: number }
  | { kind: 'frameAck'; screen: number; seq: number; result: number };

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
  if (data.length === 3 && data[0] === (0xb0 | MASCHINE_MIDI_CHANNEL) && data[1] === MASCHINE_NAV_CC) {
    const delta = decodeRelative(data[2]);
    return delta === 0 ? null : { kind: 'nav', delta };
  }
  if (data.length === 3 && (data[0] & 0xe0) === 0x80) {
    // note on (0x9n) or note off (0x8n); note on with velocity 0 is a release
    const channel = data[0] & 0x0f;
    const down = (data[0] & 0xf0) === 0x90 && data[2] > 0;
    if (channel === MASCHINE_BUTTON_CHANNEL) return { kind: 'button', id: data[1] & 0x7f, down };
    if (channel === MASCHINE_PAD_CHANNEL && data[1] < MASCHINE_PADS) {
      return { kind: 'pad', pad: data[1], down, velocity: down ? data[2] & 0x7f : 0 };
    }
    return null;
  }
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
    if (data[CMD_AT] === MaschineCmd.FrameAck && data.length >= PAYLOAD_AT + 4) {
      return {
        kind: 'frameAck',
        screen: data[PAYLOAD_AT] & 0x7f,
        seq: data[PAYLOAD_AT + 1] & 0x7f,
        result: data[PAYLOAD_AT + 2] & 0x7f,
      };
    }
  }
  return null;
}

/** device → app: the FRAME ACK. The app never sends this; it is here so the
 *  simulated device and the byte-vector tests use the one definition. */
export function frameFrameAck(screen: number, seq: number, result: number): Uint8Array {
  return frameMaschineSysex(MaschineCmd.FrameAck, [screen, seq, result]);
}

// device → app channel messages. The app never sends these either; like the
// FRAME ACK they are here so the simulated device, the byte vectors and the
// daemon all follow one definition.

/** Signed detents as a 7-bit two's-complement relative CC value, clamped to
 *  ±63. */
export function encodeRelative(delta: number): number {
  const d = Math.max(-63, Math.min(63, Math.round(delta)));
  return d >= 0 ? d : 128 + d;
}

/** One encoder turn (slot 0..7). */
export function frameEncoderTurn(slot: number, delta: number): Uint8Array {
  return Uint8Array.from([0xb0 | MASCHINE_MIDI_CHANNEL, MASCHINE_ENCODER_CC_BASE + slot, encodeRelative(delta)]);
}

/** One turn of the 4-D encoder. */
export function frameNavTurn(delta: number): Uint8Array {
  return Uint8Array.from([0xb0 | MASCHINE_MIDI_CHANNEL, MASCHINE_NAV_CC, encodeRelative(delta)]);
}

/** A button pressed (note on 127) or released (note off). */
export function frameButton(id: number, down: boolean): Uint8Array {
  return Uint8Array.from([(down ? 0x90 : 0x80) | MASCHINE_BUTTON_CHANNEL, id & 0x7f, down ? 127 : 0]);
}

/** A pad hit (note on, velocity 1..127) or released (note off). */
export function framePad(pad: number, down: boolean, velocity = 127): Uint8Array {
  const v = down ? Math.max(1, Math.min(127, Math.round(velocity))) : 0;
  return Uint8Array.from([(down ? 0x90 : 0x80) | MASCHINE_PAD_CHANNEL, pad & 0x7f, v]);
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
  | { cmd: 'screenMode'; screen: number; mode: number; title: string }
  | { cmd: 'leds'; first: number; bytes: number[] }
  | { cmd: 'screenAccent'; screen: number; rgb: [number, number, number] }
  | { cmd: 'overlay'; screen: number; rgb: [number, number, number]; text: string }
  | {
      cmd: 'frameChunk';
      screen: number;
      seq: number;
      index: number;
      count: number;
      /** The slice, already unpacked back to 8-bit bytes. */
      bytes: Uint8Array;
    };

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
    case MaschineCmd.ScreenAccent:
      if (end < p + 7) return null;
      return {
        cmd: 'screenAccent',
        screen: data[p],
        rgb: [(data[p + 1] << 7) | data[p + 2], (data[p + 3] << 7) | data[p + 4], (data[p + 5] << 7) | data[p + 6]],
      };
    case MaschineCmd.Overlay:
      if (end < p + 7) return null;
      return {
        cmd: 'overlay',
        screen: data[p],
        rgb: [(data[p + 1] << 7) | data[p + 2], (data[p + 3] << 7) | data[p + 4], (data[p + 5] << 7) | data[p + 6]],
        text: bytesToAscii(data, p + 7, end),
      };
    case MaschineCmd.Leds: {
      if (end < p + 1) return null;
      const bytes: number[] = [];
      for (let i = p + 1; i < end; i++) bytes.push(data[i] & 0x7f);
      return { cmd: 'leds', first: data[p], bytes };
    }
    case MaschineCmd.FrameChunk:
      if (end < p + 6) return null;
      return {
        cmd: 'frameChunk',
        screen: data[p],
        seq: data[p + 1],
        index: (data[p + 2] << 7) | data[p + 3],
        count: (data[p + 4] << 7) | data[p + 5],
        bytes: unpack7to8(data, p + 6, end),
      };
    default:
      return null;
  }
}

// ──────────────────────────── video plane ────────────────────────────
//
// THE NUMBERS, IN ONE PLACE. Everything the pump, the transports and the
// daemon must agree on about a picture lives in MASCHINE_VIDEO.

export const MASCHINE_VIDEO = {
  /** One display, in pixels — the panel's native size. */
  width: 480,
  height: 272,
  /** Rows 270–271 are hidden by the case, so the picture is fitted into the
   *  top 270 rows and the last two are left black. */
  visibleHeight: 270,
  /** The most frames per second the app sends to ONE screen. */
  maxFps: 15,
  /** The same over the SysEx fallback, which shares the control port with the
   *  encoder values. A guess until it is measured on the device. */
  sysexMaxFps: 5,
  /** Frames sent to one screen and not yet acknowledged. A frame that cannot be
   *  sent because this many are outstanding is dropped, never queued. */
  inFlight: 1,
  /** How long the app waits for a FRAME ACK before it stops counting that
   *  frame as outstanding (a lost ack must not freeze a screen). */
  ackTimeoutMs: 250,
  /** JPEG quality for `canvas.toBlob`. The panel is RGB565, so anything finer
   *  is thrown away by the driver. */
  jpegQuality: 0.6,
  /** The same for a still the app draws (the help pages): small text rings
   *  at 0.6, and a still is sent once, not 15 times a second. */
  stillJpegQuality: 0.9,
} as const;

/** The daemon's video socket over USB Ethernet. Binary messages; the app sends
 *  exactly one PTMF packet per message (the daemon also accepts packets split
 *  or joined across messages, resyncing on the magic). The daemon checks the
 *  page's Origin against its own allowlist. */
export const MASCHINE_VIDEO_WS_URL = 'ws://192.168.99.1:7177/ptm';

// One packet per frame per screen, little-endian:
//
//   0   4  magic 'PTMF'
//   4   1  screen (0 left, 1 right)
//   5   1  format (MaschineFrameFormat)
//   6   2  width
//   8   2  height
//   10  1  seq (0..127, per screen, wraps; echoed by the FRAME ACK)
//   11  1  reserved, 0
//   12  4  payload byte length
//   16  …  payload
//
// A length-prefixed header makes the stream self-delimiting on a transport with
// no message boundaries and lets the daemon resynchronise on the magic after a
// dropped byte.

export const MASCHINE_FRAME_MAGIC = [0x50, 0x54, 0x4d, 0x46] as const; // 'PTMF'
export const MASCHINE_FRAME_HEADER_BYTES = 16;
/** Frame sequence numbers are 7-bit so the same value fits a SysEx chunk and
 *  the FRAME ACK unchanged. */
export const MASCHINE_SEQ_MOD = 128;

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
  seq: number;
  length: number;
}

export function packMaschineFrame(
  screen: number,
  format: MaschineFrameFormatValue,
  width: number,
  height: number,
  seq: number,
  payload: Uint8Array,
): Uint8Array {
  const out = new Uint8Array(MASCHINE_FRAME_HEADER_BYTES + payload.length);
  out.set(MASCHINE_FRAME_MAGIC, 0);
  const view = new DataView(out.buffer);
  view.setUint8(4, screen);
  view.setUint8(5, format);
  view.setUint16(6, width, true);
  view.setUint16(8, height, true);
  view.setUint8(10, seq & 0x7f);
  view.setUint8(11, 0);
  view.setUint32(12, payload.length, true);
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
    seq: view.getUint8(10),
    length: view.getUint32(12, true),
  };
}

// ──────────────────────────── video over SysEx (fallback) ────────────────────────────
//
// When the socket cannot be opened, the same PTMF packet goes over the control
// port, cut into slices of MASCHINE_SYSEX_CHUNK_BYTES, each slice 8-to-7 packed:
//
//   F0 7D 'P' 'T' 'M' 30 <screen> <seq> <chunk msb> <chunk lsb>
//                        <count msb> <count lsb> <packed slice…> F7
//
// chunk is 0-based, count is the number of chunks in this frame; both 14-bit,
// seven bits per byte, high byte first. The daemon reassembles the chunks of
// one (screen, seq), keeps only the newest seq per screen, and drops a frame
// that is still incomplete when another seq starts.
//
// 8-to-7 PACKING: each group of up to seven bytes becomes one byte holding
// their top bits (bit i = top bit of byte i of the group), followed by the
// group's bytes with their top bit cleared. A final short group of k bytes
// becomes k + 1 bytes. So n bytes pack to n + ceil(n / 7).

/** Raw PTMF bytes per SysEx chunk, before packing (packed: 293 bytes). */
export const MASCHINE_SYSEX_CHUNK_BYTES = 256;

export function pack8to7(bytes: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let g = 0; g < bytes.length; g += 7) {
    const n = Math.min(7, bytes.length - g);
    let high = 0;
    for (let i = 0; i < n; i++) high |= ((bytes[g + i] >> 7) & 1) << i;
    out.push(high);
    for (let i = 0; i < n; i++) out.push(bytes[g + i] & 0x7f);
  }
  return out;
}

/** The inverse of `pack8to7`, over `packed[from..to)`. */
export function unpack7to8(packed: ArrayLike<number>, from = 0, to = packed.length): Uint8Array {
  const out: number[] = [];
  for (let g = from; g < to; g += 8) {
    const high = packed[g] & 0x7f;
    const n = Math.min(7, to - g - 1);
    for (let i = 0; i < n; i++) out.push((packed[g + 1 + i] & 0x7f) | (((high >> i) & 1) << 7));
  }
  return Uint8Array.from(out);
}

/** One PTMF packet as the SysEx messages that carry it, in order. */
export function chunkMaschineFrame(screen: number, seq: number, packet: Uint8Array): Uint8Array[] {
  const count = Math.max(1, Math.ceil(packet.length / MASCHINE_SYSEX_CHUNK_BYTES));
  const out: Uint8Array[] = [];
  for (let index = 0; index < count; index++) {
    const slice = packet.subarray(
      index * MASCHINE_SYSEX_CHUNK_BYTES,
      (index + 1) * MASCHINE_SYSEX_CHUNK_BYTES,
    );
    out.push(
      frameMaschineSysex(MaschineCmd.FrameChunk, [
        screen,
        seq & 0x7f,
        (index >> 7) & 0x7f,
        index & 0x7f,
        (count >> 7) & 0x7f,
        count & 0x7f,
        ...pack8to7(slice),
      ]),
    );
  }
  return out;
}

/** The daemon's half of the fallback, for the simulated device and the tests:
 *  feed it decoded chunks, get back a whole PTMF packet when one completes.
 *
 *  It follows the daemon's ChunkAssembler (packages/maschine-plus/internal/
 *  protocol/chunks.go) rule for rule, so the simulator drops what the device
 *  drops:
 *   - one frame per screen at a time; a chunk with another seq gives up the
 *     one in progress;
 *   - a bad chunk (count under 1, index past count, a slice over 256 bytes, a
 *     short slice that is not the last, or a count that changed) gives up its
 *     own seq;
 *   - once a seq is given up, its late chunks are ignored until a chunk with
 *     another seq arrives, so a frame is never both dropped and shown.
 *  `onAbandon` hears each frame given up, which the daemon acks as Dropped.
 *  The daemon also caps the chunk count at its 2 MiB payload limit; that is a
 *  memory bound on the device, not a rule the app's frames can reach. */
export class MaschineChunkAssembler {
  private frames = new Map<
    number,
    { seq: number; count: number; got: number; parts: Array<Uint8Array | null> }
  >();
  private dead = new Map<number, number>();

  constructor(private readonly onAbandon?: (screen: number, seq: number) => void) {}

  private drop(screen: number, seq: number): void {
    this.frames.delete(screen);
    this.dead.set(screen, seq);
    this.onAbandon?.(screen, seq);
  }

  push(chunk: { screen: number; seq: number; index: number; count: number; bytes: Uint8Array }): Uint8Array | null {
    if (this.dead.get(chunk.screen) === chunk.seq) return null;
    this.dead.delete(chunk.screen);
    let f = this.frames.get(chunk.screen);
    if (f && f.seq !== chunk.seq) {
      this.drop(chunk.screen, f.seq);
      f = undefined;
    }
    const bad =
      chunk.count < 1
      || chunk.index < 0
      || chunk.index >= chunk.count
      || chunk.bytes.length > MASCHINE_SYSEX_CHUNK_BYTES
      || (chunk.index < chunk.count - 1 && chunk.bytes.length !== MASCHINE_SYSEX_CHUNK_BYTES)
      || (f !== undefined && f.count !== chunk.count);
    if (bad) {
      this.drop(chunk.screen, chunk.seq);
      return null;
    }
    if (!f) {
      f = {
        seq: chunk.seq,
        count: chunk.count,
        got: 0,
        parts: Array.from({ length: chunk.count }, () => null),
      };
      this.frames.set(chunk.screen, f);
    }
    if (f.parts[chunk.index] === null) {
      f.parts[chunk.index] = chunk.bytes;
      f.got++;
    }
    if (f.got < f.count) return null;
    this.frames.delete(chunk.screen);
    let total = 0;
    for (const p of f.parts) total += p?.length ?? 0;
    const out = new Uint8Array(total);
    let at = 0;
    for (const p of f.parts) {
      if (!p) continue;
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
}

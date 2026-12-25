// MASCHINE+ DAEMON ⇄ APP — the protocol contract, pinned in the CI unit lane.
//
// The app's `maschine-protocol.ts` is the single source of truth for the wire
// protocol. The daemon in packages/maschine-plus (Go) mirrors it. Go is not in
// any CI lane, so the two meet here, in a file both sides read:
//
//   packages/maschine-plus/testdata/protocol-vectors.json
//
// This test rebuilds every vector with the APP'S OWN encoders and decoders and
// fails if the committed file differs. The Go tests (`task maschine:test`, local
// only) read the same file and check the daemon decodes each app→device vector
// to the same fields, and encodes each device→app vector to the same bytes.
//
// So a protocol change on the app side reddens THIS test first; re-accept with
//
//   UPDATE_MASCHINE_VECTORS=1 flox activate -- task test:scripts
//
// review the JSON diff, then run `task maschine:test` and update the daemon
// until it is green too.
//
// WHAT THIS CANNOT SEE: whether the daemon was re-run after an accept (Go runs
// locally only), and delivery itself. The port names, the WebSocket URL and the
// video numbers are pinned as constants, but nothing here opens a port.

import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MASCHINE_BUTTON_CHANNEL,
  MASCHINE_ENCODER_CC_BASE,
  MASCHINE_FLAG_BITS,
  MASCHINE_LED_COUNT,
  MASCHINE_LED_PAD,
  MASCHINE_LED_REPORT_SPLIT,
  MASCHINE_NAV_CC,
  MASCHINE_PAD_CHANNEL,
  MASCHINE_PALETTE_WHITE,
  MASCHINE_PORT_NAMES,
  MaschineButton,
  MaschineLed,
  MaschineLedState,
  frameButton,
  frameOverlay,
  frameScreenAccent,
  MASCHINE_OVERLAY_MAX,
  frameEncoderTurn,
  frameLeds,
  frameNavTurn,
  framePad,
  maschineLedByte,
  MASCHINE_SEQ_MOD,
  MASCHINE_SYSEX_CHUNK_BYTES,
  MASCHINE_VIDEO,
  MASCHINE_VIDEO_WS_URL,
  MASCHINE_FRAME_HEADER_BYTES,
  MASCHINE_FRAME_MAGIC,
  MASCHINE_LABEL_MAX,
  MASCHINE_MIDI_CHANNEL,
  MASCHINE_POSITION_MAX,
  MASCHINE_PROTOCOL_VERSION,
  MASCHINE_SYSEX_HEADER,
  MASCHINE_TITLE_MAX,
  MASCHINE_VALUE_TEXT_MAX,
  MaschineCmd,
  MaschineChunkAssembler,
  MaschineFrameFormat,
  MaschineFrameResult,
  MaschineScreenMode,
  chunkMaschineFrame,
  decodeMaschineMessage,
  decodeMaschineSysex,
  frameFrameAck,
  frameHello,
  frameMaschineSysex,
  frameScreenMode,
  frameSlotClear,
  frameSlotLegend,
  frameSlotValue,
  pack8to7,
  packMaschineFrame,
  readMaschineFrameHeader,
  unpack7to8,
} from '../packages/web/src/lib/control/maschine/maschine-protocol';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VECTORS = join(ROOT, 'packages/maschine-plus/testdata/protocol-vectors.json');

const bytes = (u: Uint8Array | readonly number[]): number[] => Array.from(u);

/** A decoded message with any byte array as a plain list, so it reads the same
 *  in JSON from both sides. */
function plain<T>(m: T): T {
  if (!m || typeof m !== 'object') return m;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(m)) out[k] = v instanceof Uint8Array ? Array.from(v) : v;
  return out as T;
}

/** A recognisable, non-repeating payload with every top bit pattern. */
const pattern = (n: number): Uint8Array => Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 0xff);

function build() {
  const appToDevice = [
    ['hello', frameHello()],
    ['legend slot 0', frameSlotLegend(0, '#ff8800', 'Cutoff')],
    ['legend slot 7, label truncated to the limit', frameSlotLegend(7, '#00ff7f', 'A very long parameter label')],
    ['legend, unparseable colour reads as white', frameSlotLegend(3, 'not-a-colour', 'Res')],
    ['legend, non-ASCII becomes ?', frameSlotLegend(1, '#123456', 'Wärme ★')],
    ['legend, empty label', frameSlotLegend(2, '#000000', '')],
    ['value slot 0 mid', frameSlotValue(0, 8192, '1.2 kHz')],
    ['value slot 4 max, text truncated', frameSlotValue(4, MASCHINE_POSITION_MAX, '123456789012345')],
    ['value slot 5 clamped below 0', frameSlotValue(5, -10, '-inf dB')],
    ['value slot 6 clamped above max', frameSlotValue(6, 99999, '')],
    ['clear slot 2', frameSlotClear(2)],
    ['screen 0 legends', frameScreenMode(0, MaschineScreenMode.Legends)],
    ['screen 1 video with title', frameScreenMode(1, MaschineScreenMode.Video, 'RECORDERBOX')],
    ['screen 1 title truncated', frameScreenMode(1, MaschineScreenMode.Video, 'X'.repeat(40))],
    ['screen 0 eight legends', frameScreenMode(0, MaschineScreenMode.Legends8, 'TIDYVCO')],
    ['screen 1 picture only', frameScreenMode(1, MaschineScreenMode.Picture, 'OUTPUT')],
    ['accent screen 0 lane orange', frameScreenAccent(0, '#ff7a10')],
    ['overlay screen 1 range', frameOverlay(1, '#fff020', 'C4 - D#5')],
    ['overlay cleared', frameOverlay(0, '#ffffff', '')],
    ['overlay truncated to the limit', frameOverlay(0, '#20ff40', 'A message that is far too long to fit')],
    ['leds: one pad, bright flashing orange', frameLeds(MASCHINE_LED_PAD + 5, [maschineLedByte(2, MaschineLedState.BrightFlash)])],
    ['leds: CHANNEL and PLUGIN, dim white then off', frameLeds(0, [maschineLedByte(MASCHINE_PALETTE_WHITE, MaschineLedState.Dim), 0])],
    ['leds: a run past the last LED is cut', frameLeds(MASCHINE_LED_COUNT - 2, [1, 2, 3, 4])],
    ['leds: colour 0 is off whatever the state', frameLeds(12, [maschineLedByte(0, MaschineLedState.Bright)])],
  ].map(([name, frame]) => {
    const f = frame as Uint8Array;
    return { name: name as string, bytes: bytes(f), decoded: plain(decodeMaschineSysex(f)) };
  });

  const helloReply = frameMaschineSysex(MaschineCmd.HelloReply, [MASCHINE_PROTOCOL_VERSION]);
  const encoderCases: Array<[number, number]> = [
    [0, 1],
    [0, -1],
    [3, 4],
    [7, -4],
    [5, 2],
    [4, -3],
  ];
  const deviceToApp = [
    { name: 'hello reply', bytes: bytes(helloReply), decoded: decodeMaschineMessage(helloReply, 8) },
    ...encoderCases.map(([slot, delta]) => {
      const msg = bytes(frameEncoderTurn(slot, delta));
      return {
        name: `encoder ${slot} ${delta > 0 ? '+' : ''}${delta}`,
        bytes: msg,
        decoded: decodeMaschineMessage(msg, 8),
      };
    }),
    ...([1, -1, 3, -63] as const).map((delta) => {
      const msg = bytes(frameNavTurn(delta));
      return { name: `4-D encoder ${delta > 0 ? '+' : ''}${delta}`, bytes: msg, decoded: decodeMaschineMessage(msg, 8) };
    }),
    ...(
      [
        ['CHANNEL pressed', MaschineButton.CHANNEL, true],
        ['CHANNEL released', MaschineButton.CHANNEL, false],
        ['button 8 pressed (bit 7)', MaschineButton.BUTTON_8, true],
        ['4-D encoder pushed', MaschineButton.PUSH_ENCODER, true],
        ['PLAY pressed', MaschineButton.PLAY, true],
      ] as const
    ).map(([name, id, down]) => {
      const msg = bytes(frameButton(id, down));
      return { name, bytes: msg, decoded: decodeMaschineMessage(msg, 8) };
    }),
    ...(
      [
        ['pad 0 (top left) hit hard', 0, true, 127],
        ['pad 15 hit softly', 15, true, 1],
        ['pad 15 released', 15, false, 0],
      ] as const
    ).map(([name, pad, down, velocity]) => {
      const msg = bytes(framePad(pad, down, velocity));
      return { name, bytes: msg, decoded: decodeMaschineMessage(msg, 8) };
    }),
    ...(
      [
        ['ack screen 0 seq 5 shown', 0, 5, MaschineFrameResult.Shown],
        ['ack screen 1 seq 127 dropped', 1, 127, MaschineFrameResult.Dropped],
      ] as const
    ).map(([name, screen, seq, result]) => {
      const ack = frameFrameAck(screen, seq, result);
      return { name, bytes: bytes(ack), decoded: decodeMaschineMessage(ack, 8) };
    }),
  ];

  // 8-to-7 packing, both ways. The first is the protocol's own worked example.
  const packing = [
    [0x80, 0x01, 0xff, 0x7f, 0x00, 0x81, 0x40],
    [],
    [0xff],
    [0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80],
    bytes(pattern(20)),
  ].map((raw) => {
    const packed = pack8to7(raw);
    return { raw, packed, unpacked: bytes(unpack7to8(packed)) };
  });

  // Whole PTMF packets cut into SysEx chunks, and the app's own assembler
  // putting them back together.
  const chunked = [
    { name: 'one chunk: screen 1 seq 5, 4-byte payload', screen: 1, seq: 5, payload: [0xff, 0xd8, 0xff, 0xd9] },
    { name: 'exactly one full chunk', screen: 0, seq: 0, payload: bytes(pattern(MASCHINE_SYSEX_CHUNK_BYTES - 16)) },
    { name: 'three chunks, short last one', screen: 0, seq: 127, payload: bytes(pattern(600)) },
  ].map((c) => {
    const packet = packMaschineFrame(
      c.screen,
      MaschineFrameFormat.Jpeg,
      MASCHINE_VIDEO.width,
      MASCHINE_VIDEO.height,
      c.seq,
      Uint8Array.from(c.payload),
    );
    const messages = chunkMaschineFrame(c.screen, c.seq, packet);
    const assembler = new MaschineChunkAssembler();
    let assembled: Uint8Array | null = null;
    for (const m of messages) {
      const d = decodeMaschineSysex(m);
      if (d?.cmd === 'frameChunk') assembled = assembler.push(d) ?? assembled;
    }
    return {
      name: c.name,
      screen: c.screen,
      seq: c.seq,
      packet: bytes(packet),
      chunks: messages.map((m) => ({ bytes: bytes(m), decoded: plain(decodeMaschineSysex(m)) })),
      assembled: assembled ? bytes(assembled) : null,
    };
  });

  const frames = [
    { name: 'right 480x272 seq 5, tiny payload', screen: 1, width: 480, height: 272, seq: 5, payload: [0xff, 0xd8, 0xff, 0xd9] },
    { name: 'left 320x240 seq 0, empty payload', screen: 0, width: 320, height: 240, seq: 0, payload: [] as number[] },
    { name: 'left seq 200 wraps to 72', screen: 0, width: 480, height: 272, seq: 200, payload: [1, 2, 3] },
  ].map((f) => {
    const packet = packMaschineFrame(f.screen, MaschineFrameFormat.Jpeg, f.width, f.height, f.seq, Uint8Array.from(f.payload));
    return { ...f, format: MaschineFrameFormat.Jpeg, bytes: bytes(packet), header: readMaschineFrameHeader(packet) };
  });

  return {
    _source:
      'Generated by scripts/maschine-plus-protocol-vectors.test.ts from the app encoders in ' +
      'packages/web/src/lib/control/maschine/maschine-protocol.ts. Do not edit by hand: ' +
      're-accept with UPDATE_MASCHINE_VECTORS=1 flox activate -- task test:scripts, then run task maschine:test.',
    constants: {
      version: MASCHINE_PROTOCOL_VERSION,
      midiChannel: MASCHINE_MIDI_CHANNEL,
      encoderCcBase: MASCHINE_ENCODER_CC_BASE,
      navCc: MASCHINE_NAV_CC,
      buttonChannel: MASCHINE_BUTTON_CHANNEL,
      padChannel: MASCHINE_PAD_CHANNEL,
      button: MaschineButton,
      flagBits: MASCHINE_FLAG_BITS,
      led: MaschineLed,
      ledPad: MASCHINE_LED_PAD,
      ledCount: MASCHINE_LED_COUNT,
      ledReportSplit: MASCHINE_LED_REPORT_SPLIT,
      ledState: MaschineLedState,
      sysexHeader: bytes(MASCHINE_SYSEX_HEADER),
      cmd: MaschineCmd,
      screenMode: MaschineScreenMode,
      labelMax: MASCHINE_LABEL_MAX,
      valueTextMax: MASCHINE_VALUE_TEXT_MAX,
      titleMax: MASCHINE_TITLE_MAX,
      overlayMax: MASCHINE_OVERLAY_MAX,
      positionMax: MASCHINE_POSITION_MAX,
      frameMagic: bytes(MASCHINE_FRAME_MAGIC),
      frameHeaderBytes: MASCHINE_FRAME_HEADER_BYTES,
      frameFormat: MaschineFrameFormat,
      frameResult: MaschineFrameResult,
      seqMod: MASCHINE_SEQ_MOD,
      sysexChunkBytes: MASCHINE_SYSEX_CHUNK_BYTES,
      video: MASCHINE_VIDEO,
      videoWsUrl: MASCHINE_VIDEO_WS_URL,
      portNames: MASCHINE_PORT_NAMES,
    },
    appToDevice,
    deviceToApp,
    frames,
    packing,
    chunked,
  };
}

/** JSON with every list of numbers on one line, so a byte vector reads as one
 *  line in a diff. */
function format(v: unknown): string {
  return `${JSON.stringify(v, null, 2).replace(/\[\s*(-?\d+(?:,\s*-?\d+)*)\s*\]/g, (_, list: string) => `[${list.split(/,\s*/).join(', ')}]`)}\n`;
}

describe('Maschine+ daemon protocol vectors', () => {
  it('the committed vectors are what the app encoders produce today', () => {
    const expected = format(build());
    if (process.env.UPDATE_MASCHINE_VECTORS === '1') writeFileSync(VECTORS, expected);
    const committed = readFileSync(VECTORS, 'utf8');
    expect(
      committed,
      'packages/maschine-plus/testdata/protocol-vectors.json is stale: the app protocol changed. ' +
        'Re-accept with UPDATE_MASCHINE_VECTORS=1, review the diff, then update the daemon until task maschine:test passes.',
    ).toBe(expected);
  });

  it('every vector decodes with the app decoders (no null hides in the file)', () => {
    const v = build();
    for (const m of v.appToDevice) expect(m.decoded, m.name).not.toBeNull();
    for (const m of v.deviceToApp) expect(m.decoded, m.name).not.toBeNull();
    for (const f of v.frames) expect(f.header, f.name).not.toBeNull();
    for (const c of v.chunked) {
      expect(c.assembled, `${c.name}: the app's assembler`).toEqual(c.packet);
      for (const k of c.chunks) expect(k.decoded, c.name).not.toBeNull();
    }
    for (const p of v.packing) expect(p.unpacked).toEqual(p.raw);
  });

  it("the packing matches the protocol's worked example", () => {
    expect(pack8to7([0x80, 0x01, 0xff, 0x7f, 0x00, 0x81, 0x40])).toEqual([
      0x25, 0x00, 0x01, 0x7f, 0x7f, 0x00, 0x01, 0x40,
    ]);
    expect(
      bytes(packMaschineFrame(1, MaschineFrameFormat.Jpeg, 480, 272, 5, Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]))),
    ).toEqual([0x50, 0x54, 0x4d, 0x46, 0x01, 0x01, 0xe0, 0x01, 0x10, 0x01, 0x05, 0x00, 0x04, 0x00, 0x00, 0x00, 0xff, 0xd8, 0xff, 0xd9]);
  });
});

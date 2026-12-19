import { describe, expect, it } from 'vitest';
import {
  MASCHINE_ENCODER_CC_BASE,
  MASCHINE_FRAME_HEADER_BYTES,
  MASCHINE_LABEL_MAX,
  MASCHINE_POSITION_MAX,
  MaschineCmd,
  MaschineFrameFormat,
  MaschineScreenMode,
  asciiBytes,
  decodeMaschineMessage,
  decodeMaschineSysex,
  decodeRelative,
  fracToPosition,
  frameHello,
  frameMaschineSysex,
  frameScreenMode,
  frameSlotClear,
  frameSlotLegend,
  frameSlotValue,
  hexToRgb,
  packMaschineFrame,
  readMaschineFrameHeader,
} from './maschine-protocol';

function is7BitBody(frame: Uint8Array): boolean {
  return frame.slice(1, -1).every((b) => b < 0x80);
}

describe('maschine protocol — sysex framing', () => {
  it('frames with F0 7D P T M … F7 and a 7-bit body', () => {
    const f = frameHello();
    expect([...f]).toEqual([0xf0, 0x7d, 0x50, 0x54, 0x4d, MaschineCmd.Hello, 0xf7]);
  });

  it('cannot be mistaken for a PTZ helper frame, nor mistake one for ours', () => {
    // $lib/audio/ptz-midi.ts frames are F0 7D 'P' 'T' 'Z' …
    const ptz = Uint8Array.from([0xf0, 0x7d, 0x50, 0x54, 0x5a, 0x01, 0x00, 0xf7]);
    expect(decodeMaschineSysex(ptz)).toBeNull();
    expect(decodeMaschineMessage(ptz, 8)).toBeNull();
    expect(frameHello()[4]).not.toBe(0x5a);
  });

  it('round-trips a legend, keeping full 8-bit colour through a 7-bit body', () => {
    const f = frameSlotLegend(5, '#ff8001', 'Cutoff');
    expect(is7BitBody(f)).toBe(true);
    expect(decodeMaschineSysex(f)).toEqual({
      cmd: 'slotLegend',
      slot: 5,
      rgb: [255, 128, 1],
      label: 'Cutoff',
    });
  });

  it('truncates a long label and replaces non-ASCII, so both ends agree', () => {
    const f = frameSlotLegend(0, '#000000', 'Résonance of the filter stage');
    const msg = decodeMaschineSysex(f);
    expect(msg?.cmd).toBe('slotLegend');
    if (msg?.cmd !== 'slotLegend') return;
    expect(msg.label).toHaveLength(MASCHINE_LABEL_MAX);
    expect(msg.label.startsWith('R?sonance')).toBe(true);
  });

  it('round-trips a value at both ends of the 14-bit range', () => {
    for (const pos of [0, 1, 8191, MASCHINE_POSITION_MAX]) {
      const f = frameSlotValue(7, pos, '-12.0 dB');
      expect(is7BitBody(f)).toBe(true);
      expect(decodeMaschineSysex(f)).toEqual({
        cmd: 'slotValue',
        slot: 7,
        position: pos,
        text: '-12.0 dB',
      });
    }
  });

  it('clamps an out-of-range position instead of corrupting the frame', () => {
    const msg = decodeMaschineSysex(frameSlotValue(0, 99999, ''));
    expect(msg).toEqual({ cmd: 'slotValue', slot: 0, position: MASCHINE_POSITION_MAX, text: '' });
  });

  it('round-trips clear and screen mode', () => {
    expect(decodeMaschineSysex(frameSlotClear(3))).toEqual({ cmd: 'slotClear', slot: 3 });
    expect(decodeMaschineSysex(frameScreenMode(1, MaschineScreenMode.Video, 'RECORDERBOX'))).toEqual({
      cmd: 'screenMode',
      screen: 1,
      mode: MaschineScreenMode.Video,
      title: 'RECORDERBOX',
    });
  });

  it('rejects foreign, truncated and unknown frames', () => {
    expect(decodeMaschineSysex(Uint8Array.from([0xf0, 0x00, 0x21, 0x45, 0x01, 0xf7]))).toBeNull();
    expect(decodeMaschineSysex(frameSlotValue(0, 0, '').slice(0, -1))).toBeNull();
    expect(decodeMaschineSysex(frameMaschineSysex(MaschineCmd.SlotValue, [0]))).toBeNull();
    expect(decodeMaschineSysex(frameMaschineSysex(0x7f))).toBeNull();
  });
});

describe('maschine protocol — helpers', () => {
  it('maps fractions to positions, treating garbage as zero', () => {
    expect(fracToPosition(0)).toBe(0);
    expect(fracToPosition(1)).toBe(MASCHINE_POSITION_MAX);
    expect(fracToPosition(2)).toBe(MASCHINE_POSITION_MAX);
    expect(fracToPosition(-1)).toBe(0);
    expect(fracToPosition(Number.NaN)).toBe(0);
  });

  it('parses hex colours and falls back to white', () => {
    expect(hexToRgb('#102030')).toEqual([16, 32, 48]);
    expect(hexToRgb('102030')).toEqual([16, 32, 48]);
    expect(hexToRgb('nope')).toEqual([255, 255, 255]);
  });

  it('caps ascii at the limit', () => {
    expect(asciiBytes('abcdef', 3)).toEqual([0x61, 0x62, 0x63]);
  });
});

describe('maschine protocol — inbound', () => {
  it('decodes relative CC in both directions', () => {
    expect(decodeRelative(1)).toBe(1);
    expect(decodeRelative(63)).toBe(63);
    expect(decodeRelative(127)).toBe(-1);
    expect(decodeRelative(65)).toBe(-63);
    expect(decodeRelative(0)).toBe(0);
    expect(decodeRelative(64)).toBe(0);
  });

  it('maps encoder CCs to slots and ignores CCs outside the encoder range', () => {
    const cc = (n: number, v: number) => [0xb0, MASCHINE_ENCODER_CC_BASE + n, v];
    expect(decodeMaschineMessage(cc(0, 1), 8)).toEqual({ kind: 'encoder', slot: 0, delta: 1 });
    expect(decodeMaschineMessage(cc(7, 126), 8)).toEqual({ kind: 'encoder', slot: 7, delta: -2 });
    expect(decodeMaschineMessage(cc(8, 1), 8)).toBeNull();
    expect(decodeMaschineMessage(cc(-1, 1), 8)).toBeNull();
  });

  it('drops a zero delta and a CC on another channel', () => {
    expect(decodeMaschineMessage([0xb0, MASCHINE_ENCODER_CC_BASE, 0], 8)).toBeNull();
    expect(decodeMaschineMessage([0xb1, MASCHINE_ENCODER_CC_BASE, 1], 8)).toBeNull();
  });

  it('decodes the hello reply', () => {
    const reply = frameMaschineSysex(MaschineCmd.HelloReply, [1, 0]);
    expect(decodeMaschineMessage(reply, 8)).toEqual({ kind: 'hello', version: 1 });
  });
});

describe('maschine protocol — video frames', () => {
  it('packs a self-describing header ahead of the payload', () => {
    const payload = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
    const packet = packMaschineFrame(1, MaschineFrameFormat.Jpeg, 480, 272, payload);
    expect(packet.length).toBe(MASCHINE_FRAME_HEADER_BYTES + payload.length);
    expect(readMaschineFrameHeader(packet)).toEqual({
      screen: 1,
      format: MaschineFrameFormat.Jpeg,
      width: 480,
      height: 272,
      length: 4,
    });
    expect([...packet.slice(MASCHINE_FRAME_HEADER_BYTES)]).toEqual([...payload]);
  });

  it('reads a header at an offset inside a larger stream', () => {
    const a = packMaschineFrame(0, MaschineFrameFormat.Jpeg, 480, 272, new Uint8Array(3));
    const b = packMaschineFrame(1, MaschineFrameFormat.Jpeg, 480, 272, new Uint8Array(5));
    const stream = new Uint8Array(a.length + b.length);
    stream.set(a, 0);
    stream.set(b, a.length);
    expect(readMaschineFrameHeader(stream, a.length)?.screen).toBe(1);
    expect(readMaschineFrameHeader(stream, a.length)?.length).toBe(5);
  });

  it('refuses a short buffer and a wrong magic', () => {
    expect(readMaschineFrameHeader(new Uint8Array(4))).toBeNull();
    expect(readMaschineFrameHeader(new Uint8Array(MASCHINE_FRAME_HEADER_BYTES))).toBeNull();
  });
});

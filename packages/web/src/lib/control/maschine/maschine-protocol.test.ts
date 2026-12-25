import { describe, expect, it } from 'vitest';
import {
  MASCHINE_ENCODER_CC_BASE,
  MASCHINE_FRAME_HEADER_BYTES,
  MASCHINE_LABEL_MAX,
  MASCHINE_POSITION_MAX,
  MASCHINE_PORT_NAMES,
  MASCHINE_SYSEX_CHUNK_BYTES,
  MASCHINE_VIDEO,
  MASCHINE_VIDEO_WS_URL,
  MaschineChunkAssembler,
  MaschineCmd,
  MaschineFrameFormat,
  MaschineFrameResult,
  MaschineScreenMode,
  asciiBytes,
  chunkMaschineFrame,
  frameFrameAck,
  pack8to7,
  unpack7to8,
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
    // CC 14 + 8 is the 4-D encoder's turn, not a ninth encoder
    expect(decodeMaschineMessage(cc(8, 1), 8)).toEqual({ kind: 'nav', delta: 1 });
    expect(decodeMaschineMessage(cc(9, 1), 8)).toBeNull();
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
  it('packs a self-describing 16-byte header ahead of the payload (byte vector)', () => {
    const payload = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
    const packet = packMaschineFrame(1, MaschineFrameFormat.Jpeg, 480, 272, 5, payload);
    expect(MASCHINE_FRAME_HEADER_BYTES).toBe(16);
    expect([...packet]).toEqual([
      0x50, 0x54, 0x4d, 0x46, // 'PTMF'
      0x01, // screen
      0x01, // format: JPEG
      0xe0, 0x01, // width 480, little-endian
      0x10, 0x01, // height 272
      0x05, // seq
      0x00, // reserved
      0x04, 0x00, 0x00, 0x00, // payload length 4
      0xff, 0xd8, 0xff, 0xd9,
    ]);
    expect(readMaschineFrameHeader(packet)).toEqual({
      screen: 1,
      format: MaschineFrameFormat.Jpeg,
      width: 480,
      height: 272,
      seq: 5,
      length: 4,
    });
  });

  it('keeps seq to seven bits so it fits a SysEx chunk and the ack unchanged', () => {
    const packet = packMaschineFrame(0, MaschineFrameFormat.Jpeg, 480, 272, 130, new Uint8Array(0));
    expect(readMaschineFrameHeader(packet)?.seq).toBe(2);
  });

  it('reads a header at an offset inside a larger stream', () => {
    const a = packMaschineFrame(0, MaschineFrameFormat.Jpeg, 480, 272, 0, new Uint8Array(3));
    const b = packMaschineFrame(1, MaschineFrameFormat.Jpeg, 480, 272, 1, new Uint8Array(5));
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

  it('keeps the picture numbers the device agreed to', () => {
    expect(MASCHINE_VIDEO.width).toBe(480);
    expect(MASCHINE_VIDEO.height).toBe(272);
    expect(MASCHINE_VIDEO.visibleHeight).toBeLessThanOrEqual(MASCHINE_VIDEO.height);
    expect(MASCHINE_VIDEO.maxFps).toBeLessThanOrEqual(15);
    expect(MASCHINE_VIDEO.inFlight).toBe(1);
    expect(MASCHINE_VIDEO_WS_URL).toBe('ws://192.168.99.1:7177/ptm');
  });
});

describe('maschine protocol — 8-to-7 packing', () => {
  it('packs a group of seven with their top bits first (byte vector)', () => {
    expect(pack8to7([0x80, 0x01, 0xff, 0x7f, 0x00, 0x81, 0x40])).toEqual([
      0b0100101, // top bits of bytes 0, 2 and 5
      0x00, 0x01, 0x7f, 0x7f, 0x00, 0x01, 0x40,
    ]);
  });

  it('packs a short last group into k + 1 bytes (byte vector)', () => {
    expect(pack8to7([0xff, 0xd8, 0xff, 0xd9, 0x00, 0x10, 0x4a, 0x46, 0x49])).toEqual([
      0b0001111, 0x7f, 0x58, 0x7f, 0x59, 0x00, 0x10, 0x4a,
      0b0000000, 0x46, 0x49,
    ]);
  });

  it('round-trips every byte value and every length', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    for (let n = 0; n <= 20; n++) {
      const slice = all.subarray(256 - n);
      const packed = pack8to7(slice);
      expect(packed.length).toBe(n + Math.ceil(n / 7));
      expect(packed.every((b) => b < 0x80)).toBe(true);
      expect([...unpack7to8(packed)]).toEqual([...slice]);
    }
    expect([...unpack7to8(pack8to7(all))]).toEqual([...all]);
  });
});

describe('maschine protocol — video over SysEx', () => {
  it('frames a one-chunk packet (byte vector)', () => {
    const packet = Uint8Array.from([0x50, 0x54, 0x4d, 0x46, 0x80]);
    const chunks = chunkMaschineFrame(1, 9, packet);
    expect(chunks).toHaveLength(1);
    expect([...chunks[0]]).toEqual([
      0xf0, 0x7d, 0x50, 0x54, 0x4d, MaschineCmd.FrameChunk,
      0x01, // screen
      0x09, // seq
      0x00, 0x00, // chunk 0
      0x00, 0x01, // of 1
      0b10000, 0x50, 0x54, 0x4d, 0x46, 0x00, // packed slice
      0xf7,
    ]);
  });

  it('does not collide with any other PTM command', () => {
    const values = Object.values(MaschineCmd);
    expect(new Set(values).size).toBe(values.length);
    expect(MaschineCmd.FrameChunk).toBe(0x30);
    expect(MaschineCmd.FrameAck).toBe(0x31);
  });

  it('cuts a real-sized packet into ordered chunks that reassemble exactly', () => {
    const payload = Uint8Array.from({ length: 1000 }, (_, i) => (i * 37) & 0xff);
    const packet = packMaschineFrame(0, MaschineFrameFormat.Jpeg, 480, 272, 3, payload);
    const chunks = chunkMaschineFrame(0, 3, packet);
    expect(chunks).toHaveLength(Math.ceil(packet.length / MASCHINE_SYSEX_CHUNK_BYTES));
    const asm = new MaschineChunkAssembler();
    let whole: Uint8Array | null = null;
    chunks.forEach((c, i) => {
      expect(c.slice(1, -1).every((b) => b < 0x80)).toBe(true);
      const msg = decodeMaschineSysex(c);
      expect(msg?.cmd).toBe('frameChunk');
      if (msg?.cmd !== 'frameChunk') return;
      expect(msg.index).toBe(i);
      expect(msg.count).toBe(chunks.length);
      whole = asm.push(msg);
      if (i < chunks.length - 1) expect(whole).toBeNull();
    });
    expect([...(whole ?? [])]).toEqual([...packet]);
  });

  it('writes chunk index and count as two 7-bit bytes, high first', () => {
    const packet = new Uint8Array(MASCHINE_SYSEX_CHUNK_BYTES * 200);
    const chunks = chunkMaschineFrame(0, 0, packet);
    const last = decodeMaschineSysex(chunks[chunks.length - 1]);
    expect(last).toMatchObject({ cmd: 'frameChunk', index: 199, count: 200 });
    expect([...chunks[199].slice(8, 12)]).toEqual([0x01, 0x47, 0x01, 0x48]);
  });

  /** Decoded chunks of one packet (or of that many zero bytes), for the
   *  reassembly tests. */
  function chunksOf(screen: number, seq: number, packet: number | Uint8Array) {
    const bytes = typeof packet === 'number' ? new Uint8Array(packet) : packet;
    return chunkMaschineFrame(screen, seq, bytes).map((c) => {
      const m = decodeMaschineSysex(c);
      if (m?.cmd !== 'frameChunk') throw new Error('bad chunk');
      return m;
    });
  }

  it('drops an incomplete frame when a newer seq starts on the same screen', () => {
    const dropped: Array<[number, number]> = [];
    const asm = new MaschineChunkAssembler((screen, seq) => dropped.push([screen, seq]));
    const old = chunksOf(0, 1, 600);
    const next = chunksOf(0, 2, 10);
    expect(asm.push(old[0])).toBeNull();
    expect(asm.push(next[0])?.length).toBe(10);
    expect(dropped).toEqual([[0, 1]]);
  });

  it("ignores a dropped frame's late chunks, as the daemon does", () => {
    // ⚠ The discriminating case: every chunk of seq 1 arrives after it was given
    // up. An assembler that restarts on a seq change would rebuild it whole,
    // so one frame would be both acked Dropped and shown.
    const dropped: Array<[number, number]> = [];
    const asm = new MaschineChunkAssembler((screen, seq) => dropped.push([screen, seq]));
    const old = chunksOf(0, 1, 600);
    asm.push(old[0]);
    asm.push(chunksOf(0, 2, 10)[0]);
    for (const c of old) expect(asm.push(c)).toBeNull();
    expect(dropped).toEqual([[0, 1]]);
    // A chunk with any other seq ends the ignoring, so seq 1 can come back
    // after the 7-bit counter wraps.
    asm.push(chunksOf(0, 3, 600)[0]);
    let whole: Uint8Array | null = null;
    for (const c of old) whole = asm.push(c) ?? whole;
    expect(whole?.length).toBe(600);
    expect(dropped).toEqual([[0, 1], [0, 3]]);
  });

  it('keeps each screen separate', () => {
    const dropped: Array<[number, number]> = [];
    const asm = new MaschineChunkAssembler((screen, seq) => dropped.push([screen, seq]));
    const left = chunksOf(0, 4, 600);
    const right = chunksOf(1, 9, 10);
    asm.push(left[0]);
    expect(asm.push(right[0])?.length).toBe(10);
    asm.push(left[1]);
    expect(asm.push(left[2])?.length).toBe(600);
    expect(dropped).toEqual([]);
  });

  it('gives up a frame on a bad chunk and ignores the rest of it', () => {
    const dropped: Array<[number, number]> = [];
    const asm = new MaschineChunkAssembler((screen, seq) => dropped.push([screen, seq]));
    const frame = chunksOf(0, 5, 600);
    asm.push(frame[0]);
    // The count changes mid-frame.
    expect(asm.push({ ...frame[1], count: 4 })).toBeNull();
    expect(dropped).toEqual([[0, 5]]);
    expect(asm.push(frame[1])).toBeNull();
    expect(asm.push(frame[2])).toBeNull();
    // A short slice that is not the last one.
    const short = chunksOf(0, 6, 600);
    expect(asm.push({ ...short[0], bytes: short[0].bytes.subarray(1) })).toBeNull();
    // An index past the count, and a count of zero.
    expect(asm.push({ ...chunksOf(0, 7, 10)[0], index: 1 })).toBeNull();
    expect(asm.push({ ...chunksOf(0, 8, 10)[0], count: 0 })).toBeNull();
    expect(dropped).toEqual([[0, 5], [0, 6], [0, 7], [0, 8]]);
  });

  it('keeps the first copy of a repeated chunk', () => {
    const asm = new MaschineChunkAssembler();
    const payload = Uint8Array.from({ length: 600 }, (_, i) => i & 0xff);
    const packet = packMaschineFrame(0, MaschineFrameFormat.Jpeg, 480, 272, 2, payload);
    const [a, b, c] = chunksOf(0, 2, packet);
    asm.push(a);
    asm.push({ ...a, bytes: new Uint8Array(a.bytes.length) });
    asm.push(b);
    expect([...(asm.push(c) ?? [])]).toEqual([...packet]);
  });
});

describe('maschine protocol — frame ack and port names', () => {
  it('decodes a frame ack from the device (byte vector)', () => {
    const ack = frameFrameAck(1, 9, MaschineFrameResult.Shown);
    expect([...ack]).toEqual([0xf0, 0x7d, 0x50, 0x54, 0x4d, 0x31, 0x01, 0x09, 0x00, 0xf7]);
    expect(decodeMaschineMessage(ack, 8)).toEqual({ kind: 'frameAck', screen: 1, seq: 9, result: 0 });
  });

  it('refuses a truncated frame ack', () => {
    expect(decodeMaschineMessage([0xf0, 0x7d, 0x50, 0x54, 0x4d, 0x31, 0x01, 0xf7], 8)).toBeNull();
  });

  it("names NI's own gadget, which a stock Maschine+ shares", () => {
    expect(MASCHINE_PORT_NAMES).toContain('MASCHINE Plus');
  });
});

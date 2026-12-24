// The frame pump against a fake engine and a fake link. Each "picture" the fake
// engine renders names the module that drew it, so a test can tell WHICH source
// a frame came from — the positive control that separates "frames arrive" from
// "frames of the assigned source arrive".

import { describe, expect, it } from 'vitest';
import {
  MASCHINE_FRAME_HEADER_BYTES,
  MASCHINE_VIDEO,
  MaschineFrameResult,
  readMaschineFrameHeader,
} from './maschine-protocol';
import {
  MaschineScreenPump,
  maschineCaptureIntervalMs,
  maschineFitRect,
  type MaschinePumpEngine,
} from './maschine-screen-pump';
import type { MaschineVideoLink, MaschineVideoTransport } from './maschine-video-link';

const enc = new TextEncoder();
const dec = new TextDecoder();

function rig(opts: { videoNodes?: string[]; transport?: MaschineVideoTransport; noEngine?: boolean } = {}) {
  const videoNodes = new Set(opts.videoNodes ?? ['vid-a', 'vid-b']);
  let clock = 0;
  let drawn: string | null = null;
  const leases = new Map<string, number>();
  const engine: MaschinePumpEngine = {
    canvas: { width: 1024, height: 768 },
    blitOutputToDrawingBuffer(id) {
      drawn = id;
    },
    outputTexture: (id) => (videoNodes.has(id) ? {} : null),
    acquireRenderLease(id) {
      leases.set(id, (leases.get(id) ?? 0) + 1);
      return () => leases.set(id, (leases.get(id) ?? 1) - 1);
    },
  };
  const pending: Array<() => void> = [];
  const sent: Array<{ screen: number; seq: number; packet: Uint8Array }> = [];
  let canSend = true;
  const link: MaschineVideoLink = {
    transport: opts.transport ?? 'websocket',
    canSend: () => canSend,
    send: (screen, seq, packet) => sent.push({ screen, seq, packet }),
    close: () => {},
    closed: false,
  };
  let linkUp = true;
  const told: Array<{ screen: number; jpeg: Uint8Array }> = [];
  const qualities: Array<number | undefined> = [];
  const pump = new MaschineScreenPump<{ screen: number; picture: string | null }>(
    {
      engine: () => (opts.noEngine ? null : engine),
      capture: (screen) => ({ screen, picture: drawn }),
      // Encoding resolves only when the test says so, so "still encoding" is a
      // state a test can hold the pump in.
      encode: (c, quality) =>
        new Promise((resolve) => {
          qualities.push(quality);
          pending.push(() => resolve(enc.encode(`jpeg:${c.picture}`)));
        }),
      link: () => (linkUp ? link : null),
      now: () => clock,
      onSent: (screen, jpeg) => told.push({ screen, jpeg }),
    },
    2,
  );
  return {
    pump,
    sent,
    told,
    leases,
    qualities,
    advance: (ms: number) => {
      clock += ms;
    },
    /** Finish every pending encode and let the pump send. */
    async encodeAll() {
      for (const f of pending.splice(0)) f();
      await Promise.resolve();
      await Promise.resolve();
    },
    setCanSend: (v: boolean) => {
      canSend = v;
    },
    setLinkUp: (v: boolean) => {
      linkUp = v;
    },
    pendingEncodes: () => pending.length,
    pictureOf: (i: number) =>
      dec.decode(sent[i].packet.subarray(MASCHINE_FRAME_HEADER_BYTES)).replace('jpeg:', ''),
  };
}

const FRAME = maschineCaptureIntervalMs('websocket') + 1;

describe('MaschineScreenPump — what it sends', () => {
  it('sends the assigned source to its screen, sized and tagged per the protocol', async () => {
    const r = rig();
    r.pump.setSources(['vid-a', null]);
    r.pump.tick();
    await r.encodeAll();
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0].screen).toBe(0);
    expect(r.pictureOf(0)).toBe('vid-a');
    expect(readMaschineFrameHeader(r.sent[0].packet)).toMatchObject({
      screen: 0,
      width: MASCHINE_VIDEO.width,
      height: MASCHINE_VIDEO.height,
      seq: 0,
    });
  });

  it('sends nothing to a screen on legends, nor for a source with no picture', async () => {
    const r = rig({ videoNodes: ['vid-a'] });
    r.pump.setSources([null, 'not-video']);
    for (let i = 0; i < 5; i++) {
      r.pump.tick();
      r.advance(FRAME);
    }
    await r.encodeAll();
    expect(r.sent).toHaveLength(0);
  });

  it('follows a change of source, and throws away a picture of the old one still encoding', async () => {
    const r = rig();
    r.pump.setSources(['vid-a', null]);
    r.pump.tick(); // vid-a captured, encoding
    r.pump.setSources(['vid-b', null]);
    r.advance(FRAME);
    r.pump.tick(); // vid-b captured straight away
    await r.encodeAll();
    expect(r.sent.map((_, i) => r.pictureOf(i))).toEqual(['vid-b']);
  });

  it('feeds two screens from two sources independently', async () => {
    const r = rig();
    r.pump.setSources(['vid-a', 'vid-b']);
    r.pump.tick();
    await r.encodeAll();
    const byScreen = Object.fromEntries(r.sent.map((s, i) => [s.screen, r.pictureOf(i)]));
    expect(byScreen).toEqual({ 0: 'vid-a', 1: 'vid-b' });
  });
});

describe('MaschineScreenPump — pacing', () => {
  it('keeps one frame in flight: nothing new until the ack, then the next goes', async () => {
    const r = rig();
    r.pump.setSources(['vid-a', null]);
    r.pump.tick();
    await r.encodeAll();
    for (let i = 0; i < 3; i++) {
      r.advance(FRAME);
      r.pump.tick();
    }
    await r.encodeAll();
    expect(r.sent).toHaveLength(1);
    r.pump.onAck(0, r.sent[0].seq, MaschineFrameResult.Shown);
    r.advance(FRAME);
    r.pump.tick();
    await r.encodeAll();
    expect(r.sent).toHaveLength(2);
    expect(readMaschineFrameHeader(r.sent[1].packet)?.seq).toBe(1);
    expect(r.pump.stats(0)).toMatchObject({ sent: 2, shown: 1 });
  });

  it('drops rather than queues while a frame is still encoding', async () => {
    const r = rig();
    r.pump.setSources(['vid-a', null]);
    r.pump.tick();
    for (let i = 0; i < 4; i++) {
      r.advance(FRAME);
      r.pump.tick();
    }
    expect(r.pendingEncodes()).toBe(1);
  });

  it('never captures one screen faster than maxFps, even with instant acks', async () => {
    const r = rig();
    r.pump.setSources(['vid-a', null]);
    // A 60 Hz ticker for one second, the device acking every frame at once.
    for (let t = 0; t < 60; t++) {
      r.pump.tick();
      await r.encodeAll();
      const last = r.sent.at(-1);
      if (last) r.pump.onAck(0, last.seq, MaschineFrameResult.Shown);
      r.advance(1000 / 60);
    }
    expect(r.sent.length).toBeLessThanOrEqual(MASCHINE_VIDEO.maxFps);
    expect(r.sent.length).toBeGreaterThanOrEqual(MASCHINE_VIDEO.maxFps - 1);
  });

  it('runs slower over the SysEx fallback', async () => {
    const r = rig({ transport: 'sysex' });
    r.pump.setSources(['vid-a', null]);
    for (let t = 0; t < 60; t++) {
      r.pump.tick();
      await r.encodeAll();
      const last = r.sent.at(-1);
      if (last) r.pump.onAck(0, last.seq, MaschineFrameResult.Shown);
      r.advance(1000 / 60);
    }
    expect(r.sent.length).toBeLessThanOrEqual(MASCHINE_VIDEO.sysexMaxFps);
  });

  it('gives up on a lost ack after the timeout, so the screen keeps moving', async () => {
    const r = rig();
    r.pump.setSources(['vid-a', null]);
    r.pump.tick();
    await r.encodeAll();
    r.advance(MASCHINE_VIDEO.ackTimeoutMs - 1);
    r.pump.tick();
    await r.encodeAll();
    expect(r.sent).toHaveLength(1);
    r.advance(1);
    r.pump.tick();
    await r.encodeAll();
    expect(r.sent).toHaveLength(2);
    expect(r.pump.stats(0)?.timedOut).toBe(1);
  });

  it('ignores an ack for a frame it is not waiting on', async () => {
    const r = rig();
    r.pump.setSources(['vid-a', null]);
    r.pump.tick();
    await r.encodeAll();
    r.pump.onAck(0, 99, MaschineFrameResult.Shown);
    r.pump.onAck(1, 0, MaschineFrameResult.Shown);
    r.advance(FRAME);
    r.pump.tick();
    await r.encodeAll();
    expect(r.sent).toHaveLength(1);
  });

  it('counts a device drop separately from a shown frame', async () => {
    const r = rig();
    r.pump.setSources(['vid-a', null]);
    r.pump.tick();
    await r.encodeAll();
    r.pump.onAck(0, 0, MaschineFrameResult.Dropped);
    expect(r.pump.stats(0)).toMatchObject({ shown: 0, deviceDropped: 1 });
  });

  it('waits while the link is busy, and discards an encode that finishes into a closed link', async () => {
    const r = rig();
    r.pump.setSources(['vid-a', null]);
    r.setCanSend(false);
    r.pump.tick();
    expect(r.pendingEncodes()).toBe(0);
    r.setCanSend(true);
    r.pump.tick();
    r.setLinkUp(false);
    await r.encodeAll();
    expect(r.sent).toHaveLength(0);
    expect(r.pump.stats(0)?.discarded).toBe(1);
  });
});

describe('MaschineScreenPump — render leases', () => {
  it('holds a lease on each assigned source, moves it on a change, and drops it on stop', () => {
    const r = rig();
    r.pump.setSources(['vid-a', null]);
    r.pump.tick();
    expect(r.leases.get('vid-a')).toBe(1);
    r.pump.setSources(['vid-b', null]);
    r.pump.tick();
    expect(r.leases.get('vid-a')).toBe(0);
    expect(r.leases.get('vid-b')).toBe(1);
    r.pump.stop();
    expect(r.leases.get('vid-b')).toBe(0);
  });

  it('sends nothing after stop, even for an encode already running', async () => {
    const r = rig();
    r.pump.setSources(['vid-a', null]);
    r.pump.tick();
    r.pump.stop();
    await r.encodeAll();
    r.advance(FRAME);
    r.pump.tick();
    expect(r.sent).toHaveLength(0);
  });
});

describe('maschineFitRect', () => {
  it('fits a 4:3 picture inside the visible rows, centred, never into the hidden two', () => {
    const f = maschineFitRect(1024, 768);
    expect(f.h).toBe(MASCHINE_VIDEO.visibleHeight);
    expect(f.y + f.h).toBeLessThanOrEqual(MASCHINE_VIDEO.visibleHeight);
    expect(f.w).toBe(360);
    expect(f.x).toBe(60);
  });

  it('fits a wide picture to the full width', () => {
    const f = maschineFitRect(1920, 1080);
    expect(f.w).toBe(MASCHINE_VIDEO.width);
    expect(f.y + f.h).toBeLessThanOrEqual(MASCHINE_VIDEO.visibleHeight);
  });

  it('fills the visible area for an unreadable source size', () => {
    expect(maschineFitRect(0, 0)).toEqual({ x: 0, y: 0, w: 480, h: 270 });
  });
});

describe('maschine screen pump — the face hears what went out', () => {
  it('tells onSent the exact JPEG of each frame sent, and nothing for a discarded one', async () => {
    const r = rig();
    r.pump.setSources(['vid-a', null]);
    r.pump.tick();
    await r.encodeAll();
    expect(r.told).toHaveLength(1);
    expect(r.told[0].screen).toBe(0);
    expect([...r.sent[0].packet.subarray(MASCHINE_FRAME_HEADER_BYTES)]).toEqual([...r.told[0].jpeg]);
    // A frame whose source changed while it was encoding is discarded, unseen.
    r.pump.onAck(0, readMaschineFrameHeader(r.sent[0].packet)!.seq, MaschineFrameResult.Shown);
    r.advance(1000);
    r.pump.tick();
    r.pump.setSources(['vid-b', null]);
    await r.encodeAll();
    expect(r.told).toHaveLength(1);
  });
});

describe('MaschineScreenPump — stills the app draws (the help pages)', () => {
  const still = (key: string, painted: string[] = []) => ({
    id: 'help',
    key,
    paint: (screen: number) => {
      painted.push(key);
      return { screen, picture: `help ${key}` };
    },
  });

  it('paints a still, encodes it finer than video, sends it once, and needs no engine or lease', async () => {
    const r = rig({ noEngine: true });
    const painted: string[] = [];
    r.pump.setSources([still('page 1', painted), null]);
    r.pump.tick();
    await r.encodeAll();
    expect(r.sent).toHaveLength(1);
    expect(r.pictureOf(0)).toBe('help page 1');
    expect(r.qualities).toEqual([MASCHINE_VIDEO.stillJpegQuality]);
    expect(MASCHINE_VIDEO.stillJpegQuality).toBeGreaterThan(MASCHINE_VIDEO.jpegQuality);
    r.pump.onAck(0, r.sent[0].seq, MaschineFrameResult.Shown);
    for (let i = 0; i < 10; i++) {
      r.advance(FRAME);
      // rebuilt every display frame, as the session does: the same picture
      r.pump.setSources([still('page 1', painted), null]);
      r.pump.tick();
      await r.encodeAll();
    }
    expect(r.sent).toHaveLength(1);
    expect(painted).toEqual(['page 1']);
    expect(r.leases.size).toBe(0);
    expect(r.pump.stats(0)).toMatchObject({ source: 'help', sent: 1, shown: 1 });
  });

  it('sends again when the picture changes', async () => {
    const r = rig();
    r.pump.setSources([still('page 1'), null]);
    r.pump.tick();
    await r.encodeAll();
    r.pump.onAck(0, r.sent[0].seq, MaschineFrameResult.Shown);
    r.advance(FRAME);
    r.pump.setSources([still('page 2'), null]);
    r.pump.tick();
    await r.encodeAll();
    expect(r.sent.map((_, i) => r.pictureOf(i))).toEqual(['help page 1', 'help page 2']);
  });

  it('sends again when the device dropped it or never said', async () => {
    const r = rig();
    r.pump.setSources([still('page 1'), null]);
    r.pump.tick();
    await r.encodeAll();
    // the screen was not in picture mode yet when it arrived
    r.pump.onAck(0, r.sent[0].seq, MaschineFrameResult.Dropped);
    r.advance(FRAME);
    r.pump.tick();
    await r.encodeAll();
    expect(r.sent).toHaveLength(2);
    // no ack at all: after the ack timeout it goes again
    r.advance(MASCHINE_VIDEO.ackTimeoutMs);
    r.pump.tick();
    await r.encodeAll();
    expect(r.sent).toHaveLength(3);
    r.pump.onAck(0, r.sent[2].seq, MaschineFrameResult.Shown);
    r.advance(FRAME);
    r.pump.tick();
    await r.encodeAll();
    expect(r.sent).toHaveLength(3);
  });

  it('a video screen that shows a still lets go of its lease, and streams again after', async () => {
    const r = rig();
    r.pump.setSources(['vid-a', null]);
    r.pump.tick();
    expect(r.leases.get('vid-a')).toBe(1);
    await r.encodeAll();
    r.advance(FRAME);
    r.pump.setSources([still('page 1'), null]);
    expect(r.leases.get('vid-a')).toBe(0);
    r.pump.tick();
    await r.encodeAll();
    expect(r.pictureOf(r.sent.length - 1)).toBe('help page 1');
    r.advance(FRAME);
    r.pump.setSources(['vid-a', null]);
    r.pump.tick();
    await r.encodeAll();
    expect(r.pictureOf(r.sent.length - 1)).toBe('vid-a');
    expect(r.leases.get('vid-a')).toBe(1);
  });
});

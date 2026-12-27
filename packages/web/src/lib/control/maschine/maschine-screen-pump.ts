// MASCHINE CONTROL — the frame pump: each screen's assigned video module,
// captured, JPEG-encoded and sent to the device as PTMF packets.
//
// PURE. Every outside effect is injected (`MaschinePumpDeps`): the video engine
// slice, the 2-D capture, the encoder, the link and the clock. The live wiring
// is in $lib/ui/modules/maschine-cell-actions.ts; the unit tests drive this
// with fakes and the simulated device.
//
// PER SCREEN, ON EVERY TICK
//
//   1. no source, or the source has no output picture → nothing.
//   2. a frame still outstanding (being encoded, or sent and not yet
//      acknowledged) → nothing: the new frame is DROPPED, never queued. An
//      outstanding frame whose ack is later than MASCHINE_VIDEO.ackTimeoutMs
//      stops counting, so a lost ack cannot freeze a screen.
//   3. the link cannot take a frame now → nothing.
//   4. less than 1 / maxFps since the last capture (sysexMaxFps on the SysEx
//      fallback) → nothing.
//   5. otherwise: render the source into the engine's shared drawing buffer,
//      copy it into this screen's own surface straight away (the buffer is
//      shared and is only this source's picture until the next blit), encode
//      it, and send it — unless the screen was pointed elsewhere while it
//      encoded, in which case the stale picture is thrown away.
//
// STILLS. A screen can show a picture the app draws itself instead of a video
// module: the help pages (maschine-help.ts). A still needs no engine and no
// lease. It is painted, encoded at MASCHINE_VIDEO.stillJpegQuality (text) and
// sent once; it goes again only when its `key` changes or the device did not
// show it (dropped, or no ack in time) — the device keeps the last frame.
//
// RENDER LEASES. A screen holds a render lease on its source for as long as it
// is assigned, so the source keeps drawing when its tile is off-screen or
// collapsed — the same reason a projector holds one (node-present-registry).
// Unlike a projector's, it is a cap-keeping lease (MASCHINE_PUMP_LEASE): a
// projector shows every frame, this pump samples at most 15 a second, so it
// must not take the whole engine off its frame cap.

import {
  MASCHINE_SEQ_MOD,
  MASCHINE_VIDEO,
  MaschineFrameFormat,
  MaschineFrameResult,
  packMaschineFrame,
} from './maschine-protocol';
import type { MaschineVideoLink, MaschineVideoTransport } from './maschine-video-link';

/** A picture the app draws itself (a help page), in place of a video module. */
export interface MaschineStill {
  /** What the stats call it, e.g. 'help'. */
  id: string;
  /** Changes whenever the picture would; equal keys are the same picture. */
  key: string;
  /** Draw it onto screen `screen`'s own surface; null when nothing could be drawn. */
  paint(screen: number): unknown | null;
}

/** What one screen streams: a video module's id, a still, or nothing. */
export type MaschinePumpSource = string | MaschineStill | null;

/** The engine's drawing buffer, as far as the pump cares. */
export interface MaschineFrameSource {
  readonly width: number;
  readonly height: number;
}

/** The slice of VideoEngine the pump needs. */
export interface MaschinePumpEngine {
  readonly canvas: MaschineFrameSource | null;
  blitOutputToDrawingBuffer(nodeId: string): void;
  /** Null when the node has no output picture (a sink, or not in the engine). */
  outputTexture(nodeId: string): unknown;
  /** `opts` is the engine's RenderLeaseOptions (structurally, so this pure
   *  module needs no engine import). */
  acquireRenderLease(nodeId: string, opts?: { keepFrameCap?: boolean }): () => void;
}

/** The lease each screen holds on its module: it keeps the module rendering
 *  while its tile is off screen, but leaves the engine on its frame cap. An
 *  ordinary lease would make the whole engine render every display frame for
 *  a picture this pump samples at most MASCHINE_VIDEO.maxFps times a second. */
export const MASCHINE_PUMP_LEASE = { keepFrameCap: true } as const;

/** Where the picture goes inside the 480×272 frame. */
export interface MaschineFitRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MaschinePumpDeps<C = unknown> {
  engine(): MaschinePumpEngine | null;
  /** Copy `source` into screen `screen`'s own MASCHINE_VIDEO-sized surface,
   *  black outside `fit`. Synchronous. Null when nothing could be drawn. */
  capture(screen: number, source: MaschineFrameSource, fit: MaschineFitRect): C | null;
  /** The captured surface as JPEG bytes, or null when encoding failed.
   *  `quality` is MASCHINE_VIDEO.jpegQuality unless given. */
  encode(captured: C, quality?: number): Promise<Uint8Array | null>;
  link(): MaschineVideoLink | null;
  /** Milliseconds, monotonic. */
  now(): number;
  /** Told the JPEG bytes of each frame as it goes to the device, so the face
   *  can show the exact picture last sent. Optional. */
  onSent?(screen: number, jpeg: Uint8Array): void;
}

export interface MaschineScreenStats {
  /** The module this screen is showing, or null. */
  source: string | null;
  captured: number;
  sent: number;
  /** Acks saying the frame is on the panel. */
  shown: number;
  /** Acks saying the device threw the frame away. */
  deviceDropped: number;
  /** Outstanding frames given up on after ackTimeoutMs. */
  timedOut: number;
  /** Encoded frames never sent: failed, stale, or the link closed meanwhile. */
  discarded: number;
  /** Bytes of JPEG sent (payload only). */
  bytes: number;
}

/** Fit a `srcW`×`srcH` picture inside the visible part of a screen, keeping its
 *  aspect, centred. PURE. */
export function maschineFitRect(srcW: number, srcH: number): MaschineFitRect {
  const W = MASCHINE_VIDEO.width;
  const H = MASCHINE_VIDEO.visibleHeight;
  if (!(srcW > 0) || !(srcH > 0)) return { x: 0, y: 0, w: W, h: H };
  const scale = Math.min(W / srcW, H / srcH);
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));
  return { x: Math.floor((W - w) / 2), y: Math.floor((H - h) / 2), w, h };
}

/** The shortest gap between two captures for one screen on `transport`. One
 *  millisecond of slack so a 60 Hz ticker lands on every fourth frame at 15 fps
 *  rather than every fifth. */
export function maschineCaptureIntervalMs(transport: MaschineVideoTransport): number {
  const fps = transport === 'sysex' ? MASCHINE_VIDEO.sysexMaxFps : MASCHINE_VIDEO.maxFps;
  return 1000 / fps - 1;
}

interface ScreenSlot {
  source: string | null;
  still: MaschineStill | null;
  /** The still key the device last said it showed. */
  stillShown: string | null;
  leased: string | null;
  release: (() => void) | null;
  /** Bumped whenever the source changes, so a late encode is recognised. */
  epoch: number;
  encoding: number;
  outstanding: Array<{ seq: number; at: number; still?: string }>;
  lastCaptureAt: number;
  nextSeq: number;
  stats: MaschineScreenStats;
}

function emptyStats(source: string | null): MaschineScreenStats {
  return { source, captured: 0, sent: 0, shown: 0, deviceDropped: 0, timedOut: 0, discarded: 0, bytes: 0 };
}

export class MaschineScreenPump<C = unknown> {
  private readonly screens: ScreenSlot[];
  private stopped = false;
  private timeouts = 0;

  constructor(
    private readonly deps: MaschinePumpDeps<C>,
    screenCount: number,
  ) {
    this.screens = Array.from({ length: screenCount }, () => ({
      source: null,
      still: null,
      stillShown: null,
      leased: null,
      release: null,
      epoch: 0,
      encoding: 0,
      outstanding: [],
      lastCaptureAt: Number.NEGATIVE_INFINITY,
      nextSeq: 0,
      stats: emptyStats(null),
    }));
  }

  /** Point each screen at a video module or a still (null = legends, no frames). */
  setSources(sources: ReadonlyArray<MaschinePumpSource>): void {
    this.screens.forEach((s, i) => {
      const next = sources[i] ?? null;
      if (next !== null && typeof next === 'object') {
        // The same still again (it is rebuilt every frame): keep its state.
        if (s.still && s.still.id === next.id) {
          s.still = next;
          return;
        }
        this.reset(s, null, next);
        return;
      }
      if (next === s.source && !s.still) return;
      this.reset(s, next, null);
    });
  }

  private reset(s: ScreenSlot, source: string | null, still: MaschineStill | null): void {
    s.source = source;
    s.still = still;
    s.stillShown = null;
    s.epoch++;
    s.encoding = 0;
    s.outstanding = [];
    s.lastCaptureAt = Number.NEGATIVE_INFINITY;
    s.stats = emptyStats(source ?? still?.id ?? null);
    this.releaseLease(s);
  }

  /** One pass over every screen. Call once per display frame. */
  tick(): void {
    if (this.stopped) return;
    const now = this.deps.now();
    const engine = this.deps.engine();
    this.screens.forEach((s, i) => {
      if (engine) this.ensureLease(s, engine);
      if (!s.source && !s.still) return;
      // A lost ack must not freeze the screen.
      while (s.outstanding.length && now - s.outstanding[0].at >= MASCHINE_VIDEO.ackTimeoutMs) {
        s.outstanding.shift();
        s.stats.timedOut++;
        this.timeouts++;
      }
      if (s.encoding + s.outstanding.length >= MASCHINE_VIDEO.inFlight) return;
      if (s.still) {
        this.tickStill(s, i, now);
        return;
      }
      if (!s.source) return;
      const link = this.deps.link();
      if (!link || !link.canSend() || !engine) return;
      if (now - s.lastCaptureAt < maschineCaptureIntervalMs(link.transport)) return;
      if (engine.outputTexture(s.source) == null) return;
      try {
        engine.blitOutputToDrawingBuffer(s.source);
      } catch {
        return;
      }
      const src = engine.canvas;
      if (!src || !src.width || !src.height) return;
      const captured = this.deps.capture(i, src, maschineFitRect(src.width, src.height));
      if (captured === null) return;
      s.lastCaptureAt = now;
      s.encoding++;
      s.stats.captured++;
      const epoch = s.epoch;
      this.deps.encode(captured).then(
        (bytes) => this.finish(i, epoch, bytes),
        () => this.finish(i, epoch, null),
      );
    });
  }

  /** Paint, encode and send a still that the device has not shown yet. */
  private tickStill(s: ScreenSlot, screen: number, now: number): void {
    const still = s.still!;
    if (s.stillShown === still.key) return;
    const link = this.deps.link();
    if (!link || !link.canSend()) return;
    if (now - s.lastCaptureAt < maschineCaptureIntervalMs(link.transport)) return;
    const captured = still.paint(screen) as C | null;
    if (captured === null) return;
    s.lastCaptureAt = now;
    s.encoding++;
    s.stats.captured++;
    const epoch = s.epoch;
    const key = still.key;
    this.deps.encode(captured, MASCHINE_VIDEO.stillJpegQuality).then(
      (bytes) => this.finish(screen, epoch, bytes, key),
      () => this.finish(screen, epoch, null, key),
    );
  }

  /** Frames given up on since the device was last heard from. Many in a row
   *  mean nothing is there any more: a restarted daemon says nothing by itself. */
  get unanswered(): number {
    return this.timeouts;
  }

  /** Something arrived from the device: it is there. */
  heard(): void {
    this.timeouts = 0;
  }

  /** The device's FRAME ACK for (screen, seq). */
  onAck(screen: number, seq: number, result: number): void {
    const s = this.screens[screen];
    if (!s) return;
    const at = s.outstanding.findIndex((o) => o.seq === seq);
    if (at < 0) return; // late (already timed out) or from before a source change
    const [frame] = s.outstanding.splice(at, 1);
    if (result === MaschineFrameResult.Shown) {
      s.stats.shown++;
      if (frame?.still !== undefined) s.stillShown = frame.still;
    } else s.stats.deviceDropped++;
  }

  /** The key of the still the device says is on `screen`, or null. */
  shownStill(screen: number): string | null {
    return this.screens[screen]?.stillShown ?? null;
  }

  stats(screen: number): MaschineScreenStats | null {
    const s = this.screens[screen];
    return s ? { ...s.stats } : null;
  }

  /** Release every lease and send nothing more. */
  stop(): void {
    this.stopped = true;
    for (const s of this.screens) {
      s.epoch++;
      s.encoding = 0;
      s.outstanding = [];
      this.releaseLease(s);
    }
  }

  private finish(screen: number, epoch: number, bytes: Uint8Array | null, still?: string): void {
    const s = this.screens[screen];
    if (this.stopped || s.epoch !== epoch) return; // stale: the counts were reset
    s.encoding = Math.max(0, s.encoding - 1);
    const link = this.deps.link();
    if (!bytes || !link || !link.canSend()) {
      s.stats.discarded++;
      return;
    }
    const seq = s.nextSeq;
    s.nextSeq = (seq + 1) % MASCHINE_SEQ_MOD;
    const packet = packMaschineFrame(
      screen,
      MaschineFrameFormat.Jpeg,
      MASCHINE_VIDEO.width,
      MASCHINE_VIDEO.height,
      seq,
      bytes,
    );
    // Counted as outstanding BEFORE it is sent: a device (or a simulated one)
    // may acknowledge inside `send`, and that ack must find the frame.
    s.outstanding.push(still === undefined ? { seq, at: this.deps.now() } : { seq, at: this.deps.now(), still });
    s.stats.sent++;
    s.stats.bytes += bytes.length;
    link.send(screen, seq, packet);
    this.deps.onSent?.(screen, bytes);
  }

  private ensureLease(s: ScreenSlot, engine: MaschinePumpEngine): void {
    if (s.leased === s.source) return;
    this.releaseLease(s);
    if (!s.source) return;
    try {
      s.release = engine.acquireRenderLease(s.source, MASCHINE_PUMP_LEASE);
      s.leased = s.source;
    } catch {
      s.release = null;
      s.leased = null;
    }
  }

  private releaseLease(s: ScreenSlot): void {
    try {
      s.release?.();
    } catch {
      /* a dead engine has nothing to release */
    }
    s.release = null;
    s.leased = null;
  }
}

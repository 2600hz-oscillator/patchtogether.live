// MASCHINE CONTROL — the CONNECT gesture and the live session it starts.
//
// ONE plain-TypeScript action seam (the module-surfaces rule: a one-shot
// behaviour lives in one action, so a second surface is a call rather than a
// copy). The ranked shell cell and any future surface both call
// `maschineConnect`. The session it starts is owned HERE, not by a component,
// so it survives the dock collapsing or the surface unmounting.
//
// WHAT IS LIVE AND WHAT IS INJECTED. `MaschineLinkSeam` is the MIDI edge (open
// sysex-capable MIDI, find the device's ports, send and receive) and
// `MaschineVideoSeam` is the picture edge (the video engine, the 2-D capture,
// the JPEG encoder, the WebSocket constructor, the frame ticker). Tests and the
// simulated device replace them; everything above them (handshake, encoder
// routing, feedback, the frame pump) is the shipping code.
//
// VIDEO. CONNECT also opens the daemon's video socket (MASCHINE_VIDEO_WS_URL),
// inside the click, because Chrome asks for "local network" access behind a
// user gesture. Until that socket is open — or if it never opens — frames go
// as SysEx on the control port instead. The frame pump
// ($lib/control/maschine/maschine-screen-pump.ts) sends the video module the
// modes put on each screen, rate-limited and one frame in flight, once the
// device is ready.
//
// MODES. What the panel does is $lib/control/maschine/maschine-modes.ts; the
// rack it reads and the actions it takes are ./maschine-world.ts.

import { createSubscriber } from 'svelte/reactivity';
import { patch } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import { webMidiSupported } from '$lib/audio/midi-access';
import { createMidiInputClaim } from '$lib/midi/input-attach';
import type { MidiFullAccessLike } from '$lib/electra/broker';
import type { MidiEventLike, MidiInputLike } from '$lib/audio/modules/midi-cv-buddy';
import type { MidiOutputLike } from '$lib/audio/modules/midi-out-buddy';
import { deliverValueToGraph } from '$lib/midi/graph-param-dispatch';
import { resolveSurfaceParam } from '$lib/graph/control-surface-params';
import { resolveControlColor } from '$lib/graph/control-color';
import { getVideoModuleDef } from '$lib/video/module-registry';
import type { VideoEngine } from '$lib/video/engine';
import { getActiveEngine } from '$lib/audio/engine-ref';
import { isVideoCableType } from '$lib/graph/types';
import { MASCHINE_CONTROL_TYPE, listMaschineControls } from '$lib/graph/maschine-control';
import {
  MASCHINE_HELLO_TIMEOUT_MS,
  MASCHINE_PORT_NAMES,
  MASCHINE_VIDEO,
  MaschineScreenMode,
} from '$lib/control/maschine/maschine-protocol';
import {
  MaschineController,
  type MaschineSessionStatus,
} from '$lib/control/maschine/maschine-controller';
import type { ResolvedMaschineSlot } from '$lib/control/maschine/maschine-surface';
import {
  MaschineScreenPump,
  type MaschineFitRect,
  type MaschineFrameSource,
  type MaschinePumpEngine,
  type MaschinePumpSource,
  type MaschineScreenStats,
} from '$lib/control/maschine/maschine-screen-pump';
import type { MaschineHelpScreen } from '$lib/control/maschine/maschine-help';
import { paintMaschineHelp, type MaschineHelpCtx } from '$lib/control/maschine/maschine-help-paint';
import {
  createSysexVideoLink,
  openWebSocketVideoLink,
  type MaschineVideoLink,
  type MaschineVideoTransport,
  type WebSocketCtor,
} from '$lib/control/maschine/maschine-video-link';
import { MASCHINE_ENCODERS, MASCHINE_SCREENS, encodersOfScreen } from '$lib/graph/maschine-control';
import {
  maschineConnectWords as connectWordsFor,
  type MaschineConnectWords,
  type MaschineThumbKind,
} from '$lib/ui/modules/maschineControl/maschine-board-model';
import { recordAudition } from '$lib/ui/modules/audition-ledger';
import { maschineAct, maschineRecordService, maschineRecordStop, maschineWorld } from '$lib/ui/modules/maschine-world';
import { drawPreviewDownscaled } from '$lib/ui/modules/preview-downscale';

/** How often the session re-reads the rack and sends deltas. Matches the
 *  Electra feedback rate; an idle tick sends nothing. */
export const MASCHINE_REFRESH_MS = 33;

export type MaschineLinkStatus =
  | 'idle'
  | 'connecting'
  | 'ready'
  | 'no-midi-access'
  | 'no-device'
  /** A port with the device's name is there, but nothing answered HELLO —
   *  most likely a Maschine+ running NI's own software, not our daemon. */
  | 'no-answer'
  | 'version-mismatch'
  /** Another tab of this site connected, so this one let go: one tab drives
   *  the Maschine at a time (owner, 2026-12-23). */
  | 'other-tab';

// ──────────────────────────── the hardware edge ────────────────────────────

export interface MaschineLink {
  send(frame: Uint8Array): void;
  /** Install the inbound handler. Returns a release function. */
  listen(handler: (data: Uint8Array) => void): () => void;
}

export interface MaschineLinkSeam {
  midiAvailable(): boolean;
  /** Open the device, or say why not. */
  open(): Promise<MaschineLink | 'no-midi-access' | 'no-device'>;
}

export function isMaschinePortName(name: string | null | undefined): boolean {
  if (typeof name !== 'string') return false;
  const lower = name.toLowerCase();
  return MASCHINE_PORT_NAMES.some((n) => lower.includes(n.toLowerCase()));
}

/** Pick our device's input and output out of a MIDI access. PURE. */
export function selectMaschinePorts(
  access: MidiFullAccessLike,
): { input: MidiInputLike; output: MidiOutputLike } | null {
  const connected = (p: { state?: string }) => (p.state ?? 'connected') === 'connected';
  const input = [...access.inputs.values()].find((p) => isMaschinePortName(p.name) && connected(p));
  const output = [...access.outputs.values()].find((p) => isMaschinePortName(p.name) && connected(p));
  return input && output ? { input, output } : null;
}

const claim = createMidiInputClaim('maschine-control');
let testAccess: MidiFullAccessLike | null = null;

const LIVE_LINK: MaschineLinkSeam = {
  midiAvailable: () => testAccess !== null || webMidiSupported(),
  open: async () => {
    let access = testAccess;
    if (!access) {
      try {
        const nav = navigator as unknown as {
          requestMIDIAccess(opts: { sysex: boolean }): Promise<MidiFullAccessLike>;
        };
        access = await nav.requestMIDIAccess({ sysex: true });
      } catch {
        return 'no-midi-access';
      }
    }
    const ports = selectMaschinePorts(access);
    if (!ports) return 'no-device';
    return {
      send: (frame) => ports.output.send(frame),
      listen: (handler) => {
        const onMessage = (ev: MidiEventLike) => handler(ev.data);
        claim.attach(ports.input, onMessage);
        return () => claim.detachFrom(ports.input);
      },
    };
  },
};

// ──────────────────────────── live rack resolvers ────────────────────────────

/** The maschineControl node the device drives: the first, id-sorted (the same
 *  choice the Electra makes), so a merge duplicate cannot split the device. */
export function maschineSurfaceId(): string | null {
  return listMaschineControls(patch.nodes as Record<string, ModuleNode | undefined>)[0]?.id ?? null;
}

function liveResolveSlot(moduleId: string, paramId: string): ResolvedMaschineSlot | null {
  const source = patch.nodes[moduleId] as ModuleNode | undefined;
  if (!source || source.type === MASCHINE_CONTROL_TYPE) return null;
  const resolved = resolveSurfaceParam(source, paramId);
  if (!resolved) return null;
  return {
    moduleId,
    paramId,
    def: resolved.def,
    value: resolved.get(),
    colorHex: resolveControlColor(source),
  };
}

/** A screen source must be a live VIDEO module with something to show. */
export function maschineScreenTitle(moduleId: string): string | null {
  const node = patch.nodes[moduleId] as ModuleNode | undefined;
  if (!node) return null;
  const def = getVideoModuleDef(node.type);
  if (!def || !def.outputs.some((o) => isVideoCableType(o.type))) return null;
  return (def.label ?? node.type).toUpperCase();
}

function liveDeliver(moduleId: string, paramId: string, value: number): void {
  // The coalescing graph pump first (transient engine write per message, one
  // durable commit per gesture). It declines params that are not flat graph
  // params (TOYBOX's nested ones), which fall back to the surface setter.
  if (deliverValueToGraph(moduleId, paramId, value)) return;
  resolveSurfaceParam(patch.nodes[moduleId] as ModuleNode | undefined, paramId)?.set(value);
}

// ──────────────────────────── the picture edge ────────────────────────────

export interface MaschineVideoSeam {
  engine(): MaschinePumpEngine | null;
  capture(screen: number, source: MaschineFrameSource, fit: MaschineFitRect): unknown | null;
  encode(captured: unknown, quality?: number): Promise<Uint8Array | null>;
  /** Draw a help page onto screen `screen`'s own surface (IDEAS held). */
  paintHelp(screen: number, help: MaschineHelpScreen): unknown | null;
  /** The WebSocket constructor, or null where there is none. */
  WebSocket(): WebSocketCtor | null;
  /** Run `fn` once per display frame until the returned stop is called. */
  everyFrame(fn: () => void): () => void;
  /** Milliseconds, monotonic — the pump's rate limit and ack timeout. */
  now(): number;
}

/** The live video engine, or null on an audio-only boot or before the engine. */
function liveVideoEngine(): MaschinePumpEngine | null {
  const host = getActiveEngine();
  if (!host) return null;
  let ve: VideoEngine | undefined;
  try {
    ve = host.getDomain<VideoEngine>('video');
  } catch {
    return null;
  }
  if (
    !ve ||
    typeof ve.blitOutputToDrawingBuffer !== 'function' ||
    typeof ve.acquireRenderLease !== 'function' ||
    typeof ve.outputTexture !== 'function'
  ) {
    return null;
  }
  return ve as unknown as MaschinePumpEngine;
}

type ScreenSurface = OffscreenCanvas | HTMLCanvasElement;
const surfaces: Array<ScreenSurface | null> = [];

function screenSurface(screen: number): ScreenSurface | null {
  let c = surfaces[screen] ?? null;
  if (c) return c;
  if (typeof OffscreenCanvas !== 'undefined') {
    c = new OffscreenCanvas(MASCHINE_VIDEO.width, MASCHINE_VIDEO.height);
  } else if (typeof document !== 'undefined') {
    c = document.createElement('canvas');
    c.width = MASCHINE_VIDEO.width;
    c.height = MASCHINE_VIDEO.height;
  } else {
    return null;
  }
  surfaces[screen] = c;
  return c;
}

const LIVE_VIDEO: MaschineVideoSeam = {
  engine: liveVideoEngine,
  capture(screen, source, fit) {
    const c = screenSurface(screen);
    const ctx = c?.getContext('2d', { alpha: false }) as CanvasRenderingContext2D | null | undefined;
    if (!c || !ctx) return null;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, MASCHINE_VIDEO.width, MASCHINE_VIDEO.height);
    drawPreviewDownscaled(ctx, source as unknown as CanvasImageSource, fit.x, fit.y, fit.w, fit.h);
    return c;
  },
  paintHelp(screen, help) {
    const c = screenSurface(screen);
    const ctx = c?.getContext('2d', { alpha: false }) as CanvasRenderingContext2D | null | undefined;
    if (!c || !ctx) return null;
    paintMaschineHelp(ctx as unknown as MaschineHelpCtx, help);
    return c;
  },
  async encode(captured, quality = MASCHINE_VIDEO.jpegQuality) {
    const c = captured as ScreenSurface;
    const type = 'image/jpeg';
    const blob =
      'convertToBlob' in c
        ? await c.convertToBlob({ type, quality })
        : await new Promise<Blob | null>((r) => c.toBlob(r, type, quality));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  },
  WebSocket: () => (typeof WebSocket === 'function' ? (WebSocket as unknown as WebSocketCtor) : null),
  now: () => performance.now(),
  everyFrame(fn) {
    if (typeof requestAnimationFrame !== 'function') return () => {};
    let id = 0;
    let running = true;
    const loop = () => {
      if (!running) return;
      fn();
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => {
      running = false;
      cancelAnimationFrame(id);
    };
  },
};

// ──────────────────────────── the session ────────────────────────────

let status: MaschineLinkStatus = 'idle';
let controller: MaschineController | null = null;
let release: (() => void) | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let helloTimer: ReturnType<typeof setTimeout> | null = null;
let pump: MaschineScreenPump | null = null;
/** The picture edge of the session now running (the live one, or a test's). */
let videoSeam: MaschineVideoSeam = LIVE_VIDEO;
let stopFrames: (() => void) | null = null;
let sysexLink: MaschineVideoLink | null = null;
let socketLink: MaschineVideoLink | null = null;
/** Bumped on every connect and disconnect, so a socket that opens after the
 *  session it was opened for has ended is closed rather than adopted. */
let generation = 0;
const listeners = new Set<() => void>();

export function maschineLinkStatus(): MaschineLinkStatus {
  return status;
}

export function onMaschineLink(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function notify(): void {
  for (const l of listeners) l();
}

// ── What the face reads ──────────────────────────────────────────────────
//
// The CONNECT button's words and each screen's small copy (owner rulings
// 2026-12-22). The session keeps them whether or not a face is mounted; a face
// only reads them. Reads go through `createSubscriber`, so a component
// re-renders when the session changes, and a plain caller (a unit test) just
// gets the current value.

/** The JPEG last sent to each screen, and a count that moves with it. */
const lastSent: Array<{ jpeg: Uint8Array; n: number } | null> = [];
/** Told when a frame goes out or the legends the device shows change. */
const viewListeners = new Set<() => void>();

function notifyView(): void {
  for (const l of viewListeners) l();
}

const subscribeFace = createSubscriber((update) => {
  listeners.add(update);
  viewListeners.add(update);
  return () => {
    listeners.delete(update);
    viewListeners.delete(update);
  };
});

/** The CONNECT button's words right now. */
export function maschineConnectButtonWords(): MaschineConnectWords {
  subscribeFace();
  return connectWordsFor(status, maschineVideoTransport());
}

export interface MaschineScreenLegend {
  label: string;
  text: string;
  colorHex: string;
}

export interface MaschineScreenView {
  kind: MaschineThumbKind;
  /** The JPEG last sent, when `kind` is 'frame' and one has gone out. */
  jpeg: Uint8Array | null;
  /** Moves each time `jpeg` does. */
  frameNo: number;
  /** The screen's title: the module it shows. */
  title: string | null;
  /** The title's colour, `#rrggbb`. */
  accentHex: string | null;
  /** The message over the screen right now, or null. */
  overlay: string | null;
  /** The legends this screen shows, in encoder order (null = empty): four, or
   *  all eight in two rows when `rows` is 2. */
  legends: Array<MaschineScreenLegend | null>;
  rows: 1 | 2;
}

/** What one screen of the device shows, as the session last told it. Dark
 *  unless connected. */
export function maschineScreenView(screen: number): MaschineScreenView {
  subscribeFace();
  const dark: MaschineScreenView = {
    kind: 'dark',
    jpeg: null,
    frameNo: 0,
    title: null,
    accentHex: null,
    overlay: null,
    legends: [],
    rows: 1,
  };
  if (status !== 'ready' || !controller) return dark;
  const state = controller.screenStates[screen];
  if (!state) return dark;
  const common = { title: state.title, accentHex: state.accentHex, overlay: state.overlay?.text ?? null };
  if (state.sourceId || state.help) {
    const sent = lastSent[screen] ?? null;
    return { kind: 'frame', jpeg: sent?.jpeg ?? null, frameNo: sent?.n ?? 0, ...common, legends: [], rows: 1 };
  }
  const eight = state.mode === MaschineScreenMode.Legends8;
  const slots = controller.slotStates;
  const legends = (eight ? Array.from({ length: MASCHINE_ENCODERS }, (_, i) => i) : encodersOfScreen(screen)).map((slot) => {
    const s = slots[slot];
    return s ? { label: s.label, text: s.text, colorHex: s.colorHex } : null;
  });
  return { kind: 'legends', jpeg: null, frameNo: 0, ...common, legends, rows: eight ? 2 : 1 };
}

/** The face's one line: the mode, the pad view and the lane. Empty unless
 *  connected. */
export function maschineModeLine(): string {
  subscribeFace();
  return status === 'ready' && controller ? controller.line : '';
}

function frameSent(screen: number, jpeg: Uint8Array): void {
  lastSent[screen] = { jpeg, n: (lastSent[screen]?.n ?? 0) + 1 };
  notifyView();
}

let viewPending = false;
/** The device was told something (a legend, a value, a screen mode). Many go
 *  out per refresh, so the face hears once per microtask. */
function controlSent(): void {
  if (viewPending) return;
  viewPending = true;
  queueMicrotask(() => {
    viewPending = false;
    notifyView();
  });
}

function setStatus(next: MaschineLinkStatus): void {
  if (next === status) return;
  status = next;
  notify();
}

/** The video module each screen should be streaming (null = legends). Empty
 *  until the device is ready. */
export function maschineScreenSources(): Array<string | null> {
  return (controller?.screenStates ?? []).map((s) => s.sourceId);
}

/** What the pump streams to each screen: the video module, or the help page
 *  the app draws while IDEAS is held. */
function pumpSources(): MaschinePumpSource[] {
  const video = videoSeam;
  return (controller?.screenStates ?? []).map((s) => {
    const help = s.help;
    if (!help) return s.sourceId;
    return { id: 'help', key: JSON.stringify(help), paint: (screen: number) => video.paintHelp(screen, help) };
  });
}

/** Which way frames are going right now, or null when none can go. */
export function maschineVideoTransport(): MaschineVideoTransport | null {
  return currentVideoLink()?.transport ?? null;
}

/** What one screen has been sent since it was last pointed somewhere. */
export function maschineVideoStats(screen: number): MaschineScreenStats | null {
  return pump?.stats(screen) ?? null;
}

function currentVideoLink(): MaschineVideoLink | null {
  if (socketLink && !socketLink.closed) return socketLink;
  return sysexLink && !sysexLink.closed ? sysexLink : null;
}

/** Re-read the rack now instead of waiting for the next tick. */
export function maschineRefresh(): number {
  return controller?.refresh() ?? 0;
}

/** One pass of the frame pump, as the frame ticker runs it. */
export function maschineVideoTick(): void {
  if (!pump) return;
  pump.setSources(status === 'ready' ? pumpSources() : []);
  pump.tick();
}

// ──────────────────────────── one tab at a time ────────────────────────────
//
// Owner, 2026-12-23, after two open tabs both played every pad: only one tab
// drives the Maschine. A tab that connects tells the others, which let go and
// say so on their Connect button. Every tab of the site hears the device's
// MIDI (the operating system shares the port), so letting go means dropping
// the session and the input listener, not just going quiet.

/** The BroadcastChannel the tabs of this site talk on. */
export const MASCHINE_TAB_CHANNEL = 'pt-maschine-control';

/** What a tab tells the others when it connects. */
export interface MaschineTabMessage {
  kind: 'connect';
  tab: string;
}

/** The slice of BroadcastChannel the guard uses. */
export interface MaschineTabChannel {
  postMessage(message: MaschineTabMessage): void;
  onmessage: ((ev: { data: unknown }) => void) | null;
}

const TAB_ID = Math.random().toString(36).slice(2);
let tabChannel: MaschineTabChannel | null = null;
let tabChannelOverride: MaschineTabChannel | null | undefined;

function tabs(): MaschineTabChannel | null {
  if (tabChannelOverride !== undefined) return tabChannelOverride;
  if (!tabChannel && typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
    tabChannel = new BroadcastChannel(MASCHINE_TAB_CHANNEL) as unknown as MaschineTabChannel;
    tabChannel.onmessage = onTabMessage;
  }
  return tabChannel;
}

function onTabMessage(ev: { data: unknown }): void {
  const m = ev.data as Partial<MaschineTabMessage> | null;
  if (!m || m.kind !== 'connect' || m.tab === TAB_ID) return;
  if (status === 'idle' || status === 'other-tab') return;
  maschineDisconnect();
  setStatus('other-tab');
}

export function maschineDisconnect(): void {
  generation++;
  if (timer !== null) clearInterval(timer);
  timer = null;
  if (helloTimer !== null) clearTimeout(helloTimer);
  helloTimer = null;
  stopFrames?.();
  stopFrames = null;
  pump?.stop();
  pump = null;
  socketLink?.close();
  socketLink = null;
  sysexLink?.close();
  sysexLink = null;
  release?.();
  release = null;
  controller?.stop();
  controller = null;
  // A take ends with the session (its held notes were let go just above).
  maschineRecordStop();
  lastSent.length = 0;
  setStatus('idle');
  notifyView();
}

function sessionStatus(s: MaschineSessionStatus): void {
  if (s === 'ready') setStatus('ready');
  else if (s === 'version-mismatch') setStatus('version-mismatch');
}

/** The HELLO wait ran out. The session keeps listening, so a daemon that starts
 *  late still connects. */
export function maschineHelloExpired(): void {
  helloTimer = null;
  if (status === 'connecting') setStatus('no-answer');
}

/**
 * Connect to the device and start driving it. Returns true when a connection
 * attempt was started. `opts.tick` is false in unit tests, which call
 * `maschineRefresh()`, `maschineVideoTick()` and `maschineHelloExpired()`
 * themselves instead of running timers.
 */
export function maschineConnect(
  nodeId: string,
  seam: MaschineLinkSeam = LIVE_LINK,
  opts: { recordPress?: boolean; tick?: boolean; video?: MaschineVideoSeam } = {},
): boolean {
  const recordPress = opts.recordPress !== false;
  const video = opts.video ?? LIVE_VIDEO;
  videoSeam = video;
  const ticking = opts.tick !== false;
  if (status === 'connecting') return false;
  if (!seam.midiAvailable()) {
    if (recordPress) recordAudition({ nodeId, seam: 'engine-message', delivered: false });
    setStatus('no-midi-access');
    return false;
  }
  if (recordPress) recordAudition({ nodeId, seam: 'engine-message', delivered: true });
  maschineDisconnect();
  tabs()?.postMessage({ kind: 'connect', tab: TAB_ID });
  const gen = generation;
  setStatus('connecting');

  // The video socket opens INSIDE the click (Chrome's local-network prompt).
  void openWebSocketVideoLink({
    WebSocket: video.WebSocket(),
    onClosed: () => {
      if (gen !== generation) return;
      socketLink = null;
      notify();
    },
  }).then((link) => {
    if (!link) return;
    if (gen !== generation) {
      link.close();
      return;
    }
    socketLink = link;
    notify();
  });

  void seam
    .open()
    .then((link) => {
      if (gen !== generation) return;
      if (link === 'no-midi-access' || link === 'no-device') {
        // No control port, so no session: drop the video socket too, including
        // one still opening for this attempt.
        generation++;
        socketLink?.close();
        socketLink = null;
        setStatus(link);
        return;
      }
      const session: MaschineController = new MaschineController({
        // STEP shows the clip SHIFT+pad opened, so the world needs the modes' pick.
        world: () => maschineWorld(session.modes.stepSlots()),
        resolveSlot: liveResolveSlot,
        deliver: liveDeliver,
        act: maschineAct,
        send: (frame) => {
          link.send(frame);
          controlSent();
        },
        // The video seam's clock (performance.now()): one clock for the session.
        now: video.now,
        onStatus: sessionStatus,
        onFrameAck: (screen, seq, result) => pump?.onAck(screen, seq, result),
      });
      controller = session;
      sysexLink = createSysexVideoLink((frame) => link.send(frame));
      pump = new MaschineScreenPump(
        {
          engine: video.engine,
          capture: video.capture,
          encode: video.encode,
          link: currentVideoLink,
          now: video.now,
          onSent: frameSent,
        },
        MASCHINE_SCREENS,
      );
      release = link.listen((data) => session.onMessage(data));
      session.start();
      if (ticking) {
        timer = setInterval(() => {
          maschineRecordService();
          session.refresh();
        }, MASCHINE_REFRESH_MS);
        helloTimer = setTimeout(maschineHelloExpired, MASCHINE_HELLO_TIMEOUT_MS);
        stopFrames = video.everyFrame(maschineVideoTick);
      }
    })
    .catch(() => {
      if (gen === generation) setStatus('no-midi-access');
    });
  return true;
}

// ──────────────────────────── test seams ────────────────────────────

/** Hand the live link a fake MIDI access (a simulated device) instead of
 *  prompting the browser. Null restores the real path. */
export function __test_setMaschineAccess(fake: MidiFullAccessLike | null): void {
  testAccess = fake;
}

/** Stand in for the channel the tabs talk on (unit tests, which have no
 *  window). Undefined restores the real one. */
export function __test_setMaschineTabChannel(ch: MaschineTabChannel | null | undefined): void {
  tabChannelOverride = ch;
  if (ch) ch.onmessage = onTabMessage;
}

export function __resetMaschineLink(): void {
  maschineDisconnect();
  tabChannelOverride = undefined;
  listeners.clear();
  viewListeners.clear();
  testAccess = null;
  surfaces.length = 0;
}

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
// device is ready. A socket that will not open, or drops, is tried again in the
// background and on every press.
//
// STAYING CONNECTED. One MaschineController lives from the first CONNECT until
// Disconnect. The port may go and come back (a pulled cable, a restart, a
// sleeping laptop) and the daemon may start late or restart: each time the
// session says HELLO again and the player carries on in the same mode, lane and
// view. `maschineSessionTick` is the one place all the waiting happens.
//
// MODES. What the panel does is $lib/control/maschine/maschine-modes.ts; the
// rack it reads and the actions it takes are ./maschine-world.ts.

import { createSubscriber } from 'svelte/reactivity';
import { onBindRackspace, patch } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import { queryMidiPermission, requestMidiAccess, webMidiSupported } from '$lib/audio/midi-access';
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
  MASCHINE_HELLO_EVERY_MS,
  MASCHINE_HELLO_QUICK_MS,
  MASCHINE_HELLO_SLOW_EVERY_MS,
  MASCHINE_HELLO_TIMEOUT_MS,
  MASCHINE_PORT_NAMES,
  MASCHINE_VIDEO,
  MaschineFrameResult,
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
import type { MaschineDesignScreen } from '$lib/control/maschine/maschine-design';
import { paintMaschineDesign } from '$lib/control/maschine/maschine-design-paint';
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
  maschineBrowser,
  maschineConnectWords as connectWordsFor,
  maschineTileWords,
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
  /** This browser has no Web MIDI at all (Safari, Firefox). */
  | 'unsupported'
  | 'no-midi-access'
  /** The browser never answered: its prompt was most likely held back. */
  | 'no-prompt'
  /** MIDI is allowed, and no port has the device's name. Still watching. */
  | 'no-device'
  /** It was connected and its port went away. Still watching. */
  | 'unplugged'
  /** A port with the device's name is there, but nothing answered HELLO —
   *  most likely a Maschine+ running NI's own software, not our daemon. Still
   *  asking. */
  | 'no-answer'
  | 'version-mismatch'
  /** Another tab of this site connected, so this one let go: one tab drives
   *  the Maschine at a time (owner, 2026-12-23). */
  | 'other-tab';

// ──────────────────────────── the hardware edge ────────────────────────────

/** The device's port, which may come and go while the link lives. */
export interface MaschineLink {
  /** The port is there now. */
  plugged(): boolean;
  /** Never throws: a message to a port that just went is dropped. */
  send(frame: Uint8Array): void;
  /** Install the inbound handler; it follows the port when it comes back. */
  listen(handler: (data: Uint8Array) => void): void;
  /** Told when the port goes (false) and when it is back (true). */
  onPlug(fn: (plugged: boolean) => void): void;
  close(): void;
}

export type MaschineOpenFailure = 'no-midi-access' | 'no-prompt' | 'unsupported';

export interface MaschineLinkSeam {
  midiAvailable(): boolean;
  /** Ask for MIDI, or say why not. `late` gets the link when the player answers
   *  the browser after this already gave up with 'no-prompt'. */
  open(late: (link: MaschineLink) => void): Promise<MaschineLink | MaschineOpenFailure>;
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

/** The link over one MIDI access: finds the device's ports and watches them. */
function linkOver(access: MidiFullAccessLike): MaschineLink {
  let ports = selectMaschinePorts(access);
  let handler: ((data: Uint8Array) => void) | null = null;
  let plug: ((plugged: boolean) => void) | null = null;
  let closed = false;
  const onMessage = (ev: MidiEventLike) => handler?.(ev.data);
  const attach = () => {
    if (ports && handler) claim.attach(ports.input, onMessage);
  };
  // Fires for every port on the machine, once each for our input and output,
  // and when a port is merely opened: only a change of OUR ports counts.
  const look = () => {
    if (closed) return;
    const next = selectMaschinePorts(access);
    if (next?.input === ports?.input && next?.output === ports?.output) return;
    if (ports) claim.detachFrom(ports.input);
    ports = next;
    attach();
    plug?.(ports !== null);
  };
  access.onstatechange = look;
  return {
    plugged: () => ports !== null,
    send(frame) {
      try {
        ports?.output.send(frame);
      } catch {
        // The port went before its statechange came. Look on a fresh stack, so
        // the session is not torn down inside its own send.
        queueMicrotask(look);
      }
    },
    listen(fn) {
      handler = fn;
      attach();
    },
    onPlug(fn) {
      plug = fn;
    },
    close() {
      closed = true;
      if (access.onstatechange === look) access.onstatechange = null;
      if (ports) claim.detachFrom(ports.input);
    },
  };
}

const LIVE_LINK: MaschineLinkSeam = {
  midiAvailable: () => testAccess !== null || webMidiSupported(),
  open: async (late) => {
    if (testAccess) return linkOver(testAccess);
    const outcome = await requestMidiAccess({
      sysex: true,
      onLateResolve: (access) => late(linkOver(access as unknown as MidiFullAccessLike)),
    });
    if (outcome.kind === 'granted') return linkOver(outcome.access as unknown as MidiFullAccessLike);
    return outcome.kind === 'denied' ? 'no-midi-access' : outcome.kind;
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
  /** Draw a Design screen there (PLUG-IN). */
  paintDesign(screen: number, design: MaschineDesignScreen): unknown | null;
  /** The WebSocket constructor, or null where there is none. */
  WebSocket(): WebSocketCtor | null;
  /** Run `fn` once per display frame until the returned stop is called. */
  everyFrame(fn: () => void): () => void;
  /** Milliseconds, monotonic — the pump's rate limit and ack timeout. */
  now(): number;
  /** Milliseconds of wall time, which goes on while the laptop sleeps. */
  wallNow(): number;
  /** The socket can be opened now without the browser asking anything. */
  socketNeedsNoPrompt(): Promise<boolean>;
}

/** Chrome's permission for a page to reach devices on the local network, under
 *  both names it has had. */
const LOCAL_NETWORK_PERMISSIONS = ['local-network', 'local-network-access'] as const;

/** True when opening the socket cannot bring up a prompt: Chrome already has
 *  the player's yes, or this browser has no such prompt. */
async function liveSocketNeedsNoPrompt(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.permissions) return true;
  for (const name of LOCAL_NETWORK_PERMISSIONS) {
    try {
      const p = await navigator.permissions.query({ name: name as PermissionName });
      return p.state === 'granted';
    } catch {
      /* this browser does not know the name */
    }
  }
  return true;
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

/** Draw a still on a screen's own surface, and hand that back. */
function paintOn(screen: number, paint: (ctx: MaschineHelpCtx) => void): ScreenSurface | null {
  const c = screenSurface(screen);
  const ctx = c?.getContext('2d', { alpha: false }) as CanvasRenderingContext2D | null | undefined;
  if (!c || !ctx) return null;
  paint(ctx as unknown as MaschineHelpCtx);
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
  paintHelp: (screen, help) => paintOn(screen, (ctx) => paintMaschineHelp(ctx, help)),
  paintDesign: (screen, design) => paintOn(screen, (ctx) => paintMaschineDesign(ctx, design)),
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
  wallNow: () => Date.now(),
  socketNeedsNoPrompt: liveSocketNeedsNoPrompt,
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

// ──────────────────────────── session state ────────────────────────────

let status: MaschineLinkStatus = 'idle';
let controller: MaschineController | null = null;
let link: MaschineLink | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
/** Stops watching for another rack being opened. */
let leaveRack: (() => void) | null = null;
let pump: MaschineScreenPump | null = null;
/** The picture edge of the session now running (the live one, or a test's). */
let videoSeam: MaschineVideoSeam = LIVE_VIDEO;
let stopFrames: (() => void) | null = null;
let sysexLink: MaschineVideoLink | null = null;
/** Bumped on every connect and disconnect, so a MIDI answer that comes after
 *  the attempt it was for is dropped. */
let generation = 0;
/** The device has answered since CONNECT was last pressed. */
let answered = false;
/** Saying HELLO until something answers: since when, and when last. */
let hello: { since: number; last: number } | null = null;

// ── the video socket ──
let socketLink: MaschineVideoLink | null = null;
/** The socket now opening. `giveUpAt` is null for one the player pressed for:
 *  the browser may be waiting for their answer. */
let socketTry: { abort: AbortController; giveUpAt: number | null } | null = null;
let socketFails = 0;
let nextSocketAt = 0;
/** An open socket closed by itself. When it opens again the daemon has most
 *  likely restarted, and only a HELLO brings it back. */
let socketDropped = false;
/** One has opened on this page, so the browser has nothing left to ask. (Some
 *  Chromes know the permission, say "prompt", and never ask it of sockets.) */
let socketEverOpened = false;
let socketStuckSince: number | null = null;

const SOCKET_RETRY_MS = 2000;
const SOCKET_RETRY_MAX_MS = 60_000;
const SOCKET_GIVE_UP_MS = 10_000;
/** An open socket that takes nothing for this long is dead (after a sleep the
 *  browser can go minutes without noticing). */
const SOCKET_STUCK_MS = 3000;
/** This many frames with no word back at all: ask whether the daemon is there. */
const SILENT_FRAMES = 12;
/** A gap this long between two ticks means the laptop slept. */
const SLEEP_GAP_MS = 10_000;
let lastWall: number | null = null;
let slept = false;

// ── the frame rate each screen really gets ──
const FPS_EVERY_MS = 1000;
let shownSince = 0;
const shownFrames: number[] = [];
let screenFps: Array<number | null> = [];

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
  return connectWordsFor(status, maschineVideoTransport(), {
    browser: maschineBrowser(typeof navigator === 'undefined' ? '' : navigator.userAgent),
    deviceVersion: controller?.deviceVersion ?? null,
  });
}

/** The status for the lane tile, whose button has no room for words. Empty
 *  before the first press. */
export function maschineTileStatus(): { text: string; tone?: 'ok' | 'warn' } | null {
  return maschineTileWords(maschineConnectButtonWords(), status);
}

/** There is a connection (or a wait for one) to end. */
export function maschineCanDisconnect(): boolean {
  subscribeFace();
  return controller !== null;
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
  if (state.sourceId || state.help || state.design) {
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

/** How many frames a second the video screens really show, rounded: the slower
 *  one when both have video. Null with no video, and for its first second. */
export function maschineFrameRate(): number | null {
  subscribeFace();
  if (status !== 'ready' || !controller) return null;
  const rates = controller.screenStates.flatMap((s, i) => (s.sourceId && screenFps[i] != null ? [screenFps[i]!] : []));
  return rates.length ? Math.round(Math.min(...rates)) : null;
}

function resetFrameRate(): void {
  shownSince = videoSeam.now();
  shownFrames.length = 0;
  screenFps = [];
}

function measureFrameRate(now: number): void {
  const span = now - shownSince;
  if (span < FPS_EVERY_MS) return;
  screenFps = Array.from({ length: MASCHINE_SCREENS }, (_, i) => ((shownFrames[i] ?? 0) * 1000) / span);
  shownSince = now;
  shownFrames.length = 0;
  notifyView();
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

const designKey = (design: MaschineDesignScreen): string => JSON.stringify(design);

/** What the pump streams to each screen: the video module, or the help page or
 *  Design screen the app draws. */
function pumpSources(): MaschinePumpSource[] {
  const video = videoSeam;
  return (controller?.screenStates ?? []).map((s) => {
    const { help, design } = s;
    if (help) return { id: 'help', key: JSON.stringify(help), paint: (screen: number) => video.paintHelp(screen, help) };
    if (design) return { id: 'design', key: designKey(design), paint: (screen: number) => video.paintDesign(screen, design) };
    return s.sourceId;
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
  return sysexLink && !sysexLink.closed && link?.plugged() ? sysexLink : null;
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

// ──────────────────────────── the video socket ────────────────────────────

function closeSocket(): void {
  socketTry?.abort.abort();
  socketTry = null;
  const open = socketLink;
  socketLink = null; // first, so its own close is not taken for a drop
  open?.close();
  socketStuckSince = null;
}

function socketFailed(): void {
  nextSocketAt = videoSeam.now() + Math.min(SOCKET_RETRY_MAX_MS, SOCKET_RETRY_MS * 2 ** socketFails);
  socketFails++;
}

/** Open the video socket. A press opens it at once, inside the click, because
 *  the browser may ask; the background only when it will not ask. */
function openSocket(pressed: boolean): void {
  if (socketLink && !socketLink.closed) return;
  closeSocket();
  const video = videoSeam;
  const abort = new AbortController();
  const attempt = { abort, giveUpAt: pressed ? null : video.now() + SOCKET_GIVE_UP_MS };
  socketTry = attempt;
  const start = () => {
    let mine: MaschineVideoLink | null = null;
    void openWebSocketVideoLink({
      WebSocket: video.WebSocket(),
      signal: abort.signal,
      onClosed: () => {
        if (!mine || socketLink !== mine) return;
        socketLink = null;
        socketStuckSince = null;
        socketDropped = true;
        socketFails = 0;
        socketFailed();
        notify();
      },
    }).then((opened) => {
      if (socketTry !== attempt) {
        opened?.close();
        return;
      }
      socketTry = null;
      if (!opened) {
        socketFailed();
        return;
      }
      mine = opened;
      socketEverOpened = true;
      socketLink = opened;
      socketFails = 0;
      if (socketDropped && status === 'ready') greet();
      socketDropped = false;
      notify();
    });
  };
  if (pressed || socketEverOpened) {
    start();
    return;
  }
  void video.socketNeedsNoPrompt().then((quiet) => {
    if (socketTry !== attempt) return;
    if (quiet) {
      start();
      return;
    }
    socketTry = null;
    nextSocketAt = video.now() + SOCKET_RETRY_MAX_MS; // the player may allow it meanwhile
  });
}

function socketTick(now: number): void {
  if (status !== 'ready') return;
  if (socketTry) {
    if (socketTry.giveUpAt !== null && now >= socketTry.giveUpAt) {
      closeSocket();
      socketFailed();
    }
    return;
  }
  if (!socketLink || socketLink.closed) {
    if (now >= nextSocketAt) openSocket(false);
    return;
  }
  if (socketLink.canSend()) socketStuckSince = null;
  else if (socketStuckSince === null) socketStuckSince = now;
  else if (now - socketStuckSince >= SOCKET_STUCK_MS) {
    closeSocket();
    socketDropped = true;
    socketFailed();
    notify();
  }
}

// ──────────────────────────── the session ────────────────────────────

/** Say HELLO, and go on saying it until something answers. The modes stay as
 *  they are, so an answer brings the player back where they were. */
function greet(): void {
  if (!controller || !link?.plugged()) return;
  const now = videoSeam.now();
  hello = { since: now, last: now };
  pump?.heard();
  setStatus('connecting');
  controller.start();
}

function helloTick(now: number): void {
  if (!hello || !controller) return;
  const waited = now - hello.since;
  if (status === 'connecting' && waited >= MASCHINE_HELLO_TIMEOUT_MS) setStatus('no-answer');
  if (now - hello.last < (waited < MASCHINE_HELLO_QUICK_MS ? MASCHINE_HELLO_EVERY_MS : MASCHINE_HELLO_SLOW_EVERY_MS)) return;
  hello.last = now;
  controller.hello();
}

/** The port went away, or came back. */
function portChanged(plugged: boolean): void {
  if (plugged) {
    socketFails = 0;
    nextSocketAt = 0;
    greet();
    return;
  }
  hello = null;
  closeSocket();
  controller?.stop();
  lastSent.length = 0;
  setStatus(answered ? 'unplugged' : 'no-device');
  notifyView();
}

function sessionStatus(s: MaschineSessionStatus): void {
  if (s === 'ready') {
    hello = null;
    answered = true;
    rememberConnected(true);
    resetFrameRate();
    setStatus('ready');
  } else if (s === 'version-mismatch') {
    hello = null;
    setStatus('version-mismatch');
  }
}

/** The laptop slept: the port may not have noticed and the socket is dead
 *  without saying so. A hidden tab's timers run as far apart as a sleep, so a
 *  gap seen there waits until the tab is looked at. */
function wakeTick(wall: number): void {
  if (lastWall !== null && wall - lastWall >= SLEEP_GAP_MS) slept = true;
  lastWall = wall;
  if (!slept || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
  slept = false;
  closeSocket();
  socketFails = 0;
  nextSocketAt = 0;
  socketDropped = false; // the HELLO below covers it
  greet();
}

/** One pass of everything the session does on a clock. */
export function maschineSessionTick(): void {
  if (!controller) return;
  maschineRecordService();
  const now = videoSeam.now();
  wakeTick(videoSeam.wallNow());
  helloTick(now);
  if (status === 'ready' && pump && pump.unanswered >= SILENT_FRAMES) greet();
  socketTick(now);
  measureFrameRate(now);
  controller?.refresh();
}

function startSession(ticking: boolean): void {
  if (controller) return;
  const video = videoSeam;
  const session: MaschineController = new MaschineController({
    // STEP shows the clip SHIFT+pad opened, so the world needs the modes' pick.
    world: () => maschineWorld(session.modes.stepSlots()),
    resolveSlot: liveResolveSlot,
    deliver: liveDeliver,
    act: maschineAct,
    onScreen: (screens) => screens.every((d, i) => d !== null && pump?.shownStill(i) === designKey(d)),
    send: (frame) => {
      link?.send(frame);
      controlSent();
    },
    // The video seam's clock (performance.now()): one clock for the session.
    now: video.now,
    onStatus: sessionStatus,
    onFrameAck: (screen, seq, result) => {
      pump?.onAck(screen, seq, result);
      if (result === MaschineFrameResult.Shown) shownFrames[screen] = (shownFrames[screen] ?? 0) + 1;
    },
    // The device has forgotten its pictures: a help page is sent once, so it
    // has to go again.
    onFresh: () => pump?.setSources([]),
  });
  controller = session;
  leaveRack = onBindRackspace(() => session.modes.design.forget());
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
  lastWall = null;
  slept = false;
  resetFrameRate();
  if (ticking) {
    timer = setInterval(maschineSessionTick, MASCHINE_REFRESH_MS);
    stopFrames = video.everyFrame(maschineVideoTick);
  }
}

/** Let go of the device and both ways to it. The modes and a take live on. */
function dropLink(): void {
  generation++;
  hello = null;
  answered = false;
  closeSocket();
  socketFails = 0;
  nextSocketAt = 0;
  socketDropped = false;
  controller?.stop();
  sysexLink?.close();
  sysexLink = null;
  link?.close();
  link = null;
}

/** End the session: the player's Disconnect, or another tab taking over. */
export function maschineDisconnect(): void {
  dropLink();
  if (timer !== null) clearInterval(timer);
  timer = null;
  stopFrames?.();
  stopFrames = null;
  pump?.stop();
  pump = null;
  controller = null;
  leaveRack?.();
  leaveRack = null;
  // A take ends with the session (its held notes were let go just above).
  maschineRecordStop();
  lastSent.length = 0;
  rememberConnected(false);
  setStatus('idle');
  notifyView();
}

function adopt(opened: MaschineLink, ticking: boolean): void {
  link = opened;
  startSession(ticking);
  sysexLink = createSysexVideoLink((frame) => opened.send(frame));
  opened.listen((data) => {
    pump?.heard();
    controller?.onMessage(data);
  });
  opened.onPlug(portChanged);
  if (opened.plugged()) greet();
  else portChanged(false);
}

/**
 * Connect to the device and start driving it. Returns true when a connection
 * attempt was started. A press always starts again, whatever the last one is
 * doing, and never loses the player's place: only Disconnect does.
 *
 * `opts.pressed` is false when no click is behind it (after a reload), so
 * nothing may bring up a browser prompt. `opts.tick` is false in unit tests,
 * which call `maschineSessionTick()` and `maschineVideoTick()` themselves.
 */
export function maschineConnect(
  nodeId: string,
  seam: MaschineLinkSeam = LIVE_LINK,
  opts: { recordPress?: boolean; pressed?: boolean; tick?: boolean; video?: MaschineVideoSeam } = {},
): boolean {
  const recordPress = opts.recordPress !== false;
  const pressed = opts.pressed !== false;
  const ticking = opts.tick !== false;
  if (!seam.midiAvailable()) {
    if (recordPress) recordAudition({ nodeId, seam: 'engine-message', delivered: false });
    if (!controller) setStatus('unsupported');
    return false;
  }
  if (recordPress) recordAudition({ nodeId, seam: 'engine-message', delivered: true });

  if (status === 'ready' && link) {
    // Connected already: check that the device is really there, and try the
    // fast link again if the screens are slow.
    openSocket(pressed);
    greet();
    return true;
  }

  dropLink();
  if (!controller) videoSeam = opts.video ?? LIVE_VIDEO;
  tabs()?.postMessage({ kind: 'connect', tab: TAB_ID });
  const gen = generation;
  setStatus('connecting');
  // The video socket opens INSIDE the click (Chrome's local-network prompt).
  openSocket(pressed);

  const arrived = (opened: MaschineLink) => {
    if (gen === generation) adopt(opened, ticking);
    else opened.close();
  };
  void seam
    .open(arrived)
    .then((opened) => {
      if (typeof opened !== 'string') {
        arrived(opened);
        return;
      }
      if (gen !== generation) return;
      // With no answer yet the player may still be reading the prompts: leave
      // the socket's one up.
      if (opened !== 'no-prompt') closeSocket();
      setStatus(opened);
    })
    .catch(() => {
      if (gen !== generation) return;
      closeSocket();
      setStatus('no-midi-access');
    });
  return true;
}

// ──────────────────────────── after a reload ────────────────────────────

/** Set while THIS tab is connected. sessionStorage is the tab's own and lives
 *  through a reload, so a second tab never takes the Maschine by opening. */
const CONNECTED_KEY = 'pt-maschine-connected';

function rememberConnected(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(CONNECTED_KEY, '1');
    else sessionStorage.removeItem(CONNECTED_KEY);
  } catch {
    /* no storage: the player presses Connect */
  }
}

/** The page loaded with a Maschine module in the rack. If this tab was
 *  connected before a reload and MIDI is still allowed, connect again without a
 *  press. Never brings up a browser prompt. */
export async function maschineResumeAfterReload(
  opts: { seam?: MaschineLinkSeam; tick?: boolean; video?: MaschineVideoSeam } = {},
): Promise<boolean> {
  try {
    if (sessionStorage.getItem(CONNECTED_KEY) !== '1') return false;
  } catch {
    return false;
  }
  if ((await queryMidiPermission({ sysex: true })) !== 'granted') return false;
  const nodeId = maschineSurfaceId();
  if (!nodeId || status !== 'idle') return false;
  return maschineConnect(nodeId, opts.seam, { ...opts, recordPress: false, pressed: false });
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
  socketEverOpened = false;
  tabChannelOverride = undefined;
  listeners.clear();
  viewListeners.clear();
  testAccess = null;
  surfaces.length = 0;
}

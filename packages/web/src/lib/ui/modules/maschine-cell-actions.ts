// MASCHINE CONTROL — the CONNECT gesture and the live session it starts.
//
// ONE plain-TypeScript action seam (the module-surfaces rule: a one-shot
// behaviour lives in one action, so a second surface is a call rather than a
// copy). The ranked shell cell and any future surface both call
// `maschineConnect`. The session it starts is owned HERE, not by a component,
// so it survives the dock collapsing or the surface unmounting.
//
// WHAT IS LIVE AND WHAT IS INJECTED. `MaschineLinkSeam` is the hardware edge:
// open sysex-capable MIDI, find our device's ports, send and receive. Tests and
// the simulated device replace it; everything above it (handshake, encoder
// routing, feedback) is the real `MaschineController`.
//
// The control plane only. Video frames need a bulk transport that is a per-rig
// choice (see $lib/control/maschine/maschine-protocol.ts); the session exposes
// which sources each screen wants through `maschineScreenSources()` for the
// frame pump to consume.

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
import {
  MASCHINE_CONTROL_TYPE,
  listMaschineControls,
  readMaschineData,
  type MaschineControlData,
} from '$lib/graph/maschine-control';
import { MASCHINE_PORT_NAME } from '$lib/control/maschine/maschine-protocol';
import {
  MaschineController,
  type MaschineSessionStatus,
} from '$lib/control/maschine/maschine-controller';
import type { ResolvedMaschineSlot } from '$lib/control/maschine/maschine-surface';
import { recordAudition } from '$lib/ui/modules/audition-ledger';

/** How often the session re-reads the rack and sends deltas. Matches the
 *  Electra feedback rate; an idle tick sends nothing. */
export const MASCHINE_REFRESH_MS = 33;

export type MaschineLinkStatus =
  | 'idle'
  | 'connecting'
  | 'ready'
  | 'no-midi-access'
  | 'no-device'
  | 'version-mismatch';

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
  return typeof name === 'string' && name.toLowerCase().includes(MASCHINE_PORT_NAME.toLowerCase());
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

function liveData(): MaschineControlData | null {
  const id = maschineSurfaceId();
  return id ? readMaschineData(patch.nodes[id]) : null;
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
  if (!def || !def.outputs.some((o) => o.type === 'video')) return null;
  return (def.label ?? node.type).toUpperCase();
}

function liveDeliver(moduleId: string, paramId: string, value: number): void {
  // The coalescing graph pump first (transient engine write per message, one
  // durable commit per gesture). It declines params that are not flat graph
  // params (TOYBOX's nested ones), which fall back to the surface setter.
  if (deliverValueToGraph(moduleId, paramId, value)) return;
  resolveSurfaceParam(patch.nodes[moduleId] as ModuleNode | undefined, paramId)?.set(value);
}

// ──────────────────────────── the session ────────────────────────────

let status: MaschineLinkStatus = 'idle';
let controller: MaschineController | null = null;
let release: (() => void) | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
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

function setStatus(next: MaschineLinkStatus): void {
  if (next === status) return;
  status = next;
  for (const l of listeners) l();
}

/** The video module each screen should be streaming (null = legends). Empty
 *  until the device is ready. */
export function maschineScreenSources(): Array<string | null> {
  return (controller?.screenStates ?? []).map((s) => s.sourceId);
}

/** Re-read the rack now instead of waiting for the next tick. */
export function maschineRefresh(): number {
  return controller?.refresh() ?? 0;
}

export function maschineDisconnect(): void {
  if (timer !== null) clearInterval(timer);
  timer = null;
  release?.();
  release = null;
  controller?.stop();
  controller = null;
  setStatus('idle');
}

function sessionStatus(s: MaschineSessionStatus): void {
  if (s === 'ready') setStatus('ready');
  else if (s === 'version-mismatch') setStatus('version-mismatch');
}

/**
 * Connect to the device and start driving it. Returns true when a connection
 * attempt was started. `opts.tick` is false in unit tests, which call
 * `maschineRefresh()` themselves instead of running a timer.
 */
export function maschineConnect(
  nodeId: string,
  seam: MaschineLinkSeam = LIVE_LINK,
  opts: { recordPress?: boolean; tick?: boolean } = {},
): boolean {
  const recordPress = opts.recordPress !== false;
  if (status === 'connecting') return false;
  if (!seam.midiAvailable()) {
    if (recordPress) recordAudition({ nodeId, seam: 'engine-message', delivered: false });
    setStatus('no-midi-access');
    return false;
  }
  if (recordPress) recordAudition({ nodeId, seam: 'engine-message', delivered: true });
  maschineDisconnect();
  setStatus('connecting');
  void seam
    .open()
    .then((link) => {
      if (link === 'no-midi-access' || link === 'no-device') {
        setStatus(link);
        return;
      }
      const session = new MaschineController({
        data: liveData,
        resolveSlot: liveResolveSlot,
        resolveScreenTitle: maschineScreenTitle,
        deliver: liveDeliver,
        send: (frame) => link.send(frame),
        now: () => performance.now(),
        onStatus: sessionStatus,
      });
      controller = session;
      release = link.listen((data) => session.onMessage(data));
      session.start();
      if (opts.tick !== false) {
        timer = setInterval(() => session.refresh(), MASCHINE_REFRESH_MS);
      }
    })
    .catch(() => {
      setStatus('no-midi-access');
    });
  return true;
}

// ──────────────────────────── test seams ────────────────────────────

/** Hand the live link a fake MIDI access (a simulated device) instead of
 *  prompting the browser. Null restores the real path. */
export function __test_setMaschineAccess(fake: MidiFullAccessLike | null): void {
  testAccess = fake;
}

export function __resetMaschineLink(): void {
  maschineDisconnect();
  listeners.clear();
  testAccess = null;
}

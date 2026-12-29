// WHO OWNS THE METAMODULE'S MIDI PORT.
//
// One link per module node, made by its factory and ended when the node leaves
// the rack. A view may come and go, or be there first: it subscribes by node id
// and owns nothing (the es9 bridge-owner learned this the hard way).
//
// Nothing here asks for MIDI until `connect()` is called from a press. Nothing
// about the link is saved in the rack or shared with a room: only the computer
// that pressed Connect sends.

import {
  requestMidiAccess,
  type MIDIAccessLike,
  type MidiAccessOutcome,
} from '$lib/audio/midi-access';
import type { MidiEventLike, MidiInputLike } from '$lib/audio/modules/midi-cv-buddy';
import type { CcOutputPort } from '$lib/midi/cc-out';
import { createMidiInputClaim } from '$lib/midi/input-attach';
import type { MmSender } from './sender';
import { MM_JACK_COUNT } from './wire';

export type MmLinkState =
  /** Nobody pressed Connect here, or the player picked no output. */
  | 'off'
  /** The browser is asking the player. */
  | 'asking'
  | 'unsupported'
  | 'refused'
  /** The browser never showed its question. */
  | 'no-prompt'
  | 'not-found'
  /** Sending; the first ping is still out. */
  | 'checking'
  /** Sending; the bridge patch does not answer. */
  | 'no-answer'
  /** Sending, and the patch answers. */
  | 'connected'
  /** The port went away. */
  | 'lost';

export interface MmPort {
  id: string;
  name: string;
}

export interface MmLinkSnapshot {
  state: MmLinkState;
  /** The output in use, or the one that was lost. */
  port: MmPort | null;
  outputs: readonly MmPort[];
  roundTripMs: number | null;
  /** Changes that went out after their moment. */
  late: number;
  /** The patch that answers is the sync patch, not the bridge. */
  syncPatch: boolean;
  /** That sync patch also plays jacks 4 to 8. */
  syncJacks: boolean;
  /** The sync patch has a field ramp on In 2. Null until it has said. */
  ramp: boolean | null;
}

export interface MmLink {
  /** Call straight from a press, with no await before it. */
  connect(): Promise<void>;
  /** Pick an output by hand; null for none. */
  choose(portId: string | null): void;
  pushAll(): boolean;
  snapshot(): MmLinkSnapshot;
  dispose(): void;
}

export interface MmLinkDeps {
  sender: MmSender;
  requestAccess?: (onLate: (access: MIDIAccessLike) => void) => Promise<MidiAccessOutcome>;
  /** Run `fn` every `ms`; returns the way to stop. */
  every?: (fn: () => void, ms: number) => () => void;
  onChange?: (snap: MmLinkSnapshot) => void;
}

const PING_EVERY_MS = 1000;
/** One missed ping means nothing: the patch only answers a value that changed. */
const MISSES_BEFORE_NO_ANSWER = 3;
const PORT_NAME = /metamodule/i;
const ALL_JACKS = Array.from({ length: MM_JACK_COUNT }, (_, j) => j);

export const MM_LINK_OFF: MmLinkSnapshot = {
  state: 'off',
  port: null,
  outputs: [],
  roundTripMs: null,
  late: 0,
  syncPatch: false,
  syncJacks: false,
  ramp: null,
};

function livePorts(ports: MIDIAccessLike['outputs']): MmPort[] {
  return [...ports]
    .filter(([, p]) => p.state !== 'disconnected')
    .map(([id, p]) => ({ id, name: p.name ?? id }));
}

export function createMmLink(deps: MmLinkDeps): MmLink {
  const { sender } = deps;
  const requestAccess =
    deps.requestAccess ?? ((onLateResolve) => requestMidiAccess({ onLateResolve }));
  const every =
    deps.every ??
    ((fn, ms) => {
      const id = setInterval(fn, ms);
      return () => clearInterval(id);
    });
  const claim = createMidiInputClaim('metamodule');

  let access: MIDIAccessLike | null = null;
  let disposed = false;
  /** The state while no port is in use. */
  let idle: MmLinkState = 'off';
  let port: MmPort | null = null;
  let bound = false;
  let answered = false;
  let ticks = 0;
  let stopTicking: (() => void) | null = null;
  let lastPublished = '';

  function snapshot(): MmLinkSnapshot {
    const { missedInARow, roundTripMs, late, syncPatch, syncJacks, ramp } = sender.stats();
    let state = idle;
    if (bound) {
      if (missedInARow >= MISSES_BEFORE_NO_ANSWER) state = 'no-answer';
      else state = answered ? 'connected' : 'checking';
    }
    return {
      state,
      port,
      outputs: access ? livePorts(access.outputs) : [],
      roundTripMs,
      late,
      syncPatch,
      syncJacks,
      ramp,
    };
  }

  function publish(): void {
    const snap = snapshot();
    const key = JSON.stringify(snap);
    if (key === lastPublished) return;
    lastPublished = key;
    deps.onChange?.(snap);
  }

  function onMidi(ev: MidiEventLike): void {
    if (!ev.data) return;
    if (sender.receive(ev.data)) answered = true;
    publish();
  }

  function tick(): void {
    ticks += 1;
    // Every second until the patch answers, then every other second.
    if (!answered || ticks % 2 === 0) sender.ping();
    publish();
  }

  function letGo(next: MmLinkState): void {
    stopTicking?.();
    stopTicking = null;
    claim.detach();
    sender.setPort(null);
    bound = false;
    idle = next;
  }

  /** Leave the jacks at 0 V rather than wherever they were. */
  function release(next: MmLinkState): void {
    if (bound) sender.toZero(ALL_JACKS);
    letGo(next);
  }

  /** Hear the patch's answers. The input can turn up after the output does. */
  function listen(): void {
    if (!access || !port) return;
    const name = port.name;
    const inputs = livePorts(access.inputs);
    const found = inputs.find((p) => p.name === name) ?? inputs.find((p) => PORT_NAME.test(p.name));
    const input = found && (access.inputs.get(found.id) as unknown as MidiInputLike);
    if (input && claim.size() === 1 && claim.owns(input)) return;
    claim.attachOnly(input ? [input] : [], onMidi);
  }

  function bind(target: MmPort): void {
    if (!access) return;
    port = target;
    bound = true;
    answered = false;
    ticks = 0;
    listen();
    sender.setPort(access.outputs.get(target.id) as unknown as CcOutputPort);
    sender.pushAll();
    sender.ping();
    stopTicking = every(tick, PING_EVERY_MS);
  }

  /** Follow the list of ports: let go of one that left, take one that came. */
  function refresh(): void {
    if (disposed || !access) return;
    const outputs = livePorts(access.outputs);
    if (bound && !outputs.some((p) => p.id === port?.id)) letGo('lost');
    if (!bound && idle === 'lost') {
      // Its id may be new after a replug; its name is not.
      const back =
        outputs.find((p) => p.id === port?.id) ?? outputs.find((p) => p.name === port?.name);
      if (back) bind(back);
    } else if (!bound && idle === 'not-found') {
      const found = outputs.find((p) => PORT_NAME.test(p.name));
      if (found) bind(found);
    }
    if (bound) listen();
    publish();
  }

  function adopt(granted: MIDIAccessLike): void {
    if (disposed) return;
    access = granted;
    access.onstatechange = refresh;
    if (!bound && idle !== 'lost') idle = 'not-found';
    refresh();
  }

  return {
    async connect() {
      if (disposed) return;
      if (bound) {
        sender.pushAll();
        return;
      }
      if (access) {
        adopt(access);
        return;
      }
      const pending = requestAccess(adopt);
      idle = 'asking';
      publish();
      const outcome = await pending;
      if (disposed || access) return;
      if (outcome.kind === 'granted') adopt(outcome.access);
      else {
        idle = outcome.kind === 'denied' ? 'refused' : outcome.kind;
        publish();
      }
    },

    choose(portId) {
      if (disposed || !access || (bound && port?.id === portId)) return;
      release('off');
      port = null;
      const target = livePorts(access.outputs).find((p) => p.id === portId);
      if (target) bind(target);
      publish();
    },

    pushAll: () => bound && sender.pushAll(),

    snapshot,

    dispose() {
      if (disposed) return;
      release('off');
      disposed = true;
      port = null;
      if (access) access.onstatechange = null;
      access = null;
      publish();
    },
  };
}

// ── by node id, for the views ───────────────────────────────────────────────

const links = new Map<string, MmLink>();
/** Apart from the links, so a view that mounts before the engine has made the
 *  node still hears about it. */
const listeners = new Map<string, Set<(snap: MmLinkSnapshot) => void>>();

export function mmLinkFor(nodeId: string): MmLink | undefined {
  return links.get(nodeId);
}

export function openMmLink(nodeId: string, sender: MmSender): MmLink {
  links.get(nodeId)?.dispose();
  const link = createMmLink({
    sender,
    onChange: (snap) => {
      for (const fn of listeners.get(nodeId) ?? []) fn(snap);
    },
  });
  links.set(nodeId, link);
  return link;
}

export function closeMmLink(nodeId: string): void {
  links.get(nodeId)?.dispose();
  links.delete(nodeId);
}

/** Hear the state now and whenever it changes. Unsubscribing leaves the link be. */
export function subscribeMmLink(
  nodeId: string,
  fn: (snap: MmLinkSnapshot) => void,
): () => void {
  const set = listeners.get(nodeId) ?? new Set();
  listeners.set(nodeId, set);
  set.add(fn);
  fn(links.get(nodeId)?.snapshot() ?? MM_LINK_OFF);
  return () => {
    set.delete(fn);
    if (set.size === 0 && listeners.get(nodeId) === set) listeners.delete(nodeId);
  };
}

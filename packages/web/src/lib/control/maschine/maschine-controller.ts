// MASCHINE CONTROL — the session with one device. Owns the handshake, routes
// encoder turns to param writes, and keeps the device's legends in step with
// the rack. Every outside effect is an injected seam, so the whole session is
// node-testable with no MIDI, no store and no engine.
//
// LIFECYCLE
//
//   start()    sends HELLO. Nothing else is sent until the device answers with
//              a matching protocol version — an unknown device on a port that
//              merely has our name is never driven.
//   refresh()  call on any rack change and on a steady tick. Sends only deltas.
//   stop()     forgets the device. A later start() repaints it from scratch.
//
// WHY AN ENCODER TURN KEEPS ITS OWN VALUE FOR A MOMENT. The durable store write
// behind `deliver` is coalesced (the MIDI-rate Y.Doc storm guard), so the store
// LAGS a fast twist. Stepping the next detent from the stale store value would
// make the knob crawl. The session therefore remembers the value it last
// delivered and steps from that until the hold window passes with no further
// turn, by which time the store has caught up.

import { MASCHINE_ENCODERS, bindingAtEncoder, type MaschineControlData } from '$lib/graph/maschine-control';
import {
  MASCHINE_PROTOCOL_VERSION,
  decodeMaschineMessage,
  frameHello,
} from './maschine-protocol';
import {
  MaschineFeedback,
  maschineSurfaceState,
  turnEncoder,
  type MaschineScreenState,
  type MaschineSlotState,
  type ResolvedMaschineSlot,
} from './maschine-surface';

/** How long a delivered value outranks the store after the last turn. Longer
 *  than the cc pump's coalescing window, short enough that an external change
 *  to the same param shows up promptly. */
export const MASCHINE_LIVE_HOLD_MS = 400;

export type MaschineSessionStatus =
  | 'idle'
  | 'handshaking'
  | 'ready'
  | 'version-mismatch';

export interface MaschineControllerSeams {
  /** The maschineControl node's data, or null when there is no such node. */
  data(): MaschineControlData | null;
  resolveSlot(moduleId: string, paramId: string): ResolvedMaschineSlot | null;
  resolveScreenTitle(moduleId: string): string | null;
  /** Write a value, in the param's own units, through the graph. */
  deliver(moduleId: string, paramId: string, value: number): void;
  /** Send one MIDI message to the device. */
  send(frame: Uint8Array): void;
  /** Milliseconds, monotonic. */
  now(): number;
  onStatus?(status: MaschineSessionStatus): void;
  /** The device's FRAME ACK for a video frame (see the frame pump). */
  onFrameAck?(screen: number, seq: number, result: number): void;
}

export class MaschineController {
  private status: MaschineSessionStatus = 'idle';
  private readonly feedback = new MaschineFeedback();
  private readonly held = new Map<string, { value: number; at: number }>();
  private screens: MaschineScreenState[] = [];
  private slots: Array<MaschineSlotState | null> = [];

  constructor(private readonly seams: MaschineControllerSeams) {}

  get sessionStatus(): MaschineSessionStatus {
    return this.status;
  }

  /** What each screen is currently set to show — the frame pump reads this to
   *  know which video modules to stream. Empty until the device is ready. */
  get screenStates(): readonly MaschineScreenState[] {
    return this.screens;
  }

  /** What each encoder's legend shows (null = empty), as last sent to the
   *  device. Empty until the device is ready. */
  get slotStates(): ReadonlyArray<MaschineSlotState | null> {
    return this.slots;
  }

  start(): void {
    this.feedback.reset();
    this.held.clear();
    this.screens = [];
    this.slots = [];
    this.setStatus('handshaking');
    this.seams.send(frameHello());
  }

  stop(): void {
    this.feedback.reset();
    this.held.clear();
    this.screens = [];
    this.slots = [];
    this.setStatus('idle');
  }

  /** Feed one inbound MIDI message from the device's port. */
  onMessage(data: ArrayLike<number>): void {
    const ev = decodeMaschineMessage(data, MASCHINE_ENCODERS);
    if (!ev) return;
    if (ev.kind === 'hello') {
      if (ev.version !== MASCHINE_PROTOCOL_VERSION) {
        this.setStatus('version-mismatch');
        return;
      }
      // A hello after we were already ready means the firmware restarted and
      // has forgotten everything: repaint from scratch.
      this.feedback.reset();
      this.setStatus('ready');
      this.refresh();
      return;
    }
    if (this.status !== 'ready') return;
    if (ev.kind === 'frameAck') {
      this.seams.onFrameAck?.(ev.screen, ev.seq, ev.result);
      return;
    }
    this.turn(ev.slot, ev.delta);
  }

  /** Bring the device up to date with the rack. Returns frames sent. */
  refresh(): number {
    if (this.status !== 'ready') return 0;
    const data = this.seams.data();
    const state = maschineSurfaceState({
      data: data ?? {},
      resolveSlot: (m, p) => this.resolve(m, p),
      resolveScreenTitle: (m) => this.seams.resolveScreenTitle(m),
    });
    this.screens = state.screens;
    this.slots = state.slots;
    return this.feedback.sync(state, (f) => this.seams.send(f));
  }

  private turn(slot: number, delta: number): void {
    const data = this.seams.data();
    const b = data ? bindingAtEncoder(data, slot) : undefined;
    if (!b) return;
    const next = turnEncoder(this.resolve(b.moduleId, b.paramId), delta);
    if (next === null) return;
    this.held.set(heldKey(b.moduleId, b.paramId), { value: next, at: this.seams.now() });
    this.seams.deliver(b.moduleId, b.paramId, next);
    this.refresh();
  }

  /** Resolve a slot, letting a just-delivered value outrank the lagging store. */
  private resolve(moduleId: string, paramId: string): ResolvedMaschineSlot | null {
    const r = this.seams.resolveSlot(moduleId, paramId);
    if (!r) return null;
    const key = heldKey(moduleId, paramId);
    const h = this.held.get(key);
    if (!h) return r;
    if (this.seams.now() - h.at >= MASCHINE_LIVE_HOLD_MS) {
      this.held.delete(key);
      return r;
    }
    return { ...r, value: h.value };
  }

  private setStatus(next: MaschineSessionStatus): void {
    if (next === this.status) return;
    this.status = next;
    this.seams.onStatus?.(next);
  }
}

function heldKey(moduleId: string, paramId: string): string {
  return `${moduleId}:${paramId}`;
}

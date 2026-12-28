// MASCHINE CONTROL — the session with one device. Owns the handshake, runs the
// modes (maschine-modes.ts) on every button, pad and knob, and keeps the
// device's screens, legends and lights in step with the rack. Every outside
// effect is an injected seam, so the whole session is node-testable with no
// MIDI, no store and no engine.
//
// LIFECYCLE
//
//   start()    sends HELLO. Nothing else is sent until the device answers with
//              a matching protocol version — an unknown device on a port that
//              merely has our name is never driven.
//   hello()    says HELLO again while waiting, for a daemon that starts late.
//   refresh()  call on any rack change and on a steady tick. Sends only deltas.
//   stop()     lets go of anything held and forgets the device. A later
//              start() repaints it from scratch, IN THE SAME PLACE: the modes
//              (mode, lane, view, octave …) live as long as this object does,
//              so a pulled cable does not send the player back to Play.
//
// WHY A KNOB TURN KEEPS ITS OWN VALUE FOR A MOMENT. The durable store write
// behind `deliver` is coalesced (the MIDI-rate Y.Doc storm guard), so the store
// LAGS a fast twist. Stepping the next detent from the stale store value would
// make the knob crawl. The session therefore remembers the value it last
// delivered and steps from that until the hold window passes with no further
// turn, by which time the store has caught up.

import { MASCHINE_PROTOCOL_VERSION, MaschineButton, decodeMaschineMessage, frameHello } from './maschine-protocol';
import { MASCHINE_KNOBS, MaschineModes, type MaschineAction, type MaschineDesignAction, type MaschineOnScreen, type MaschineWorld } from './maschine-modes';
import type { MaschineEditResult } from './maschine-design';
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

export type MaschineSessionStatus = 'idle' | 'handshaking' | 'ready' | 'version-mismatch';

/** Everything the modes do apart from turning a knob. */
export type MaschineRackAction = Exclude<MaschineAction, { kind: 'turn' }>;

export interface MaschineControllerSeams {
  /** The rack as the modes see it, read fresh. */
  world(): MaschineWorld;
  resolveSlot(moduleId: string, paramId: string): ResolvedMaschineSlot | null;
  /** Write a value, in the param's own units, through the graph. */
  deliver(moduleId: string, paramId: string, value: number): void;
  /** Launch, stop, play a note, run the transport, edit a step. A Design edit
   *  and the app's undo answer with what came of it. */
  act(action: MaschineRackAction): MaschineEditResult | void;
  /** Is the device showing exactly these Design screens now? */
  onScreen?: MaschineOnScreen;
  /** Send one MIDI message to the device. */
  send(frame: Uint8Array): void;
  /** Milliseconds, monotonic. */
  now(): number;
  onStatus?(status: MaschineSessionStatus): void;
  /** The device's FRAME ACK for a video frame (see the frame pump). */
  onFrameAck?(screen: number, seq: number, result: number): void;
  /** A matching HELLO reply: the device remembers nothing it was shown. */
  onFresh?(): void;
}

/** A rack with nothing in it. A step pad let go against it edits nothing. */
const NO_RACK: MaschineWorld = {
  lanes: [],
  scenes: [],
  scenePlaying: null,
  sceneQueued: null,
  looks: [],
  lookPlaying: null,
  lookQueued: null,
  videoModules: [],
  running: false,
};

export class MaschineController {
  private status: MaschineSessionStatus = 'idle';
  private readonly feedback = new MaschineFeedback();
  private readonly held = new Map<string, { value: number; at: number }>();
  private screens: MaschineScreenState[] = [];
  private slots: Array<MaschineSlotState | null> = [];
  private modeLine = '';
  private ideasDown = false;
  private version: number | null = null;
  readonly modes = new MaschineModes();

  constructor(private readonly seams: MaschineControllerSeams) {}

  get sessionStatus(): MaschineSessionStatus {
    return this.status;
  }

  /** The protocol version the device last answered with, or null. */
  get deviceVersion(): number | null {
    return this.version;
  }

  /** What each screen is set to show — the frame pump reads this to know
   *  which video modules to stream. Empty until the device is ready. */
  get screenStates(): readonly MaschineScreenState[] {
    return this.screens;
  }

  /** What each knob's legend shows (null = empty), as last sent to the device.
   *  Empty until the device is ready. */
  get slotStates(): ReadonlyArray<MaschineSlotState | null> {
    return this.slots;
  }

  /** The face's one line: the mode, the pad view and the lane. */
  get line(): string {
    return this.modeLine;
  }

  start(): void {
    this.feedback.reset();
    this.held.clear();
    this.screens = [];
    this.slots = [];
    this.modeLine = '';
    this.setStatus('handshaking');
    this.seams.send(frameHello());
  }

  /** HELLO again, while no answer has come. */
  hello(): void {
    this.seams.send(frameHello());
  }

  stop(): void {
    this.letGo();
    this.feedback.reset();
    this.held.clear();
    this.screens = [];
    this.slots = [];
    this.modeLine = '';
    this.setStatus('idle');
  }

  /** Feed one inbound MIDI message from the device's port. */
  onMessage(data: ArrayLike<number>): void {
    const ev = decodeMaschineMessage(data, MASCHINE_KNOBS);
    if (!ev) return;
    if (ev.kind === 'hello') {
      this.version = ev.version;
      if (ev.version !== MASCHINE_PROTOCOL_VERSION) {
        this.setStatus('version-mismatch');
        return;
      }
      // A hello after we were already ready means the device restarted and
      // has forgotten everything: repaint from scratch. Notes it was holding
      // are let go.
      this.letGo();
      this.feedback.reset();
      this.seams.onFresh?.();
      this.setStatus('ready');
      this.refresh();
      return;
    }
    if (this.status !== 'ready') return;
    if (ev.kind === 'frameAck') {
      this.seams.onFrameAck?.(ev.screen, ev.seq, ev.result);
      return;
    }
    if (ev.kind === 'button' && ev.id === MaschineButton.IDEAS) this.ideasDown = ev.down;
    const world = this.seams.world();
    for (const a of this.modes.handle(ev, world, this.seams.now())) {
      if (a.kind === 'turn') this.turn(a.moduleId, a.paramId, a.delta, a.fine);
      else if (a.kind === 'rackEdit' || a.kind === 'rackUndo' || a.kind === 'rackRedo') this.edit(a, world);
      else this.seams.act(a);
    }
    this.refresh();
  }

  /** An edit is made only from a screen the player can see: the one the device
   *  says it is showing, and still the true one. A press that came too early is
   *  dropped, never kept for later. */
  private edit(a: MaschineDesignAction, world: MaschineWorld): void {
    const now = this.seams.now();
    const seen = a.kind !== 'rackEdit' || !this.seams.onScreen
      || this.seams.onScreen(this.modes.view(world, now).screens.map((s) => s.design ?? null));
    const r = seen ? (this.seams.act(a) ?? { ok: true as const }) : { ok: false as const, why: 'Wait for the screens', then: 'then press again' };
    this.modes.answered(a, r, this.seams.world(), now);
  }

  /** Bring the device up to date with the rack. Returns frames sent. */
  refresh(): number {
    if (this.status !== 'ready') return 0;
    // NOTE REPEAT's hits and STEP's short notes are due on the clock.
    if (this.modes.timed) {
      for (const a of this.modes.tick(this.seams.world(), this.seams.now())) {
        if (a.kind === 'turn') this.turn(a.moduleId, a.paramId, a.delta, a.fine);
        else this.seams.act(a);
      }
    }
    const view = this.modes.view(this.seams.world(), this.seams.now(), this.seams.onScreen);
    const state = maschineSurfaceState(view, (t) => this.resolve(t.moduleId, t.paramId));
    this.screens = state.screens;
    this.slots = state.slots;
    this.modeLine = view.line;
    return this.feedback.sync(state, (f) => this.seams.send(f));
  }

  /** The device can no longer say what was let go, so let go of everything held
   *  down: notes, buttons, step pads and IDEAS. Where the player is stays,
   *  except that Design closes: an edit is not picked up half way. */
  private letGo(): void {
    this.modes.dropDesign();
    for (const a of this.modes.releaseAll()) this.seams.act(a as MaschineRackAction);
    // What is still held now is step pads. Their let-go goes against an empty
    // rack: against the real one it would count as a tap and take the note out.
    for (const pad of this.modes.heldPads()) {
      this.modes.handle({ kind: 'pad', pad, down: false, velocity: 0 }, NO_RACK, this.seams.now());
    }
    if (this.ideasDown) {
      this.ideasDown = false;
      // As if held a long time: not the quick tap that keeps the help up.
      this.modes.handle({ kind: 'button', id: MaschineButton.IDEAS, down: false }, NO_RACK, Number.POSITIVE_INFINITY);
    }
  }

  private turn(moduleId: string, paramId: string, delta: number, fine = false): void {
    const next = turnEncoder(this.resolve(moduleId, paramId), delta, fine);
    if (next === null) return;
    this.held.set(heldKey(moduleId, paramId), { value: next, at: this.seams.now() });
    this.seams.deliver(moduleId, paramId, next);
  }

  /** Resolve a control, letting a just-delivered value outrank the lagging store. */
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

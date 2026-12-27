// THE TIMED MIDI SENDER for the MetaModule bridge.
//
// The audio thread (dsp mm-tap) says "this jack changed, on this sample". The
// sender works out when that sample will be heard and hands the port the bytes
// with that time attached, so a busy moment on the main thread costs nothing as
// long as it is shorter than the head start.
//
// It never asks for MIDI and never picks a port: the owner of the link does that
// and calls `setPort`. With no port it only remembers where each jack should be.
//
// A FAST VOLTAGE CANNOT FLOOD THE PORT, and there are two reasons why:
//   1. The tap reports a jack at most 250 times a second.
//   2. If the main thread stalls, those reports arrive all at once. The sender
//      leaves MIN_GAP_MS between two messages for one jack; what comes sooner
//      waits in a single slot, and a newer value replaces it. The last value
//      always goes out.
//
// The clocks and the timer are passed in, so a test can own them.

import type { CcOutputPort } from '$lib/midi/cc-out';
import { audioTimeToPerformanceNow, measureCtxOffset } from '$lib/audio/midi-timing';
import {
  MM_JACK_COUNT,
  MM_N_ZERO,
  MM_PING_CC,
  MM_PONG_CC,
  packMessages,
  plainCc,
  readCcs,
  slotMessages,
  type MmSlot,
} from './wire';

/** Shortest time between two messages for one jack. A little under the tap's
 *  own 4 ms, so normal traffic with a wobble in its times never waits. */
export const MIN_GAP_MS = 3;

/** Nothing is handed to the port further ahead than this, because a message
 *  given to it with a time cannot be taken back. In use the head start is the
 *  output delay plus the player's trim, well under it. */
export const MAX_AHEAD_MS = 100;

/** How often the audio-to-MIDI clock offset is measured afresh. */
const OFFSET_WINDOW_MS = 2000;

/** A ping still unanswered after this long counts as missed. */
export const PING_TIMEOUT_MS = 1000;

/** The tap's message, as it arrives. */
export interface MmChanges {
  frames: readonly number[];
  jacks: readonly number[];
  numbers: readonly number[];
}

export interface MmSenderDeps {
  /** `performance.now()`. */
  nowMs(): number;
  /** `audioContext.currentTime`. */
  ctxTimeS(): number;
  sampleRate: number;
  /** How long after a sample's context time it is heard, in seconds. The caller
   *  decides: the browser's own output and the ES-9's helper program differ. */
  outputDelayS(): number;
  /** The player's trim, in milliseconds. */
  delayMs(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export interface MmSenderStats {
  /** Sends that reached the port. */
  sent: number;
  /** Changes whose moment had already passed; they went out at once. */
  late: number;
  /** The worst of those, in milliseconds. */
  worstLateMs: number;
  /** Values replaced by a newer one before they were sent. */
  merged: number;
  /** Sends the port refused. */
  failed: number;
  pingsSent: number;
  pongs: number;
  /** Pings missed since the last answer. One is not a problem, see `ping`. */
  missedInARow: number;
  /** The last round trip, or null before the first answer. */
  roundTripMs: number | null;
}

export interface MmSender {
  /** Attach to a port, or null for none. Forgets what the old one was told; the
   *  caller follows up with `pushAll`. */
  setPort(port: CcOutputPort | null): void;
  /** Take one message from the tap. */
  changes(report: MmChanges): void;
  /** Send all nine numbers again: on connect, on reconnect, after the audio
   *  engine resumes, and when the player asks. False if there is no port. */
  pushAll(): boolean;
  /** Put jacks at 0 V before the port is let go. Where each jack should be is
   *  not forgotten: the next `pushAll` brings it back. */
  toZero(jacks: readonly number[]): void;
  /** Ask the patch whether it is there. */
  ping(): void;
  /** Give the sender a message from the MetaModule. True if it was a ping's answer. */
  receive(bytes: ArrayLike<number>): boolean;
  stats(): MmSenderStats;
  dispose(): void;
}

interface JackState {
  /** Where the jack should be: the newest number the tap reported. */
  want: number;
  /** The last number the port was given, or null if it may not know. */
  told: number | null;
  /** The time attached to that message. */
  toldAtMs: number;
  /** Set while `want` is waiting for the gap to pass, and when it was meant for. */
  timer: unknown;
  wantAtMs: number;
}

export function createMmSender(deps: MmSenderDeps): MmSender {
  let port: CcOutputPort | null = null;
  const jacks: JackState[] = Array.from({ length: MM_JACK_COUNT }, () => ({
    want: MM_N_ZERO,
    told: null,
    toldAtMs: -Infinity,
    timer: null,
    wantAtMs: -Infinity,
  }));

  const counts = { sent: 0, late: 0, worstLateMs: 0, merged: 0, failed: 0, pingsSent: 0, pongs: 0 };
  let missedInARow = 0;
  let roundTripMs: number | null = null;
  let pingCount = 0;
  let waiting: { value: number; atMs: number } | null = null;

  // `currentTime` only moves once a block, so one reading is up to a block low
  // and never high. The highest of many readings is the best one.
  let offsetNow = -Infinity;
  let offsetBefore = -Infinity;
  let windowStartMs = -Infinity;

  function clockOffsetS(now: number): number {
    if (now - windowStartMs > OFFSET_WINDOW_MS) {
      offsetBefore = offsetNow;
      offsetNow = -Infinity;
      windowStartMs = now;
    }
    offsetNow = Math.max(offsetNow, measureCtxOffset(deps.ctxTimeS(), now));
    return Math.max(offsetNow, offsetBefore);
  }

  function forgetClock(): void {
    offsetNow = -Infinity;
    offsetBefore = -Infinity;
    windowStartMs = -Infinity;
  }

  function give(messages: readonly Uint8Array[], atMs: number): boolean {
    if (!port || messages.length === 0) return false;
    try {
      // One send for all of them: this is the line to change if bench step 2.4
      // says two sends with one time work better.
      port.send(packMessages(messages), atMs);
      counts.sent += 1;
      return true;
    } catch {
      // A port can go away between the check and the send.
      counts.failed += 1;
      return false;
    }
  }

  function dropTimer(jack: JackState): void {
    if (jack.timer !== null) deps.clearTimer(jack.timer);
    jack.timer = null;
  }

  function sendJack(slot: number, atMs: number): void {
    const jack = jacks[slot]!;
    if (!port || jack.want === jack.told) return;
    if (give(slotMessages(slot, jack.want, jack.told), atMs)) {
      jack.told = jack.want;
      jack.toldAtMs = atMs;
    } else {
      jack.told = null;
    }
  }

  function change(slot: number, n: number, targetMs: number, now: number): void {
    const jack = jacks[slot];
    if (!jack) return;
    if (jack.timer !== null) counts.merged += 1;
    jack.want = n;
    jack.wantAtMs = targetMs;
    if (!port || jack.timer !== null) return;

    if (targetMs < now) {
      counts.late += 1;
      counts.worstLateMs = Math.max(counts.worstLateMs, now - targetMs);
    }
    const atMs = Math.min(now + MAX_AHEAD_MS, Math.max(now, targetMs));
    const earliest = jack.toldAtMs + MIN_GAP_MS;
    if (atMs >= earliest) {
      sendJack(slot, atMs);
      return;
    }
    jack.timer = deps.setTimer(
      () => {
        jack.timer = null;
        const t = deps.nowMs();
        sendJack(slot, Math.max(t, earliest, Math.min(t + MAX_AHEAD_MS, jack.wantAtMs)));
      },
      // Wait out the shortfall, not until `earliest` itself: that keeps the head start.
      earliest - atMs,
    );
  }

  /** A time no earlier than anything already handed over, so nothing queued can
   *  land after it. */
  function afterEverything(): number {
    return jacks.reduce((t, jack) => Math.max(t, jack.toldAtMs), deps.nowMs());
  }

  function resend(slots: readonly MmSlot[], numberOf: (slot: MmSlot) => number): boolean {
    const atMs = afterEverything();
    const ok = give(slots.flatMap((slot) => slotMessages(slot, numberOf(slot), null)), atMs);
    for (const slot of slots) {
      if (slot === 'zero') continue;
      const jack = jacks[slot]!;
      dropTimer(jack);
      jack.told = ok ? numberOf(slot) : null;
      if (ok) jack.toldAtMs = atMs;
    }
    return ok;
  }

  function checkPingTimeout(now: number): void {
    if (waiting && now - waiting.atMs > PING_TIMEOUT_MS) {
      waiting = null;
      missedInARow += 1;
    }
  }

  return {
    setPort(next) {
      for (const jack of jacks) {
        dropTimer(jack);
        jack.told = null;
        jack.toldAtMs = -Infinity;
      }
      port = next;
      waiting = null;
      missedInARow = 0;
      roundTripMs = null;
    },

    changes(report) {
      const now = deps.nowMs();
      const offsetS = clockOffsetS(now);
      const delayS = deps.outputDelayS();
      const trimMs = deps.delayMs();
      for (let i = 0; i < report.jacks.length; i++) {
        const heardAtS = report.frames[i]! / deps.sampleRate + delayS;
        change(
          report.jacks[i]!,
          report.numbers[i]!,
          audioTimeToPerformanceNow(heardAtS, offsetS) + trimMs,
          now,
        );
      }
    },

    pushAll() {
      forgetClock();
      // The zero line first. In one send with the rest, so the jacks spend as
      // little time as possible without their other half.
      return resend(['zero', ...jacks.keys()], (slot) =>
        slot === 'zero' ? MM_N_ZERO : jacks[slot]!.want,
      );
    },

    toZero(which) {
      if (which.length > 0) resend([...which], () => MM_N_ZERO);
    },

    ping() {
      const now = deps.nowMs();
      checkPingTimeout(now);
      // One at a time. The patch answers only a CHANGED value, so the first ping
      // after a reload can match the last one it saw and get no answer; the next
      // one will.
      if (waiting) return;
      const value = pingCount;
      waiting = { value, atMs: now };
      if (!give([plainCc(MM_PING_CC, value)], now)) {
        waiting = null;
        return;
      }
      pingCount = (pingCount + 1) % 128;
      counts.pingsSent += 1;
    },

    receive(bytes) {
      let answered = false;
      for (const { cc, value } of readCcs(bytes)) {
        if (cc !== MM_PONG_CC || !waiting || value !== waiting.value) continue;
        roundTripMs = deps.nowMs() - waiting.atMs;
        waiting = null;
        missedInARow = 0;
        counts.pongs += 1;
        answered = true;
      }
      return answered;
    },

    stats() {
      checkPingTimeout(deps.nowMs());
      return { ...counts, missedInARow, roundTripMs };
    },

    dispose() {
      for (const jack of jacks) dropTimer(jack);
      port = null;
      waiting = null;
    },
  };
}

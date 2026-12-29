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
  MM_SYNC_CONTROLS,
  MM_SYNC_JACKS_CC,
  MM_SYNC_MARK_CC,
  MM_SYNC_OUTPUTS,
  MM_SYNC_RAMP_CC,
  packMessages,
  plainCc,
  readCcs,
  slotMessages,
  syncCvAt,
  syncMixNumber,
  syncNumber,
  type MmSlot,
  type MmSyncControl,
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

/** Answers in a row that may lack the sync patch's mark, or its word about the
 *  ramp, before we believe it. One can go missing: the patch's modules pass a
 *  value on one sample later per cable. */
const SYNC_SILENCE = 2;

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
  /** The patch that answers is the sync patch. */
  syncPatch: boolean;
  /** That sync patch also plays the bridge's jacks, on Out 4 to Out 8. */
  syncJacks: boolean;
  /** It has a field ramp on In 2. Null until it has said. */
  ramp: boolean | null;
}

export interface MmSender {
  /** Attach to a port, or null for none. Forgets what the old one was told; the
   *  caller follows up with `pushAll`. */
  setPort(port: CcOutputPort | null): void;
  /** Take one message from the tap. */
  changes(report: MmChanges): void;
  /** Set the knob of one sync control. A cable (from `changes`) adds to it. Sent
   *  only while a sync patch answers; otherwise remembered until one does. */
  setSync(control: MmSyncControl, output: number, x: number): void;
  /** Send all nine numbers again (and the sync controls, to the sync patch): on
   *  connect, on reconnect, after the audio engine resumes, and when the player
   *  asks. False if there is no port. */
  pushAll(): boolean;
  /** Put jacks at 0 V before the port is let go, and the sync outputs' levels
   *  too. Where each should be is not forgotten: the next `pushAll` brings it back. */
  toZero(jacks: readonly number[]): void;
  /** Ask the patch whether it is there. */
  ping(): void;
  /** Give the sender a message from the MetaModule. True if it was a ping's answer. */
  receive(bytes: ArrayLike<number>): boolean;
  stats(): MmSenderStats;
  dispose(): void;
}

/** A jack, or one sync control: anything with a number of its own. */
interface Lane {
  slot: MmSlot;
  /** Where it should be: the newest number we were given. */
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
  const lane = (slot: MmSlot, want: number): Lane => ({
    slot,
    want,
    told: null,
    toldAtMs: -Infinity,
    timer: null,
    wantAtMs: -Infinity,
  });
  const jacks = Array.from({ length: MM_JACK_COUNT }, (_, j) => lane(j, MM_N_ZERO));
  const syncLanes = Array.from({ length: MM_SYNC_OUTPUTS }, (_, output) =>
    MM_SYNC_CONTROLS.map((control) => lane({ control, output }, syncNumber(control, 0))),
  );
  const allSync = syncLanes.flat();
  /** Each sync control's two halves: its knob, and what a cable adds. */
  const mixes = syncLanes.map((row) => row.map(() => ({ knob: 0, cable: 0 })));
  const lanes = [...jacks, ...allSync];

  let syncPatch = false;
  let syncJacks = false;
  /** MM_SYNC_JACKS_CC was heard since the last mark. */
  let heardJacks = false;
  let ramp: boolean | null = null;
  /** Answers since the mark was last seen, and since the ramp was. */
  let withoutMark = 0;
  let withoutRamp = 0;
  /** The value of the newest ping. */
  let pinged = 0;

  const counts = { sent: 0, late: 0, worstLateMs: 0, merged: 0, failed: 0, pingsSent: 0, pongs: 0 };
  let missedInARow = 0;
  let roundTripMs: number | null = null;
  /** 1 to 127, round and round. 0 is what a patch says when it is opened. */
  let pingCount = 1;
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

  function dropTimer(jack: Lane): void {
    if (jack.timer !== null) deps.clearTimer(jack.timer);
    jack.timer = null;
  }

  function sendJack(jack: Lane, atMs: number): void {
    if (!port || jack.want === jack.told) return;
    if (give(slotMessages(jack.slot, jack.want, jack.told), atMs)) {
      jack.told = jack.want;
      jack.toldAtMs = atMs;
    } else {
      jack.told = null;
    }
  }

  function change(jack: Lane, n: number, targetMs: number, now: number): void {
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
      sendJack(jack, atMs);
      return;
    }
    jack.timer = deps.setTimer(
      () => {
        jack.timer = null;
        const t = deps.nowMs();
        sendJack(jack, Math.max(t, earliest, Math.min(t + MAX_AHEAD_MS, jack.wantAtMs)));
      },
      // Wait out the shortfall, not until `earliest` itself: that keeps the head start.
      earliest - atMs,
    );
  }

  /** A time no earlier than anything already handed over, so nothing queued can
   *  land after it. */
  function afterEverything(): number {
    return lanes.reduce((t, jack) => Math.max(t, jack.toldAtMs), deps.nowMs());
  }

  function resend(which: readonly Lane[], numberOf: (lane: Lane) => number, zeroLine = false): boolean {
    const atMs = afterEverything();
    const messages = which.flatMap((one) => slotMessages(one.slot, numberOf(one), null));
    // The zero line first. In one send with the rest, so the jacks spend as
    // little time as possible without their other half.
    if (zeroLine) messages.unshift(...slotMessages('zero', MM_N_ZERO, null));
    const ok = give(messages, atMs);
    for (const one of which) {
      dropTimer(one);
      one.told = ok ? numberOf(one) : null;
      if (ok) one.toldAtMs = atMs;
    }
    return ok;
  }

  /** One half of a sync control moved: work out the sum and send it. */
  function mixSync(
    control: MmSyncControl,
    output: number,
    part: { knob?: number; cable?: number },
    targetMs: number,
    now: number,
  ): void {
    const at = MM_SYNC_CONTROLS.indexOf(control);
    const one = syncLanes[output]?.[at];
    if (!one) return;
    const mix = Object.assign(mixes[output]![at]!, part);
    const n = syncMixNumber(control, mix.knob, mix.cable);
    if (syncPatch) change(one, n, targetMs, now);
    else one.want = n;
  }

  function pushEverything(): boolean {
    forgetClock();
    return resend(syncPatch ? lanes : jacks, (one) => one.want, true);
  }

  function forgetSyncPatch(): void {
    syncPatch = false;
    syncJacks = false;
    heardJacks = false;
    ramp = null;
    withoutMark = 0;
    withoutRamp = 0;
    for (const one of allSync) {
      dropTimer(one);
      one.told = null;
    }
  }

  /** A sync patch's extra answers. They repeat the ping's value, except the ramp's
   *  one, which is 0 while no ramp runs. */
  function hearSync(cc: number, value: number): void {
    if (cc === MM_SYNC_RAMP_CC) {
      if (value !== 0) {
        ramp = true;
        withoutRamp = 0;
      } else if (pinged !== 0) {
        ramp = false;
      }
    } else if (cc === MM_SYNC_JACKS_CC) {
      heardJacks = true;
    } else if (cc === MM_SYNC_MARK_CC) {
      withoutMark = 0;
      syncJacks = heardJacks;
      heardJacks = false;
      if (value !== 0) {
        withoutRamp += 1;
        if (ramp === null || withoutRamp > SYNC_SILENCE) ramp = false;
      }
      if (!syncPatch) {
        syncPatch = true;
        resend(allSync, (one) => one.want);
      }
    }
  }

  function checkPingTimeout(now: number): void {
    if (waiting && now - waiting.atMs > PING_TIMEOUT_MS) {
      waiting = null;
      missedInARow += 1;
    }
  }

  return {
    setPort(next) {
      for (const one of lanes) {
        dropTimer(one);
        one.told = null;
        one.toldAtMs = -Infinity;
      }
      forgetSyncPatch();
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
        const targetMs = audioTimeToPerformanceNow(heardAtS, offsetS) + trimMs;
        const at = report.jacks[i]!;
        const jack = jacks[at];
        if (jack) change(jack, report.numbers[i]!, targetMs, now);
        else {
          const { control, output } = syncCvAt(at);
          mixSync(control, output, { cable: report.numbers[i]! }, targetMs, now);
        }
      }
    },

    setSync(control, output, x) {
      // No audio clock behind this one: it is a knob, so it goes now.
      const now = deps.nowMs();
      mixSync(control, output, { knob: x }, now, now);
    },

    pushAll: pushEverything,

    toZero(which) {
      const levels = syncPatch
        ? allSync.filter((one) => typeof one.slot === 'object' && one.slot.control === 'level')
        : [];
      const going = [...which.map((j) => jacks[j]!), ...levels];
      if (going.length > 0) resend(going, (one) => (levels.includes(one) ? 0 : MM_N_ZERO));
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
      pinged = value;
      if (!give([plainCc(MM_PING_CC, value)], now)) {
        waiting = null;
        return;
      }
      pingCount = (pingCount % 127) + 1;
      counts.pingsSent += 1;
    },

    receive(bytes) {
      let answered = false;
      for (const { cc, value } of readCcs(bytes)) {
        // A patch that has just been opened knows nothing, not even the zero line,
        // and says 0 once. We never ping with 0, so it can mean nothing else.
        // Without this its jacks would sit 5 V too high from the next change on.
        if (cc === MM_PONG_CC && value === 0) {
          forgetSyncPatch();
          pushEverything();
        }
        hearSync(cc, value);
        if (cc !== MM_PONG_CC || !waiting || value !== waiting.value) continue;
        roundTripMs = deps.nowMs() - waiting.atMs;
        waiting = null;
        missedInARow = 0;
        counts.pongs += 1;
        answered = true;
        // Another patch was opened: the sync patch signs every answer.
        withoutMark += 1;
        if (syncPatch && withoutMark > SYNC_SILENCE) forgetSyncPatch();
      }
      return answered;
    },

    stats() {
      checkPingTimeout(deps.nowMs());
      return { ...counts, missedInARow, roundTripMs, syncPatch, syncJacks, ramp };
    },

    dispose() {
      for (const one of lanes) dropTimer(one);
      port = null;
      waiting = null;
    },
  };
}

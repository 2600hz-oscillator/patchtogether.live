// What the bench page's buttons do, without the page (routes/metamodule/bench).
//
// Everything here runs because a person pressed something. It is handed a way to
// send, a clock and a way to wait, so a test can stand in for all three.
//
// The page is a measuring tool for a person at the rack, not part of the app.

import {
  MM_FEEDBACK_PING_CC,
  MM_N_ZERO,
  MM_PING_CC,
  MM_PONG_CC,
  joinBytes,
  packMessages,
  plainCc,
  slotMessages,
  voltsToNumber,
} from './wire';

export interface BenchIo {
  /** Hand bytes to the chosen port, at a time on `now`'s clock. */
  send(bytes: Uint8Array, atMs?: number): void;
  now(): number;
  /** Rejects when the person presses Stop. */
  wait(ms: number): Promise<void>;
  /** Hear every CC from the chosen input. Returns the way to stop. */
  onCc(fn: (cc: number, value: number, atMs: number) => void): () => void;
}

/** How far ahead timed messages are handed over. Short, because they cannot be
 *  taken back: after Stop the jack settles within this. */
const HEAD_START_MS = 20;
/** How much of a run is handed over at once. */
const CHUNK_MS = 50;

export type PingWay = 'patch' | 'feedback';

export interface PingResult {
  sent: number;
  answered: number;
  fastestMs: number | null;
  middleMs: number | null;
  slowestMs: number | null;
}

function summarise(sent: number, trips: number[]): PingResult {
  const sorted = [...trips].sort((a, b) => a - b);
  return {
    sent,
    answered: sorted.length,
    fastestMs: sorted[0] ?? null,
    middleMs: sorted[Math.floor(sorted.length / 2)] ?? null,
    slowestMs: sorted.at(-1) ?? null,
  };
}

/** Wait up to this long for one answer. */
export const PING_PATIENCE_MS = 250;

/** Collects answers to pings that may overlap. */
function pinger(io: BenchIo, way: PingWay) {
  const cc = way === 'patch' ? MM_PING_CC : MM_FEEDBACK_PING_CC;
  const replyCc = way === 'patch' ? MM_PONG_CC : MM_FEEDBACK_PING_CC;
  // Feedback rounds a value down on its way through, so it may be one low.
  const slack = way === 'patch' ? 0 : 1;
  const open: { value: number; atMs: number }[] = [];
  const trips: number[] = [];
  let value = 0;
  const stop = io.onCc((gotCc, got, atMs) => {
    if (gotCc !== replyCc) return;
    const i = open.findIndex((p) => p.value - got >= 0 && p.value - got <= slack);
    if (i < 0) return;
    trips.push(atMs - open[i]!.atMs);
    open.splice(0, i + 1);
  });
  return {
    trips,
    stop,
    isOpen: () => open.length > 0,
    send() {
      // Steps of two, so an answer that is one low cannot be read as another's.
      value = (value + 2) % 128;
      open.push({ value, atMs: io.now() });
      io.send(plainCc(cc, value));
    },
  };
}

/** One ping at a time, each waiting for its answer. */
export async function pingMany(
  io: BenchIo,
  count: number,
  way: PingWay = 'patch',
  onProgress: (done: number) => void = () => {},
): Promise<PingResult> {
  const p = pinger(io, way);
  try {
    for (let i = 0; i < count; i++) {
      const start = io.now();
      p.send();
      do await io.wait(1);
      while (p.isOpen() && io.now() - start < PING_PATIENCE_MS);
      onProgress(i + 1);
    }
    return summarise(count, p.trips);
  } finally {
    p.stop();
  }
}

/** The zero line, then one jack. Safe to repeat. */
export function setVolts(io: BenchIo, jack: number, volts: number, atMs?: number): void {
  io.send(
    packMessages([
      ...slotMessages('zero', MM_N_ZERO, null),
      ...slotMessages(jack, voltsToNumber(volts), null),
    ]),
    atMs,
  );
}

export const SWEEP_RATES = [50, 100, 250, 500, 1000] as const;
const SWEEP_MS_PER_RATE = 3000;
const SWEEP_PING_EVERY_MS = 100;

export interface SweepResult extends PingResult {
  rate: number;
}

/** Move jack 1 up and down between 0 and 1 V, faster and faster, pinging. */
export async function rateSweep(
  io: BenchIo,
  onResult: (r: SweepResult) => void = () => {},
): Promise<SweepResult[]> {
  const results: SweepResult[] = [];
  try {
    setVolts(io, 0, 0);
    for (const rate of SWEEP_RATES) {
      const p = pinger(io, 'patch');
      try {
        const start = io.now() + HEAD_START_MS;
        const total = Math.round((SWEEP_MS_PER_RATE / 1000) * rate);
        let next = 0;
        let last: number | null = null;
        let pings = 0;
        while (next < total) {
          const until = io.now() + HEAD_START_MS + CHUNK_MS;
          for (; next < total && start + (next * 1000) / rate < until; next++) {
            // Both bytes nearly every time: 1001 steps cross most coarse edges.
            const n = voltsToNumber(Math.abs(((next * 0.137) % 2) - 1));
            const messages = slotMessages(0, n, last);
            last = n;
            if (messages.length > 0) io.send(packMessages(messages), start + (next * 1000) / rate);
          }
          if (io.now() - start >= pings * SWEEP_PING_EVERY_MS) {
            p.send();
            pings += 1;
          }
          await io.wait(CHUNK_MS / 2);
        }
        await io.wait(HEAD_START_MS + CHUNK_MS + PING_PATIENCE_MS);
        const result = { rate, ...summarise(pings, p.trips) };
        results.push(result);
        onResult(result);
      } finally {
        p.stop();
      }
    }
    return results;
  } finally {
    setVolts(io, 0, 0, io.now() + HEAD_START_MS + CHUNK_MS);
  }
}

/** Three ways to send a number whose coarse byte changes. */
export const BOUNDARY_WAYS = ['one send', 'two sends, one time', 'fine byte first'] as const;
export type BoundaryWay = (typeof BOUNDARY_WAYS)[number];

/** Coarse bytes the ramp crosses, going down: jack 1 from 0.86 V to 0.24 V. */
const RAMP_FROM = joinBytes(74, 127);
const RAMP_TO = joinBytes(67, 0);
const RAMP_STEP = 4;
const RAMP_STEP_MS = 4;

/** One slow ramp down on jack 1. */
export async function boundaryRamp(io: BenchIo, way: BoundaryWay): Promise<void> {
  try {
    let at = io.now() + HEAD_START_MS;
    io.send(
      packMessages([...slotMessages('zero', MM_N_ZERO, null), ...slotMessages(0, RAMP_FROM, null)]),
      at,
    );
    at += 100;
    let last = RAMP_FROM;
    for (let n = RAMP_FROM - RAMP_STEP; n >= RAMP_TO; n -= RAMP_STEP) {
      at += RAMP_STEP_MS;
      while (at - io.now() > HEAD_START_MS + CHUNK_MS) await io.wait(CHUNK_MS / 2);
      const messages = slotMessages(0, n, last);
      last = n;
      if (way === 'one send') io.send(packMessages(messages), at);
      else {
        for (const m of way === 'fine byte first' ? [...messages].reverse() : messages) io.send(m, at);
      }
    }
    await io.wait(Math.max(0, at - io.now()) + 100);
  } finally {
    setVolts(io, 0, 0, io.now() + HEAD_START_MS + CHUNK_MS);
  }
}

/** A clean step on jack 1, 0 to 1 V, so a recording can be read in volts. */
export async function calibrationStep(io: BenchIo): Promise<void> {
  setVolts(io, 0, 0);
  await io.wait(200);
  setVolts(io, 0, 1);
  await io.wait(200);
}

/** Load a patch from the MetaModule's own Program Change list. */
export function programChange(io: BenchIo, program: number): void {
  io.send(new Uint8Array([0xc0, program & 0x7f]));
}

// ── reading a recording ─────────────────────────────────────────────────────

/** How much the recording moves for 1 V at the jack, from a calibration step.
 *  Null when no step stands out. The input may block steady voltages, so this
 *  looks at the jump itself, 10 ms from side to side. */
export function readStep(samples: Float32Array, sampleRate: number): number | null {
  const d = Math.round(sampleRate * 0.01);
  let best = 0;
  let typical = 0;
  let count = 0;
  for (let i = d; i < samples.length; i++) {
    const jump = samples[i]! - samples[i - d]!;
    if (Math.abs(jump) > Math.abs(best)) best = jump;
    typical += Math.abs(jump);
    count += 1;
  }
  if (count === 0 || Math.abs(best) < 1e-4 || Math.abs(best) < (5 * typical) / count) return null;
  return best;
}

/** The deepest dip, in volts: how far a sample falls below BOTH its neighbours a
 *  few milliseconds away. A ramp or a step alone scores nothing. `perVolt` is
 *  `readStep`'s answer, sign included. */
export function deepestDip(samples: Float32Array, sampleRate: number, perVolt: number): number {
  let deepest = 0;
  for (const ms of [1, 2, 5]) {
    const d = Math.round((sampleRate * ms) / 1000);
    for (let i = d; i + d < samples.length; i++) {
      const here = samples[i]! / perVolt;
      const around = Math.min(samples[i - d]! / perVolt, samples[i + d]! / perVolt);
      if (around - here > deepest) deepest = around - here;
    }
  }
  return deepest;
}

// ── what comes back ─────────────────────────────────────────────────────────

export interface CcTally {
  cc: number;
  messages: number;
  /** Different values seen. */
  values: number;
  last: number;
  /** The busiest second. */
  perSecond: number;
}

/** Counts what each incoming CC does, for the knob test. */
export function createCcMonitor() {
  const seen = new Map<number, { times: number[]; values: Set<number>; last: number; n: number; peak: number }>();
  return {
    add(cc: number, value: number, atMs: number): void {
      let t = seen.get(cc);
      if (!t) seen.set(cc, (t = { times: [], values: new Set(), last: value, n: 0, peak: 0 }));
      t.n += 1;
      t.last = value;
      t.values.add(value);
      t.times.push(atMs);
      while (atMs - t.times[0]! >= 1000) t.times.shift();
      t.peak = Math.max(t.peak, t.times.length);
    },
    clear: () => seen.clear(),
    list: (): CcTally[] =>
      [...seen]
        .map(([cc, t]) => ({ cc, messages: t.n, values: t.values.size, last: t.last, perSecond: t.peak }))
        .sort((a, b) => a.cc - b.cc),
  };
}

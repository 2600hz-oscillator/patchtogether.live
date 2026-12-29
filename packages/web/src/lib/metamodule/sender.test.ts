import { describe, expect, it } from 'vitest';
import { createFakeMetaModule, type FakeMetaModule } from './fake-metamodule';
import {
  MAX_AHEAD_MS,
  MIN_GAP_MS,
  PING_TIMEOUT_MS,
  createMmSender,
  type MmSender,
} from './sender';
import {
  MM_N_MAX,
  MM_N_ZERO,
  MM_ZERO_CC,
  jackCc,
  readCcs,
  syncCc,
  syncCvLane,
  syncCvNumber,
  syncNumber,
  voltsToNumber,
} from './wire';

const SR = 48000;
/** performance.now() and the audio clock did not start together. */
const CLOCK_GAP_MS = 5000;

interface Rig {
  sender: MmSender;
  mm: FakeMetaModule;
  sent: { bytes: number[]; atMs: number; calledAtMs: number }[];
  /** Move time on, firing timers in order. */
  advance(ms: number): void;
  /** Report a change that happened `agoMs` before now on the audio clock. */
  report(jack: number, n: number, agoMs?: number): void;
  port: { id: string; send(data: Uint8Array | number[], at?: number): void };
  env: { now: number; delayS: number; trimMs: number; broken: boolean; timers: number };
}

function rig(connect = true): Rig {
  const env = { now: CLOCK_GAP_MS + 1000, delayS: 0.02, trimMs: 0, broken: false, timers: 0 };
  const timers: { at: number; fn: () => void }[] = [];
  const mm = createFakeMetaModule();
  const sent: Rig['sent'] = [];
  const port: Rig['port'] = {
    id: 'mm',
    send(data, at) {
      if (env.broken) throw new Error('gone');
      sent.push({ bytes: [...data], atMs: at ?? NaN, calledAtMs: env.now });
    },
  };
  const sender = createMmSender({
    nowMs: () => env.now,
    ctxTimeS: () => (env.now - CLOCK_GAP_MS) / 1000,
    sampleRate: SR,
    outputDelayS: () => env.delayS,
    delayMs: () => env.trimMs,
    setTimer(fn, ms) {
      const t = { at: env.now + ms, fn };
      timers.push(t);
      env.timers = timers.length;
      return t;
    },
    clearTimer(h) {
      const i = timers.indexOf(h as (typeof timers)[number]);
      if (i >= 0) timers.splice(i, 1);
      env.timers = timers.length;
    },
  });
  if (connect) {
    sender.setPort(port);
    sender.pushAll();
    env.now += 50;
    sent.length = 0;
  }
  return {
    sender,
    mm,
    sent,
    port,
    env,
    advance(ms) {
      const end = env.now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > end) break;
        timers.shift();
        env.timers = timers.length;
        env.now = Math.max(env.now, next.at);
        next.fn();
      }
      env.now = end;
    },
    report(jack, n, agoMs = 0) {
      const frame = Math.round(((env.now - CLOCK_GAP_MS - agoMs) / 1000) * SR);
      sender.changes({ frames: [frame], jacks: [jack], numbers: [n] });
    },
  };
}

/** Play what was sent into the fake, in the order the port would. */
function play(r: Rig): void {
  for (const m of [...r.sent].sort((a, b) => a.atMs - b.atMs)) r.mm.receive(m.bytes);
}

describe('when a message is for', () => {
  it('is the moment its sample is heard, plus the trim', () => {
    const r = rig();
    r.env.trimMs = 7;
    r.report(0, 9000, 5);
    expect(r.sent).toHaveLength(1);
    // Heard 20 ms after the sample, trimmed by 7, sampled 5 ms ago.
    expect(r.sent[0]!.atMs - r.env.now).toBeCloseTo(20 + 7 - 5, 1);
    expect(r.sender.stats().late).toBe(0);
  });

  it('keeps the spacing of the samples, however late the main thread looks', () => {
    const r = rig();
    const base = Math.round(((r.env.now - CLOCK_GAP_MS) / 1000) * SR);
    r.advance(9);
    r.sender.changes({ frames: [base, base + 480], jacks: [0, 1], numbers: [9000, 9000] });
    expect(r.sent[1]!.atMs - r.sent[0]!.atMs).toBeCloseTo(10, 6);
  });

  it('goes out at once and is counted when the moment has passed', () => {
    const r = rig();
    r.report(0, 9000, 33);
    expect(r.sent[0]!.atMs).toBe(r.env.now);
    expect(r.sender.stats().late).toBe(1);
    expect(r.sender.stats().worstLateMs).toBeCloseTo(13, 1);
  });

  it('is never handed over far ahead', () => {
    const r = rig();
    r.env.delayS = 3;
    r.report(0, 9000);
    expect(r.sent[0]!.atMs).toBe(r.env.now + MAX_AHEAD_MS);
  });

  it('is not thrown off by an audio clock that only moves once a block', () => {
    const r = rig();
    const step = 1024 / SR;
    let clock = 0;
    const sender = createMmSender({
      nowMs: () => r.env.now,
      ctxTimeS: () => Math.floor(clock / step) * step,
      sampleRate: SR,
      outputDelayS: () => 0.05,
      delayMs: () => 0,
      setTimer: () => 0,
      clearTimer: () => {},
    });
    sender.setPort(r.port);
    const start = r.env.now;
    const errors: number[] = [];
    for (let ms = 0; ms < 1500; ms += 7) {
      r.env.now = start + ms;
      clock = ms / 1000;
      const before = r.sent.length;
      sender.changes({ frames: [Math.round(clock * SR)], jacks: [0], numbers: [8000 + ms] });
      if (r.sent.length > before) errors.push(r.sent.at(-1)!.atMs - (r.env.now + 50));
    }
    const settled = errors.slice(20).map(Math.abs);
    expect(settled.length).toBeGreaterThan(100);
    expect(Math.max(...settled)).toBeLessThan(1);
  });
});

describe('what goes out', () => {
  it('coarse before fine, then the fine byte alone', () => {
    const r = rig();
    r.report(0, 9754);
    r.advance(10);
    r.report(0, 9755);
    expect(r.sent.map((m) => m.bytes)).toEqual([
      [0xb0, 20, 76, 0xb0, 52, 26],
      [0xb0, 52, 27],
    ]);
  });

  it('nothing for a value the port already has', () => {
    const r = rig();
    r.report(0, MM_N_ZERO);
    expect(r.sent).toHaveLength(0);
  });

  it('nothing at all without a port, but the values are remembered', () => {
    const r = rig(false);
    r.report(3, 9754);
    expect(r.sent).toHaveLength(0);
    expect(r.sender.pushAll()).toBe(false);
    r.sender.setPort(r.port);
    expect(r.sender.pushAll()).toBe(true);
    play(r);
    expect(r.mm.volts(3)).toBeCloseTo(1, 3);
  });

  it('PUSH ALL sends all nine numbers in one go, the zero line first', () => {
    const r = rig();
    r.sender.pushAll();
    expect(r.sent).toHaveLength(1);
    expect(readCcs(r.sent[0]!.bytes).map((c) => c.cc)).toEqual([
      28, 60, 20, 52, 21, 53, 22, 54, 23, 55, 24, 56, 25, 57, 26, 58, 27, 59,
    ]);
  });

  it('PUSH ALL lands after anything already waiting in the port', () => {
    const r = rig();
    r.report(0, 9754);
    const queued = r.sent[0]!.atMs;
    r.sender.pushAll();
    expect(r.sent[1]!.atMs).toBeGreaterThanOrEqual(queued);
    play(r);
    expect(r.mm.volts(0)).toBeCloseTo(1, 3);
  });

  it('a new port is told everything again', () => {
    const r = rig();
    r.report(0, 9754);
    r.sender.setPort(null);
    r.sender.setPort(r.port);
    r.sent.length = 0;
    r.sender.pushAll();
    play(r);
    expect(r.mm.volts(0)).toBeCloseTo(1, 3);
  });

  it('puts chosen jacks at 0 V and leaves the rest', () => {
    const r = rig();
    r.sender.pushAll();
    r.report(0, MM_N_MAX);
    r.report(1, MM_N_MAX);
    r.advance(200);
    r.sender.toZero([0]);
    play(r);
    expect(r.mm.volts(0)).toBe(0);
    expect(r.mm.volts(1)).toBeCloseTo(5, 6);
    // Not forgotten: a later push brings the voltage back.
    r.sender.pushAll();
    play(r);
    expect(r.mm.volts(0)).toBeCloseTo(5, 6);
  });
});

describe('a voltage that moves too fast', () => {
  it('at the tap rate goes out whole: nothing merged, nothing late', () => {
    const r = rig();
    for (let i = 0; i < 250; i++) {
      r.report(0, 8128 + i * 5);
      r.advance(4);
    }
    expect(r.sender.stats()).toMatchObject({ merged: 0, late: 0 });
    expect(r.sent).toHaveLength(249); // the first value was already there
  });

  it('after a stall, one message and then the newest value, not the backlog', () => {
    const r = rig();
    const backlog = 200;
    for (let i = 1; i <= backlog; i++) r.report(0, 8128 + i, 800 - i * 4);
    // The first goes at once; the rest share one waiting place.
    expect(r.sent).toHaveLength(1);
    expect(r.env.timers).toBe(1);
    r.advance(50);
    expect(r.sent).toHaveLength(2);
    r.sender.pushAll();
    play(r);
    expect(r.mm.volts(0)).toBeCloseTo((backlog * 10) / 16256, 6);
  });

  it('never puts two messages for one jack closer than the gap', () => {
    const r = rig();
    for (let i = 0; i < 2000; i++) {
      r.report(0, 8128 + ((i * 37) % 1600));
      r.advance(0.5);
    }
    r.advance(50);
    const times = r.sent.map((m) => m.atMs);
    for (let i = 1; i < times.length; i++) {
      expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(MIN_GAP_MS - 1e-6);
    }
    // One second of input, plus the first message and the last one waiting.
    expect(times.length).toBeLessThanOrEqual(1000 / MIN_GAP_MS + 2);
    expect(times.length).toBeGreaterThan(200);
    r.sender.pushAll();
    play(r);
    expect(r.mm.volts(0)).toBeCloseTo((((1999 * 37) % 1600) * 10) / 16256, 6);
  });

  it('one busy jack does not hold up another', () => {
    const r = rig();
    for (let i = 1; i < 20; i++) r.report(0, 8128 + i, 100);
    r.report(1, 9754);
    expect(r.sent.at(-1)!.bytes).toEqual([0xb0, 21, 76, 0xb0, 53, 26]);
  });
});

describe('trouble', () => {
  it('a port that throws loses nothing: the next push has the value', () => {
    const r = rig();
    r.env.broken = true;
    r.report(0, 9754);
    expect(r.sender.stats().failed).toBe(1);
    r.env.broken = false;
    r.sender.pushAll();
    play(r);
    expect(r.mm.volts(0)).toBeCloseTo(1, 3);
  });

  it('after a refused send the next change carries both bytes', () => {
    const r = rig();
    r.env.broken = true;
    r.report(0, 9754);
    r.env.broken = false;
    r.advance(10);
    r.report(0, 9755);
    expect(readCcs(r.sent[0]!.bytes)).toHaveLength(2);
  });

  it('dispose leaves no timer behind', () => {
    const r = rig();
    r.report(0, 9000, 100);
    r.report(0, 9001, 100);
    expect(r.env.timers).toBe(1);
    r.sender.dispose();
    expect(r.env.timers).toBe(0);
  });
});

describe('the ping', () => {
  const pingOnce = (r: Rig): void => {
    r.sender.ping();
    const replies = r.mm.receive(r.sent.at(-1)!.bytes);
    r.advance(6);
    for (const reply of replies) r.sender.receive(reply);
  };

  it('measures the round trip', () => {
    const r = rig();
    pingOnce(r);
    expect(r.sender.stats()).toMatchObject({ pingsSent: 1, pongs: 1, missedInARow: 0 });
    expect(r.sender.stats().roundTripMs).toBeCloseTo(6, 6);
  });

  it('counts misses in a row, and an answer clears them', () => {
    const r = rig();
    r.mm.answering = false;
    for (let i = 0; i < 3; i++) {
      pingOnce(r);
      r.advance(PING_TIMEOUT_MS + 1);
    }
    expect(r.sender.stats().missedInARow).toBe(3);
    r.mm.answering = true;
    pingOnce(r);
    expect(r.sender.stats().missedInARow).toBe(0);
  });

  it('takes only the answer it is waiting for', () => {
    const r = rig();
    r.sender.ping();
    expect(r.sender.receive([0xb0, 103, 99])).toBe(false);
    expect(r.sender.receive([0xb0, 102, 1])).toBe(false);
    expect(r.sender.receive([0xb0, 103, 1])).toBe(true);
    expect(r.sender.receive([0xb0, 103, 1])).toBe(false);
  });

  it('goes on past 127', () => {
    const r = rig();
    for (let i = 0; i < 300; i++) pingOnce(r);
    expect(r.sender.stats().pongs).toBe(300);
  });
});

describe('a patch that has just been opened', () => {
  /** Pass on what the patch says, and give the patch what comes back. */
  const hear = (r: Rig, says: Uint8Array[]): void => {
    r.sent.length = 0;
    for (const bytes of says) r.sender.receive(bytes);
    play(r);
  };
  const connected = (): Rig => {
    const r = rig();
    r.sender.pushAll();
    r.sender.ping(); // and it is opened before this one is answered
    r.advance(6);
    play(r);
    return r;
  };

  it.each(['bridge', 'sync', 'sync-jacks'] as const)('%s is told everything, the zero line first', (patch) => {
    const r = connected();
    r.report(4, voltsToNumber(1));
    r.advance(10);
    hear(r, r.mm.open(patch));
    expect(readCcs(r.sent[0]!.bytes)[0]!.cc).toBe(MM_ZERO_CC);
    expect(r.mm.volts(4)).toBeCloseTo(patch === 'sync' ? 0 : 1, 3);
    // The next change is right too, not 5 V up.
    r.sent.length = 0;
    r.advance(10);
    r.report(4, voltsToNumber(0.5));
    play(r);
    expect(r.mm.volts(4)).toBeCloseTo(patch === 'sync' ? 0 : 0.5, 3);
    expect(r.sender.stats()).toMatchObject({
      syncPatch: patch !== 'bridge',
      syncJacks: patch === 'sync-jacks',
    });
  });

  it('an ordinary answer sends nothing, not even past 127', () => {
    const r = rig();
    for (let i = 0; i < 260; i++) {
      r.sent.length = 0;
      r.sender.ping();
      const says = r.mm.receive(r.sent[0]!.bytes);
      r.advance(6);
      for (const bytes of says) r.sender.receive(bytes);
      expect(r.sent, `ping ${i}`).toHaveLength(1);
    }
  });
});

describe('a cable into a sync control', () => {
  const onSync = (): Rig => {
    const r = rig();
    r.sender.setSync('level', 0, 0.5);
    r.sender.setSync('phase', 0, 0.75);
    for (const bytes of r.mm.open('sync')) r.sender.receive(bytes);
    r.advance(10);
    r.sent.length = 0;
    return r;
  };
  const number = (r: Rig, control: 'phase' | 'shape' | 'level' | 'bars', output = 0): number => {
    const cc = syncCc(control, output);
    const seen = [...r.sent].flatMap((m) => readCcs(m.bytes));
    const last = (c: number): number | undefined => seen.filter((x) => x.cc === c).at(-1)?.value;
    return ((last(cc) ?? NaN) << 7) | (last(cc + 32) ?? 0);
  };

  it('adds to the knob, whichever of the two moves', () => {
    const r = onSync();
    r.report(syncCvLane('level', 0), syncCvNumber(0.5));
    expect(number(r, 'level')).toBe(syncNumber('level', 0.75));
    r.advance(40);
    r.sender.setSync('level', 0, 0.25);
    expect(number(r, 'level')).toBe(syncNumber('level', 0.5));
    r.advance(40);
    r.report(syncCvLane('level', 0), 0);
    expect(number(r, 'level')).toBe(syncNumber('level', 0.25));
  });

  it('sends its own control and no other', () => {
    for (const output of [0, 1, 2]) {
      for (const control of ['phase', 'shape', 'level'] as const) {
        const r = onSync();
        r.report(syncCvLane(control, output), syncCvNumber(-0.3));
        const cc = syncCc(control, output);
        const seen = r.sent.flatMap((m) => readCcs(m.bytes)).map((x) => x.cc);
        // Down from 0 there is nowhere to go, except for phase, which goes round.
        const stays = control === 'shape' || (control === 'level' && output > 0);
        expect([...new Set(seen)], `${control} ${output}`).toEqual(stays ? [] : [cc, cc + 32]);
      }
    }
  });

  it('is timed like a jack, by when its sample is heard', () => {
    const r = onSync();
    r.report(syncCvLane('level', 0), 100, 5);
    expect(r.sent[0]!.atMs - r.env.now).toBeCloseTo(15, 1);
  });

  it('is remembered for a patch that is opened later, and never sent to the bridge', () => {
    const r = rig();
    r.sender.setSync('level', 1, 0.5);
    r.report(syncCvLane('level', 1), syncCvNumber(1));
    expect(r.sent).toEqual([]);
    for (const bytes of r.mm.open('sync-jacks')) r.sender.receive(bytes);
    expect(number(r, 'level', 1)).toBe(MM_N_MAX);
  });
});

describe('a voltage to a jack, end to end', () => {
  it('stays inside 0 to 1 V for an LZX sine, apart from the coarse step on the way', () => {
    const r = rig();
    r.sender.pushAll();
    r.advance(10);
    for (let i = 0; i < 500; i++) {
      r.report(0, voltsToNumber(0.5 + 0.49 * Math.sin(i / 20)));
      r.advance(4);
    }
    play(r);
    const seen = r.mm.history(0).slice(20);
    expect(Math.max(...seen)).toBeLessThanOrEqual(1);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(-0.079);
    expect(Math.max(...seen)).toBeGreaterThan(0.98);
  });
});

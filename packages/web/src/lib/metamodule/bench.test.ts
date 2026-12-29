import { describe, expect, it } from 'vitest';
import {
  BOUNDARY_WAYS,
  SWEEP_RATES,
  boundaryRamp,
  calibrationStep,
  createCcMonitor,
  deepestDip,
  pingMany,
  programChange,
  rateSweep,
  readStep,
  setVolts,
  type BenchIo,
} from './bench';
import { createFakeMetaModule } from './fake-metamodule';
import { plainCc, readCcs } from './wire';

/** A clock only `wait` moves, and a fake MetaModule that hears each message at
 *  the time on it and answers `replyMs` later. */
function bench(opts: { replyMs?: number; stopAfterMs?: number; feedback?: boolean } = {}) {
  const mm = createFakeMetaModule();
  let now = 1000;
  const listeners = new Set<(cc: number, value: number, atMs: number) => void>();
  const due: { at: number; order: number; run: () => void }[] = [];
  const sent: { bytes: number[]; atMs: number; calledAtMs: number }[] = [];
  const trace: { atMs: number; volts: number }[] = [];
  let order = 0;
  const later = (at: number, run: () => void): number => due.push({ at, order: order++, run });
  const io: BenchIo = {
    now: () => now,
    send(bytes, atMs) {
      const at = Math.max(now, atMs ?? now);
      const copy = [...bytes];
      sent.push({ bytes: copy, atMs: at, calledAtMs: now });
      later(at, () => {
        const before = mm.history(0).length;
        const replies = mm.receive(copy);
        for (const volts of mm.history(0).slice(before)) trace.push({ atMs: at, volts });
        for (const { cc, value } of readCcs(copy)) {
          if (opts.feedback && cc === 104) replies.push(plainCc(104, Math.max(0, value - 1)));
        }
        for (const reply of replies) {
          later(at + (opts.replyMs ?? 3), () => {
            for (const { cc, value } of readCcs(reply)) for (const fn of listeners) fn(cc, value, now);
          });
        }
      });
    },
    async wait(ms) {
      const end = now + ms;
      for (;;) {
        due.sort((a, b) => a.at - b.at || a.order - b.order);
        if (!due[0] || due[0].at > end) break;
        const next = due.shift()!;
        now = Math.max(now, next.at);
        next.run();
      }
      now = end;
      if (opts.stopAfterMs !== undefined && now - 1000 > opts.stopAfterMs) throw new Error('stopped');
    },
    onCc(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return { io, mm, sent, trace, listeners };
}

describe('ping', () => {
  it('gets every answer and times them', async () => {
    const b = bench({ replyMs: 4 });
    expect(await pingMany(b.io, 500)).toEqual({
      sent: 500,
      answered: 500,
      fastestMs: 4,
      middleMs: 4,
      slowestMs: 4,
    });
    expect(b.listeners.size).toBe(0);
  });

  it('says so when nothing answers', async () => {
    const b = bench();
    b.mm.answering = false;
    expect(await pingMany(b.io, 3)).toMatchObject({ sent: 3, answered: 0, middleMs: null });
  });

  it('the feedback way accepts an answer that is one low', async () => {
    const b = bench({ feedback: true });
    expect(await pingMany(b.io, 200, 'feedback')).toMatchObject({ sent: 200, answered: 200 });
    // The control: without feedback, nothing.
    expect(await pingMany(bench().io, 3, 'feedback')).toMatchObject({ answered: 0 });
  });
});

describe('rate sweep', () => {
  it('sends each rate, pings throughout, and ends at 0 V', async () => {
    const b = bench();
    const results = await rateSweep(b.io);
    expect(results.map((r) => r.rate)).toEqual([...SWEEP_RATES]);
    for (const r of results) {
      expect(r.sent).toBeGreaterThan(20);
      expect(r.answered).toBe(r.sent);
    }
    // 1900 updates a second for three seconds, in all, and nothing else but pings.
    const moves = b.sent.filter((m) => readCcs(m.bytes).some((c) => c.cc === 20 || c.cc === 52));
    expect(moves.length).toBeGreaterThan(5600);
    expect(moves.length).toBeLessThanOrEqual(5702);
    await b.io.wait(200);
    expect(b.mm.volts(0)).toBe(0);
  });

  it('never leaves 0 to 1 V, coarse steps aside, and never queues far ahead', async () => {
    const b = bench();
    await rateSweep(b.io);
    const volts = b.mm.history(0).slice(20);
    expect(Math.max(...volts)).toBeLessThanOrEqual(1.0003);
    expect(Math.min(...volts)).toBeGreaterThanOrEqual(-0.079);
    expect(Math.max(...b.sent.map((m) => m.atMs - m.calledAtMs))).toBeLessThanOrEqual(75);
  });

  it('Stop puts the jack back at 0 V', async () => {
    const b = bench({ stopAfterMs: 1000 });
    await expect(rateSweep(b.io)).rejects.toThrow('stopped');
    expect(b.listeners.size).toBe(0);
    await b.io.wait(200).catch(() => {});
    expect(b.mm.volts(0)).toBe(0);
  });
});

describe('boundary ramp', () => {
  it.each(BOUNDARY_WAYS)('%s: runs down across seven coarse steps and ends at 0 V', async (way) => {
    const b = bench();
    await boundaryRamp(b.io, way);
    await b.io.wait(200);
    expect(b.mm.volts(0)).toBe(0);
    const coarse = new Set(
      b.sent.flatMap((m) => readCcs(m.bytes)).filter((c) => c.cc === 20).map((c) => c.value),
    );
    expect(coarse.size).toBeGreaterThanOrEqual(8);
  });

  it('the three ways really differ on the wire', async () => {
    const shapes = await Promise.all(
      BOUNDARY_WAYS.map(async (way) => {
        const b = bench();
        await boundaryRamp(b.io, way);
        // The first crossing after the start: which CCs, in which sends.
        const i = b.sent.findIndex((m, k) => k > 0 && readCcs(m.bytes).some((c) => c.cc === 20));
        return b.sent
          .filter((m) => m.atMs === b.sent[i]!.atMs)
          .map((m) => readCcs(m.bytes).map((c) => c.cc));
      }),
    );
    expect(shapes).toEqual([[[20, 52]], [[20], [52]], [[52], [20]]]);
  });
});

describe('one-off buttons', () => {
  it('set a voltage: the zero line and that jack', async () => {
    const b = bench();
    for (const [jack, v] of [[0, -5], [3, 0], [7, 1], [5, 5]] as const) {
      setVolts(b.io, jack, v);
      await b.io.wait(1);
      expect(b.mm.volts(jack)).toBeCloseTo(v, 3);
    }
  });

  it('Program Change 1', () => {
    const b = bench();
    programChange(b.io, 1);
    expect(b.sent[0]!.bytes).toEqual([0xc0, 1]);
  });

  it('the calibration step goes 0 to 1 V', async () => {
    const b = bench();
    await calibrationStep(b.io);
    expect(b.trace.at(-1)!.volts).toBeCloseTo(1, 3);
  });
});

describe('reading a recording', () => {
  const SR = 48000;
  /** A recording through an input that blocks steady voltages and scales by k. */
  const record = (volts: (t: number) => number, seconds: number, k: number): Float32Array => {
    const out = new Float32Array(SR * seconds);
    let low = volts(0);
    let seed = 1;
    for (let i = 0; i < out.length; i++) {
      const v = volts(i / SR);
      low += (v - low) * ((2 * Math.PI * 1) / SR);
      seed = (seed * 16807) % 2147483647;
      out[i] = (v - low) * k + (seed / 2147483647 - 0.5) * 1e-4;
    }
    return out;
  };

  it.each([0.1, -0.2])('finds the scale from the step, whichever way up (%d)', (k) => {
    const step = readStep(record((t) => (t < 0.3 ? 0 : 1), 0.6, k), SR);
    expect(step! / k).toBeCloseTo(1, 1);
  });

  it('finds no step in noise', () => {
    expect(readStep(record(() => 0, 0.5, 0.1), SR)).toBeNull();
    expect(readStep(new Float32Array(0), SR)).toBeNull();
  });

  it('measures a dip, and calls a plain ramp flat', () => {
    const ramp = (t: number): number => 0.9 - t * 0.5;
    const dipped = (t: number): number => ramp(t) - (t > 0.5 && t < 0.5005 ? 0.05 : 0);
    expect(deepestDip(record(dipped, 1, 0.1), SR, 0.1)).toBeCloseTo(0.05, 2);
    expect(deepestDip(record(dipped, 1, -0.1), SR, -0.1)).toBeCloseTo(0.05, 2);
    expect(deepestDip(record(ramp, 1, 0.1), SR, 0.1)).toBeLessThan(0.003);
  });
});

describe('the monitor', () => {
  it('counts messages, different values and the busiest second', () => {
    const m = createCcMonitor();
    for (let i = 0; i < 100; i++) m.add(105, i % 50, i * 5);
    for (let i = 0; i < 10; i++) m.add(105, 1, 5000 + i * 500);
    m.add(106, 7, 0);
    expect(m.list()).toEqual([
      { cc: 105, messages: 110, values: 50, last: 1, perSecond: 100 },
      { cc: 106, messages: 1, values: 1, last: 7, perSecond: 1 },
    ]);
    m.clear();
    expect(m.list()).toEqual([]);
  });
});

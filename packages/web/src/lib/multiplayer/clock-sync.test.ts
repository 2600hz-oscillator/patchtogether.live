import { describe, it, expect } from 'vitest';
import { ClockSyncEstimator, MAX_DRIFT, toSharedTime } from './clock-sync';

function exchange(est: ClockSyncEstimator, tick: number, outward: number, inward: number, processing = 0) {
  const sent = tick * 1000;
  return est.observe({ clientSendTs: sent, serverRecvTs: sent + outward + 5000,
    serverSendTs: sent + outward + processing + 5000, clientRecvTs: sent + outward + processing + inward });
}
describe('measured clock exchanges', () => {
  it('starts unknown and recovers the offset with zero transit delay', () => {
    const est = new ClockSyncEstimator();
    expect(toSharedTime(100, est.snapshot())).toBeNull();
    for (let i = 0; i < 8; i++) exchange(est, i, 0, 0);
    expect(est.snapshot()).toEqual({ offsetMs: 5000, rttMs: 0, uncertaintyMs: 0, sampleCount: 8, converged: true });
    expect(toSharedTime(100, est.snapshot())).toBe(5100);
  });
  it('clients with different fixed symmetric delays agree, and report their real RTT', () => {
    const a = new ClockSyncEstimator(); const b = new ClockSyncEstimator();
    for (let i = 0; i < 20; i++) { exchange(a, i, 10, 10); exchange(b, i, 110, 110); }
    expect(a.snapshot().rttMs).toBe(20); expect(b.snapshot().rttMs).toBe(220);
    expect(toSharedTime(21000, a.snapshot())).toBe(toSharedTime(21000, b.snapshot()));
    expect(a.snapshot().offsetMs).toBe(5000);
  });
  it('subtracts server processing time and exposes asymmetric-delay uncertainty', () => {
    const est = new ClockSyncEstimator();
    const snap = exchange(est, 1, 10, 110, 300);
    expect(snap.rttMs).toBe(120);
    expect(snap.offsetMs).toBe(4950);
    expect(Math.abs(snap.offsetMs! - 5000)).toBeLessThanOrEqual(snap.uncertaintyMs!);
  });
  it('selects a low-transit sample without mistaking constant delay for zero RTT', () => {
    const est = new ClockSyncEstimator();
    exchange(est, 1, 10, 10);
    for (let i = 2; i < 9; i++) exchange(est, i, 100, 300);
    expect(est.snapshot().offsetMs).toBe(5000);
    expect(est.snapshot().rttMs).toBe(20);
    expect(est.snapshot().converged).toBe(true);
    for (let i = 9; i < 30; i++) exchange(est, i, 200, 200);
    expect(est._debugSamples()).toHaveLength(16);
    expect(est.snapshot().rttMs).toBe(400);
  });
  it('rejects malformed or impossible timing, and resets for a new connection', () => {
    const est = new ClockSyncEstimator();
    for (const values of [[0, NaN, 1, 2], [10, 20, 19, 30], [10, 20, 21, 9], [0, 0, 50, 20]]) {
      const [clientSendTs, serverRecvTs, serverSendTs, clientRecvTs] = values as [number,number,number,number];
      est.observe({clientSendTs,serverRecvTs,serverSendTs,clientRecvTs});
    }
    expect(est.snapshot().sampleCount).toBe(0);
    exchange(est, 1, 10, 10); est.reset();
    expect(est.snapshot().offsetMs).toBeNull();
  });
});

// A client whose performance.now() runs `ppm` parts per million fast against
// the service's clock, probed every `everyMs`, over paths whose one-way delays
// vary. Returns, after each exchange, how far the estimate is from the truth
// and the uncertainty it claims.
function driftingClient(opts: { ppm: number; everyMs: number; count: number; jitterMs?: number }) {
  const est = new ClockSyncEstimator();
  const OFFSET = 5000; // server minus client at time 0
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const errors: Array<{ error: number; claimed: number }> = [];
  for (let i = 0; i < opts.count; i++) {
    const trueSend = i * opts.everyMs;              // service time, ms
    const out = 10 + rnd() * (opts.jitterMs ?? 40);
    const back = 10 + rnd() * (opts.jitterMs ?? 40);
    // The first exchange of the run has the quickest path, so it would stay
    // the best sample for as long as the window keeps it.
    const outward = i === 0 ? 5 : out;
    const inward = i === 0 ? 5 : back;
    const client = (t: number) => t * (1 + opts.ppm * 1e-6) - OFFSET;
    const snap = est.observe({
      clientSendTs: client(trueSend), serverRecvTs: trueSend + outward,
      serverSendTs: trueSend + outward, clientRecvTs: client(trueSend + outward + inward),
    });
    const now = trueSend + outward + inward;
    const truth = now - client(now);
    errors.push({ error: Math.abs(snap.offsetMs! - truth), claimed: snap.uncertaintyMs! });
  }
  return { est, errors };
}

describe('probing every half a minute', () => {
  it('a drifting clock stays within the uncertainty it claims', () => {
    // 40 ppm, inside the 50 ppm bound; sixteen samples span eight minutes.
    const { errors } = driftingClient({ ppm: 40, everyMs: 30_000, count: 40 });
    for (const [i, e] of errors.entries()) expect(e.error, `exchange ${i}`).toBeLessThanOrEqual(e.claimed + 1e-6);
  });

  it('control: without ageing, the oldest quick sample outlives its accuracy', () => {
    // Same run, judged the old way: the smallest round trip in the window wins
    // however old it is. Its error grows with its age, past what it claims.
    const { est } = driftingClient({ ppm: 40, everyMs: 30_000, count: 15 });
    const samples = est._debugSamples();
    const quickest = [...samples].sort((a, b) => a.rttMs - b.rttMs)[0]!;
    expect(quickest).toBe(samples[0]);
    const ageMs = 14 * 30_000;
    expect(ageMs * 40e-6).toBeGreaterThan(quickest.rttMs / 2);
    // The new rule picks something fresher than eight minutes old.
    expect(est.snapshot().rttMs).not.toBe(quickest.rttMs);
  });

  it('ageing is bounded by MAX_DRIFT, so a fresh sample wins only when it is better', () => {
    const est = new ClockSyncEstimator();
    const at = (t: number, rtt: number) => est.observe({ clientSendTs: t, serverRecvTs: t + rtt / 2 + 5000,
      serverSendTs: t + rtt / 2 + 5000, clientRecvTs: t + rtt });
    at(0, 10);
    at(1000, 12);
    // One second ages the first by 0.05 ms: still better than 12.
    expect(est.snapshot().rttMs).toBe(10);
    at(200_000, 12);
    // 200 s ages it by 10 ms: now the fresh one is better.
    expect(est.snapshot().rttMs).toBe(12);
    expect(est.snapshot().uncertaintyMs).toBeCloseTo(6, 6);
    expect(MAX_DRIFT).toBe(50e-6);
  });
});

describe('clock jumps', () => {
  it('a laptop that slept with its socket open starts over instead of keeping a stale offset', () => {
    const est = new ClockSyncEstimator();
    for (let i = 0; i < 8; i++) exchange(est, i, 10, 10);
    expect(est.snapshot()).toMatchObject({ offsetMs: 5000, converged: true });
    // performance.now() stood still for a minute of sleep: the service is
    // now 60 s further ahead of this tab than it was.
    const sent = 9000;
    est.observe({ clientSendTs: sent, serverRecvTs: sent + 10 + 65_000, serverSendTs: sent + 10 + 65_000, clientRecvTs: sent + 20 });
    expect(est.snapshot()).toMatchObject({ offsetMs: 65_000, sampleCount: 1, converged: false });
  });

  it('a slow, lopsided path is not mistaken for a jump', () => {
    const est = new ClockSyncEstimator();
    for (let i = 0; i < 8; i++) exchange(est, i, 10, 10);
    // 400 ms one way, 10 back: the offset reads 195 ms off, within its own 205.
    exchange(est, 9, 400, 10);
    expect(est.snapshot()).toMatchObject({ offsetMs: 5000, sampleCount: 9, converged: true });
  });
});

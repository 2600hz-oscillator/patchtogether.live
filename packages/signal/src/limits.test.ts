import { describe, expect, it } from 'vitest';
import {
  BUCKET_CAPACITY, BUCKET_REFILL_PER_S, HELLO_DEADLINE_MS, MAX_MEMBERS, MAX_SOCKETS,
  helloOverdue, take, type Bucket,
} from './limits';
import { COLLABORATOR_SEATS, MAX_OBSERVERS } from './room';

describe('room size', () => {
  it('holds every seat plus headroom for sockets that have not said hello yet', () => {
    expect(MAX_MEMBERS).toBe(COLLABORATOR_SEATS + MAX_OBSERVERS);
    expect(MAX_SOCKETS).toBeGreaterThan(MAX_MEMBERS);
  });
});

describe('take — the per-socket message allowance', () => {
  /** Send `n` messages all at time `now`; return how many were allowed. */
  function burst(n: number, now: number, start?: Bucket): { allowed: number; bucket: Bucket | undefined } {
    let bucket = start;
    let allowed = 0;
    for (let i = 0; i < n; i++) {
      const r = take(bucket, now);
      bucket = r.bucket;
      if (r.ok) allowed++;
    }
    return { allowed, bucket };
  }

  it('lets a full burst through and then refuses', () => {
    const { allowed } = burst(BUCKET_CAPACITY + 500, 1_000);
    expect(allowed).toBe(BUCKET_CAPACITY);
  });

  it('a flood gets the burst plus the refill rate, not what it sends', () => {
    // 38,300 messages a second for ten seconds, as measured against the
    // unlimited service: 383,000 sent.
    let bucket: Bucket | undefined;
    let allowed = 0;
    for (let ms = 0; ms < 10_000; ms++) {
      for (let i = 0; i < 38; i++) {
        const r = take(bucket, ms);
        bucket = r.bucket;
        if (r.ok) allowed++;
      }
    }
    const ceiling = BUCKET_CAPACITY + BUCKET_REFILL_PER_S * 10;
    expect(allowed).toBeLessThanOrEqual(ceiling);
    expect(allowed).toBeGreaterThan(ceiling - 5);
  });

  it('never refuses a client that stays under the steady rate', () => {
    // The clock probe while it converges: one message every 125 ms, for a minute.
    let bucket: Bucket | undefined;
    for (let ms = 0; ms < 60_000; ms += 125) {
      const r = take(bucket, ms);
      bucket = r.bucket;
      expect(r.ok).toBe(true);
    }
  });

  it('refills while a socket is quiet, but never past the burst size', () => {
    const drained = burst(BUCKET_CAPACITY, 0).bucket;
    expect(take(drained, 0).ok).toBe(false);
    expect(take(drained, 1_000).ok).toBe(true);
    const afterAnHour = burst(BUCKET_CAPACITY + 100, 3_600_000, drained);
    expect(afterAnHour.allowed).toBe(BUCKET_CAPACITY);
  });

  it('a clock that runs backwards refills nothing', () => {
    const drained = burst(BUCKET_CAPACITY, 5_000).bucket;
    expect(take(drained, 1_000).ok).toBe(false);
  });
});

describe('helloOverdue', () => {
  it('is false until the deadline and true from it', () => {
    expect(helloOverdue(1_000, 1_000)).toBe(false);
    expect(helloOverdue(1_000, 1_000 + HELLO_DEADLINE_MS - 1)).toBe(false);
    expect(helloOverdue(1_000, 1_000 + HELLO_DEADLINE_MS)).toBe(true);
  });
});

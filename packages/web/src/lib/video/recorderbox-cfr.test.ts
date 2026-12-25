// Unit coverage for the CONSTANT-FRAME-RATE clock — the OSX slow-mo fix. The bug
// was VARIABLE video frame timing (PTS off wall clock + drop-on-backpressure
// cadence), which a player reads as slow-motion. The fix synthesizes an even grid
// of PTS; these tests are the regression net: on-grid PTS, NO duplicate PTS,
// NO gaps (each frame ends where the next begins), under jittery rAF input. PURE — CI-safe, no encoder.

import { describe, it, expect } from 'vitest';
import { CfrClock, planCfrSpan, type CfrSpan } from './recorderbox-cfr';

const FPS = 30;

describe('CfrClock — exact grid PTS', () => {
  it('ptsForFrame is exactly index/fps (evenly spaced)', () => {
    const c = new CfrClock(FPS);
    expect(c.ptsForFrame(0)).toBe(0);
    expect(c.ptsForFrame(1)).toBe(1 / 30);
    expect(c.ptsForFrame(2)).toBe(2 / 30);
    expect(c.ptsForFrame(30)).toBe(1);
    // Constant spacing: every successive delta is exactly 1/fps.
    for (let i = 1; i < 100; i++) {
      expect(c.ptsForFrame(i) - c.ptsForFrame(i - 1)).toBeCloseTo(1 / 30, 12);
    }
  });

  it('frameDuration is exactly 1/fps', () => {
    expect(new CfrClock(30).frameDuration).toBe(1 / 30);
    expect(new CfrClock(60).frameDuration).toBe(1 / 60);
  });

  it('framesDue floors elapsed to whole grid slots (monotonic)', () => {
    const c = new CfrClock(FPS);
    expect(c.framesDue(0)).toBe(0);
    expect(c.framesDue(1 / 30 - 0.0001)).toBe(0);
    expect(c.framesDue(1 / 30)).toBe(1);
    expect(c.framesDue(2 / 30)).toBe(2);
    expect(c.framesDue(1)).toBe(30);
    // Monotonic non-decreasing as elapsed grows.
    let prev = 0;
    for (let ms = 0; ms <= 2000; ms += 7) {
      const due = c.framesDue(ms / 1000);
      expect(due).toBeGreaterThanOrEqual(prev);
      prev = due;
    }
  });

  it('rejects a non-positive fps', () => {
    expect(() => new CfrClock(0)).toThrow();
    expect(() => new CfrClock(-5)).toThrow();
  });
});

/** Run planCfrSpan over a tick sequence (seconds) → the emitted spans. */
function run(c: CfrClock, ticks: number[]): CfrSpan[] {
  const out: CfrSpan[] = [];
  let emitted = 0;
  for (const t of ticks) {
    const s = planCfrSpan(c, emitted, t);
    if (!s) continue;
    out.push(s);
    emitted += s.frames;
  }
  return out;
}

/** The two properties the slow-mo + A/V fixes both rest on. */
function expectOnGridGapFree(spans: CfrSpan[]): void {
  let next = 0;
  for (const s of spans) {
    expect(Number.isInteger(s.index) && Number.isInteger(s.frames)).toBe(true);
    expect(s.frames).toBeGreaterThanOrEqual(1);
    expect(s.index, 'each frame starts exactly where the previous ended').toBe(next);
    next = s.index + s.frames;
  }
}

describe('planCfrSpan — one frame per tick, covering every due slot', () => {
  it('a 1-slot frame when on pace', () => {
    const c = new CfrClock(FPS);
    expect(planCfrSpan(c, 0, 1 / 30)).toEqual({ index: 0, frames: 1 });
    expect(planCfrSpan(c, 1, 2 / 30)).toEqual({ index: 1, frames: 1 });
  });

  it('nothing when ahead of the grid (fast machine — no collision)', () => {
    const c = new CfrClock(FPS);
    expect(planCfrSpan(c, 3, 2 / 30)).toBeNull();
    expect(planCfrSpan(c, 2, 2 / 30)).toBeNull();
    expect(planCfrSpan(c, 0, 0)).toBeNull();
  });

  it('ONE held frame spanning every missed slot when behind (no duplicates, no cap)', () => {
    const c = new CfrClock(FPS);
    expect(planCfrSpan(c, 0, 10 / 30)).toEqual({ index: 0, frames: 10 });
    expect(planCfrSpan(c, 7, 9 / 30)).toEqual({ index: 7, frames: 2 });
    // A multi-second stall is still covered in full: duration must track wall clock.
    expect(planCfrSpan(c, 30, 5)).toEqual({ index: 30, frames: 120 });
  });
});

describe('CFR regression net — jittery rAF input stays on-grid and gap-free', () => {
  it('jittery ticks → contiguous on-grid spans whose total equals the grid', () => {
    const c = new CfrClock(FPS);
    const ms = [
      0, 10, 22, 33, 33, 40, 70, 80, 90, 130, 133, 140, 200, 205, 210, 215, 250,
      300, 340, 380, 400, 433, 470, 500, 800, 833, 870, 900, 933, 1000,
    ];
    const spans = run(c, ms.map((m) => m / 1000));
    expect(spans.length).toBeGreaterThan(0);
    expectOnGridGapFree(spans);
    const total = spans.reduce((a, s) => a + s.frames, 0);
    expect(total).toBe(c.framesDue(1));
  });

  it('never two frames in one slot on a SUSTAINED fast machine (all 1-slot frames)', () => {
    const c = new CfrClock(FPS);
    const ticks: number[] = [];
    for (let m = 0; m <= 500; m += 8.333) ticks.push(m / 1000);
    const spans = run(c, ticks);
    expectOnGridGapFree(spans);
    for (const s of spans) expect(s.frames).toBe(1);
    expect(spans.length).toBeGreaterThanOrEqual(14);
    expect(spans.length).toBeLessThanOrEqual(16);
  });

  it('a slow ~3 fps render: video duration still equals wall clock', () => {
    const c = new CfrClock(FPS);
    const ticks: number[] = [];
    for (let t = 1 / 3; t <= 9 + 1e-9; t += 1 / 3) ticks.push(t);
    const spans = run(c, ticks);
    expectOnGridGapFree(spans);
    const total = spans.reduce((a, s) => a + s.frames, 0);
    expect(total).toBe(c.framesDue(ticks[ticks.length - 1]));
  });
});

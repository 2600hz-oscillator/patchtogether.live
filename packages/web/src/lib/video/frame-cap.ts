// HOW OFTEN THE ENGINE'S OWN rAF LOOP RENDERS — the pure decision behind
// `VideoEngine.ensureLoop` (performance review 2026-12-19, finding 9).
//
// ── the problem ─────────────────────────────────────────────────────────────
//
// The loop called `step()` on EVERY display refresh. Card previews repaint at
// `PREVIEW_FPS` (30, preview-gate.ts), and that file's own measurement puts
// `step()` at ~21 % of the main thread on the owner's rack. On a 120 Hz
// display a watched, non-presenting chain therefore rendered FOUR frames for
// every preview repaint anyone could see, at twice the 60 Hz cost.
//
// It was also a correctness bug. Every effect that counts FRAMES — feedback
// taps, trails, frame-indexed sims, `frame.frame` — ran twice as fast on a
// 120 Hz machine as on a 60 Hz one, so two collaborators looking at the same
// patch saw different pictures.
//
// ── the rule ────────────────────────────────────────────────────────────────
//
// The loop renders at most {@link ENGINE_MAX_FPS} times a second, measured in
// TIME, not in display refreshes. Two things are outside the cap:
//
//   * an UNCAPPED tick — the caller says something needs every frame. The
//     engine passes "some node holds a render lease", which is what every
//     surface that must keep up with the display already takes: true
//     fullscreen, present-on-second-display, the detached display, full-frame,
//     the dock full view, and a RECORDERBOX recording;
//   * a direct `step()` call. Tests, the render-smoke harness
//     (`e2e/tests/_render-smoke.ts`) and one-shot presents call `step()`
//     themselves and never reach this file, so they step exactly as before.
//
// ⚠ MILLISECONDS are right here for the same reason `preview-gate.ts` gives:
// this is a PRODUCT cadence that must be the same real rate on a 60 Hz laptop
// and a 144 Hz monitor, which a frame count cannot be. It is not a test wait.
//
// ── why a credit bucket, and not "skip if < 16.67 ms since the last step" ──
//
// The naive compare HALVES a 60 Hz display. rAF intervals are not exactly
// 16.667 ms: a tick that lands at 16.4 ms fails `>= 16.667`, so that frame is
// skipped and the next step happens ~33 ms later — 30 fps on exactly the
// display the cap is meant to leave alone. Rounding the threshold down (say
// `>= 12`) only moves the problem: a 75 Hz display (13.3 ms) then passes every
// tick and is not capped at all, while a 90 Hz one (11.1 ms) drops to 45.
//
// So the cap ACCUMULATES time instead. Each tick adds the time since the
// previous tick to a credit; a step spends one interval of it. Over any window
// the number of steps therefore cannot exceed (elapsed time / interval) plus a
// bounded constant, whatever the display rate, while a tick that arrives a
// little early can still step by borrowing up to {@link ENGINE_FRAME_EARLY_SLACK_MS}
// against the next interval. The two bounds:
//
//   * EARLY SLACK — how far below a full interval the credit may be and still
//     step. This is the jitter tolerance that keeps 60 Hz at 60.
//   * MAX CARRY — how much credit may be banked past one interval. A small
//     bank lets a late tick pay for the early one after it (jitter again), and
//     lets a 72/75/90 Hz display average ~60 rather than drop to 45-50. It is
//     kept BELOW one interval, so after a stall (a hidden tab, a long task)
//     there is no catch-up burst: one tick never steps more than once, and the
//     most a stall can buy is a single extra step on the tick after it.
//
// PURE + framework-free: no timers, no globals, no `performance`. The caller
// passes the clock in (the rAF timestamp), so this unit-tests deterministically.

/** The most frames per second the engine's own rAF loop renders. */
export const ENGINE_MAX_FPS = 60;

/** One interval at {@link ENGINE_MAX_FPS}, MILLISECONDS. Derived, so the two
 *  cannot drift. */
export const ENGINE_FRAME_INTERVAL_MS = 1000 / ENGINE_MAX_FPS;

/** How far short of a whole interval the credit may be and still step, as a
 *  fraction of the interval. A quarter (~4.2 ms at 60 fps) absorbs rAF jitter
 *  on a 60 Hz display, and is small enough that a 120 Hz tick (8.3 ms) after a
 *  step does not step again: a steady 120 Hz display steps on every other
 *  tick. */
export const ENGINE_FRAME_EARLY_SLACK = 1 / 4;

/** The most credit banked past one interval, as a fraction of the interval.
 *  Half (~8.3 ms) keeps 72-100 Hz displays near 60 fps. Below one whole
 *  interval, so a stall buys at most ONE extra step on the tick after it,
 *  never a catch-up burst. */
export const ENGINE_FRAME_MAX_CARRY = 1 / 2;

/** {@link ENGINE_FRAME_EARLY_SLACK} in milliseconds at the default interval. */
export const ENGINE_FRAME_EARLY_SLACK_MS = ENGINE_FRAME_INTERVAL_MS * ENGINE_FRAME_EARLY_SLACK;

/** Why a loop tick rendered or did not. Reported rather than reduced to a
 *  boolean so a probe can tell a capped tick from a lease-forced one. */
export type FrameCapDecision = 'step' | 'step:uncapped' | 'skip:capped';

/**
 * The cap's state for one rAF loop. Create one per loop; call
 * {@link EngineFrameCap.decide} once per tick with the tick's timestamp.
 */
export class EngineFrameCap {
  private readonly intervalMs: number;
  private readonly earlySlackMs: number;
  private readonly maxCreditMs: number;
  /** Timestamp of the previous tick, or null before the first one. */
  private lastTickMs: number | null = null;
  /** Time owed to the loop, MILLISECONDS. Spent one interval per step. Stays
   *  within [-earlySlackMs, maxCarryMs] after each tick. */
  private creditMs = 0;

  /** `intervalMs` <= 0 turns the cap off (every tick steps). */
  constructor(intervalMs: number = ENGINE_FRAME_INTERVAL_MS) {
    this.intervalMs = intervalMs;
    this.earlySlackMs = intervalMs * ENGINE_FRAME_EARLY_SLACK;
    this.maxCreditMs = intervalMs * (1 + ENGINE_FRAME_MAX_CARRY);
  }

  /** Forget the previous tick: the next {@link decide} steps. For a loop that
   *  is starting (again). */
  reset(): void {
    this.lastTickMs = null;
    this.creditMs = 0;
  }

  /**
   * Should this rAF tick step the engine?
   *
   * @param nowMs the tick's timestamp (the rAF callback argument — the frame's
   *   own time, which jitters far less than a `performance.now()` read inside
   *   the callback).
   * @param uncapped something needs every frame this tick (a render lease).
   *   Steps, and restarts the cadence from this tick, so a lease ending does
   *   not leave a burst of banked credit behind it.
   */
  decide(nowMs: number, uncapped: boolean): FrameCapDecision {
    const last = this.lastTickMs;
    this.lastTickMs = nowMs;
    if (uncapped) {
      this.creditMs = 0;
      return 'step:uncapped';
    }
    if (last === null || !(this.intervalMs > 0)) {
      this.creditMs = 0;
      return 'step';
    }
    // A timestamp that repeats or goes backwards adds nothing. It cannot make
    // the loop step, and it cannot drive the credit negative either.
    const dt = nowMs > last ? nowMs - last : 0;
    this.creditMs = Math.min(this.creditMs + dt, this.maxCreditMs);
    if (this.creditMs >= this.intervalMs - this.earlySlackMs) {
      this.creditMs -= this.intervalMs;
      return 'step';
    }
    return 'skip:capped';
  }
}

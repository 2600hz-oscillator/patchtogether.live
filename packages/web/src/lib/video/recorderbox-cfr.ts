// CONSTANT-FRAME-RATE (CFR) clock for the RECORDERBOX video track — the OSX
// "slow-motion in Preview/QuickTime" fix.
//
// ── The bug (root cause) ─────────────────────────────────────────────────────
// The recorder used to timestamp each encoded video frame off WALL CLOCK
// (`(performance.now() - t0) / 1000`) and emit one frame per requestAnimationFrame
// tick. rAF cadence is VARIABLE under render load (a heavy ACIDWARP / a busy
// machine drops below 30 Hz; a fast one runs above it), and the recorder also
// DROPS a frame entirely while the previous encode is still draining
// (addInFlight). So the encoded PTS stream is irregular:
//
//   * Sparse stretches — a busy second yields ~12 frames whose PTS still span
//     ~1 s of timeline. The muxer carries `frameRate: 30` metadata, so a player
//     sees 12 frames stretched across a 1 s window @ 30 fps declared → it plays
//     that region in SLOW MOTION. Moving the scrubber left forces a re-decode
//     from the previous keyframe at normal cadence ("full speed restored") —
//     exactly the reported symptom.
//   * Collisions — above 30 Hz, multiple wall-clock PTS snap to the same 1/30 s
//     slot (mediabunny's `frameRate` snap → "multiple frames with the same
//     timestamp"), producing 0-duration samples + an irregular track.
//
// The muxer's per-frame `frameRate` snap can't repair an already-irregular input
// stream; the defect is the INPUT PTS, derived from wall clock.
//
// ── The fix ──────────────────────────────────────────────────────────────────
// Derive PTS from a MONOTONIC FRAME INDEX on a FIXED GRID, not wall clock. Each
// emitted frame's PTS is exactly `index / fps` (0, 1/30, 2/30, …) and its
// duration a whole number of slots, ending exactly at the next frame's PTS → an
// on-grid, gap-free timeline with zero collisions. The recorder asks
// this clock, per rAF, how many grid frames "should" exist by the current elapsed
// wall time (`framesDue`) and covers them with one frame (skip when ahead, a
// single held frame spanning the missed slots when behind — see planCfrSpan), so
// every PTS sits on the grid with no holes regardless of rAF jitter or encoder
// backpressure. The muxer's `frameRate: 30` then becomes a TRUTHFUL timescale
// for an already-on-grid stream, not a lossy repair.
//
// This module is PURE — no browser API, no mediabunny — so the grid logic is
// unit-tested headlessly + CI-safe (the slow-mo regression net).

/**
 * A constant-frame-rate clock. Maps elapsed wall-clock seconds to how many CFR
 * frames "should" have been emitted by now (so the caller can drop or catch up to
 * the grid), and maps a frame index to its exact grid PTS.
 */
export class CfrClock {
  /** Exact frame duration in seconds (`1/fps`) — every emitted frame uses this. */
  readonly frameDuration: number;

  constructor(private readonly fps: number) {
    if (!(fps > 0)) throw new Error('CfrClock: fps must be > 0');
    this.frameDuration = 1 / fps;
  }

  /**
   * How many frames the CFR grid expects to exist at `elapsedSeconds`. The caller
   * compares this to how many it has actually emitted to decide whether to emit 0
   * (ahead of the grid → skip, no collision), 1 (on pace), or N (behind → catch
   * up by duplicating, bounded by the caller). Floors to whole grid slots; a tiny
   * epsilon absorbs float jitter right at a slot boundary so e.g. elapsed exactly
   * `2/30` reliably reports 2, not 1.
   */
  framesDue(elapsedSeconds: number): number {
    if (!(elapsedSeconds > 0)) return 0;
    return Math.floor(elapsedSeconds * this.fps + 1e-6);
  }

  /** The exact grid PTS (seconds) for frame `index`: `index / fps`. Evenly
   *  spaced (0, 1/fps, 2/fps, …) — the heart of the CFR fix. */
  ptsForFrame(index: number): number {
    return index / this.fps;
  }
}

/**
 * One encode per tick: the grid SPAN this tick's frame covers.
 *
 * `index` is the first grid slot the frame occupies (its PTS = index/fps) and
 * `frames` how many consecutive slots it holds (its duration = frames/fps).
 *
 * ── Why a span, not duplicates (the encoder-backpressure A/V-desync fix) ──────
 * The previous planner caught a lagging grid up by re-encoding the current canvas
 * once per missed slot (bounded per tick). Each duplicate is a FULL encode, and
 * the recorder skips every tick while an encode is in flight, so under GPU
 * contention (a heavy video chain + other GPU load slows the hardware encoder
 * below the grid rate) the catch-up could never outrun the encoder: slots were
 * lost for good, the video track ended SHORTER than the sample-accurate audio
 * (10 s of audio vs 2.9 s of video, measured), and on playback the picture ran
 * ~3.5× fast and pulled ahead of the sound.
 *
 * A span covers every due slot with ONE encode, so video DURATION tracks wall
 * clock whatever the encoder throughput. The stream stays on the grid and
 * gap-free — every PTS is a multiple of 1/fps and each frame ends exactly where
 * the next begins (pts[i] + dur[i] === pts[i+1]) — which is what the OSX slow-mo
 * fix needs (that bug was OFF-grid wall-clock PTS with holes). A held frame shows
 * exactly what the old duplicates showed (the same canvas), without their cost.
 *
 * Returns null when the grid has nothing due (ahead → skip; never two frames in
 * one slot on a fast machine).
 */
export interface CfrSpan {
  index: number;
  frames: number;
}

export function planCfrSpan(clock: CfrClock, emitted: number, elapsedSeconds: number): CfrSpan | null {
  const due = clock.framesDue(elapsedSeconds);
  if (due <= emitted) return null;
  return { index: emitted, frames: due - emitted };
}

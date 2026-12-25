// NOTE VELOCITY -> LOUDNESS: the one law every voice with a velocity input uses.
//
// Owner ruling, 2026-12-23: velocity sets each note's loudness IN THE VOICE,
// fixed at the moment the note starts, so a ringing tail never jumps when the
// next note comes in with a different velocity.
//
// The CV is the clip player's lane velocity output: MIDI velocity / 127, 0..1.
// Velocity 100 is the clip player's DEFAULT_VELOCITY, what a note with no
// velocity of its own plays at, and it plays at TODAY'S LEVEL, so saved racks
// keep their loudness: softer notes are quieter, and 127 is about +2 dB.
//
// An UNPATCHED velocity input reads `undefined`: the factories deliberately
// leave it OFF the 0-offset silence pin that keeps their other inputs present,
// so "nothing patched" and "velocity 0" stay different, and nothing patched
// plays at today's level, byte-exact (a gain of exactly 1).

/** The velocity CV that plays at today's level: DEFAULT_VELOCITY (100) / 127.
 *  Pinned against the clip player's constant by a web test. */
export const NOTE_VEL_UNITY = 100 / 127;

/** The gain for a note struck with velocity CV `vel`; `undefined` (nothing
 *  patched) is exactly 1. */
export function noteVelocityGain(vel: number | undefined): number {
  if (vel === undefined || !Number.isFinite(vel)) return 1;
  const g = Math.max(0, Math.min(1, vel)) / NOTE_VEL_UNITY;
  // A CV arrives as float32, and float32(100/127) is not 100/127: snap that
  // rounding back to exactly 1, so a note at the default velocity renders
  // byte-exact what it rendered before velocity existed.
  return Math.abs(g - 1) < UNITY_SNAP ? 1 : g;
}

/** Half a velocity step is 1/254 of the range; this is far inside it. */
const UNITY_SNAP = 1e-6;

// THE PURE MODEL BEHIND CLAP's FACEPLATE — every number the faceplate draws,
// derived here and nowhere else, through the WORKLET'S OWN control laws
// (`clapSpreadMs` / `clapPulseCount` / `clapTailMs` / `clapOnsetLevel` /
// `clapPulseMs` / `clapRoomStartMs` / `clapRoomShape` …), imported by RELATIVE
// path exactly as kickdrum-face-model imports its core.
//
// ⚠ CV IS NOT IN THIS PICTURE, and that is stated rather than hidden. The
// three original CV jacks are separate worklet NODE INPUTS, not AudioParam
// connections, so no host-side reader can see them: `readParam` returns the
// knob. Every law below is therefore evaluated at cv = 0.
//
// ⚠ LOOSE IS NOT IN THIS PICTURE EITHER. It moves each hand by a different
// random amount on every hit, so there is no one picture of it to draw. The
// graph shows the grid the hands are loosened FROM.
//
// PURE — no DOM, no Svelte, no engine. Node-testable.

import {
  FINAL_PULSE_RATIO,
  clapBurstDecayRatio,
  clapOnsetLevel,
  clapPulseCount,
  clapPulseMs,
  clapRoomShape,
  clapRoomStartMs,
  clapSpreadMs,
  clapTailMs,
  clapToneHz,
  clapWidthQ,
} from '../../../../../dsp/src/lib/clap-dsp';
import { clapDef } from '$lib/audio/modules/clap';

/** The params the faceplate's graph reads, keyed by DEF param id. */
export interface ClapVoiceParams {
  pulses: number;
  spread: number;
  tone: number;
  width: number;
  tail: number;
  snap: number;
  burst_decay: number;
  build: number;
  room_gate: number;
  room_early: number;
}

/** The ids, so a rename fails a test rather than silently defaulting. */
export const CLAP_VOICE_PARAM_IDS = [
  'pulses', 'spread', 'tone', 'width', 'tail', 'snap',
  'burst_decay', 'build', 'room_gate', 'room_early',
] as const satisfies readonly (keyof ClapVoiceParams)[];

/** Live values in, resolving the DEF DEFAULT for any param the node has not
 *  stored (node.params is a sparse overlay of what has been TOUCHED — a rack
 *  saved with the first clap has none of the newer ids at all). */
export function clapVoiceParams(
  read: (paramId: string) => number | undefined,
): ClapVoiceParams {
  const val = (id: string): number => {
    const v = read(id);
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const pd = clapDef.params.find((p) => p.id === id);
    if (!pd) throw new Error(`clap-face-model: clap has no param '${id}'`);
    return pd.defaultValue;
  };
  return {
    pulses: val('pulses'),
    spread: val('spread'),
    tone: val('tone'),
    width: val('width'),
    tail: val('tail'),
    snap: val('snap'),
    burst_decay: val('burst_decay'),
    build: val('build'),
    room_gate: val('room_gate'),
    room_early: val('room_early'),
  };
}

/** When the LAST hand lands: (N−1)·S after the strike. */
export function clapLastOnsetMs(p: ClapVoiceParams): number {
  return (clapPulseCount(p.pulses) - 1) * clapSpreadMs(p.spread, 0);
}

/** −60 dB length of the BURST TRAIN: the last hand lands at (N−1)·S and rings
 *  2·S × DECAY. At DECAY ×1 that is (N+1)·S. */
export function clapBurstMs(p: ClapVoiceParams): number {
  return clapLastOnsetMs(p) + clapPulseMs(clapSpreadMs(p.spread, 0), p.burst_decay, true);
}

/** When the ROOM starts. With EARLY at 0 that is the LAST hand, not the
 *  strike; EARLY pulls it back toward the first hand. */
export function clapRoomOnsetMs(p: ClapVoiceParams): number {
  return clapRoomStartMs(clapLastOnsetMs(p), p.room_early);
}

/** How long the room takes to fall 60 dB once it has started. TAIL when GATE
 *  is 0; shorter as GATE comes up, because a gated room shuts before the
 *  natural fade would have finished. Found by bisection on the DSP's own
 *  shape, so it cannot drift from it. */
export function clapRoomLenMs(p: ClapVoiceParams): number {
  const tail = clapTailMs(p.tail, 0);
  const gate = Math.max(0, Math.min(1, p.room_gate));
  if (gate <= 0) return tail;
  const levelAt = (frac: number): number => clapRoomShape(Math.pow(10, -3 * frac), gate);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (levelAt(mid) > 1e-3) lo = mid;
    else hi = mid;
  }
  return tail * hi;
}

/** The whole voice's −60 dB length: the LONGER of the two branches SNAP
 *  actually lets through. NOT `tail` — at SNAP 1 the room is gone entirely and
 *  the voice is as long as the hands, whatever TAIL says. */
export function clapVoiceMs(p: ClapVoiceParams): number {
  const burst = p.snap > 0 ? clapBurstMs(p) : 0;
  const room = p.snap < 1 ? clapRoomOnsetMs(p) + clapRoomLenMs(p) : 0;
  return Math.max(burst, room);
}

/** Band-pass −3 dB bandwidth (Hz): BW = fc · q, q = the Chamberlin coefficient
 *  (1/Q). Moves with TONE and with WIDTH. */
export function clapBandwidthHz(p: ClapVoiceParams): number {
  return clapToneHz(p.tone, 0) * clapWidthQ(p.width);
}

/** Band-pass Q = 1/q. A function of WIDTH ALONE — TONE-invariant by
 *  construction, which is what makes publishing it next to the bandwidth a
 *  negative control on both. */
export function clapQ(p: ClapVoiceParams): number {
  return 1 / clapWidthQ(p.width);
}

// ── the hero picture's geometry ─────────────────────────────────────────────

/** One point of a plotted envelope, x in 0..1 of the window, y in 0..1. */
export interface ClapGraphPoint {
  x: number;
  burst: number;
  room: number;
}

export interface ClapGraph {
  points: readonly ClapGraphPoint[];
  /** Where the ROOM fires, as a fraction of the window (or null past it). */
  roomX: number | null;
  /** The voice's −60 dB length, as a fraction of the window (or null). */
  voiceX: number | null;
}

/** The equal-power crossfade weights the DSP applies to the two branches. */
export function clapBurstGain(p: ClapVoiceParams): number {
  return Math.sqrt(Math.max(0, Math.min(1, p.snap)));
}
export function clapRoomGain(p: ClapVoiceParams): number {
  return Math.sqrt(1 - Math.max(0, Math.min(1, p.snap)));
}

/** Burst envelope at t ms, the way the DSP runs it: ONE envelope that each
 *  hand lifts to its own BUILD level (never pulls down), falling to −60 dB
 *  over SPREAD × DECAY until the last hand has landed and over twice that
 *  after. */
function burstAt(p: ClapVoiceParams, tMs: number): number {
  const n = clapPulseCount(p.pulses);
  const s = clapSpreadMs(p.spread, 0);
  const ratio = clapBurstDecayRatio(p.burst_decay);
  const fall = (env: number, dtMs: number, lenMs: number): number =>
    env * Math.exp((-6.907755278982137 * dtMs) / lenMs);
  let env = 0;
  let at = 0;
  for (let k = 0; k < n; k++) {
    const t0 = k * s;
    if (tMs < t0) break;
    env = fall(env, t0 - at, s * ratio);
    const lvl = clapOnsetLevel(k, n, p.build);
    if (lvl > env) env = lvl;
    at = t0;
    if (k === n - 1) return fall(env, tMs - at, s * ratio * FINAL_PULSE_RATIO);
  }
  return fall(env, tMs - at, s * ratio);
}

/** Room envelope at t ms: starts at the room onset, runs the natural fade
 *  over TAIL, shaped by GATE. */
function roomAt(p: ClapVoiceParams, tMs: number): number {
  const t0 = clapRoomOnsetMs(p);
  if (tMs < t0) return 0;
  const len = clapTailMs(p.tail, 0);
  const natural = Math.exp((-6.907755278982137 * (tMs - t0)) / len);
  return clapRoomShape(natural, p.room_gate);
}

/** The two envelopes over `windowMs`, already scaled by the equal-power
 *  crossfade so the picture shows the balance you are actually hearing. */
export function clapGraph(p: ClapVoiceParams, windowMs: number, n = 220): ClapGraph {
  const bg = clapBurstGain(p);
  const rg = clapRoomGain(p);
  const points: ClapGraphPoint[] = [];
  for (let i = 0; i <= n; i++) {
    const x = i / n;
    const t = x * windowMs;
    points.push({ x, burst: burstAt(p, t) * bg, room: roomAt(p, t) * rg });
  }
  const roomOn = clapRoomOnsetMs(p);
  const voice = clapVoiceMs(p);
  return {
    points,
    roomX: rg > 0 && roomOn <= windowMs ? roomOn / windowMs : null,
    voiceX: voice > 0 && voice <= windowMs ? voice / windowMs : null,
  };
}

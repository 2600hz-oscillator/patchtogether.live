// CLAP — readout formatters for the knobs whose position is not the number a
// player wants to read.
//
// A `format` on a ParamDef feeds the control's spoken value and its hover text
// (faces print no values: owner ruling 2026-08-17). The plain ones — Hz, ms,
// dB, a 0..1 amount, a ± amount — are the shared ones in kickdrum-format. The
// ones here turn a knob position into what it actually sets, through the same
// control laws the worklet runs (imported from the DSP core, so a readout
// cannot drift from the sound).
//
// Every function here is pure and total: any number in, a string out, never a
// throw. `module-face-lint` calls them across each param's range.

import {
  clapBurstDecayRatio,
  clapColorFc,
  clapCrushRateHz,
  clapLowCutHz,
  clapLowCutOn,
  clapWidthQ,
} from '../../../../../dsp/src/lib/clap-dsp';
import { fmtHz } from './kickdrum-format';

/** SPREAD: one decimal under 10 ms, where a tenth is audible. */
export function fmtClapSpread(v: number): string {
  if (!Number.isFinite(v)) return `${v}`;
  return v < 10 ? `${v.toFixed(1)} ms` : `${Math.round(v)} ms`;
}

/** WIDTH: the band-pass Q it sets (high = narrow and ringy). */
export function fmtClapWidth(v: number): string {
  if (!Number.isFinite(v)) return `${v}`;
  return `Q ${(1 / clapWidthQ(v)).toFixed(1)}`;
}

/** COLOR: the corner of the low-pass on the noise. */
export function fmtClapColor(v: number): string {
  if (!Number.isFinite(v)) return `${v}`;
  return fmtHz(clapColorFc(v));
}

/** SNAP: how much of the balance is the hands. */
export function fmtClapSnap(v: number): string {
  if (!Number.isFinite(v)) return `${v}`;
  const pct = Math.round(Math.min(1, Math.max(0, v)) * 100);
  if (pct === 0) return 'room only';
  if (pct === 100) return 'hands only';
  return `${pct}% hands`;
}

/** DECAY: each hand's ring as a multiple of the gap to the next. */
export function fmtClapDecay(v: number): string {
  if (!Number.isFinite(v)) return `${v}`;
  return `×${clapBurstDecayRatio(v).toFixed(2)}`;
}

/** ROOM TONE: how far the room's filter moved, in octaves. */
export function fmtClapRoomTone(v: number): string {
  if (!Number.isFinite(v)) return `${v}`;
  const oct = 2.5 * Math.min(1, Math.max(-1, v));
  const s = Math.abs(oct).toFixed(1);
  if (s === '0.0') return '0.0 oct';
  return oct > 0 ? `+${s} oct` : `−${s} oct`;
}

/** CRUSH: the sample rate it plays back at, or `off`. */
export function fmtClapCrush(v: number): string {
  if (!Number.isFinite(v)) return `${v}`;
  if (v <= 0.001) return 'off';
  return fmtHz(clapCrushRateHz(v));
}

/** LOW CUT: the corner, or `off` at the bottom of the knob. */
export function fmtClapLowCut(v: number): string {
  if (!Number.isFinite(v)) return `${v}`;
  if (!clapLowCutOn(v)) return 'off';
  return fmtHz(clapLowCutHz(v));
}

/** STEREO: `mono` at zero, otherwise the amount. */
export function fmtClapStereo(v: number): string {
  if (!Number.isFinite(v)) return `${v}`;
  if (v <= 0.001) return 'mono';
  return v.toFixed(2);
}

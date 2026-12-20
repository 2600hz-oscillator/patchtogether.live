// cymbal-face-model — the numbers behind the CYMBAL faceplate's picture.
//
// The hero panel draws how the closed hat, the open hat and the crash fade
// after a hit. Every point is computed here from the LIVE param values through
// the worklet core's own laws (`cymbalBandDecayMs`, `cymbalBloomMs`,
// `cymbalBandWeight`, `cymbalBandLevelAt`), so the picture is a statement
// about this patch, not an illustration of a cymbal. The model's test renders
// the real processor and checks the two agree.
//
// Pure: no DOM, no stores. The panel owns the reactivity.

import {
  CYMBAL_CLOSED,
  CYMBAL_CRASH,
  CYMBAL_OPEN,
  cymbalBandDecayMs,
  cymbalBandLevelAt,
  cymbalBandWeight,
  cymbalBloomMs,
  type CymbalParams,
} from '../../../../../dsp/src/lib/cymbal-dsp';
import { cymbalDef } from '$lib/audio/modules/cymbal';

/** Which core field each def param feeds. `voice` is not here: it selects an
 *  articulation and is not a value the core reads. */
export const CYMBAL_PARAM_FIELDS = {
  tune: 'tune',
  spread: 'spread',
  ring: 'ring',
  noise: 'noise',
  color: 'color',
  reso: 'reso',
  body: 'body',
  air: 'air',
  damp: 'damp',
  closed_decay: 'closedDecay',
  open_decay: 'openDecay',
  crash_decay: 'crashDecay',
  snap: 'snap',
  crash_tune: 'crashTune',
  bloom: 'bloom',
  wash: 'wash',
  drive: 'drive',
  hpf: 'hpf',
  width: 'width',
  level: 'level',
} as const satisfies Readonly<Record<string, keyof CymbalParams>>;

export type CymbalVoiceName = 'closed' | 'open' | 'crash';
export const CYMBAL_VOICE_NAMES: readonly CymbalVoiceName[] = ['closed', 'open', 'crash'];
const VOICE_INDEX: Readonly<Record<CymbalVoiceName, number>> = {
  closed: CYMBAL_CLOSED,
  open: CYMBAL_OPEN,
  crash: CYMBAL_CRASH,
};

export interface CymbalFaceParams {
  /** The articulation the VOICE switch selects. */
  selected: CymbalVoiceName;
  /** The core's param object, built from the live values. */
  core: CymbalParams;
}

/**
 * Resolve the live params, falling back to the def's defaults for anything
 * the node has not set. `read` returns a param's live value or undefined.
 */
export function cymbalFaceParams(
  read: (paramId: string) => number | undefined,
): CymbalFaceParams {
  const val = (id: string): number => {
    const v = read(id);
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const pd = cymbalDef.params.find((p) => p.id === id);
    if (!pd) throw new Error(`cymbal-face-model: cymbal has no param '${id}'`);
    return pd.defaultValue;
  };
  const core = { pitchCv: 0 } as CymbalParams;
  for (const [id, field] of Object.entries(CYMBAL_PARAM_FIELDS)) core[field] = val(id);
  const voice = val('voice');
  return {
    selected: voice >= 1.5 ? 'crash' : voice >= 0.5 ? 'open' : 'closed',
    core,
  };
}

/**
 * The level of one articulation `tMs` after an unaccented hit from rest, as a
 * fraction of full level (1 = every band at its strike level). The three
 * bands sit in different parts of the spectrum, so their energies add.
 */
export function cymbalLevelAt(voice: CymbalVoiceName, tMs: number, p: CymbalParams): number {
  const v = VOICE_INDEX[voice];
  const wash = v === CYMBAL_CRASH ? p.wash : 0;
  let num = 0;
  let den = 0;
  for (let k = 0; k < 3; k++) {
    const w = cymbalBandWeight(k, p, wash);
    const e = cymbalBandLevelAt(tMs, cymbalBandDecayMs(v, k, p), cymbalBloomMs(v, k, p));
    num += w * w * e * e;
    den += w * w;
  }
  return den > 0 ? Math.sqrt(num / den) : 0;
}

/** The bottom of the plot: a level this far down is drawn as silence. */
export const CYMBAL_GRAPH_FLOOR_DB = -60;

/**
 * How long an articulation rings: the time, ms, at which its level falls to
 * `floorDb` below full. Shorter than the decay knob whenever DAMP is up,
 * because the knob is the low band's time and the higher bands go sooner.
 */
export function cymbalRingMs(
  voice: CymbalVoiceName,
  p: CymbalParams,
  floorDb = CYMBAL_GRAPH_FLOOR_DB,
): number {
  const v = VOICE_INDEX[voice];
  const floor = Math.pow(10, floorDb / 20);
  // The level only falls once every band has finished its swell, and it is
  // below any floor well before twice the longest band's decay.
  let lo = 0;
  for (let k = 0; k < 3; k++) lo = Math.max(lo, cymbalBloomMs(v, k, p) * 1.02);
  let hi = lo + cymbalBandDecayMs(v, 0, p) * 2;
  if (cymbalLevelAt(voice, lo, p) <= floor) return lo;
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    if (cymbalLevelAt(voice, mid, p) > floor) lo = mid;
    else hi = mid;
  }
  return hi;
}

// ── The plot ────────────────────────────────────────────────────────────────

/** Plot x (0..1) for a time. The axis is WARPED (t = x²·window) so a 60 ms
 *  closed hat is still visible beside a two-second crash. */
export function warpX(tMs: number, windowMs: number): number {
  return Math.sqrt(Math.max(0, Math.min(1, tMs / windowMs)));
}
/** The time that falls at plot x. */
export function unwarpX(x: number, windowMs: number): number {
  return x * x * windowMs;
}
/** Plot y (0 = floor, 1 = full level) for a level: a dB scale, so an even
 *  decay is a straight line against time and a bend means the tone changed. */
export function levelToY(level: number): number {
  if (level <= 0) return 0;
  const dbDown = 20 * Math.log10(level);
  return Math.max(0, Math.min(1, 1 - dbDown / CYMBAL_GRAPH_FLOOR_DB));
}

export interface CymbalGraphPoint {
  x: number;
  closed: number;
  open: number;
  crash: number;
}

export interface CymbalGraph {
  points: readonly CymbalGraphPoint[];
  /** The articulation VOICE selects (the one the panel fills in). */
  selected: CymbalVoiceName;
  /** Where the selected articulation reaches the floor, as plot x, or null
   *  when that is beyond the window. */
  ringX: number | null;
}

export function cymbalGraph(p: CymbalFaceParams, windowMs: number, n = 160): CymbalGraph {
  const points: CymbalGraphPoint[] = [];
  for (let i = 0; i <= n; i++) {
    const x = i / n;
    const t = unwarpX(x, windowMs);
    points.push({
      x,
      closed: levelToY(cymbalLevelAt('closed', t, p.core)),
      open: levelToY(cymbalLevelAt('open', t, p.core)),
      crash: levelToY(cymbalLevelAt('crash', t, p.core)),
    });
  }
  const ring = cymbalRingMs(p.selected, p.core);
  return {
    points,
    selected: p.selected,
    ringX: ring <= windowMs ? warpX(ring, windowMs) : null,
  };
}

/** The two plot windows, ms: the default covers a default crash, the long one
 *  covers the longest crash the knob allows. */
export const CYMBAL_GRAPH_WINDOWS_MS = [2000, 8000] as const;

/** Axis ticks at fixed plot positions, labelled with the time that really
 *  falls there (the axis is warped, so evenly spaced round numbers would lie). */
export function cymbalGraphTicks(windowMs: number): { x: number; ms: number }[] {
  return [0.25, 0.5, 0.75].map((x) => ({ x, ms: Math.round(unwarpX(x, windowMs)) }));
}

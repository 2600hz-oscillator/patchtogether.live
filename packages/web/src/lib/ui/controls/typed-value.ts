// TYPED VALUES: from what a person types to the number a param stores.
//
// A person types what they SEE. DELAY's Feedback stores 0.4 and reads "8 REP",
// so typing `8` has to land on the knob position that reads 8 REP, and a time
// knob that reads "250 MS" has to take `250`, `250 ms` and `0.25 s`.
//
// A def declares only the forward direction (`format: value → text`), so the
// way back is solved here: read the number out of the shown text along the
// knob's travel, find where it crosses the typed one, and pick the plainest
// value there. No module has to supply an inverse.
//
// PURE: no DOM, no Svelte.

import type { KnobCurve } from '$lib/graph/types';
import { knobFracToValue } from './knob-conic-model';
import { knobValueReadout, type KnobVocabulary } from './knob-vocabulary-model';

export interface TypedValueSpec extends KnobVocabulary {
  min: number;
  max: number;
  curve?: KnobCurve;
  units?: string;
  label?: string;
  /** The value the control holds now. It decides which unit a bare number is
   *  in: on a time knob reading `450 MS`, `300` means 300 ms. */
  value: number;
}

/** A number with its unit, in base units (`450 ms` → 0.45, `s`). */
interface Quantity {
  n: number;
  unit: string;
  /** What the printed number was multiplied by to reach base units. */
  unitScale: number;
  /** It was written with a `k`. */
  thousands: boolean;
}

const UNIT_SCALES: Readonly<Record<string, readonly [string, number]>> = {
  ms: ['s', 1e-3],
  sec: ['s', 1],
  khz: ['hz', 1e3],
};

function normalizeUnit(text: string): readonly [string, number] {
  const u = text.replace(/\s+/g, '').toLowerCase();
  return UNIT_SCALES[u] ?? [u, 1];
}

const QUANTITY = /^([^\d.+\-]*)([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(k(?![a-z])|k(?=\s*hz$))?\s*([^\d]*)$/i;

function parseQuantity(text: string): Quantity | null {
  const m = QUANTITY.exec(text.trim().replace(/\u2212/g, '-'));
  if (!m) return null;
  const n = Number(m[2]);
  if (!Number.isFinite(n)) return null;
  const [unit, unitScale] = normalizeUnit(`${m[1]}${m[4]}`);
  const thousands = !!m[3];
  return { n: n * unitScale * (thousands ? 1000 : 1), unit, unitScale, thousands };
}

const sameText = (a: string, b: string): boolean =>
  a.replace(/\s+/g, '').toLowerCase() === b.replace(/\s+/g, '').toLowerCase();

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** The number with the fewest decimals inside [a, b]: a readout of `50%` covers
 *  0.495 to 0.505, and the person meant 0.5. */
function plainest(a: number, b: number): number {
  const mid = (a + b) / 2;
  for (let d = 0; d <= 12; d++) {
    const r = Number(mid.toFixed(d));
    if (r >= a && r <= b) return r;
  }
  return mid;
}

const SAMPLES = 512;

function samplePositions(spec: TypedValueSpec): number[] {
  const { min, max, curve = 'linear' } = spec;
  if (curve === 'discrete') {
    const count = Math.floor(max - min);
    if (count <= 4096) return Array.from({ length: count + 1 }, (_, i) => min + i);
  }
  return Array.from({ length: SAMPLES + 1 }, (_, i) =>
    knobFracToValue(i / SAMPLES, min, max, curve === 'discrete' ? 'linear' : curve),
  );
}

/** Where `reached` first becomes true between `lo` (false) and `hi` (true). */
function crossing(lo: number, hi: number, reached: (v: number) => boolean): number {
  let a = lo;
  let b = hi;
  for (let i = 0; i < 60; i++) {
    const mid = (a + b) / 2;
    if (mid === a || mid === b) break;
    if (reached(mid)) b = mid;
    else a = mid;
  }
  return b;
}

/** Find the value whose shown number, in `unit`, is `target`. */
function solveShown(spec: TypedValueSpec, target: number, unit: string): number | null {
  const show = (v: number): string => knobValueReadout(v, spec, spec.units);
  const vs = samplePositions(spec);
  const ns = vs.map((v) => {
    const q = parseQuantity(show(v));
    return q && q.unit === unit ? q.n : null;
  });

  // Unbroken stretches that read in this unit. A pan knob has two (`30 L`, `30 R`
  // are different units), most have one.
  const runs: { from: number; to: number }[] = [];
  ns.forEach((n, i) => {
    if (n === null) return;
    const last = runs[runs.length - 1];
    if (last && last.to === i - 1) last.to = i;
    else runs.push({ from: i, to: i });
  });
  if (runs.length === 0) return null;

  let best: { v: number; miss: number } | null = null;
  const consider = (v: number, miss: number): void => {
    if (!best || miss < best.miss) best = { v, miss };
  };

  for (const { from, to } of runs) {
    const first = ns[from]!;
    const last = ns[to]!;
    const up = last >= first;
    const lowEnd = up ? from : to;
    const highEnd = up ? to : from;
    // Past what this stretch can show: its end, or the end of the knob when
    // only words lie beyond it (`99% WET`, then `WET`).
    const beyond = (end: number): number => {
      const outside = end === from ? vs.slice(0, from) : vs.slice(to + 1);
      if (outside.some((v) => parseQuantity(show(v)) !== null)) return vs[end]!;
      return end === from ? spec.min : spec.max;
    };
    if (target < ns[lowEnd]!) {
      consider(beyond(lowEnd), ns[lowEnd]! - target);
      continue;
    }
    if (target > ns[highEnd]!) {
      consider(beyond(highEnd), target - ns[highEnd]!);
      continue;
    }

    const at = (v: number): number | null => {
      const q = parseQuantity(show(v));
      return q && q.unit === unit ? q.n : null;
    };
    /** The span of values that reads `t`: [first at or past it, last not past it]. */
    const span = (t: number): readonly [number, number] => {
      const past = (n: number): boolean => (up ? n >= t : n <= t);
      const over = (n: number): boolean => (up ? n > t : n < t);
      let i = from;
      while (i < to && !past(ns[i]!)) i++;
      let j = to;
      while (j > from && over(ns[j]!)) j--;
      const a = i === from ? vs[from]! : crossing(vs[i - 1]!, vs[i]!, (v) => { const n = at(v); return n !== null && past(n); });
      const b = j === to ? vs[to]! : crossing(vs[j]!, vs[j + 1]!, (v) => { const n = at(v); return n !== null && over(n); });
      return [Math.min(a, b), Math.max(a, b)];
    };

    const [a, b] = span(target);
    if (a <= spec.min) { consider(spec.min, 0); continue; }
    if (b >= spec.max) { consider(spec.max, 0); continue; }
    const mid = (a + b) / 2;
    const shown = at(mid);
    if (shown !== null && Math.abs(shown - target) <= 1e-9 * Math.max(1, Math.abs(target))) {
      consider(plainest(a, b), 0);
      continue;
    }
    // The readout is coarser than what was typed (`33.3` on a knob that reads
    // whole percents). Go between the two readings on either side of it.
    const eps = (spec.max - spec.min) * 1e-9;
    const below = at(up ? a - eps : b + eps);
    const above = at(up ? b + eps : a - eps);
    if (below === null || above === null || above <= below || target <= below || target >= above) {
      consider(mid, 0);
      continue;
    }
    const [la, lb] = span(below);
    const [ha, hb] = span(above);
    const lo = (la + lb) / 2;
    const hi = (ha + hb) / 2;
    consider(lo + ((target - below) / (above - below)) * (hi - lo), 0);
  }
  return (best as { v: number; miss: number } | null)?.v ?? null;
}

/** The unit a bare number is in: the one on screen, or the first one the knob
 *  shows when it is resting on a word. */
function shownUnit(spec: TypedValueSpec): Quantity | null {
  const show = (v: number): string => knobValueReadout(v, spec, spec.units);
  const now = parseQuantity(show(spec.value));
  if (now) return now;
  for (const v of samplePositions(spec)) {
    const q = parseQuantity(show(v));
    if (q) return q;
  }
  return null;
}

/** A knob reading `2.80k` is being read in thousands, so a bare `3` that could
 *  not be on it means 3000. A bare number the knob can hold is taken as is. */
function inThousands(n: number, shown: Quantity | null, lowest: number, highest: number): number {
  return shown?.thousands && n < lowest && n * 1000 <= highest && n > 0 ? n * 1000 : n;
}

function finish(v: number, spec: TypedValueSpec): number {
  const whole = spec.curve === 'discrete' ? Math.round(v) : Number(v.toPrecision(12));
  return clamp(whole, spec.min, spec.max);
}

/**
 * The value typed text asks for, or `null` when it cannot be read. Out of range
 * is not an error: it clamps to the nearest end.
 */
export function parseTypedValue(text: string, spec: TypedValueSpec): number | null {
  const typed = text.trim();
  if (typed === '') return null;

  // A named state, by its name.
  for (const entry of [...(spec.options ?? []), ...(spec.landmarks ?? [])]) {
    if (entry.label && sameText(entry.label, typed)) return finish(entry.value, spec);
  }

  const q = parseQuantity(typed);
  // Without a `format` the number shown is the stored one.
  if (!spec.format) {
    if (!q) return null;
    const [unit, unitScale] = normalizeUnit(spec.units ?? '');
    const named = spec.label !== undefined && sameText(spec.label, q.unit);
    if (q.unit === '' || named) {
      const shown = parseQuantity(knobValueReadout(spec.value, spec, spec.units));
      return finish(q.thousands ? q.n : inThousands(q.n, shown, spec.min, spec.max), spec);
    }
    return q.unit === unit ? finish(q.n / unitScale, spec) : null;
  }

  if (q) {
    let target = q.n;
    let unit = q.unit;
    if (unit === '') {
      const shown = shownUnit(spec);
      if (shown) {
        unit = shown.unit;
        target *= shown.unitScale;
        const lowest = parseQuantity(knobValueReadout(spec.min, spec))?.n ?? -Infinity;
        const highest = parseQuantity(knobValueReadout(spec.max, spec))?.n ?? Infinity;
        if (!q.thousands) target = inThousands(target, shown, lowest, highest);
      }
    }
    const v = solveShown(spec, target, unit);
    if (v !== null) return finish(v, spec);
  }

  // A word the knob shows somewhere (`DRY`, `CLOSED`, `1/8`).
  const candidates = [spec.min, spec.max, ...samplePositions(spec)];
  const hit = candidates.find((v) => sameText(knobValueReadout(v, spec, spec.units), typed));
  return hit === undefined ? null : finish(hit, spec);
}

const plainNumber = (v: number): string => String(Number(v.toPrecision(6)));

const isNamed = (spec: TypedValueSpec): boolean =>
  !spec.format && !!(spec.options?.length || spec.landmarks?.length);

/** What the entry field holds when it opens. */
export function typedValueSeed(spec: TypedValueSpec): string {
  if (spec.format || isNamed(spec)) return knobValueReadout(spec.value, spec, spec.units);
  return plainNumber(spec.value);
}

/** The line under the entry field: what it accepts. */
export function typedValueRange(spec: TypedValueSpec): string {
  if (spec.format) {
    return `${knobValueReadout(spec.min, spec)} to ${knobValueReadout(spec.max, spec)}`;
  }
  const units = spec.units ? ` ${spec.units}` : '';
  const range = `${plainNumber(spec.min)} to ${plainNumber(spec.max)}${units}`;
  return isNamed(spec) ? `A name, or ${range}` : range;
}

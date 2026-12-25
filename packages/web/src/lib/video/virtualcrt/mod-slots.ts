// packages/web/src/lib/video/virtualcrt/mod-slots.ts
//
// VIRTUAL CRT's eight MOD slots. The same mechanics as TUBESET's
// (`../tubeset/mod-slots.ts`: key names, slew, normalised summing, one clamp),
// pointed at VIRTUAL CRT's longer destination list. TUBESET's own slot code is
// reused where it doesn't depend on the list.

import type { NoUserControlParam, ParamDef, ParamOption, PortDef } from '$lib/graph/types';
import {
  TUBESET_MOD_FACE_KEYS,
  TUBESET_MOD_INPUTS,
  TUBESET_MOD_NO_USER_CONTROL,
  TUBESET_MOD_PARAM_DEFS,
  TUBESET_MOD_SLOTS,
  fromNorm,
  isModParamKey,
  modDepthKey,
  modDestKey,
  toNorm,
} from '../tubeset/mod-slots';
import { VC_MOD_DESTINATIONS, VC_PAGE_OF, VC_PARAM_BY_KEY } from './params';

export { ModSlew } from '../tubeset/mod-slots';
export const VC_MOD_SLOTS = TUBESET_MOD_SLOTS;

const NEVER_DESTINATION = new Set(['freeze', 'mirrorXGate', 'mirrorYGate']);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function vcModEligible(p: Pick<ParamDef, 'id' | 'curve'>): boolean {
  return p.curve !== 'discrete' && !NEVER_DESTINATION.has(p.id) && !isModParamKey(p.id);
}

/** Destination key for a stored `modDest` value, or null for OFF / out-of-list / non-finite. */
export function vcModDestinationKey(v: number | undefined): string | null {
  if (v === undefined || !Number.isFinite(v)) return null;
  const idx = Math.round(v);
  if (idx < 1 || idx > VC_MOD_DESTINATIONS.length) return null;
  return VC_MOD_DESTINATIONS[idx - 1] ?? null;
}

const DEST_OPTIONS: readonly ParamOption[] = [
  { value: 0, label: 'OFF', title: 'Slot does nothing' },
  ...VC_MOD_DESTINATIONS.map((key, i) => {
    const p = VC_PARAM_BY_KEY.get(key);
    const page = VC_PAGE_OF.get(key) ?? '';
    return { value: i + 1, label: p ? p.label : key, title: p ? `${page} · ${p.label}` : key };
  }),
];

/** TUBESET's slot params, with the destination list swapped for VIRTUAL CRT's. */
export const VC_MOD_PARAM_DEFS: readonly ParamDef[] = TUBESET_MOD_PARAM_DEFS.map((d) =>
  /^modDest\d+$/.test(d.id) ? { ...d, max: VC_MOD_DESTINATIONS.length, options: DEST_OPTIONS } : d,
);

export const VC_MOD_DEFAULTS: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries(VC_MOD_PARAM_DEFS.map((p) => [p.id, p.defaultValue])),
);

export const VC_MOD_FACE_KEYS: readonly string[] = TUBESET_MOD_FACE_KEYS;
export const VC_MOD_INPUTS: readonly PortDef[] = TUBESET_MOD_INPUTS;
export const VC_MOD_NO_USER_CONTROL: readonly NoUserControlParam[] = TUBESET_MOD_NO_USER_CONTROL;

export function vcModSlotsActive(raw: Readonly<Record<string, number>>): boolean {
  for (const n of VC_MOD_SLOTS) {
    if ((raw[modDepthKey(n)] ?? 0) !== 0 && vcModDestinationKey(raw[modDestKey(n)]) !== null) return true;
  }
  return false;
}

/**
 * Apply every slot to a raw param record (TUBESET's rule): slots sharing a
 * destination sum in the normalised domain before one clamp; an ineligible
 * destination is skipped. Pure: returns a new record, or `raw` itself.
 */
export function applyVcModSlots(
  raw: Readonly<Record<string, number>>,
  modValues: readonly number[],
): Readonly<Record<string, number>> {
  let offsets: Map<string, number> | null = null;
  for (const n of VC_MOD_SLOTS) {
    const depth = clamp(raw[modDepthKey(n)] ?? 0, -1, 1);
    const cvRaw = modValues[n - 1] ?? 0;
    const cv = Number.isFinite(cvRaw) ? clamp(cvRaw, -1, 1) : 0;
    if (depth === 0 || cv === 0 || !Number.isFinite(depth)) continue;
    const key = vcModDestinationKey(raw[modDestKey(n)]);
    if (key === null) continue;
    const spec = VC_PARAM_BY_KEY.get(key);
    if (!spec || !vcModEligible(spec)) continue;
    offsets ??= new Map();
    offsets.set(key, (offsets.get(key) ?? 0) + depth * cv);
  }
  if (!offsets) return raw;
  const out: Record<string, number> = { ...raw };
  for (const [key, off] of offsets) {
    const spec = VC_PARAM_BY_KEY.get(key)!;
    const base = raw[key] ?? spec.defaultValue;
    out[key] = fromNorm(toNorm(base, spec) + off, spec);
  }
  return out;
}

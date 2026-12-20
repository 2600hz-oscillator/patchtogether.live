// VIDEO LOOKS — controller mappings.
//
// A look also remembers which hardware and on-screen controls pointed at its
// modules, so each scene can put its own things under your hands: in scene 1
// the Electra's top row turns BACKDRAFT, in scene 2 the same knobs turn
// TOYBOX.
//
// Two controllers keep their mappings in the patch, and both are covered:
//
//   ELECTRA CONTROL   `data.slots`: slot key "0".."35" → a pointer
//                     {moduleId, paramId, name?, controlType?}.
//   CONTROL SURFACE   `data.bindings`: a list of the same pointers.
//
// MIDI Learn is NOT here. Its map lives in each browser's own storage, not in
// the patch, so a look saved by one person must not rewrite what another
// person's controller does. It is left exactly as it is.
//
// ── WHAT "PUT THE MAPPINGS BACK" MEANS ─────────────────────────────────────
//
// Only pointers AT A MODULE IN THE LOOK are the look's business. On recall:
//   - every saved pointer is put back where it was;
//   - a pointer at one of the look's modules that the look did NOT save is
//     removed (it was made in some other scene);
//   - a pointer at any other module — a synth voice on the same Electra — is
//     never touched, unless a saved pointer needs that very slot.
//
// A look with NO `maps` field did not record mappings, and a recall leaves
// them alone.
//
// ── THE SAME CONVERGENCE RULE AS THE REST OF A RECALL ──────────────────────
//
// Two browsers can apply one look at the same instant (video-looks.ts, rule
// 2). The Electra's slots are a MAP, so each slot is set or deleted by key.
// The surface's pointers are a LIST, which must never be spliced or pushed to
// from here, so when it differs it is replaced WHOLE at the `bindings` key
// with a list both browsers compute identically.
//
// ⚠ NOTHING HERE TALKS TO THE HARDWARE. The Electra shows a preset that is
// sent to it by a button press; a recall changes what the patch says the
// knobs do and leaves the device alone until you send again.
//
// PURE: no store, no Y.Doc. The caller owns the transaction.

import type { LookNodeLike, VideoLookBinding, VideoLookMaps } from './video-looks';

/** The two controller types whose mappings live in the patch. */
export const LOOK_ELECTRA_TYPE = 'electraControl';
export const LOOK_SURFACE_TYPE = 'controlSurface';

/** Is this node a controller a look records mappings from? */
export function isLookController(type: string): boolean {
  return type === LOOK_ELECTRA_TYPE || type === LOOK_SURFACE_TYPE;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Read a stored pointer into a plain, minimal copy — or null when it is not
 *  one. Only the four known fields are kept. */
export function coerceLookBinding(raw: unknown): VideoLookBinding | null {
  if (!isObject(raw)) return null;
  if (typeof raw.moduleId !== 'string' || typeof raw.paramId !== 'string') return null;
  const out: VideoLookBinding = { moduleId: raw.moduleId, paramId: raw.paramId };
  if (typeof raw.name === 'string' && raw.name.length > 0) out.name = raw.name;
  if (raw.controlType === 'button') out.controlType = 'button';
  return out;
}

function sameBinding(a: VideoLookBinding | null, b: VideoLookBinding | null): boolean {
  if (!a || !b) return a === b;
  return (
    a.moduleId === b.moduleId &&
    a.paramId === b.paramId &&
    (a.name ?? '') === (b.name ?? '') &&
    (a.controlType ?? 'knob') === (b.controlType ?? 'knob')
  );
}

/**
 * Capture every mapping that points at a module in `moduleIds`.
 *
 * ALWAYS returns an object, even an empty one: "this look recorded mappings
 * and there were none" is a real answer, and it is what lets a recall remove a
 * mapping that was made later in another scene.
 */
export function captureLookMaps(
  nodes: Iterable<LookNodeLike>,
  moduleIds: ReadonlySet<string>,
): VideoLookMaps {
  const maps: VideoLookMaps = {};
  for (const node of nodes) {
    if (node.type === LOOK_ELECTRA_TYPE) {
      const slots = (node.data as { slots?: unknown } | null | undefined)?.slots;
      if (!isObject(slots)) continue;
      const kept: Record<string, VideoLookBinding> = {};
      for (const key of Object.keys(slots)) {
        const b = coerceLookBinding(slots[key]);
        if (b && moduleIds.has(b.moduleId)) kept[key] = b;
      }
      if (Object.keys(kept).length > 0) (maps.electra ??= {})[node.id] = kept;
    } else if (node.type === LOOK_SURFACE_TYPE) {
      const list = (node.data as { bindings?: unknown } | null | undefined)?.bindings;
      if (!Array.isArray(list)) continue;
      const kept: VideoLookBinding[] = [];
      // An INDEX loop, never `for…of`: on a live list the iterator yields raw
      // Yjs children instead of readable objects (see video-looks.ts, rule 2).
      for (let i = 0; i < list.length; i++) {
        const b = coerceLookBinding(list[i]);
        if (b && moduleIds.has(b.moduleId)) kept.push(b);
      }
      if (kept.length > 0) (maps.surfaces ??= {})[node.id] = kept;
    }
  }
  return maps;
}

/**
 * Put a look's mappings back, in place, on the live controller nodes.
 *
 * `moduleIds` are the modules of the look; `hasModule` says whether a module
 * still exists (a pointer at a module that is gone is not put back — it would
 * only be a dead knob).
 *
 * Returns the number of writes. With `dryRun` it writes nothing, and the count
 * answers "do the live mappings differ from the look?".
 */
export function applyLookMaps(
  maps: VideoLookMaps | undefined,
  controllers: Iterable<LookNodeLike>,
  moduleIds: ReadonlySet<string>,
  hasModule: (id: string) => boolean,
  opts: { dryRun?: boolean } = {},
): number {
  if (!maps) return 0; // this look did not record mappings
  const dryRun = opts.dryRun === true;
  let writes = 0;
  for (const node of controllers) {
    if (node.type === LOOK_ELECTRA_TYPE) {
      const savedRaw = maps.electra?.[node.id];
      const saved: Record<string, VideoLookBinding> = {};
      if (isObject(savedRaw)) {
        for (const key of Object.keys(savedRaw)) {
          const b = coerceLookBinding(savedRaw[key]);
          if (b && hasModule(b.moduleId)) saved[key] = b;
        }
      }
      const data = node.data as { slots?: Record<string, unknown> } | null | undefined;
      const live = isObject(data?.slots) ? data!.slots! : undefined;
      for (const key of Object.keys(saved)) {
        if (sameBinding(coerceLookBinding(live?.[key]), saved[key]!)) continue;
        writes++;
        if (dryRun) continue;
        if (!node.data) node.data = {};
        const d = node.data as { slots?: Record<string, unknown> };
        if (!isObject(d.slots)) d.slots = {};
        d.slots![key] = { ...saved[key]! }; // a fresh plain object, set at one key
      }
      if (live) {
        for (const key of Object.keys(live)) {
          if (key in saved) continue;
          const b = coerceLookBinding(live[key]);
          if (!b || !moduleIds.has(b.moduleId)) continue; // not this look's business
          writes++;
          if (!dryRun) delete live[key];
        }
      }
    } else if (node.type === LOOK_SURFACE_TYPE) {
      const savedRaw = maps.surfaces?.[node.id];
      const saved: VideoLookBinding[] = [];
      if (Array.isArray(savedRaw)) {
        for (let i = 0; i < savedRaw.length; i++) {
          const b = coerceLookBinding(savedRaw[i]);
          if (b && hasModule(b.moduleId)) saved.push(b);
        }
      }
      const data = node.data as { bindings?: unknown } | null | undefined;
      const live = Array.isArray(data?.bindings) ? (data!.bindings as unknown[]) : [];
      const others: VideoLookBinding[] = [];
      const mine: VideoLookBinding[] = [];
      for (let i = 0; i < live.length; i++) {
        const b = coerceLookBinding(live[i]);
        if (!b) continue;
        (moduleIds.has(b.moduleId) ? mine : others).push(b);
      }
      const same = mine.length === saved.length && mine.every((b, i) => sameBinding(b, saved[i]!));
      if (same) continue;
      writes++;
      if (dryRun) continue;
      if (!node.data) node.data = {};
      // ⚠ REPLACED WHOLE, AT THE KEY. Never spliced: two browsers applying the
      // same look must both write the same value, not both insert. Everything
      // in the new list is a fresh plain object.
      (node.data as { bindings?: unknown }).bindings = [...others, ...saved];
    }
  }
  return writes;
}

// packages/web/src/lib/ui/module-categories.ts
//
// Classification ORDERING + grouping logic for the nested "Add module"
// palette (2-level hierarchy):
//
//   Top                          Sub                Items
//   --------------------------- ------------------ ------------------------
//   Audio modules               Full voices        TREE.OH.VOX, KICK DRUM, DX7 …
//                               Modular / complex  ANALOGVCO, WAVETABLEVCO, NOISE …
//                               Utility            ADSR, VCA, SIDECAR …
//                               Effects            REVERB, CHARLOTTESECHOS …
//                               Mixing             MIXER, MIXMSTRS …
//                               sequencers         CARTESIAN, DRUMSEQZ …
//                               I/O                AUDIO IN, AUDIO OUT …
//   Video modules               Sources            LINES, CAMERA, SHAPES …
//                               Processors         CHROMA, LUMA, COLORIZER …
//                               Utilities          V-MIXER, OUTPUT …
//   Moog System 35/55 Clones    — (flat)           MOOG 921, MOOG 904A …
//   livecode                    — (flat)           LIVECODE, CLOCKED
//   Hybrid                      — (flat)           SCOPE, viz-VCOs, STICKY …
//   Deprecated                  — (flat)           TUBESET, BENTBOX, B3NTB0X
//
// WHERE A MODULE'S CATEGORY LIVES: on the module's OWN def, as a `palette:
// { top, sub }` field (AudioModuleDef / VideoModuleDef / MetaModuleDef).
// That is the single source of truth — adding a module needs NO edit here.
// `groupDefs()` + `categorizeDef()` read `def.palette` directly. The legacy
// `MODULE_CATEGORIES` hand-map below is now EMPTY (all entries migrated onto
// defs); it survives only as a fallback for `categorize(type)` callers and as
// a place a one-off override could live. The unit test next door asserts
// every registered def declares a palette, so a new module that forgets to
// classify itself fires loudly (and renders under Uncategorized meanwhile).
//
// This file still owns the canonical TOP_ORDER + SUB_ORDER (menu ordering)
// + the special flat-render rule (sub name == top name) — those are
// cross-cutting layout policy, not per-module data.

export type TopCategory =
  | 'Audio modules'
  | 'Video modules'
  | 'Games'
  | 'Moog System 35/55 Clones'
  | 'livecode'
  | 'MIDI'
  | 'Hybrid'
  | 'Deprecated'
  | 'Uncategorized';

export interface CategoryEntry {
  top: TopCategory;
  /** Sub-category label. For 'Hybrid', sub is unused (flat list); we
   *  set it to 'Hybrid' for the schema's shape uniformity.
   *
   *  Special rendering rule (ModulePalette): when a sub's name matches
   *  the top's name (e.g. Hybrid/Hybrid, livecode/livecode, the Moog
   *  clone group) those items render flat directly under the top-level
   *  row — no sub-header indirection. */
  sub: string;
}

/** The two sound-source groups, named once: the tutorial points at them. */
export const FULL_VOICES = 'Full voices';
export const MODULAR_COMPLEX = 'Modular / complex';

/** A group's name as it appears in a test id: lower case, and every run of
 *  anything that is not a letter or a digit becomes one dash, so 'Modular /
 *  complex' is `modular-complex` and not `modular-/-complex`. */
export function subSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** Canonical sub-category order per top category (drives menu order). */
export const SUB_ORDER: Record<TopCategory, readonly string[]> = {
  // 'sequencers' = clocked step/pattern sources (CARTESIAN, DRUMSEQZ, MACSEQ,
  // POLYSEQZ, SCORE). 'I/O' (formerly "End of chain") = signal in/out of the
  // rack (AUDIO IN, AUDIO OUT, GAMEPAD).
  //
  // 'Full voices' and 'Modular / complex' are the old 'VCOs' group split in
  // two (owner request, 2026-12-19). The owner's rule, verbatim: "anything
  // which autowires properly as a full voice when dropped in a lane, which has
  // its own envelopes, goes into "full voices", the the rest goes in
  // "modular/complex"". A full voice plays as soon as it is in a lane; the
  // other group holds the parts you patch together first.
  //
  // ⚠ bluebox, macrooscillator, samsloop and twotracks sit in 'Modular /
  // complex' on a RECOMMENDATION, not a ruling: each takes a gate, but whether
  // it shapes its own note could not be told from the def. Move one by
  // changing its own `palette.sub`.
  'Audio modules': [FULL_VOICES, MODULAR_COMPLEX, 'Utility', 'Effects', 'Mixing', 'sequencers', 'I/O'],
  'Video modules': ['Sources', 'Processors', 'Utilities'],
  // Games = playable game modules (emulators + in-house arcade ports) that
  // emit game-event CV/GATE. Two subs: Emulators (load an external game
  // engine / ROM — DOOM) + Arcade (in-house ports —
  // NIBBLES, PONG, MODTRIS, FROGGER, SKIFREE).
  Games: ['Emulators', 'Arcade'],
  // Moog System 35/55 Clones = the moogafakkin family (System 55 big modular
  // + System 35 small modular; shared modules listed once). Renders flat at
  // the top level (sub name matches top name).
  'Moog System 35/55 Clones': ['Moog System 35/55 Clones'],
  // livecode = the live-coding modules (LIVECODE editor + CLOCKED runner).
  // Renders flat at the top level (sub name matches top name).
  livecode: ['livecode'],
  MIDI: ['MIDI'],
  Hybrid: ['Hybrid'],
  // Deprecated = modules a newer module replaces, kept loadable so old racks
  // still open and play. Owner ruling (2026-12-25), verbatim: "keep the old ones
  // for now but also add a new section to the right click module menu called
  // "deprecated" and move them there." A module moves here by setting its own
  // `palette` to { top: 'Deprecated', sub: 'Deprecated' }. Flat, like Hybrid.
  Deprecated: ['Deprecated'],
  Uncategorized: ['Uncategorized'],
};

/** Top-level rendering order. */
export const TOP_ORDER: readonly TopCategory[] = [
  'Audio modules',
  'Video modules',
  'Games',
  'Moog System 35/55 Clones',
  'livecode',
  'MIDI',
  'Hybrid',
  'Deprecated',
  'Uncategorized',
];

/**
 * Legacy hand-maintained classification map — now EMPTY. Every module
 * classifies itself via its def's `palette` field (the single source of
 * truth); `groupDefs()` + `categorizeDef()` read that directly. This map is
 * kept only as a fallback for `categorize(type)` and as a spot a deliberate
 * one-off override could be parked. Do NOT re-populate it per-module — that
 * append-edit is the cross-PR conflict the per-def palette removed.
 */
export const MODULE_CATEGORIES: Record<string, CategoryEntry> = {};

/** Look up a module's category by type id, falling back to Uncategorized.
 *  Prefer {@link categorizeDef} where you have the def — it reads the def's
 *  own `palette` field (the single source of truth) and only falls back to
 *  this legacy hand-map for any def that hasn't declared one yet. */
export function categorize(type: string): CategoryEntry {
  return MODULE_CATEGORIES[type] ?? { top: 'Uncategorized', sub: 'Uncategorized' };
}

/**
 * Resolve a def's palette category. The def's own `palette` field wins (set
 * on the module def — no shared-file edit), then the legacy MODULE_CATEGORIES
 * hand-map (kept only as a migration safety net), then Uncategorized.
 *
 * The narrowing to TopCategory/sub is a runtime cast: `palette.top` is a
 * plain string on the def, but groupDefs + the categories test validate it
 * against TOP_ORDER / SUB_ORDER, so a bad value surfaces loudly rather than
 * silently mis-bucketing.
 */
export function categorizeDef(def: DefLike): CategoryEntry {
  if (def.palette) {
    return { top: def.palette.top as TopCategory, sub: def.palette.sub };
  }
  return categorize(def.type);
}

/** Minimal def shape the palette grouping helper needs. `palette` is the
 *  per-def classification (preferred over the legacy MODULE_CATEGORIES map). */
export interface DefLike {
  type: string;
  label: string;
  palette?: { top: string; sub: string };
}

export interface GroupedTop<D extends DefLike> {
  top: TopCategory;
  subs: Array<{ name: string; defs: D[] }>;
}

/**
 * Bucket a flat list of defs into nested [top → sub → defs] order,
 * preserving the canonical TOP_ORDER + SUB_ORDER and dropping empty
 * buckets. Unknown sub-categories (defensive) are appended after the
 * canonical ones, sorted alphabetically.
 */
export function groupDefs<D extends DefLike>(defs: readonly D[]): GroupedTop<D>[] {
  const byTop: Record<TopCategory, Record<string, D[]>> = {
    'Audio modules': {},
    'Video modules': {},
    Games: {},
    'Moog System 35/55 Clones': {},
    livecode: {},
    MIDI: {},
    Hybrid: {},
    Deprecated: {},
    Uncategorized: {},
  };
  for (const def of defs) {
    const { top, sub } = categorizeDef(def);
    // Defensive: a def with a palette.top outside TOP_ORDER would index a
    // missing bucket; fall it into Uncategorized rather than crash.
    const bucket = byTop[top as TopCategory] ?? byTop.Uncategorized;
    (bucket[sub] ??= []).push(def);
  }

  const out: GroupedTop<D>[] = [];
  for (const top of TOP_ORDER) {
    const subs = byTop[top];
    const subNames = new Set(Object.keys(subs));
    const ordered: Array<{ name: string; defs: D[] }> = [];
    for (const sub of SUB_ORDER[top]) {
      const list = subs[sub];
      if (list && list.length > 0) {
        ordered.push({ name: sub, defs: list });
        subNames.delete(sub);
      }
    }
    for (const sub of [...subNames].sort()) {
      const list = subs[sub];
      if (list && list.length > 0) ordered.push({ name: sub, defs: list });
    }
    if (ordered.length > 0) out.push({ top, subs: ordered });
  }
  return out;
}

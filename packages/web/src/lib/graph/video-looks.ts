// VIDEO LOOKS — the pure model.
//
// A LOOK is a saved copy of the state of every module in the purple video
// area: all their knobs, their saved settings, and which media they hold. The
// clip launcher keeps one look per scene row (its purple column), so launching
// a scene can change the picture together with the music.
//
// THIS FILE IS PURE: no store, no Y.Doc, no DOM. It works on plain objects and
// equally on the live SyncedStore proxies (it only ever reads properties, sets
// a property on an OBJECT, or deletes one). The store-aware half — which
// modules are in the area, the transaction, the undo scope — is
// `video-looks-store.ts`.
//
// ── THE THREE RULES THE REST OF THE FILE FOLLOWS ───────────────────────────
//
// 1. RECALL WRITES THE LIVE GRAPH. Bringing a look back sets the modules' real
//    `params` and `data`, exactly as if somebody had turned every knob. That is
//    why the knobs show the recalled values, why "tweak it, then save again"
//    works, and why a rack-mate sees the same picture: a recall is the same
//    kind of event as a remote edit, a path every module already handles.
//
// 2. RECALL MUST BE SAFE TO DO TWICE. Every browser in a room runs the clip
//    engine, so two of them can apply the same look in the same instant. Yjs
//    merges two identical MAP writes into one value, but two identical ARRAY
//    edits into a doubled array. So `applyLookModule` only ever (a) sets a key
//    on an object and (b) deletes a key on an object. It descends into objects
//    and into same-length arrays of objects; any other array that differs is
//    replaced WHOLE at the object key that holds it. It never splices, pushes
//    or index-assigns. `video-looks-convergence.test.ts` proves it with two
//    real docs.
//
//    ⚠ AND IT NEVER USES `for…of` OR A SPREAD ON AN ARRAY THAT MAY BE LIVE. A
//    SyncedStore array's iterator hands out the RAW Yjs children, not the
//    proxies an index read gives — walking one of those walks Yjs's own
//    internals. Every array loop in this file is an index loop for that
//    reason, and the convergence test runs the readers on live arrays.
//
// 3. A LOOK POINTS AT BIG THINGS, IT DOES NOT COPY THEM. A picture or a shader
//    is a long string inside a module's data. Copying a look to eight scenes
//    must not store that string eight times, so any long string is moved to a
//    POOL keyed by its content and the look keeps a small reference. The same
//    picture in every scene costs its size once.

/** Bumped when the stored shape of a look changes. */
export const VIDEO_LOOK_VERSION = 1 as const;

/** Strings at least this long go to the pool instead of living in the look. */
export const VIDEO_LOOK_POOL_MIN_CHARS = 1024;

/**
 * Module types a look never captures.
 *
 *  - `videoOut`: it has no knobs; its data is where the output window sits,
 *    whether it is detached, and which screen it presents on. A look must not
 *    move somebody's output window.
 *  - `recorderbox`: its state is a recording in progress. A look must not
 *    start or stop one.
 *  - `clipplayer`: its data IS the launcher — every clip, every queue, and the
 *    looks themselves. A look that held a clip player would put old clips
 *    back when it came on.
 *  - `doom`: ⚠ EXCLUDED BY NAME, ON PURPOSE (AGENTS.md boundary 1). DOOM is
 *    owner-approval-only territory. Capturing or recalling its node data would
 *    be a new writer of DOOM state, and nothing here has looked at what that
 *    state means. If DOOM should ever take part in looks, that is the owner's
 *    call and a separate change.
 */
export const VIDEO_LOOK_EXCLUDED_TYPES: readonly string[] = ['videoOut', 'recorderbox', 'clipplayer', 'doom'];

/**
 * Top-level `node.data` keys that are NOT part of a look: where the module
 * sits, how its panel is folded, who made it. A recall neither writes nor
 * deletes these, so a look can never fold a preview, rename a module, or pull
 * one out of a lane.
 */
export const VIDEO_LOOK_EXCLUDED_DATA_KEYS: readonly string[] = [
  // view state
  'previewCollapsed',
  'fullFrame',
  'hideControls',
  'combineView',
  // identity / naming
  'name',
  'creatorId',
  // layout + membership
  'pinned',
  'hiddenCard',
  'videoZonePlaced',
  'rackLocked',
  'channel',
  'sendSlot',
  'width',
  'dockZone',
];

/** JSON-shaped value. */
export type LookJson =
  | null
  | boolean
  | number
  | string
  | LookJson[]
  | { [key: string]: LookJson };

/** One module's saved state inside a look. */
export interface VideoLookModule {
  /** The module type at save time. A recall skips a module whose type changed. */
  type: string;
  /** Every knob and switch, at its set value. */
  params: Record<string, number>;
  /** The module's saved settings, minus the excluded keys, with long strings
   *  replaced by pool references. Absent = the module had none. */
  data?: Record<string, LookJson>;
}

/** A saved pointer from a controller to a module's control. */
export interface VideoLookBinding {
  moduleId: string;
  paramId: string;
  name?: string;
  controlType?: 'knob' | 'button';
}

/** The controller mappings a look carries (see video-looks-maps.ts). */
export interface VideoLookMaps {
  /** Electra slots that pointed at a module in the look:
   *  Electra node id → slot key ("0".."35") → the pointer. */
  electra?: Record<string, Record<string, VideoLookBinding>>;
  /** Control Surface pointers at modules in the look:
   *  surface node id → the pointers, in order. */
  surfaces?: Record<string, VideoLookBinding[]>;
}

/** A saved look. Plain JSON — safe to store in the Y.Doc and to clone. */
export interface VideoLook {
  v: typeof VIDEO_LOOK_VERSION;
  /** Identity of this saved look. A paste gets a new one. Browser-only side
   *  tables (MIDI Learn) key on it. */
  id: string;
  /** Saved state per module id. */
  modules: Record<string, VideoLookModule>;
  /** Controller mappings that pointed at those modules. ABSENT means "this
   *  look did not record mappings": a recall then leaves mappings alone. */
  maps?: VideoLookMaps;
}

/** The pool: content key → the long string. */
export type VideoLookPool = Record<string, string>;

/** The minimal node shape this file reads. */
export interface LookNodeLike {
  id: string;
  type: string;
  domain?: string;
  params?: Record<string, unknown> | null;
  data?: Record<string, unknown> | null;
}

// ───────────────────────────── small helpers ─────────────────────────────

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** A plain deep copy. Also the way a live SyncedStore proxy becomes plain
 *  JSON — a live Y child must never be re-parented into another place. */
export function plainClone<T>(v: T): T {
  if (v === undefined) return v;
  return JSON.parse(JSON.stringify(v)) as T;
}

const EXCLUDED_KEY_SET: ReadonlySet<string> = new Set(VIDEO_LOOK_EXCLUDED_DATA_KEYS);

/** May a look hold this module at all? */
export function lookCapturesType(type: string, domain?: string): boolean {
  if (VIDEO_LOOK_EXCLUDED_TYPES.includes(type)) return false;
  // `meta` modules are organisational (Control Surface, Electra): they hold
  // POINTERS to other modules. Mappings are captured on their own terms
  // (video-looks-maps.ts), never as a whole node.
  if (domain === 'meta') return false;
  return true;
}

// ───────────────────────────── the pool ─────────────────────────────

/** A pool reference as it sits inside a look. */
export interface PoolRef {
  $pool: string;
}

export function isPoolRef(v: unknown): v is PoolRef {
  if (!isObject(v)) return false;
  const keys = Object.keys(v);
  return keys.length === 1 && keys[0] === '$pool' && typeof v.$pool === 'string';
}

/** A content key for a long string: its length plus a 53-bit hash. Two
 *  different strings can in theory share a key, so `internString` checks the
 *  content and steps to the next free key when they do. PURE. */
export function poolKeyFor(s: string): string {
  // cyrb53 — two interleaved 32-bit multiplicative hashes.
  let h1 = 0xdeadbeef ^ s.length;
  let h2 = 0x41c6ce57 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return `${s.length.toString(36)}-${hash.toString(36)}`;
}

/**
 * Find or make the pool key for `s`. `pool` is what is already stored;
 * `adds` collects entries the caller still has to write. Returns the key.
 */
export function internString(s: string, pool: VideoLookPool | undefined, adds: VideoLookPool): string {
  const base = poolKeyFor(s);
  let key = base;
  for (let n = 1; ; n++) {
    const have = adds[key] ?? pool?.[key];
    if (have === undefined) {
      adds[key] = s;
      return key;
    }
    if (have === s) return key;
    key = `${base}~${n}`; // same key, different content: step to the next one
  }
}

/** Replace every long string in a PLAIN value with a pool reference. Returns
 *  the rewritten value (objects and arrays are rewritten in place). */
export function internLargeStrings(value: LookJson, pool: VideoLookPool | undefined, adds: VideoLookPool): LookJson {
  if (typeof value === 'string') {
    return value.length >= VIDEO_LOOK_POOL_MIN_CHARS ? { $pool: internString(value, pool, adds) } : value;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = internLargeStrings(value[i]!, pool, adds);
    return value;
  }
  if (isObject(value)) {
    for (const k of Object.keys(value)) value[k] = internLargeStrings(value[k] as LookJson, pool, adds);
  }
  return value;
}

/** A plain copy of `value` with every pool reference replaced by its string.
 *  A reference whose entry is gone becomes `null` and its key is added to
 *  `missing`. */
export function resolvePoolRefs(value: unknown, pool: VideoLookPool | undefined, missing?: Set<string>): LookJson {
  if (isPoolRef(value)) {
    const s = pool?.[value.$pool];
    if (typeof s === 'string') return s;
    missing?.add(value.$pool);
    return null;
  }
  if (Array.isArray(value)) return value.map((v) => resolvePoolRefs(v, pool, missing));
  if (isObject(value)) {
    const out: Record<string, LookJson> = {};
    for (const k of Object.keys(value)) out[k] = resolvePoolRefs(value[k], pool, missing);
    return out;
  }
  if (value === undefined) return null;
  return value as LookJson;
}

/** Add every pool key `value` refers to into `into`. */
export function collectPoolRefs(value: unknown, into: Set<string>): void {
  if (isPoolRef(value)) {
    into.add(value.$pool);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) collectPoolRefs(value[i], into);
    return;
  }
  if (isObject(value)) for (const k of Object.keys(value)) collectPoolRefs(value[k], into);
}

/** The pool keys no look refers to any more. The caller deletes them. PURE. */
export function unreferencedPoolKeys(
  looks: Record<string, unknown> | undefined,
  pool: VideoLookPool | undefined,
): string[] {
  if (!pool) return [];
  const used = new Set<string>();
  if (looks) for (const k of Object.keys(looks)) collectPoolRefs(looks[k], used);
  return Object.keys(pool).filter((k) => !used.has(k));
}

/** The subset of `pool` that `look` refers to — what a copy has to carry so a
 *  paste still works after the source look was cleared. */
export function poolSubsetFor(look: unknown, pool: VideoLookPool | undefined): VideoLookPool {
  const used = new Set<string>();
  collectPoolRefs(look, used);
  const out: VideoLookPool = {};
  for (const k of used) {
    const s = pool?.[k];
    if (typeof s === 'string') out[k] = s;
  }
  return out;
}

// ───────────────────────────── capture ─────────────────────────────

/**
 * Capture one module. `paramDefaults` are the module type's declared knob
 * defaults: a knob the store has never written is still captured at its
 * default, so a recall can put it BACK there after somebody turns it.
 */
export function captureLookModule(
  node: LookNodeLike,
  paramDefaults: Record<string, number> | undefined,
  pool: VideoLookPool | undefined,
  adds: VideoLookPool,
): VideoLookModule {
  const params: Record<string, number> = {};
  if (paramDefaults) {
    for (const k of Object.keys(paramDefaults)) {
      const v = paramDefaults[k];
      if (typeof v === 'number' && Number.isFinite(v)) params[k] = v;
    }
  }
  const live = node.params;
  if (live) {
    for (const k of Object.keys(live)) {
      const v = live[k];
      if (typeof v === 'number' && Number.isFinite(v)) params[k] = v;
    }
  }
  const out: VideoLookModule = { type: node.type, params };
  if (node.data && typeof node.data === 'object') {
    const data = plainClone(node.data) as Record<string, LookJson>;
    for (const k of Object.keys(data)) {
      if (EXCLUDED_KEY_SET.has(k) || data[k] === undefined) delete data[k];
    }
    internLargeStrings(data, pool, adds);
    if (Object.keys(data).length > 0) out.data = data;
  }
  return out;
}

/** Capture a whole look from the given in-scope nodes. */
export function captureLook(
  nodes: readonly LookNodeLike[],
  opts: {
    id: string;
    paramDefaults: (type: string) => Record<string, number> | undefined;
    pool: VideoLookPool | undefined;
  },
): { look: VideoLook; poolAdds: VideoLookPool } {
  const poolAdds: VideoLookPool = {};
  const modules: Record<string, VideoLookModule> = {};
  for (const n of nodes) {
    if (!lookCapturesType(n.type, n.domain)) continue;
    modules[n.id] = captureLookModule(n, opts.paramDefaults(n.type), opts.pool, poolAdds);
  }
  return { look: { v: VIDEO_LOOK_VERSION, id: opts.id, modules }, poolAdds };
}

// ───────────────────────────── apply / compare ─────────────────────────────

/** Deep equality of a LIVE value against a SAVED value whose pool references
 *  resolve through `pool`. Reads only. */
function liveEqualsSaved(live: unknown, saved: unknown, pool: VideoLookPool | undefined): boolean {
  if (isPoolRef(saved)) return typeof live === 'string' && live === pool?.[saved.$pool];
  if (Array.isArray(saved)) {
    if (!Array.isArray(live) || live.length !== saved.length) return false;
    for (let i = 0; i < saved.length; i++) if (!liveEqualsSaved(live[i], saved[i], pool)) return false;
    return true;
  }
  if (isObject(saved)) {
    if (!isObject(live)) return false;
    const sk = Object.keys(saved);
    const lk = Object.keys(live).filter((k) => live[k] !== undefined);
    if (sk.length !== lk.length) return false;
    for (const k of sk) if (!liveEqualsSaved(live[k], saved[k], pool)) return false;
    return true;
  }
  if (saved === null) return live === null || live === undefined;
  return live === saved;
}

/** May this saved array be applied element by element? Only when it lines up
 *  with the live one as same-length arrays of objects — the one shape where
 *  every write lands on an object key. */
function arraysOfObjectsAlign(live: unknown, saved: readonly unknown[]): live is Record<string, unknown>[] {
  if (!Array.isArray(live) || live.length !== saved.length || saved.length === 0) return false;
  for (let i = 0; i < saved.length; i++) {
    if (!isObject(saved[i]) || isPoolRef(saved[i]) || !isObject(live[i])) return false;
  }
  return true;
}

/**
 * Make the live object `live` equal `saved`, writing as little as possible.
 * `skip` names keys to leave entirely alone (the excluded data keys, at the
 * top level only). Returns the number of writes; with `dryRun` it writes
 * nothing and the count says whether the live state differs.
 */
function applyObject(
  live: Record<string, unknown>,
  saved: Record<string, unknown>,
  pool: VideoLookPool | undefined,
  dryRun: boolean,
  skip: ReadonlySet<string> | null,
): number {
  let writes = 0;
  for (const k of Object.keys(saved)) {
    if (skip?.has(k)) continue;
    const sv = saved[k];
    const lv = live[k];
    if (isObject(sv) && !isPoolRef(sv) && isObject(lv)) {
      writes += applyObject(lv, sv, pool, dryRun, null);
      continue;
    }
    if (Array.isArray(sv) && arraysOfObjectsAlign(lv, sv)) {
      for (let i = 0; i < sv.length; i++) {
        writes += applyObject(lv[i]!, sv[i] as Record<string, unknown>, pool, dryRun, null);
      }
      continue;
    }
    if (liveEqualsSaved(lv, sv, pool)) continue;
    // A reference whose pool entry is gone cannot be brought back. Leave the
    // live value alone rather than write a hole over it, and do not count it
    // as a difference (it would be one that no recall could ever clear).
    const missing = new Set<string>();
    const next = resolvePoolRefs(sv, pool, missing);
    if (missing.size > 0) continue;
    writes++;
    if (!dryRun) live[k] = next;
  }
  for (const k of Object.keys(live)) {
    if (skip?.has(k)) continue;
    if (k in saved || live[k] === undefined) continue;
    writes++;
    if (!dryRun) delete live[k];
  }
  return writes;
}

/**
 * Bring one module back to its saved state, in place. `live` is the live node
 * (a SyncedStore proxy in the app, a plain object in tests).
 *
 * Returns how many writes it made. With `dryRun: true` it makes none, and the
 * count answers "does the live module differ from the look?".
 *
 * `paramDefaults` are the module type's declared knob defaults — the same ones
 * the capture was given. ⚠ THEY ARE NEEDED HERE TOO. A look saves EVERY knob,
 * including the ones the store has never written (at their default). The live
 * module still has no key for those, so without the defaults every such knob
 * reads as "differs from the look": the orange changed dot would be on from
 * the moment of saving, on every module, and each recall would write a pile
 * of values that change nothing.
 *
 * A module whose type changed since the save is left alone (returns 0).
 */
export function applyLookModule(
  live: LookNodeLike,
  saved: VideoLookModule,
  pool: VideoLookPool | undefined,
  opts: { dryRun?: boolean; paramDefaults?: Record<string, number> } = {},
): number {
  if (live.type !== saved.type) return 0;
  const dryRun = opts.dryRun === true;
  const defaults = opts.paramDefaults;
  let writes = 0;

  // PARAMS. Set every saved knob that differs. A knob that exists live but not
  // in the look did not exist when the look was saved — leave it. A knob the
  // live module has never stored sits at its declared default.
  const lp = (live.params ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(saved.params)) {
    const v = saved.params[k];
    const cur = lp[k] === undefined ? defaults?.[k] : lp[k];
    if (cur === v) continue;
    writes++;
    if (!dryRun) {
      if (!live.params) live.params = {};
      // ⚠ A RAW PARAM WRITE, ON PURPOSE, AND SPELLED SO THE GUARD CAN SEE IT
      // (graph/mutate.guard.test.ts). The UI's mutation seam tags a write
      // LOCAL_ORIGIN and puts it on the undo stack. A look recall must do
      // neither: it runs inside the recall's own transaction, under its own
      // origin, and every browser's clip engine makes the same write — one
      // person's ↶ must not pull a scene's look half way back.
      live.params[k] = v; // guard:allow-raw-write
    }
  }

  // DATA. Deep, in place, excluded keys untouched.
  const sd = saved.data ?? {};
  const hasLiveData = !!live.data && typeof live.data === 'object';
  if (!hasLiveData) {
    const keys = Object.keys(sd);
    if (keys.length === 0) return writes;
    writes += keys.length;
    if (!dryRun) {
      // One fresh plain object — a creation, not a re-parenting.
      live.data = resolvePoolRefs(sd, pool) as Record<string, unknown>;
    }
    return writes;
  }
  writes += applyObject(live.data as Record<string, unknown>, sd, pool, dryRun, EXCLUDED_KEY_SET);
  return writes;
}

/** The declared knob defaults of a module type (see `applyLookModule`). */
export type LookParamDefaults = (type: string) => Record<string, number> | undefined;

/** What a recall of `look` would find in the live graph. PURE (reads only). */
export interface LookStatus {
  /** Modules in the look. */
  total: number;
  /** Modules in the look that are gone, or changed type. */
  missing: number;
  /** True when at least one present module differs from its saved state. */
  differs: boolean;
}

export function lookStatus(
  look: VideoLook | undefined,
  getNode: (id: string) => LookNodeLike | undefined,
  pool: VideoLookPool | undefined,
  opts: { compare?: boolean; paramDefaults?: LookParamDefaults } = {},
): LookStatus {
  const out: LookStatus = { total: 0, missing: 0, differs: false };
  if (!look) return out;
  const compare = opts.compare !== false;
  for (const id of Object.keys(look.modules)) {
    out.total++;
    const saved = look.modules[id]!;
    const live = getNode(id);
    if (!live || live.type !== saved.type) {
      out.missing++;
      continue;
    }
    if (
      compare &&
      !out.differs &&
      applyLookModule(live, saved, pool, { dryRun: true, paramDefaults: opts.paramDefaults?.(saved.type) }) > 0
    ) {
      out.differs = true;
    }
  }
  return out;
}

/**
 * Apply a whole look to the live graph. The caller owns the transaction.
 * Returns the ids it wrote to and the ids it had to skip.
 */
export function applyLook(
  look: VideoLook,
  getNode: (id: string) => LookNodeLike | undefined,
  pool: VideoLookPool | undefined,
  opts: { paramDefaults?: LookParamDefaults } = {},
): { written: string[]; skipped: string[] } {
  const written: string[] = [];
  const skipped: string[] = [];
  for (const id of Object.keys(look.modules)) {
    const saved = look.modules[id]!;
    const live = getNode(id);
    if (!live || live.type !== saved.type) {
      skipped.push(id);
      continue;
    }
    if (applyLookModule(live, saved, pool, { paramDefaults: opts.paramDefaults?.(saved.type) }) > 0) written.push(id);
  }
  return { written, skipped };
}

// ───────────────────────────── reading a stored look ─────────────────────────────

/** Is this (a live proxy or plain JSON) shaped like a stored look? A cheap
 *  check that copies nothing — for readers that only look. */
export function isVideoLookShape(raw: unknown): raw is VideoLook {
  return isObject(raw) && raw.v === VIDEO_LOOK_VERSION && isObject(raw.modules) && typeof raw.id === 'string';
}

/** Read + validate a stored look (a live proxy or plain JSON) into PLAIN JSON,
 *  or null when it is not a look. */
export function coerceVideoLook(raw: unknown): VideoLook | null {
  if (!isObject(raw)) return null;
  if (raw.v !== VIDEO_LOOK_VERSION) return null;
  if (!isObject(raw.modules)) return null;
  const plain = plainClone(raw) as unknown as VideoLook;
  if (typeof plain.id !== 'string' || plain.id.length === 0) return null;
  for (const id of Object.keys(plain.modules)) {
    const m = plain.modules[id] as unknown;
    if (!isObject(m) || typeof m.type !== 'string' || !isObject(m.params)) return null;
  }
  return plain;
}

/** One local video file a look names. */
export interface LookFileRef {
  /** The id the file's bytes are stored under in this browser. */
  handleId: string;
  /** The module the look attaches it to. */
  nodeId: string;
  /** The file name the module recorded (may be empty). */
  name: string;
  /** Its slot, when it sits in a slot list (Videovarispeed's seven). */
  slot?: number;
}

function walkFileRefs(value: unknown, nodeId: string, slot: number | undefined, out: Map<string, LookFileRef>): void {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) walkFileRefs(value[i], nodeId, i, out);
    return;
  }
  if (!isObject(value)) return;
  const id = value.handleId;
  if (typeof id === 'string' && id.length > 0 && !out.has(id)) {
    const ref: LookFileRef = { handleId: id, nodeId, name: typeof value.name === 'string' ? value.name : '' };
    if (slot !== undefined) ref.slot = slot;
    out.set(id, ref);
  }
  for (const k of Object.keys(value)) {
    if (k !== 'handleId') walkFileRefs(value[k], nodeId, undefined, out);
  }
}

/**
 * Every local video file the given looks name, once each, with the module it
 * belongs to. This is what a rack export needs to carry a file that only a
 * look still uses (scene 2 plays clip B; scene 1's look still wants clip A).
 * `looks` is a clip player's `videoLooks` map. PURE.
 */
export function collectLookFileRefs(looks: Record<string, unknown> | undefined): LookFileRef[] {
  const out = new Map<string, LookFileRef>();
  if (!looks) return [];
  for (const slotKey of Object.keys(looks)) {
    const look = looks[slotKey];
    if (!isVideoLookShape(look)) continue;
    for (const nodeId of Object.keys(look.modules)) {
      walkFileRefs((look.modules[nodeId] as { data?: unknown } | undefined)?.data, nodeId, undefined, out);
    }
  }
  return [...out.values()];
}

/** Every string value of key `handleId` anywhere inside `value`. This is how
 *  the app finds the local video files a look still needs (Videovarispeed,
 *  Videobox and each Toybox video layer name their file by a `handleId`). PURE. */
export function collectHandleIds(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) collectHandleIds(value[i], into);
    return into;
  }
  if (isObject(value)) {
    for (const k of Object.keys(value)) {
      const v = value[k];
      if (k === 'handleId' && typeof v === 'string' && v.length > 0) into.add(v);
      else collectHandleIds(v, into);
    }
  }
  return into;
}

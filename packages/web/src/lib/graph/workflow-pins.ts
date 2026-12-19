// WORKFLOW MODE P1 — the PINNED SINGLETON trio + the M/E/C drawer keymap.
// WORKFLOW MODE P2 — extends the same mechanism to the always-on TOPBAR
// SURFACE modules (timelorde / midiclock / audioIn / audioOut — see
// WORKFLOW_PINNED_SURFACES below), which have no drawer: their faces are
// the topbar clock / MIDI-DIN / audio-I/O menus.
//
// Every workflow rackspace always has exactly one MIXMSTRS, one
// ELECTRA CONTROL and one CLIPPLAYER, spawned automatically and flagged
// `data.pinned: true`. Pinned nodes:
//   - render ONLY in their bottom drawer (M / E / C toggles), never as
//     canvas cards (Canvas's flowNodes derivation skips them). This is a
//     REVERSIBLE default pending owner question Q3 (drawer-only vs. also
//     on canvas) — flipping it is deleting one `continue` in Canvas.
//   - are UNDELETABLE: mutate.ts's removePatchNode refuses them, Clear
//     skips them, and the singleton-cleanup pass never plans them.
//   - are EXCLUDED from `maxInstances` counting (graph/cap.ts), so the
//     pinned ELECTRA CONTROL does not consume the type's canvas cap —
//     "additional instances spawn as normal canvas cards".
//
// The pinned flag lives at `node.data.pinned` — the platform's documented
// home for cross-cutting per-node keys (`name`, `controlColor`,
// `rackLocked`) — NOT a new top-level field, so the snapshot bus /
// persistence / sync all carry it with zero plumbing.
//
// DETERMINISTIC IDS make the auto-spawn idempotent under CRDT merge: two
// clients racing the ensure both write `pinned-<type>` and the Y.Map
// converges to ONE entry per type — no duplicate-singleton race, unlike
// the random-id TIMELORDE auto-spawn (which needs the elected-deleter
// cleanup pass to mop up).
//
// PURE + framework-free (no Svelte, no Yjs, no $lib imports beyond types)
// so the plan is unit-testable against plain fixtures; the actual Yjs
// transact lives in Canvas.svelte's workflow ensure $effect.

/** Transaction origin for the pinned-trio auto-spawn. NOT in the
 *  UndoManager's trackedOrigins → the ensure is never undoable (Cmd-Z must
 *  not fight the always-on invariant by removing a pinned module). */
export const WORKFLOW_PIN_SPAWN_ORIGIN = 'workflow-pin-spawn';

/** The always-on spawn contract shared by every workflow pinned module:
 *  the module type, its registry domain, and the deterministic node id
 *  every client agrees on. `presence` picks the satisfaction rule the
 *  planner applies (see planPinnedSpawns). */
export interface PinnedSpawnSpec {
  /** Registered module type id. */
  type: string;
  /** Registry domain the type lives in ('audio' | 'meta'). */
  domain: 'audio' | 'meta';
  /** Deterministic node id (`pinned-<type>`) — the CRDT convergence key. */
  id: string;
  /**
   * When is this spec satisfied?
   *  - 'pinned' (default): a node of the type carrying `data.pinned` exists.
   *    A user-spawned canvas instance of the same type does NOT count — the
   *    always-on hidden instance is spawned regardless (mixmstrs & friends
   *    are multi-instance types).
   *  - 'type': ANY node of the type exists, pinned or not. For RACK
   *    SINGLETONS (timelorde, maxInstances=1): an imported patch
   *    loaded into a workflow rack already carries a canvas TIMELORDE, and
   *    spawning a second (hidden) one would give the rack two competing
   *    clocks — the topbar clock surface targets whichever one exists
   *    instead (resolveWorkflowTimelorde in $lib/ui/workflow).
   */
  presence?: 'pinned' | 'type';
}

/**
 * WHICH bottom-dock SURFACE a pinned singleton's hotkey opens.
 *
 *  - 'drawer'   — the P1 pinned M/E/C drawer (DockRail 'bottom'): ONE occupant,
 *    the shipped behavior for MIXMSTRS + ELECTRA CONTROL.
 *  - 'fullView' — a dock FULL-VIEW PANE, exactly like a module's EXPAND pill
 *    (owner directive 2026-07-26: "opening clip player with c is same as
 *    expanding any other module" — so the built-in clip player can sit
 *    SIDE-BY-SIDE 50/50 with a module instead of being mutually exclusive with
 *    it). The pane is backed by the REAL `pinned-clipplayer` NODE, so it rides
 *    the existing dockStore.fullViewNodeIds machinery with zero synthetic-pane
 *    plumbing: same faceplate frame, same per-pane ✕, same LRU third-expand
 *    replacement, same flip-key (Tab) rear-card flip.
 */
export type PinnedSurface = 'drawer' | 'fullView';

/** One pinned singleton spec with a HOTKEY (the M/E/C trio): a spawn spec plus
 *  its toggle key, header label, and which bottom-dock surface it opens. */
export interface PinnedModuleSpec extends PinnedSpawnSpec {
  /** Toggle key (lowercase). */
  key: 'm' | 'e' | 'c';
  /** Drawer header label. */
  label: string;
  /** Which bottom-dock surface `key` toggles (see PinnedSurface). */
  surface: PinnedSurface;
}

/** The workflow trio, in M / E / C order. */
export const WORKFLOW_PINNED_MODULES: readonly PinnedModuleSpec[] = [
  { type: 'mixmstrs', domain: 'audio', id: 'pinned-mixmstrs', key: 'm', label: 'mixmstrs', surface: 'drawer' },
  { type: 'electraControl', domain: 'meta', id: 'pinned-electraControl', key: 'e', label: 'electra control', surface: 'drawer' },
  // C = EXPAND (owner 2026-07-26): the built-in clip player is a first-class
  // dock PANE, not a mutually-exclusive drawer.
  { type: 'clipplayer', domain: 'audio', id: 'pinned-clipplayer', key: 'c', label: 'clipplayer', surface: 'fullView' },
] as const;

/**
 * WORKFLOW MODE P2 — the always-on TOPBAR SURFACE modules. Same pinned
 * mechanism as the trio (deterministic ids, ensure-effect, undeletable,
 * canvas-hidden) but NO bottom drawer: each one's face is a topbar menu
 * ($lib/ui/workflow — ClockSurface / MidiDinSurface / AudioIoSurface).
 *
 *  - timelorde: the clock-icon surface (BPM readout + tempo knob + tap
 *    tempo + patch-out). presence 'type' — a rack singleton; an existing
 *    canvas TIMELORDE (from an import) satisfies the invariant and the
 *    surface drives it instead.
 *  - midiclock: the hidden MIDI-DIN→TIMELORDE bridge. Inert (no MIDI
 *    access) until the DIN surface's assign flow connects it; assigning
 *    wires its clock/midistart/midistop outputs to TIMELORDE by cable —
 *    the SAME path a hand-patched MIDICLOCK card uses.
 *  - audioIn / audioOut: the 1/8"-plug surface's always-on system I/O.
 *    Multi-instance types, so presence 'pinned' — extra canvas instances
 *    are unrelated to the pinned pair.
 */
export const WORKFLOW_PINNED_SURFACES: readonly PinnedSpawnSpec[] = [
  { type: 'timelorde', domain: 'audio', id: 'pinned-timelorde', presence: 'type' },
  { type: 'midiclock', domain: 'audio', id: 'pinned-midiclock', presence: 'pinned' },
  { type: 'audioIn', domain: 'audio', id: 'pinned-audioIn', presence: 'pinned' },
  { type: 'audioOut', domain: 'audio', id: 'pinned-audioOut', presence: 'pinned' },
] as const;

/** Every always-on workflow module the ensure-effect maintains (trio first,
 *  then the P2 surfaces — spawn order is cosmetic; ids are deterministic). */
export const ALL_WORKFLOW_PINNED: readonly PinnedSpawnSpec[] = [
  ...WORKFLOW_PINNED_MODULES,
  ...WORKFLOW_PINNED_SURFACES,
] as const;

/**
 * `s` — opens the rack's SYNESTHESIA as a dock full-view pane (owner
 * 2026-12-19: "make it so S pops our global synesthesia control"). It is not
 * in WORKFLOW_PINNED_MODULES because synesthesia is not pinned; the target is
 * resolved per keystroke by `resolveSynesthesiaHotkeyTarget` (channel-columns).
 */
export const SYNESTHESIA_HOTKEY = 's';

/**
 * `k` — the DEFAULT WIRING KEY: a picture, over the rack, of how a new rack is
 * wired (owner 2026-12-19: "lets have a 'k' hotkey to open "default wiring
 * key""). `t` — the TUTORIAL card (same message: "also 't' for a tutorial
 * that also opens as an overlay"). Neither opens a module, so neither is a
 * pinned spec; both are owned by `ui/workflow/help-overlay.svelte.ts`.
 */
export const WIRING_KEY_HOTKEY = 'k';
export const TUTORIAL_HOTKEY = 't';

/** One line of the topbar's "Global Hotkeys" hint. */
export interface GlobalHotkeyHint {
  key: string;
  label: string;
}

const pinnedKeyFor = (type: string): string => {
  const spec = WORKFLOW_PINNED_MODULES.find((s) => s.type === type);
  if (!spec) throw new Error(`no pinned hotkey for ${type}`);
  return spec.key;
};

/**
 * What the topbar advertises. The first three are the owner's words and order
 * (2026-12-19): "[c] - clip editor [m] - mixer [s] - synesthesia". The KEYS
 * are read from the bindings themselves, so a rebind cannot leave the hint
 * lying. `e` (electra control) is a live hotkey the owner did not list — left
 * off the hint on purpose, not forgotten.
 *
 * ⚠ `k` and `t` ARE LISTED ON A RECOMMENDATION, NOT A RULING. The owner's
 * wording for the hint did not include them. The design page proposed adding
 * them and the owner's reply to that page was "that looks great, keep building"
 * — about the page as a whole, not this line. Dropping the last two entries
 * is the whole undo.
 */
export const GLOBAL_HOTKEY_HINTS: readonly GlobalHotkeyHint[] = [
  { key: pinnedKeyFor('clipplayer'), label: 'clip editor' },
  { key: pinnedKeyFor('mixmstrs'), label: 'mixer' },
  { key: SYNESTHESIA_HOTKEY, label: 'synesthesia' },
  { key: WIRING_KEY_HOTKEY, label: 'wiring key' },
  { key: TUTORIAL_HOTKEY, label: 'tutorial' },
];

/** Lowercase key → pinned spec (the M/E/C drawer toggles). */
export const DRAWER_KEY_TO_PINNED: ReadonlyMap<string, PinnedModuleSpec> = new Map(
  WORKFLOW_PINNED_MODULES.map((s) => [s.key, s]),
);

/** Minimal node shape the planner inspects. */
export interface PinnedNodeLike {
  type: string;
  data?: { pinned?: unknown } | null;
}

/** True when the node carries the pinned flag. */
export function isPinnedNode(node: PinnedNodeLike | null | undefined): boolean {
  return node?.data?.pinned === true;
}

/**
 * Which always-on workflow modules (M/E/C trio + P2 topbar surfaces) are
 * MISSING from `nodes`? Presence is judged per spec:
 *  - 'pinned' (default): a node of the type carrying `data.pinned === true`
 *    exists (the deterministic id is how writers converge, but presence is
 *    judged by type+flag so a hand-migrated doc still satisfies it).
 *  - 'type': any node of the type exists at all (rack singletons — see
 *    the WORKFLOW_PINNED_SURFACES header).
 *
 * Pure predicate — callers re-check `patch.nodes[spec.id]` inside their
 * Yjs transact before writing (belt + braces; the deterministic id makes
 * a double-write converge anyway).
 */
export function planPinnedSpawns(
  nodes: ReadonlyArray<PinnedNodeLike>,
): PinnedSpawnSpec[] {
  const pinnedTypes = new Set<string>();
  const allTypes = new Set<string>();
  for (const n of nodes) {
    allTypes.add(n.type);
    if (isPinnedNode(n)) pinnedTypes.add(n.type);
  }
  return ALL_WORKFLOW_PINNED.filter((s) =>
    s.presence === 'type' ? !allTypes.has(s.type) : !pinnedTypes.has(s.type),
  );
}

// ── IDENTITY REPAIR — the reserved ids against a HOSTILE PEER ──────────────
//
// `planPinnedSpawns` above answers PRESENCE ("is there a mixmstrs?"). Nothing
// answered IDENTITY ("is the thing sitting at `pinned-mixmstrs` still a
// mixmstrs?"), and the live document is writable by every collaborator in the
// rackspace — capped at 4, and anonymous invitees are allowed, so "a peer
// writes garbage into a reserved id" is a real reachable state, not a thought
// experiment.
//
// ⚠ WHY PRESENCE REPAIR WAS NOT ENOUGH — the wedge. Canvas's ensure re-checks
// with `if (patch.nodes[spec.id]) continue`, which tests the ID ONLY. So a peer
// writing `patch.nodes['pinned-mixmstrs'].type = 'scope'` produced a PERMANENT
// stuck state, not a transient one:
//
//   1. `planPinnedSpawns` reports mixmstrs missing (no pinned node of that
//      TYPE exists any more) — forever, on every snapshot.
//   2. The in-transact re-check sees the id OCCUPIED and `continue`s — so the
//      ensure can never write, and never repairs.
//   3. Meanwhile audio/reconciler.ts's `identityChanged`
//      (`prev.type !== cur.type || prev.domain !== cur.domain`) has already
//      read the swap as remove+add and called `engine.removeNode`.
//
// For `pinned-audioIn` / `pinned-audioOut` step 3 tears down the DEVICE
// SESSION. Presence self-heals; a hardware session does not — and here even
// presence did not, because of the wedge. `pinned-mixmstrs` is additionally a
// hard-coded id in graph/channel-columns.ts (MASTER_MIX_ID) and
// control/push2/push-lane.ts, so an off-canon node there silently breaks the
// mixer column model too.
//
// ⚠ NO ELECTED DELETER IS NEEDED, unlike singleton-cleanup.ts. That pass has to
// elect one peer because a DELETE racing a delete is destructive. This is an
// idempotent FIELD WRITE derived from a constant table: every peer computes the
// identical canonical value from the identical converged snapshot and writes it
// to the identical id, so concurrent repairs converge on the same value by
// construction. Steady state plans NOTHING, so `identityChanged` stays false
// and no extra teardown is ever introduced by the repair itself.
//
// ONE teardown + re-add on a hostile write is unavoidable and is not a defect:
// Yjs has no conditional insert (singleton-cleanup.ts:16-18 states this), so
// the garbage exists in the doc for the interval between the peer's write and
// the repair. The guarantee this buys is that the state is TRANSIENT and
// SELF-HEALING rather than permanent — the session comes back, and the id
// stays the one every hard-coded consumer expects.
//
// P1's device slots register in the same table and inherit this for free; that
// is what makes "identityChanged is structurally impossible for a slot id"
// true rather than aspirational.

/** Minimal node shape the identity repair inspects. Wider than
 *  `PinnedNodeLike` because the repair reads `type`/`domain` too. */
export interface PinnedIdentityNodeLike {
  id?: string;
  type?: string;
  domain?: string;
  data?: Record<string, unknown> | null;
}

/** One reserved id whose occupant drifted off-canon, plus the canonical values
 *  to write back. `fields` names WHAT was wrong — it drives the trace line and
 *  lets a test assert the planner detected the specific attack rather than
 *  rewriting everything unconditionally. */
export interface PinnedIdentityRepair {
  /** The reserved node id to repair IN PLACE (never delete + re-add). */
  id: string;
  /** Canonical module type for this reserved id. */
  type: string;
  /** Canonical registry domain for this reserved id. */
  domain: 'audio' | 'meta';
  /** Which canonical fields are currently wrong, in a stable order. */
  fields: ReadonlyArray<'type' | 'domain' | 'pinned'>;
}

/** Every reserved node id the repair defends, for callers that need the set
 *  (e.g. a guard that must not treat a reserved id as ordinary content). */
export const RESERVED_PINNED_IDS: ReadonlySet<string> = new Set(
  ALL_WORKFLOW_PINNED.map((s) => s.id),
);

/**
 * Which reserved ids are occupied by a node whose IDENTITY has drifted?
 *
 * Pure predicate over the snapshot — the caller transacts the writes, mirroring
 * `planPinnedSpawns`' convention. Returns [] in steady state (and for reserved
 * ids that are simply ABSENT: that is `planPinnedSpawns`' job, not this one).
 *
 * Only the three canonical fields are judged. `params`, `position`,
 * `data.name`, `data.workflowDefaultWired` and every other per-node key are
 * DELIBERATELY not canonicalised — they are legitimate user state, and a repair
 * that flattened them would be a hardening that breaks legitimate use.
 *
 * ── ⚠ THE `pinned` LEG IS SCOPED TO presence:'pinned' SPECS ────────────────
 * `type`/`domain` are canonicalised for EVERY reserved id: they are the two
 * fields `identityChanged` reads (audio/reconciler.ts), so they ARE the
 * device-session defence, and both session holders (`pinned-audioIn`,
 * `pinned-audioOut`) are presence:'pinned' and keep the full guard.
 *
 * `data.pinned` is NOT canonicalised for a presence:'type' spec, because there
 * an UN-PINNED occupant is legitimate BY THE SPEC'S OWN DEFINITION —
 * presence:'type' means "any node of this type satisfies the invariant, pinned
 * or not". `pinned-timelorde` is the only one today, and an un-pinned canvas
 * TIMELORDE is exactly what a rack IMPORTED FROM A SAVED PATCH has: the
 * presence:'type' rule spawns no pinned instance when a canvas one already
 * exists. Re-pinning it flips `isCanvasHiddenNode`, so a node the player can
 * see and drag silently vanishes from the canvas — a hardening that breaks
 * legitimate use, which is the one thing this repair must never do. (Caught by
 * vrt `face-timelorde-compact`, whose subject IS that adopted un-pinned node.)
 *
 * ⚠ AND THE NARROWING COSTS NOTHING IN TEARDOWN TERMS. `identityChanged`
 * compares `type` and `domain` ONLY, so a `pinned` drift never reaches
 * `engine.removeNode` and never touches a device session. What the `pinned` leg
 * closes is the SECOND-ORDER exposure — `isPinnedNode` gates Clear/Backspace,
 * so an un-pinned node becomes deletable by a later user action — and that is
 * still closed everywhere it is coherent to close it. Both claims are proved
 * against the real reconciler in workflow-pins-ydoc.test.ts, not asserted here.
 */
export function planPinnedIdentityRepairs(
  nodes: ReadonlyArray<PinnedIdentityNodeLike | null | undefined>,
): PinnedIdentityRepair[] {
  const byId = new Map<string, PinnedIdentityNodeLike>();
  for (const n of nodes) {
    if (n && typeof n.id === 'string') byId.set(n.id, n);
  }
  const out: PinnedIdentityRepair[] = [];
  for (const spec of ALL_WORKFLOW_PINNED) {
    const node = byId.get(spec.id);
    if (!node) continue; // absent → planPinnedSpawns owns it
    const fields: Array<'type' | 'domain' | 'pinned'> = [];
    if (node.type !== spec.type) fields.push('type');
    if (node.domain !== spec.domain) fields.push('domain');
    // See the header: a presence:'type' spec is SATISFIED by an unpinned node,
    // so un-pinning one is a legitimate player-reachable state, not an attack.
    if (spec.presence !== 'type' && node.data?.pinned !== true) fields.push('pinned');
    if (fields.length > 0) out.push({ id: spec.id, type: spec.type, domain: spec.domain, fields });
  }
  return out;
}

// ---------------- Default wiring: MIXMSTRS master → AUDIO OUT ----------------
//
// Owner directive: "the audio out in the rack should be default wired to the
// master L/R outs from the in rack mixmstrs in workflow mode." The pinned
// MIXMSTRS is the rack's master bus and the pinned AUDIO OUT is the terminal
// sink, so a fresh workflow rack should make sound the moment anything feeds
// the mixer — no hidden hand-patch required.
//
// SEED, not invariant: unlike the node ensure (which self-heals forever),
// these edges are a ONE-SHOT default. The first time both pinned endpoints
// exist we write the wires and stamp `data.workflowDefaultWired: true` on the
// pinned AUDIO OUT (node.data is the documented home for cross-cutting
// per-node keys — `pinned`, `name`, `controlColor`). Once the latch is set the
// planner never re-plans, so a USER deleting the cable is respected — the
// ensure never fights intent. A wholesale node replacement (quickload /
// performance load) either carries the saved latch (respected) or spawns
// fresh pins without it (wires re-seed) — matching the node ensure's
// self-healing story.
//
// DETERMINISTIC edge ids use the platform's edge-id convention
// (`e-<src>-<srcPort>-<dst>-<dstPort>`, the same template handleConnect
// writes), so two clients racing the seed converge on ONE Y.Map entry per
// wire — CRDT-safe exactly like the `pinned-<type>` node ids.

/** The `node.data` latch key on the pinned AUDIO OUT: "the default wires were
 *  seeded once — never re-fight the user over them". */
export const WORKFLOW_DEFAULT_WIRE_LATCH = 'workflowDefaultWired';

/** One default wire (a full Edge-shaped record; ids deterministic). */
export interface WorkflowDefaultWire {
  id: string;
  source: { nodeId: string; portId: string };
  target: { nodeId: string; portId: string };
  sourceType: 'audio';
  targetType: 'audio';
}

/** Pinned MIXMSTRS master L/R → pinned AUDIO OUT L/R. Port ids are pinned by
 *  the defs (mixmstrs.ts outputs / audio-out.ts inputs) + the unit contract. */
export const WORKFLOW_DEFAULT_WIRES: readonly WorkflowDefaultWire[] = [
  {
    id: 'e-pinned-mixmstrs-masterL-pinned-audioOut-L',
    source: { nodeId: 'pinned-mixmstrs', portId: 'masterL' },
    target: { nodeId: 'pinned-audioOut', portId: 'L' },
    sourceType: 'audio',
    targetType: 'audio',
  },
  {
    id: 'e-pinned-mixmstrs-masterR-pinned-audioOut-R',
    source: { nodeId: 'pinned-mixmstrs', portId: 'masterR' },
    target: { nodeId: 'pinned-audioOut', portId: 'R' },
    sourceType: 'audio',
    targetType: 'audio',
  },
] as const;

/** Minimal node shape the wire planner inspects (id + the data latch). */
export interface DefaultWireNodeLike {
  id: string;
  data?: Record<string, unknown> | null;
}

/** Minimal edge shape the wire planner inspects (target occupancy). */
export interface DefaultWireEdgeLike {
  target: { nodeId: string; portId: string };
}

export interface DefaultWirePlan {
  /** Wires to write — the default pairs whose target input is currently
   *  UNOCCUPIED (an input takes one cable; a user's own patch into AUDIO OUT
   *  is never replaced). May be empty even when `latch` is true. */
  wires: WorkflowDefaultWire[];
  /** True when the one-shot latch must be WRITTEN this pass (both pinned
   *  endpoints exist and the latch isn't set yet). False = nothing to do —
   *  either an endpoint is still missing (re-plan next snapshot) or the seed
   *  already ran (never re-fight a user delete). */
  latch: boolean;
}

/**
 * Plan the workflow default wires. Pure predicate over the snapshot — the
 * caller transacts the writes (and re-checks inside the transact, mirroring
 * planPinnedSpawns' belt-and-braces convention).
 */
export function planDefaultWires(
  nodes: ReadonlyArray<DefaultWireNodeLike>,
  edges: ReadonlyArray<DefaultWireEdgeLike | null | undefined>,
): DefaultWirePlan {
  const none: DefaultWirePlan = { wires: [], latch: false };
  const src = nodes.find((n) => n.id === 'pinned-mixmstrs');
  const dst = nodes.find((n) => n.id === 'pinned-audioOut');
  if (!src || !dst) return none; // endpoints still spawning — replan later
  if (dst.data?.[WORKFLOW_DEFAULT_WIRE_LATCH] === true) return none; // seeded once already
  const occupied = new Set<string>();
  for (const e of edges) {
    if (e) occupied.add(`${e.target.nodeId}:${e.target.portId}`);
  }
  return {
    wires: WORKFLOW_DEFAULT_WIRES.filter(
      (w) => !occupied.has(`${w.target.nodeId}:${w.target.portId}`),
    ),
    latch: true,
  };
}

/** Minimal event-target shape for the typing guard (structural, so unit
 *  tests need no DOM). Matches HTMLElement's relevant surface. */
export interface TypingTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
}

/**
 * True when a keydown landed in a text-entry context — an <input>,
 * <textarea>, <select> or contenteditable — where the M/E/C drawer keys
 * (and every other single-letter shortcut) must stay INERT so typing
 * "mec" into a module-name box doesn't strobe three drawers.
 */
export function isTypingTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const t = target as TypingTargetLike;
  const tag = typeof t.tagName === 'string' ? t.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return t.isContentEditable === true;
}

// ── THE RACK-FLIP SHORTCUT ────────────────────────────────────────────────
// BARE TAB, by owner ruling (#1629, 2026-08-14): "this app is not intended to
// be keyboard navigable by visually disabled users, and tab flipping is a
// critical feature." #1599 briefly moved the flip to `f` to restore native
// focus traversal (#1508); that trade was reversed — the flip gesture's
// muscle-memory outranks Tab's browser role here, so Tab is CONSUMED by the
// flip everywhere outside a typing target. Shift-Tab is left native.
//
// Do not re-litigate this toward a letter key or native traversal without an
// explicit owner decision — this constant is the single definition both flip
// owners (canvas rear view + dock full-view panes) read, and the unit test
// beside this file re-derives the collision check against
// DRAWER_KEY_TO_PINNED + the viewport-nav keys so a future binding claiming
// the flip key reddens instead of silently double-binding.

/** The rack-flip / dock-flip shortcut key (KeyboardEvent.key). Bare — no modifiers. */
export const RACK_FLIP_KEY = 'Tab';

/** Minimal keyboard-event shape for the flip predicate (structural, so unit
 *  tests need no DOM). Matches KeyboardEvent's relevant surface. */
export interface FlipKeyEventLike {
  key?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

/**
 * True when a keydown is the bare rack-flip shortcut.
 *
 * ONE definition, imported by BOTH Tab owners (the canvas-wide `rearView`
 * flip and the dock full-view pane flip) so the two can never drift onto
 * different keys — the same "a range comes from one place" rule the repo
 * applies to a def and its card.
 *
 * Every modifier combination is rejected: Shift-Tab stays native traversal
 * (the one keyboard path deliberately kept), and Cmd/Ctrl/Alt-Tab belong to
 * the OS. The caller is still responsible for the `isTypingTarget` guard, so
 * Tab inside an input/textarea/select/contenteditable behaves natively.
 */
export function isRackFlipKey(e: FlipKeyEventLike): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  return typeof e.key === 'string' && e.key.toLowerCase() === RACK_FLIP_KEY.toLowerCase();
}

// ── WHO OWNS THE FLIP KEY ────────────────────────────────────────────────
// `isRackFlipKey` says WHICH key. This says WHO ACTS, and it exists because
// the previous answer was a hand-maintained complement pair.
//
// THE BUG THIS PREVENTS (already had once, fixed by hand in 7e21befe2): both
// flip owners are plain non-capture `window` keydown listeners, so
// `preventDefault` in one does NOT stop the other. One keystroke toggled BOTH
// `dockStore.fullViewFlipped` AND the canvas `rearView`; the two states then
// PHASE-DIVERGED — flip in the dock, close it, press the flip key on the
// canvas, and the canvas came up already inverted, so the key looked dead.
// The fix was ownership by OCCUPANCY rather than by listener order (ordering
// is not controllable between two window listeners, which is why
// stopImmediatePropagation was explicitly rejected).
//
// ⚠ WHAT WAS STILL WRONG WITH THAT FIX. It was written as two guards that
// hard-code each other:
//
//     dock:   if (dockStore.fullViewNodeIds.length > 0)   // Canvas.svelte:1604
//     canvas: return dockStore.fullViewNodeIds.length === 0; // Canvas.svelte:8065
//
// A literal complement pair. Correct for two owners, and silently wrong the
// moment there is a third: the new surface must be added to EVERY existing
// guard, and NOTHING FAILS LOUDLY IF YOU FORGET — the symptom is the same
// phase divergence, re-introduced. The hazard is not that anyone was careless;
// it is that the construct requires N-1 edits in N places to add one thing.
//
// So arbitration is inverted: each owner's guard now names ONLY ITSELF
// (`flipKeyOwner() === 'canvas'`), and precedence lives in one ordered list.
// Adding a surface is ONE entry here plus ONE registration at that surface.
// No existing guard changes, so there is no edit anyone can forget.

/**
 * Every surface that can claim the flip key, INNERMOST FIRST.
 *
 * The order IS the precedence rule, and the rule is occupancy: the innermost
 * OCCUPIED surface owns the key. That is the same principle the two shipped
 * owners already used — this only writes it down once instead of twice as a
 * complement.
 *
 * `canvas` is last and is the floor: the canvas is always present, so it owns
 * the key whenever nothing more specific is occupied.
 */
export const FLIP_KEY_CLAIMANTS = ['drop-modal', 'dock-full-view', 'canvas'] as const;
export type FlipKeyClaimant = (typeof FLIP_KEY_CLAIMANTS)[number];

/** Module-level because the claimants are genuinely global surfaces — the same
 *  scope the two `window` listeners already share. */
const flipKeyOccupancy = new Map<FlipKeyClaimant, () => boolean>();

/**
 * Declare how to tell whether `who` is currently occupied, and get a
 * deregistration function back.
 *
 * The predicate is read at keystroke time, never cached, so a claimant may
 * register once on mount and let its own reactive state answer.
 *
 * ⚠ Deregister on unmount. A claimant that stays registered while gone is the
 * phase-divergence bug wearing a different hat — the innermost owner would
 * swallow the key for a surface nobody can see. (The dock carries the matching
 * invariant on its own state: `fullViewFlipped` self-resets to false when
 * `fullView` empties, dock-store.svelte.ts:263.)
 */
export function setFlipKeyOccupancy(who: FlipKeyClaimant, isOccupied: () => boolean): () => void {
  flipKeyOccupancy.set(who, isOccupied);
  return () => {
    // Only clear if still ours — a remount that re-registered before the old
    // teardown ran must not be un-registered by the stale closure.
    if (flipKeyOccupancy.get(who) === isOccupied) flipKeyOccupancy.delete(who);
  };
}

/**
 * The innermost occupied claimant. Never null — `canvas` is the floor.
 *
 * Call it from a guard that names only itself:
 *     if (!isRackFlipKey(e) || isTypingTarget(e.target)) return;
 *     if (flipKeyOwner() !== 'canvas') return;
 */
export function flipKeyOwner(): FlipKeyClaimant {
  for (const who of FLIP_KEY_CLAIMANTS) {
    if (who === 'canvas') break;
    const occupied = flipKeyOccupancy.get(who);
    if (occupied?.()) return who;
  }
  return 'canvas';
}

/** Test seam — drops every registration. Never called by app code. */
export function __resetFlipKeyOccupancy(): void {
  flipKeyOccupancy.clear();
}

// DOCKING P2.5a — the pure per-node dock-entry model. A docked module NEVER leaves
// patch.nodes/edges; an entry here is a purely LOCAL projection: which
// zone the card renders in, its slot order, its independent scale, and the
// canvas position undock returns it to.
//
// Everything in this file is framework-free and unit-tested against plain
// values; the reactive wrapper lives in dock-store.svelte.ts.
//
// TOMBSTONE GC (the verifier correction): entries whose nodeId is absent
// from the snapshot are RETIRED, not deleted — quicksave slot switches
// reload a different patch into the same rackspace, and naive pruning
// would wipe dock state on every slot round-trip. A retired entry REVIVES
// when its id reappears (same ids on quickload); it hard-drops only after
// TOMBSTONE_MAX_ABSENT_SWEEPS snapshot commits spent absent, when the
// tombstone map overflows TOMBSTONE_CAP (oldest first), or when the LOCAL
// user explicitly deletes the node (noteExplicitDelete in the store).

import type { DockZone } from './dock';

/** One docked module's local projection. */
export interface DockEntry {
  zone: DockZone;
  /** Slot order within the zone (ascending; append = max+1). */
  order: number;
  /** Independent content scale (ZOOM_STEPS member; default 1). */
  scale: number;
  /** Canvas position captured at dock time — undock returns the node here
   *  through the existing layouts/node.position split. */
  restorePosition: { x: number; y: number };
}

/** A retired entry awaiting revive (nodeId absent from the snapshot). */
export interface DockTombstone {
  entry: DockEntry;
  /** How many GC sweeps (≈ snapshot commits) the id has been absent. */
  absentSweeps: number;
}

/** Serializable dock state for one rackspace (localStorage payload). */
export interface DockPersistedState {
  entries: Record<string, DockEntry>;
  tombstones: Record<string, DockTombstone>;
  /** Per-zone rail cross-axis size (px) where user-resized. */
  railSize: Partial<Record<DockZone, number>>;
  /** Per-zone collapsed flag (snap-to-collapse grabbers). */
  railCollapsed: Partial<Record<DockZone, boolean>>;
  /** Per-node PANE zoom — only nodes whose pane is NOT at 100% have a key.
   *  Added after the v2 payload shipped, so it is OPTIONAL ON READ: a payload
   *  written before it parses to `{}` (see parsePersistedDockState). */
  paneScales: Record<string, DockPaneScale>;
}

/**
 * One pane's remembered zoom (owner ruling 2026-12-21: "a pane remembers its
 * zoom per module, per rack, on this computer only").
 *
 * A pane is NOT a dock entry — opening one never swaps the lane tile for a
 * stub — so its zoom cannot ride on `DockEntry.scale`. It is keyed by node id
 * beside the entries instead, in the same per-rackspace payload, and is
 * garbage-collected by the same absent-sweeps clock the tombstones use so a
 * deleted node cannot leave a key behind forever.
 */
export interface DockPaneScale {
  /** A ZOOM_STEPS member, never DEFAULT_ENTRY_SCALE (100% is "no key"). */
  scale: number;
  /** How many GC sweeps the node id has been absent from the snapshot. */
  absentSweeps: number;
}

/** localStorage key prefix — bump the suffix on breaking shape changes. */
export const DOCK_STORAGE_PREFIX = 'pt.dock.v2:';

/** Hard-drop a tombstone after this many sweeps spent absent. Generous on
 *  purpose: a quicksave slot round-trip is a handful of commits; hundreds
 *  of commits with the id absent means the node is genuinely gone. */
export const TOMBSTONE_MAX_ABSENT_SWEEPS = 400;

/** Max retired entries kept per rackspace (oldest-absent dropped first). */
export const TOMBSTONE_CAP = 64;

// ---------------- Independent zoom (discrete steps) ----------------

/** The discrete dock-card scales: 50–150% in 25% steps (owner-approved
 *  P2.5a band; NOT the free-pinch continuum — see "What NOT to build"). */
export const ZOOM_STEPS: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5];
export const ZOOM_MIN = ZOOM_STEPS[0];
export const ZOOM_MAX = ZOOM_STEPS[ZOOM_STEPS.length - 1];
export const DEFAULT_ENTRY_SCALE = 1;

/** Clamp an arbitrary scale onto the discrete step ladder (nearest step). */
export function clampScaleToStep(scale: number): number {
  if (!Number.isFinite(scale)) return DEFAULT_ENTRY_SCALE;
  let best = ZOOM_STEPS[0];
  for (const s of ZOOM_STEPS) {
    if (Math.abs(s - scale) < Math.abs(best - scale)) best = s;
  }
  return best;
}

/** Step a scale up (+1) / down (−1) the ladder; clamps at the ends. */
export function stepScale(scale: number, direction: 1 | -1): number {
  const cur = clampScaleToStep(scale);
  const i = ZOOM_STEPS.indexOf(cur);
  const next = Math.min(ZOOM_STEPS.length - 1, Math.max(0, i + direction));
  return ZOOM_STEPS[next];
}

// ---------------- GC sweep (pure) ----------------

export interface SweepResult {
  entries: Record<string, DockEntry>;
  tombstones: Record<string, DockTombstone>;
  /** nodeIds revived from tombstones this sweep (entry restored). */
  revived: string[];
  /** True when anything changed (persist + re-render only when so). */
  changed: boolean;
}

/**
 * One GC sweep against the live snapshot:
 *  - docked id absent            → retire to tombstone (absentSweeps=0)
 *  - tombstoned id present again → revive (entry restored verbatim)
 *  - tombstoned id still absent  → age; hard-drop past
 *    TOMBSTONE_MAX_ABSENT_SWEEPS or beyond TOMBSTONE_CAP (oldest first).
 *
 * ⚠ A THIRD ARM IS GONE: `groupedIds` used to EVICT (hard-drop, caller toasts)
 * any docked id a peer had folded into a COLLAPSED GROUP, because such a node
 * had no canvas presence left to stub. The GROUP! module is deleted, so nothing
 * can produce that state and the parameter had no possible non-empty value.
 * Removed rather than left as a permanently-empty set — a control over a
 * population that reaches zero stops controlling anything, and leaving it would
 * read as live behaviour to the next reader.
 *
 * Pure: returns fresh maps (inputs untouched) + what changed.
 */
export function sweepDockState(
  entries: Readonly<Record<string, DockEntry>>,
  tombstones: Readonly<Record<string, DockTombstone>>,
  liveIds: ReadonlySet<string>,
): SweepResult {
  const nextEntries: Record<string, DockEntry> = {};
  const nextTombstones: Record<string, DockTombstone> = {};
  const revived: string[] = [];
  let changed = false;

  for (const [id, entry] of Object.entries(entries)) {
    if (!liveIds.has(id)) {
      nextTombstones[id] = { entry, absentSweeps: 0 };
      changed = true;
      continue;
    }
    nextEntries[id] = entry;
  }

  for (const [id, tomb] of Object.entries(tombstones)) {
    if (nextEntries[id] || nextTombstones[id]) continue; // freshly written above wins
    if (liveIds.has(id)) {
      // REVIVE: the id reappeared (quickload round-trip) — restore as-is.
      nextEntries[id] = tomb.entry;
      revived.push(id);
      changed = true;
      continue;
    }
    const aged = { entry: tomb.entry, absentSweeps: tomb.absentSweeps + 1 };
    if (aged.absentSweeps > TOMBSTONE_MAX_ABSENT_SWEEPS) {
      changed = true; // hard-drop by age
      continue;
    }
    nextTombstones[id] = aged;
    changed = true; // aging counts as a change (persisted counter)
  }

  // Cap: drop the oldest-absent tombstones beyond TOMBSTONE_CAP.
  const tombIds = Object.keys(nextTombstones);
  if (tombIds.length > TOMBSTONE_CAP) {
    const keep = tombIds
      .sort((a, b) => nextTombstones[a].absentSweeps - nextTombstones[b].absentSweeps)
      .slice(0, TOMBSTONE_CAP);
    const kept: Record<string, DockTombstone> = {};
    for (const id of keep) kept[id] = nextTombstones[id];
    changed = true;
    return { entries: nextEntries, tombstones: kept, revived, changed };
  }

  return { entries: nextEntries, tombstones: nextTombstones, revived, changed };
}

// ---------------- Pane zoom GC (pure) ----------------

/** Max pane-zoom keys kept for ids that are ABSENT from the snapshot
 *  (oldest-absent dropped first). Live ids are never capped: a key for a node
 *  that is on screen is a setting the player can see and reset. */
export const PANE_SCALE_ABSENT_CAP = TOMBSTONE_CAP;

/**
 * One GC sweep of the pane-zoom map against the live snapshot. The same clock
 * as `sweepDockState`, for the same reason: a quickload swaps a different
 * patch into the rackspace and back, so an absent id is RETIRED (aged), not
 * dropped — its zoom is still there when the node comes back. It hard-drops
 * after TOMBSTONE_MAX_ABSENT_SWEEPS sweeps spent absent, or past
 * PANE_SCALE_ABSENT_CAP absent keys (oldest first).
 *
 * Pure: returns a fresh map and whether anything changed.
 */
export function sweepPaneScales(
  paneScales: Readonly<Record<string, DockPaneScale>>,
  liveIds: ReadonlySet<string>,
): { paneScales: Record<string, DockPaneScale>; changed: boolean } {
  const next: Record<string, DockPaneScale> = {};
  const absent: string[] = [];
  let changed = false;
  for (const [id, ps] of Object.entries(paneScales)) {
    if (liveIds.has(id)) {
      if (ps.absentSweeps !== 0) changed = true;
      next[id] = ps.absentSweeps === 0 ? ps : { scale: ps.scale, absentSweeps: 0 };
      continue;
    }
    changed = true; // aging (or dropping) is a persisted change
    const aged = ps.absentSweeps + 1;
    if (aged > TOMBSTONE_MAX_ABSENT_SWEEPS) continue; // hard-drop by age
    next[id] = { scale: ps.scale, absentSweeps: aged };
    absent.push(id);
  }
  if (absent.length > PANE_SCALE_ABSENT_CAP) {
    absent.sort((a, b) => next[a]!.absentSweeps - next[b]!.absentSweeps);
    for (const id of absent.slice(PANE_SCALE_ABSENT_CAP)) delete next[id];
  }
  return { paneScales: next, changed };
}

// ---------------- Persistence (guarded parse) ----------------

/** Parse a persisted payload; ANY malformed shape → clean empty state
 *  (never throw on a stale/corrupt localStorage blob). */
export function parsePersistedDockState(raw: string | null): DockPersistedState {
  const empty: DockPersistedState = {
    entries: {},
    tombstones: {},
    railSize: {},
    railCollapsed: {},
    paneScales: {},
  };
  if (!raw) return empty;
  try {
    const p = JSON.parse(raw) as Partial<DockPersistedState> | null;
    if (!p || typeof p !== 'object') return empty;
    const entries: Record<string, DockEntry> = {};
    for (const [id, e] of Object.entries(p.entries ?? {})) {
      if (!e || typeof e !== 'object') continue;
      const zone = (e as DockEntry).zone;
      if (zone !== 'top' && zone !== 'left' && zone !== 'bottom') continue;
      const rp = (e as DockEntry).restorePosition;
      entries[id] = {
        zone,
        order: Number.isFinite((e as DockEntry).order) ? (e as DockEntry).order : 0,
        scale: clampScaleToStep((e as DockEntry).scale),
        restorePosition:
          rp && Number.isFinite(rp.x) && Number.isFinite(rp.y) ? { x: rp.x, y: rp.y } : { x: 24, y: 24 },
      };
    }
    const tombstones: Record<string, DockTombstone> = {};
    for (const [id, t] of Object.entries(p.tombstones ?? {})) {
      const te = (t as DockTombstone | null)?.entry;
      if (!te) continue;
      const zone = te.zone;
      if (zone !== 'top' && zone !== 'left' && zone !== 'bottom') continue;
      tombstones[id] = {
        entry: {
          zone,
          order: Number.isFinite(te.order) ? te.order : 0,
          scale: clampScaleToStep(te.scale),
          restorePosition:
            te.restorePosition &&
            Number.isFinite(te.restorePosition.x) &&
            Number.isFinite(te.restorePosition.y)
              ? { x: te.restorePosition.x, y: te.restorePosition.y }
              : { x: 24, y: 24 },
        },
        absentSweeps: Number.isFinite((t as DockTombstone).absentSweeps)
          ? (t as DockTombstone).absentSweeps
          : 0,
      };
    }
    // PANE ZOOM — optional on read. A payload written before the field
    // existed has no `paneScales` at all and must still parse (it does: the
    // `?? {}` below), and a malformed member is skipped rather than poisoning
    // the whole payload. 100% is "no key", so a stored default is dropped too.
    const paneScales: Record<string, DockPaneScale> = {};
    const rawPane = (p as { paneScales?: unknown }).paneScales;
    if (rawPane && typeof rawPane === 'object') {
      for (const [id, v] of Object.entries(rawPane as Record<string, unknown>)) {
        if (!v || typeof v !== 'object') continue;
        const rawScale = (v as DockPaneScale).scale;
        if (!Number.isFinite(rawScale)) continue;
        const scale = clampScaleToStep(rawScale);
        if (scale === DEFAULT_ENTRY_SCALE) continue;
        const absent = (v as DockPaneScale).absentSweeps;
        paneScales[id] = {
          scale,
          absentSweeps: Number.isFinite(absent) && absent > 0 ? Math.floor(absent) : 0,
        };
      }
    }
    return {
      entries,
      tombstones,
      railSize: typeof p.railSize === 'object' && p.railSize ? p.railSize : {},
      railCollapsed: typeof p.railCollapsed === 'object' && p.railCollapsed ? p.railCollapsed : {},
      paneScales,
    };
  } catch {
    return empty;
  }
}

// ---------------- DRAWER HEIGHT (#1767) ----------------
//
// Owner request: *"our drawer needs a control to be able to be resized … so
// that i can make it taller or more narrow depending on how much i need to see.
// should be a single control in the top right of the drawer which impacts the
// vertical space that all open modules get."*
//
// ── WHAT THIS IS AND IS NOT ────────────────────────────────────────────────
//
// It is a LADDER over the SAME `railSize('bottom')` the drag-grabber already
// writes — one stored quantity, so the button and the drag can never disagree
// about how tall the drawer is. The button is the discoverable, repeatable,
// one-click form of a gesture that until now existed only as a 7 px hit-area on
// the drawer's top edge.
//
// ⚠ IT IS DELIBERATELY NOT A NEW PERSISTED FIELD. `railSize` is already stored
// per-rackspace in `pt.dock.v2:<rackKey>` (localStorage) and already restored on
// bind, so the owner's "persist it" requirement is met by USING it rather than
// by inventing a second source of truth that would then need reconciling with
// the grabber's.
//
// ⚠ AND IT IS DELIBERATELY NOT ON THE Y.DOC — which the issue asks to be
// argued rather than defaulted. How tall MY drawer is is a property of MY
// screen and MY attention, not of the rack: syncing it would let a rack-mate on
// a 4K monitor shove a laptop user's drawer over half their canvas, and the
// dock's occupancy/zoom/collapse state is already local for exactly that
// reason (`dock-store.svelte.ts` — transient, cleared on rackspace bind). A
// local view preference that survives reload is the strongest form that does
// not reach into someone else's window.
//
// ── THE STEPS ARE FRACTIONS, NOT PIXELS ────────────────────────────────────
//
// The drawer's ceiling is a viewport-relative CSS rule (`.dock-rail-bottom`
// `max-height: min(48vh, 620px)`), so a pixel ladder would mean something
// different on every screen — 300 px is "half the drawer" on a laptop and "a
// sliver" on a 4K panel. The ladder is therefore fractions OF THE AVAILABLE
// CEILING, resolved against the live viewport at click time.
//
// ⚠ THE FLOOR CLEARS THE SNAP THRESHOLD. `DockRail`'s grabber collapses the
// rail below `SNAP_COLLAPSE_PX` (80). A ladder step under that would mean the
// button could put the drawer into a state the button cannot get it out of, so
// `drawerHeightPx` clamps to a floor above it. That clamp IS the "functional
// parity at every reachable size" requirement: every step the control can reach
// still shows the card header (and therefore this control), and the cards area
// scrolls for the rest.

/** Named drawer heights, as fractions of the drawer's CSS ceiling. */
export const DRAWER_HEIGHT_STEPS: readonly { id: string; frac: number }[] = [
  { id: 'S', frac: 0.34 },
  { id: 'M', frac: 0.58 },
  { id: 'L', frac: 0.8 },
  { id: 'XL', frac: 1 },
];

/** The smallest drawer the ladder may produce (px). Above `DockRail`'s
 *  `SNAP_COLLAPSE_PX` so a step can never land in the collapsed state. */
export const DRAWER_HEIGHT_MIN_PX = 120;

/** The drawer's CSS ceiling for a viewport height — mirrors
 *  `.dock-rail-bottom { max-height: min(48vh, 620px) }`. One number, so the
 *  ladder cannot resolve against a ceiling the stylesheet disagrees with. */
export function drawerCeilingPx(viewportH: number): number {
  return Math.min(0.48 * viewportH, 620);
}

/** Resolve a ladder step to pixels for a viewport, clamped to the floor. */
export function drawerHeightPx(stepId: string, viewportH: number): number {
  const step = DRAWER_HEIGHT_STEPS.find((s) => s.id === stepId) ?? DRAWER_HEIGHT_STEPS[0]!;
  return Math.max(DRAWER_HEIGHT_MIN_PX, Math.round(step.frac * drawerCeilingPx(viewportH)));
}

/**
 * Which step best describes a CURRENT height — so the button reads the drawer
 * rather than a remembered index, and a drag on the grabber leaves the label
 * telling the truth. Nearest by resolved pixels.
 */
export function drawerStepFor(currentPx: number | null, viewportH: number): string {
  const target = currentPx ?? drawerCeilingPx(viewportH);
  let best = DRAWER_HEIGHT_STEPS[0]!;
  let bestD = Infinity;
  for (const s of DRAWER_HEIGHT_STEPS) {
    const d = Math.abs(drawerHeightPx(s.id, viewportH) - target);
    if (d < bestD) { bestD = d; best = s; }
  }
  return best.id;
}

/** The NEXT step in the cycle after the one describing `currentPx`. Wraps, so
 *  one control reaches every size — the owner asked for ONE control. */
export function nextDrawerStep(currentPx: number | null, viewportH: number): string {
  const cur = drawerStepFor(currentPx, viewportH);
  const i = DRAWER_HEIGHT_STEPS.findIndex((s) => s.id === cur);
  return DRAWER_HEIGHT_STEPS[(i + 1) % DRAWER_HEIGHT_STEPS.length]!.id;
}

// ---------------- PANE DOCK HEIGHT (owner ruling 2026-12-21) ----------------
//
// The same S/M/L/XL button, on the pane dock: ONE control for every open pane,
// top right. It reads and writes the SAME stored quantity as the rail's button
// (`railSize('bottom')`), so there is still one number and one ladder.
//
// What differs is only the ceiling the fraction is taken of. A pane has always
// been allowed to be taller than the rail (`.dock-faceplate`
// `max-height: min(60vh, 680px)` against the rail's `min(48vh, 620px)`), and
// resolving the pane's step against the RAIL's ceiling would have made XL —
// the default — shorter than every pane was before the button existed.
//
// ⚠ A STEP IS A CEILING, NOT A HEIGHT. A pane shorter than the chosen step
// keeps its own height; a taller one stops at the step and scrolls inside
// itself. Padding a three-knob pane out to "L" would be exactly the blank
// plate the compact-by-default ruling removed.

/** The pane's CSS ceiling for a viewport height — mirrors `.dock-faceplate`
 *  `max-height: min(60vh, 680px)`. */
export function paneCeilingPx(viewportH: number): number {
  return Math.min(0.6 * viewportH, 680);
}

/** The pane max-height (px) for a ladder step, clamped to the same floor as
 *  the rail so the title bar — and its close button — always shows. */
export function paneMaxHeightPx(stepId: string, viewportH: number): number {
  const step = DRAWER_HEIGHT_STEPS.find((s) => s.id === stepId) ?? DRAWER_HEIGHT_STEPS[0]!;
  return Math.max(DRAWER_HEIGHT_MIN_PX, Math.round(step.frac * paneCeilingPx(viewportH)));
}

/** True for the step that IS the stylesheet's own ceiling. The pane dock sets
 *  no inline limit for it, so the default state is the plain CSS rule and not
 *  a rounded copy of it. */
export function isFullDrawerStep(stepId: string): boolean {
  return stepId === DRAWER_HEIGHT_STEPS[DRAWER_HEIGHT_STEPS.length - 1]!.id;
}

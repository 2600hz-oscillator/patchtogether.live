// DOCKING — the LOCAL, reactive dock state (model: ./dock.ts + ./dock-entries.ts).
//
// One module-scope singleton, like skinStore. Two layers of state:
//
//  1. PANE OCCUPANCY (transient, per tab): which modules have their full
//     faceplate open in the bottom dock, in open order. Never persisted — a
//     reload starts with the dock closed.
//
//  2. PERSISTED PER RACKSPACE, in localStorage as `pt.dock.v2:${rackspaceKey}`
//     (Canvas binds the key on mount):
//       · DOCK ENTRIES — {zone, order, scale, restorePosition} per node the
//         player parked in a rail, plus the TOMBSTONES of retired entries;
//       · rail sizes / collapsed flags (the bottom size is also the pane
//         dock's S/M/L/XL height step);
//       · PANE ZOOM — the scale of each pane that is not at 100%.
//     GC runs through sweepDockState / sweepPaneScales (dock-entries.ts):
//     absent ids RETIRE and REVIVE on reappearance, so quicksave slot
//     round-trips never wipe dock state (the verifier's naive-prune correction).
//
// Dock state NEVER enters the Y.Doc (transient-state doctrine / the TOYBOX
// write-storm lesson): membership, zone, order, scale, pane zoom, rail sizes
// are all per-user view furniture. The only synced writes docking makes are
// the position write-backs in Canvas (through the EXISTING layouts/
// node.position split).
//
// ── THERE IS NO PINNED DRAWER ANY MORE (owner request 2026-12-21) ──────────
// The mixer (`m`) and Electra Control (`e`) used to open in a second kind of
// bottom occupant — a tray that could not share the dock with a pane, so the
// two were mutually exclusive and every entry point had to hand off between
// them. They are panes now, opened through the same `toggleFullView` seam as
// the clip player's `c` and every module's Expand pill. The tray's occupancy
// state (`#docked`, `toggle`, `close`, `closeAll`, `dockedNodeId`, `anyOpen`,
// `bottomOccupant`) had no other caller and is deleted with it, along with
// the two-pane limit that only existed because panes were squeezed to share
// one window width.

import { isImplementedDockZone, type DockZone } from './dock';
import {
  DOCK_STORAGE_PREFIX,
  DEFAULT_ENTRY_SCALE,
  clampScaleToStep,
  parsePersistedDockState,
  stepScale,
  sweepDockState,
  sweepPaneScales,
  type DockEntry,
  type DockPaneScale,
  type DockPersistedState,
  type DockTombstone,
} from './dock-entries';

/** Storage seam — injectable for unit tests (node env has no localStorage). */
export interface DockStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): DockStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null; // privacy modes can throw on access
  }
}

class DockStore {
  // ---- PANE occupancy (transient, per tab) ----
  //
  // The nodes whose FULL faceplates are open in the bottom dock, in OPEN order
  // (index 0 = opened first = rendered LEFT). Every way of opening a pane adds
  // here: a module's Expand pill, the clip player's `c`, the mixer's `m`,
  // Electra Control's `e`, SYNESTHESIA's `s`. NEVER a persisted dock ENTRY (so
  // it does not swap the lane tile for a stub) and NEVER written to the Y.Doc.
  //
  // NO LIMIT (owner request 2026-12-21). Opening a pane never closes another;
  // each keeps its own width and the dock scrolls sideways when they do not
  // all fit (owner ruling 1). The old cap of two — and the "third open evicts
  // the least-recently-opened" rule that came with it — is gone.
  #fullView = $state<string[]>([]);

  // FLIP SEAM: the flip key (Tab) flips the open panes to their rear/patch
  // face — GLOBAL for the dock (every pane flips together, per owner). Reset
  // when the dock empties.
  #fullViewFlipped = $state(false);

  // ---- persisted per rackspace ----
  #entries = $state<Record<string, DockEntry>>({});
  #tombstones: Record<string, DockTombstone> = {};
  #railSize = $state<Partial<Record<DockZone, number>>>({});
  #railCollapsed = $state<Partial<Record<DockZone, boolean>>>({});
  /** Pane zoom per node id — only panes that are NOT at 100% have a key. */
  #paneScales = $state<Record<string, DockPaneScale>>({});

  #rackKey: string | null = null;
  #storage: DockStorage | null = defaultStorage();

  /** Test seam: swap the storage backend (unit tests pass a Map-backed shim). */
  __setStorageForTest(storage: DockStorage | null): void {
    this.#storage = storage;
  }

  // ---------------- rackspace binding + persistence ----------------

  /** Bind to a rackspace (Canvas mount). Loads that rackspace's persisted
   *  state; clears the transient pane occupancy. */
  bind(rackspaceKey: string): void {
    this.#rackKey = rackspaceKey;
    this.#fullView = [];
    this.#fullViewFlipped = false;
    const parsed = parsePersistedDockState(
      this.#storage?.getItem(DOCK_STORAGE_PREFIX + rackspaceKey) ?? null,
    );
    this.#entries = parsed.entries;
    this.#tombstones = parsed.tombstones;
    this.#railSize = parsed.railSize;
    this.#railCollapsed = parsed.railCollapsed;
    this.#paneScales = parsed.paneScales;
  }

  /** Unbind (Canvas unmount): drop transient occupancy; the persisted state
   *  stays in storage for the next bind of the same rackspace. */
  unbind(): void {
    this.#rackKey = null;
    this.#fullView = [];
    this.#fullViewFlipped = false;
    this.#entries = {};
    this.#tombstones = {};
    this.#railSize = {};
    this.#railCollapsed = {};
    this.#paneScales = {};
  }

  #persist(): void {
    if (!this.#rackKey || !this.#storage) return;
    const payload: DockPersistedState = {
      entries: this.#entries,
      tombstones: this.#tombstones,
      railSize: this.#railSize,
      railCollapsed: this.#railCollapsed,
      paneScales: this.#paneScales,
    };
    try {
      this.#storage.setItem(DOCK_STORAGE_PREFIX + this.#rackKey, JSON.stringify(payload));
    } catch {
      /* quota / privacy — dock state degrades to session-only */
    }
  }

  // ---------------- pane occupancy (transient) ----------------

  /** The nodes whose full faceplates are open in the bottom dock, in OPEN
   *  order (index 0 = opened first = rendered LEFT). No upper bound. Empty
   *  when the dock is closed. Reactive. */
  get fullViewNodeIds(): readonly string[] {
    return this.#fullView;
  }

  /** True while `nodeId` has a pane open (the tile's EXPAND↔CLOSE pill tracks
   *  this). Reactive. */
  isFullView(nodeId: string): boolean {
    return this.#fullView.includes(nodeId);
  }

  /** Open `nodeId`'s full faceplate as a pane (transient — never a persisted
   *  entry). It is APPENDED: a pane opens to the right of the ones already
   *  open and never closes any of them. Re-opening a current occupant is a
   *  no-op (the tile pill and the hotkeys close it instead).
   *
   *  Also un-collapses the bottom rail, as it always has (kept as-is: a
   *  collapsed parked-cards rail comes back expanded once the panes close). */
  openFullView(nodeId: string): void {
    if (!this.#fullView.includes(nodeId)) this.#fullView = [...this.#fullView, nodeId];
    if (this.#railCollapsed.bottom) {
      this.#railCollapsed = { ...this.#railCollapsed, bottom: false };
    }
  }

  /** TOGGLE `nodeId`'s pane: open it when absent, close JUST that pane when
   *  it is already open (every other pane stays).
   *
   *  This is the one seam every dock hotkey uses — `c` clip player, `m` mixer,
   *  `e` Electra Control, `s` SYNESTHESIA — so one press opens the pane, a
   *  second closes it, and pressing a key twice can never stack two panes for
   *  the same node. Module EXPAND pills drive the same pair of primitives. */
  toggleFullView(nodeId: string): void {
    if (this.#fullView.includes(nodeId)) this.closeFullView(nodeId);
    else this.openFullView(nodeId);
  }

  /** Close ONE pane (`nodeId`) or — with no argument — EVERY pane (Esc). A
   *  pane's own ✕ closes just that pane. No-op when already closed / not an
   *  occupant. */
  closeFullView(nodeId?: string): void {
    if (this.#fullView.length === 0) return;
    this.#fullView =
      nodeId === undefined ? [] : this.#fullView.filter((id) => id !== nodeId);
    if (this.#fullView.length === 0) this.#fullViewFlipped = false;
  }

  /** The FLIP seam: the flip key (Tab) turns every open pane round to its
   *  rear/patch face. Reactive. */
  get fullViewFlipped(): boolean {
    return this.#fullViewFlipped;
  }

  /** Toggle the flip (no-op while no pane is open — nothing to flip). */
  toggleFullViewFlipped(): void {
    if (this.#fullView.length === 0) return;
    this.#fullViewFlipped = !this.#fullViewFlipped;
  }

  // ---------------- P2.5a dock entries ----------------

  /** The dock entry for `nodeId`, or null. */
  entryFor(nodeId: string): DockEntry | null {
    return this.#entries[nodeId] ?? null;
  }

  /** Reactive predicate the flowNodes derivation reads (stub swap). */
  isDocked(nodeId: string): boolean {
    return this.#entries[nodeId] !== undefined;
  }

  /** All docked ids (reactive). */
  get dockedIds(): string[] {
    return Object.keys(this.#entries);
  }

  /** Zone contents, order-ascending (reactive). */
  entriesFor(zone: DockZone): Array<{ nodeId: string; entry: DockEntry }> {
    return Object.entries(this.#entries)
      .filter(([, e]) => e.zone === zone)
      .map(([nodeId, entry]) => ({ nodeId, entry }))
      .sort((a, b) => a.entry.order - b.entry.order);
  }

  /** Dock `nodeId` into `zone` (append order). Re-docking an already-docked
   *  node MOVES it (keeps scale + restorePosition). Expanding a collapsed
   *  rail on dock keeps the new card visible. */
  dock(nodeId: string, zone: DockZone, restorePosition: { x: number; y: number }): void {
    if (!isImplementedDockZone(zone)) return; // 'right' has no rail to show it in
    const existing = this.#entries[nodeId];
    const orders = Object.values(this.#entries)
      .filter((e) => e.zone === zone)
      .map((e) => e.order);
    const order = orders.length > 0 ? Math.max(...orders) + 1 : 0;
    this.#entries = {
      ...this.#entries,
      [nodeId]: existing
        ? { ...existing, zone, order }
        : { zone, order, scale: DEFAULT_ENTRY_SCALE, restorePosition },
    };
    delete this.#tombstones[nodeId];
    if (this.#railCollapsed[zone]) this.#railCollapsed = { ...this.#railCollapsed, [zone]: false };
    this.#persist();
  }

  /** Undock `nodeId`; returns the removed entry (caller writes the position
   *  back through the existing layouts/node.position split). */
  undock(nodeId: string): DockEntry | null {
    const entry = this.#entries[nodeId];
    if (!entry) return null;
    const next = { ...this.#entries };
    delete next[nodeId];
    this.#entries = next;
    this.#persist();
    return entry;
  }

  /** The LOCAL user explicitly deleted these nodes → hard-drop entries AND
   *  tombstones (an explicit delete is the one signal that retirement must
   *  not revive). Returns the ids that were docked (caller toasts). */
  noteExplicitDelete(nodeIds: Iterable<string>): string[] {
    const wasDocked: string[] = [];
    let touched = false;
    let paneTouched = false;
    const next = { ...this.#entries };
    const nextPane = { ...this.#paneScales };
    for (const id of nodeIds) {
      if (next[id]) {
        delete next[id];
        wasDocked.push(id);
        touched = true;
      }
      if (this.#tombstones[id]) {
        delete this.#tombstones[id];
        touched = true;
      }
      // …and its pane zoom: a deleted node's zoom must not wait out the
      // absent-sweeps clock, and must not be handed to a later node that
      // happens to reuse the id.
      if (nextPane[id]) {
        delete nextPane[id];
        paneTouched = true;
        touched = true;
      }
    }
    if (touched) {
      this.#entries = next;
      if (paneTouched) this.#paneScales = nextPane;
      this.#persist();
    }
    return wasDocked;
  }

  /** GC sweep against the live snapshot (see dock-entries.sweepDockState). */
  sweep(liveIds: ReadonlySet<string>): void {
    const res = sweepDockState(this.#entries, this.#tombstones, liveIds);
    const pane = sweepPaneScales(this.#paneScales, liveIds);
    if (res.changed) {
      this.#entries = res.entries;
      this.#tombstones = res.tombstones;
    }
    if (pane.changed) this.#paneScales = pane.paneScales;
    if (res.changed || pane.changed) this.#persist();
  }

  /** Tombstone count (unit-test observability). */
  get tombstoneCount(): number {
    return Object.keys(this.#tombstones).length;
  }

  // ---------------- independent zoom: rail cards ----------------

  /** Content scale of a card parked in a rail (its dock ENTRY's scale). */
  scaleOf(nodeId: string): number {
    return this.#entries[nodeId]?.scale ?? DEFAULT_ENTRY_SCALE;
  }

  /** Set a parked card's scale (snapped to the discrete ZOOM_STEPS ladder).
   *  No-op for a node that is not parked — a rail card always has an entry. */
  setScaleOf(nodeId: string, scale: number): void {
    const entry = this.#entries[nodeId];
    if (!entry) return;
    this.#entries = { ...this.#entries, [nodeId]: { ...entry, scale: clampScaleToStep(scale) } };
    this.#persist();
  }

  /** Step a parked card's scale up/down one 25% notch (clamps 50–150%). */
  stepScaleOf(nodeId: string, direction: 1 | -1): void {
    this.setScaleOf(nodeId, stepScale(this.scaleOf(nodeId), direction));
  }

  // ---------------- independent zoom: panes ----------------
  //
  // A pane's zoom is its OWN number, not the rail card's: the same node can be
  // parked in a rail at 75% and opened as a pane at 125%, and they are two
  // different surfaces at two different sizes. Remembered per node, per
  // rackspace, in this browser only (owner ruling 3) — the same localStorage
  // payload as the entries, never the Y.Doc.

  /** Content scale of `nodeId`'s pane (100% when never changed). Reactive. */
  paneScaleOf(nodeId: string): number {
    return this.#paneScales[nodeId]?.scale ?? DEFAULT_ENTRY_SCALE;
  }

  /** Set a pane's scale (snapped to the ladder) and remember it. 100% REMOVES
   *  the key, so the stored map only ever holds panes the player changed. */
  setPaneScaleOf(nodeId: string, scale: number): void {
    const snapped = clampScaleToStep(scale);
    if (snapped === this.paneScaleOf(nodeId)) return;
    const next = { ...this.#paneScales };
    if (snapped === DEFAULT_ENTRY_SCALE) delete next[nodeId];
    else next[nodeId] = { scale: snapped, absentSweeps: 0 };
    this.#paneScales = next;
    this.#persist();
  }

  /** Step a pane's scale up/down one 25% notch (clamps 50–150%). */
  stepPaneScaleOf(nodeId: string, direction: 1 | -1): void {
    this.setPaneScaleOf(nodeId, stepScale(this.paneScaleOf(nodeId), direction));
  }

  /** How many pane-zoom keys are stored (unit-test observability). */
  get paneScaleCount(): number {
    return Object.keys(this.#paneScales).length;
  }

  // ---------------- rails ----------------

  railCollapsed(zone: DockZone): boolean {
    return this.#railCollapsed[zone] === true;
  }

  setRailCollapsed(zone: DockZone, collapsed: boolean): void {
    this.#railCollapsed = { ...this.#railCollapsed, [zone]: collapsed };
    this.#persist();
  }

  railSize(zone: DockZone): number | null {
    const v = this.#railSize[zone];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  }

  setRailSize(zone: DockZone, px: number): void {
    if (!Number.isFinite(px)) return;
    this.#railSize = { ...this.#railSize, [zone]: Math.max(0, Math.round(px)) };
    this.#persist();
  }
}

/** The app-wide dock singleton (local view state — per tab). */
export const dockStore = new DockStore();

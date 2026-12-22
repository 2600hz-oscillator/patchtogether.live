// DOCKING — zone model + local store semantics (P2.5a: three zones — top
// rail, LEFT rail, bottom rail — per-entry dock state with TOMBSTONE GC,
// per-card discrete zoom, rackspace-scoped persistence), plus PANE ZOOM
// (per node, per rackspace, local only) and the pane dock's height ladder.
// The store is a rune class (dock-store.svelte.ts) compiled by the svelte
// vitest plugin.

import { describe, it, expect, beforeEach } from 'vitest';
import { IMPLEMENTED_DOCK_ZONES, isImplementedDockZone } from './dock';
import {
  ZOOM_STEPS,
  clampScaleToStep,
  stepScale,
  parsePersistedDockState,
  sweepPaneScales,
  DOCK_STORAGE_PREFIX,
  DRAWER_HEIGHT_STEPS,
  DRAWER_HEIGHT_MIN_PX,
  PANE_SCALE_ABSENT_CAP,
  TOMBSTONE_MAX_ABSENT_SWEEPS,
  drawerCeilingPx,
  drawerHeightPx,
  drawerStepFor,
  isFullDrawerStep,
  nextDrawerStep,
  paneCeilingPx,
  paneMaxHeightPx,
  type DockPaneScale,
} from './dock-entries';
import { DOCKABLE_TYPES, isDockableType } from './dockable';
import { dockStore, type DockStorage } from './dock-store.svelte';
import {
  UNZOOMABLE_PANE_TYPES,
  effectivePaneScale,
  isZoomablePaneType,
  visualScaleOf,
  zoomWheelStep,
} from './dock-zoom';

/** Map-backed localStorage shim (node env). */
function memStorage(): DockStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
}

describe('dock zone model', () => {
  it('P2.5a implements top + left + bottom (owner Q5: three zones in v1)', () => {
    expect(IMPLEMENTED_DOCK_ZONES).toEqual(['bottom', 'top', 'left']);
    expect(isImplementedDockZone('bottom')).toBe(true);
    expect(isImplementedDockZone('top')).toBe(true);
    expect(isImplementedDockZone('left')).toBe(true);
    expect(isImplementedDockZone('right')).toBe(false);
  });

  it('docking into a zone with no rail is a no-op (the guard the zone list exists for)', () => {
    dockStore.__setStorageForTest(memStorage());
    dockStore.bind('zone-rack');
    dockStore.dock('n', 'right', { x: 0, y: 0 });
    expect(dockStore.isDocked('n')).toBe(false);
    // …and the guard is not simply refusing everything.
    dockStore.dock('n', 'left', { x: 0, y: 0 });
    expect(dockStore.isDocked('n')).toBe(true);
  });
});

describe('discrete zoom ladder (50–150% in 25% steps)', () => {
  it('the ladder is exactly the owner-approved band', () => {
    expect(ZOOM_STEPS).toEqual([0.5, 0.75, 1, 1.25, 1.5]);
  });

  it('clampScaleToStep snaps arbitrary values onto the ladder', () => {
    expect(clampScaleToStep(1)).toBe(1);
    expect(clampScaleToStep(0.9)).toBe(1); // nearest — ties round toward the earlier step
    expect(clampScaleToStep(0.8)).toBe(0.75);
    expect(clampScaleToStep(0.1)).toBe(0.5); // clamp floor
    expect(clampScaleToStep(9)).toBe(1.5); // clamp ceiling
    expect(clampScaleToStep(Number.NaN)).toBe(1); // garbage → default
  });

  it('stepScale walks the ladder and clamps at both ends', () => {
    expect(stepScale(1, 1)).toBe(1.25);
    expect(stepScale(1.25, 1)).toBe(1.5);
    expect(stepScale(1.5, 1)).toBe(1.5); // ceiling
    expect(stepScale(1, -1)).toBe(0.75);
    expect(stepScale(0.5, -1)).toBe(0.5); // floor
  });
});

describe('dockable allowlist (control-first + scope, workflow-only gating in Canvas)', () => {
  it('includes the knob/fader-heavy control set + scope', () => {
    for (const t of ['mixer', 'mixmstrs', 'matrixMix', 'adsr', 'kria', 'cartesian', 'controlSurface', 'fader', 'scope']) {
      expect(isDockableType(t), t).toBe(true);
    }
  });

  it('excludes the audited hazards: WebGL-basis cards, Handle-in-body cards, roaming/free-form cards', () => {
    for (const t of ['wavesculpt', 'cube', 'foxy', 'bentbox', 'b3ntb0x', 'cadillac', 'sticky', 'group', 'toybox']) {
      expect(isDockableType(t), t).toBe(false);
    }
    expect(isDockableType(null)).toBe(false);
    expect(isDockableType(undefined)).toBe(false);
  });

  it('the allowlist stays deliberate — every entry is a known type id string', () => {
    for (const t of DOCKABLE_TYPES) expect(typeof t).toBe('string');
  });
});

describe('dockStore — P2.5a entries, zoom, ordering', () => {
  beforeEach(() => {
    dockStore.__setStorageForTest(memStorage());
    dockStore.bind('rack-a');
  });

  it('dock/undock round-trip returns the restorePosition captured at dock time', () => {
    dockStore.dock('n1', 'left', { x: 120, y: 340 });
    expect(dockStore.isDocked('n1')).toBe(true);
    expect(dockStore.entryFor('n1')).toMatchObject({
      zone: 'left',
      scale: 1,
      restorePosition: { x: 120, y: 340 },
    });
    const removed = dockStore.undock('n1');
    expect(removed?.restorePosition).toEqual({ x: 120, y: 340 });
    expect(dockStore.isDocked('n1')).toBe(false);
    expect(dockStore.undock('n1')).toBeNull(); // idempotent
  });

  it('zone lists come back order-ascending; re-dock MOVES zones keeping scale + restorePosition', () => {
    dockStore.dock('a', 'top', { x: 0, y: 0 });
    dockStore.dock('b', 'top', { x: 1, y: 1 });
    dockStore.dock('c', 'left', { x: 2, y: 2 });
    expect(dockStore.entriesFor('top').map((e) => e.nodeId)).toEqual(['a', 'b']);
    expect(dockStore.entriesFor('left').map((e) => e.nodeId)).toEqual(['c']);
    dockStore.setScaleOf('a', 1.5);
    dockStore.dock('a', 'left', { x: 999, y: 999 }); // move — NOT a fresh entry
    expect(dockStore.entriesFor('top').map((e) => e.nodeId)).toEqual(['b']);
    expect(dockStore.entriesFor('left').map((e) => e.nodeId)).toEqual(['c', 'a']);
    expect(dockStore.entryFor('a')).toMatchObject({
      scale: 1.5,
      restorePosition: { x: 0, y: 0 }, // original dock-time position kept
    });
  });

  it('per-entry zoom: steps clamp to the 50–150% ladder; reset via setScaleOf(1)', () => {
    dockStore.dock('n', 'top', { x: 0, y: 0 });
    dockStore.stepScaleOf('n', 1);
    dockStore.stepScaleOf('n', 1);
    expect(dockStore.scaleOf('n')).toBe(1.5);
    dockStore.stepScaleOf('n', 1);
    expect(dockStore.scaleOf('n')).toBe(1.5); // ceiling holds
    for (let i = 0; i < 8; i++) dockStore.stepScaleOf('n', -1);
    expect(dockStore.scaleOf('n')).toBe(0.5); // floor holds
    dockStore.setScaleOf('n', 1);
    expect(dockStore.scaleOf('n')).toBe(1);
    // Garbage never lands off-ladder.
    dockStore.setScaleOf('n', 7.3);
    expect(dockStore.scaleOf('n')).toBe(1.5);
  });

  it('a rail card\'s zoom needs an ENTRY — a node that is not parked has none to change', () => {
    // This used to be the pinned tray's route to a zoom ("pinned occupants (no
    // entry) get a per-node scale through the same API"). The tray is gone and
    // a pane's zoom is its own number (paneScaleOf, below), so the rail API is
    // about parked cards and nothing else.
    expect(dockStore.scaleOf('pinned-mixmstrs')).toBe(1);
    dockStore.stepScaleOf('pinned-mixmstrs', -1);
    expect(dockStore.scaleOf('pinned-mixmstrs')).toBe(1);
    expect(dockStore.paneScaleOf('pinned-mixmstrs')).toBe(1);
  });
});

// ── PANE ZOOM (owner ruling 3, 2026-12-21) ─────────────────────────────────
//
// "A pane remembers its zoom per module, per rack, on this computer only."
// Per module = keyed by node id. Per rack = inside the rackspace-keyed
// payload. This computer only = localStorage, and nothing else: the store has
// no Y.Doc handle at all, so the only way to prove "never synced" from here is
// to prove WHERE it is written, which the persistence clauses below do.
describe('dockStore — pane zoom (per node, per rackspace, local)', () => {
  let storage: ReturnType<typeof memStorage>;
  beforeEach(() => {
    storage = memStorage();
    dockStore.__setStorageForTest(storage);
    dockStore.bind('rack-a');
  });

  const stored = (rack: string) =>
    JSON.parse(storage.map.get(DOCK_STORAGE_PREFIX + rack) ?? '{}') as {
      paneScales?: Record<string, DockPaneScale>;
    };
  const live = (...ids: string[]) => new Set(ids);

  it('steps walk the ladder, clamp at both ends, and reset to 100%', () => {
    expect(dockStore.paneScaleOf('osc')).toBe(1);
    dockStore.stepPaneScaleOf('osc', 1);
    expect(dockStore.paneScaleOf('osc')).toBe(1.25);
    dockStore.stepPaneScaleOf('osc', 1);
    dockStore.stepPaneScaleOf('osc', 1);
    expect(dockStore.paneScaleOf('osc')).toBe(1.5); // ceiling holds
    for (let i = 0; i < 8; i++) dockStore.stepPaneScaleOf('osc', -1);
    expect(dockStore.paneScaleOf('osc')).toBe(0.5); // floor holds
    dockStore.setPaneScaleOf('osc', 7.3); // garbage never lands off-ladder
    expect(dockStore.paneScaleOf('osc')).toBe(1.5);
    dockStore.setPaneScaleOf('osc', 1);
    expect(dockStore.paneScaleOf('osc')).toBe(1);
  });

  it('is per NODE: zooming one pane leaves every other pane alone', () => {
    dockStore.stepPaneScaleOf('a', 1);
    dockStore.stepPaneScaleOf('b', -1);
    expect(dockStore.paneScaleOf('a')).toBe(1.25);
    expect(dockStore.paneScaleOf('b')).toBe(0.75);
    expect(dockStore.paneScaleOf('c')).toBe(1);
  });

  it('is a DIFFERENT number from the same node\'s parked-card zoom', () => {
    dockStore.dock('mix', 'left', { x: 0, y: 0 });
    dockStore.stepScaleOf('mix', -1); // the rail card
    dockStore.stepPaneScaleOf('mix', 1); // its pane
    expect(dockStore.scaleOf('mix')).toBe(0.75);
    expect(dockStore.paneScaleOf('mix')).toBe(1.25);
  });

  it('survives a RELOAD, and is scoped to its rackspace', () => {
    dockStore.stepPaneScaleOf('osc', 1);
    dockStore.bind('rack-a'); // reload
    expect(dockStore.paneScaleOf('osc')).toBe(1.25);
    dockStore.bind('rack-b'); // another rack: same node id, no zoom
    expect(dockStore.paneScaleOf('osc')).toBe(1);
    dockStore.bind('rack-a');
    expect(dockStore.paneScaleOf('osc')).toBe(1.25);
  });

  it('stores ONLY panes that are not at 100% — a reset removes the key', () => {
    dockStore.stepPaneScaleOf('osc', 1);
    expect(stored('rack-a').paneScales).toEqual({ osc: { scale: 1.25, absentSweeps: 0 } });
    dockStore.setPaneScaleOf('osc', 1);
    expect(stored('rack-a').paneScales).toEqual({});
    expect(dockStore.paneScaleCount).toBe(0);
  });

  it('opening and closing panes writes NOTHING — occupancy is not persisted', () => {
    dockStore.openFullView('osc');
    dockStore.openFullView('filter');
    dockStore.closeFullView();
    expect(storage.map.size).toBe(0);
  });

  it('an OLD payload (written before pane zoom existed) still parses, entries intact', () => {
    const old = JSON.stringify({
      entries: { n1: { zone: 'left', order: 0, scale: 0.75, restorePosition: { x: 1, y: 2 } } },
      tombstones: {},
      railSize: { bottom: 300 },
      railCollapsed: { top: true },
    });
    const parsed = parsePersistedDockState(old);
    expect(parsed.paneScales).toEqual({});
    expect(parsed.entries.n1).toMatchObject({ zone: 'left', scale: 0.75 });
    expect(parsed.railSize).toEqual({ bottom: 300 });
    expect(parsed.railCollapsed).toEqual({ top: true });
    // …and through the store, end to end.
    storage.map.set(DOCK_STORAGE_PREFIX + 'old-rack', old);
    dockStore.bind('old-rack');
    expect(dockStore.entryFor('n1')).toMatchObject({ zone: 'left', scale: 0.75 });
    expect(dockStore.railSize('bottom')).toBe(300);
    expect(dockStore.paneScaleOf('n1')).toBe(1);
  });

  it('malformed pane-zoom members are skipped, not fatal; a stored 100% is dropped', () => {
    const parsed = parsePersistedDockState(
      JSON.stringify({
        entries: { ok: { zone: 'top', order: 0, scale: 1, restorePosition: { x: 0, y: 0 } } },
        paneScales: {
          good: { scale: 1.25, absentSweeps: 3 },
          offLadder: { scale: 1.3 },
          atDefault: { scale: 1, absentSweeps: 0 },
          notAnObject: 'x',
          noScale: { absentSweeps: 2 },
          nan: { scale: 'big' },
        },
      }),
    );
    expect(parsed.paneScales).toEqual({
      good: { scale: 1.25, absentSweeps: 3 },
      offLadder: { scale: 1.25, absentSweeps: 0 },
    });
    expect(parsed.entries.ok).toBeTruthy(); // the rest of the payload survived
    expect(parsePersistedDockState(JSON.stringify({ paneScales: 'nope' })).paneScales).toEqual({});
  });

  // ── a deleted node must not leave a key behind forever ──
  it('an explicit LOCAL delete drops the pane zoom at once', () => {
    dockStore.stepPaneScaleOf('gone', 1);
    dockStore.stepPaneScaleOf('kept', 1);
    dockStore.noteExplicitDelete(['gone']);
    expect(dockStore.paneScaleOf('gone')).toBe(1);
    expect(dockStore.paneScaleOf('kept')).toBe(1.25);
    expect(stored('rack-a').paneScales).toEqual({ kept: { scale: 1.25, absentSweeps: 0 } });
  });

  it('a node that merely goes ABSENT keeps its zoom and gets it back (quickload round-trip)', () => {
    dockStore.stepPaneScaleOf('osc', 1);
    dockStore.sweep(live('osc'));
    dockStore.sweep(live('other')); // slot B: osc is absent
    dockStore.sweep(live('other'));
    expect(dockStore.paneScaleOf('osc')).toBe(1.25); // retired, not wiped
    expect(stored('rack-a').paneScales?.osc?.absentSweeps).toBe(2);
    dockStore.sweep(live('osc')); // slot A again
    expect(stored('rack-a').paneScales?.osc).toEqual({ scale: 1.25, absentSweeps: 0 });
  });

  it('…but a node that STAYS absent is dropped by age (bounded, never forever)', () => {
    dockStore.stepPaneScaleOf('dead', 1);
    for (let i = 0; i < TOMBSTONE_MAX_ABSENT_SWEEPS; i++) dockStore.sweep(live('other'));
    expect(dockStore.paneScaleCount).toBe(1); // exactly at the limit: still held
    dockStore.sweep(live('other'));
    expect(dockStore.paneScaleCount).toBe(0); // one past it: gone
    expect(stored('rack-a').paneScales).toEqual({});
  });

  it('sweepPaneScales: absent keys are capped oldest-first; LIVE keys are never capped', () => {
    const scales: Record<string, DockPaneScale> = {};
    const liveIds = new Set<string>();
    const extra = 5;
    for (let i = 0; i < PANE_SCALE_ABSENT_CAP + extra; i++) {
      scales[`absent-${i}`] = { scale: 1.25, absentSweeps: i };
      scales[`live-${i}`] = { scale: 0.75, absentSweeps: 0 };
      liveIds.add(`live-${i}`);
    }
    const out = sweepPaneScales(scales, liveIds).paneScales;
    const keys = Object.keys(out);
    expect(keys.filter((k) => k.startsWith('live-'))).toHaveLength(PANE_SCALE_ABSENT_CAP + extra);
    const absent = keys.filter((k) => k.startsWith('absent-'));
    expect(absent).toHaveLength(PANE_SCALE_ABSENT_CAP);
    // The OLDEST-absent are the ones dropped (highest absentSweeps).
    for (let i = 0; i < extra; i++) {
      expect(out[`absent-${PANE_SCALE_ABSENT_CAP + i}`]).toBeUndefined();
    }
  });

  it('sweepPaneScales reports NO change when every key is live and fresh (no write storm)', () => {
    const scales = { a: { scale: 1.25, absentSweeps: 0 } };
    const res = sweepPaneScales(scales, new Set(['a']));
    expect(res.changed).toBe(false);
    expect(res.paneScales).toEqual(scales);
    expect(sweepPaneScales({}, new Set()).changed).toBe(false);
  });
});

// ── THE SHARED ZOOM RULES (dock-zoom.ts) ───────────────────────────────────
describe('dock zoom — the wheel gesture and the DOOM exclusion', () => {
  const wheel = (over: Partial<{ ctrlKey: boolean; metaKey: boolean; deltaY: number }>) => ({
    ctrlKey: false,
    metaKey: false,
    deltaY: -100,
    ...over,
  });

  it('Cmd or Ctrl + wheel steps the zoom: up = in, down = out', () => {
    expect(zoomWheelStep(wheel({ ctrlKey: true, deltaY: -100 }), false)).toBe(1);
    expect(zoomWheelStep(wheel({ metaKey: true, deltaY: -1 }), false)).toBe(1);
    expect(zoomWheelStep(wheel({ ctrlKey: true, deltaY: 100 }), false)).toBe(-1);
    expect(zoomWheelStep(wheel({ metaKey: true, deltaY: 1 }), false)).toBe(-1);
  });

  it('a plain wheel is NOT a zoom (it scrolls the pane)', () => {
    expect(zoomWheelStep(wheel({ deltaY: -100 }), false)).toBe(0);
    expect(zoomWheelStep(wheel({ deltaY: 100 }), false)).toBe(0);
  });

  it('THE CONTROL GUARD: over a knob/fader the gesture is the control\'s, never a zoom', () => {
    expect(zoomWheelStep(wheel({ ctrlKey: true }), true)).toBe(0);
    expect(zoomWheelStep(wheel({ metaKey: true, deltaY: 100 }), true)).toBe(0);
    // NEGATIVE CONTROL: the same event off the control IS a zoom.
    expect(zoomWheelStep(wheel({ ctrlKey: true }), false)).toBe(1);
  });

  it('a wheel event with no vertical travel does nothing', () => {
    expect(zoomWheelStep(wheel({ ctrlKey: true, deltaY: 0 }), false)).toBe(0);
  });

  it('DOOM\'s pane is the one type that cannot zoom (owner ruling 5)', () => {
    expect([...UNZOOMABLE_PANE_TYPES]).toEqual(['doom']);
    expect(isZoomablePaneType('doom')).toBe(false);
    for (const t of ['mixmstrs', 'electraControl', 'clipplayer', 'vco', 'synesthesia']) {
      expect(isZoomablePaneType(t), t).toBe(true);
    }
  });

  it('a stale stored zoom can never scale an un-zoomable pane', () => {
    expect(effectivePaneScale('doom', 1.5)).toBe(1);
    expect(effectivePaneScale('doom', 0.5)).toBe(1);
    expect(effectivePaneScale('vco', 1.5)).toBe(1.5);
  });

  it('visualScaleOf reads drawn size ÷ laid-out size, and is 1 when it cannot tell', () => {
    const el = (ow: number, oh: number, w: number, h: number) => ({
      offsetWidth: ow,
      offsetHeight: oh,
      getBoundingClientRect: () => ({ width: w, height: h }),
    });
    expect(visualScaleOf(el(200, 100, 250, 125))).toEqual({ x: 1.25, y: 1.25 });
    expect(visualScaleOf(el(200, 100, 150, 75))).toEqual({ x: 0.75, y: 0.75 });
    expect(visualScaleOf(el(200, 100, 200, 100))).toEqual({ x: 1, y: 1 });
    expect(visualScaleOf(el(0, 0, 0, 0))).toEqual({ x: 1, y: 1 }); // detached / display:none
    expect(visualScaleOf(null)).toEqual({ x: 1, y: 1 });
  });
});

describe('dockStore — tombstone GC (the quicksave slot-switch scenario)', () => {
  beforeEach(() => {
    dockStore.__setStorageForTest(memStorage());
    dockStore.bind('rack-a');
  });

  const live = (...ids: string[]) => new Set(ids);

  it('slot switch round-trip: absent → RETIRED (not wiped) → REVIVED when the id returns', () => {
    // The verifier's exact failure case for naive pruning: quickload swaps
    // the whole node set; a prune-on-absence would wipe the dock state.
    dockStore.dock('mix-1', 'left', { x: 50, y: 60 });
    dockStore.setScaleOf('mix-1', 1.25);

    // Slot 2 loads: a different patch, mix-1 absent — several commits pass.
    dockStore.sweep(live('other-a', 'other-b'));
    expect(dockStore.isDocked('mix-1')).toBe(false); // retired, not rendered
    expect(dockStore.tombstoneCount).toBe(1);
    dockStore.sweep(live('other-a'));
    dockStore.sweep(live('other-a', 'other-c'));
    expect(dockStore.tombstoneCount).toBe(1); // aging, still held

    // Slot 1 reloads: mix-1 is back (quicksave/quickload keep node ids).
    dockStore.sweep(live('mix-1', 'other-z'));
    expect(dockStore.isDocked('mix-1')).toBe(true);
    expect(dockStore.entryFor('mix-1')).toMatchObject({
      zone: 'left',
      scale: 1.25,
      restorePosition: { x: 50, y: 60 },
    });
    expect(dockStore.tombstoneCount).toBe(0);
  });

  it('the revive survives a RELOAD between the switches (persisted tombstones)', () => {
    const storage = memStorage();
    dockStore.__setStorageForTest(storage);
    dockStore.bind('rack-a');
    dockStore.dock('mix-1', 'top', { x: 5, y: 6 });
    dockStore.sweep(live('unrelated')); // retire
    expect(storage.map.get(DOCK_STORAGE_PREFIX + 'rack-a')).toContain('mix-1');

    dockStore.bind('rack-a'); // simulated reload (same rackspace key)
    expect(dockStore.tombstoneCount).toBe(1);
    dockStore.sweep(live('mix-1'));
    expect(dockStore.entryFor('mix-1')).toMatchObject({ zone: 'top' });
  });

  // ⚠ 'peer-grouped nodes are EVICTED (hard) and reported for the toast' IS
  // DELETED WITH ITS SUBJECT. `sweep` took a second `groupedIds` set and
  // hard-dropped (no tombstone, no revive) any docked node a peer had folded
  // into a COLLAPSED GROUP, because such a node had no canvas presence left to
  // stub; Canvas toasted the returned ids. The GROUP! module is deleted, so
  // nothing can produce that state, the parameter is removed rather than left
  // permanently empty, and `sweep` no longer returns anything.

  it('an explicit LOCAL delete hard-drops entry + tombstone (never revives)', () => {
    dockStore.dock('doomed', 'bottom', { x: 0, y: 0 });
    expect(dockStore.noteExplicitDelete(['doomed', 'not-docked'])).toEqual(['doomed']);
    expect(dockStore.isDocked('doomed')).toBe(false);
    // Even if the id reappears (fresh module reusing an id), no revive:
    dockStore.sweep(live('doomed'));
    expect(dockStore.isDocked('doomed')).toBe(false);
  });

  it('tombstones hard-drop by age (bounded) and by cap (oldest-absent first)', () => {
    dockStore.dock('old', 'top', { x: 0, y: 0 });
    dockStore.sweep(live()); // retire
    for (let i = 0; i <= 400; i++) dockStore.sweep(live());
    expect(dockStore.tombstoneCount).toBe(0); // aged out past the budget

    // Cap: 70 retired entries collapse to the newest 64.
    for (let i = 0; i < 70; i++) dockStore.dock(`n${i}`, 'top', { x: i, y: i });
    dockStore.sweep(live());
    expect(dockStore.tombstoneCount).toBe(64);
  });

  it('dock state is scoped per rackspace key', () => {
    const storage = memStorage();
    dockStore.__setStorageForTest(storage);
    dockStore.bind('rack-a');
    dockStore.dock('n1', 'left', { x: 1, y: 2 });
    dockStore.bind('rack-b');
    expect(dockStore.isDocked('n1')).toBe(false);
    dockStore.bind('rack-a');
    expect(dockStore.entryFor('n1')).toMatchObject({ zone: 'left' });
  });

  it('corrupt persisted payloads degrade to a clean empty state', () => {
    expect(parsePersistedDockState('{{{nope')).toEqual({
      entries: {},
      tombstones: {},
      railSize: {},
      railCollapsed: {},
      paneScales: {},
    });
    expect(parsePersistedDockState(JSON.stringify({ entries: { bad: { zone: 'weird' } } })).entries).toEqual({});
    expect(
      parsePersistedDockState(
        JSON.stringify({ entries: { ok: { zone: 'top', order: 0, scale: 1.25, restorePosition: { x: 1, y: 2 } } } }),
      ).entries.ok,
    ).toMatchObject({ zone: 'top', scale: 1.25 });
  });
});

// ── THE DRAWER HEIGHT LADDER (#1767) ───────────────────────────────────────
//
// The owner's two hard requirements on this control are "persist it" and
// "functional parity at every reachable size". The first is met by writing the
// SAME `railSize` the grabber writes (asserted in the store clauses above); the
// second is a property of the LADDER, and this is where it is held.
describe('drawer height ladder (#1767)', () => {
  const VH = 900;

  it('the ceiling mirrors the stylesheet: min(48vh, 620px), both arms', () => {
    // `.dock-rail-bottom { max-height: min(48vh, 620px) }`. A ladder resolving
    // against a ceiling CSS disagrees with would produce steps the drawer
    // silently refuses.
    expect(drawerCeilingPx(900), '48vh wins on a laptop').toBeCloseTo(432, 5);
    expect(drawerCeilingPx(2000), 'the 620px cap wins on a tall panel').toBe(620);
  });

  it('every step is REACHABLE and STRICTLY ORDERED, so the cycle is not a no-op', () => {
    const px = DRAWER_HEIGHT_STEPS.map((s) => drawerHeightPx(s.id, VH));
    for (let i = 1; i < px.length; i++) {
      expect(px[i]!, `${DRAWER_HEIGHT_STEPS[i]!.id} must be taller than ${DRAWER_HEIGHT_STEPS[i - 1]!.id}`)
        .toBeGreaterThan(px[i - 1]!);
    }
    expect(new Set(px).size, 'no two steps may resolve to the same height').toBe(px.length);
  });

  it('⚠ NO reachable step can collapse the drawer — the parity floor', () => {
    // `DockRail`'s grabber collapses below SNAP_COLLAPSE_PX (80). A ladder step
    // under that would let the button put the drawer into a state the button
    // itself is then hidden by. Checked at a deliberately CRUEL viewport.
    for (const vh of [400, 600, 900, 1440, 2160]) {
      for (const s of DRAWER_HEIGHT_STEPS) {
        expect(
          drawerHeightPx(s.id, vh),
          `step ${s.id} at ${vh}px viewport must stay above the collapse threshold`,
        ).toBeGreaterThanOrEqual(DRAWER_HEIGHT_MIN_PX);
      }
    }
  });

  it('the label READS the drawer — a grabber drag leaves it telling the truth', () => {
    for (const s of DRAWER_HEIGHT_STEPS) {
      expect(drawerStepFor(drawerHeightPx(s.id, VH), VH), `${s.id} round-trips`).toBe(s.id);
    }
    // An off-ladder height (a free drag) resolves to its NEAREST step rather
    // than to a remembered index.
    const mid = (drawerHeightPx('S', VH) + drawerHeightPx('M', VH)) / 2;
    expect(['S', 'M']).toContain(drawerStepFor(mid + 1, VH));
    // No stored size yet = the CSS default, i.e. the ceiling.
    expect(drawerStepFor(null, VH)).toBe('XL');
  });

  it('ONE control reaches EVERY size: the cycle wraps and visits all steps', () => {
    // The owner asked for one control, so "you can only go up" would be a
    // trap. Walking the cycle from any start must enumerate the whole ladder.
    let px: number | null = drawerHeightPx('S', VH);
    const seen: string[] = [];
    for (let i = 0; i < DRAWER_HEIGHT_STEPS.length; i++) {
      const next = nextDrawerStep(px, VH);
      seen.push(next);
      px = drawerHeightPx(next, VH);
    }
    expect(seen.slice().sort()).toEqual(DRAWER_HEIGHT_STEPS.map((s) => s.id).slice().sort());
    expect(seen[seen.length - 1], 'and it returns to where it started').toBe('S');
  });

  it('NEGATIVE CONTROL: an unknown step id falls back rather than producing NaN', () => {
    // The label is derived from a live measurement, so a stale/garbage id is
    // reachable in principle; a NaN height would blank the drawer.
    const px = drawerHeightPx('not-a-step', VH);
    expect(Number.isFinite(px)).toBe(true);
    expect(px).toBe(drawerHeightPx(DRAWER_HEIGHT_STEPS[0]!.id, VH));
  });
});

// ── THE PANE DOCK'S HEIGHT (owner ruling 2, 2026-12-21) ────────────────────
//
// The same button, the same ladder, the same stored number — resolved against
// the PANE's ceiling instead of the rail's.
describe('pane dock height — the same ladder against the pane ceiling', () => {
  const VH = 900;

  it('the ceiling mirrors the stylesheet: min(60vh, 680px), both arms', () => {
    expect(paneCeilingPx(900)).toBe(540); // 60vh arm
    expect(paneCeilingPx(2000)).toBe(680); // 680px arm
  });

  it('every step is a distinct, strictly ordered ceiling', () => {
    const px = DRAWER_HEIGHT_STEPS.map((s) => paneMaxHeightPx(s.id, VH));
    expect([...px].sort((a, b) => a - b)).toEqual(px);
    expect(new Set(px).size).toBe(px.length);
  });

  it('the top step IS the stylesheet ceiling — the default changes nothing', () => {
    const top = DRAWER_HEIGHT_STEPS[DRAWER_HEIGHT_STEPS.length - 1]!.id;
    expect(isFullDrawerStep(top)).toBe(true);
    expect(paneMaxHeightPx(top, VH)).toBe(paneCeilingPx(VH));
    for (const s of DRAWER_HEIGHT_STEPS.slice(0, -1)) expect(isFullDrawerStep(s.id), s.id).toBe(false);
    // No stored height reads as the top step, so a fresh rack sets no limit.
    expect(isFullDrawerStep(drawerStepFor(null, VH))).toBe(true);
  });

  it('no step can hide the title bar: the floor holds on a tiny window', () => {
    for (const s of DRAWER_HEIGHT_STEPS) {
      expect(paneMaxHeightPx(s.id, 200), s.id).toBeGreaterThanOrEqual(DRAWER_HEIGHT_MIN_PX);
    }
  });

  it('ONE stored number serves both docks: a step chosen on either reads the same on the other', () => {
    for (const s of DRAWER_HEIGHT_STEPS) {
      const storedPx = drawerHeightPx(s.id, VH); // what either button writes
      expect(drawerStepFor(storedPx, VH), s.id).toBe(s.id); // what either button reads
    }
  });
});

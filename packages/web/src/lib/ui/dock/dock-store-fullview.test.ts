// PANE OCCUPANCY on dockStore — which modules have their full faceplate open
// in the bottom dock. Proves it is per-tab transient view furniture (open /
// close, cleared on rack rebind/unbind, NEVER persisted and never near the
// Y.Doc) and pins the owner's request of 2026-12-21:
//
//  * NO LIMIT. Opening a pane never closes another; panes stay in OPEN order
//    (index 0 = opened first = rendered left). The old cap of two — and the
//    "third open evicts the least-recently-opened" rule — is gone.
//  * THE MIXER AND ELECTRA CONTROL ARE PANES. `m` and `e` route through
//    toggleFullView('pinned-mixmstrs' / 'pinned-electraControl'), the same
//    seam as the clip player's `c` and a module's Expand pill. There is no
//    second kind of bottom occupant for them to hand off to any more.
//  * Esc closes every pane; a pane's ✕ closes just that one.
//  * The flip-key (Tab) rear-card flip is one flag for the whole dock.
//
// Uses the same runes-store-in-vitest pattern as skin-store.test.ts (a plain
// test file dynamically importing the `.svelte` runes module).

import { describe, it, expect, beforeEach } from 'vitest';

// A Map-backed localStorage shim so we can assert what (never) gets persisted.
class MemStorage {
  map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
}

const { dockStore } = await import('./dock-store.svelte');

let storage: MemStorage;
beforeEach(() => {
  storage = new MemStorage();
  dockStore.__setStorageForTest(storage);
  dockStore.bind('rack-A');
});

describe('dockStore pane occupancy (transient)', () => {
  it('opens, reads, and closes a full-view pane', () => {
    expect(dockStore.fullViewNodeIds).toEqual([]);
    dockStore.openFullView('mod-1');
    expect(dockStore.fullViewNodeIds).toEqual(['mod-1']);
    expect(dockStore.isFullView('mod-1')).toBe(true);
    dockStore.closeFullView('mod-1');
    expect(dockStore.fullViewNodeIds).toEqual([]);
    expect(dockStore.isFullView('mod-1')).toBe(false);
  });

  it('close is a no-op when already closed', () => {
    dockStore.closeFullView();
    expect(dockStore.fullViewNodeIds).toEqual([]);
  });

  it('un-collapses the bottom rail on open (unchanged behaviour)', () => {
    dockStore.setRailCollapsed('bottom', true);
    expect(dockStore.railCollapsed('bottom')).toBe(true);
    dockStore.openFullView('mod-1');
    expect(dockStore.railCollapsed('bottom')).toBe(false);
  });

  it('is NOT persisted — a rebind of the same rack loses it', () => {
    dockStore.openFullView('mod-1');
    // persist runs on entry/rail writes; the full-view must never enter storage
    dockStore.dock('other', 'bottom', { x: 0, y: 0 }); // triggers #persist
    const raw = storage.getItem('pt.dock.v2:rack-A') ?? '';
    expect(raw).not.toContain('mod-1');
    expect(raw).not.toContain('fullView');
    // rebinding the rack clears the transient occupancy
    dockStore.bind('rack-A');
    expect(dockStore.fullViewNodeIds).toEqual([]);
  });

  it('unbind clears every pane', () => {
    dockStore.openFullView('mod-1');
    dockStore.openFullView('mod-2');
    dockStore.unbind();
    expect(dockStore.fullViewNodeIds).toEqual([]);
  });
});

describe('dockStore panes — any number, in open order, none evicted', () => {
  it('a second open sits beside the first, in open order (first = left)', () => {
    dockStore.openFullView('mod-A');
    dockStore.openFullView('mod-B');
    expect(dockStore.fullViewNodeIds).toEqual(['mod-A', 'mod-B']);
    expect(dockStore.isFullView('mod-A')).toBe(true);
    expect(dockStore.isFullView('mod-B')).toBe(true);
  });

  // THE OWNER'S REQUEST, AS A NEGATIVE: "get rid of our limit of 2 modules
  // open in dock at once". The third open used to drop mod-A from the front.
  it('a THIRD open closes nothing — the old two-pane limit is gone', () => {
    dockStore.openFullView('mod-A');
    dockStore.openFullView('mod-B');
    dockStore.openFullView('mod-C');
    expect(dockStore.fullViewNodeIds).toEqual(['mod-A', 'mod-B', 'mod-C']);
    expect(dockStore.isFullView('mod-A')).toBe(true);
  });

  it('there is no upper bound at all: twelve panes, all open, in the order opened', () => {
    const ids = Array.from({ length: 12 }, (_, i) => `mod-${i}`);
    for (const id of ids) dockStore.openFullView(id);
    expect(dockStore.fullViewNodeIds).toEqual(ids);
  });

  it('re-opening a current occupant is a no-op (no reorder, no duplicate)', () => {
    dockStore.openFullView('mod-A');
    dockStore.openFullView('mod-B');
    dockStore.openFullView('mod-A');
    expect(dockStore.fullViewNodeIds).toEqual(['mod-A', 'mod-B']);
  });

  it('closing ONE pane (its ✕) keeps every other, order unchanged', () => {
    dockStore.openFullView('mod-A');
    dockStore.openFullView('mod-B');
    dockStore.openFullView('mod-C');
    dockStore.closeFullView('mod-B');
    expect(dockStore.fullViewNodeIds).toEqual(['mod-A', 'mod-C']);
  });

  it('closeFullView() with no argument closes EVERY pane (the ESC path)', () => {
    dockStore.openFullView('mod-A');
    dockStore.openFullView('mod-B');
    dockStore.openFullView('mod-C');
    dockStore.closeFullView();
    expect(dockStore.fullViewNodeIds).toEqual([]);
  });

  it('closing a non-occupant id changes nothing', () => {
    dockStore.openFullView('mod-A');
    dockStore.closeFullView('mod-X');
    expect(dockStore.fullViewNodeIds).toEqual(['mod-A']);
  });
});

// THE HOTKEY SEAM. `c` (clip player), `m` (mixer), `e` (Electra Control) and
// `s` (synesthesia) all call toggleFullView with a REAL node id, so each pane
// is an ordinary fullViewNodeIds occupant — the only primitive is the
// idempotent toggle. Run for all three pinned ids: the point of the owner's
// request is that the mixer is NOT a special citizen, and a test that only
// drove the clip player could not see it being one.
const PINNED_PANES = ['pinned-clipplayer', 'pinned-mixmstrs', 'pinned-electraControl'] as const;

describe.each(PINNED_PANES)('dockStore toggleFullView — %s is an ordinary pane', (PIN) => {
  it('opens when closed and closes when open', () => {
    dockStore.toggleFullView(PIN);
    expect(dockStore.fullViewNodeIds).toEqual([PIN]);
    dockStore.toggleFullView(PIN);
    expect(dockStore.fullViewNodeIds).toEqual([]);
  });

  it('NEVER stacks two panes for the same node (key pressed twice, then a third time)', () => {
    dockStore.toggleFullView(PIN);
    dockStore.toggleFullView(PIN); // closed
    dockStore.toggleFullView(PIN); // open again
    expect(dockStore.fullViewNodeIds).toEqual([PIN]);
  });

  it('opens BESIDE whatever is already open, and a module opened after it sits beside it too', () => {
    dockStore.openFullView('mod-A');
    dockStore.toggleFullView(PIN);
    expect(dockStore.fullViewNodeIds).toEqual(['mod-A', PIN]);
    dockStore.closeFullView();
    dockStore.toggleFullView(PIN);
    dockStore.openFullView('mod-B');
    expect(dockStore.fullViewNodeIds).toEqual([PIN, 'mod-B']);
  });

  it('with two panes already open it joins them — nothing is replaced', () => {
    dockStore.openFullView('mod-A');
    dockStore.openFullView('mod-B');
    dockStore.toggleFullView(PIN);
    expect(dockStore.fullViewNodeIds).toEqual(['mod-A', 'mod-B', PIN]);
  });

  it('closing it leaves its neighbours open (per-pane close)', () => {
    dockStore.openFullView('mod-A');
    dockStore.toggleFullView(PIN);
    dockStore.toggleFullView(PIN);
    expect(dockStore.fullViewNodeIds).toEqual(['mod-A']);
  });

  it('is transient like every other pane — a rebind clears it and nothing is stored', () => {
    dockStore.toggleFullView(PIN);
    dockStore.dock('other', 'bottom', { x: 0, y: 0 }); // triggers #persist
    expect(storage.getItem('pt.dock.v2:rack-A') ?? '').not.toContain(PIN);
    dockStore.bind('rack-A');
    expect(dockStore.fullViewNodeIds).toEqual([]);
  });
});

describe('dockStore — the three pinned panes together (the M / E / C keys)', () => {
  it('all three can be open at once, in the order their keys were pressed', () => {
    dockStore.toggleFullView('pinned-mixmstrs'); // m
    dockStore.toggleFullView('pinned-electraControl'); // e
    dockStore.toggleFullView('pinned-clipplayer'); // c
    expect(dockStore.fullViewNodeIds).toEqual([
      'pinned-mixmstrs',
      'pinned-electraControl',
      'pinned-clipplayer',
    ]);
  });

  it('pressing one key again closes only that pane — `m` no longer replaces `e`', () => {
    dockStore.toggleFullView('pinned-mixmstrs');
    dockStore.toggleFullView('pinned-electraControl');
    dockStore.toggleFullView('pinned-mixmstrs');
    expect(dockStore.fullViewNodeIds).toEqual(['pinned-electraControl']);
  });

  // The API that made the mixer a special citizen. If any of it comes back, a
  // second kind of bottom occupant has come back with it.
  it('the pinned-tray API is GONE from the store, not merely unused', () => {
    const store = dockStore as unknown as Record<string, unknown>;
    for (const name of ['toggle', 'close', 'closeAll', 'dockedNodeId', 'anyOpen', 'bottomOccupant']) {
      expect(name in store, name).toBe(false);
    }
  });
});

describe('dockStore FLIP seam (the flip key turns every open pane round)', () => {
  it('starts un-flipped; toggling while CLOSED is a no-op', () => {
    expect(dockStore.fullViewFlipped).toBe(false);
    dockStore.toggleFullViewFlipped();
    expect(dockStore.fullViewFlipped).toBe(false);
  });

  it('toggles while open (global for the view) and RESETS when the view empties', () => {
    dockStore.openFullView('mod-A');
    dockStore.openFullView('mod-B');
    dockStore.toggleFullViewFlipped();
    expect(dockStore.fullViewFlipped).toBe(true);
    // closing ONE pane keeps the flip (the view is still open)
    dockStore.closeFullView('mod-A');
    expect(dockStore.fullViewFlipped).toBe(true);
    // emptying the view resets it
    dockStore.closeFullView('mod-B');
    expect(dockStore.fullViewFlipped).toBe(false);
  });

  // `m` and `e` used to CLOSE the whole dock on their way to the tray, which
  // reset the flip. They are panes now, so — like `c` — they join and leave
  // without touching it while any other pane stays open.
  it.each(PINNED_PANES)('SURVIVES %s joining and leaving while a neighbour stays open', (PIN) => {
    dockStore.openFullView('mod-A');
    dockStore.toggleFullViewFlipped();
    dockStore.toggleFullView(PIN);
    expect(dockStore.fullViewFlipped).toBe(true);
    dockStore.toggleFullView(PIN);
    expect(dockStore.fullViewFlipped).toBe(true); // mod-A still open
  });

  it('resets on ESC (every pane closes)', () => {
    dockStore.openFullView('mod-A');
    dockStore.openFullView('mod-B');
    dockStore.toggleFullViewFlipped();
    dockStore.closeFullView();
    expect(dockStore.fullViewFlipped).toBe(false);
  });
});

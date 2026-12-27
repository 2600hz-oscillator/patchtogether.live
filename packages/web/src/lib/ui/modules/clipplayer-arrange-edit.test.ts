// clipplayer-arrange-edit.test.ts
//
// The store-aware arrangement edit helpers, exercised against the REAL
// SyncedStore patch + Y.Doc (repo memory yjs-save-load-real-ydoc — never mock
// the Y layer). Covers the px↔beat math, the commitMove no-op guard + ONE-
// transaction discipline, and that writeArrange is in-place safe (no "already
// integrated" throw, edits compose).

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { patch, ydoc } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import {
  writeArrange,
  xToBeat,
  commitMove,
  dragPreviewBeat,
  nextBlockSlot,
  nudgeArrangeLength,
  nudgedLengthBeats,
  removeBlock,
  stepBlockSlot,
} from './clipplayer-arrange-edit';
import { setBlockSlot, type ArrangeData } from '$lib/audio/modules/clip-arrange';

const NID = 'cp-arrange-edit-test';

/** Seed a clipplayer node with an arrangement, via a real ydoc transaction. */
function seed(arrangement: ArrangeData): void {
  ydoc.transact(() => {
    patch.nodes[NID] = {
      id: NID,
      type: 'clipplayer',
      domain: 'audio',
      position: { x: 0, y: 0 },
      params: {},
      data: { arrangement },
    } as ModuleNode;
  });
}

/** Read the live (coerced-shape) arrangement back off the node. */
function readArrangement(): ArrangeData {
  const d = patch.nodes[NID]?.data as { arrangement?: ArrangeData } | undefined;
  return d?.arrangement ?? { events: [], lengthBeats: 0, loop: true };
}

beforeEach(() => {
  for (const k of Object.keys(patch.nodes)) delete patch.nodes[k];
});
afterEach(() => {
  for (const k of Object.keys(patch.nodes)) delete patch.nodes[k];
});

describe('xToBeat (px → song-beat)', () => {
  it('maps the timeline midpoint to half the length', () => {
    expect(xToBeat(156, 312, 16)).toBe(8);
  });
  it('clamps to [0, lengthBeats]', () => {
    expect(xToBeat(-50, 312, 16)).toBe(0);
    expect(xToBeat(9999, 312, 16)).toBe(16);
  });
  it('guards a zero/negative width or length', () => {
    expect(xToBeat(100, 0, 16)).toBe(0);
    expect(xToBeat(100, 312, 0)).toBe(0);
  });
});

describe('commitMove (drag commit on the real store)', () => {
  it('snaps the drop to the bar and retimes the launch, re-sorting', () => {
    seed({
      events: [
        { beat: 0, lane: 0, slot: 1 },
        { beat: 4, lane: 0, slot: 2 },
      ],
      lengthBeats: 8,
      loop: true,
    });
    // drag slot-2 from beat 4 to ~2.2, snap-to-beat (1) → 2
    commitMove(NID, 0, 4, 2.2, 1);
    const a = readArrangement();
    expect(a.events.map((e) => e.beat)).toEqual([0, 2]); // re-sorted
    expect(a.events.find((e) => e.slot === 2)?.beat).toBe(2);
    expect(a.events.find((e) => e.slot === 1)?.beat).toBe(0); // other untouched
    expect(a.lengthBeats).toBe(8); // length preserved
  });

  it('a snapped-to-source drop is a NO-OP (no write at all)', () => {
    seed({
      events: [
        { beat: 0, lane: 0, slot: 1 },
        { beat: 4, lane: 0, slot: 2 },
      ],
      lengthBeats: 8,
      loop: true,
    });
    let updates = 0;
    const h = () => { updates += 1; };
    ydoc.on('update', h);
    // drag slot-2 to 5.4, bar-snap (4) → 4 === source → skip the write
    commitMove(NID, 0, 4, 5.4, 4);
    ydoc.off('update', h);
    expect(updates).toBe(0); // no transaction fired
    expect(readArrangement().events.find((e) => e.slot === 2)?.beat).toBe(4); // unchanged
  });

  it('a real move fires EXACTLY ONE transaction', () => {
    seed({
      events: [
        { beat: 0, lane: 0, slot: 1 },
        { beat: 4, lane: 0, slot: 2 },
      ],
      lengthBeats: 8,
      loop: true,
    });
    let updates = 0;
    const h = () => { updates += 1; };
    ydoc.on('update', h);
    commitMove(NID, 0, 4, 0.6, 1); // → beat 1, a real move
    ydoc.off('update', h);
    expect(updates).toBe(1); // one ydoc.transact == one update event
  });
});

describe('writeArrange (in-place Y safety)', () => {
  it('composes across calls — the second edit sees the first, no Yjs throw', () => {
    seed({ events: [{ beat: 0, lane: 0, slot: 1 }], lengthBeats: 8, loop: true });
    // First edit: append a launch in lane 1.
    expect(() =>
      writeArrange(NID, (a) => ({
        ...a,
        events: [...a.events, { beat: 4, lane: 1, slot: 3 }],
      })),
    ).not.toThrow();
    // Second edit: swap lane 1's clip — must SEE the first edit's event.
    expect(() => writeArrange(NID, (a) => setBlockSlot(a, 1, 4, 5))).not.toThrow();
    const a = readArrangement();
    expect(a.events).toHaveLength(2);
    expect(a.events.find((e) => e.lane === 1)?.slot).toBe(5);
    expect(a.events.find((e) => e.lane === 0)?.slot).toBe(1);
  });

  it('seeds node.data + a fresh arrangement when absent', () => {
    ydoc.transact(() => {
      patch.nodes[NID] = {
        id: NID, type: 'clipplayer', domain: 'audio', position: { x: 0, y: 0 }, params: {},
      } as ModuleNode; // NO data
    });
    writeArrange(NID, (a) => ({ ...a, events: [...a.events, { beat: 2, lane: 0, slot: 0 }] }));
    const a = readArrangement();
    expect(a.events).toEqual([{ beat: 2, lane: 0, slot: 0 }]);
  });

  it('no-ops cleanly for a missing node', () => {
    expect(() => writeArrange('nope', (a) => a)).not.toThrow();
  });
});


// The gestures the full-window editor and the Arrange tab's inline timeline
// share. Each is written once; these pin what each one means.
describe('the shared block and length edits', () => {
  const two: ArrangeData = {
    events: [
      { beat: 0, lane: 0, slot: 1 },
      { beat: 4, lane: 0, slot: 7 },
      { beat: 0, lane: 2, slot: 0 },
    ],
    lengthBeats: 8,
    loop: true,
  };

  it('nextBlockSlot wraps at both ends of the sixteen slots on the grid', () => {
    expect(nextBlockSlot(1, 1)).toBe(2);
    expect(nextBlockSlot(7, 1)).toBe(8); // into the second bank
    expect(nextBlockSlot(15, 1)).toBe(0);
    expect(nextBlockSlot(0, -1)).toBe(15);
    expect(nextBlockSlot(3, -1)).toBe(2);
  });

  it('stepBlockSlot changes only the block it is pointed at', () => {
    seed(two);
    stepBlockSlot(NID, 0, 4, 1); // 7 → 8
    stepBlockSlot(NID, 2, 0, -1); // 0 → wraps to 15
    const a = readArrangement();
    expect(a.events.find((e) => e.lane === 0 && e.beat === 4)?.slot).toBe(8);
    expect(a.events.find((e) => e.lane === 2)?.slot).toBe(15);
    expect(a.events.find((e) => e.lane === 0 && e.beat === 0)?.slot).toBe(1);
  });

  it('stepBlockSlot writes nothing when no block starts there', () => {
    seed(two);
    let updates = 0;
    const h = () => { updates += 1; };
    ydoc.on('update', h);
    stepBlockSlot(NID, 0, 2, 1); // no launch at beat 2
    stepBlockSlot(NID, 5, 0, 1); // empty lane
    stepBlockSlot('nope', 0, 0, 1); // no such node
    ydoc.off('update', h);
    expect(updates).toBe(0);
    expect(readArrangement().events.map((e) => e.slot)).toEqual([1, 7, 0]);
  });

  it('removeBlock deletes exactly one launch', () => {
    seed(two);
    removeBlock(NID, 0, 4);
    const a = readArrangement();
    expect(a.events).toHaveLength(2);
    expect(a.events.some((e) => e.lane === 0 && e.beat === 4)).toBe(false);
    expect(a.lengthBeats).toBe(8);
  });

  it('the loop grows and shrinks by whole bars and never below one bar', () => {
    expect(nudgedLengthBeats(8, 1)).toBe(12);
    expect(nudgedLengthBeats(8, -1)).toBe(4);
    expect(nudgedLengthBeats(4, -1)).toBe(4);
    seed(two);
    nudgeArrangeLength(NID, 1);
    expect(readArrangement().lengthBeats).toBe(12);
    nudgeArrangeLength(NID, -1);
    nudgeArrangeLength(NID, -1);
    nudgeArrangeLength(NID, -1);
    expect(readArrangement().lengthBeats).toBe(4);
  });

  it('nudging an open-length arrangement starts from the length it plays at', () => {
    // Open (0): last launch at beat 9 → plays as 3 bars (12 beats).
    seed({ events: [{ beat: 9, lane: 0, slot: 0 }], lengthBeats: 0, loop: true });
    nudgeArrangeLength(NID, 1);
    expect(readArrangement().lengthBeats).toBe(16);
  });

  it('a dragged block moves by how far the pointer moved, snapped', () => {
    // Grabbed 1.5 beats into a block that starts at 8; pointer now at 5.2.
    const at = (pointerBeat: number, snapTo: number) =>
      dragPreviewBeat({ startBeat: 8, grabBeat: 9.5, pointerBeat, snapTo, lengthBeats: 16 });
    expect(at(9.5, 4)).toBe(8); // has not moved
    expect(at(5.2, 4)).toBe(4); // 8 + (5.2 − 9.5) = 3.7 → bar-snaps to 4
    expect(at(5.2, 1)).toBe(4); // 3.7 → beat-snaps to 4
    expect(at(4.4, 1)).toBe(3); // 2.9 → 3
  });

  it('a dragged block stays inside the loop', () => {
    const at = (pointerBeat: number, snapTo: number) =>
      dragPreviewBeat({ startBeat: 8, grabBeat: 8, pointerBeat, snapTo, lengthBeats: 16 });
    expect(at(-50, 4)).toBe(0);
    expect(at(999, 4)).toBe(12); // the last bar, not the loop's end
    expect(at(999, 1)).toBe(15); // the last beat
    // A loop that is not a whole number of snaps still keeps the start inside it.
    expect(dragPreviewBeat({ startBeat: 0, grabBeat: 0, pointerBeat: 99, snapTo: 4, lengthBeats: 6 })).toBe(4);
  });
});

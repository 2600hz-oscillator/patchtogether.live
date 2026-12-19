import { describe, expect, it } from 'vitest';
import { CLIP_SLOTS, SCENE_STRIDE } from '$lib/audio/modules/clip-types';
import { editFocusMidi, editFocusRow, scrollTopForRow, stepLaneSlot } from './clipplayer-edit-model';

describe('stepLaneSlot', () => {
  it('steps forward and back through the lane', () => {
    expect(stepLaneSlot(0, 1, 8)).toBe(1);
    expect(stepLaneSlot(3, -1, 8)).toBe(2);
  });
  it('wraps at both ends', () => {
    expect(stepLaneSlot(7, 1, 8)).toBe(0);
    expect(stepLaneSlot(0, -1, 8)).toBe(7);
  });
  // The lane has SCENE_STRIDE slots and the Play grid shows the first eight.
  // ‹ › must reach all of them: the SLOT picker it replaced did.
  it('walks past the eighth slot instead of wrapping at the edge of the grid', () => {
    expect(stepLaneSlot(7, 1, SCENE_STRIDE)).toBe(8);
    expect(stepLaneSlot(8, -1, SCENE_STRIDE)).toBe(7);
    expect(stepLaneSlot(SCENE_STRIDE - 1, 1, SCENE_STRIDE)).toBe(0);
    expect(stepLaneSlot(0, -1, SCENE_STRIDE)).toBe(SCENE_STRIDE - 1);
    let slot = 0;
    const seen = new Set<number>();
    for (let i = 0; i < SCENE_STRIDE; i++) {
      seen.add(slot);
      slot = stepLaneSlot(slot, 1, SCENE_STRIDE);
    }
    expect(seen.size, 'every slot of the lane is one of the stops').toBe(SCENE_STRIDE);
  });
  it('moves a whole grid at a time, and wraps the same way', () => {
    expect(stepLaneSlot(0, CLIP_SLOTS, SCENE_STRIDE)).toBe(8);
    expect(stepLaneSlot(10, -CLIP_SLOTS, SCENE_STRIDE)).toBe(2);
    expect(stepLaneSlot(2, -CLIP_SLOTS, SCENE_STRIDE)).toBe(SCENE_STRIDE - 6);
    expect(stepLaneSlot(SCENE_STRIDE - 3, CLIP_SLOTS, SCENE_STRIDE)).toBe(5);
  });
  it('answers slot 0 for a lane with no slots, and treats a bad slot or step as 0', () => {
    expect(stepLaneSlot(2, 1, 0)).toBe(0);
    expect(stepLaneSlot(Number.NaN, 1, 8)).toBe(1);
    expect(stepLaneSlot(3, Number.NaN, 8)).toBe(3);
  });
});

describe('editFocusMidi', () => {
  it('is the root for a clip with no notes', () => {
    expect(editFocusMidi({ root: 48, steps: [] })).toBe(48);
    expect(editFocusMidi({ root: 60 })).toBe(60);
  });
  it('is the lowest note once there are notes, even above or below the root', () => {
    expect(editFocusMidi({ root: 48, steps: [{ midi: 64 }, { midi: 55 }, { midi: 72 }] })).toBe(55);
    expect(editFocusMidi({ root: 48, steps: [{ midi: 36 }, { midi: 50 }] })).toBe(36);
  });
  it('ignores a note with no usable pitch', () => {
    expect(editFocusMidi({ root: 48, steps: [{ midi: Number.NaN }, { midi: 52 }] })).toBe(52);
  });
});

describe('editFocusRow', () => {
  // A C major roll from C5 down to C3, top row first.
  const rows = [72, 71, 69, 67, 65, 64, 62, 60, 59, 57, 55, 53, 52, 50, 48];
  it('finds the row that holds the pitch', () => {
    expect(editFocusRow(rows, 72)).toBe(0);
    expect(editFocusRow(rows, 60)).toBe(7);
    expect(editFocusRow(rows, 48)).toBe(14);
  });
  it('takes the nearest row for a pitch the roll does not show', () => {
    expect(editFocusRow(rows, 30)).toBe(14); // below the window
    expect(editFocusRow(rows, 90)).toBe(0); // above it
    expect(editFocusRow(rows, 70)).toBe(2); // A#4: A4 (69) and B4 (71) tie, lower wins
    expect(editFocusRow(rows, 66)).toBe(4); // F#4: F4 (65) and G4 (67) tie, lower wins
  });
  it('answers -1 when there are no rows', () => {
    expect(editFocusRow([], 60)).toBe(-1);
  });
});

describe('scrollTopForRow', () => {
  it('puts the row two thirds of the way down the viewport', () => {
    // Row centre at 500 + 5; two thirds of 300 is 200.
    expect(scrollTopForRow(500, 10, 300, 1000)).toBe(305);
  });
  it('never scrolls above the top or past the end', () => {
    expect(scrollTopForRow(20, 10, 300, 1000)).toBe(0);
    expect(scrollTopForRow(990, 10, 300, 1000)).toBe(700);
  });
  it('stays at zero when everything already fits', () => {
    expect(scrollTopForRow(100, 10, 300, 200)).toBe(0);
  });
  it('honours a different placement', () => {
    expect(scrollTopForRow(500, 10, 300, 1000, 0)).toBe(505);
    expect(scrollTopForRow(500, 10, 300, 1000, 1)).toBe(205);
  });
});

// Where another person's cursor goes on your screen.
//
// Everyone in a room has their own pan and zoom, so a place on one person's
// screen means nothing on another's. Cursors are sent in rack coordinates, the
// ones a module's position is in, and each tab puts them through its own view.

import type { CursorPos } from './presence';

/** The canvas pan (screen px) and zoom, as xyflow keeps them. */
export interface View { x: number; y: number; zoom: number }

/** A pointer on screen, as a place in the rack. `pane` is the canvas's corner
 *  on screen. */
export function screenToRack(pointer: CursorPos, pane: CursorPos, view: View): CursorPos {
  return {
    x: (pointer.x - pane.x - view.x) / view.zoom,
    y: (pointer.y - pane.y - view.y) / view.zoom,
  };
}

/** A place in the rack, in px from the canvas's corner. */
export function rackToPane(at: CursorPos, view: View): CursorPos {
  return { x: at.x * view.zoom + view.x, y: at.y * view.zoom + view.y };
}

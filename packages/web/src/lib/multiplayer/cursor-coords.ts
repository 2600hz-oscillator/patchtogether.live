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

export interface Size { width: number; height: number }

/** Room for one marker at the edge: an arrow and a name (AwarenessLayer). */
export const EDGE_MARK: Size = { width: 124, height: 22 };

export interface EdgeMark {
  /** The marker's top left corner, in px from the canvas's corner. */
  x: number;
  y: number;
  /** Which way the cursor is, in degrees: 0 is right, 90 is down. */
  angle: number;
  /** At the right-hand side, where the arrow goes after the name. */
  arrowLast: boolean;
}

/**
 * Markers for the cursors that are outside the canvas, at the nearest point of
 * its edge; null for one that is inside. Markers that would lie on each other
 * are stacked: down the side they are on, and up from the bottom.
 */
export function edgeMarks(cursors: readonly CursorPos[], pane: Size): (EdgeMark | null)[] {
  const { width: w, height: h } = EDGE_MARK;
  const placed: EdgeMark[] = [];
  const free = (x: number, y: number) =>
    y >= 0 && y + h <= pane.height && placed.every((p) => Math.abs(p.x - x) >= w || Math.abs(p.y - y) >= h);
  return cursors.map((at) => {
    const edge = { x: Math.min(Math.max(at.x, 0), pane.width), y: Math.min(Math.max(at.y, 0), pane.height) };
    if (edge.x === at.x && edge.y === at.y) return null;
    const x = Math.min(Math.max(edge.x - w / 2, 0), Math.max(0, pane.width - w));
    const start = Math.min(Math.max(edge.y - h / 2, 0), Math.max(0, pane.height - h));
    const step = at.y > pane.height ? -h : h;
    let y = start;
    for (let i = 1; !free(x, y) && i <= 2 * placed.length; i++) {
      // Away from the edge first, then the other way when that side is full.
      y = start + (i <= placed.length ? i : placed.length - i) * step;
    }
    const mark = {
      x,
      y,
      angle: (Math.atan2(at.y - edge.y, at.x - edge.x) * 180) / Math.PI,
      arrowLast: x + w / 2 > pane.width / 2,
    };
    placed.push(mark);
    return mark;
  });
}

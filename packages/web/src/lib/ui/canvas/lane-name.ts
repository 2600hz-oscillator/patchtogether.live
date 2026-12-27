// How big a lane tile's NAME is drawn, given the canvas zoom.
//
// THE RULE: when zooming out would draw a module's name smaller than 10 px on
// screen, the name grows inside its own tile to stay at 10 px or more.
//
// It wraps inside the tile and takes the type line's place, so it can never
// reach another tile, and the jack row keeps its own room at the bottom
// (`_rackline-tile.css`, "NAMES AT LOW ZOOM").

/** The name's size at 100% zoom. Mirrors `--t-title-compact`. */
export const LANE_NAME_PX = 14.5;

/** The smallest a name is drawn, in px on screen. Mirrors `--text-floor`. */
export const NAME_FLOOR_PX = 10;

/** The size changes in steps of zoom, not on every frame of a pinch: a change
 *  restyles every tile. */
export const NAME_ZOOM_STEP = 0.05;

/**
 * The font size (in the tile's own px) a name needs at `zoom`, or `null` when
 * its normal size is already readable.
 */
export function laneNamePx(zoom: number): number | null {
  if (!Number.isFinite(zoom) || zoom <= 0) return null;
  if (LANE_NAME_PX * zoom >= NAME_FLOOR_PX) return null;
  // Rounded DOWN to a step, so the size drawn is never under the floor.
  const step = Math.max(NAME_ZOOM_STEP, Math.floor(zoom / NAME_ZOOM_STEP + 1e-6) * NAME_ZOOM_STEP);
  return Math.round((NAME_FLOOR_PX / step) * 100) / 100;
}

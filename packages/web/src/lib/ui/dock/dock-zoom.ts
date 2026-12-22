// DOCK ZOOM — the pure half of the one zoom implementation every docked
// surface shares (a card parked in a rail, and a pane).
//
// The Svelte half is `DockZoomFrame.svelte` (the scaled box + the Cmd/Ctrl+wheel
// gesture) and `DockZoomControls.svelte` (the − / % / + buttons). The rules
// those two apply live here so they can be unit-tested against plain values
// and so the rail card and the pane cannot drift apart.

/** Controls that already use the wheel themselves. Knob and Fader treat
 *  Cmd/Ctrl+wheel as FINE-ADJUST and do not stop propagation, so a wheel event
 *  whose target is inside one of these belongs to the control, never to zoom. */
export const ZOOM_WHEEL_CONTROL_SELECTOR = '.knob-wrap, .fader-wrap, [role="slider"]';

/**
 * Which way a wheel event steps the zoom: `1` in, `-1` out, `0` = not a zoom
 * gesture (leave the event alone — do not `preventDefault`).
 *
 * It is a zoom gesture only with Cmd or Ctrl held, and only when the pointer
 * is not over a control that uses the wheel itself.
 */
export function zoomWheelStep(
  e: { ctrlKey: boolean; metaKey: boolean; deltaY: number },
  overControl: boolean,
): 1 | -1 | 0 {
  if (!e.ctrlKey && !e.metaKey) return 0;
  if (overControl) return 0;
  if (e.deltaY === 0) return 0;
  return e.deltaY < 0 ? 1 : -1;
}

/**
 * Module types whose PANE has no zoom: no zoom control at all, and the
 * Cmd/Ctrl+wheel gesture is ignored.
 *
 * Owner ruling 2026-12-21 (ruling 5): "DOOM's pane gets no zoom buttons for
 * now." It is an exclusion BY TYPE in the dock host on purpose — DOOM's own
 * files are not touched, so nothing about how DOOM draws or waits changes;
 * its pane is simply always at 100%.
 */
export const UNZOOMABLE_PANE_TYPES: ReadonlySet<string> = new Set(['doom']);

/** May `type`'s pane be zoomed? */
export function isZoomablePaneType(type: string): boolean {
  return !UNZOOMABLE_PANE_TYPES.has(type);
}

/** The scale a pane of `type` is DRAWN at: the stored scale, or 100% for a
 *  type that cannot be zoomed (so a stale stored value can never scale it). */
export function effectivePaneScale(type: string, storedScale: number): number {
  return isZoomablePaneType(type) ? storedScale : 1;
}

/**
 * How much bigger (or smaller) an element is drawn than it is laid out — the
 * combined CSS scale of every transformed ancestor (a zoomed pane, a zoomed
 * rail card, the canvas viewport). `1` when nothing scales it.
 *
 * WHY A SURFACE NEEDS IT. `clientX`/`clientY` and `getBoundingClientRect()` are
 * in SCREEN pixels, after transforms. `offsetWidth`, `scrollTop`, an inline
 * `style.width` and a `left: 12px` are in LAYOUT pixels, before them. At 100%
 * the two are the same number, which is how code that adds one to the other
 * gets written; at 125% a corner dragged by 80 screen px must grow the box by
 * 64 layout px, not 80. Divide a screen-px distance by this before adding it
 * to a layout-px quantity.
 *
 * Reads the element's own box, so it needs no knowledge of WHO scaled it.
 */
export function visualScaleOf(
  el: { offsetWidth: number; offsetHeight: number; getBoundingClientRect(): { width: number; height: number } } | null | undefined,
): { x: number; y: number } {
  if (!el) return { x: 1, y: 1 };
  const r = el.getBoundingClientRect();
  const x = el.offsetWidth > 0 && r.width > 0 ? r.width / el.offsetWidth : 1;
  const y = el.offsetHeight > 0 && r.height > 0 ? r.height / el.offsetHeight : 1;
  return {
    x: Number.isFinite(x) && x > 0 ? x : 1,
    y: Number.isFinite(y) && y > 0 ? y : 1,
  };
}

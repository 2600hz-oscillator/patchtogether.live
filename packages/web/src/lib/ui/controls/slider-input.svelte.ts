// Focus, keys, wheel and the typed-value field for a `role="slider"` control.
// Knob, KnobConic and NeonFader each build one, so the three cannot drift.
//
// The control keeps its own pointer drag; everything that needs FOCUS is here.

import { isShortcut } from '$lib/graph/shortcuts';
import { undoManager } from '$lib/graph/store';
import { isRackKey, nudgeValue, takeControlWheel, valueForKey, type ControlRange } from './control-gestures';

export interface SliderInputArgs extends ControlRange {
  /** The STORED value. Keys and wheel step from it and not from the live one:
   *  a patched LFO moves the live value, and stepping from there would write
   *  the LFO's position into the patch. */
  readonly value: number;
  /** Wheel step as a fraction of the travel, without a modifier key. */
  readonly wheelStep: number;
  /** Commit a value and show it. */
  set(v: number): void;
  /** Mark the control as held, so clip automation lets go for a moment. */
  touch(): void;
}

export interface SliderInput {
  /** Focus arrived by, or is being used from, the keyboard: show the value. */
  readonly keyFocused: boolean;
  readonly entryOpen: boolean;
  readonly entryX: number;
  readonly entryY: number;
  /** Call from pointerdown. */
  grab(el: HTMLElement): void;
  onfocus(e: FocusEvent): void;
  onblur(): void;
  onkeydown(e: KeyboardEvent): void;
  onwheel(e: WheelEvent): void;
  /** Open the typed-value field, from the menu at (x, y). */
  openEntry(x: number, y: number, el: HTMLElement | null): void;
  commitEntry(v: number): void;
  closeEntry(): void;
}

export function makeSliderInput(args: SliderInputArgs): SliderInput {
  let keyFocused = $state(false);
  let entryOpen = $state(false);
  let entryX = $state(0);
  let entryY = $state(0);
  let returnTo: HTMLElement | null = null;
  let openedByKey = false;

  function set(v: number): void {
    args.touch();
    if (v !== args.value) args.set(v);
  }

  function open(x: number, y: number, el: HTMLElement | null, byKey: boolean): void {
    entryX = x;
    entryY = y;
    returnTo = el;
    openedByKey = byKey;
    entryOpen = true;
  }

  return {
    get keyFocused() { return keyFocused; },
    get entryOpen() { return entryOpen; },
    get entryX() { return entryX; },
    get entryY() { return entryY; },
    grab(el) {
      // Said outright rather than left to the browser: the drag handlers cancel
      // the pointerdown, and focus is what gives the control its wheel and keys.
      el.focus({ preventScroll: true });
      keyFocused = false;
    },
    onfocus(e) {
      keyFocused = (e.currentTarget as HTMLElement).matches(':focus-visible');
    },
    onblur() {
      keyFocused = false;
    },
    onkeydown(e) {
      const el = e.currentTarget as HTMLElement;
      if (isRackKey(e)) {
        el.blur();
        return;
      }
      if (e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // Kept, and it does nothing: the rack's Space is play and stop.
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (isShortcut('knob-type', e)) {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        const r = el.getBoundingClientRect();
        open(r.left, r.bottom + 4, el, true);
        return;
      }
      const v = valueForKey(e, args.value, args);
      if (v === null) return;
      e.preventDefault();
      e.stopPropagation();
      keyFocused = true;
      set(v);
    },
    onwheel(e) {
      const dir = takeControlWheel(e);
      if (dir === 0) return;
      const step = e.shiftKey ? 0.001 : e.ctrlKey || e.metaKey ? 0.0001 : args.wheelStep;
      set(nudgeValue(args.value, dir * step, args));
    },
    openEntry(x, y, el) {
      open(x, y, el, false);
    },
    commitEntry(v) {
      undoManager.stopCapturing(); // its own undo step, whatever came just before
      set(v);
    },
    closeEntry() {
      entryOpen = false;
      returnTo?.focus({ preventScroll: true });
      keyFocused = openedByKey && returnTo !== null;
      returnTo = null;
    },
  };
}

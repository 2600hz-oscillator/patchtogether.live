// The wheel and key gestures of a value control, in ONE place.
//
// Knob, KnobConic, NeonFader and Selector each had their own copy of the wheel
// handler, and two of the four ignored the keyboard although they announced
// themselves as sliders.
//
// ⚠ THE WHEEL BELONGS TO A CONTROL ONLY WHILE THAT CONTROL HAS FOCUS (a change
// the owner accepted from the 2026-12-26 usability review). A pane is often taller than its box, so a wheel that merely
// passes over a knob is someone scrolling. Such an event is left completely
// alone: no preventDefault, no stopPropagation, so the pane scrolls and
// Cmd/Ctrl+wheel still zooms it. A focused control takes the event whole, so
// neither the pane nor the canvas behind it moves as well.

import type { KnobCurve } from '$lib/graph/types';
import { knobFracToValue, knobValueToFrac } from './knob-conic-model';

export interface ControlRange {
  min: number;
  max: number;
  curve?: KnobCurve;
}

/** The parts of a WheelEvent the rule reads. */
export interface WheelLike {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly shiftKey: boolean;
  readonly currentTarget: EventTarget | null;
  preventDefault(): void;
  stopPropagation(): void;
}

/**
 * Take a wheel event for the control it is bound to: `1` up, `-1` down, `0` =
 * not ours, and the event has not been touched.
 *
 * ⚠ SHIFT TURNS A VERTICAL WHEEL SIDEWAYS on some systems (macOS does it to a
 * plain mouse wheel), so with Shift held the sideways distance counts. Without
 * Shift a sideways scroll is not a turn of the control.
 */
export function takeControlWheel(
  e: WheelLike,
  focused: Element | null = typeof document === 'undefined' ? null : document.activeElement,
): 1 | -1 | 0 {
  if (!e.currentTarget || e.currentTarget !== focused) return 0;
  const delta = e.deltaY || (e.shiftKey ? e.deltaX : 0);
  if (delta === 0) return 0;
  e.preventDefault();
  e.stopPropagation();
  return delta < 0 ? 1 : -1;
}

/**
 * `value` moved by `frac` of the control's travel. A `discrete` control moves
 * by at least one whole step: a hundredth of a five-way switch rounds straight
 * back to where it started, and the gesture would do nothing.
 */
export function nudgeValue(value: number, frac: number, range: ControlRange): number {
  const { min, max, curve = 'linear' } = range;
  if (curve === 'discrete') {
    const steps = Math.max(1, Math.round(Math.abs(frac) * (max - min)));
    return Math.max(min, Math.min(max, Math.round(value) + Math.sign(frac) * steps));
  }
  return knobFracToValue(knobValueToFrac(value, min, max, curve) + frac, min, max, curve);
}

export interface KeyLike {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
}

/**
 * The value a key asks for, or `null` when the key is not a value key. Arrows
 * step a hundredth of the travel (Shift: a thousandth), Page Up/Down a tenth,
 * Home and End go to the ends.
 *
 * Cmd/Ctrl/Alt combinations belong to the browser (Alt+Left is Back).
 */
export function valueForKey(e: KeyLike, value: number, range: ControlRange): number | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const step = e.shiftKey ? 0.001 : 0.01;
  switch (e.key) {
    case 'ArrowUp':
    case 'ArrowRight':
      return nudgeValue(value, step, range);
    case 'ArrowDown':
    case 'ArrowLeft':
      return nudgeValue(value, -step, range);
    case 'PageUp':
      return nudgeValue(value, 0.1, range);
    case 'PageDown':
      return nudgeValue(value, -0.1, range);
    case 'Home':
      return range.min;
    case 'End':
      return range.max;
    default:
      return null;
  }
}

/**
 * Is this key one the RACK answers to (`m`, `3`), rather than a control?
 * A focused control gives focus up on such a key, before the rack sees it.
 *
 * ⚠ WITHOUT THIS, CLICKING A KNOB SWITCHES HOTKEYS OFF. The lane keys (1-8, V)
 * stand down while focus is inside a tile, on the reasoning that a focused
 * module owns the keyboard. A knob owns arrows, not letters and digits.
 *
 * Space is NOT handed over: a focused control keeps it, so it never starts or
 * stops the clock from under someone's hand on a knob.
 */
export function isRackKey(e: KeyLike): boolean {
  return e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey;
}

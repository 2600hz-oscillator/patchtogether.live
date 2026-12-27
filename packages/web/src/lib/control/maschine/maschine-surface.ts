// MASCHINE CONTROL — what the device should be showing, and the minimal set of
// frames that gets it there. PURE: the caller supplies resolvers and a sender.
//
// THREE PIECES
//
//   maschineSurfaceState()  the desired state of all 8 legends, 2 screens and
//                           every LED, from the modes' view (maschine-modes.ts)
//                           and the live values of the controls it points at.
//   MaschineFeedback        remembers what the device was last told and emits
//                           only what changed. `reset()` forgets everything, so
//                           the next sync repaints the whole device (a
//                           reconnect, a firmware restart).
//   turnEncoder()           one inbound detent message → the value to write.
//
// The device holds no param knowledge (see maschine-protocol.ts), so the label,
// colour, 14-bit position and formatted value text all come from here — the
// same def, curve and formatter the on-screen knob uses.

import type { ParamDef } from '$lib/graph/types';
import { knobValueToFrac } from '$lib/ui/controls/knob-conic-model';
import { nearestByValue } from '$lib/ui/controls/knob-vocabulary-model';
import { formatParamNumber } from '$lib/ui/controls/param-format';
import { nudgeParamValue } from '$lib/control/push2/push-card-encoder';
import {
  MASCHINE_LABEL_MAX,
  MASCHINE_LED_COUNT,
  MASCHINE_OVERLAY_MAX,
  MASCHINE_TITLE_MAX,
  MASCHINE_VALUE_TEXT_MAX,
  type MaschineScreenModeValue,
  fracToPosition,
  frameLeds,
  frameOverlay,
  frameScreenAccent,
  frameScreenMode,
  frameSlotClear,
  frameSlotLegend,
  frameSlotValue,
} from './maschine-protocol';
import type { MaschineDeviceView, MaschineFixedSlot, MaschineKnobTarget } from './maschine-modes';
import type { MaschineHelpScreen } from './maschine-help';
import type { MaschineDesignScreen } from './maschine-design';

/** One bound encoder, resolved against the live rack. */
export interface ResolvedMaschineSlot {
  moduleId: string;
  paramId: string;
  def: ParamDef;
  value: number;
  /** The source module's control colour, `#rrggbb`. */
  colorHex: string;
}

export interface MaschineSlotState {
  label: string;
  colorHex: string;
  position: number;
  text: string;
}

export interface MaschineScreenState {
  mode: MaschineScreenModeValue;
  title: string;
  accentHex: string;
  /** The video module to stream, or null. */
  sourceId: string | null;
  overlay: { text: string; colorHex: string } | null;
  /** The help page the app draws on this screen (IDEAS held), or absent. */
  help?: MaschineHelpScreen | null;
  /** The Design screen the app draws here, or absent. */
  design?: MaschineDesignScreen | null;
}

export interface MaschineSurfaceState {
  /** Index = encoder. null = nothing to turn. */
  slots: Array<MaschineSlotState | null>;
  /** Index = screen. */
  screens: MaschineScreenState[];
  /** One byte per LED (maschineLedByte). */
  leds: Uint8Array;
}

/** The value text the device prints: the option's own label for a stepped
 *  param, else the number with units — what the on-screen knob reads. */
export function maschineValueText(def: ParamDef, value: number): string {
  if (def.options?.length) {
    const near = nearestByValue(value, def.options);
    if (near?.label) return near.label.slice(0, MASCHINE_VALUE_TEXT_MAX);
  }
  return formatParamNumber(value, def.units ?? '').slice(0, MASCHINE_VALUE_TEXT_MAX);
}

/** One knob's legend: its control's label, colour, position and value text. */
export function maschineSlotState(r: ResolvedMaschineSlot): MaschineSlotState {
  return {
    label: (r.def.label ?? r.paramId).slice(0, MASCHINE_LABEL_MAX),
    colorHex: r.colorHex,
    position: fracToPosition(knobValueToFrac(r.value, r.def.min, r.def.max, r.def.curve)),
    text: maschineValueText(r.def, r.value),
  };
}

/** A knob the modes label themselves (record settings, the step editor). */
export function maschineFixedSlotState(f: MaschineFixedSlot): MaschineSlotState {
  return {
    label: f.label.slice(0, MASCHINE_LABEL_MAX),
    colorHex: f.colorHex,
    position: fracToPosition(Math.max(0, Math.min(1, Number.isFinite(f.frac) ? f.frac : 0))),
    text: f.text.slice(0, MASCHINE_VALUE_TEXT_MAX),
  };
}

/** The whole device as the modes want it, with each knob's live value. */
export function maschineSurfaceState(
  view: MaschineDeviceView,
  resolve: (target: MaschineKnobTarget) => ResolvedMaschineSlot | null,
): MaschineSurfaceState {
  const slots = view.knobs.map((t, i) => {
    const f = view.fixed?.[i];
    if (f) return maschineFixedSlotState(f);
    const r = t ? resolve(t) : null;
    if (!r) return null;
    const s = maschineSlotState(r);
    return t?.label ? { ...s, label: t.label.slice(0, MASCHINE_LABEL_MAX) } : s;
  });
  return {
    slots,
    screens: view.screens.map(({ touched, ...sc }) => {
      // A touched knob: the overlay shows its label and value, big.
      const s = touched === null || touched === undefined ? null : slots[touched];
      const overlay = s ? { text: `${s.label} ${s.text}`.slice(0, MASCHINE_OVERLAY_MAX), colorHex: s.colorHex } : sc.overlay;
      return { ...sc, overlay, title: sc.title.slice(0, MASCHINE_TITLE_MAX) };
    }),
    leds: view.leds,
  };
}

/** LED runs closer than this are sent as one message. */
const LED_RUN_GAP = 4;

/** The runs of LEDs that differ between `prev` and `next`, as
 *  [first, bytes] — every LED when there is no `prev`. */
export function ledRuns(prev: Uint8Array | null, next: Uint8Array): Array<[number, number[]]> {
  if (!prev) return [[0, Array.from(next.subarray(0, MASCHINE_LED_COUNT))]];
  const runs: Array<[number, number[]]> = [];
  let first = -1;
  let last = -1;
  for (let i = 0; i < MASCHINE_LED_COUNT; i++) {
    if (prev[i] === next[i]) continue;
    if (first >= 0 && i - last > LED_RUN_GAP) {
      runs.push([first, Array.from(next.subarray(first, last + 1))]);
      first = -1;
    }
    if (first < 0) first = i;
    last = i;
  }
  if (first >= 0) runs.push([first, Array.from(next.subarray(first, last + 1))]);
  return runs;
}

/** Delta sender: tells the device only what differs from what it last heard. */
export class MaschineFeedback {
  private slots: Array<MaschineSlotState | null | undefined> = [];
  private screens: Array<{ mode: number; title: string; accentHex: string; overlay: string } | undefined> = [];
  private leds: Uint8Array | null = null;

  /** Forget everything — the next `sync` repaints the whole device. */
  reset(): void {
    this.slots = [];
    this.screens = [];
    this.leds = null;
  }

  /** Emit the frames that move the device from its last-told state to `next`.
   *  Returns how many frames were sent. */
  sync(next: MaschineSurfaceState, send: (frame: Uint8Array) => void): number {
    let sent = 0;
    const emit = (frame: Uint8Array) => {
      send(frame);
      sent++;
    };
    next.slots.forEach((slot, i) => {
      const prev = this.slots[i];
      if (slot === null) {
        if (prev !== null) emit(frameSlotClear(i));
      } else {
        if (!prev || prev.label !== slot.label || prev.colorHex !== slot.colorHex) {
          emit(frameSlotLegend(i, slot.colorHex, slot.label));
        }
        if (!prev || prev.position !== slot.position || prev.text !== slot.text) {
          emit(frameSlotValue(i, slot.position, slot.text));
        }
      }
      this.slots[i] = slot;
    });
    next.screens.forEach((screen, i) => {
      const prev = this.screens[i];
      if (!prev || prev.mode !== screen.mode || prev.title !== screen.title) {
        emit(frameScreenMode(i, screen.mode, screen.title));
      }
      if (!prev || prev.accentHex !== screen.accentHex) emit(frameScreenAccent(i, screen.accentHex));
      const overlay = screen.overlay ? `${screen.overlay.colorHex} ${screen.overlay.text}` : '';
      // A new session's device has no overlay, so an empty one is not sent.
      if (prev ? prev.overlay !== overlay : overlay !== '') {
        emit(frameOverlay(i, screen.overlay?.colorHex ?? '#ffffff', screen.overlay?.text ?? ''));
      }
      this.screens[i] = { mode: screen.mode, title: screen.title, accentHex: screen.accentHex, overlay };
    });
    for (const [first, bytes] of ledRuns(this.leds, next.leds)) emit(frameLeds(first, bytes));
    this.leds = Uint8Array.from(next.leds);
    return sent;
  }
}

/** The value a bound encoder should hold after `delta` detents, or null when
 *  nothing should be written (unbound slot, zero delta, already at the stop). */
export function turnEncoder(
  slot: ResolvedMaschineSlot | null,
  delta: number,
  fine = false,
): number | null {
  if (!slot) return null;
  const next = nudgeParamValue(slot.def, slot.value, delta, fine);
  return next === slot.value ? null : next;
}

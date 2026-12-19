// MASCHINE CONTROL — what the device should be showing, and the minimal set of
// frames that gets it there. PURE: the caller supplies resolvers and a sender.
//
// THREE PIECES
//
//   maschineSurfaceState()  the desired state of all 8 slots + 2 screens, as a
//                           function of the node's data and the live rack.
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
  MASCHINE_ENCODERS,
  MASCHINE_SCREENS,
  bindingAtEncoder,
  maschineSlotLabel,
  sourceAtScreen,
  type MaschineControlData,
} from '$lib/graph/maschine-control';
import {
  MASCHINE_LABEL_MAX,
  MASCHINE_TITLE_MAX,
  MASCHINE_VALUE_TEXT_MAX,
  MaschineScreenMode,
  type MaschineScreenModeValue,
  fracToPosition,
  frameScreenMode,
  frameSlotClear,
  frameSlotLegend,
  frameSlotValue,
} from './maschine-protocol';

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
  /** The video module to stream, or null in legend mode. */
  sourceId: string | null;
}

export interface MaschineSurfaceState {
  /** Index = encoder. null = unassigned or unresolvable. */
  slots: Array<MaschineSlotState | null>;
  /** Index = screen. */
  screens: MaschineScreenState[];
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

export function maschineSurfaceState(args: {
  data: MaschineControlData;
  /** Resolve an encoder's binding, or null if its source is gone/unresolvable. */
  resolveSlot: (moduleId: string, paramId: string) => ResolvedMaschineSlot | null;
  /** A video module's display title, or null if `moduleId` is not a live video
   *  source (the screen then falls back to legends). */
  resolveScreenTitle: (moduleId: string) => string | null;
}): MaschineSurfaceState {
  const slots: Array<MaschineSlotState | null> = [];
  for (let i = 0; i < MASCHINE_ENCODERS; i++) {
    const b = bindingAtEncoder(args.data, i);
    const r = b ? args.resolveSlot(b.moduleId, b.paramId) : null;
    if (!b || !r) {
      slots.push(null);
      continue;
    }
    const label = maschineSlotLabel(b, r.def.label ?? r.paramId);
    slots.push({
      label: label.slice(0, MASCHINE_LABEL_MAX),
      colorHex: r.colorHex,
      position: fracToPosition(knobValueToFrac(r.value, r.def.min, r.def.max, r.def.curve)),
      text: maschineValueText(r.def, r.value),
    });
  }
  const screens: MaschineScreenState[] = [];
  for (let s = 0; s < MASCHINE_SCREENS; s++) {
    const sourceId = sourceAtScreen(args.data, s);
    const title = sourceId ? args.resolveScreenTitle(sourceId) : null;
    screens.push(
      sourceId && title !== null
        ? { mode: MaschineScreenMode.Video, title: title.slice(0, MASCHINE_TITLE_MAX), sourceId }
        : { mode: MaschineScreenMode.Legends, title: '', sourceId: null },
    );
  }
  return { slots, screens };
}

/** Delta sender: tells the device only what differs from what it last heard. */
export class MaschineFeedback {
  private slots: Array<MaschineSlotState | null | undefined> = [];
  private screens: Array<{ mode: number; title: string } | undefined> = [];

  /** Forget everything — the next `sync` repaints the whole device. */
  reset(): void {
    this.slots = [];
    this.screens = [];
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
      this.screens[i] = { mode: screen.mode, title: screen.title };
    });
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

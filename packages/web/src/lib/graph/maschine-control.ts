// MASCHINE CONTROL — data model + helpers (MVP).
//
// A sibling of electra-control.ts, laid out for the Maschine+ running our
// custom firmware: EIGHT encoder slots (four under each display) and
// TWO assignable screens.
//
//   slots    "0".."7" → a POINTER to another module's control, the same
//            `ControlBinding` {moduleId, paramId, name?} shape the Electra and
//            Control Surface store. Never a copy of state.
//   screens  "0" (left) / "1" (right) → a POINTER to a video module whose
//            output the screen previews. An unassigned screen shows the legends
//            for its four encoders.
//
// Both live on `node.data` (Yjs-synced): WHAT the controller shows is part of
// the patch. WHICH physical device and transport carry it is rig state and does
// not belong here (ADR-011 Decision 2).
//
// The live mutators set/delete a SINGLE key in place inside a LOCAL_ORIGIN
// transaction and never rebuild-and-reassign a map that has already integrated
// into the Y.Doc — the "Type already integrated" trap electra-control.ts
// documents.

import { patch, ydoc, LOCAL_ORIGIN } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import type { ControlBinding } from '$lib/graph/control-surface';

export const MASCHINE_CONTROL_TYPE = 'maschineControl';

/** Encoders under the displays. Fixed by the hardware, never dynamic. */
export const MASCHINE_ENCODERS = 8;
/** Displays. Fixed by the hardware. */
export const MASCHINE_SCREENS = 2;
/** Encoders under one display. */
export const MASCHINE_ENCODERS_PER_SCREEN = MASCHINE_ENCODERS / MASCHINE_SCREENS;
// A display's pixel size, frame rate and the rest of the picture numbers are
// wire facts and live in one place: MASCHINE_VIDEO in
// $lib/control/maschine/maschine-protocol.ts.

export const MASCHINE_SCREEN_LABELS: readonly string[] = ['LEFT', 'RIGHT'];

/** A screen's pointer to the video module it previews. */
export interface MaschineScreenBinding {
  moduleId: string;
}

export interface MaschineControlData {
  name?: string;
  /** encoder index "0".."7" → binding. Sparse. */
  slots?: Record<string, ControlBinding>;
  /** screen index "0".."1" → video source. Sparse. */
  screens?: Record<string, MaschineScreenBinding>;
}

// ──────────────────────────── pure geometry ────────────────────────────

export function isEncoderIndex(slot: number): boolean {
  return Number.isInteger(slot) && slot >= 0 && slot < MASCHINE_ENCODERS;
}

export function isScreenIndex(screen: number): boolean {
  return Number.isInteger(screen) && screen >= 0 && screen < MASCHINE_SCREENS;
}

/** The display an encoder sits under: 0..3 → 0 (left), 4..7 → 1 (right). */
export function screenOfEncoder(slot: number): number {
  return Math.floor(slot / MASCHINE_ENCODERS_PER_SCREEN);
}

/** The encoder indices under a display, left to right. */
export function encodersOfScreen(screen: number): number[] {
  const first = screen * MASCHINE_ENCODERS_PER_SCREEN;
  return Array.from({ length: MASCHINE_ENCODERS_PER_SCREEN }, (_, i) => first + i);
}

// ──────────────────────────── pure readers ────────────────────────────

export function readMaschineData(node: { data?: unknown } | undefined): MaschineControlData {
  const d = node?.data;
  if (!d || typeof d !== 'object') return {};
  return d as MaschineControlData;
}

export function maschineName(node: { data?: unknown } | undefined): string {
  const name = readMaschineData(node).name;
  return typeof name === 'string' && name.trim().length > 0 ? name : 'Maschine Control';
}

/** Every maschineControl node in the patch, id-sorted, with its name. */
export function listMaschineControls(
  nodes: Record<string, ModuleNode | undefined>,
): Array<{ id: string; name: string }> {
  const out: Array<{ id: string; name: string }> = [];
  for (const [id, node] of Object.entries(nodes)) {
    if (!node || node.type !== MASCHINE_CONTROL_TYPE) continue;
    out.push({ id, name: maschineName(node) });
  }
  out.sort((a, b) => a.id.localeCompare(b.id));
  return out;
}

export function bindingAtEncoder(
  data: MaschineControlData,
  slot: number,
): ControlBinding | undefined {
  return data.slots?.[String(slot)];
}

/** The encoder a (moduleId, paramId) pointer occupies, or null. Lowest wins if
 *  a merge somehow left it in several. */
export function encoderForBinding(
  data: MaschineControlData,
  moduleId: string,
  paramId: string,
): number | null {
  let found: number | null = null;
  for (const [key, b] of Object.entries(data.slots ?? {})) {
    if (b.moduleId !== moduleId || b.paramId !== paramId) continue;
    const s = Number(key);
    if (!isEncoderIndex(s)) continue;
    if (found === null || s < found) found = s;
  }
  return found;
}

export function sourceAtScreen(data: MaschineControlData, screen: number): string | null {
  const id = data.screens?.[String(screen)]?.moduleId;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/** The screen a video module is shown on, or null. Lowest wins. */
export function screenForSource(data: MaschineControlData, moduleId: string): number | null {
  let found: number | null = null;
  for (const [key, b] of Object.entries(data.screens ?? {})) {
    if (b?.moduleId !== moduleId) continue;
    const s = Number(key);
    if (!isScreenIndex(s)) continue;
    if (found === null || s < found) found = s;
  }
  return found;
}

/** The displayed name of a slot: the custom name when set, else the param's. */
export function maschineSlotLabel(
  binding: { name?: string } | undefined,
  paramLabel: string,
): string {
  const custom = typeof binding?.name === 'string' ? binding.name.trim() : '';
  return custom.length > 0 ? custom : paramLabel;
}

// ─────────────────────── ydoc mutators (side-effecting) ───────────────────────

function mutateMaschine(id: string, fn: (data: MaschineControlData) => void): void {
  ydoc.transact(() => {
    const target = patch.nodes[id];
    if (!target || target.type !== MASCHINE_CONTROL_TYPE) return;
    if (!target.data) target.data = {};
    fn(target.data as MaschineControlData);
  }, LOCAL_ORIGIN);
}

/** Point encoder `slot` at (moduleId, paramId). A pointer lives on at most one
 *  encoder, so assigning it elsewhere MOVES it. */
export function assignEncoder(id: string, slot: number, moduleId: string, paramId: string): void {
  if (!isEncoderIndex(slot)) return;
  mutateMaschine(id, (data) => {
    if (!data.slots) data.slots = {};
    for (const [key, b] of Object.entries(data.slots)) {
      if (key !== String(slot) && b.moduleId === moduleId && b.paramId === paramId) {
        delete data.slots[key];
      }
    }
    data.slots[String(slot)] = { moduleId, paramId };
  });
}

export function clearEncoder(id: string, slot: number): void {
  mutateMaschine(id, (data) => {
    if (data.slots) delete data.slots[String(slot)];
  });
}

/** Set (or, with a blank string, clear) an encoder's custom display name. */
export function setEncoderName(id: string, slot: number, name: string): void {
  mutateMaschine(id, (data) => {
    const target = data.slots?.[String(slot)];
    if (!target) return;
    const trimmed = name.trim();
    if (trimmed.length > 0) target.name = trimmed;
    else delete target.name;
  });
}

/** Show video module `moduleId` on `screen`. A source lives on at most one
 *  screen, so assigning it to the other MOVES it. */
export function assignScreen(id: string, screen: number, moduleId: string): void {
  if (!isScreenIndex(screen)) return;
  mutateMaschine(id, (data) => {
    if (!data.screens) data.screens = {};
    for (const [key, b] of Object.entries(data.screens)) {
      if (key !== String(screen) && b?.moduleId === moduleId) delete data.screens[key];
    }
    data.screens[String(screen)] = { moduleId };
  });
}

export function clearScreen(id: string, screen: number): void {
  mutateMaschine(id, (data) => {
    if (data.screens) delete data.screens[String(screen)];
  });
}

/** Drop every encoder and screen pointer whose source module is gone. No-op (and
 *  no transaction) when nothing dangles. Returns how many were dropped. */
export function pruneMaschineDangling(id: string): number {
  const data = readMaschineData(patch.nodes[id]);
  const deadSlots = Object.values(data.slots ?? {}).filter((b) => !patch.nodes[b.moduleId]);
  const deadScreens = Object.values(data.screens ?? {}).filter(
    (b) => !b || !patch.nodes[b.moduleId],
  );
  const dead = deadSlots.length + deadScreens.length;
  if (dead === 0) return 0;
  mutateMaschine(id, (d) => {
    for (const [key, b] of Object.entries(d.slots ?? {})) {
      if (!patch.nodes[b.moduleId]) delete d.slots![key];
    }
    for (const [key, b] of Object.entries(d.screens ?? {})) {
      if (!b || !patch.nodes[b.moduleId]) delete d.screens![key];
    }
  });
  return dead;
}

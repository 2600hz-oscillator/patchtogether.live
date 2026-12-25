// MASCHINE CONTROL — the module's type, the panel's fixed numbers, and how to
// find the module in a rack.
//
// The Maschine+ follows the modes ($lib/control/maschine/maschine-modes.ts):
// what its knobs turn and its screens show comes from the lane, the mode and
// the 4-D encoder, never from anything stored on this node (owner ruling
// 2026-12-23 removed the hand-assigned encoders and screen pickers). A rack
// saved with the old `slots` / `screens` keys on the node still loads; the keys
// are simply not read.

import type { ModuleNode } from '$lib/graph/types';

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

export interface MaschineControlData {
  name?: string;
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

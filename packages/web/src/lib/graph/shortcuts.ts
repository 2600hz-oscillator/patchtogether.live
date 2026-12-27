// THE SHORTCUT TABLE. Every keyboard shortcut the app has, once: its keys, what
// it does in words a player would use, and when it is off.
//
// Three things read it and none of them types a key of its own:
//   - the handlers, through `hitShortcut` / `isShortcut` / `heldFor`
//   - the hints (top bar buttons, tooltips, tutorial), through `shortcutLabel`
//   - the `?` sheet (ui/help/ShortcutSheet.svelte), which draws the whole table
// `shortcuts.test.ts` scans the source both ways: a row no handler asks about
// fails, and so does a key or a hint typed outside this file.
//
// WHAT IS NOT IN HERE, ON PURPOSE:
//   - DOOM. While it is being played it takes the whole keyboard, `?` included,
//     in a capture listener that runs before any of ours. Its key handling
//     stays in its own files, and changing it needs the owner's explicit
//     approval. DOOM_KEYS below only DESCRIBES its keys for the sheet; nothing
//     handles a key from it, and a test checks it against DOOM's own map.
//   - BLOOD, NIBBLES and GIBRIBBON, for the same reason: a game's keys.
//   - NUMPAD+ and the GAMEPAD map: the player picks those keys themselves.
//   - Enter, Space, Esc and the arrows inside a menu, a list or a grid. That is
//     how the browser's own widgets work, not something to learn here.
//
// PURE: no Svelte, no imports. Playwright specs import it too.

export type ShortcutGroup = 'moving' | 'building' | 'playing' | 'clips' | 'patching' | 'controls';

/** The sheet's headings, in the order it shows them. */
export const SHORTCUT_GROUPS: readonly { id: ShortcutGroup; title: string }[] = [
  { id: 'moving', title: 'Moving around' },
  { id: 'building', title: 'Building' },
  { id: 'playing', title: 'Playing' },
  { id: 'clips', title: 'Clips' },
  { id: 'patching', title: 'Patching' },
  { id: 'controls', title: 'Knobs, faders and notes' },
];

/** Why a shortcut stands down for one key press. */
export type OffWhen =
  /** Focus is in a text box or a dropdown list. */
  | 'typing'
  /** Focus is in a text box. (A dropdown has no undo of its own.) */
  | 'text'
  /** Focus is in a dialog, where Space presses the button. */
  | 'dialog'
  /** Focus is inside a module in the rack. */
  | 'in-module'
  /** Something nearer to the key press already used it. */
  | 'used';

export interface KeyCombo {
  /** `KeyboardEvent.key`. Letters match in either case. */
  key: string;
  /** Cmd or Ctrl. Without it, a press with Cmd, Ctrl or Alt never matches. */
  mod?: true;
  /** true: Shift must be down. false: it must not be. Left out: either way. */
  shift?: boolean;
}

/** A modifier held while the mouse does something. */
export interface HeldCombo {
  held: 'shift' | 'alt' | 'mod';
  with: 'click' | 'wheel';
}

interface ShortcutRow {
  group: ShortcutGroup;
  /** What it does, in plain words. */
  does: string;
  /** Any one of these does it. */
  keys: readonly (KeyCombo | HeldCombo)[];
  /** What to print for a run of keys, where listing each would be silly. */
  shown?: string;
  off?: readonly OffWhen[];
}

const each = (...keys: string[]): KeyCombo[] => keys.map((key) => ({ key }));

const TABLE = {
  // ── moving around ────────────────────────────────────────────────────────
  lane: {
    group: 'moving',
    does: 'Go to that lane',
    keys: each('1', '2', '3', '4', '5', '6', '7', '8'),
    shown: '1 to 8',
    off: ['typing', 'in-module'],
  },
  'video-area': { group: 'moving', does: 'Go to the video area', keys: each('v'), off: ['typing', 'in-module'] },
  // Bare Tab by owner ruling (#1629); Shift-Tab stays the browser's.
  flip: {
    group: 'moving',
    does: 'Turn the rack round to see the cables, and back. If a pane is open, it turns the panes',
    keys: [{ key: 'Tab', shift: false }],
    off: ['typing'],
  },
  'pane-zoom': {
    group: 'moving',
    does: 'Make the pane under the mouse bigger or smaller',
    keys: [{ held: 'mod', with: 'wheel' }],
  },
  close: {
    group: 'moving',
    does: 'Close the menu or picture on top. Press it again to close every pane',
    keys: each('Escape'),
    off: ['typing', 'used'],
  },
  sheet: { group: 'moving', does: 'Open and close this list', keys: each('?'), off: ['typing'] },
  'wiring-key': {
    group: 'moving',
    does: 'Show how a new rack is wired',
    keys: each('k'),
    off: ['typing'],
  },
  tutorial: { group: 'moving', does: 'Show or hide the tutorial', keys: each('t'), off: ['typing'] },
  'tutorial-step': {
    group: 'moving',
    does: 'Go a step back or on, while the tutorial is up',
    keys: each('ArrowLeft', 'ArrowRight'),
    off: ['typing'],
  },

  // ── building ─────────────────────────────────────────────────────────────
  'add-module': {
    group: 'building',
    does: 'Add a module in the middle of the view',
    keys: each('a'),
    off: ['typing'],
  },
  'add-first': {
    group: 'building',
    does: 'Add the first module in the list, while you search for one',
    keys: each('Enter'),
  },
  rename: {
    group: 'building',
    does: 'Rename the module whose name you clicked',
    keys: each('Enter'),
  },
  delete: {
    group: 'building',
    does: 'Delete what is selected',
    keys: each('Delete', 'Backspace'),
    off: ['typing'],
  },
  undo: { group: 'building', does: 'Undo', keys: [{ key: 'z', mod: true, shift: false }], off: ['text'] },
  redo: {
    group: 'building',
    does: 'Redo',
    keys: [
      { key: 'z', mod: true, shift: true },
      { key: 'y', mod: true },
    ],
    off: ['text'],
  },

  // ── playing ──────────────────────────────────────────────────────────────
  play: {
    group: 'playing',
    does: 'Play and stop',
    keys: [{ key: ' ', shift: false }],
    off: ['typing', 'dialog', 'used'],
  },
  mixer: { group: 'playing', does: 'Open or close the mixer', keys: each('m'), off: ['typing'] },
  synesthesia: { group: 'playing', does: 'Open or close synesthesia', keys: each('s'), off: ['typing'] },
  electra: { group: 'playing', does: 'Open or close Electra Control', keys: each('e'), off: ['typing'] },

  // ── clips ────────────────────────────────────────────────────────────────
  'clip-player': { group: 'clips', does: 'Open or close the clip player', keys: each('c'), off: ['typing'] },
  'clip-now': {
    group: 'clips',
    does: 'Start or stop a clip, a scene or a lane right away, not at the end of its loop',
    keys: [{ held: 'shift', with: 'click' }],
  },
  'clip-tie': {
    group: 'clips',
    does: 'On the Edit tab: hold the picked note through to this square',
    keys: [{ held: 'shift', with: 'click' }],
  },
  'clip-velocity': {
    group: 'clips',
    does: 'On the Edit tab: change how hard a note plays',
    keys: [{ held: 'alt', with: 'click' }],
  },

  'clip-jump': {
    group: 'clips',
    does: 'On the Edit tab, on ‹ or ›: go eight clips back or on',
    keys: [{ held: 'shift', with: 'click' }],
  },
  'clip-rate-back': {
    group: 'clips',
    does: "On a lane's rate: go to the slower one",
    keys: [{ held: 'shift', with: 'click' }],
  },

  // ── patching ─────────────────────────────────────────────────────────────
  'drop-cable': { group: 'patching', does: 'Let go of the cable you are carrying', keys: each('Escape') },
  'bay-flip': {
    group: 'patching',
    does: 'In the patch bay: swap which module feeds which',
    keys: [{ key: 'Tab', shift: false }],
    off: ['typing'],
  },
  'bay-patch': {
    group: 'patching',
    does: 'In the patch bay: make the cables you picked',
    keys: [{ key: 'Enter', shift: false }],
    off: ['typing'],
  },
  'bay-close': {
    group: 'patching',
    does: 'In the patch bay: close it and change nothing',
    keys: each('Escape'),
    off: ['typing'],
  },

  // ── a control that has focus (click it first) ────────────────────────────
  'knob-step': {
    group: 'controls',
    does: 'Turn the knob or fader you clicked, a little at a time',
    keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].map((key) => ({ key, shift: false })),
    shown: 'Arrow keys',
  },
  'knob-fine': {
    group: 'controls',
    does: 'Turn it in tiny steps',
    keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].map((key) => ({ key, shift: true })),
    shown: 'Shift+Arrow keys',
  },
  'knob-page': { group: 'controls', does: 'Turn it in big steps', keys: each('PageUp', 'PageDown') },
  'knob-ends': { group: 'controls', does: 'Turn it all the way down or up', keys: each('Home', 'End') },
  'knob-type': { group: 'controls', does: 'Type a value for it', keys: each('Enter') },
  'note-move': {
    group: 'controls',
    does: 'In score: move the picked note up or down',
    keys: each('ArrowUp', 'ArrowDown'),
  },
  'note-sharp': { group: 'controls', does: 'In score: make it sharp, or not', keys: each('#') },
  'note-flat': { group: 'controls', does: 'In score: make it flat, or not', keys: each('b') },
  'note-delete': {
    group: 'controls',
    does: 'In score and phases: delete the picked note or point',
    keys: each('Delete', 'Backspace'),
  },
  'pad-clear': {
    group: 'controls',
    does: 'In gamepad: put a button or stick back to how it was',
    keys: [{ held: 'alt', with: 'click' }],
  },
} as const satisfies Record<string, ShortcutRow>;

export type ShortcutId = keyof typeof TABLE;
export interface Shortcut extends ShortcutRow {
  id: ShortcutId;
}

const ROWS: Readonly<Record<ShortcutId, ShortcutRow>> = TABLE;

/** The whole table, in the order the sheet shows it. */
export const SHORTCUTS: readonly Shortcut[] = (Object.keys(TABLE) as ShortcutId[]).map((id) => ({
  id,
  ...ROWS[id],
}));

/** The sheet's closing lines: when a shortcut does nothing, and why. */
export const SHORTCUT_OFF_NOTES: readonly string[] = [
  'While you type in a box, the keys go into the box.',
  'A knob or fader you clicked keeps the arrows, Enter and Space. Letters and numbers still work.',
  'After you click something else inside a module in the rack, 1 to 8 and V are off. Click an empty part of the rack to get them back.',
  'In Doom, Blood, Nibbles and Gibribbon the keys play the game. That includes ?. Click outside the game to get them back.',
  'While a TWOTRACKS is recording, Delete leaves it in place and tells you why. Stop the recording first.',
  'While this list or a question is up, the rest are off.',
];

/** What the keys do while DOOM has the keyboard. Reading matter for the sheet,
 *  never a binding. `codes` are the entries of DOOM's own map it describes. */
export const DOOM_KEYS: readonly { keys: readonly string[]; does: string; codes: readonly string[] }[] = [
  {
    keys: ['Arrow keys', 'W A S D'],
    does: 'Move',
    codes: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD'],
  },
  { keys: ['F', 'Ctrl'], does: 'Fire', codes: ['KeyF', 'ControlLeft', 'ControlRight'] },
  { keys: ['Space', 'E'], does: 'Open a door, press a switch', codes: ['Space', 'KeyE'] },
  { keys: ['Shift'], does: 'Run', codes: ['ShiftLeft', 'ShiftRight'] },
  { keys: ['Esc'], does: 'Give the keyboard back to the rack', codes: ['Escape'] },
];

// ── matching ───────────────────────────────────────────────────────────────

/** The parts of a keyboard or mouse event the table looks at. Structural, so
 *  tests need no DOM. */
export interface KeyEventLike {
  key?: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: unknown;
  defaultPrevented?: boolean;
}

const isHeld = (k: KeyCombo | HeldCombo): k is HeldCombo => 'held' in k;

function comboHit(k: KeyCombo, e: KeyEventLike): boolean {
  const mod = !!(e.metaKey || e.ctrlKey);
  if (k.mod ? !mod : mod || e.altKey) return false;
  if (k.shift !== undefined && k.shift !== !!e.shiftKey) return false;
  // Some keyboards report Space only by its place on the board.
  if (k.key === ' ' && e.code === 'Space') return true;
  return typeof e.key === 'string' && e.key.toLowerCase() === k.key.toLowerCase();
}

/** Are these the shortcut's keys? Says nothing about whether it is off. */
export function isShortcut(id: ShortcutId, e: KeyEventLike): boolean {
  return ROWS[id].keys.some((k) => !isHeld(k) && comboHit(k, e));
}

/** Is the shortcut's modifier down for this click or wheel turn? */
export function heldFor(id: ShortcutId, e: KeyEventLike): boolean {
  return ROWS[id].keys.some(
    (k) =>
      isHeld(k) &&
      (k.held === 'shift' ? !!e.shiftKey : k.held === 'alt' ? !!e.altKey : !!(e.metaKey || e.ctrlKey)),
  );
}

/** Minimal event-target shape for the typing guard. */
export interface TypingTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
}

/**
 * True when a key landed in an <input>, <textarea>, <select> or
 * contenteditable, where every single-letter shortcut must stay inert so that
 * typing "mec" into a name box does not open three panes.
 */
export function isTypingTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const t = target as TypingTargetLike;
  const tag = typeof t.tagName === 'string' ? t.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return t.isContentEditable === true;
}

function inside(target: unknown, selector: string): boolean {
  const el = target as { closest?: (s: string) => unknown } | null | undefined;
  return typeof el?.closest === 'function' && !!el.closest(selector);
}

const OFF: Record<OffWhen, (e: KeyEventLike) => boolean> = {
  typing: (e) => isTypingTarget(e.target),
  text: (e) =>
    isTypingTarget(e.target) && (e.target as TypingTargetLike).tagName?.toUpperCase() !== 'SELECT',
  dialog: (e) => inside(e.target, 'dialog, [role="dialog"]'),
  // Asked of what has focus, not of the target: a control that hands its key
  // over lets go of focus first, and the press must then count as the rack's.
  'in-module': () => typeof document !== 'undefined' && inside(document.activeElement, '.svelte-flow__node'),
  used: (e) => !!e.defaultPrevented,
};

/** Is this press the shortcut, and is the shortcut on right now? */
export function hitShortcut(id: ShortcutId, e: KeyEventLike): boolean {
  return isShortcut(id, e) && !(ROWS[id].off ?? []).some((when) => OFF[when](e));
}

/** Which of these shortcuts is this press, if any? */
export function matchShortcut<Id extends ShortcutId>(e: KeyEventLike, ids: readonly Id[]): Id | null {
  return ids.find((id) => hitShortcut(id, e)) ?? null;
}

/** The bare `KeyboardEvent.key` names, for a library that does its own
 *  matching (the canvas's delete key) and for `aria-keyshortcuts`. */
export function shortcutKeys(id: ShortcutId): string[] {
  return ROWS[id].keys.flatMap((k) => (isHeld(k) ? [] : [k.key]));
}

/** The one key of a one-key shortcut, as it arrives in an event. */
export function shortcutKey(id: ShortcutId): string {
  return shortcutKeys(id)[0]!;
}

// ── words for keys ─────────────────────────────────────────────────────────

export function isMac(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
}

const KEY_NAMES: Readonly<Record<string, string>> = {
  ' ': 'Space',
  Escape: 'Esc',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
};

function comboLabel(k: KeyCombo | HeldCombo, mac: boolean): string {
  const mod = mac ? 'Cmd' : 'Ctrl';
  if (isHeld(k)) {
    const held = k.held === 'shift' ? 'Shift' : k.held === 'alt' ? (mac ? 'Option' : 'Alt') : mod;
    return `${held}-${k.with}`;
  }
  const name = KEY_NAMES[k.key] ?? (k.key.length === 1 ? k.key.toUpperCase() : k.key);
  return [k.mod ? mod : '', k.shift ? 'Shift' : '', name].filter(Boolean).join('+');
}

/** Each way to press it, as printed: `['Cmd+Shift+Z', 'Cmd+Y']`. */
export function shortcutLabels(id: ShortcutId, mac: boolean = isMac()): string[] {
  const row = ROWS[id];
  return row.shown ? [row.shown] : row.keys.map((k) => comboLabel(k, mac));
}

/** The first way to press it, for a tooltip or a button. */
export function shortcutLabel(id: ShortcutId, mac: boolean = isMac()): string {
  return shortcutLabels(id, mac)[0]!;
}

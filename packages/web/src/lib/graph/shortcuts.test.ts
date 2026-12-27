// The shortcut table against the source, both ways: nothing outside the table
// names a key, and nothing in the table is left without a handler.
//
// ⚠ WHAT THIS CANNOT SEE. It reads source text: that a handler ASKS about a row,
// not that it then does what the row says. `shortcut-sheet.spec.ts` presses the
// keys in a browser for that.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { KEY_FOR_KEYBOARD_CODE } from '$lib/doom/doomkeys';
import { COLUMN_COUNT } from './channel-columns';
import { GLOBAL_HOTKEY_HINTS, WORKFLOW_PINNED_MODULES } from './workflow-pins';
import {
  DOOM_KEYS,
  SHORTCUTS,
  SHORTCUT_GROUPS,
  SHORTCUT_OFF_NOTES,
  heldFor,
  hitShortcut,
  isShortcut,
  shortcutKeys,
  shortcutLabels,
  type ShortcutId,
} from './shortcuts';

const LIB = join(import.meta.dirname, '..');
const TABLE_FILE = 'graph/shortcuts.ts';

/** Surfaces whose keys are the game's or the player's own. Each reason is in
 *  the header of shortcuts.ts. */
const OWN_KEYS = [/^doom\//, /\/doom\//, /^blood\//, /\/blood\//, /\/gibribbon\//, /\/numpadPlus\//, /numpad-plus/];

function sources(dir: string, out: string[] = []): string[] {
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, d.name);
    if (d.isDirectory()) sources(p, out);
    else if (/\.(svelte|ts)$/.test(d.name) && !/\.test\.ts$/.test(d.name)) out.push(p);
  }
  return out;
}
/** Comments out: a comment may say "Tab" as often as it likes. */
const code = (s: string): string =>
  s
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const FILES = sources(LIB)
  .map((p) => ({ file: relative(LIB, p).replaceAll('\\', '/'), src: code(readFileSync(p, 'utf8')) }))
  .filter((f) => f.file !== TABLE_FILE && !OWN_KEYS.some((r) => r.test(f.file)));

/** Row ids a piece of source asks about in a handler. */
function handled(src: string): string[] {
  const ids: string[] = [];
  for (const m of src.matchAll(/\b(?:hitShortcut|isShortcut|heldFor|shortcutKeys)\(\s*'([\w-]+)'/g)) ids.push(m[1]!);
  for (const m of src.matchAll(/\bmatchShortcut\([^[]*\[([^\]]*)\]/g))
    for (const id of m[1]!.matchAll(/'([\w-]+)'/g)) ids.push(id[1]!);
  return ids;
}

/** Keys a player would call a shortcut, compared by hand. Enter, Space, Esc,
 *  Tab, Home, End, Page Up and Down and the arrows are how a browser widget
 *  works, so only the files in STRICT may not use those. */
const WIDGET_KEY = /^(Enter| |Space|Escape|Tab|Home|End|Page\w+|Arrow\w+)$/;
const LOOKS_LIKE_KEY = /^(.|Enter|Space|Escape|Tab|Home|End|Arrow\w+|Delete|Backspace|Page\w+|F\d+|Key[A-Z]|Digit\d)$/;
const STRICT = ['ui/Canvas.svelte', 'ui/workflow/WorkflowTopbar.svelte', 'ui/patch-drop/DropPatchModal.svelte'];

function typedKeys(file: string, src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/\b(?:e|ev|event|evt)\.(?:key|code)(?:\.toLowerCase\(\))?\s*[!=]==?\s*'([^']+)'/g)) {
    const key = m[1]!;
    if (!LOOKS_LIKE_KEY.test(key)) continue;
    if (STRICT.includes(file) || !WIDGET_KEY.test(key)) out.push(`${file}: ${key}`);
  }
  return out;
}

/** Hints typed by hand: a key in <kbd>, in brackets at the end of a tooltip,
 *  after "press", or a Cmd or Ctrl anywhere in a string. What the app shows
 *  while you play (`ui/`); the manual pages are prose and are not scanned. */
function typedHints(file: string, src: string): string[] {
  if (!file.startsWith('ui/')) return [];
  const out: string[] = [];
  const NAME = '(?:Space|Tab|Esc|Enter|Delete|[A-Z?])';
  for (const r of [
    new RegExp(`<kbd>\\s*[^{<\\s][^<]*</kbd>`, 'g'),
    new RegExp(`title=["'{\`][^\\n]*\\(${NAME}\\)`, 'g'),
    new RegExp(`['"\`>][^'"\`\\n]*\\b[Pp]ress (?!Enter)${NAME}\\b(?! or)`, 'g'),
    /['"`>][^'"`\n]*\b(?:Cmd|Ctrl|⌘)\b[-+ /][^'"`\n]*/g,
    /['"`>][^'"`\n]*\b(?:[Aa]lt|[Ss]hift)-click\b/g,
  ])
    for (const m of src.matchAll(r)) out.push(`${file}: ${m[0].trim().slice(0, 90)}`);
  return out;
}

describe('the table and the handlers', () => {
  it('every row has a handler, and every handler names a row', () => {
    const asked = new Set(FILES.flatMap((f) => handled(f.src)));
    expect([...asked].sort()).toEqual(SHORTCUTS.map((s) => s.id).sort());
  });

  it('no handler compares a key by hand', () => {
    expect(FILES.flatMap((f) => typedKeys(f.file, f.src))).toEqual([]);
  });

  it('no hint names a key by hand', () => {
    expect(FILES.flatMap((f) => typedHints(f.file, f.src))).toEqual([]);
  });

  it('every hint and every pinned pane is a rack shortcut with a handler in the canvas', () => {
    const canvas = new Set(handled(FILES.find((f) => f.file === 'ui/Canvas.svelte')!.src));
    const help = new Set(handled(FILES.find((f) => f.file === 'ui/help/help-overlay.svelte.ts')!.src));
    for (const id of [...GLOBAL_HOTKEY_HINTS.map((h) => h.id), ...WORKFLOW_PINNED_MODULES.map((s) => s.shortcut)])
      expect(canvas.has(id) || help.has(id), id).toBe(true);
  });

  // The scans must be able to fail.
  it('the scans see what they are for', () => {
    expect(handled(`if (hitShortcut('mixer', e)) {} matchShortcut(e, ['undo', 'redo'])`)).toEqual(['mixer', 'undo', 'redo']);
    expect(typedKeys('ui/x.svelte', `if (e.key === 'm') a(); if (ev.key === 'Delete') b(); if (e.key === 'Enter') c();`)).toEqual([
      'ui/x.svelte: m',
      'ui/x.svelte: Delete',
    ]);
    expect(typedKeys('ui/Canvas.svelte', `if (e.key !== 'Escape') return;`)).toHaveLength(1);
    expect(typedHints('ui/x', `<kbd>tab</kbd>`)).toHaveLength(1);
    expect(typedHints('ui/x', `title="Close (Esc)"`)).toHaveLength(1);
    expect(typedHints('ui/x', `'Then press C.'`)).toHaveLength(1);
    expect(typedHints('ui/x', `'Cmd-Z undoes it'`)).toHaveLength(1);
    expect(typedHints('ui/x', '<kbd>{key}</kbd> `Press ${CLIPS}`')).toEqual([]);
  });
});

describe('the table itself', () => {
  /** Rows heard by the rack at large. The rest belong to one place, which has
   *  the focus or is on top while they work. */
  const RACK: ShortcutId[] = [
    'lane', 'video-area', 'flip', 'close', 'sheet', 'wiring-key', 'tutorial', 'tutorial-step', 'add-module',
    'delete', 'undo', 'redo', 'play', 'mixer', 'synesthesia', 'electra', 'clip-player',
  ];

  it('no press means two things to the rack', () => {
    const presses = SHORTCUTS.flatMap((s) => shortcutKeys(s.id))
      .flatMap((key) => [key, key.toUpperCase()])
      .flatMap((key) => [{}, { shiftKey: true }, { metaKey: true }, { metaKey: true, shiftKey: true }].map((m) => ({ key, ...m })));
    for (const e of presses) {
      const hits = RACK.filter((id) => isShortcut(id, e));
      expect(hits.length, `${JSON.stringify(e)}: ${hits.join(', ')}`).toBeLessThanOrEqual(1);
    }
  });

  it('has a lane key for each lane', () => {
    expect(shortcutKeys('lane')).toEqual(Array.from({ length: COLUMN_COUNT }, (_, i) => String(i + 1)));
    expect(shortcutLabels('lane')).toEqual([`1 to ${COLUMN_COUNT}`]);
  });

  it('Space is bare only, and may arrive as a place on the board', () => {
    expect(isShortcut('play', { key: ' ' })).toBe(true);
    expect(isShortcut('play', { key: 'Unidentified', code: 'Space' })).toBe(true);
    for (const mod of ['metaKey', 'ctrlKey', 'altKey', 'shiftKey'])
      expect(isShortcut('play', { key: ' ', [mod]: true }), mod).toBe(false);
  });

  it('a letter works with Shift or Caps Lock, never with Cmd, Ctrl or Alt', () => {
    expect(isShortcut('mixer', { key: 'M', shiftKey: true })).toBe(true);
    for (const mod of ['metaKey', 'ctrlKey', 'altKey'])
      expect(isShortcut('mixer', { key: 'm', [mod]: true }), mod).toBe(false);
  });

  it('undo and redo take Cmd or Ctrl, and Shift tells them apart', () => {
    for (const mod of ['metaKey', 'ctrlKey']) {
      expect(isShortcut('undo', { key: 'z', [mod]: true })).toBe(true);
      expect(isShortcut('undo', { key: 'Z', [mod]: true, shiftKey: true })).toBe(false);
      expect(isShortcut('redo', { key: 'Z', [mod]: true, shiftKey: true })).toBe(true);
      expect(isShortcut('redo', { key: 'y', [mod]: true })).toBe(true);
    }
    expect(isShortcut('undo', { key: 'z' })).toBe(false);
  });

  it('reads a held key on a click or a wheel turn', () => {
    expect(heldFor('clip-now', { shiftKey: true })).toBe(true);
    expect(heldFor('clip-now', { altKey: true })).toBe(false);
    expect(heldFor('clip-velocity', { altKey: true })).toBe(true);
    expect(heldFor('pane-zoom', { ctrlKey: true })).toBe(true);
    expect(heldFor('pane-zoom', { metaKey: true })).toBe(true);
    expect(isShortcut('clip-now', { shiftKey: true, key: 'Shift' })).toBe(false);
  });
});

describe('when a shortcut is off', () => {
  const field = { tagName: 'INPUT' };
  const list = { tagName: 'SELECT' };
  const inDialog = { tagName: 'BUTTON', closest: (s: string) => s.includes('dialog') };

  it('typing', () => {
    expect(hitShortcut('mixer', { key: 'm' })).toBe(true);
    expect(hitShortcut('mixer', { key: 'm', target: field })).toBe(false);
    expect(hitShortcut('sheet', { key: '?', shiftKey: true, target: field })).toBe(false);
    expect(hitShortcut('undo', { key: 'z', metaKey: true, target: field })).toBe(false);
    // A dropdown has no undo of its own, so the rack's still works there.
    expect(hitShortcut('undo', { key: 'z', metaKey: true, target: list })).toBe(true);
    expect(hitShortcut('mixer', { key: 'm', target: list })).toBe(false);
  });

  it('Space in a dialog, or already used by the control that has focus', () => {
    expect(hitShortcut('play', { key: ' ', target: inDialog })).toBe(false);
    expect(hitShortcut('play', { key: ' ', defaultPrevented: true })).toBe(false);
    expect(hitShortcut('play', { key: ' ' })).toBe(true);
  });

  it('Esc that already closed something nearer', () => {
    expect(hitShortcut('close', { key: 'Escape' })).toBe(true);
    expect(hitShortcut('close', { key: 'Escape', defaultPrevented: true })).toBe(false);
  });
});

describe('the words', () => {
  it('says Cmd and Option on a Mac, Ctrl and Alt elsewhere', () => {
    expect(shortcutLabels('undo', true)).toEqual(['Cmd+Z']);
    expect(shortcutLabels('undo', false)).toEqual(['Ctrl+Z']);
    expect(shortcutLabels('redo', true)).toEqual(['Cmd+Shift+Z', 'Cmd+Y']);
    expect(shortcutLabels('pane-zoom', false)).toEqual(['Ctrl-wheel']);
    expect(shortcutLabels('clip-velocity', true)).toEqual(['Option-click']);
    expect(shortcutLabels('clip-velocity', false)).toEqual(['Alt-click']);
    expect(shortcutLabels('play', true)).toEqual(['Space']);
  });

  it('every group has rows, and every row a group', () => {
    const ids = SHORTCUT_GROUPS.map((g) => g.id);
    expect(ids.filter((id) => !SHORTCUTS.some((s) => s.group === id))).toEqual([]);
    expect(SHORTCUTS.filter((s) => !ids.includes(s.group))).toEqual([]);
  });

  it('no dashes, exclamation marks or filler', () => {
    const words = [...SHORTCUTS.map((s) => s.does), ...SHORTCUT_OFF_NOTES, ...DOOM_KEYS.map((k) => k.does)];
    for (const w of words) expect(w).not.toMatch(/[—–!]|\b(simply|just|easily)\b/i);
  });

  // The sheet describes DOOM; it does not bind it. This only fails if DOOM's
  // own map stops having a key the sheet names.
  it('what it says about DOOM is in DOOM\'s own key map', () => {
    for (const row of DOOM_KEYS)
      for (const c of row.codes) expect(KEY_FOR_KEYBOARD_CODE, `${row.does}: ${c}`).toHaveProperty(c);
    const of = (does: string) => [
      ...new Set(DOOM_KEYS.find((k) => k.does === does)!.codes.map((c) => KEY_FOR_KEYBOARD_CODE[c])),
    ];
    // Each of these is one action in the game, whichever key asks for it.
    for (const one of ['Fire', 'Open a door, press a switch', 'Run']) expect(of(one), one).toHaveLength(1);
  });
});

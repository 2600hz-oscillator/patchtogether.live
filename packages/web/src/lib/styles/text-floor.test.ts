// THE TEXT FLOOR — no text a player is meant to read is drawn under 10 px at
// 100% zoom — and the FAINT INK, which has to be readable where it is used.
//
// Every size in the app that could be smaller reads `max(<size>, var(--text-floor))`,
// so the floor is one number in tokens.css. This test reads every stylesheet,
// component style, SVG `font-size` attribute and canvas `.font` in the app and
// fails on a new one under the floor.
//
// WHAT IT CANNOT SEE: an SVG label's size is in the units of its drawing, so a
// 10 there may be drawn smaller; and a rule cannot say whether its text still
// fits its box. The face pictures cover both, and `workflow-shell-faces.spec.ts`
// measures the drawn size of every face's text.

import { readFileSync, readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PALETTES } from '$lib/ui/skins';

const SRC = resolve(import.meta.dirname, '../..');
const TOKENS = readFileSync(resolve(SRC, 'lib/styles/tokens.css'), 'utf8');
const FLOOR = 10;
/** The page's root size, which every `rem` multiplies. It is NOT 16. */
const ROOT_PX = Number(
  /\nhtml,\s*body\s*\{[^}]*font-size:\s*(\d+)px/.exec(readFileSync(resolve(SRC, 'routes/global.css'), 'utf8'))![1],
);

/** Text that is allowed to be smaller, each with the reason. */
const EXEMPT: Record<string, string> = {
  // Not ours to change in this rule.
  'lib/ui/modules/doom/': "DOOM's own files change only with the owner's approval",
  'routes/docs/modules/doom-multiplayer/': "DOOM's own page, same rule",
  // Drawn sizes the component itself holds at 10 px or more.
  'lib/ui/modules/dx7/Dx7AlgorithmGlyph.svelte': 'diagram units; digits are left out under 10 px drawn',
  'lib/ui/modules/dx7/Dx7OperatorMap.svelte': 'diagram units; the map asks for the width that draws 10 px',
  // Pictures, not interface text.
  'lib/audio/modules/frogger.ts': 'the game picture',
  'lib/audio/modules/modtris.ts': 'the game picture',
  // The WebGL attestation covers these two files; a change there needs a new one.
  'lib/ui/modules/cube/CubeVizSurface.svelte': 'canvas axis labels, 9 px',
  'lib/ui/modules/wavesculpt/WavesculptVizSurface.svelte': 'canvas axis labels, 9 px',
};

interface Rule {
  line: number;
  text: string;
}

/** The px a size comes to, or null when this reader cannot tell. */
function px(size: string): number | null {
  const m = /^(\d*\.?\d+)(px|rem|em|%)?$/.exec(size.trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (m[2] === 'rem') return n * ROOT_PX;
  // An em or a percentage under 1 can take any parent under the floor.
  if (m[2] === 'em') return n >= 1 ? FLOOR : 0;
  if (m[2] === '%') return n >= 100 ? FLOOR : 0;
  return n;
}

/** Is this CSS size able to come out under the floor? */
function isUnder(value: string): boolean {
  const v = value.trim();
  if (/^max\(.*var\(--text-floor\)\s*\)$/.test(v)) return false;
  // Any literal px/rem/em in a calc()/clamp()/var() fallback counts.
  if (/^(calc|clamp|min|max|var)\(/.test(v)) {
    if (/^max\(/.test(v)) {
      const args = v.slice(4, -1).split(',').map(px);
      if (args.some((a) => a !== null && a >= FLOOR)) return false;
    }
    return [...v.matchAll(/(?<![\w.-])(\d*\.?\d+)(px|rem|em)\b/g)].some((m) => {
      const n = px(m[0]);
      return n !== null && n > 0 ? n < FLOOR : n === 0;
    });
  }
  const n = px(v);
  return n !== null && n < FLOOR;
}

const blank = (s: string) => s.replace(/[^\n]/g, ' ');

/** Every rule in `source` that draws text under the floor. */
export function underFloor(source: string, file: string): Rule[] {
  const src = source
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/(^|\s)\/\/[^\n]*/g, blank);
  const out: Rule[] = [];
  const hit = (index: number, text: string) =>
    out.push({ line: src.slice(0, index).split('\n').length, text: text.trim() });

  for (const m of src.matchAll(/font-size\s*:\s*([^;}"'\n]+)/g)) if (isUnder(m[1])) hit(m.index, m[0]);
  // `font:` shorthand: the size is the first length, before `/line-height`.
  for (const m of src.matchAll(/(?<![\w-])font\s*:\s*([^;}\n]+)/g)) {
    const size = /(?:^|\s)((?:max|min|calc|clamp|var)\((?:[^()]|\([^()]*\))*\)|\d*\.?\d+(?:px|rem|em|%))/.exec(m[1]);
    if (size && isUnder(size[1])) hit(m.index, m[0]);
  }
  for (const m of src.matchAll(/font-size=["{]+([\d.]+)["}]+/g)) if (Number(m[1]) < FLOOR) hit(m.index, m[0]);
  for (const m of src.matchAll(/\.font\s*=\s*['"`]([^'"`]*)/g)) {
    const size = /(?<![\w.])(\d*\.?\d+)px|\$\{\s*(\d*\.?\d+)\s*\*[^}]*\}px/.exec(m[1]);
    if (size && Number(size[1] ?? size[2]) < FLOOR) hit(m.index, m[0]);
  }
  if (file.endsWith('tokens.css')) {
    for (const m of src.matchAll(/--t-(?!title-weight)[\w-]+\s*:\s*([^;]+);/g)) if (isUnder(m[1])) hit(m.index, m[0]);
  }
  return out;
}

function files(dir: string, acc: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = resolve(dir, e.name);
    if (e.isDirectory()) files(p, acc);
    else if (/\.(svelte|css|ts)$/.test(e.name) && !/\.test\.ts$|\.d\.ts$/.test(e.name)) acc.push(p);
  }
  return acc;
}

describe('the text floor', () => {
  const all = files(SRC).map((p) => ({ file: relative(SRC, p), src: readFileSync(p, 'utf8') }));

  it('the floor is 10 px, once', () => {
    expect(TOKENS).toMatch(new RegExp(`--text-floor: ${FLOOR}px;`));
    const redefined = all.filter((f) => /--text-floor\s*:/.test(f.src)).map((f) => f.file);
    expect(redefined).toEqual(['lib/styles/tokens.css']);
  });

  it('no text in the app is under it', () => {
    const bad = all
      .filter((f) => !Object.keys(EXEMPT).some((e) => f.file.startsWith(e)))
      .flatMap((f) => underFloor(f.src, f.file).map((r) => `${f.file}:${r.line}  ${r.text}`));
    expect(bad, 'write max(<size>, var(--text-floor)), and make room for it').toEqual([]);
  });

  it('a rem is measured from the page root, which is 14 px', () => {
    expect(ROOT_PX).toBe(14);
    expect(underFloor('.a { font-size: 0.7rem; }', 'x.svelte')).toHaveLength(1);
    expect(underFloor('.a { font-size: 0.72rem; }', 'x.svelte')).toHaveLength(0);
  });

  it('the scan reads the app: many files, and hundreds of floored rules', () => {
    expect(all.length).toBeGreaterThan(500);
    const floored = all.reduce((n, f) => n + (f.src.match(/var\(--text-floor\)/g)?.length ?? 0), 0);
    expect(floored).toBeGreaterThan(300);
  });

  it('every exemption still names a file with small text in it', () => {
    for (const e of Object.keys(EXEMPT)) {
      const hits = all.filter((f) => f.file.startsWith(e)).flatMap((f) => underFloor(f.src, f.file));
      expect(hits.length, e).toBeGreaterThan(0);
    }
  });

  it('NEGATIVE CONTROL: each way of writing small text is caught', () => {
    const caught = (css: string, file = 'x.svelte') => underFloor(css, file).length > 0;
    for (const css of [
      '.a { font-size: 9px; }',
      '.a { font-size: 0.6rem }',
      '.a { font-size: 0.9em; }',
      '.a { font-size: 80%; }',
      '.a { font-size: calc(9px * var(--k)); }',
      '.a { font-size: var(--t-badge, 8.5px); }',
      '.a { font-size: max(7px, 9px); }',
      '.a { font: 700 9px var(--mono); }',
      '.a { font: 600 9.5px/1 var(--mono); }',
      '.a {\n  font:\n    600 9px ui-monospace,\n    monospace;\n}',
      '<text font-size="8">x</text>',
      '<b style="font-size: 9px">x</b>',
      "ctx.font = '9px monospace';",
      'ctx.font = `700 ${9 * k}px monospace`;',
    ]) {
      expect(caught(css), css).toBe(true);
    }
    expect(caught(':root { --t-badge: 8.5px; }', 'tokens.css'), 'a type token').toBe(true);
    for (const css of [
      '.a { font-size: 10px; }',
      '.a { font-size: max(9px, var(--text-floor)); }',
      '.a { font-size: 1.1em; }',
      '.a { font: 700 max(8px, var(--text-floor))/1 var(--mono); }',
      '.a { font: inherit; }',
      '/* .a { font-size: 9px; } */',
      '.a { width: 9px; }',
    ]) {
      expect(caught(css), css).toBe(false);
    }
  });
});

// ── the faint ink ───────────────────────────────────────────────────────────

const token = (name: string) => new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(TOKENS)![1]!;
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe('the faint ink', () => {
  const ink = token('--ink-faint');
  // WCAG AA for small text. Everything written in this ink is small.
  const AIM = 4.5;

  it('reads on every surface it is used on', () => {
    for (const s of ['--surface-3', '--surface-2', '--surface-1', '--module-bg', '--module-bg-deep', '--jackrail-bg']) {
      expect(contrast(ink, token(s)), s).toBeGreaterThanOrEqual(AIM);
    }
  });

  it('reads on the module panel of every palette', () => {
    expect(PALETTES.length).toBeGreaterThan(3);
    for (const p of PALETTES) {
      expect(contrast(ink, p.vars['--module-bg']!), p.id).toBeGreaterThanOrEqual(AIM);
    }
  });

  it('stays quieter than the dim ink, and is defined once', () => {
    expect(luminance(ink)).toBeLessThan(luminance(token('--text-dim')));
    const defs = files(SRC).filter((p) => /--ink-faint\s*:/.test(readFileSync(p, 'utf8')));
    expect(defs.map((p) => relative(SRC, p))).toEqual(['lib/styles/tokens.css']);
  });

  it('NEGATIVE CONTROL: the old ink fails', () => {
    expect(contrast('#646c77', token('--surface-3'))).toBeLessThan(3);
  });
});

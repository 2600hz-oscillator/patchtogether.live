// Every plain `.css` file under src/ must parse as CSS.
//
// A `<style>` block in a component goes through the Svelte compiler, which
// rejects a broken selector at build time. A plain `.css` file that a script
// imports (`import './_dock-faceplate.css'`) does not: Vite passes it through,
// the browser drops whatever it cannot parse, and nothing reports it.
//
// That is how `_dock-faceplate.css` lost its whole `.dock-faceplate` root rule
// (33 custom properties plus `color` and `font-family`) from the day it was
// written (#1164) until the fix that added this test. Its opening comment said
// `(--line2/--raised2/--domain*/…)`, and the `*/` inside `--domain*/` closed the
// comment early. The rest of the comment became the selector of the next rule,
// so Chromium threw that rule away, and every rule that read those tokens
// (frame border, accent lip, radius, shadow, spine, badge, tab underline)
// resolved to nothing.
//
// This test runs each plain stylesheet through Svelte's CSS parser, the same
// strict parser every component style already passes.

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'svelte/compiler';

const SRC_ROOT = resolve(import.meta.dirname, '../..');

function cssFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.svelte-kit') continue;
      cssFiles(p, acc);
    } else if (entry.name.endsWith('.css')) {
      acc.push(p);
    }
  }
  return acc;
}

/** The parse error code, or null when the stylesheet parses. */
function parseError(css: string): string | null {
  try {
    parse(`<style>${css}</style>`, { modern: true });
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
}

describe('plain stylesheets parse as CSS', () => {
  it('every .css file under src/ parses', () => {
    const broken = cssFiles(SRC_ROOT)
      .map((abs) => ({ file: abs.slice(SRC_ROOT.length + 1), error: parseError(readFileSync(abs, 'utf8')) }))
      .filter((r) => r.error !== null);
    expect(broken).toEqual([]);
  });

  it('the walk reaches the stylesheets it exists for', () => {
    const files = cssFiles(SRC_ROOT).map((abs) => abs.slice(SRC_ROOT.length + 1));
    expect(files).toContain('lib/ui/dock/_dock-faceplate.css');
    expect(files).toContain('routes/global.css');
  });

  it('control: a comment closed early by a stray */ fails the parse', () => {
    // The exact shape of the original defect, and a plain-words variant.
    expect(
      parseError("/* tokens (--line2/--raised2/--domain*/…) never\n * leak into the app's rest.\n */\n.x { color: red; }"),
    ).not.toBeNull();
    expect(parseError('/* see a*/b for details\n * more prose.\n */\n.x { color: red; }')).not.toBeNull();
    // …and the fixed wording does not.
    expect(parseError('/* tokens (--line2, --raised2, --domain-2, …) never leak */\n.x { color: red; }')).toBeNull();
  });
});

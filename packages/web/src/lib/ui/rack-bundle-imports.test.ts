// Keeps three big pieces out of the /rack first-visit download.
//
// hls.js and Mediabunny are loaded on first use (node-hls-source.svelte.ts,
// recorderbox-mediabunny.ts), and the canvas reads `def.docs` instead of the
// generated docs file (has-authored-docs.ts). Together they were about 700 KB
// gzip of the canvas chunk. One static import anywhere on the canvas's import
// graph puts any of them back, and nothing else would notice: the app works
// the same, it is only slower to open.
//
// WHAT THIS CANNOT SEE: it reads source, not the built bundle. It checks the
// direct importers of each piece, plus the one module that re-exports the docs
// data (module-manifest.ts); a new indirect route to the docs data through
// some other module would get past it. The PR that added this measured the
// built /rack preload set before and after.

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = fileURLToPath(new URL('../../..', import.meta.url));
const SRC = join(WEB, 'src');

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) sourceFiles(p, out);
    else if (/\.(ts|js|svelte)$/.test(ent.name) && !/\.test\.ts$/.test(ent.name)) out.push(p);
  }
  return out;
}

const files = sourceFiles(SRC).map((p) => ({
  rel: relative(WEB, p).split(sep).join('/'),
  text: readFileSync(p, 'utf8'),
}));

/** Files with a static VALUE import (not `import type`) of a specifier matching `spec`. */
function staticValueImporters(spec: RegExp): string[] {
  const re = new RegExp(
    String.raw`(?:^|[;\n])\s*(?:import|export)\s+(?!type\s)[^'";]*?\bfrom\s*['"]` + spec.source + `['"]`,
  );
  return files.filter((f) => re.test(f.text)).map((f) => f.rel).sort();
}

describe('/rack bundle: heavy libraries load on first use', () => {
  it('nothing imports hls.js statically', () => {
    expect(staticValueImporters(/hls\.js/)).toEqual([]);
  });

  it('mediabunny is imported statically only by the parts file, which nothing imports statically', () => {
    // recorderbox-mediabunny-parts.ts names the pieces the recorder uses so the
    // lazy chunk stays tree-shaken; it is reached only by a dynamic import.
    expect(staticValueImporters(/mediabunny/)).toEqual(['src/lib/video/recorderbox-mediabunny-parts.ts']);
    expect(staticValueImporters(/[^'"]*recorderbox-mediabunny-parts(?:\.ts)?/)).toEqual([]);
  });

  it('the generated docs file is imported only by the docs manifest', () => {
    expect(staticValueImporters(/[^'"]*module-docs\.generated/)).toEqual([
      'src/lib/docs/module-manifest.ts',
    ]);
  });

  it('the docs manifest is imported only by the docs pages', () => {
    const outside = staticValueImporters(/[^'"]*\/module-manifest/).filter(
      (f) => !f.startsWith('src/routes/docs/'),
    );
    expect(outside).toEqual([]);
  });

  it('is not vacuous: the scanner finds a static import it is pointed at', () => {
    expect(staticValueImporters(/@xyflow\/svelte/)).toContain('src/lib/ui/Canvas.svelte');
    expect(staticValueImporters(/[^'"]*\/module-manifest/).length).toBeGreaterThan(0);
  });
});

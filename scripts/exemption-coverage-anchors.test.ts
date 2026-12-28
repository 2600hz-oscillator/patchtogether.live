// EVERY COVERAGE EXEMPTION NAMES ITS REPLACEMENT — AND THE REPLACEMENT MUST EXIST.
//
// The 370 entries in Bucket 2 of the test ledger all make the same argument:
// "this module/port is opted out of a UNIVERSAL sweep because dedicated coverage
// lives over THERE." Every gate over those lists checks the argument's FORM —
// the key resolves to a registered module (vrt-meta.test.ts,
// test-reconciliation.test.ts), the reason is longer than N characters
// (vrt-meta.test.ts), the allowlist and the record agree in both directions
// (vrt-meta.test.ts's frozen-allowlist pair) — and NOT ONE of them reads the
// filesystem. So the "over THERE" half was unverified: a reason could name any
// file at all, including one that had never been written.
//
// It did. Measured on `main` @ 2bff2702 (#1524), by extracting every
// `*.test.ts` / `*.spec.ts` token out of the three exemption-list files and
// resolving each against the tree:
//
//   BEHAVIORAL_MODULE_EXEMPT['slewSwitch']  → slewswitch.spec.ts    NEVER EXISTED
//   BEHAVIORAL_SWEEP_EXEMPT['wavetableVco.fm' | '.fmAmount' | '.pmAmount']
//                                           → wavetable-vco.test.ts NEVER EXISTED
//   BEHAVIORAL_SWEEP_EXEMPT['analogVco.fm' | '.fmAmount' | '.pmAmount']
//                                           → analog-vco.test.ts    RENAMED AWAY
//   EXEMPT_FROM_VRT['audioIn']              → audioin.test.ts       NEVER EXISTED
//
// SLEWSWITCH had no test at ANY tier — no unit, no e2e, no ART — and its
// exemption's prose was the only thing standing between the module and zero
// coverage. Writing the test it named immediately found a live CV-range bug
// (#1651). wavetableVco's FM and PM paths were likewise asserted nowhere.
//
// THE SHAPE OF THE GATE. Deny by default, anchored to the ARTIFACT: a name that
// no longer resolves is RED. No ceiling, no allowlist of "known-stale" names, no
// count of anything — an unconditional `expect(unresolved).toEqual([])`, which
// is the only form that cannot go stale (a ceiling of 0 measures nothing; a
// ceiling above 0 is a licence).
//
// WHAT THIS GATE CANNOT SEE, stated inside the gate (blind-gates rule):
//   * That a named test COVERS what the reason claims. It proves the artifact
//     exists, not that it asserts anything — `analog-vco-modulation.test.ts` had
//     to be read by a human to confirm it really does cover FM/PM depth. A test
//     file that is renamed to a real-but-unrelated name still passes here.
//   * WHICH test a reason means when it names a file and no title. Such a file
//     only has to exist and hold one test that runs. Name the title and the
//     second half of this file checks it.
//   * Whether a NO TEST or PART ONLY list is COMPLETE. It checks that each id is
//     a real input, not that every untested input is on the list.
//   * A test that skips itself while running (`test.skip(cond)` in its body).
//   * Files outside the three list files below. A fourth exemption list added
//     elsewhere is invisible until it is added to EXEMPTION_SOURCES — which is
//     why that array is asserted non-empty and every entry is asserted to exist.
//   * A GLOB. `per-module-per-port-*.spec.ts` forms no token this extractor
//     matches, so a claim written that way escapes the anchor. Name the file.
//
// ⚠ ONE CONSEQUENCE THAT SURPRISES PEOPLE: you cannot write a nonexistent
// filename even to say it does not exist. The four notes this sweep left behind
// ("this reason used to name X, which never existed") had to be rephrased to
// describe the name rather than spell it. That is the gate working — a reader
// grepping for a filename should never land on a note that manufactures a hit.

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { basename, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The files that hold Bucket-2 coverage-exemption lists. This is the gate's
 * SCOPE, and it is deliberately whole-FILE rather than per-record: a coverage
 * claim in a `//` comment above an entry ("Covered by analog-vco.test.ts") is
 * read by exactly the same human, for exactly the same decision, as the claim
 * inside the reason string — and one of the eight stale references found was in
 * a comment. Narrowing to reason strings would have missed it.
 */
const EXEMPTION_SOURCES = [
  // `e2e/vrt/vrt-exemptions.ts` was the third member until the per-module
  // legacy-CARD VRT sweep that applied its four tables was deleted. The file
  // went with the sweep, and a source that does not exist cannot hold a
  // citation — the `every entry exists` assertion below is what makes that a
  // red rather than a silent shrink of this gate's scope.
  'e2e/tests/per-module-per-port-behavioral.spec.ts',
  'e2e/tests/_per-module-per-port-shared.ts',
] as const;

/** Every `*.test.ts` / `*.spec.ts` basename anywhere in the repo. */
function indexTestFiles(): Map<string, string[]> {
  const names = new Map<string, string[]>();
  const SKIP = new Set(['node_modules', '.git', '.svelte-kit', 'dist', 'build', '.claude', 'test-results', 'playwright-report']);
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(test|spec)\.ts$/.test(e.name)) names.set(e.name, [...(names.get(e.name) ?? []), p]);
    }
  };
  walk(ROOT);
  return names;
}

/** Basename tokens that look like a test artifact, in source order. */
function namedTestArtifacts(src: string): string[] {
  return [...src.matchAll(/\b([A-Za-z0-9_.\-]+\.(?:test|spec)\.ts)\b/g)].map((m) => m[1]!);
}

/**
 * THE PREDICATE. Both the check and its negative control call this — never two
 * parallel implementations, which is how a control comes to pass against code
 * the check does not run.
 */
export function unresolvedCoverageAnchors(
  sources: readonly { file: string; src: string }[],
  known: ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  for (const { file, src } of sources) {
    for (const name of namedTestArtifacts(src)) {
      if (!known.has(name)) out.push(`${file} → ${name}`);
    }
  }
  return [...new Set(out)].sort();
}

const TEST_FILES = indexTestFiles();
const KNOWN: ReadonlySet<string> = new Set(TEST_FILES.keys());
const SOURCES = EXEMPTION_SOURCES.map((file) => ({
  file,
  src: readFileSync(join(ROOT, file), 'utf8'),
}));

describe('coverage exemptions are anchored to REAL test artifacts', () => {
  it('the gate has a non-empty scope and every scoped file exists', () => {
    // A scope that silently shrank to nothing would make every assertion below
    // vacuously green — the exact failure this repo calls a blind gate.
    expect(EXEMPTION_SOURCES.length).toBeGreaterThan(0);
    for (const f of EXEMPTION_SOURCES) {
      expect(existsSync(join(ROOT, f)), `${f} (EXEMPTION_SOURCES entry) must exist`).toBe(true);
      expect(statSync(join(ROOT, f)).size, `${f} must be non-empty`).toBeGreaterThan(0);
    }
    expect(KNOWN.size, 'test/spec files indexed across the repo').toBeGreaterThan(100);
  });

  it('every exemption list names at least one test artifact (the gate has a subject)', () => {
    for (const { file, src } of SOURCES) {
      expect(
        namedTestArtifacts(src).length,
        `${file} names no *.test.ts / *.spec.ts at all — either the list stopped ` +
          'citing its replacement coverage, or the extractor stopped matching',
      ).toBeGreaterThan(0);
    }
  });

  it('NO exemption names a test file that does not exist', () => {
    expect(
      unresolvedCoverageAnchors(SOURCES, KNOWN),
      'A coverage exemption cites a test artifact that is not in the tree. Either the ' +
        'file was renamed (repoint the reason at the real name) or the coverage was ' +
        'never written (write it, or delete the exemption and let the sweep run). ' +
        'Do NOT satisfy this by deleting the filename from the prose: an exemption ' +
        'that names nothing is weaker than one that names something wrong.',
    ).toEqual([]);
  });

  // ── PERMANENT NEGATIVE CONTROLS — both directions, on the SAME predicate ──
  //
  // A control that only proves the probe CAN move proves nothing about what it
  // reads, so both legs are pinned: a fabricated name must be caught, and a real
  // name must not be.

  it('negative control: a fabricated filename IS caught', () => {
    const planted = [
      { file: 'synthetic', src: "foo: 'covered by a-file-nobody-wrote.test.ts'" },
    ];
    expect(unresolvedCoverageAnchors(planted, KNOWN)).toEqual([
      'synthetic → a-file-nobody-wrote.test.ts',
    ]);
  });

  it('negative control: a REAL filename is NOT caught', () => {
    // Chosen off the live index rather than typed, so this leg cannot rot when
    // the file it names is renamed.
    const real = [...KNOWN].sort()[0]!;
    const planted = [{ file: 'synthetic', src: `foo: 'covered by ${real}'` }];
    expect(unresolvedCoverageAnchors(planted, KNOWN)).toEqual([]);
  });

  it('negative control: the two legs disagree, so the predicate is not constant', () => {
    const real = [...KNOWN].sort()[0]!;
    const caught = unresolvedCoverageAnchors(
      [{ file: 's', src: 'x: nope-not-real.test.ts' }],
      KNOWN,
    );
    const clean = unresolvedCoverageAnchors([{ file: 's', src: `x: ${real}` }], KNOWN);
    expect(caught).not.toEqual(clean);
  });
});

// ── THE SWEEP'S OWN MAPS: does the named TEST exist, and does it run? ──
//
// A reason in the behavioral sweep's two exemption maps is written like this:
//
//   'module.input': 'why the sweep cannot see it; adsr-face.spec.ts "exact title"'
//   module: '… PART ONLY: a, b. NO TEST: c.'
//
// PART ONLY: a test covers the control's parameter or maths, not what a cable into
// this input does. NO TEST: nothing covers it at all. Both lists are the honest form
// of an exemption with no pointer.
//
// DOOM is left out by name: owner approval only, so its entry is neither checked nor
// changed here. One assertion pins that the entry is still there.
const SWEEP = 'e2e/tests/per-module-per-port-behavioral.spec.ts';
const MAPS = ['BEHAVIORAL_MODULE_EXEMPT', 'BEHAVIORAL_SWEEP_EXEMPT'] as const;
type MapName = (typeof MAPS)[number];
type Entry = { map: MapName; key: string; reason: string };
type Module = { type: string; inputs: { id: string }[]; outputs: { id: string }[] };
/** One test in a file. `runs` is false under a fixme/skip/todo of its own or a parent's. */
type FoundTest = { title: RegExp; runs: boolean };

/** The text of a string built from literals, `+` and named constants; null for anything else. */
function textOf(n: ts.Node, consts: ReadonlyMap<string, string>): string | null {
  if (ts.isStringLiteralLike(n)) return n.text;
  if (ts.isIdentifier(n)) return consts.get(n.text) ?? null;
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const [a, b] = [textOf(n.left, consts), textOf(n.right, consts)];
    return a === null || b === null ? null : a + b;
  }
  return null;
}

/** Every entry of the two maps. Throws on one it cannot read, so none is skipped unseen. */
export function sweepExemptions(src: string): Entry[] {
  const file = ts.createSourceFile('sweep.ts', src, ts.ScriptTarget.Latest, true);
  const consts = new Map<string, string>();
  const out: Entry[] = [];
  for (const d of file.statements.filter(ts.isVariableStatement).flatMap((v) => [...v.declarationList.declarations])) {
    const name = d.name.getText(file);
    const text = d.initializer ? textOf(d.initializer, consts) : null;
    if (text !== null) consts.set(name, text);
    const map = MAPS.find((m) => m === name);
    if (!map || !d.initializer || !ts.isObjectLiteralExpression(d.initializer)) continue;
    for (const p of d.initializer.properties) {
      const reason = ts.isPropertyAssignment(p) ? textOf(p.initializer, consts) : null;
      if (!ts.isPropertyAssignment(p) || ts.isComputedPropertyName(p.name) || reason === null) {
        throw new Error(`${map}: cannot read the entry \`${p.getText(file).slice(0, 80)}\`. Write it as a key and a string.`);
      }
      out.push({ map, key: p.name.text, reason });
    }
  }
  return out;
}

const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The tests a file declares. `${…}` and `%s` in a title match any text. */
export function testsIn(src: string): FoundTest[] {
  const file = ts.createSourceFile('t.ts', src, ts.ScriptTarget.Latest, true);
  const out: FoundTest[] = [];
  const chain = (n: ts.Expression): string[] =>
    ts.isPropertyAccessExpression(n) ? [...chain(n.expression), n.name.text]
      : ts.isCallExpression(n) ? chain(n.expression)
        : ts.isIdentifier(n) ? [n.text] : [];
  const pattern = (n: ts.Node): string | null => {
    if (ts.isTemplateExpression(n)) {
      return escape(n.head.text) + n.templateSpans.map((s) => `.+${escape(s.literal.text)}`).join('');
    }
    const text = textOf(n, new Map());
    return text === null ? null : escape(text).replace(/%[a-z]|\\\$\w+/g, '.+');
  };
  const visit = (n: ts.Node, parked: boolean): void => {
    let off = parked;
    if (ts.isCallExpression(n)) {
      const [root, ...mods] = chain(n.expression);
      const body = n.arguments.some((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a));
      if (root && /^(test|it|describe)$/.test(root) && body) {
        off ||= mods.some((m) => /^(fixme|skip|todo)$/.test(m));
        const title = pattern(n.arguments[0]!);
        const isTest = root !== 'describe' && mods.every((m) => /^(fixme|skip|todo|only|fails|each|concurrent)$/.test(m));
        if (isTest && title !== null) out.push({ title: new RegExp(`^${title}$`), runs: !off });
      }
    }
    ts.forEachChild(n, (c) => visit(c, off));
  };
  visit(file, false);
  return out;
}

/** A file by its name, or by folder and name where several share one, and maybe a title. */
const NAMED = /([A-Za-z0-9_./-]+\.(?:test|spec)\.ts)(?: "([^"]+)")?/g;
const LISTED = /\b(?:NO TEST|PART ONLY): ([\w, ]+)/g;

/**
 * THE PREDICATE. What is wrong with these entries, one line each. `tests` gives the
 * tests of a file by name, or a string saying why it cannot.
 */
export function brokenExemptions(
  entries: readonly Entry[],
  modules: readonly Module[],
  tests: (file: string) => readonly FoundTest[] | string,
): string[] {
  const wholeModule = new Set(entries.filter((e) => e.map === 'BEHAVIORAL_MODULE_EXEMPT').map((e) => e.key));
  return entries.flatMap(({ map, key, reason }) => {
    const [type, input] = map === 'BEHAVIORAL_MODULE_EXEMPT' ? [key] : key.split('.');
    if (type === 'doom') return [];
    const mod = modules.find((m) => m.type === type);
    if (!mod) return [`${key}: no such module`];
    const isInput = (id: string) => mod.inputs.some((p) => p.id === id);
    const bad: string[] = [];
    if (input === undefined) {
      if (mod.inputs.length === 0 || mod.outputs.length === 0) bad.push('never read: the sweep skips a module with no input or no output');
    } else if (!isInput(input)) bad.push('no such input');
    else if (wholeModule.has(type!)) bad.push('never read: the whole module is exempt');

    const named = [...reason.matchAll(NAMED)];
    const listed = [...reason.matchAll(LISTED)].flatMap((m) => m[1]!.split(',').map((id) => id.trim()));
    if (named.length === 0 && listed.length === 0) bad.push('names no test file, and lists no input as NO TEST or PART ONLY');
    for (const id of listed) if (!isInput(id)) bad.push(`lists "${id}", which is not an input`);
    for (const [, file, title] of named) {
      const found = tests(file!);
      if (typeof found === 'string') { bad.push(`${file} ${found}`); continue; }
      const hits = title === undefined ? found : found.filter((t) => t.title.test(title));
      if (hits.length === 0) bad.push(title === undefined ? `${file} has no test` : `${file} has no test "${title}"`);
      else if (!hits.some((t) => t.runs)) bad.push(`${file}${title === undefined ? '' : ` "${title}"`} is parked`);
    }
    return bad.map((b) => `${key}: ${b}`);
  });
}

describe('the behavioral sweep: every exemption points at a test that exists and runs', () => {
  const entries = sweepExemptions(readFileSync(join(ROOT, SWEEP), 'utf8'));
  const modules = JSON.parse(readFileSync(join(ROOT, 'e2e/.generated/registry-manifest.json'), 'utf8')).modules as Module[];
  const cache = new Map<string, FoundTest[] | string>();
  const tests = (file: string): FoundTest[] | string => {
    if (!cache.has(file)) {
      const paths = (TEST_FILES.get(basename(file)) ?? []).filter((p) => p.endsWith(`/${file}`));
      cache.set(file, paths.length > 1 ? `is the name of ${paths.length} files; add the folder`
        : paths[0] ? testsIn(readFileSync(paths[0], 'utf8')) : 'does not exist');
    }
    return cache.get(file)!;
  };

  it('reads both maps, and DOOM is still excluded by name', () => {
    for (const map of MAPS) expect(entries.filter((e) => e.map === map).length, map).toBeGreaterThan(0);
    expect(entries.some((e) => e.key === 'doom')).toBe(true);
  });

  it('no entry is broken', () => {
    expect(
      brokenExemptions(entries, modules, tests),
      'Point the reason at a test that runs (file.spec.ts "exact title"). If nothing tests the input, '
        + 'delete the exemption so the sweep measures it, or list it as NO TEST: <input ids>.',
    ).toEqual([]);
  });

  describe('negative controls, on the same predicate', () => {
    const src = `
      test('it works', () => {});
      test(\`knob \${k} moves\`, () => {});
      test.fixme('parked one', () => {});
      test.describe.skip('old', () => { test('inside', () => {}); });
      test('names a "test.skip" only', () => { test.skip(cond, 'why'); });
    `;
    const fake = (file: string) => file === 'real.spec.ts' ? testsIn(src)
      : file === 'parked.spec.ts' ? testsIn(`test.fixme('x', () => {});`)
        : file === 'two.spec.ts' ? 'is the name of 2 files; add the folder' : 'does not exist';
    const mods: Module[] = [
      { type: 'm', inputs: [{ id: 'a' }, { id: 'b' }], outputs: [{ id: 'o' }] },
      { type: 'none', inputs: [], outputs: [{ id: 'o' }] },
    ];
    const check = (reason: string, key = 'm.a', more: Entry[] = []) => brokenExemptions(
      [{ map: key.includes('.') ? 'BEHAVIORAL_SWEEP_EXEMPT' : 'BEHAVIORAL_MODULE_EXEMPT', key, reason }, ...more], mods, fake);

    it.each([
      ['a real file', 'see real.spec.ts'],
      ['a real title', 'see real.spec.ts "it works", and more'],
      ['a title with a variable part', 'real.spec.ts "knob cutoff moves"'],
      ['a listed input', 'too noisy. NO TEST: a, b. More.'],
    ])('passes %s', (_name, reason) => expect(check(reason)).toEqual([]));

    it.each([
      ['a missing file', 'see gone.spec.ts', 'm.a', 'm.a: gone.spec.ts does not exist'],
      ['a name two files share', 'see two.spec.ts', 'm.a', 'm.a: two.spec.ts is the name of 2 files; add the folder'],
      ['a missing title', 'real.spec.ts "it work"', 'm.a', 'm.a: real.spec.ts has no test "it work"'],
      ['a parked title', 'real.spec.ts "parked one"', 'm.a', 'm.a: real.spec.ts "parked one" is parked'],
      ['a title in a parked group', 'real.spec.ts "inside"', 'm.a', 'm.a: real.spec.ts "inside" is parked'],
      ['a file with every test parked', 'parked.spec.ts', 'm.a', 'm.a: parked.spec.ts is parked'],
      ['prose with no file', 'covered by the VRT specs', 'm.a', 'm.a: names no test file, and lists no input as NO TEST or PART ONLY'],
      ['a listed id that is not an input', 'NO TEST: a, c.', 'm.a', 'm.a: lists "c", which is not an input'],
      ['an input that does not exist', 'real.spec.ts', 'm.z', 'm.z: no such input'],
      ['a module that does not exist', 'real.spec.ts', 'gone', 'gone: no such module'],
      ['a module with no inputs', 'real.spec.ts', 'none', 'none: never read: the sweep skips a module with no input or no output'],
    ])('catches %s', (_name, reason, key, expected) => expect(check(reason, key)).toEqual([expected]));

    it('catches a row whose whole module is exempt, and an entry it cannot read', () => {
      const whole: Entry = { map: 'BEHAVIORAL_MODULE_EXEMPT', key: 'm', reason: 'real.spec.ts' };
      expect(check('real.spec.ts', 'm.a', [whole])).toEqual(['m.a: never read: the whole module is exempt']);
      expect(() => sweepExemptions('const BEHAVIORAL_MODULE_EXEMPT = { ...rest };')).toThrow('cannot read');
    });

    it('skips DOOM, and only DOOM', () => {
      expect(check('nothing', 'doom')).toEqual([]);
      expect(check('nothing', 'doomed')).not.toEqual([]);
    });
  });
});

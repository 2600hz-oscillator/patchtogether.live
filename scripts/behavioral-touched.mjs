// Which modules' inputs a pull request must have measured by the behavioral sweep
// (e2e/tests/per-module-per-port-behavioral.spec.ts), and what the sweep then said.
//
//   node scripts/behavioral-touched.mjs select          → grep for the touched modules
//   node scripts/behavioral-touched.mjs report a.json…  → markdown summary of the runs
//
// HOW A FILE BECOMES A MODULE. Nothing here is a list of files or modules. The
// registry manifest names each module's def file; from it this follows every runtime
// import, through the worklet's dist URL into packages/dsp/src. A changed file touches
// the modules whose code reaches it, and a file in a module's shell-extension folder
// touches that module. A change to the sweep's own files touches the modules its
// changed lines are about.
//
// WHEN IT CANNOT TELL. A file the rack page itself loads (the shell, the engines), one
// more than SHARED_REACH modules load, or app code no module loads, is SHARED, even if
// some modules load it too. The run then adds SHARED_CANARIES
// to the modules CI always runs, and says so; the nightly sweep covers the rest.
//
// CANNOT SEE: a module broken by shared code that the canaries do not use (that waits
// for the night), nor an input the sweep exempts, parks or cannot drive. `report` names
// those for every module it was asked about.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, globSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const LIB = 'packages/web/src/lib';
const DSP = 'packages/dsp/src';
const SWEEP = 'e2e/tests/per-module-per-port-behavioral.spec.ts';
const RACK_PAGE = 'packages/web/src/routes/rack/+page.svelte';
const MANIFEST = 'e2e/.generated/registry-manifest.json';

/** ci.yml's behavioral-smoke grep: these run on every pull request anyway. */
export const ALWAYS_RUN = ['adsr', 'analogVco', 'filter', 'lfo', 'noise', 'stereovca', 'vca'];
/** A file more modules than this load is shared code. Only three files pass it (the
 *  worklet guard, the graph store, its undo cap); gate-trigger.ts reaches exactly 30. */
export const SHARED_REACH = 30;
/** Run when shared code changes, for the paths ALWAYS_RUN has none of: a gate, a poly
 *  cable, audio into video, and video with a CV. Every input of each passed clearly in
 *  all 35 nine-capture CI passes, so an unrelated pull request does not trip on them. */
export const SHARED_CANARIES = ['gatemaiden', 'graphicEq', 'mapper', 'pentemelodica'];

const isCode = (f) => /\.(ts|js|mjs|svelte)$/.test(f);

/** Every specifier a file loads at run time. A type-only import loads nothing. */
export function runtimeImports(source) {
  const text = /<script[\s>]/.test(source)
    ? [...source.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n')
    : source;
  const file = ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true);
  const out = [];
  const visit = (n) => {
    if (ts.isImportDeclaration(n)) {
      const c = n.importClause;
      const names = c?.namedBindings && ts.isNamedImports(c.namedBindings) ? c.namedBindings.elements : [];
      const typeOnly = c?.isTypeOnly || (c && !c.name && names.length > 0 && names.every((e) => e.isTypeOnly));
      if (!typeOnly) out.push(n.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(n) && n.moduleSpecifier && !n.isTypeOnly) {
      out.push(n.moduleSpecifier.text);
    } else if (ts.isCallExpression(n) && /^(import|import\.meta\.glob)$/.test(n.expression.getText(file))) {
      const a = n.arguments[0];
      for (const s of a && ts.isArrayLiteralExpression(a) ? a.elements : [a]) {
        if (s && ts.isStringLiteralLike(s)) out.push(s.text);
      }
    } else if (ts.isNewExpression(n) && n.expression.getText(file) === 'URL' && n.arguments?.length === 2
      && ts.isStringLiteralLike(n.arguments[0]) && n.arguments[1].getText(file) === 'import.meta.url') {
      out.push(n.arguments[0].text);
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
  return out;
}

/** The repo files behind one specifier; none for a package or a generated file. */
function resolveImport(root, from, spec) {
  const isFile = (f) => existsSync(join(root, f)) && statSync(join(root, f)).isFile();
  const path = spec.replace(/\?.*$/, '');
  const dist = /^@patchtogether\.live\/dsp\/dist\/([^.]+)\./.exec(path)?.[1];
  if (dist) {
    return [`${DSP}/${dist}.ts`, `${DSP}/${dist}.dsp`, ...globSync(`${DSP}/native/${dist}/**/*`, { cwd: root })].filter(isFile);
  }
  let base;
  if (path.startsWith('$lib/')) base = LIB + path.slice(4);
  else if (path.startsWith('.')) base = relative(root, resolve(root, dirname(from), path));
  else return [];
  if (base.includes('*')) return globSync(base, { cwd: root }).filter((f) => !f.endsWith('.test.ts') && isFile(f));
  const hit = [base, `${base}.ts`, `${base}.svelte.ts`, `${base}.js`, `${base}/index.ts`, base.replace(/\.js$/, '.ts')].find(isFile);
  return hit ? [hit] : [];
}

/** `closure(roots, skip)` → every repo file those files load, themselves included. */
export function makeClosure(root) {
  const cache = new Map();
  const deps = (f) => {
    if (!cache.has(f)) {
      cache.set(f, isCode(f) ? runtimeImports(readFileSync(join(root, f), 'utf8')).flatMap((s) => resolveImport(root, f, s)) : []);
    }
    return cache.get(f);
  };
  return (roots, skip = () => false) => {
    const seen = new Set(roots);
    for (const f of seen) for (const d of deps(f)) if (!skip(d)) seen.add(d);
    return seen;
  };
}

/** file → the module types whose code loads it. */
export function reachOf(root, manifest, closure = makeClosure(root)) {
  const reach = new Map();
  for (const { type } of manifest.modules) {
    const files = closure(manifest.sources[type]);
    // The extension's own folder only: its imports lead into the shell, which is shared.
    for (const def of manifest.sources[type]) {
      for (const [, id] of readFileSync(join(root, def), 'utf8').matchAll(/\bextension: '([^']+)'/g)) {
        for (const f of globSync(`${LIB}/ui/modules/${id}/**/*.*`, { cwd: root })) files.add(f);
      }
    }
    for (const f of files) reach.set(f, [...(reach.get(f) ?? []), type]);
  }
  return reach;
}

/** The files the rack page loads without any module: the shell and the engines. */
export function coreOf(manifest, closure) {
  const defs = new Set(Object.values(manifest.sources).flat());
  return closure([RACK_PAGE], (f) => defs.has(f) || /\/modules\/(index\.ts|[^/]+\/)/.test(f));
}

/** Changed lines of a `git diff -U0`: removed text, and line numbers in the new file. */
export function changedLines(diff) {
  const removed = [];
  const added = [];
  let at = 0;
  for (const line of diff.split('\n')) {
    const hunk = /^@@ -\S+ \+(\d+)/.exec(line);
    if (hunk) at = Number(hunk[1]);
    else if (line.startsWith('-') && !line.startsWith('---')) removed.push(line.slice(1));
    else if (line.startsWith('+') && !line.startsWith('+++')) added.push(at++);
  }
  return { removed, added };
}

/** The modules some lines of a sweep file are about: the rows (`'type.input'`) and
 *  per-module keys (`type: …`) on the line itself, or on a line that encloses it. */
export function modulesNamed(diff, text, manifest) {
  const inputs = new Map(manifest.modules.map((m) => [m.type, new Set(m.inputs.map((p) => p.id))]));
  const named = (line) => {
    const rows = [...line.matchAll(/['"`](\w+)\.(\w+)['"`]/g)].filter(([, t, p]) => inputs.get(t)?.has(p)).map((m) => m[1]);
    const key = /^\s*['"]?(\w+)['"]?\s*:/.exec(line)?.[1];
    return key && inputs.has(key) ? [...rows, key] : rows;
  };
  const lines = text.split('\n');
  const indent = (l) => l.length - l.trimStart().length;
  const { removed, added } = changedLines(diff);
  const out = new Set(removed.flatMap(named));
  for (const n of added) {
    let depth = Infinity;
    for (let i = n - 1; i >= 0 && depth > 0; i--) {
      if (!lines[i].trim() || indent(lines[i]) >= depth) continue;
      depth = indent(lines[i]);
      const hits = named(lines[i]);
      for (const t of hits) out.add(t);
      if (hits.length > 0) break;
    }
  }
  return [...out];
}

/** Pure: changed files → the modules to run, and why. */
export function select({ files, reach, core, sweepFiles, namedIn, manifest }) {
  const why = new Map();
  const shared = [];
  const touch = (type, file) => why.set(type, [...(why.get(type) ?? []), file]);
  for (const f of files) {
    if (/\.test\.ts$/.test(f)) continue;
    const types = reach.get(f) ?? [];
    if (sweepFiles.has(f)) {
      for (const t of namedIn(f)) touch(t, f);
      shared.push(f);
      continue;
    }
    if (types.length <= SHARED_REACH) for (const t of types) touch(t, f);
    if (core.has(f) || types.length > SHARED_REACH
      || (types.length === 0 && /^packages\/(web\/(src|static)|dsp\/(src|scripts))\/|^package-lock\.json$/.test(f))) {
      shared.push(f);
    }
  }
  // Only a module with an input and an output has a row in the sweep.
  const rows = new Set(manifest.modules.filter((m) => m.inputs.length > 0 && m.outputs.length > 0).map((m) => m.type));
  const run = new Set([...why.keys(), ...(shared.length > 0 ? SHARED_CANARIES : [])]);
  return {
    run: [...run].filter((t) => rows.has(t) && !ALWAYS_RUN.includes(t)).sort(),
    noRows: [...why.keys()].filter((t) => !rows.has(t)).sort(),
    why,
    shared,
  };
}

export const grepFor = (types) => (types.length > 0 ? `\\b(${types.join('|')}): each declared` : '');

/** Pure: Playwright JSON reports → markdown. */
export function report(reports, manifest) {
  const rows = new Map();
  const notRun = [];
  const seen = new Set();
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      const type = /^(\w+): each declared/.exec(spec.title)?.[1];
      if (!type) continue;
      seen.add(type);
      for (const t of spec.tests) {
        if (t.status === 'skipped') {
          const reason = /\[SKIPPED: ([\s\S]*)\]$/.exec(spec.title)?.[1] ?? t.annotations?.map((a) => a.description).join(' ') ?? '';
          notRun.push(`- \`${type}\`: ${reason.replace(/\s+/g, ' ').slice(0, 160)}`);
        }
        for (const r of t.results) {
          for (const o of r.stdout ?? []) {
            for (const [, json] of (o.text ?? '').matchAll(/\[behavioral\]\[row\] (\{.*\})/g)) {
              const x = JSON.parse(json);
              rows.set(x.row, [...(rows.get(x.row) ?? []), x]);
            }
          }
        }
      }
    }
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const r of reports) for (const s of r.suites) walk(s);
  const skipped = new Set(notRun.map((l) => l.split('`')[1]));
  const unmeasured = manifest.modules.filter((m) => seen.has(m.type) && !skipped.has(m.type))
    .flatMap((m) => m.inputs.map((p) => `${m.type}.${p.id}`)).filter((r) => !rows.has(r));
  const last = [...rows.values()].map((x) => x[x.length - 1]);
  const listed = last.filter((x) => x.listed);
  const silent = [...rows.values()].flat().filter((x) => x.listed && /^(FAIL|IDENTICAL)$/.test(x.verdict));
  const section = (title, items) => (items.length > 0 ? ['', `**${title}**`, ...items] : []);
  return [
    `Behavioral sweep: ${rows.size} inputs measured on ${seen.size - skipped.size} modules, ${listed.length} of them on the unresolved list.`,
    ...section('Listed inputs that showed no change at all (three times running fails the run)',
      silent.map((x) => `- \`${x.row}\`: ${x.detail}`)),
    ...section('Modules with no measured input', notRun),
    ...section('Inputs this run did not measure (exempt, or no stimulus)', unmeasured.length > 0 ? [unmeasured.map((r) => `\`${r}\``).join(', ')] : []),
    '',
  ].join('\n');
}

function main([mode, ...args]) {
  const root = process.cwd();
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  if (mode === 'report') {
    process.stdout.write(report(args.filter((f) => existsSync(f)).map((f) => JSON.parse(readFileSync(f, 'utf8'))), manifest));
    return;
  }
  if (mode !== 'select') throw new Error('usage: behavioral-touched.mjs select | report <report.json>…');
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
  // No merge base is an error, not an empty diff: this must never quietly run nothing.
  const head = git('rev-parse', 'HEAD');
  const mergeBase = git('merge-base', process.env.BASE_REF ?? 'origin/main', head);
  const base = mergeBase === head ? git('rev-parse', 'HEAD^') : mergeBase;
  const files = git('diff', '--name-only', '--no-renames', base, head).split('\n').filter(Boolean);
  const closure = makeClosure(root);
  const sweepFiles = new Set([...closure([SWEEP])].filter((f) => f.startsWith('e2e/')));
  const s = select({
    files, manifest, sweepFiles, core: coreOf(manifest, closure), reach: reachOf(root, manifest, closure),
    namedIn: (f) => (existsSync(f) ? modulesNamed(git('diff', '-U0', base, head, '--', f), readFileSync(f, 'utf8'), manifest) : []),
  });
  const some = (l) => l.slice(0, 5).map((f) => `\`${f}\``).join(', ') + (l.length > 5 ? ` and ${l.length - 5} more` : '');
  const touched = s.run.filter((t) => s.why.has(t));
  const summary = [
    `Behavioral sweep on ${files.length} changed files since ${base.slice(0, 9)}.`,
    `- Always: ${ALWAYS_RUN.join(', ')}.`,
    `- Touched modules: ${touched.length === 0 ? 'none besides those' : ''}`,
    ...touched.map((t) => `  - \`${t}\`: ${some(s.why.get(t))}`),
    ...(s.noRows.length > 0 ? [`- Touched, but with no input or no output to measure: ${s.noRows.join(', ')}.`] : []),
    ...(s.shared.length > 0 ? [`- Shared code: ${some(s.shared)}. Added for it: ${SHARED_CANARIES.join(', ')}. Every other module waits for the nightly sweep.`] : []),
    '',
  ].join('\n');
  process.stdout.write(`${summary}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `grep=${grepFor(s.run)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));

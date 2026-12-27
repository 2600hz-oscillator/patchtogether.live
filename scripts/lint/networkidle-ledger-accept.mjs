#!/usr/bin/env node
/**
 * scripts/lint/networkidle-ledger-accept.mjs — `task lint:networkidle:accept`.
 *
 * Rewrites the ledger from the tree by running the rule, and REFUSES to raise a
 * count or add a file. Same contract as ./wait-ledger-accept.mjs.
 */
import { ESLint } from 'eslint';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './wait-ledger.mjs';
import {
  NETWORKIDLE_FOUND,
  NETWORKIDLE_LEDGER_PATH,
  readNetworkidleLedger,
} from './networkidle-ledger.mjs';

const HEADER = `# ${NETWORKIDLE_LEDGER_PATH} — GENERATED, DO NOT HAND-EDIT.
#
# How many waits for a quiet network ('networkidle') each file under e2e/ still
# has. A count may only go down; a new wait fails \`task lint\`.
#
# After taking some out: \`flox activate -- task lint:networkidle:accept\`, which
# refuses to raise a count, and commit the smaller file. What to wait for
# instead is in the lint message (scripts/lint/rules/no-networkidle.mjs).
#
# The DOOM specs are listed as they stand. Changing them needs the owner's say.
`;

const target = path.join(ROOT, NETWORKIDLE_LEDGER_PATH);
const bootstrap = !existsSync(target); // nothing on disk yet = nothing to raise

const eslint = new ESLint({ cwd: ROOT });
await eslint.lintFiles(['e2e']);

const committed = readNetworkidleLedger();
const found = [...NETWORKIDLE_FOUND].sort(([a], [b]) => (a < b ? -1 : 1));
const raised = bootstrap ? [] : found.filter(([file, n]) => n > (committed.get(file) ?? 0));
if (raised.length > 0) {
  console.error(`✗ ${raised.length} file(s) have MORE networkidle waits than the ledger allows:`);
  for (const [file, n] of raised) console.error(`    ${file}: ${n}, allowed ${committed.get(file) ?? 0}`);
  console.error('Wait for the state the test needs instead. The ledger will not grow.');
  process.exit(1);
}

writeFileSync(target, `${HEADER}\n${found.map(([f, n]) => `${f} :: ${n}`).join('\n')}\n`, 'utf8');
const sum = (entries) => entries.reduce((total, [, n]) => total + n, 0);
console.log(`networkidle waits left: ${sum(found)} in ${found.length} files (was ${sum([...committed])} in ${committed.size}).`);

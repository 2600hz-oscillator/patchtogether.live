/**
 * scripts/lint/networkidle-ledger.mjs — the shared half of the `networkidle`
 * ratchet. The sibling of ./wait-ledger.mjs (`waitForTimeout`), same shape.
 *
 * `networkidle` means "nothing was fetched for 500 ms". That is not something a
 * test needs; it only tends to come after the thing the test needs. On a loaded
 * runner it can also never come: on 2026-12-27 `main` went red because one such
 * wait sat for its whole 90 s in first-rack-sound.spec.ts and passed on retry.
 *
 * So a new one is a lint error. The ones that were here first are counted per
 * file in a generated ledger, and a count may only go down.
 *
 * A COUNT PER FILE, not a line per call site: these waits are identical text, so
 * there is nothing to tell two in one file apart.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './wait-ledger.mjs';

/** The generated ledger of waits that predate this rule. Never hand-edited. */
export const NETWORKIDLE_LEDGER_PATH = 'e2e/networkidle-ledger.generated.txt';

/** The rule id: the config registers it, the gate's controls assert on it. */
export const NETWORKIDLE_RULE = 'local/no-networkidle';

/** file → how many the rule saw in it this run. The gate compares it with the
 *  ledger; the accept script writes it out. One walk, so they cannot disagree. */
export const NETWORKIDLE_FOUND = new Map();

/** The ledger as file → allowed count. No file on disk = nothing is allowed. */
export function readNetworkidleLedger(root = ROOT) {
  let text;
  try {
    text = readFileSync(path.join(root, NETWORKIDLE_LEDGER_PATH), 'utf8');
  } catch {
    return new Map();
  }
  const out = new Map();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.length === 0 || line.startsWith('#')) continue;
    const [file, count] = line.split(' :: ');
    out.set(file, Number(count));
  }
  return out;
}

/** Files whose ledger count is higher than what is in the tree. */
export function staleNetworkidleEntries(ledger, found) {
  return [...ledger]
    .filter(([file, allowed]) => (found.get(file) ?? 0) < allowed)
    .map(([file, allowed]) => `${file} :: ledger ${allowed}, tree ${found.get(file) ?? 0}`)
    .sort();
}

/** What this ratchet cannot see. Printed by the gate on every run. */
export const NETWORKIDLE_BLIND_SPOTS = [
  'NETWORKIDLE IS MATCHED AS A LITERAL. The rule sees the string `networkidle` written in e2e/**/*.ts. One built from pieces, or passed in from outside e2e/, is not seen.',
  'NETWORKIDLE IS COUNTED PER FILE. Taking one out of a file and putting another in, in the same change, keeps the count and stays green.',
];

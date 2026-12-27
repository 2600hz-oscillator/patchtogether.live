// What the behavioral sweep does with each row's result, as pure functions.
//
// WHY THIS EXISTS. The sweep used to print INCONCLUSIVE rows ("something moved,
// but no further than this row's own noise") and pass them. So a control nobody
// had managed to measure looked exactly like one that works: in 80 CI jobs
// `lfo.shape` was really detected five times, and the required check was green
// throughout. An unresolved row now FAILS, unless UNRESOLVED_ROWS names it with
// a reason.
//
// The list is a RATCHET, in both directions:
//   * a row that is not listed and does not resolve is RED;
//   * a listed row that resolves DECISIVELY is RED until its entry is deleted.
//
// "Decisively" means it still clears its floors with the noise multiplier
// doubled, RESOLVED_AFTER times running. A plain PASS is not enough: many listed
// rows sit near the floor and pass on some runs, and a gate that failed on those
// would itself be a flake. Such a pass is printed, not hidden.
//
// WHAT THIS CANNOT SEE:
//   * a row that never runs. Pull requests run six modules of this sweep; the
//     rest is checked once a night on main (behavioral-flake-purge.yml).
//   * a PASS for the wrong reason (a cable whose mere presence changes the
//     module). The sweep asserts that each stimulus port exists; it cannot tell
//     that the stimulus is a fair one.
//
// DOOM is excluded by name (owner approval only). It is a whole-module exemption
// in the sweep, so it has no rows here, and the unit test keeps it that way.

/** Decisive measurements in a row before a listed input counts as resolved. They
 *  share one machine and one moment, so they are not independent: at 5, inputs that
 *  fail on other nights were called resolved in 5 of 30 CI jobs. */
export const RESOLVED_AFTER = 10;

export type RowVerdict = 'PASS' | 'INCONCLUSIVE' | 'IDENTICAL' | 'FAIL';

export interface RowResult {
  /** `<moduleType>.<inputPortId>` */
  row: string;
  verdict: RowVerdict;
  /** PASS that survives a doubled noise floor. For a listed row, the caller
   *  passes the last of RESOLVED_AFTER measurements. */
  decisive: boolean;
}

/** Classify one comparison. `identical` outranks nothing that measured a delta:
 *  two bit-identical arms cannot also have moved. */
export function classifyRow(d: { exceeded: boolean; inconclusive: boolean; identical: boolean }): RowVerdict {
  if (d.exceeded) return 'PASS';
  if (d.inconclusive) return 'INCONCLUSIVE';
  return d.identical ? 'IDENTICAL' : 'FAIL';
}

/** Why this row must fail the test, or null when it may stand. */
export function judgeRow(r: RowResult, listed: Readonly<Record<string, string>>): string | null {
  const reason = listed[r.row];
  if (reason === undefined) {
    if (r.verdict === 'PASS') return null;
    if (r.verdict === 'INCONCLUSIVE') {
      return `${r.row}: INCONCLUSIVE — nobody has shown this input does anything. Give it a steady `
        + 'stimulus (BEHAVIORAL_PORT_TEST_SOURCE) or a steadier module (BEHAVIORAL_PORT_PARAMS). '
        + 'If that is not possible, add it to UNRESOLVED_ROWS with the reason. Do not lower a threshold.';
    }
    return `${r.row}: ${r.verdict}`;
  }
  if (r.verdict === 'PASS' && r.decisive) {
    return `${r.row}: RESOLVED — it now clears twice its noise floor. Delete its UNRESOLVED_ROWS entry.`;
  }
  return null;
}

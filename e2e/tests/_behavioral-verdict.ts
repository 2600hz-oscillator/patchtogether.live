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
//   * a listed row that resolves DECISIVELY is RED until its entry is deleted;
//   * a listed row that does NOTHING, SILENT_AFTER times running, is RED. The list
//     excuses "too close to its own noise", never "nothing happened".
//
// "Decisively" means it still clears its floors with the noise multiplier
// doubled, RESOLVED_AFTER times running. A plain PASS is not enough: many listed
// rows sit near the floor and pass on some runs, and a gate that failed on those
// would itself be a flake. Such a pass is printed, not hidden.
//
// WHAT THIS CANNOT SEE:
//   * a dead input on the list whose module moves by itself. Its own noise reads as
//     INCONCLUSIVE, never as "nothing happened": unplugged, `mapper.threshold` did.
//   * a row that never runs. Pull requests run six fixed modules and the ones they
//     touch (scripts/behavioral-touched.mjs); the rest is checked once a night on
//     main (behavioral-flake-purge.yml).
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

/** Times in a row a listed input must show no change at all before it counts as
 *  doing nothing. One such reading is chance: three listed inputs gave one in 1 to 3
 *  of 40 CI measurements each. */
export const SILENT_AFTER = 3;

export type RowVerdict = 'PASS' | 'INCONCLUSIVE' | 'IDENTICAL' | 'FAIL';

export interface RowResult {
  /** `<moduleType>.<inputPortId>` */
  row: string;
  verdict: RowVerdict;
  /** PASS that survives a doubled noise floor. */
  decisive: boolean;
}

/** What every one of these measurements of a listed row says: it resolved, it did
 *  nothing, or (null) they do not all agree on either. */
function agreed(results: readonly RowResult[]): 'resolved' | 'silent' | null {
  if (results.every((r) => r.verdict === 'PASS' && r.decisive)) return 'resolved';
  return results.every((r) => r.verdict === 'FAIL' || r.verdict === 'IDENTICAL') ? 'silent' : null;
}

/** Whether a listed row must be measured again before it can be judged, given its
 *  measurements so far. The first that breaks the run settles it: only noisy. */
export function needsAnotherLook(results: readonly RowResult[]): boolean {
  const a = agreed(results);
  return a !== null && results.length < (a === 'resolved' ? RESOLVED_AFTER : SILENT_AFTER);
}

/** Classify one comparison. `identical` outranks nothing that measured a delta:
 *  two bit-identical arms cannot also have moved. */
export function classifyRow(d: { exceeded: boolean; inconclusive: boolean; identical: boolean }): RowVerdict {
  if (d.exceeded) return 'PASS';
  if (d.inconclusive) return 'INCONCLUSIVE';
  return d.identical ? 'IDENTICAL' : 'FAIL';
}

/** Why this row must fail the test, or null when it may stand. An unlisted row is
 *  measured once; a listed one until needsAnotherLook is satisfied. */
export function judgeRow(results: readonly RowResult[], listed: Readonly<Record<string, string>>): string | null {
  const { row, verdict } = results[results.length - 1]!;
  if (listed[row] === undefined) {
    if (verdict === 'PASS') return null;
    if (verdict === 'INCONCLUSIVE') {
      return `${row}: INCONCLUSIVE — nobody has shown this input does anything. Give it a steady `
        + 'stimulus (BEHAVIORAL_PORT_TEST_SOURCE) or a steadier module (BEHAVIORAL_PORT_PARAMS). '
        + 'If that is not possible, add it to UNRESOLVED_ROWS with the reason. Do not lower a threshold.';
    }
    return `${row}: ${verdict}`;
  }
  const a = agreed(results);
  if (a === 'resolved' && results.length >= RESOLVED_AFTER) {
    return `${row}: RESOLVED — it now clears twice its noise floor. Delete its UNRESOLVED_ROWS entry.`;
  }
  if (a === 'silent' && results.length >= SILENT_AFTER) {
    return `${row}: DOES NOTHING — ${SILENT_AFTER} measurements running showed no change at all, which its `
      + 'UNRESOLVED_ROWS entry does not excuse. Fix the stimulus, or the module if the input is dead.';
  }
  return null;
}

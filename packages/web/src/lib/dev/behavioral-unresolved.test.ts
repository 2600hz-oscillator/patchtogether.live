// The behavioral sweep's gate and its named list of unresolved rows
// (e2e/tests/_behavioral-verdict.ts, _behavioral-unresolved.ts), checked in the
// unit lane because CI runs only six modules of the sweep itself.
//
// CANNOT SEE: whether a listed row is still unresolved. Only a run of the full
// sweep can say that, and judgeRow turns that run red when one is not.

import { describe, expect, it } from 'vitest';

import '$lib/audio/modules';
import '$lib/video/modules';
import '$lib/meta/modules';

import { getAllModuleSpecs } from './module-specs';
import { classifyRow, judgeRow, type RowVerdict } from '../../../../../e2e/tests/_behavioral-verdict';
import { UNRESOLVED_ROWS } from '../../../../../e2e/tests/_behavioral-unresolved';

const LISTED = { 'x.listed': 'a reason' };
const judge = (row: string, verdict: RowVerdict, decisive = false) => judgeRow({ row, verdict, decisive }, LISTED);

describe('the behavioral gate', () => {
  it('refuses an unlisted row that did not resolve — INCONCLUSIVE used to pass', () => {
    const inconclusive = classifyRow({ exceeded: false, inconclusive: true, identical: false });
    expect(inconclusive).toBe('INCONCLUSIVE');
    expect(judge('x.new', inconclusive)).toMatch(/INCONCLUSIVE/);
    expect(judge('x.new', 'FAIL')).not.toBeNull();
    expect(judge('x.new', 'IDENTICAL')).not.toBeNull();
  });

  it('accepts a PASS, decisive or not, on an unlisted row', () => {
    expect(judge('x.new', 'PASS')).toBeNull();
    expect(judge('x.new', 'PASS', true)).toBeNull();
  });

  it('is a ratchet: a listed row that resolves decisively must leave the list', () => {
    expect(judge('x.listed', 'PASS', true)).toMatch(/Delete its UNRESOLVED_ROWS entry/);
    expect(judge('x.listed', 'PASS', false), 'a marginal pass is noise, not a resolution').toBeNull();
    expect(judge('x.listed', 'INCONCLUSIVE')).toBeNull();
  });
});

describe('UNRESOLVED_ROWS', () => {
  const inputs = new Set(getAllModuleSpecs().flatMap((m) => m.inputs.map((p) => `${m.type}.${p.id}`)));
  const rows = Object.entries(UNRESOLVED_ROWS);

  it('names only inputs that exist', () => {
    expect(inputs.size).toBeGreaterThan(0);
    expect(rows.map(([row]) => row).filter((row) => !inputs.has(row))).toEqual([]);
  });

  it('gives every row a reason a person can act on', () => {
    expect(rows.filter(([, reason]) => reason.trim().length < 40).map(([row]) => row)).toEqual([]);
  });

  it('never excuses a row the required CI subset runs', () => {
    // The six modules behavioral-smoke-subset.test.ts pins to ci.yml's grep.
    const required = /^(adsr|analogVco|filter|lfo|noise|stereovca|vca)\./;
    expect(rows.map(([row]) => row).filter((row) => required.test(row))).toEqual([]);
  });

  it('holds no DOOM row (owner approval only)', () => {
    expect(rows.map(([row]) => row).filter((row) => /^doom\./i.test(row))).toEqual([]);
  });
});

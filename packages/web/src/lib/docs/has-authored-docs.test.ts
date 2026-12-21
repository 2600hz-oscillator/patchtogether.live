// The canvas's "has authored docs?" check now reads `def.docs` instead of the
// generated MODULE_DOCS file (see has-authored-docs.ts). This proves the two
// give the same answer for every registered module, so the "Annotate" entry
// shows on exactly the modules it showed on before.

import { describe, it, expect } from 'vitest';

import '$lib/audio/modules';
import '$lib/video/modules';
import '$lib/meta/modules';
import { listModuleDefs } from '$lib/audio/module-registry';
import { listVideoModuleDefs } from '$lib/video/module-registry';
import { listMetaModuleDefs } from '$lib/meta/module-registry';
import { MODULE_DOCS } from './module-docs.generated';
import { hasAuthoredDocs } from './has-authored-docs';

const allTypes = [
  ...listModuleDefs().map((d) => d.type as string),
  ...listVideoModuleDefs().map((d) => d.type as string),
  ...listMetaModuleDefs().map((d) => d.type as string),
];

describe('hasAuthoredDocs', () => {
  it('agrees with the generated MODULE_DOCS for every registered module', () => {
    const mismatches = allTypes.filter((t) => hasAuthoredDocs(t) !== !!MODULE_DOCS[t]);
    expect(mismatches).toEqual([]);
  });

  it('has no MODULE_DOCS entry for a type the registry does not know', () => {
    const known = new Set(allTypes);
    expect(Object.keys(MODULE_DOCS).filter((t) => !known.has(t))).toEqual([]);
  });

  it('is not vacuous: some modules have docs and some do not', () => {
    const withDocs = allTypes.filter((t) => hasAuthoredDocs(t));
    expect(withDocs.length).toBeGreaterThan(0);
    expect(withDocs.length).toBeLessThan(allTypes.length);
  });

  it('answers false for no type and for an unknown type', () => {
    expect(hasAuthoredDocs(null)).toBe(false);
    expect(hasAuthoredDocs(undefined)).toBe(false);
    expect(hasAuthoredDocs('')).toBe(false);
    expect(hasAuthoredDocs('no-such-module-type')).toBe(false);
  });
});

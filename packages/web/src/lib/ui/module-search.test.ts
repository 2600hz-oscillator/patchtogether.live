// The palette's search, and the rule that every module says what it is.

import { describe, expect, it } from 'vitest';

import '$lib/audio/modules';
import '$lib/video/modules';
import '$lib/meta/modules';

import { listModuleDefs } from '$lib/audio/module-registry';
import { listVideoModuleDefs } from '$lib/video/module-registry';
import { listMetaModuleDefs } from '$lib/meta/module-registry';
import { searchModules, searchRank, type SearchableModule } from './module-search';

const defs: SearchableModule[] = [
  ...listModuleDefs(),
  ...listVideoModuleDefs(),
  ...listMetaModuleDefs(),
];
const find = (q: string) => searchModules(defs, q).map((d) => d.type);

describe('every module in the palette says what it is', () => {
  // DOOM has no line because no DOOM file may change without the owner's
  // explicit approval (AGENTS.md, boundary 1). Its row shows the name alone.
  const WITHOUT = ['doom'];

  it('has a `docs.blurb` on its def', () => {
    expect(defs.length).toBeGreaterThan(0);
    const missing = defs.filter((d) => !d.docs?.blurb?.trim()).map((d) => d.type);
    expect(missing, 'add `docs: { blurb }` to the def').toEqual(WITHOUT);
  });

  it('is short, and plain in its punctuation', () => {
    for (const { type, docs } of defs) {
      const blurb = docs?.blurb;
      if (!blurb) continue;
      expect(blurb.split(/\s+/).length, `${type}: twelve words at most`).toBeLessThanOrEqual(12);
      expect(blurb.length, `${type}: must fit one line of the palette`).toBeLessThanOrEqual(62);
      expect(blurb, `${type}: no long dash, exclamation mark or full stop`).not.toMatch(/[—–!]|\.$/);
      expect(blurb, `${type}: starts with a capital or a digit`).toMatch(/^[A-Z0-9]/);
      expect(blurb, `${type}: no stray spaces`).toBe(blurb.trim().replace(/\s+/g, ' '));
    }
  });

  it('never gives two modules the same line', () => {
    const lines = defs.flatMap((d) => (d.docs?.blurb ? [d.docs.blurb] : []));
    expect(lines.filter((l, i) => lines.indexOf(l) !== i)).toEqual([]);
  });
});

describe('common words find the obvious modules', () => {
  // Most of these do not have the typed word in their name, so they are
  // found by their description.
  it.each([
    ['reverb', ['cloudseed', 'shimmershine']],
    ['delay', ['charlottesEchos', 'cofefve']],
    ['drum', ['cymbal', 'clap']],
    ['bass', ['treeohvox', 'dx7']],
    ['webcam', ['cameraInput']],
    ['lfo', ['ninelives']],
    ['sequencer', ['clipplayer', 'cartesian', 'kria', 'score']],
    ['filter', ['qbrt', 'moog904a']],
    ['synth', ['dx7', 'pentemelodica', 'tidyVco']],
    ['compressor', ['sidecar', 'mixmstrs']],
    ['hi-hat', ['cymbal']],
    ['low pass', ['filter', 'moog904a']],
  ])('%s', (query, expected) => {
    expect(find(query)).toEqual(expect.arrayContaining(expected));
  });

  it('camera finds CAMERA first', () => {
    expect(find('camera')[0]).toBe('cameraInput');
  });
});

describe('ranking', () => {
  const d = (type: string, blurb?: string) => ({ type, label: type, docs: { blurb } });

  it('puts exact, starts-with and contains name matches before descriptions', () => {
    const list = [
      d('hall', 'A big reverb'),
      d('springreverb'),
      d('reverbtank'),
      d('reverb'),
    ];
    expect(searchModules(list, 'Reverb').map((x) => x.type)).toEqual([
      'reverb',
      'reverbtank',
      'springreverb',
      'hall',
    ]);
  });

  it('holds for the real modules: no description match above a name match', () => {
    for (const q of ['reverb', 'delay', 'drum', 'filter', 'lfo', 'mixer', 'vco']) {
      const ranks = searchModules(defs, q).map((x) => searchRank(x, q));
      expect(ranks, q).toEqual([...ranks].sort((a, b) => a - b));
      expect(ranks[0], `${q} is still topped by a name`).toBeLessThan(3);
    }
  });

  it('matches descriptions by the start of each typed word, in any order', () => {
    const list = [d('a', 'Eight-step drum sequencer'), d('b', 'Mixer with EQ')];
    expect(searchModules(list, 'sequencer drum').map((x) => x.type)).toEqual(['a']);
    expect(searchModules(list, 'eq').map((x) => x.type)).toEqual(['b']);
    expect(searchModules(list, 'drum mixer')).toEqual([]);
    expect(searchModules(list, '-')).toEqual([]);
  });

  it('an empty search keeps every module in order', () => {
    expect(searchModules(defs, '')).toEqual(defs);
  });
});

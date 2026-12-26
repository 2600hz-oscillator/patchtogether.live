// Search for the "Add module" palette.
//
// Order matters because Enter adds the first result. Name matches always come
// first, in the order they have always had: exact, then starts-with, then
// contains (on the label or the type). Without that order, typing a module's
// exact name could put an earlier partial match on top. Modules found only by
// their description (the def's `docs.blurb`) follow.

export interface SearchableModule {
  type: string;
  label: string;
  docs?: { blurb?: string };
}

const NO_MATCH = -1;

/** The words in a piece of text, lower case: "Low-pass filter" is low, pass,
 *  filter. */
function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Every typed word must begin a word of the description. Beginnings only, so
 *  "eq" finds "EQ" and not "sequencer" or "frequency". */
function blurbMatches(blurb: string, query: string): boolean {
  const typed = words(query);
  if (typed.length === 0) return false;
  const have = words(blurb);
  return typed.every((t) => have.some((w) => w.startsWith(t)));
}

/** Lower is better; -1 is no match. */
export function searchRank(def: SearchableModule, query: string): number {
  const q = query.toLowerCase();
  const label = def.label.toLowerCase();
  const type = def.type.toLowerCase();
  if (label === q || type === q) return 0;
  if (label.startsWith(q) || type.startsWith(q)) return 1;
  if (label.includes(q) || type.includes(q)) return 2;
  if (def.docs?.blurb && blurbMatches(def.docs.blurb, query)) return 3;
  return NO_MATCH;
}

/** The modules that match, best first, keeping the given order within a rank.
 *  An empty query returns them all. */
export function searchModules<D extends SearchableModule>(defs: readonly D[], query: string): D[] {
  if (!query) return [...defs];
  return defs
    .map((d, i) => ({ d, i, rank: searchRank(d, query) }))
    .filter((x) => x.rank !== NO_MATCH)
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.d);
}

// RECORDERBOX loads Mediabunny on first use, not at page load.
//
// The recorder used to import Mediabunny statically. The recorder is reachable
// from the canvas (node-recorder-registry), so the whole library (about 160 KB
// gzip) sat in the canvas chunk that every first visit to /rack downloads, for
// a rack that may never hold a RECORDERBOX. Now it loads when a RECORDERBOX
// first needs it: the encoder probe a RECORDERBOX runs when it appears, or
// picking the encode profile when recording starts, whichever comes first.
//
// Two ways in:
//   * `loadMediabunny()` at an async step (the probes, the start of a chunk,
//     the remux on stop). It resolves at once after the first load.
//   * `mediabunny()` for the synchronous constructors that run only after one
//     of those async steps has loaded it. It throws if called too early, which
//     would be a bug in the recorder, not a runtime condition.
//
// `loadedMediabunny()` lets an async step skip the await when the library is
// already there, so a recording that starts after the probe runs exactly the
// same synchronous sequence it ran when the import was static.
//
// It loads recorderbox-mediabunny-parts.ts, not the package, so the lazy chunk
// keeps only the names the recorder uses (see that file).

type Mediabunny = typeof import('./recorderbox-mediabunny-parts');

let mod: Mediabunny | null = null;
let loading: Promise<Mediabunny> | null = null;

/** Load Mediabunny once. A failed load is forgotten so the next call retries. */
export function loadMediabunny(): Promise<Mediabunny> {
  if (mod) return Promise.resolve(mod);
  loading ??= import('./recorderbox-mediabunny-parts').then(
    (m) => {
      mod = m;
      return m;
    },
    (e: unknown) => {
      loading = null;
      throw e;
    },
  );
  return loading;
}

/** The loaded library, or null if nothing has loaded it yet. */
export function loadedMediabunny(): Mediabunny | null {
  return mod;
}

/** The loaded library. Only for code that runs after an awaited load. */
export function mediabunny(): Mediabunny {
  if (!mod) throw new Error('RECORDERBOX: Mediabunny used before it was loaded');
  return mod;
}

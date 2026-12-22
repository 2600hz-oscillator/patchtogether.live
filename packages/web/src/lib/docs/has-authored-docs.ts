// Does a module type have AUTHORED docs? Read from the def's own `docs` field.
//
// This is the same answer as `!!MODULE_DOCS[type]`, because
// `module-docs.generated.ts` is emitted from exactly these fields
// (contract-signature.ts `getDocsByType`). The canvas asks it on every
// right-click to decide whether to show "Annotate", and it used to ask the
// generated file. That import pulled the whole docs file (about 1.2 MB of
// source) into the canvas chunk that every first visit to /rack downloads, to
// answer one yes/no question the registry already knows. The docs pages still
// import the generated file; the canvas does not.
//
// has-authored-docs.test.ts checks the two answers agree for every module.
//
// If a later build step strips `docs` out of the client defs (the larger
// "split doc prose out of the defs" idea), this check must move with it, to a
// small generated set of documented type ids, or every "Annotate" entry vanishes.

import { getModuleDef } from '$lib/audio/module-registry';
import { getVideoModuleDef } from '$lib/video/module-registry';
import { getMetaModuleDef } from '$lib/meta/module-registry';

export function hasAuthoredDocs(type: string | null | undefined): boolean {
  if (!type) return false;
  const def = getModuleDef(type) ?? getVideoModuleDef(type) ?? getMetaModuleDef(type);
  return !!(def as { docs?: unknown } | undefined)?.docs;
}

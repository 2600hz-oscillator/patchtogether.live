// The modules a player can add right now: every registered module, less those at
// their limit and those only the rack's owner may add. The palette lists these.

import { listModuleDefs } from '$lib/audio/module-registry';
import { listVideoModuleDefs } from '$lib/video/module-registry';
import { listMetaModuleDefs } from '$lib/meta/module-registry';
import { canAddModule } from '$lib/doom/doom-gating';

export type CatalogueDef = ReturnType<
  typeof listModuleDefs | typeof listVideoModuleDefs | typeof listMetaModuleDefs
>[number];

export function addableModules(
  nodes: Record<string, { type: string } | undefined>,
  isRackOwner: boolean | undefined,
): CatalogueDef[] {
  const count = new Map<string, number>();
  for (const n of Object.values(nodes)) if (n) count.set(n.type, (count.get(n.type) ?? 0) + 1);
  return [...listModuleDefs(), ...listVideoModuleDefs(), ...listMetaModuleDefs()].filter(
    (d) => (d.maxInstances === undefined || (count.get(d.type) ?? 0) < d.maxInstances) && canAddModule(d.type, isRackOwner),
  );
}

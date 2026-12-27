// A rack as plain records: what the pure edit plans read, and what a preview
// writes to. The live store has the same shape, so the functions that plan and
// write an edit take either one; only the caller knows which it holds.

import type { Edge, ModuleNode } from './types';

export interface RackGraph {
  nodes: Record<string, ModuleNode | undefined>;
  edges: Record<string, Edge | undefined>;
}

/** The `node.data` maps an edit writes INTO, as opposed to replacing. A copy has
 *  to own these, or a write to the copy would reach the live rack through them. */
const WRITTEN_MAPS = ['columns', 'sends', 'wcolDetached', 'autoAssign'] as const;

const copyMap = (m: unknown): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries((m ?? {}) as Record<string, unknown>).map(([k, v]) => [k, Array.isArray(v) ? [...v] : v]),
  );

/**
 * A copy of the rack that an edit can be tried on without touching the real one.
 * Everything an edit writes is copied; the rest of `node.data` (clips, samples,
 * pictures: possibly megabytes) is shared and must only be read.
 */
export function copyRack(rack: RackGraph): RackGraph {
  const nodes: RackGraph['nodes'] = {};
  for (const [id, n] of Object.entries(rack.nodes)) {
    if (!n) continue;
    const data: Record<string, unknown> = { ...(n.data ?? {}) };
    for (const k of WRITTEN_MAPS) if (data[k]) data[k] = copyMap(data[k]);
    nodes[id] = {
      id: n.id,
      type: n.type,
      domain: n.domain,
      position: { x: n.position?.x ?? 0, y: n.position?.y ?? 0 },
      params: { ...(n.params ?? {}) },
      data,
    };
  }
  const edges: RackGraph['edges'] = {};
  for (const [id, e] of Object.entries(rack.edges)) {
    if (!e?.source || !e?.target) continue;
    edges[id] = {
      id: e.id,
      source: { nodeId: e.source.nodeId, portId: e.source.portId },
      target: { nodeId: e.target.nodeId, portId: e.target.portId },
      sourceType: e.sourceType,
      targetType: e.targetType,
    };
  }
  return { nodes, edges };
}

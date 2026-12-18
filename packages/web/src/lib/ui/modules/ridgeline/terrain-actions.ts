import { mutateNode } from '$lib/graph/mutate';
import { skiAreas, terrainProfile } from '$lib/audio/ridgeline-terrain';

export function selectSkiArea(nodeId: string, value: string): void {
  if (!skiAreas.some((area) => area.value === value)) return;
  mutateNode(nodeId, (node) => {
    if (!node.data) node.data = {};
    node.data.skiArea = value;
  });
}

export function toggleTerrainProfile(nodeId: string): void {
  mutateNode(nodeId, (node) => {
    if (!node.data) node.data = {};
    node.data.profile = terrainProfile(node.data) === 'height' ? 'slope' : 'height';
  });
}

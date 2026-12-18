import type { ModuleNode } from '$lib/graph/types';
import { WAVECEL_FRAME_SIZE } from './wavecel-math';
import areas from './ridgeline-areas.json';

export const skiAreas = areas.map(({ id, label }) => ({ value: id, label }));

export function skiArea(data: ModuleNode['data']) {
  return areas.find((area) => area.id === data?.skiArea) ?? areas[0]!;
}

export function terrainProfile(data: ModuleNode['data']) {
  return data?.profile === 'slope' ? 'slope' : 'height';
}

/** USGS 3DEP west-to-east transect, with one extra point at the eastern
 * boundary. Remove the line joining the ends before wrapping so the
 * oscillator doesn't play a sawtooth reset at every valley boundary. */
export function terrainCycle(row: readonly number[], profile: 'height' | 'slope'): Float32Array {
  const n = WAVECEL_FRAME_SIZE;
  if (row.length !== n + 1) throw new Error('Invalid terrain width');
  const start = row[0]!;
  const rise = row[n]! - start;
  const height = new Float32Array(n);
  for (let i = 0; i < n; i++) height[i] = row[i]! - start - rise * i / n;

  // A centred grade across four sample intervals brings out shoulders
  // and gullies without amplifying every single DEM pixel.
  const cycle = profile === 'height' ? height : height.map((_, i) =>
    height[(i + 2) % n]! - height[(i + n - 2) % n]!,
  );
  const mean = cycle.reduce((sum, x) => sum + x, 0) / n;
  const peak = cycle.reduce((max, x) => Math.max(max, Math.abs(x - mean)), 0);
  if (peak === 0) return cycle.fill(0);
  for (let i = 0; i < n; i++) cycle[i] = (cycle[i]! - mean) * 0.9 / peak;
  return cycle;
}

export interface TerrainTable {
  label: string;
  signature: string;
  frames: Float32Array[];
  /** Original survey in decimetres, north to south, for the surface view. */
  rows: readonly number[][];
  low: number;
  high: number;
}

// The registry is eager. Keep the survey in its own bundled chunk, loaded
// only when a Ridgeline voice or its dock is opened. Only IDs go into Yjs.
const tables = new Map<string, TerrainTable>();
export async function loadTerrain() {
  const { default: grids } = await import('./ridgeline-dem.json');
  return (data: ModuleNode['data']): TerrainTable => {
    const area = skiArea(data);
    const profile = terrainProfile(data);
    const signature = area.id + ':' + profile;
    const cached = tables.get(signature);
    if (cached) return cached;
    const rows = grids[area.id as keyof typeof grids];
    const table = {
      signature, label: area.label, rows,
      low: Math.min(...rows.map((row) => Math.min(...row))),
      high: Math.max(...rows.map((row) => Math.max(...row))),
      frames: rows.map((row) => terrainCycle(row, profile)),
    };
    tables.set(signature, table);
    return table;
  };
}

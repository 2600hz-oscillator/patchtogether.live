import { describe, expect, it } from 'vitest';
import { loadTerrain, skiAreas, terrainCycle } from '../ridgeline-terrain';
import { WAVECEL_FRAME_SIZE } from '../wavecel-math';
import { ridgelineDef } from './ridgeline';
import { wavecelDef } from './wavecel';

const n = WAVECEL_FRAME_SIZE;

describe('Ridgeline transects', () => {
  it('removes an arbitrary tilt and DC, keeping the feature at its surveyed phase', () => {
    const ramp = Array.from({ length: n + 1 }, (_, i) => 1000 + 2 * i);
    for (const profile of ['height', 'slope'] as const) {
      expect(terrainCycle(ramp, profile).every((v) => v === 0)).toBe(true);
    }
    ramp[64]! += 100;
    const height = terrainCycle(ramp, 'height');
    expect(height[64]).toBeCloseTo(0.9);
    expect(height[0]).toBeCloseTo(height[n - 1]!);
    const slope = terrainCycle(ramp, 'slope');
    expect(slope[62]).toBeCloseTo(0.9);
    expect(slope[66]).toBeCloseTo(-0.9);
    expect(() => terrainCycle(ramp.slice(1), 'height')).toThrow(/width/);
  });

  it('conditions every survey and both profiles into distinct playable Wavecel tables', async () => {
    const resolve = await loadTerrain();
    const distinct = new Set<string>();
    for (const { value: skiArea, label } of skiAreas) {
      for (const profile of ['height', 'slope']) {
        const table = resolve({ skiArea, profile });
        expect(table.label).toBe(label);
        expect(table.frames).toHaveLength(64);
        expect(table.low).toBeGreaterThan(0);
        expect(table.high - table.low).toBeGreaterThan(500); // decimetres
        for (const frame of table.frames) {
          expect(frame).toHaveLength(n);
          expect(frame.every(Number.isFinite)).toBe(true);
          expect(Math.abs(frame.reduce((s, v) => s + v, 0) / n)).toBeLessThan(1e-6);
          expect(Math.max(...frame.map(Math.abs))).toBeCloseTo(0.9);
        }
        expect(table.frames[0]).not.toEqual(table.frames.at(-1));
        distinct.add(table.frames[32]!.join(','));
      }
    }
    expect(distinct.size).toBe(skiAreas.length * 2);
  });

  it('uses Killington on first load and on unknown saved selections, without rewriting Wavecel', async () => {
    const resolve = await loadTerrain();
    const first = resolve(undefined);
    expect(first.signature).toBe('killington:height');
    expect(resolve({ skiArea: 'missing', profile: 'unknown' })).toBe(first);
    expect(first.high / 10).toBeCloseTo(1265.1);
    expect(resolve({ skiArea: 'yawgoo' }).high / 10).toBeCloseTo(98.1);
    expect(ridgelineDef.params.find((p) => p.id === 'morph')?.defaultValue).toBe(0.5);
    expect(wavecelDef.params.find((p) => p.id === 'morph')?.defaultValue).toBe(0);
  });
});

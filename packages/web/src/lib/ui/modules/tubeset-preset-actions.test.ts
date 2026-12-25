import { describe, expect, it } from 'vitest';
import { tubesetDef } from '$lib/video/modules/tubeset';
import { TUBESET_PRESETS } from '$lib/video/tubeset/presets';
import { tubesetPresetStamp } from './tubeset-preset-actions';

describe('tubesetPresetStamp', () => {
  const userParams = tubesetDef.params.filter((p) => p.id !== 'freeze');

  it('is total: every slot writes every user param, within its def range', () => {
    for (let slot = 0; slot < TUBESET_PRESETS.length; slot++) {
      const stamp = tubesetPresetStamp(slot)!;
      expect(stamp, `slot ${slot}`).not.toBeNull();
      expect(Object.keys(stamp).sort()).toEqual(userParams.map((p) => p.id).sort());
      for (const p of userParams) {
        const v = stamp[p.id]!;
        expect(Number.isFinite(v), `${slot}:${p.id} finite`).toBe(true);
        expect(v, `${slot}:${p.id} >= min`).toBeGreaterThanOrEqual(p.min);
        expect(v, `${slot}:${p.id} <= max`).toBeLessThanOrEqual(p.max);
      }
      expect(stamp.preset).toBe(slot);
    }
  });

  it('never stamps the harness freeze toggle', () => {
    expect('freeze' in tubesetPresetStamp(0)!).toBe(false);
  });

  it('returns null for slots outside the bank', () => {
    expect(tubesetPresetStamp(-1)).toBeNull();
    expect(tubesetPresetStamp(TUBESET_PRESETS.length)).toBeNull();
    expect(tubesetPresetStamp(Number.NaN)).toBeNull();
  });

  it('the preset param options name every bank slot in order', () => {
    const preset = tubesetDef.params.find((p) => p.id === 'preset')!;
    expect(preset.options?.map((o) => o.label)).toEqual(TUBESET_PRESETS.map((p) => p.name));
    expect(preset.max).toBe(TUBESET_PRESETS.length - 1);
  });
});

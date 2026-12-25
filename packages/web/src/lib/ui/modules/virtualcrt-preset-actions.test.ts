import { describe, expect, it } from 'vitest';
import { virtualcrtDef } from '$lib/video/modules/virtualcrt';
import { VC_PRESETS } from '$lib/video/virtualcrt/params';
import { isModParamKey } from '$lib/video/tubeset/mod-slots';
import { VC_MOD_PARAM_DEFS } from '$lib/video/virtualcrt/mod-slots';
import { shellParamWrite } from '$lib/ui/workflow/shell-param-writes';
import { virtualcrtPresetStamp } from './virtualcrt-preset-actions';

describe('virtualcrtPresetStamp', () => {
  // MOD slots are routing, not look; freeze and the gate levels are not settings.
  const NOT_A_LOOK = new Set(['freeze', 'mirrorXGate', 'mirrorYGate']);
  const userParams = virtualcrtDef.params.filter((p) => !NOT_A_LOOK.has(p.id) && !isModParamKey(p.id));

  it('is total: every slot writes every user (non-mod) param, within its def range', () => {
    for (let slot = 0; slot < VC_PRESETS.length; slot++) {
      const stamp = virtualcrtPresetStamp(slot)!;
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

  it('never stamps a mod-slot param, freeze or a gate level', () => {
    for (let slot = 0; slot < VC_PRESETS.length; slot++) {
      const stamp = virtualcrtPresetStamp(slot)!;
      for (const p of VC_MOD_PARAM_DEFS) expect(p.id in stamp, `${slot}:${p.id}`).toBe(false);
      for (const k of NOT_A_LOOK) expect(k in stamp, `${slot}:${k}`).toBe(false);
    }
  });

  it('returns null for slots outside the bank', () => {
    expect(virtualcrtPresetStamp(-1)).toBeNull();
    expect(virtualcrtPresetStamp(VC_PRESETS.length)).toBeNull();
    expect(virtualcrtPresetStamp(Number.NaN)).toBeNull();
  });

  it('the face reaches the recall: the preset cell has a shell writer', () => {
    expect(shellParamWrite('virtualcrt', 'preset')).toBeTypeOf('function');
    expect(shellParamWrite('virtualcrt', 'fold'), 'ordinary controls keep the ordinary path').toBeNull();
  });

  it('the preset param options name every bank slot in order', () => {
    const preset = virtualcrtDef.params.find((p) => p.id === 'preset')!;
    expect(preset.options?.map((o) => o.label)).toEqual(VC_PRESETS.map((p) => p.name));
    expect(preset.max).toBe(VC_PRESETS.length - 1);
  });
});

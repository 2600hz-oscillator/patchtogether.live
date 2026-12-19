import { describe, expect, it } from 'vitest';
import type { ParamDef } from '$lib/graph/types';
import type { MaschineControlData } from '$lib/graph/maschine-control';
import { MASCHINE_ENCODERS } from '$lib/graph/maschine-control';
import {
  MASCHINE_POSITION_MAX,
  MaschineScreenMode,
  decodeMaschineSysex,
  type MaschineTxMessage,
} from './maschine-protocol';
import {
  MaschineFeedback,
  maschineSurfaceState,
  maschineValueText,
  turnEncoder,
  type ResolvedMaschineSlot,
} from './maschine-surface';

const cutoff: ParamDef = {
  id: 'cutoff',
  label: 'Cutoff',
  defaultValue: 0.5,
  min: 0,
  max: 1,
  curve: 'linear',
};
const wave: ParamDef = {
  id: 'wave',
  label: 'Wave',
  defaultValue: 0,
  min: 0,
  max: 2,
  curve: 'discrete',
  options: [
    { value: 0, label: 'SINE' },
    { value: 1, label: 'SAW' },
    { value: 2, label: 'SQUARE' },
  ],
};

/** A tiny live rack: values the resolver reads and the tests mutate. */
function rack(values: Record<string, number>) {
  const defs: Record<string, ParamDef> = { cutoff, wave };
  const resolveSlot = (moduleId: string, paramId: string): ResolvedMaschineSlot | null => {
    const def = defs[paramId];
    if (!def || moduleId === 'gone') return null;
    return {
      moduleId,
      paramId,
      def,
      value: values[`${moduleId}:${paramId}`] ?? def.defaultValue,
      colorHex: '#ff0000',
    };
  };
  const resolveScreenTitle = (moduleId: string) =>
    moduleId === 'rec-1' ? 'RECORDERBOX' : null;
  return { resolveSlot, resolveScreenTitle };
}

function collect(): { frames: MaschineTxMessage[]; send: (f: Uint8Array) => void } {
  const frames: MaschineTxMessage[] = [];
  return {
    frames,
    send: (f) => {
      const msg = decodeMaschineSysex(f);
      if (!msg) throw new Error('feedback emitted an undecodable frame');
      frames.push(msg);
    },
  };
}

describe('maschineSurfaceState', () => {
  it('resolves bound slots and leaves the rest empty', () => {
    const data: MaschineControlData = {
      slots: { '0': { moduleId: 'flt', paramId: 'cutoff' }, '5': { moduleId: 'vco', paramId: 'wave', name: 'Shape' } },
    };
    const state = maschineSurfaceState({ data, ...rack({ 'flt:cutoff': 1, 'vco:wave': 1 }) });
    expect(state.slots).toHaveLength(MASCHINE_ENCODERS);
    expect(state.slots[0]).toEqual({
      label: 'Cutoff',
      colorHex: '#ff0000',
      position: MASCHINE_POSITION_MAX,
      text: '1.00',
    });
    expect(state.slots[5]?.label).toBe('Shape');
    expect(state.slots[5]?.text).toBe('SAW');
    expect(state.slots.filter((s) => s === null)).toHaveLength(MASCHINE_ENCODERS - 2);
  });

  it('treats an unresolvable binding as an empty slot', () => {
    const data: MaschineControlData = { slots: { '2': { moduleId: 'gone', paramId: 'cutoff' } } };
    expect(maschineSurfaceState({ data, ...rack({}) }).slots[2]).toBeNull();
  });

  it('puts an assigned screen in video mode and an unassigned one in legends', () => {
    const data: MaschineControlData = { screens: { '1': { moduleId: 'rec-1' } } };
    const { screens } = maschineSurfaceState({ data, ...rack({}) });
    expect(screens[0]).toEqual({ mode: MaschineScreenMode.Legends, title: '', sourceId: null });
    expect(screens[1]).toEqual({
      mode: MaschineScreenMode.Video,
      title: 'RECORDERBOX',
      sourceId: 'rec-1',
    });
  });

  it('falls back to legends when the assigned source is not a live video module', () => {
    const data: MaschineControlData = { screens: { '0': { moduleId: 'not-video' } } };
    const { screens } = maschineSurfaceState({ data, ...rack({}) });
    expect(screens[0].mode).toBe(MaschineScreenMode.Legends);
    expect(screens[0].sourceId).toBeNull();
  });
});

describe('maschineValueText', () => {
  it('prints an option label for a stepped param and a number otherwise', () => {
    expect(maschineValueText(wave, 2)).toBe('SQUARE');
    expect(maschineValueText({ ...cutoff, units: 'Hz', max: 20000 }, 440)).toBe('440 Hz');
  });
});

describe('MaschineFeedback', () => {
  const data: MaschineControlData = {
    slots: { '0': { moduleId: 'flt', paramId: 'cutoff' } },
    screens: { '1': { moduleId: 'rec-1' } },
  };

  it('paints the whole device on first sync', () => {
    const fb = new MaschineFeedback();
    const out = collect();
    fb.sync(maschineSurfaceState({ data, ...rack({}) }), out.send);
    // 1 bound slot = legend + value; 7 empty = clear each; 2 screens.
    expect(out.frames.filter((f) => f.cmd === 'slotLegend')).toHaveLength(1);
    expect(out.frames.filter((f) => f.cmd === 'slotValue')).toHaveLength(1);
    expect(out.frames.filter((f) => f.cmd === 'slotClear')).toHaveLength(MASCHINE_ENCODERS - 1);
    expect(out.frames.filter((f) => f.cmd === 'screenMode')).toHaveLength(2);
  });

  it('sends nothing when nothing changed', () => {
    const fb = new MaschineFeedback();
    const state = maschineSurfaceState({ data, ...rack({}) });
    fb.sync(state, () => {});
    const out = collect();
    expect(fb.sync(maschineSurfaceState({ data, ...rack({}) }), out.send)).toBe(0);
    expect(out.frames).toEqual([]);
  });

  it('sends only the value when a param moves', () => {
    const fb = new MaschineFeedback();
    fb.sync(maschineSurfaceState({ data, ...rack({ 'flt:cutoff': 0 }) }), () => {});
    const out = collect();
    fb.sync(maschineSurfaceState({ data, ...rack({ 'flt:cutoff': 1 }) }), out.send);
    expect(out.frames).toEqual([
      { cmd: 'slotValue', slot: 0, position: MASCHINE_POSITION_MAX, text: '1.00' },
    ]);
  });

  it('clears a slot once when its binding goes away', () => {
    const fb = new MaschineFeedback();
    fb.sync(maschineSurfaceState({ data, ...rack({}) }), () => {});
    const out = collect();
    const empty: MaschineControlData = { screens: data.screens };
    fb.sync(maschineSurfaceState({ data: empty, ...rack({}) }), out.send);
    expect(out.frames).toEqual([{ cmd: 'slotClear', slot: 0 }]);
    expect(fb.sync(maschineSurfaceState({ data: empty, ...rack({}) }), out.send)).toBe(0);
  });

  it('sends a screen mode only when the mode or title changes', () => {
    const fb = new MaschineFeedback();
    fb.sync(maschineSurfaceState({ data, ...rack({}) }), () => {});
    const out = collect();
    const unassigned: MaschineControlData = { slots: data.slots };
    fb.sync(maschineSurfaceState({ data: unassigned, ...rack({}) }), out.send);
    expect(out.frames).toEqual([
      { cmd: 'screenMode', screen: 1, mode: MaschineScreenMode.Legends, title: '' },
    ]);
  });

  it('repaints everything after reset', () => {
    const fb = new MaschineFeedback();
    const state = maschineSurfaceState({ data, ...rack({}) });
    const first = fb.sync(state, () => {});
    fb.reset();
    expect(fb.sync(state, () => {})).toBe(first);
  });
});

describe('turnEncoder', () => {
  const slot = (def: ParamDef, value: number): ResolvedMaschineSlot => ({
    moduleId: 'm',
    paramId: def.id,
    def,
    value,
    colorHex: '#ffffff',
  });

  it('moves a continuous param in the turned direction and stays in range', () => {
    const up = turnEncoder(slot(cutoff, 0.5), 1);
    const down = turnEncoder(slot(cutoff, 0.5), -1);
    expect(up).toBeGreaterThan(0.5);
    expect(down).toBeLessThan(0.5);
    expect(turnEncoder(slot(cutoff, 0.999), 4)).toBeLessThanOrEqual(1);
  });

  it('steps a stepped param one option per detent', () => {
    expect(turnEncoder(slot(wave, 0), 1)).toBe(1);
    expect(turnEncoder(slot(wave, 2), -1)).toBe(1);
  });

  it('writes nothing at an end stop, for a zero delta, or for an empty slot', () => {
    expect(turnEncoder(slot(cutoff, 1), 1)).toBeNull();
    expect(turnEncoder(slot(wave, 2), 1)).toBeNull();
    expect(turnEncoder(slot(cutoff, 0.5), 0)).toBeNull();
    expect(turnEncoder(null, 1)).toBeNull();
  });

  it('takes a smaller step when fine', () => {
    const coarse = turnEncoder(slot(cutoff, 0.5), 1)! - 0.5;
    const fine = turnEncoder(slot(cutoff, 0.5), 1, true)! - 0.5;
    expect(fine).toBeGreaterThan(0);
    expect(fine).toBeLessThan(coarse);
  });
});

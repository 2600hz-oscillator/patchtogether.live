import { describe, expect, it } from 'vitest';
import type { ParamDef } from '$lib/graph/types';
import { MASCHINE_ENCODERS } from '$lib/graph/maschine-control';
import {
  MASCHINE_LED_COUNT,
  MASCHINE_POSITION_MAX,
  MaschineScreenMode,
  decodeMaschineSysex,
  type MaschineTxMessage,
} from './maschine-protocol';
import type { MaschineDeviceView, MaschineKnobTarget, MaschineScreenSpec } from './maschine-modes';
import {
  MaschineFeedback,
  ledRuns,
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
  return (t: MaschineKnobTarget): ResolvedMaschineSlot | null => {
    const def = defs[t.paramId];
    if (!def || t.moduleId === 'gone') return null;
    return { ...t, def, value: values[`${t.moduleId}:${t.paramId}`] ?? def.defaultValue, colorHex: '#ff0000' };
  };
}

const legends = (title: string): MaschineScreenSpec => ({
  mode: MaschineScreenMode.Legends,
  title,
  accentHex: '#ff7a10',
  sourceId: null,
  overlay: null,
});

/** The modes' view with knob 0 on the filter cutoff and knob 5 on the VCO wave. */
function view(over: Partial<MaschineDeviceView> = {}): MaschineDeviceView {
  const knobs: Array<MaschineKnobTarget | null> = new Array(MASCHINE_ENCODERS).fill(null);
  knobs[0] = { moduleId: 'flt', paramId: 'cutoff' };
  knobs[5] = { moduleId: 'vco', paramId: 'wave' };
  return { screens: [legends('FILTER'), legends('VCO')], knobs, leds: new Uint8Array(MASCHINE_LED_COUNT), line: '', ...over };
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
  it("shows each knob's control and leaves the rest empty", () => {
    const state = maschineSurfaceState(view(), rack({ 'flt:cutoff': 1, 'vco:wave': 1 }));
    expect(state.slots).toHaveLength(MASCHINE_ENCODERS);
    expect(state.slots[0]).toEqual({ label: 'Cutoff', colorHex: '#ff0000', position: MASCHINE_POSITION_MAX, text: '1.00' });
    expect(state.slots[5]?.label).toBe('Wave');
    expect(state.slots[5]?.text).toBe('SAW');
    expect(state.slots.filter((s) => s === null)).toHaveLength(MASCHINE_ENCODERS - 2);
  });

  it('treats a control that no longer resolves as an empty knob', () => {
    const knobs = view().knobs.slice();
    knobs[2] = { moduleId: 'gone', paramId: 'cutoff' };
    expect(maschineSurfaceState(view({ knobs }), rack({})).slots[2]).toBeNull();
  });

  it('cuts a long title to the limit', () => {
    const state = maschineSurfaceState(view({ screens: [legends('X'.repeat(40)), legends('')] }), rack({}));
    expect(state.screens[0].title).toHaveLength(24);
  });
});

describe('maschineValueText', () => {
  it('prints an option label for a stepped param and a number otherwise', () => {
    expect(maschineValueText(wave, 2)).toBe('SQUARE');
    expect(maschineValueText({ ...cutoff, units: 'Hz', max: 20000 }, 440)).toBe('440 Hz');
  });
});

describe('ledRuns', () => {
  it('is every LED with nothing before, and only the changed runs after', () => {
    const a = new Uint8Array(MASCHINE_LED_COUNT);
    expect(ledRuns(null, a)).toEqual([[0, Array.from(a)]]);
    const b = Uint8Array.from(a);
    b[3] = 9;
    b[5] = 9; // within the gap: one run 3..5
    b[90] = 7; // far away: its own run
    expect(ledRuns(a, b)).toEqual([[3, [9, 0, 9]], [90, [7]]]);
    expect(ledRuns(b, b)).toEqual([]);
  });
});

describe('MaschineFeedback', () => {
  it('paints the whole device on first sync', () => {
    const fb = new MaschineFeedback();
    const out = collect();
    fb.sync(maschineSurfaceState(view(), rack({})), out.send);
    // 2 filled knobs = legend + value each; 6 empty = clear each; 2 screens,
    // each a mode and an accent; every LED in one message; no overlay.
    expect(out.frames.filter((f) => f.cmd === 'slotLegend')).toHaveLength(2);
    expect(out.frames.filter((f) => f.cmd === 'slotValue')).toHaveLength(2);
    expect(out.frames.filter((f) => f.cmd === 'slotClear')).toHaveLength(MASCHINE_ENCODERS - 2);
    expect(out.frames.filter((f) => f.cmd === 'screenMode')).toHaveLength(2);
    expect(out.frames.filter((f) => f.cmd === 'screenAccent')).toHaveLength(2);
    expect(out.frames.filter((f) => f.cmd === 'leds')).toHaveLength(1);
    expect(out.frames.filter((f) => f.cmd === 'overlay')).toHaveLength(0);
  });

  it('sends nothing when nothing changed', () => {
    const fb = new MaschineFeedback();
    fb.sync(maschineSurfaceState(view(), rack({})), () => {});
    const out = collect();
    expect(fb.sync(maschineSurfaceState(view(), rack({})), out.send)).toBe(0);
    expect(out.frames).toEqual([]);
  });

  it('sends only the value when a param moves', () => {
    const fb = new MaschineFeedback();
    fb.sync(maschineSurfaceState(view(), rack({ 'flt:cutoff': 0 })), () => {});
    const out = collect();
    fb.sync(maschineSurfaceState(view(), rack({ 'flt:cutoff': 1 })), out.send);
    expect(out.frames).toEqual([{ cmd: 'slotValue', slot: 0, position: MASCHINE_POSITION_MAX, text: '1.00' }]);
  });

  it('clears a knob once when nothing is under it any more', () => {
    const fb = new MaschineFeedback();
    fb.sync(maschineSurfaceState(view(), rack({})), () => {});
    const knobs = view().knobs.slice();
    knobs[0] = null;
    const out = collect();
    fb.sync(maschineSurfaceState(view({ knobs }), rack({})), out.send);
    expect(out.frames).toEqual([{ cmd: 'slotClear', slot: 0 }]);
    expect(fb.sync(maschineSurfaceState(view({ knobs }), rack({})), out.send)).toBe(0);
  });

  it('sends a screen mode, an accent or an overlay only when it changes', () => {
    const fb = new MaschineFeedback();
    fb.sync(maschineSurfaceState(view(), rack({})), () => {});
    const out = collect();
    const right: MaschineScreenSpec = { ...legends('VCO'), mode: MaschineScreenMode.Video, sourceId: 'cam', accentHex: '#2060ff' };
    fb.sync(maschineSurfaceState(view({ screens: [legends('FILTER'), right] }), rack({})), out.send);
    expect(out.frames).toEqual([
      { cmd: 'screenMode', screen: 1, mode: MaschineScreenMode.Video, title: 'VCO' },
      { cmd: 'screenAccent', screen: 1, rgb: [0x20, 0x60, 0xff] },
    ]);
    const shown = collect();
    const banner = { ...legends('FILTER'), overlay: { text: 'Keyboard', colorHex: '#ffffff' } };
    fb.sync(maschineSurfaceState(view({ screens: [banner, right] }), rack({})), shown.send);
    expect(shown.frames).toEqual([{ cmd: 'overlay', screen: 0, rgb: [255, 255, 255], text: 'Keyboard' }]);
    const gone = collect();
    fb.sync(maschineSurfaceState(view({ screens: [legends('FILTER'), right] }), rack({})), gone.send);
    expect(gone.frames).toEqual([{ cmd: 'overlay', screen: 0, rgb: [255, 255, 255], text: '' }]);
  });

  it('sends only the LEDs that changed', () => {
    const fb = new MaschineFeedback();
    fb.sync(maschineSurfaceState(view(), rack({})), () => {});
    const leds = new Uint8Array(MASCHINE_LED_COUNT);
    leds[100] = 6;
    const out = collect();
    fb.sync(maschineSurfaceState(view({ leds }), rack({})), out.send);
    expect(out.frames).toEqual([{ cmd: 'leds', first: 100, bytes: [6] }]);
  });

  it('repaints everything after reset', () => {
    const fb = new MaschineFeedback();
    const state = maschineSurfaceState(view(), rack({}));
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

describe('maschineSurfaceState: a touched knob and a knob’s own label (review, 2026-12-24)', () => {
  it('a touched knob’s screen shows its label and value over it, cut to the overlay', () => {
    const v = view();
    v.screens[1] = { ...v.screens[1], touched: 5 };
    const state = maschineSurfaceState(v, rack({ 'vco:wave': 1 }));
    expect(state.screens[1].overlay).toEqual({ text: 'Wave SAW', colorHex: '#ff0000' });
    expect('touched' in state.screens[1]).toBe(false); // not sent on to the device
    // a touched knob with nothing under it keeps the screen as it was
    v.screens[0] = { ...v.screens[0], touched: 3 };
    expect(maschineSurfaceState(v, rack({})).screens[0].overlay).toBeNull();
  });

  it('a knob the modes label (VOLUME: "Lane 2") shows that label', () => {
    const knobs = view().knobs.slice();
    knobs[1] = { moduleId: 'mix', paramId: 'cutoff', label: 'Lane 2' };
    expect(maschineSurfaceState(view({ knobs }), rack({})).slots[1]?.label).toBe('Lane 2');
  });
});

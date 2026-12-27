// Design on the Maschine+ (maschine-design.ts), run through the real modes: how
// it opens and closes, where the pads and knobs go, and that none of it asks for
// a change to the rack.
import { describe, expect, it } from 'vitest';
import type { ClipPadState } from '$lib/audio/modules/clip-types';
import {
  MASCHINE_LED_PAD,
  MASCHINE_OVERLAY_MAX,
  MASCHINE_SCREEN_BUTTONS,
  MASCHINE_TITLE_MAX,
  MASCHINE_VIDEO,
  MaschineButton as B,
  MaschineLed,
  MaschineLedState,
  type MaschineRxEvent,
} from './maschine-protocol';
import { MaschineModes, type MaschineAction, type MaschineLaneWorld, type MaschineModuleView, type MaschineWorld } from './maschine-modes';
import {
  MASCHINE_DESIGN_PADS,
  MASCHINE_DESIGN_ROWS,
  emptyMaschineDesignWorld,
  type MaschineDesignModule,
  type MaschineDesignPlaceKey,
  type MaschineDesignScreen,
  type MaschineDesignWorld,
} from './maschine-design';
import { MASCHINE_DESIGN_LAYOUT, paintMaschineDesign } from './maschine-design-paint';
import type { MaschineHelpCtx } from './maschine-help-paint';

const HEXES = ['#d92626', '#e07020', '#e0c020', '#30b040', '#20b0b0', '#3060e0', '#8040d0', '#d040a0'];
const mod = (id: string, over: Partial<MaschineDesignModule> = {}): MaschineDesignModule => ({
  id, name: id, tag: 'FX', hasInputs: true, hasOutputs: true, status: 'Reaches the Mixer', cables: [], ...over,
});
const stack = (...ids: string[]) => ids.map((id, i) => mod(id, { slot: i + 1 }));

function designWorld(over: Partial<Record<MaschineDesignPlaceKey, MaschineDesignModule[]>> = {}, undo: Partial<MaschineDesignWorld> = {}): MaschineDesignWorld {
  const modules: Partial<Record<MaschineDesignPlaceKey, MaschineDesignModule[]>> = {
    'lane:1': stack('Kick', 'Drive'),
    'lane:3': stack('Tidy VCO', 'Filter', 'Delay'),
    video: [mod('Acidwarp', { tag: 'Video', hasInputs: false, status: 'Placed, not on air' }), mod('Toybox', { tag: 'Video' })],
    builtins: [
      mod('Mixer'), mod('Clip Player', { hasInputs: false }),
      mod('missing:synesthesia', { name: 'Synesthesia', missing: true, hasInputs: false, hasOutputs: false, status: 'Missing · Add to Video' }),
      mod('Recorderbox', { hasOutputs: false }), mod('Output 1'),
    ],
    loose: [mod('Note card', { hasInputs: false, hasOutputs: false, status: 'No patch points' })],
    ...over,
  };
  const w = emptyMaschineDesignWorld(HEXES);
  return {
    ...w,
    places: w.places.map((p) => ({
      ...p,
      modules: modules[p.key] ?? [],
      route: p.key === 'lane:3' ? Array.from({ length: 5 }, (_, i) => ({ left: `hop ${i + 1}`, right: '→ on' })) : [],
    })),
    devices: { mixer: 'Mixer', clips: 'Clip Player', synesthesia: 'missing:synesthesia', recorderbox: 'Recorderbox', output1: 'Output 1' },
    ...undo,
  };
}

function rack(design: () => MaschineDesignWorld = designWorld): MaschineWorld {
  const view = (title: string): MaschineModuleView => ({ id: title, title: title.toUpperCase(), controls: [{ paramId: 'p' }], picture: false });
  const lane = (i: number, ids: string[]): MaschineLaneWorld => ({
    colorHex: HEXES[i]!, modules: ids.map(view), clips: new Array<ClipPadState>(16).fill('loaded'), playing: null, queued: null, mono: false,
    keyRoot: 0, keyScale: [], step: { slot: 0, length: 16, notes: [], playhead: null }, volume: { moduleId: 'Mixer', paramId: `ch${i + 1}_volume` },
  });
  return {
    lanes: HEXES.map((_, i) => lane(i, i === 0 ? ['Kick', 'Drive'] : i === 2 ? ['Tidy VCO', 'Filter', 'Delay'] : [])),
    scenes: new Array(16).fill(false).map((_, i) => i === 0),
    scenePlaying: null, sceneQueued: null, looks: new Array(16).fill(true), lookPlaying: null, lookQueued: null,
    videoModules: [view('Output 1'), view('Toybox')].map((m) => ({ ...m, picture: true })),
    running: false, bpm: 120, canUndo: true, canRedo: true, canPaste: true, design,
  };
}

/** The panel, with a clock slow enough that no two presses are a double tap. */
class Panel {
  readonly m = new MaschineModes();
  now = 0;
  constructor(public w: MaschineWorld = rack()) {}
  send(ev: MaschineRxEvent): MaschineAction[] {
    this.now += 900;
    return this.m.handle(ev, this.w, this.now);
  }
  down = (id: number) => this.send({ kind: 'button', id, down: true });
  up = (id: number) => this.send({ kind: 'button', id, down: false });
  press = (id: number) => [...this.down(id), ...this.up(id)];
  key = (n: number) => this.press(MASCHINE_SCREEN_BUTTONS[n - 1]!);
  /** By the printed number. */
  pad(n: number, down?: boolean): MaschineAction[] {
    const r = n - 1;
    const pad = (3 - (r >> 2)) * 4 + (r & 3);
    const out: MaschineAction[] = [];
    if (down !== false) out.push(...this.send({ kind: 'pad', pad, down: true, velocity: 90 }));
    if (down !== true) out.push(...this.send({ kind: 'pad', pad, down: false, velocity: 0 }));
    return out;
  }
  turn = (delta: number) => this.send({ kind: 'nav', delta });
  knob = (n: number, delta: number) => this.send({ kind: 'encoder', slot: n - 1, delta });
  view() {
    return this.m.view(this.w, this.now);
  }
  get line() {
    return this.view().line;
  }
  get overlays() {
    return this.view().screens.map((s) => s.overlay?.text ?? null);
  }
  screen(i: 0 | 1): MaschineDesignScreen {
    return this.view().screens[i].design!;
  }
  picked(i: 0 | 1 = 0): string | undefined {
    return this.screen(i).rows.find((r) => r.picked)?.left;
  }
  padLight(n: number): number {
    const r = n - 1;
    return this.view().leds[MASCHINE_LED_PAD + (3 - (r >> 2)) * 4 + (r & 3)]!;
  }
  light = (led: number) => this.view().leds[led]!;
}

function designing(w?: MaschineWorld): Panel {
  const p = new Panel(w);
  p.press(B.PLUGIN);
  return p;
}
const state = (byte: number) => byte & 3;

describe('Design: in and out', () => {
  it('PLUG-IN opens on the lane and the module on the left screen; PLUG-IN again goes back', () => {
    const p = new Panel();
    p.key(3);
    p.press(B.KEYBOARD);
    expect(state(p.light(MaschineLed.PLUGIN))).toBe(MaschineLedState.Dim);
    p.press(B.PLUGIN);
    expect(p.line).toBe('Design · Rack · Lane 3');
    expect(p.picked()).toBe('01 Tidy VCO');
    expect(state(p.light(MaschineLed.PLUGIN))).toBe(MaschineLedState.Bright);
    p.press(B.PLUGIN);
    expect(p.line).toBe('Play · Keyboard · Lane 3');
  });

  it('from Video it opens on the module on the screens, and takes the one picked back', () => {
    const p = new Panel();
    p.press(B.CHANNEL);
    p.turn(1);
    p.press(B.PLUGIN);
    expect(p.line).toBe('Design · Rack · Video area');
    expect(p.picked()).toBe('Toybox');
    p.pad(16);
    p.press(B.PLUGIN);
    expect(p.line).toBe('Video · Output 1');
  });

  it('a lane picked in Design is the lane played after PLUG-IN or a view button, and not after CHANNEL', () => {
    const p = designing();
    p.pad(3);
    p.press(B.PLUGIN);
    expect(p.line).toBe('Play · Pad · Lane 3');
    p.press(B.PLUGIN);
    p.pad(5);
    p.press(B.KEYBOARD);
    expect(p.line).toBe('Play · Keyboard · Lane 5');
    p.press(B.PLUGIN);
    p.pad(1);
    p.press(B.CHANNEL);
    p.press(B.CHANNEL);
    expect(p.line).toBe('Scenes · Lane 5');
    p.press(B.PLUGIN);
    p.down(B.SHIFT);
    p.press(B.CHANNEL); // back one from Scene, the mode underneath
    p.up(B.SHIFT);
    expect(p.line).toMatch(/^Video/);
  });

  it('opened again in the same place, it keeps the module picked there', () => {
    const p = designing();
    p.turn(1);
    expect(p.picked()).toBe('02 Drive');
    p.press(B.PLUGIN);
    p.press(B.PLUGIN);
    expect(p.picked()).toBe('02 Drive');
  });

  it('a held key is let go on the way in, and pads down either side of the door play nothing', () => {
    const p = new Panel();
    p.press(B.KEYBOARD);
    expect(p.pad(1, true)).toMatchObject([{ kind: 'note', on: true }]);
    expect(p.down(B.PLUGIN)).toMatchObject([{ kind: 'note', on: false }]);
    p.up(B.PLUGIN);
    expect(p.pad(1, false)).toEqual([]);
    expect(p.pad(2, true)).toEqual([]);
    p.press(B.PLUGIN);
    expect(p.pad(2, false)).toEqual([]);
    expect(p.m.releaseAll()).toEqual([]);
  });

  it('a take keeps the pads: PLUG-IN waits for it and stops nothing', () => {
    const p = new Panel();
    p.w = {
      ...p.w,
      record: { lane: 0, slot: 3, phase: 'armed', overdub: false, step: null, length: 16, div: 3, divLabel: '1x', divCount: 7, root: 0, keyLabel: 'C maj', sounding: [] },
    };
    expect(p.press(B.PLUGIN)).toEqual([]);
    expect(p.overlays[0]).toBe('Finish take first');
    expect(p.m.design.active).toBe(false);
  });

  it('REC in Design records on the lane being played, not the one on the screens', () => {
    const p = designing({ ...rack(), lanes: rack().lanes.map((l) => ({ ...l, clips: new Array<ClipPadState>(16).fill('empty') })) });
    p.pad(3);
    expect(p.press(B.REC)).toEqual([{ kind: 'recStart', lane: 0, slot: 0, overdub: false }]);
    expect(p.m.design.active).toBe(false);
  });

  it('losing the device closes it, back in the view it was opened from', () => {
    const p = new Panel();
    p.press(B.STEP);
    p.press(B.PLUGIN);
    p.pad(3);
    p.key(8);
    p.m.dropDesign();
    expect(p.line).toBe('Play · Step · Lane 1 · Clip 1');
  });
});

describe('Design and the stage lock', () => {
  it('locked, PLUG-IN and BROWSER say so and nothing opens', () => {
    const p = new Panel();
    p.press(B.LOCK);
    for (const b of [B.PLUGIN, B.BROWSER]) {
      expect(p.press(b)).toEqual([]);
      expect(p.overlays[0]).toBe('Locked');
      expect(p.m.design.active).toBe(false);
    }
  });

  it('LOCK in Design closes it, back in the view it was opened from', () => {
    const p = designing();
    p.pad(3);
    p.press(B.LOCK);
    expect(p.line).toBe('Play · Pad · Lane 1 · Locked');
    expect(p.overlays[0]).toBe('Locked');
  });
});

describe('Design: Rack', () => {
  it('every pad goes where the map says', () => {
    const p = designing();
    const want = [
      ...Array.from({ length: 8 }, (_, i) => `Lane ${i + 1}`), 'Video area', 'Built-ins', 'Built-ins', 'Built-ins', 'Send 1', 'Send 2', 'Built-ins', 'Built-ins',
    ];
    want.forEach((place, i) => {
      p.pad(i + 1);
      expect(p.line, `pad ${i + 1}`).toBe(`Design · Rack · ${place}`);
    });
    const device = (n: number) => {
      p.pad(n);
      return p.picked();
    };
    expect([10, 11, 12, 15, 16].map(device)).toEqual(['Mixer', 'Synesthesia', 'Recorderbox', 'Clip Player', 'Output 1']);
    p.pad(3);
    p.press(B.MIXER);
    expect(p.picked()).toBe('Mixer');
  });

  it('the lights: the picked place bright, filled ones dim, empty ones dark, a held pad white', () => {
    const p = designing();
    expect([1, 2, 3, 10, 11].map((n) => state(p.padLight(n)))).toEqual([
      MaschineLedState.Bright, 0, MaschineLedState.Dim, MaschineLedState.Dim, 0,
    ]);
    p.pad(2, true);
    const held = p.padLight(2);
    p.pad(2, false);
    expect(state(p.padLight(2))).toBe(MaschineLedState.Bright); // empty, but where we are
    expect(held).not.toBe(p.padLight(2));
  });

  it('up is up: the turn and the tilt climb a lane and go down a list, and the ends stop', () => {
    const p = designing();
    p.pad(3);
    expect(p.picked()).toBe('03 Delay'); // the newest
    expect(p.screen(0).rows.map((r) => r.left)).toEqual(['03 Delay', '02 Filter', '01 Tidy VCO']);
    p.turn(1);
    expect(p.picked()).toBe('03 Delay');
    p.press(B.ENCODER_DOWN);
    expect(p.picked()).toBe('02 Filter');
    p.knob(2, -5);
    expect(p.picked()).toBe('01 Tidy VCO');
    p.press(B.ENCODER_UP);
    expect(p.picked()).toBe('02 Filter');
    p.pad(9);
    expect(p.picked()).toBe('Acidwarp');
    p.turn(1);
    expect(p.picked()).toBe('Toybox');
    p.press(B.ENCODER_UP);
    expect(p.picked()).toBe('Acidwarp');
    // and each place kept its own
    p.pad(3);
    expect(p.picked()).toBe('02 Filter');
  });

  it('knob 1 goes through the places and stops at both ends; Lanes comes back to the last lane', () => {
    const p = designing();
    p.knob(1, 1);
    expect(p.line).toContain('Lane 2');
    p.knob(1, 99);
    expect(p.line).toContain('Loose');
    p.knob(1, -99);
    expect(p.line).toContain('Lane 1');
    p.pad(6);
    p.key(2);
    expect(p.line).toContain('Video area');
    p.key(3);
    expect(p.line).toContain('Built-ins');
    p.key(1);
    expect(p.line).toContain('Lane 6');
    const seen = [1, 2, 3, 4].map(() => {
      p.key(4);
      return p.line.split(' · ')[2];
    });
    expect(seen).toEqual(['Loose', 'Send 1', 'Send 2', 'Loose']); // the last one first
  });

  it('a module that goes away leaves nothing picked, and the next turn lands where it was', () => {
    let gone = false;
    const p = designing(rack(() => designWorld(gone ? { 'lane:3': stack('Tidy VCO', 'Delay') } : {})));
    p.pad(3);
    p.turn(-1);
    expect(p.picked()).toBe('02 Filter');
    gone = true;
    expect(p.picked()).toBeUndefined();
    expect(p.screen(0).detail.right).toBe('It has gone: turn to pick');
    p.key(8);
    expect(p.overlays[0]).toBe('No module picked');
    p.turn(1);
    expect(p.picked()).toBe('02 Delay');
  });

  it('a long lane scrolls with the picked module on the screen', () => {
    const names = Array.from({ length: 9 }, (_, i) => `M${i + 1}`);
    const p = designing(rack(() => designWorld({ 'lane:2': stack(...names) })));
    p.pad(2);
    for (let i = 9; i >= 1; i--) {
      expect(p.picked()).toBe(`0${i} M${i}`);
      expect(p.screen(0).rows).toHaveLength(MASCHINE_DESIGN_ROWS);
      expect(p.screen(0).page).toBe(`0${i} / 09`);
      p.turn(-1);
    }
  });

  it('a missing device keeps its pad, and says what is wrong', () => {
    const p = designing();
    p.pad(11);
    expect(p.screen(0).rows.find((r) => r.picked)).toMatchObject({ left: 'Synesthesia', right: 'Missing' });
    expect(p.screen(1).detail.left).toBe('Missing · Add to Video');
    p.press(B.PUSH_ENCODER);
    expect(p.overlays[0]).toBe('Not in the rack');
  });

  it('knob 8 pages Detail and stops at the ends', () => {
    const p = designing();
    p.pad(3);
    expect(p.screen(1)).toMatchObject({ heading: 'Signal path', page: 'LIVE  1 / 3' });
    p.knob(8, 1);
    expect(p.screen(1).rows.map((r) => r.left)).toEqual(['hop 5']);
    p.knob(8, 9);
    expect(p.screen(1)).toMatchObject({ heading: 'Cables · Delay', page: 'LIVE  3 / 3', empty: 'Nothing patched' });
  });
});

describe('Design: the pickers', () => {
  it('Patch out holds the module on the left and picks on the right; Cancel puts both back', () => {
    const p = designing();
    p.pad(3);
    p.key(8);
    expect(p.line).toBe('Design · Pick to · Lane 3');
    expect(p.screen(0)).toMatchObject({ title: 'FROM / LANE 3', heading: 'Delay' });
    expect(p.screen(1).title).toBe('PICK TO / LANE 3');
    p.pad(9);
    expect(p.screen(0).title).toBe('FROM / LANE 3');
    expect(p.picked(1)).toBe('Acidwarp');
    expect(p.screen(1).rows[0]).toMatchObject({ right: 'No inputs', dim: true });
    p.knob(1, 1); // the held side's knob
    expect(p.line).toBe('Design · Pick to · Video area');
    p.knob(5, 1);
    p.knob(6, 4);
    expect(p.picked(1)).toBe('Output 1');
    p.key(1);
    expect(p.line).toBe('Design · Rack · Lane 3');
    expect(p.picked()).toBe('03 Delay');
  });

  it('Patch in is the other way round', () => {
    const p = designing();
    p.key(7);
    expect(p.screen(0).title).toBe('PICK FROM / LANE 1');
    expect(p.screen(1).title).toBe('TO / LANE 1');
    p.pad(12);
    expect(p.screen(0).rows.find((r) => r.picked)).toMatchObject({ left: 'Recorderbox', right: 'No outputs' });
  });

  it('pushing the encoder is Patch out, or Patch in on a module with inputs only', () => {
    const p = designing();
    p.press(B.PUSH_ENCODER);
    expect(p.m.design.picker?.side).toBe('to');
    p.key(1);
    p.pad(12);
    p.press(B.PUSH_ENCODER);
    expect(p.m.design.picker?.side).toBe('from');
  });

  it('what is not built says so', () => {
    const p = designing();
    for (const go of [() => p.key(5), () => p.key(6), () => p.press(B.BROWSER), () => p.press(B.ERASE)]) {
      go();
      expect(p.overlays[0]).toBe('Not built yet');
    }
    p.key(8);
    p.key(8);
    expect(p.overlays[0]).toBe('Not built yet');
    expect(p.m.design.picker).not.toBeNull();
  });
});

describe('Design: what keeps working, and SHIFT', () => {
  it('PLAY, RESTART, A, MUTE, VOLUME and TEMPO do what they do everywhere', () => {
    const p = designing();
    expect(p.press(B.PLAY)).toEqual([{ kind: 'transport', running: true }]);
    expect(p.press(B.RESTART)).toHaveLength(2);
    expect(p.press(B.A)).toEqual([{ kind: 'launchScene', slot: 0, immediate: false }]);
    expect(p.press(B.B)).toEqual([]); // a dark one
    p.down(B.MUTE);
    expect(p.screen(1).keys.map((k) => k?.label)).toEqual(['Lane 5', 'Lane 6', 'Lane 7', 'Lane 8']);
    expect(p.key(2)).toEqual([{ kind: 'muteLane', lane: 1 }]);
    p.up(B.MUTE);
    expect(p.screen(0).keys[0]?.label).toBe('Lanes');
    p.down(B.VOLUME);
    expect(p.knob(3, 2)).toMatchObject([{ kind: 'turn', paramId: 'ch3_volume', delta: 2 }]);
    p.up(B.VOLUME);
    expect(p.knob(3, 2)).toEqual([]);
    p.down(B.TEMPO);
    expect(p.turn(1)).toEqual([{ kind: 'tempo', bpm: 121 }]);
    p.up(B.TEMPO);
    expect(p.line).toBe('Design · Rack · Lane 1');
  });

  it('SHIFT + pad 1 and 2 are the app’s undo and redo; the other pads do nothing', () => {
    const p = designing(rack(() => designWorld({}, { canUndo: true })));
    p.down(B.SHIFT);
    expect(p.overlays).toEqual(['Pad 1: undo', 'Nothing to redo']);
    expect(p.pad(1)).toEqual([{ kind: 'rackUndo' }]);
    expect(p.pad(2)).toEqual([]);
    for (let n = 3; n <= 16; n++) {
      expect(p.pad(n, true)).toEqual([]);
      expect(p.m.view(p.w, p.now).screens[1].overlay?.text, `pad ${n}`).toBe('Not used here');
      p.pad(n, false);
    }
    expect(p.press(B.STOP)).toEqual([]); // not "Delete clip?"
  });

  it('the pads, knobs, encoder and screen buttons never ask for anything, wherever they lead', () => {
    const p = designing();
    const out: MaschineAction[] = [];
    const reached = new Set<string>();
    const note = () => reached.add(p.line);
    for (const open of [() => {}, () => p.key(7), () => p.key(8)]) {
      open();
      for (let n = 1; n <= 16; n++) {
        out.push(...p.pad(n));
        note();
        for (let k = 1; k <= 8; k++) out.push(...p.knob(k, 1), ...p.knob(k, -1));
        out.push(...p.turn(1), ...p.turn(-1));
        for (const b of [B.ENCODER_UP, B.ENCODER_DOWN, B.ENCODER_LEFT, B.ENCODER_RIGHT, B.LEFT, B.RIGHT, B.MIXER]) out.push(...p.press(b));
        note();
      }
      if (p.m.design.picker) out.push(...p.key(8), ...p.press(B.PUSH_ENCODER), ...p.key(1));
      for (let k = 1; k <= 8; k++) {
        out.push(...p.key(k));
        note();
        if (p.m.design.picker) out.push(...p.key(1));
      }
      p.pad(3);
    }
    expect(out).toEqual([]);
    expect([...reached].filter((l) => l.includes('Pick to'))).not.toEqual([]);
    expect([...reached].filter((l) => l.includes('Pick from'))).not.toEqual([]);
  });
});

describe('Design: what the device is told', () => {
  it('titles and messages are plain ASCII and short enough to print whole', () => {
    const long = mod('Ünïcode module with a very long name', { slot: 1 });
    const p = designing(rack(() => designWorld({ 'lane:1': [long] })));
    const check = () => {
      for (const s of p.view().screens) {
        expect(s.title).toMatch(/^[\x20-\x7e]{1,}$/);
        expect(s.title.length).toBeLessThanOrEqual(MASCHINE_TITLE_MAX);
        if (s.overlay) {
          expect(s.overlay.text).toMatch(/^[\x20-\x7e]+$/);
          expect(s.overlay.text.length).toBeLessThanOrEqual(MASCHINE_OVERLAY_MAX);
        }
      }
    };
    for (let n = 1; n <= 16; n++) {
      p.pad(n);
      check();
      for (let k = 5; k <= 8; k++) {
        p.key(k);
        check();
        if (p.m.design.picker) p.key(1);
      }
      for (const t of [B.TOUCH_KNOB_1, B.TOUCH_KNOB_2, B.TOUCH_KNOB_8]) {
        p.down(t);
        check();
        p.up(t);
      }
    }
  });

  it('the painter keeps each part in its own band, and inside its own column', () => {
    const p = designing();
    p.pad(3);
    const texts: Array<{ t: string; x: number; y: number; w: number; align: string; size: number }> = [];
    const rects: number[][] = [];
    const ctx = {
      fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'middle', globalAlpha: 1,
      fillRect: (...r: number[]) => rects.push(r),
      strokeRect: (...r: number[]) => rects.push(r),
      measureText: (t: string) => ({ width: t.length * size() * 0.55 }),
      fillText: (t: string, x: number, y: number) => texts.push({ t, x, y, w: t.length * size() * 0.55, align: ctx.textAlign, size: size() }),
    };
    const size = () => Number(/(\d+)px/.exec(ctx.font)?.[1] ?? 0);
    const s = p.screen(0);
    paintMaschineDesign(ctx as unknown as MaschineHelpCtx, { ...s, rows: [...s.rows, { left: 'x'.repeat(200), right: 'y'.repeat(200) }], detail: { left: 'l'.repeat(90), right: 'r'.repeat(90) } });
    const L = MASCHINE_DESIGN_LAYOUT;
    for (const { t, x, y, w, align, size: px } of texts) {
      const left = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
      expect(left, t).toBeGreaterThanOrEqual(0);
      expect(left + w, t).toBeLessThanOrEqual(MASCHINE_VIDEO.width);
      expect(px, t).toBeGreaterThanOrEqual(14);
    }
    const rowTexts = texts.filter((t) => t.y > L.rowsY && t.y < L.detailY);
    expect(rowTexts).toHaveLength(8);
    for (const y of new Set(rowTexts.map((t) => t.y))) {
      const [right, left] = rowTexts.filter((t) => t.y === y);
      expect(left!.x + left!.w).toBeLessThanOrEqual(right!.x - right!.w);
    }
    // The title's corner is the device's own.
    expect(texts.filter((t) => t.y < L.keysY && t.align !== 'right')).toEqual([]);
    // Rows 270 and 271 stay black.
    expect(rects.slice(1).every(([, y, , h]) => y! + h! <= MASCHINE_VIDEO.visibleHeight)).toBe(true);
  });

  it('the pad map names sixteen pads', () => {
    expect(MASCHINE_DESIGN_PADS).toHaveLength(16);
  });
});

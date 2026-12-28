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
import { MaschineModes, type MaschineAction, type MaschineDesignAction, type MaschineLaneWorld, type MaschineModuleView, type MaschineWorld } from './maschine-modes';
import {
  MASCHINE_DESIGN_PADS,
  MASCHINE_DESIGN_ROWS,
  emptyMaschineDesignWorld,
  type MaschineDesignEdit,
  type MaschineDesignFamily,
  type MaschineDesignModule,
  type MaschineDesignPlaceKey,
  type MaschineDesignPlan,
  type MaschineDesignScreen,
  type MaschineDesignWorld,
  type MaschineEditResult,
} from './maschine-design';
import type { MaschineCrossing, MaschineDesignCable, MaschineDesignJack, MaschineMatrixSide } from './maschine-matrix';
import { MASCHINE_DESIGN_LAYOUT, paintMaschineDesign } from './maschine-design-paint';
import type { MaschineHelpCtx } from './maschine-help-paint';

const HEXES = ['#d92626', '#e07020', '#e0c020', '#30b040', '#20b0b0', '#3060e0', '#8040d0', '#d040a0'];
const mod = (id: string, over: Partial<MaschineDesignModule> = {}): MaschineDesignModule => ({
  id, name: id, tag: 'FX', hasInputs: true, hasOutputs: true, status: 'Reaches the Mixer', cables: [], ...over,
});
const stack = (...ids: string[]) => ids.map((id, i) => mod(id, { slot: i + 1 }));

const item = (name: string, tag: string, why?: string) => ({ type: name.toLowerCase(), name, tag, about: `about ${name}`, ...(why ? { why } : {}) });
const CATALOGUE: MaschineDesignFamily[] = [
  {
    name: 'Audio modules',
    groups: [
      { name: 'Full voices', items: [item('Tidy VCO', 'Voice'), item('Bass Drum', 'Voice'), item('Bell', 'Voice')] },
      { name: 'Effects', items: [item('Reverb', 'FX'), item('Filter', 'FX'), item('Echo', 'FX', 'Limit reached')] },
    ],
  },
  { name: 'Video modules', groups: [{ name: 'Sources', items: [item('Shapes', 'Video'), item('Acidwarp', 'Video')] }] },
];
/** A stand-in for the live rack's planner: `ask` comes back as the edit, so a
 *  test sees exactly what was asked for. */
function planned(ask: MaschineDesignEdit, over: Partial<MaschineDesignPlan> = {}): MaschineDesignPlan {
  const rows = (n: string) => Array.from({ length: 5 }, (_, i) => ({ left: `${n} ${i + 1}`, right: '→ on' }));
  return {
    nowPath: 'A → B', nextPath: 'B → A', now: [{ heading: 'Signal path', rows: rows('now') }], next: [{ heading: 'Signal path', rows: rows('next') }],
    out: 1, in: 2, review: ask.kind === 'remove' ? ['Takes out it'] : [], sig: 'one', done: ['Done', null], edit: ask as never,
    focus: ask.kind === 'remove' ? { place: 'lane:3', id: 'Tidy VCO' } : { place: ask.kind === 'add' ? ask.place : 'lane:3', id: ask.kind === 'add' ? ask.type : 'id' in ask ? ask.id : '' },
    ...over,
  };
}
const edits = (out: MaschineAction[]) => out.map((a) => (a.kind === 'rackEdit' ? (a.plan.edit as unknown as MaschineDesignEdit) : a));

/** Tidy VCO has six outputs and Filter five inputs. Each crossing is a state of
 *  its own; `on` is the cable that is there, `changed` what the rack says next. */
const jack = (id: string, over: Partial<MaschineDesignJack> = {}): MaschineDesignJack => ({ id, ports: [id], label: id.toUpperCase(), kind: 'Audio', hex: '#38d3c8', links: 0, ...over });
const OUTS = [jack('out', { ports: ['out', 'outR'], links: 1 }), jack('sub'), jack('env', { kind: 'CV', hex: '#7bd66a' }), jack('gate', { kind: 'Gate' }), jack('eoc', { kind: 'Gate' }), jack('aux')];
const INS = [jack('in', { ports: ['in', 'inR'], links: 1 }), jack('cutoff', { kind: 'CV', links: 1 }), jack('res', { kind: 'CV' }), jack('mono'), jack('fm', { kind: 'CV' })];
const CROSSINGS: Record<string, Partial<MaschineCrossing>> = {
  'out in': { state: 'on', words: 'Connected by the lane', edges: ['e1'] },
  'out cutoff': { state: 'taken', words: 'Taken by LFO' },
  'out res': { state: 'branch', words: 'Free · keeps the other cable' },
  'out mono': { state: 'free', words: 'Free', choices: [{ mode: 'both', label: 'Both', ports: 'out + outR → mono' }, { mode: 'left', label: 'Left', ports: 'out → mono' }, { mode: 'right', label: 'Right', ports: 'outR → mono' }] },
  'gate in': { state: 'no', words: 'A gate output can’t feed an audio input.' },
};
const CABLES: MaschineDesignCable[] = [
  { edges: ['e1'], from: { id: 'Tidy VCO', jack: 'out' }, to: { id: 'Filter', jack: 'in' }, fromWords: 'Tidy VCO · OUT', toWords: 'Filter · IN', fromLabel: 'OUT', toLabel: 'IN', stereo: true, auto: true },
  { edges: ['e2'], from: { id: 'Tidy VCO', jack: 'aux' }, to: { id: 'Delay', jack: 'in' }, fromWords: 'Tidy VCO · AUX', toWords: 'Delay · IN', fromLabel: 'AUX', toLabel: 'IN', stereo: false, auto: false },
];
const matrixWorld = (): Partial<MaschineDesignWorld> => ({
  matrix: {
    jacks: (_id, side, legs) => (side === 'from' ? OUTS : INS).flatMap((j) => (legs ? j.ports.map((id) => ({ ...j, id, ports: [id] })) : [j])),
    cross: (a) => ({ state: 'free', words: 'Free', hex: '#38d3c8', edges: [], ...CROSSINGS[`${a.from.jack} ${a.to.jack}`] }),
    cables: (id: string, side: MaschineMatrixSide) => CABLES.filter((c) => c[side].id === id),
    suggest: (id, want) => (id === 'Tidy VCO' && want === 'to' ? 'Filter' : id === 'Filter' && want === 'from' ? 'Tidy VCO' : null),
    start: () => ({ from: 'out', to: 'in' }),
  },
  plan: (e) => planned(e, e.kind === 'connect'
    ? { review: `${e.from.jack} ${e.to.jack}` === 'out cutoff' ? ['Takes out a cable made by hand'] : [], verb: `${e.from.jack} ${e.to.jack}` === 'out cutoff' ? 'Replace' : 'Connect', done: ['Connected', null], focus: null }
    : e.kind === 'unplug' ? { review: ['Unplugs it'], verb: 'Unplug', done: ['Unplugged', null], focus: null } : {}),
});

const STEP = { step: { n: 1 }, words: 'remove Filter', here: true };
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
    catalogue: () => CATALOGUE,
    plan: (e) => planned(e),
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
  answer: (a: MaschineDesignAction) => MaschineEditResult = () => ({ ok: true });
  constructor(public w: MaschineWorld = rack()) {}
  send(ev: MaschineRxEvent): MaschineAction[] {
    this.now += 900;
    const out = this.m.handle(ev, this.w, this.now);
    // What the session does with an edit: the rack answers, then the panel says so.
    for (const a of out) {
      if (a.kind === 'rackEdit' || a.kind === 'rackUndo' || a.kind === 'rackRedo') this.m.answered(a, this.answer(a), this.w, this.now);
    }
    return out;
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

  it('Use, or a push, takes the picked one; one with no jack for it says why', () => {
    for (const use of [(p: Panel) => p.key(8), (p: Panel) => p.press(B.PUSH_ENCODER)]) {
      const p = designing();
      p.pad(3);
      p.key(8);
      p.pad(9);
      expect(p.screen(1).keys[3]).toMatchObject({ label: 'Use', on: false });
      expect(use(p)).toEqual([]);
      expect(p.overlays[0]).toBe('It has no inputs');
      p.pad(16); // Output 1
      expect(use(p)).toEqual([]);
      expect(p.line).toBe('Design · Matrix · L3 → Built-ins');
    }
  });

  it('BROWSER in a picker adds a module and comes back with it picked; Cancel comes back with nothing changed', () => {
    let w = designWorld();
    const p = designing(rack(() => w));
    p.pad(3);
    p.key(8);
    p.pad(5);
    p.press(B.BROWSER);
    expect(p.line).toContain('Design · Add · Lane 5');
    p.key(1);
    expect(p.line).toBe('Design · Pick to · Lane 5');
    p.press(B.BROWSER);
    expect(edits(p.key(8))).toEqual([{ kind: 'add', type: 'bass drum', place: 'lane:5' }]);
    w = designWorld({ 'lane:5': [mod('bass drum', { slot: 1 })] });
    expect(p.line).toBe('Design · Pick to · Lane 5');
    expect(p.picked(1)).toBe('01 bass drum');
    p.key(8);
    expect(p.line).toBe('Design · Matrix · L3 → L5');
  });
});

/** The Matrix, open on Tidy VCO into Filter. */
function matrix(over: Partial<MaschineDesignWorld> = {}): Panel {
  const p = designing(rack(() => designWorld({}, { ...matrixWorld(), ...over })));
  p.pad(3);
  p.press(B.ENCODER_DOWN);
  p.press(B.ENCODER_DOWN);
  p.key(8);
  return p;
}
const labels = (p: Panel) => [...p.screen(0).keys, ...p.screen(1).keys].map((k) => (k ? (k.on ? k.label : `(${k.label})`) : null));

describe('Design: the Matrix', () => {
  it('Patch out opens on the neighbour, outputs left and inputs right, with nothing picked yet', () => {
    const p = matrix();
    expect(p.line).toBe('Design · Matrix · L3 → L3');
    expect(p.screen(0)).toMatchObject({ title: 'FROM / L3 01 TIDY VCO', page: '1 / 2' });
    expect(p.screen(1)).toMatchObject({ title: 'TO / L3 02 FILTER', page: '1 / 2' });
    expect(p.screen(0).rows.map((r) => r.left)).toEqual(['OUT', 'SUB', 'ENV', 'GATE']);
    expect(p.screen(1).grid!.cols.map((c) => c?.label)).toEqual(['IN', 'CUTOFF', 'RES', 'MONO']);
    expect(p.screen(1).grid!.cells.slice(0, 4).map((c) => c!.mark)).toEqual(['●', '!', '+', 'L/R']);
    expect(labels(p)).toEqual(['Back', 'From', 'Cables', 'Swap', 'To', 'Legs', '(Unplug)', '(Connect)']);
    p.key(8);
    expect(p.overlays[0]).toBe('Pick a crossing');
  });

  it('Patch in opens it from the other end', () => {
    const p = designing(rack(() => designWorld({}, matrixWorld())));
    p.pad(3);
    p.press(B.ENCODER_DOWN); // Filter
    p.key(7);
    expect(p.screen(0).title).toBe('FROM / L3 01 TIDY VCO');
    expect(p.screen(1).title).toBe('TO / L3 02 FILTER');
  });

  it('a pad picks its crossing: row is output, column is input; the lights say what is there', () => {
    const p = matrix();
    expect(state(p.padLight(13))).toBe(MaschineLedState.Bright); // on
    expect(state(p.padLight(14))).toBe(MaschineLedState.Bright); // taken
    expect(p.padLight(14)).not.toBe(p.padLight(13));
    expect(state(p.padLight(15))).toBe(MaschineLedState.Dim); // branch
    expect(state(p.padLight(9))).toBe(MaschineLedState.Dim); // free
    expect(p.padLight(1)).toBe(0); // refused
    expect(p.pad(6)).toEqual([]);
    expect(p.screen(0).detail.left).toBe('Pad 6 · env →');
    expect(p.screen(0).rows[2]).toMatchObject({ left: 'ENV', picked: true });
    expect(p.screen(1).grid!.cells.findIndex((c) => c?.picked)).toBe(9);
    expect(labels(p)[7]).toBe('Connect');
  });

  it('a refused crossing says why on the screen, in the app’s words, and cannot be connected', () => {
    const p = matrix();
    p.pad(1);
    expect(p.screen(1).detail.left).toBe('A gate output can’t feed an audio input.');
    expect(labels(p)[7]).toBe('(Connect)');
    expect(p.key(8)).toEqual([]);
    expect(p.overlays[0]).toBe("Can't connect these");
  });

  it('a pad with nothing behind it unpicks', () => {
    const p = matrix();
    p.press(B.RIGHT); // inputs 5 of 5: one column
    p.pad(13);
    expect(labels(p)[7]).toBe('Connect');
    p.pad(14);
    expect(labels(p)[7]).toBe('(Connect)');
  });

  it('Connect connects, once, and stays on the crossing; Unplug asks, and only button 6 answers', () => {
    const p = matrix();
    p.pad(9);
    expect(edits(p.key(8))).toEqual([{ kind: 'connect', from: { id: 'Tidy VCO', jack: 'sub' }, to: { id: 'Filter', jack: 'in' }, legs: false }]);
    expect(p.overlays[0]).toBe('Connected');
    expect(p.line).toBe('Design · Matrix · L3 → L3');
    expect(p.screen(0).detail.left).toBe('Pad 9 · sub →');
    p.pad(13); // the one that is there
    expect(labels(p)[7]).toBe('(Connect)');
    p.key(7);
    expect(p.line).toBe('Design · Review · L3 → L3');
    for (const again of [p.key(7), p.key(8), p.press(B.PUSH_ENCODER), p.pad(13)]) expect(again).toEqual([]);
    expect(edits(p.key(6))).toEqual([{ kind: 'unplug', edges: ['e1'] }]);
    expect(p.line).toBe('Design · Matrix · L3 → L3');
  });

  it('follows a module another person moves to another lane', () => {
    const p = matrix();
    expect(p.line).toBe('Design · Matrix · L3 → L3');
    const [vco, ...rest] = designWorld().places.find((x) => x.key === 'lane:3')!.modules;
    const moved = designWorld({ 'lane:3': rest, 'lane:5': [vco!] }, matrixWorld());
    p.w = rack(() => moved);
    expect(p.line).toBe('Design · Matrix · L5 → L3');
    expect(JSON.stringify([p.screen(0), p.screen(1)])).not.toContain('gone');
  });

  it('a replacement cannot be confirmed with the key, or the push, that started it', () => {
    for (const start of [(p: Panel) => p.key(8), (p: Panel) => p.press(B.PUSH_ENCODER)]) {
      const p = matrix();
      p.pad(14);
      expect(labels(p)[7]).toBe('Review');
      for (let n = 0; n < 4; n++) expect(start(p)).toEqual([]);
      for (let n = 1; n <= 16; n++) expect(p.pad(n)).toEqual([]);
      expect(p.line).toBe('Design · Review · L3 → L3');
      expect(p.screen(1).keys.map((k) => k?.label ?? null)).toEqual([null, 'Replace', null, null]);
      expect(edits(p.key(6))).toMatchObject([{ kind: 'connect', to: { jack: 'cutoff' } }]);
    }
  });

  it('one stereo end: the side is asked for, and picking it connects nothing yet', () => {
    const p = matrix();
    p.pad(16);
    expect(labels(p)[7]).toBe('Choose');
    expect(p.key(8)).toEqual([]);
    expect(p.line).toBe('Design · Pick a side · L3 → L3');
    expect(labels(p)).toEqual(['Cancel', 'Left', 'Right', 'Both', null, null, null, '(Connect)']);
    expect(p.key(8)).toEqual([]);
    expect(p.overlays[0]).toBe('Pick a side');
    expect(p.key(3)).toEqual([]);
    expect(p.screen(0).rows.find((r) => r.picked)?.right).toBe('outR → mono');
    expect(edits(p.key(8))).toMatchObject([{ kind: 'connect', mode: 'right' }]);
    // Asked again next time: the last answer is not kept.
    p.key(8);
    expect(labels(p)[7]).toBe('(Connect)');
  });

  it('another module, group or page needs a new pick', () => {
    for (const move of [(p: Panel) => p.knob(6, 1), (p: Panel) => p.knob(7, 1), (p: Panel) => p.press(B.RIGHT), (p: Panel) => p.key(4), (p: Panel) => p.key(6)]) {
      const p = matrix();
      p.pad(9);
      expect(labels(p)[7]).toBe('Connect');
      expect(move(p)).toEqual([]);
      expect(labels(p)[7]).toBe('(Connect)');
    }
  });

  it('the encoder goes through inputs and its tilts through outputs, across the pages; the arrows page', () => {
    const p = matrix();
    p.turn(4);
    expect(p.screen(1)).toMatchObject({ page: '2 / 2' });
    p.turn(9);
    expect(p.m.design.matrix!.to.jack).toBe('fm');
    p.press(B.ENCODER_LEFT);
    expect(p.m.design.matrix!.to.jack).toBe('mono');
    for (let n = 0; n < 4; n++) p.press(B.ENCODER_DOWN);
    expect(p.screen(0)).toMatchObject({ page: '2 / 2', rows: [{ left: 'EOC', picked: true }, { left: 'AUX' }] });
    p.down(B.SHIFT);
    expect(state(p.light(MaschineLed.LEFT))).toBe(MaschineLedState.Dim);
    p.press(B.LEFT);
    p.up(B.SHIFT);
    expect(p.screen(0).page).toBe('1 / 2');
    expect(p.screen(1).page).toBe('1 / 2');
    expect(p.light(MaschineLed.LEFT)).toBe(0);
    p.press(B.RIGHT);
    expect(p.screen(1).page).toBe('2 / 2');
  });

  it('Group narrows a side; Legs takes a pair apart', () => {
    const p = matrix();
    p.knob(3, 3); // All, Connected, Audio, CV
    expect(p.screen(0).rows.map((r) => r.left)).toEqual(['ENV']);
    p.knob(3, -9);
    p.key(6);
    expect(p.screen(0).rows.slice(0, 3).map((r) => r.left)).toEqual(['OUT', 'OUT', 'SUB']);
    p.pad(9);
    expect(edits(p.key(8))).toMatchObject([{ from: { jack: 'outR' }, legs: true }]);
  });

  it('Group goes on to the named sections, after the kinds, and keeps the jack when it can', () => {
    const named = INS.map((j, i) => (i ? { ...j, section: i < 3 ? 'Filter' : 'Voice' } : j));
    const world = matrixWorld();
    const p = matrix({ matrix: { ...world.matrix!, jacks: (id, side, legs) => (side === 'to' ? named : world.matrix!.jacks(id, side, legs)) } });
    const cols = () => p.screen(1).grid!.cols.flatMap((c) => c?.label ?? []);
    const at = () => p.screen(1).detail.left;
    p.knob(7, 4); // All, Connected, Audio, CV, Filter, Voice
    expect(cols()).toEqual(['CUTOFF', 'RES']);
    expect(at()).toContain('Filter');
    expect(at()).not.toContain('Filter inputs');
    p.knob(8, 1);
    expect(p.m.design.matrix!.to.jack).toBe('res');
    p.knob(7, -1); // CV has it too
    expect(cols()).toEqual(['CUTOFF', 'RES', 'FM']);
    expect(p.m.design.matrix!.to.jack).toBe('res');
    p.knob(7, 9);
    expect(cols()).toEqual(['MONO', 'FM']);
    expect(p.m.design.matrix!.to.jack).toBe('mono');
    // A new group is a new aim.
    expect(p.screen(1).keys[3]).toMatchObject({ on: false, why: 'Pick a crossing' });
  });

  it('Swap turns the two about and changes nothing', () => {
    const p = matrix();
    expect(p.key(4)).toEqual([]);
    expect(p.screen(0).title).toBe('FROM / L3 02 FILTER');
    expect(p.screen(1).title).toBe('TO / L3 01 TIDY VCO');
  });

  it('From and To find another module; Cancel keeps the pair', () => {
    const p = matrix();
    p.pad(9);
    p.key(5);
    expect(p.line).toBe('Design · Pick to · Lane 3');
    p.pad(16);
    p.key(1);
    expect(p.line).toBe('Design · Matrix · L3 → L3');
    expect(labels(p)[7]).toBe('Connect');
    p.key(5);
    p.pad(16);
    p.key(8);
    expect(p.line).toBe('Design · Matrix · L3 → Built-ins');
  });

  it('Cables: what is connected, Show pair puts it on the pads, and Back returns to the pair it was opened on', () => {
    const p = matrix();
    p.pad(9);
    p.key(3);
    expect(p.line).toBe('Design · Cables · L3 → L3');
    expect(p.screen(0).rows).toMatchObject([{ left: 'OUT', right: '→ Filter · IN L+R', picked: true }, { left: 'AUX', right: '→ Delay · IN' }]);
    expect(p.screen(1).heading).toBe('Made by the lane');
    for (let n = 1; n <= 16; n++) {
      expect(p.pad(n)).toEqual([]);
      expect(p.padLight(n)).toBe(0);
    }
    p.turn(1);
    expect(p.screen(1).heading).toBe('Made by hand');
    p.key(8);
    expect(p.screen(1).title).toBe('TO / L3 03 DELAY');
    p.key(1);
    expect(p.screen(1).title).toBe('TO / L3 02 FILTER');
    expect(labels(p)[7]).toBe('Connect');
    p.key(3);
    p.key(7);
    p.key(1);
    expect(p.line).toBe('Design · Cables · L3 → L3');
    p.key(7);
    expect(edits(p.key(6))).toEqual([{ kind: 'unplug', edges: ['e1'] }]);
  });

  it('a module that goes away leaves its side empty and nothing to connect', () => {
    let gone = false;
    const p = designing(rack(() => designWorld(gone ? { 'lane:3': stack('Tidy VCO') } : {}, matrixWorld())));
    p.pad(3);
    p.press(B.ENCODER_DOWN);
    p.press(B.ENCODER_DOWN);
    p.key(8);
    p.pad(9);
    gone = true;
    expect(p.screen(1)).toMatchObject({ title: 'TO / L3 GONE', heading: 'That module has gone' });
    expect(p.key(8)).toEqual([]);
    expect(p.overlays[0]).toBe('It has gone');
    expect(p.padLight(9)).toBe(0);
  });

  it('PLUG-IN, LOCK and a lost device close it; SHIFT + pad 1 in a question drops only the question', () => {
    const p = matrix();
    p.pad(13);
    p.key(7);
    p.down(B.SHIFT);
    expect(p.pad(1)).toEqual([]);
    p.up(B.SHIFT);
    expect(p.line).toBe('Design · Matrix · L3 → L3');
    p.press(B.PLUGIN);
    expect(p.m.design.matrix).toBeNull();
  });
});

describe('Design: Add', () => {
  const add = (place: number, w?: MaschineWorld) => {
    const p = designing(w);
    p.pad(place);
    p.press(B.BROWSER);
    return p;
  };

  it('starts where the place suggests, and never writes while browsing', () => {
    const p = add(2); // an empty lane
    expect(p.line).toBe('Design · Add · Lane 2 · Bass Drum');
    expect(p.screen(0)).toMatchObject({ title: 'ADD / LANE 2', page: 'SLOT 01' });
    expect(p.screen(0).rows.map((r) => r.right)).toEqual(['Audio modules', 'Full voices', 'First in the lane', 'B → A']);
    expect(p.screen(1)).toMatchObject({ title: 'RESULTS / FULL VOICES', page: '01 / 03', detail: { left: 'about Bass Drum' } });
    expect(add(13).screen(0).rows[1]!.right).toBe('Effects'); // a send
    expect(add(9).screen(0).rows[1]!.right).toBe('Sources'); // the video area
    const voiced = add(4, rack(() => designWorld({ 'lane:4': [mod('v', { tag: 'Voice', slot: 1 })] })));
    expect(voiced.screen(0).rows[1]!.right).toBe('Effects');
  });

  it('knobs: family, group, first letter, result; ten at a time with SHIFT', () => {
    const p = add(2);
    p.knob(3, 1);
    expect(p.picked(1)).toBe('Tidy VCO'); // B, then T
    p.knob(3, -1);
    expect(p.picked(1)).toBe('Bass Drum');
    p.knob(8, 1);
    expect(p.picked(1)).toBe('Bell');
    p.knob(2, 1);
    expect(p.screen(1).rows.map((r) => r.left)).toEqual(['Echo', 'Filter', 'Reverb']);
    p.knob(1, 1);
    expect(p.screen(1).rows.map((r) => r.left)).toEqual(['Acidwarp', 'Shapes']);
    p.key(2);
    expect(p.screen(1).page).toBe('03 / 08'); // still on Bell
    p.down(B.SHIFT);
    p.knob(8, 1);
    p.up(B.SHIFT);
    expect(p.screen(1).page).toBe('08 / 08');
    p.key(3);
    expect(p.screen(1).empty).toBe('Nothing added yet');
    p.key(8);
    expect(p.overlays[0]).toBe('Nothing to add');
  });

  it('a module that needs a file or a permission says so before Add, and again after', () => {
    const camera = { ...item('Camera', 'Video'), about: 'Your webcam', setup: 'a camera, and permission' };
    const full = { ...item('Tape', 'Video', 'Limit reached'), setup: 'a tape' };
    const catalogue = () => [{ name: 'Video modules', groups: [{ name: 'Sources', items: [camera, full, item('Shapes', 'Video')] }] }];
    const p = add(9, rack(() => designWorld({}, { catalogue })));
    expect(p.picked(1)).toBe('Camera');
    expect(p.screen(1).rows.map((r) => r.right)).toEqual(['Setup in app', 'Video', 'Limit reached']);
    expect(p.screen(1).detail.left).toBe('Your webcam');
    expect(p.screen(0).detail.left).toBe('Needs a camera, and permission');
    p.key(8);
    expect(p.overlays).toEqual(['Done', 'Setup in app']);
    // One that needs nothing says nothing.
    p.key(5);
    p.knob(8, 1);
    expect(p.picked(1)).toBe('Shapes');
    expect(p.screen(0).detail.left).not.toContain('Needs');
    p.key(8);
    expect(p.overlays[1]).not.toBe('Setup in app');
  });

  it('the gap: on top unless one is chosen, named by its neighbours', () => {
    const p = add(3);
    const where = () => p.screen(0).rows[2]!.right;
    expect(where()).toBe('On top, after Delay');
    p.knob(4, -1);
    expect(where()).toBe('Between Filter and Delay');
    expect(p.screen(0).page).toBe('SLOT 03');
    p.knob(4, -9);
    expect(where()).toBe('At the bottom, under Tidy VCO');
    p.knob(4, 9);
    p.knob(4, -2);
    p.knob(2, 1);
    p.knob(8, 1);
    expect(edits(p.key(8))).toEqual([{ kind: 'add', type: 'filter', place: 'lane:3', gap: 1 }]);
  });

  it('button 8 or a push adds it, once, and Rack has it picked', () => {
    for (const go of [(p: Panel) => p.key(8), (p: Panel) => p.press(B.PUSH_ENCODER)]) {
      let there = false;
      const p = add(2, rack(() => designWorld(there ? { 'lane:2': [mod('bass drum', { slot: 1 })] } : {})));
      expect(edits(go(p))).toEqual([{ kind: 'add', type: 'bass drum', place: 'lane:2' }]);
      there = true;
      expect(p.line).toBe('Design · Rack · Lane 2');
      expect(p.picked()).toBe('01 bass drum');
      expect(go(p)).toEqual([]); // the second press patches; it does not add again
    }
  });

  it('one that cannot be added says why, and Add is dim', () => {
    const p = add(3);
    p.key(2);
    p.knob(3, 2);
    while (p.picked(1) !== 'Echo') p.turn(1);
    expect(p.screen(1).keys[3]).toMatchObject({ label: 'Add', on: false });
    expect(p.key(8)).toEqual([]);
    expect(p.overlays[0]).toBe('Limit reached');
    const full = add(9, rack(() => ({ ...designWorld(), plan: (e) => planned(e, { why: 'Video area full', edit: null }) })));
    expect(full.screen(0).detail.left).toBe('Video area full');
    expect(full.key(8)).toEqual([]);
    expect(full.overlays[0]).toBe('Video area full');
  });

  it('Recent keeps what was added, and each place its own filters', () => {
    const p = add(2);
    p.turn(1);
    p.key(8);
    p.press(B.BROWSER);
    expect(p.picked(1)).toBe('Bell');
    p.key(3);
    expect(p.screen(1).rows.map((r) => r.left)).toEqual(['Bell']);
    p.key(1);
    p.pad(9);
    p.press(B.BROWSER);
    expect(p.screen(0).rows[1]!.right).toBe('Sources');
  });

  it('nothing is added to the built-ins, but a missing device goes back in the video area', () => {
    const p = add(10);
    expect(p.overlays[0]).toBe('Not added here');
    const missing = mod('missing:synesthesia', { name: 'Synesthesia', missing: true, type: 'shapes' });
    const q = add(11, rack(() => designWorld({ builtins: [missing] })));
    expect(q.line).toBe('Design · Add · Video area · Shapes');
  });
});

describe('Design: Move and Remove', () => {
  it('Move: the encoder moves it, up is up, Place does it, and where it was is no edit', () => {
    const p = designing();
    p.pad(3); // Delay, on top
    p.key(6);
    expect(p.line).toBe('Design · Move · Lane 3 · Delay');
    p.turn(1);
    expect(p.screen(0).page).toBe('03 → 03');
    p.turn(-1);
    expect(p.screen(0)).toMatchObject({ title: 'MOVE / LANE 3', page: '03 → 02' });
    expect(p.screen(0).rows.map((r) => r.left)).toEqual(['03 Filter', '02 Delay', '01 Tidy VCO']);
    expect(p.screen(1).rows).toEqual([{ left: 'Now', right: 'A → B' }, { left: 'Next', right: 'B → A' }, { left: 'Cables', right: '1 out, 2 in' }]);
    p.press(B.ENCODER_DOWN);
    expect(p.picked()).toBe('01 Delay');
    expect(edits(p.key(8))).toEqual([{ kind: 'move', id: 'Delay', to: 0 }]);
    expect(p.line).toBe('Design · Rack · Lane 3');
  });

  it('Details shows both signal paths, page by page, and Back returns', () => {
    const p = designing();
    p.pad(3);
    p.key(6);
    p.turn(-1);
    p.key(6);
    expect([p.screen(0).title, p.screen(1).title]).toEqual(['NOW / LANE 3', 'NEXT / LANE 3']);
    expect(p.screen(1).rows).toHaveLength(4);
    p.turn(1);
    expect(p.screen(1)).toMatchObject({ page: '2 / 2', rows: [{ left: 'next 5' }] });
    p.key(1);
    expect(p.screen(0).title).toBe('MOVE / LANE 3');
  });

  it('something to warn about: button 8 asks, and only button 6 answers', () => {
    const p = designing(rack(() => ({ ...designWorld(), plan: (e) => planned(e, { review: ['Puts back a cable you took out'] }) })));
    p.pad(3);
    p.key(6);
    p.turn(-1);
    expect(p.screen(1).keys[3]).toMatchObject({ label: 'Review', on: true });
    expect(p.key(8)).toEqual([]);
    expect(p.screen(1).rows).toEqual([{ left: 'Puts back a cable you took out' }]);
    expect([...p.key(8), ...p.press(B.PUSH_ENCODER)]).toEqual([]);
    expect(p.overlays[0]).toBe('Button 6 confirms');
    p.key(1);
    expect(p.line).toContain('Move');
    p.key(8);
    expect(edits(p.key(6))).toEqual([{ kind: 'move', id: 'Delay', to: 1 }]);
  });

  it('ERASE asks; ERASE again, a push and button 8 do not answer; button 1 keeps it, button 6 removes it', () => {
    const p = designing();
    p.pad(3);
    p.press(B.ERASE);
    expect(p.line).toBe('Design · Review · Lane 3 · Delay');
    expect(p.screen(1).keys.map((k) => k?.label)).toEqual([undefined, 'Remove', undefined, undefined]);
    expect([...p.press(B.ERASE), ...p.press(B.PUSH_ENCODER), ...p.key(8)]).toEqual([]);
    expect(p.key(1)).toEqual([]);
    expect(p.line).toBe('Design · Rack · Lane 3');
    p.press(B.ERASE);
    expect(edits(p.key(6))).toEqual([{ kind: 'remove', id: 'Delay' }]);
    expect(p.picked()).toBe('01 Tidy VCO');
  });

  it('BROWSER and ERASE are lit where they do something', () => {
    const p = designing();
    const lit = () => [p.light(MaschineLed.BROWSER) > 0, p.light(MaschineLed.ERASE) > 0];
    p.pad(3);
    expect(lit()).toEqual([true, true]);
    p.pad(2); // empty
    expect(lit()).toEqual([true, false]);
    p.press(B.BROWSER);
    expect(lit()).toEqual([false, false]);
    p.key(1);
    p.pad(10);
    expect(lit()).toEqual([false, true]);
  });

  it('what may not be removed says so, and nothing opens', () => {
    const p = designing(rack(() => ({ ...designWorld(), plan: (e) => planned(e, { why: "Can't be removed", edit: null }) })));
    p.pad(10);
    p.press(B.ERASE);
    expect(p.overlays[0]).toBe("Can't be removed");
    expect(p.m.design.draft).toBeNull();
  });

  it('a question answered after the rack changed is asked again', () => {
    let sig = 'one';
    const p = designing(rack(() => ({ ...designWorld(), plan: (e) => planned(e, { sig, review: ['x'] }) })));
    p.press(B.ERASE);
    sig = 'two';
    expect(p.key(6)).toEqual([]);
    expect(p.overlays[0]).toBe('It changed: look');
    expect(edits(p.key(6))).toHaveLength(1);
  });

  it('a lane changed by somebody else stops a move in it', () => {
    let more = false;
    const p = designing(rack(() => designWorld(more ? { 'lane:3': stack('New', 'Tidy VCO', 'Filter', 'Delay') } : {})));
    p.pad(3);
    p.key(6);
    p.turn(-1);
    more = true;
    expect(p.key(8)).toEqual([]);
    expect(p.overlays[0]).toBe('The lane changed');
  });

  it('SHIFT + pad 1 drops an open edit and leaves the rack; the next one is the app’s undo', () => {
    for (const open of [(p: Panel) => p.key(5), (p: Panel) => p.key(6), (p: Panel) => p.press(B.ERASE)]) {
      const p = designing(rack(() => designWorld({}, { undo: STEP })));
      p.pad(3);
      open(p);
      p.down(B.SHIFT);
      expect(p.overlays[0]).toBe('Pad 1: drop this');
      expect(p.pad(1)).toEqual([]);
      p.up(B.SHIFT);
      expect(p.overlays[0]).toBe('Preview cancelled');
      expect(p.line).toBe('Design · Rack · Lane 3');
      p.down(B.SHIFT);
      expect(p.pad(1)).toEqual([{ kind: 'rackUndo', step: STEP.step, words: 'remove Filter' }]);
    }
  });

  it('LOCK, PLUG-IN, REC, a view button and a lost device all drop an open edit', () => {
    for (const go of [(p: Panel) => p.press(B.LOCK), (p: Panel) => p.press(B.PLUGIN), (p: Panel) => p.press(B.REC), (p: Panel) => p.press(B.STEP), (p: Panel) => p.m.dropDesign()]) {
      // A free clip, for REC to record into.
      const p = designing({ ...rack(), lanes: rack().lanes.map((l) => ({ ...l, clips: new Array<ClipPadState>(16).fill('empty') })) });
      p.pad(3);
      p.key(6);
      p.turn(-1);
      go(p);
      expect(p.m.design.draft).toBeNull();
      expect(p.m.design.active).toBe(false);
    }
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

  it('an edit made anywhere else is named, and asked about before it is undone', () => {
    let next = { step: {}, words: 'turn A Very Long Name Indeed', here: false };
    const p = designing(rack(() => designWorld({}, { undo: next, redo: { step: {}, words: 'clip edit', here: false } })));
    p.down(B.SHIFT);
    expect(p.overlays).toEqual(['Undo turn A Very Lon', 'Redo clip edit']);
    expect(p.pad(1)).toEqual([]);
    expect(p.overlays).toEqual(['Undo turn A Very Lon', 'Press again to undo']);
    // Something newer is on top now: the question was not about that one.
    next = { ...next, step: {}, words: 'clip edit' };
    expect(p.pad(1)).toEqual([]);
    expect(p.overlays).toEqual(['Undo clip edit', 'Press again to undo']);
    expect(p.pad(2)).toEqual([]);
    expect(p.overlays[1]).toBe('Press again to redo');
    // Redo was asked about last, so undo asks again.
    expect(p.pad(1)).toEqual([]);
    expect(p.pad(1)).toEqual([{ kind: 'rackUndo', step: next.step, words: 'clip edit' }]);
    expect(p.overlays).toEqual(['Undone', 'Clip edit']);
    // A question left alone goes away.
    expect(p.pad(1)).toEqual([]);
    p.now += 6000;
    expect(p.pad(1)).toEqual([]);
  });

  it('SHIFT + pad 1 and 2 are the app’s undo and redo; the other pads do nothing', () => {
    const p = designing(rack(() => designWorld({}, { undo: STEP })));
    p.down(B.SHIFT);
    expect(p.overlays).toEqual(['Undo remove Filter', 'Nothing to redo']);
    expect(p.pad(1)).toEqual([{ kind: 'rackUndo', step: STEP.step, words: 'remove Filter' }]);
    expect(p.pad(2)).toEqual([]);
    for (let n = 3; n <= 16; n++) {
      expect(p.pad(n, true)).toEqual([]);
      expect(p.m.view(p.w, p.now).screens[1].overlay?.text, `pad ${n}`).toBe('Not used here');
      p.pad(n, false);
    }
    expect(p.press(B.STOP)).toEqual([]); // not "Delete clip?"
  });

  it('the pads, knobs, encoder and screen buttons never ask for anything, wherever they lead', () => {
    const p = designing(rack(() => designWorld({}, matrixWorld())));
    const out: MaschineAction[] = [];
    const reached = new Set<string>();
    const note = () => reached.add(p.line);
    const inside = () => p.m.design.picker || p.m.design.draft || p.m.design.matrix;
    const back = () => {
      for (let n = 0; n < 6 && inside(); n++) out.push(...p.key(1));
      expect(inside()).toBeFalsy();
    };
    // Rack, the Matrix and all it opens, both pickers, and every way an edit can
    // be on the screens.
    let way = 0;
    for (const open of [
      () => {}, () => p.key(7), () => p.key(8), () => p.key(5), () => p.key(6),
      () => { p.key(5); p.key(6); }, () => { p.key(6); p.key(6); }, () => p.press(B.ERASE),
      () => { p.press(B.ENCODER_DOWN); p.press(B.ENCODER_DOWN); p.key(8); }, () => p.key(3), () => { p.key(3); p.key(2); }, () => { p.key(3); p.key(5); },
      () => { p.pad(13); p.key(7); }, () => { p.pad(14); p.key(8); }, () => { p.pad(16); p.key(8); },
      () => p.key(2), () => p.key(5),
    ]) {
      p.pad(3);
      if (++way > 9) {
        p.press(B.ENCODER_DOWN);
        p.press(B.ENCODER_DOWN);
        p.key(8);
      }
      open();
      for (let n = 1; n <= 16; n++) {
        out.push(...p.pad(n));
        note();
        for (let k = 1; k <= 8; k++) out.push(...p.knob(k, 1), ...p.knob(k, -1));
        out.push(...p.turn(1), ...p.turn(-1));
        for (const b of [B.ENCODER_UP, B.ENCODER_DOWN, B.ENCODER_LEFT, B.ENCODER_RIGHT, B.LEFT, B.RIGHT, B.MIXER]) out.push(...p.press(b));
        note();
      }
      // The buttons that only look: not the one that confirms.
      back();
      for (let k = 1; k <= 8; k++) {
        out.push(...p.key(k));
        note();
        back();
      }
    }
    expect(out).toEqual([]);
    for (const what of ['Add · Lane 3', 'Move · Lane 3', 'Review · Lane 3', 'Matrix · L3 → L3', 'Cables · L3 → L3', 'Review · L3 → L3', 'Pick a side · L3 → L3']) expect([...reached].join()).toContain(what);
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
        p.key(6);
        check();
        for (let n = 0; n < 6 && !p.line.includes('Rack'); n++) p.key(1);
      }
      for (const t of [B.TOUCH_KNOB_1, B.TOUCH_KNOB_2, B.TOUCH_KNOB_8]) {
        p.down(t);
        check();
        p.up(t);
      }
    }
  });

  it('so are the Matrix’s, and its grid stays inside the picture', () => {
    const long = (n: number) => mod(`Ünïcode module with a very long name ${n}`, { slot: n });
    const p = designing(rack(() => designWorld({ 'lane:1': [long(1), long(2)] }, { ...matrixWorld(), matrix: { ...matrixWorld().matrix!, suggest: () => long(2).id } })));
    p.turn(1); // the module it opened on is not in this rack
    p.key(8);
    expect(p.line).toBe('Design · Matrix · L1 → L1');
    for (const open of [() => {}, () => p.pad(14), () => p.key(8), () => { p.key(1); p.key(3); }]) {
      open();
      for (const s of p.view().screens) {
        expect(s.title).toMatch(/^[\x20-\x7e]+$/);
        expect(s.title.length).toBeLessThanOrEqual(MASCHINE_TITLE_MAX);
      }
    }
    p.key(1);

    const boxes: number[][] = [];
    const ctx = {
      fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'middle', globalAlpha: 1,
      fillRect: (...r: number[]) => boxes.push(r), strokeRect: (...r: number[]) => boxes.push(r), measureText: (t: string) => ({ width: t.length * 9 }), fillText: () => {},
    };
    paintMaschineDesign(ctx as unknown as MaschineHelpCtx, p.screen(1));
    expect(boxes.length).toBeGreaterThan(16);
    for (const [x, y, w, h] of boxes.slice(1) as Array<[number, number, number, number]>) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + w).toBeLessThanOrEqual(MASCHINE_VIDEO.width);
      expect(y + h).toBeLessThanOrEqual(MASCHINE_VIDEO.visibleHeight);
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

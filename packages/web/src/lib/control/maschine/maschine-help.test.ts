// The help pages (owner, 2026-12-24: "a mapping of what all the buttons
// currently do in that mode"). The help is written by hand, so it can drift
// from what the buttons do. These tests hold it against the modes themselves:
// in each mode they press every button, alone and with SHIFT, every pad
// gesture and the encoder turn, and check that the help lists exactly the
// presses that do something there.
import { describe, expect, it } from 'vitest';
import type { ClipPadState } from '$lib/audio/modules/clip-types';
import { MASCHINE_SCREEN_BUTTONS, MASCHINE_TITLE_MAX, MaschineButton, nearestMaschineColour, type MaschineRxEvent } from './maschine-protocol';
import {
  MaschineColour,
  MaschineModes,
  everyColour,
  ownChanceColour,
  type MaschineLaneWorld,
  type MaschineModuleView,
  type MaschineWorld,
} from './maschine-modes';
import type { MaschineConnectAsk } from './maschine-matrix';
import { emptyMaschineDesignWorld, type MaschineDesignEdit, type MaschineDesignModule, type MaschineDesignPlan } from './maschine-design';
import { HELP_PAD, HELP_TURN, MASCHINE_HELP_LINES, maschineHelpPresses, type MaschineHelpPage } from './maschine-help';

const mod = (id: string, n: number, picture = false): MaschineModuleView => ({
  id,
  title: id.toUpperCase(),
  controls: Array.from({ length: n }, (_, i) => ({ paramId: `${id}-p${i}` })),
  picture,
});

/** The rack above as Design reads it. */
function designWorld(matrix = false) {
  const m = (name: string, slot?: number): MaschineDesignModule => ({
    id: name, name, tag: 'FX', slot, hasInputs: true, hasOutputs: true, status: 'Reaches the Mixer', cables: [{ left: 'Out', right: '→ Mixer' }],
  });
  const w = emptyMaschineDesignWorld(Array.from({ length: 8 }, () => '#2060ff'));
  const inside: Record<string, MaschineDesignModule[]> = {
    'lane:1': [m('vco', 1), m('filter', 2), m('env', 3), m('fx', 4)], 'lane:2': [m('drums', 1)],
    video: [m('out'), m('toybox')], builtins: [m('Mixer'), m('out')],
  };
  // Nine jacks a side, so that every way there is leads somewhere; vco into
  // filter is the pair Patch out opens.
  const jacks = Array.from({ length: 9 }, (_, i) => ({ id: `j${i}`, ports: i ? [`j${i}`] : ['j0', 'j0R'], label: `J${i}`, kind: i < 6 ? 'Audio' : 'Gate', hex: '#38d3c8', links: i ? 0 : 1 }));
  const cable = (n: number) => ({ edges: [`e${n}`], from: { id: 'vco', jack: 'j0' }, to: { id: 'filter', jack: 'j0' }, fromWords: 'vco', toWords: 'filter', fromLabel: 'J0', toLabel: 'J0', stereo: true, auto: false });
  return {
    ...w,
    matrix: matrix ? {
      jacks: () => jacks,
      cross: (a: MaschineConnectAsk) => ({
        state: a.to.jack === 'j5' ? 'on' as const : 'free' as const, words: 'x', hex: '#38d3c8', edges: a.to.jack === 'j5' ? ['e1'] : [],
        ...(a.to.jack === 'j6' ? { choices: (['both', 'left', 'right'] as const).map((mode) => ({ mode, label: mode, ports: mode })) } : {}),
      }),
      cables: () => [cable(1), cable(2), cable(3)],
      suggest: () => 'filter',
      start: () => ({ from: 'j4', to: 'j4' }),
    } : undefined,
    catalogue: () => [{ name: 'Audio modules', groups: [{ name: 'Effects', items: ['a', 'b'].map((n) => ({ type: n, name: n, tag: 'FX' })) }, { name: 'Full voices', items: ['c', 'd'].map((n) => ({ type: n, name: n, tag: 'Voice' })) }] }],
    plan: (e: MaschineDesignEdit): MaschineDesignPlan => {
      const pages = [{ heading: 'Signal path', rows: Array.from({ length: 6 }, (_, i) => ({ left: `hop ${i}` })) }];
      return { nowPath: 'a', nextPath: 'b', now: pages, next: pages, out: 1, in: 1, review: e.kind === 'remove' || e.kind === 'unplug' ? ['x'] : [], sig: 's', focus: null, done: ['Done', null], edit: e as never };
    },
    places: w.places.map((p) => ({ ...p, modules: inside[p.key] ?? [], route: p.stack ? [{ left: 'fx', right: '→ Mixer 1' }] : [] })),
    devices: { ...w.devices, mixer: 'Mixer', output1: 'out' },
    canUndo: true,
    canRedo: true,
  };
}

/** A rack where every control has something to do. */
function richWorld(over: { running?: boolean; mono?: boolean; record?: boolean | 'armed'; colorHex?: string } = {}): MaschineWorld {
  const clips: ClipPadState[] = ['loaded', 'playing', 'loaded', ...new Array<ClipPadState>(13).fill('empty')];
  const lane = (i: number): MaschineLaneWorld => ({
    colorHex: i === 0 ? (over.colorHex ?? '#ff7a10') : '#2060ff',
    modules: i === 0 ? [mod('vco', 10), mod('filter', 6), mod('env', 5), mod('fx', 3)] : i === 1 ? [mod('drums', 3)] : [],
    clips: i === 0 ? clips : new Array<ClipPadState>(16).fill('empty'),
    playing: i === 0 ? 1 : null,
    queued: null,
    mono: i === 0 && !!over.mono,
    keyRoot: 0,
    keyScale: [],
    step:
      i === 0
        ? { slot: 1, length: 32, notes: [{ step: 0, midi: 60 }, { step: 3, midi: 60, every: 2 }], playhead: null }
        : null,
    muted: i === 2,
    volume: { moduleId: 'mixer', paramId: `ch${i + 1}_volume` },
  });
  return {
    lanes: Array.from({ length: 8 }, (_, i) => lane(i)),
    scenes: [true, true, ...new Array(14).fill(false)],
    scenePlaying: null,
    sceneQueued: null,
    looks: [true, true, ...new Array(14).fill(false)],
    lookPlaying: null,
    lookQueued: null,
    videoModules: [mod('out', 12, true), mod('doom', 12, true), mod('toybox', 3, true)],
    running: !!over.running,
    canPaste: true,
    clipboard: { lane: 0, slot: 0, steps: 16, notes: 2, audio: false },
    bpm: 120,
    canUndo: true,
    canRedo: true,
    design: () => designWorld(),
    record: over.record
      ? {
          lane: 0, slot: 3, phase: over.record === 'armed' ? 'armed' : 'recording', overdub: false,
          step: over.record === 'armed' ? null : 2, length: 16,
          div: 4, divLabel: '1', divCount: 9, root: 60, keyLabel: 'C maj', sounding: [],
        }
      : null,
  };
}

const T = 10_000; // every overlay from the setup has gone by now
const down = (id: number): MaschineRxEvent => ({ kind: 'button', id, down: true });
const up = (id: number): MaschineRxEvent => ({ kind: 'button', id, down: false });

interface Context {
  name: string;
  world: (running: boolean) => MaschineWorld;
  setup: (m: MaschineModes, w: MaschineWorld) => void;
  /** The help has an "Anything else" line: a press counts only if it also
   *  does something here. */
  anythingElse?: Context;
}

const tap = (m: MaschineModes, w: MaschineWorld, id: number, at: number) => {
  m.handle(down(id), w, at);
  m.handle(up(id), w, at);
};

const STEP_CONTEXT: Context = {
  name: 'STEP',
  world: (r) => richWorld({ running: r }),
  setup: (m, w) => tap(m, w, MaschineButton.STEP, 0),
};

const CONTEXTS: Context[] = [
  { name: 'PAD', world: (r) => richWorld({ running: r }), setup: () => {} },
  { name: 'KEYBOARD', world: (r) => richWorld({ running: r }), setup: (m, w) => tap(m, w, MaschineButton.KEYBOARD, 0) },
  { name: 'CHORDS', world: (r) => richWorld({ running: r }), setup: (m, w) => tap(m, w, MaschineButton.CHORDS, 0) },
  { name: 'CHORDS on a mono lane', world: (r) => richWorld({ running: r, mono: true }), setup: (m, w) => tap(m, w, MaschineButton.CHORDS, 0) },
  STEP_CONTEXT,
  {
    name: 'STEP with a step held',
    world: (r) => richWorld({ running: r }),
    setup: (m, w) => {
      tap(m, w, MaschineButton.STEP, 0);
      m.handle({ kind: 'pad', pad: 5, down: true, velocity: 100 }, w, 0);
    },
  },
  {
    name: 'STEP asking "Delete clip?"',
    world: (r) => richWorld({ running: r }),
    // "Anything else: No: keep it" — every other press says no.
    anythingElse: STEP_CONTEXT,
    setup: (m, w) => {
      tap(m, w, MaschineButton.STEP, 0);
      m.handle(down(MaschineButton.SHIFT), w, T - 1000);
      tap(m, w, MaschineButton.STOP, T - 1000);
      m.handle(up(MaschineButton.SHIFT), w, T - 1000);
    },
  },
  { name: 'video', world: (r) => richWorld({ running: r }), setup: (m, w) => tap(m, w, MaschineButton.CHANNEL, 0) },
  {
    name: 'scene',
    world: (r) => richWorld({ running: r }),
    setup: (m, w) => {
      tap(m, w, MaschineButton.CHANNEL, 0);
      tap(m, w, MaschineButton.CHANNEL, 0);
    },
  },
  { name: 'Design, Rack', world: (r) => richWorld({ running: r }), setup: (m, w) => tap(m, w, MaschineButton.PLUGIN, 0) },
  {
    name: 'Design from STEP, Rack',
    world: (r) => richWorld({ running: r }),
    setup: (m, w) => {
      tap(m, w, MaschineButton.STEP, 0);
      tap(m, w, MaschineButton.PLUGIN, 0);
    },
  },
  {
    name: 'Design, an empty lane',
    world: (r) => richWorld({ running: r }),
    setup: (m, w) => {
      tap(m, w, MaschineButton.BUTTON_3, 0);
      tap(m, w, MaschineButton.PLUGIN, 0);
    },
  },
  {
    name: 'Design, Patch out',
    world: (r) => richWorld({ running: r }),
    setup: (m, w) => {
      tap(m, w, MaschineButton.PLUGIN, 0);
      tap(m, w, MaschineButton.BUTTON_8, 0);
    },
  },
  ...([
    ['Add', [MaschineButton.BROWSER]],
    ['Add, details', [MaschineButton.BROWSER, MaschineButton.BUTTON_6]],
    ['Move', [MaschineButton.BUTTON_6]],
    ['Remove', [MaschineButton.ERASE]],
  ] as Array<[string, number[]]>).map(([name, presses]) => ({
    name: `Design, ${name}`,
    world: (r: boolean) => richWorld({ running: r }),
    setup: (m: MaschineModes, w: MaschineWorld) => {
      for (const id of [MaschineButton.PLUGIN, ...presses]) tap(m, w, id, 0);
    },
  })),
  ...([
    ['Matrix', []],
    ['Matrix, a crossing with a cable', [MaschineButton.ENCODER_RIGHT]],
    ['Cables', [MaschineButton.BUTTON_3, MaschineButton.ENCODER_DOWN]],
    ['Unplug', [MaschineButton.ENCODER_RIGHT, MaschineButton.BUTTON_7]],
    ['a side to pick', [MaschineButton.ENCODER_RIGHT, MaschineButton.ENCODER_RIGHT, MaschineButton.BUTTON_8]],
    ['a picker from the Matrix', [MaschineButton.BUTTON_5]],
  ] as Array<[string, number[]]>).map(([name, presses]) => ({
    name: `Design, ${name}`,
    world: (r: boolean) => ({ ...richWorld({ running: r }), design: () => designWorld(true) }),
    setup: (m: MaschineModes, w: MaschineWorld) => {
      for (const id of [MaschineButton.PLUGIN, MaschineButton.BUTTON_8, ...presses]) tap(m, w, id, 0);
    },
  })),
  {
    name: 'Design from video, Patch in',
    world: (r) => richWorld({ running: r }),
    setup: (m, w) => {
      tap(m, w, MaschineButton.CHANNEL, 0);
      tap(m, w, MaschineButton.PLUGIN, 0);
      tap(m, w, MaschineButton.BUTTON_7, 0);
    },
  },
  { name: 'recording', world: (r) => richWorld({ running: r, record: true }), setup: (m, w) => tap(m, w, MaschineButton.KEYBOARD, 0) },
  { name: 'a take waiting for its first note', world: (r) => richWorld({ running: r, record: 'armed' }), setup: (m, w) => tap(m, w, MaschineButton.KEYBOARD, 0) },
  { name: 'a take waiting, in video mode', world: (r) => richWorld({ running: r, record: 'armed' }), setup: (m, w) => tap(m, w, MaschineButton.CHANNEL, 0) },
];

// The stage lock (owner, 2026-12-26), on top of the ones it changes.
for (const name of ['PAD', 'KEYBOARD', 'CHORDS', 'STEP', 'video', 'scene', 'recording', 'a take waiting for its first note']) {
  const c = CONTEXTS.find((x) => x.name === name)!;
  CONTEXTS.push({ name: `${name}, locked`, world: c.world, setup: (m, w) => { c.setup(m, w); tap(m, w, MaschineButton.LOCK, 0); } });
}

/** Buttons that only change what the next press does while held. */
const HOLDS = [
  MaschineButton.SELECT, MaschineButton.DUPLICATE, MaschineButton.MUTE, MaschineButton.SOLO,
  MaschineButton.TEMPO, MaschineButton.VOLUME, MaschineButton.NOTE_REPEAT,
];
const MODIFIERS = new Set<number>([MaschineButton.SHIFT, MaschineButton.IDEAS, MaschineButton.SCENE, MaschineButton.PATTERN, ...HOLDS]);
const BUTTONS = [...new Set(Object.values(MaschineButton))].filter((id) => !MODIFIERS.has(id));
/** Pads to try for a pad gesture: a clip, the playing clip, a dark pad. */
const PADS = [0, 1, 9];

/** Play `chord` (held buttons first; HELP_PAD = pad `pad`; HELP_TURN = a turn)
 *  and say what came of it: the actions and the device afterwards. */
function playChord(m: MaschineModes, w: MaschineWorld, chord: readonly number[], pad: number): string {
  const actions: unknown[] = [];
  const run = (ev: MaschineRxEvent) => actions.push(...m.handle(ev, w, T));
  const last = chord[chord.length - 1]!;
  for (const id of chord.slice(0, -1)) run(down(id));
  if (last === HELP_PAD) {
    run({ kind: 'pad', pad, down: true, velocity: 100 });
    run({ kind: 'pad', pad, down: false, velocity: 0 });
  } else if (last === HELP_TURN) {
    run({ kind: 'nav', delta: 1 });
  } else {
    run(down(last));
    run(up(last));
  }
  for (const id of chord.slice(0, -1).reverse()) run(up(id));
  return JSON.stringify({ actions, view: snap(m, w) });
}

function snap(m: MaschineModes, w: MaschineWorld): unknown {
  const v = m.view(w, T);
  return { ...v, leds: Array.from(v.leds) };
}

function fresh(c: Context, running: boolean, pre: number[] = []): { m: MaschineModes; w: MaschineWorld } {
  const w = c.world(running);
  const m = new MaschineModes();
  c.setup(m, w);
  for (const id of pre) tap(m, w, id, T - 500);
  return { m, w };
}

/** Did `chord` change anything, in this context? */
function does(c: Context, chord: readonly number[], pre: number[] = []): boolean {
  return [false, true].some((running) =>
    (chord.includes(HELP_PAD) ? PADS : [0]).some((pad) => {
      const { m, w } = fresh(c, running, pre);
      const before = JSON.stringify({ actions: [], view: snap(m, w) });
      return playChord(m, w, chord, pad) !== before;
    }),
  );
}

/** Does `chord` do something other than its last press alone? */
function differs(c: Context, chord: readonly number[]): boolean {
  return [false, true].some((running) =>
    (chord.includes(HELP_PAD) ? PADS : [0]).some((pad) => {
      const a = fresh(c, running);
      const b = fresh(c, running);
      return playChord(a.m, a.w, chord, pad) !== playChord(b.m, b.w, chord.slice(-1), pad);
    }),
  );
}

function helpOf(c: Context): MaschineHelpPage[] {
  const { m, w } = fresh(c, false);
  return m.help(w);
}

const key = (chord: readonly number[]) => chord.join('+');
/** Presses that only do something after another (back, after forward). */
const PRE = [[], [MaschineButton.RIGHT], [MaschineButton.ENCODER_RIGHT], [MaschineButton.ENCODER_DOWN], [MaschineButton.ENCODER_UP], [MaschineButton.BUTTON_2]];

describe('help lists what every control does, in every mode', () => {
  for (const c of CONTEXTS) {
    it(`${c.name}: every press that does something is in the help, and nothing else is`, () => {
      const listed = new Set(maschineHelpPresses(helpOf(c)).map(key));
      const missing: string[] = [];
      const extra: string[] = [];
      const name = (chord: readonly number[]) =>
        chord
          .map((id) => (id === HELP_PAD ? 'pad' : id === HELP_TURN ? 'turn' : Object.entries(MaschineButton).find(([, v]) => v === id)?.[0]))
          .join('+');
      const candidates: number[][] = [
        ...BUTTONS.map((b) => [b]),
        ...BUTTONS.map((b) => [MaschineButton.SHIFT, b]),
        [HELP_PAD],
        [MaschineButton.SHIFT, HELP_PAD],
        [MaschineButton.SCENE, HELP_PAD],
        [MaschineButton.PATTERN, HELP_PAD],
        [HELP_TURN],
        // every held button with a pad, a turn and the lane buttons
        ...HOLDS.flatMap((h) => [[h, HELP_PAD], [h, HELP_TURN], ...MASCHINE_SCREEN_BUTTONS.map((b) => [h, b])]),
      ];
      for (const chord of candidates) {
        const combo = chord.length > 1;
        const acts = does(c, chord) && (!combo || differs(c, chord)) && (!c.anythingElse || does(c.anythingElse, chord));
        if (acts && !listed.has(key(chord))) missing.push(name(chord));
      }
      for (const k of listed) {
        const chord = k.split('+').map(Number);
        if (!PRE.some((pre) => does(c, chord, pre))) extra.push(name(chord));
      }
      expect({ missing, extra }).toEqual({ missing: [], extra: [] });
    });
  }

  it('the check can fail: a help that leaves a button out is caught (negative control)', () => {
    const c = CONTEXTS[0]!;
    const listed = new Set(maschineHelpPresses(helpOf(c)).map(key));
    expect(listed.has(key([MaschineButton.CHANNEL]))).toBe(true);
    expect(does(c, [MaschineButton.CHANNEL])).toBe(true);
    // A button the modes ignore does nothing and is not listed.
    expect(does(c, [MaschineButton.MIXER])).toBe(false);
    expect(listed.has(key([MaschineButton.MIXER]))).toBe(false);
    // SHIFT+PLAY is just PLAY: not a combo of its own.
    expect(differs(c, [MaschineButton.SHIFT, MaschineButton.PLAY])).toBe(false);
    expect(differs(c, [MaschineButton.SHIFT, MaschineButton.REC])).toBe(true);
  });
});

describe('help pages fit the screens', () => {
  it('titles are plain ASCII that the device prints whole, at most 24 characters, in every mode', () => {
    for (const c of CONTEXTS) {
      for (const page of helpOf(c)) {
        for (const s of page.screens) {
          expect(s.title, c.name).toMatch(/^[\x20-\x7e]+$/);
          expect(s.title.length, `${c.name}: ${s.title}`).toBeLessThanOrEqual(MASCHINE_TITLE_MAX);
          expect(s.lines.length).toBeLessThanOrEqual(MASCHINE_HELP_LINES);
          expect(s.above).toHaveLength(4);
        }
      }
    }
    // the longest: STEP on clip 16, lane 8
    const w = richWorld();
    (w.lanes as MaschineLaneWorld[])[7] = { ...w.lanes[0]!, step: { slot: 15, length: 16, notes: [], playhead: null } };
    const m = new MaschineModes();
    tap(m, w, MaschineButton.BUTTON_8, 0);
    tap(m, w, MaschineButton.STEP, 0);
    expect(m.help(w)[0]!.screens[0].title).toBe('HELP STEP CLIP 16 LANE 8');
  });

  it('pages are numbered on both screens, and no line is lost between them', () => {
    for (const c of CONTEXTS) {
      const pages = helpOf(c);
      pages.forEach((p, i) => p.screens.forEach((s) => expect([s.page, s.pages]).toEqual([i, pages.length])));
      expect(pages[pages.length - 1]!.screens.some((s) => s.lines.length > 0), c.name).toBe(true);
    }
  });

  it('the left screen is the left of the panel, the right screen the pad side', () => {
    const [page] = helpOf(CONTEXTS[0]!);
    const left = page!.screens[0].lines.map((l) => l.keys);
    const right = page!.screens[1].lines.map((l) => l.keys);
    expect(left).toEqual(expect.arrayContaining(['CHANNEL', 'SHIFT + CHANNEL', 'PLAY', 'STOP', 'RESTART', 'REC', 'SHIFT + REC']));
    expect(right).toEqual(expect.arrayContaining(['Pad', 'SELECT + pad', 'DUPLICATE + 2 pads', 'SCENE + pad', 'PATTERN + pad']));
    // on later pages, still each on its own side
    const side = (i: 0 | 1) => helpOf(CONTEXTS[0]!).flatMap((p) => p.screens[i].lines.map((l) => l.keys));
    expect(side(0)).toEqual(expect.arrayContaining(['TEMPO + turn', 'TAP', 'VOLUME + turn', 'A - H', 'Dark A - H']));
    expect(side(1)).toEqual(expect.arrayContaining(['SHIFT + pad', 'MUTE + lane button', 'SOLO + lane button', 'FIXED VEL']));
    // buttons above: the lanes, the picked one marked
    expect(page!.screens[0].above).toEqual(['Lane 1', 'Lane 2', 'Lane 3, empty', 'Lane 4, empty']);
    expect([page!.screens[0].abovePicked, page!.screens[1].abovePicked]).toEqual([0, -1]);
    expect(page!.screens[0].below).toEqual({ span: 'Knobs 1-4: Vco' });
  });

  it('the step lights in the help are the colours the pads use on this lane', () => {
    const red = richWorld({ colorHex: '#d92626' }); // the app's default lane 1
    const m = new MaschineModes();
    tap(m, red, MaschineButton.STEP, 0);
    const lights = m.help(red).flatMap((p) => p.screens[1].lines).filter((l) => l.light);
    const hex = (c: number) => `#${({ 1: 'ff2020', 13: 'a040ff', 15: 'ff20ff', 16: 'ff2090' } as Record<number, string>)[c]}`;
    expect(nearestMaschineColour('#d92626')).toBe(MaschineColour.Red);
    // the marks that play only sometimes are dim on the pads, and say so
    const every = lights.find((l) => l.does === 'Plays only some loops');
    expect([every?.keys, every?.light?.hex, every?.light?.dim]).toEqual(['Pink, dim', hex(everyColour(MaschineColour.Red)), true]);
    const own = lights.find((l) => l.does === 'Has its own chance');
    expect([own?.keys, own?.light?.hex, own?.light?.dim]).toEqual(['Purple, dim', hex(ownChanceColour(MaschineColour.Red)), true]);
    expect(everyColour(MaschineColour.Red)).toBe(MaschineColour.Pink);
  });
});

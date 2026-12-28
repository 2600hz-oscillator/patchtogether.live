// The Maschine+ guide's sample rack. The pictures on /docs/modules/
// maschineControl are not drawn by hand: this file builds a small rack, runs
// the real Maschine modes ($lib/control/maschine/maschine-modes.ts) on it, and
// hands the page what the panel would show: every light, the help pages
// (IDEAS) and what a press looks up. So when the modes change, the guide's
// pictures and tables change with them.
//
// The rack: lane 1 has an analog vco, a filter and a delay and five clips,
// with clip 2 playing and clip 3 waiting; lane 2 a kick drum, lane 3 a dx7;
// three video modules and three saved video looks. The clock runs at 120.

import {
  MASCHINE_HOLD_BUTTONS,
  MaschineModes,
  type MaschineLaneWorld,
  type MaschineModuleView,
  type MaschineWorld,
} from '$lib/control/maschine/maschine-modes';
import {
  MASCHINE_PALETTE,
  MaschineButton,
  MaschineScreenMode,
  type MaschineRxEvent,
} from '$lib/control/maschine/maschine-protocol';
import type { MaschineHelpScreen } from '$lib/control/maschine/maschine-help';
import {
  emptyMaschineDesignWorld,
  type MaschineDesignModule,
  type MaschineDesignPlace,
  type MaschineDesignScreen,
  type MaschineDesignWorld,
} from '$lib/control/maschine/maschine-design';
import { defaultLaneColorHex, type ClipPadState } from '$lib/audio/modules/clip-types';

export type MaschineDocsView = 'pad' | 'keyboard' | 'chord' | 'step' | 'record' | 'video' | 'scene' | 'design';

/** The guide's tabs, in order. */
export const MASCHINE_DOCS_VIEWS: ReadonlyArray<{ id: MaschineDocsView; label: string }> = [
  { id: 'pad', label: 'Pad mode' },
  { id: 'keyboard', label: 'Keyboard' },
  { id: 'chord', label: 'Chords' },
  { id: 'step', label: 'Step' },
  { id: 'record', label: 'Record' },
  { id: 'video', label: 'Video' },
  { id: 'scene', label: 'Scene' },
  { id: 'design', label: 'Design' },
];

const C_MAJOR = [0, 2, 4, 5, 7, 9, 11];

function mod(title: string, controls: number, picture = false): MaschineModuleView {
  const id = title.toLowerCase().replace(/\s+/g, '-');
  return { id, title: title.toUpperCase(), controls: Array.from({ length: controls }, (_, i) => ({ paramId: `p${i}` })), picture };
}

function clips(states: Partial<Record<number, ClipPadState>>): ClipPadState[] {
  return Array.from({ length: 16 }, (_, i) => states[i] ?? 'empty');
}

function lane(i: number, over: Partial<MaschineLaneWorld>): MaschineLaneWorld {
  return {
    colorHex: defaultLaneColorHex(i),
    modules: [],
    clips: clips({}),
    playing: null,
    queued: null,
    mono: false,
    keyRoot: 0,
    keyScale: C_MAJOR,
    step: null,
    volume: null,
    ...over,
  };
}

/** The same rack as Design reads it (PLUG-IN). */
function designWorld(): MaschineDesignWorld {
  const m = (name: string, tag: string, over: Partial<MaschineDesignModule> = {}): MaschineDesignModule => ({
    id: name.toLowerCase().replace(/\s+/g, '-'),
    name,
    tag,
    hasInputs: true,
    hasOutputs: true,
    status: 'Reaches the Mixer',
    cables: [],
    ...over,
  });
  const fill: Partial<Record<MaschineDesignPlace['key'], Partial<MaschineDesignPlace>>> = {
    'lane:1': {
      modules: [
        m('Analog VCO', 'Voice', { slot: 1, cables: [{ left: 'Out', right: '→ Filter · Audio' }, { left: 'Pitch', right: '← Clip Player · Pitch 1' }] }),
        m('Filter', 'FX', { slot: 2, cables: [{ left: 'Out', right: '→ Delay · Audio' }, { left: 'Audio', right: '← Analog VCO · Out' }] }),
        m('Delay', 'FX', { slot: 3, cables: [{ left: 'Out', right: '→ Mixer · CH1' }, { left: 'Audio', right: '← Filter · Out' }] }),
      ],
      route: [
        { left: 'Clip 1', right: '→ Analog VCO · notes' },
        { left: 'Analog VCO', right: '→ Filter' },
        { left: 'Filter', right: '→ Delay' },
        { left: 'Delay', right: '→ Mixer 1 L+R' },
        { left: 'Master', right: '→ Audio Out L+R' },
      ],
    },
    'lane:2': { modules: [m('Kick Drum', 'Voice', { slot: 1 })], route: [{ left: 'Kick Drum', right: '→ Mixer 2 L+R' }] },
    'lane:3': { modules: [m('DX7', 'Voice', { slot: 1 })], route: [{ left: 'DX7', right: '→ Mixer 3 L+R' }] },
    video: {
      modules: [
        m('Output 1', 'Device', { status: 'Fed by Toybox' }),
        m('Toybox', 'Video', { status: 'On Output 1' }),
        m('Acidwarp', 'Video', { status: 'Placed, not on air' }),
      ],
    },
    builtins: {
      modules: [
        m('Mixer', 'Device', { status: 'Reaches Audio Out' }),
        m('Clip Player', 'Device', { hasInputs: false, status: '6 cables' }),
        m('Synesthesia', 'Device', { status: 'Nothing patched' }),
        m('Recorderbox', 'Device', { status: 'Nothing patched' }),
        m('Output 1', 'Device', { status: 'Fed by Toybox' }),
      ],
    },
  };
  const w = emptyMaschineDesignWorld(Array.from({ length: 8 }, (_, i) => defaultLaneColorHex(i)));
  return {
    ...w,
    places: w.places.map((p) => ({ ...p, ...fill[p.key] })),
    devices: { mixer: 'mixer', clips: 'clip-player', synesthesia: 'synesthesia', recorderbox: 'recorderbox', output1: 'output-1' },
    undo: { step: {}, words: 'add Filter', here: true },
  };
}

/** A fresh copy of the sample rack. */
export function maschineDocsWorld(): MaschineWorld {
  const lanes: MaschineLaneWorld[] = [
    lane(0, {
      modules: [mod('analog vco', 10), mod('filter', 6), mod('delay', 5)],
      clips: clips({ 0: 'loaded', 1: 'playing', 2: 'queued', 3: 'loaded', 4: 'loaded' }),
      playing: 1,
      queued: 2,
      step: {
        slot: 1,
        // Longer than the 16 pads, so ◀ and ▶ have something to do.
        length: 32,
        playhead: 6,
        notes: [
          { step: 0, midi: 60 },
          { step: 3, midi: 60, every: 2 },
          { step: 8, midi: 60, chance: 0.5, ownChance: true },
          { step: 10, midi: 60, chance: 0.75 },
          { step: 12, midi: 64 },
          { step: 14, midi: 60 },
        ],
      },
      volume: { moduleId: 'mixmstrs', paramId: 'ch1_volume' },
    }),
    lane(1, {
      modules: [mod('kick drum', 6)],
      clips: clips({ 0: 'loaded', 1: 'loaded' }),
      volume: { moduleId: 'mixmstrs', paramId: 'ch2_volume' },
    }),
    lane(2, {
      modules: [mod('dx7', 8)],
      clips: clips({ 0: 'loaded' }),
      volume: { moduleId: 'mixmstrs', paramId: 'ch3_volume' },
    }),
    ...Array.from({ length: 5 }, (_, k) => lane(k + 3, {})),
  ];
  return {
    lanes,
    scenes: Array.from({ length: 16 }, (_, i) => i < 5),
    scenePlaying: null,
    sceneQueued: null,
    looks: Array.from({ length: 16 }, (_, i) => i < 3),
    lookPlaying: 0,
    lookQueued: 2,
    videoModules: [mod('out to launch', 4, true), mod('toybox', 12, true), mod('acidwarp', 8, true)],
    running: true,
    record: null,
    canPaste: true,
    clipboard: { lane: 0, slot: 3, steps: 16, notes: 4, audio: false },
    bpm: 120,
    canUndo: true,
    canRedo: false,
    design: designWorld,
  };
}

/** One LED byte, as the page paints it. */
export interface MaschineDocsLight {
  /** '#rrggbb', or null when the light is off. */
  hex: string | null;
  bright: boolean;
  flash: boolean;
}

/** An LED byte: `(colour << 2) | state`, colour 0 off. */
export function maschineDocsLight(byte: number): MaschineDocsLight {
  const colour = byte >> 2;
  const rgb = MASCHINE_PALETTE[colour];
  if (!colour || rgb === undefined) return { hex: null, bright: false, flash: false };
  const state = byte & 3;
  return { hex: `#${rgb.toString(16).padStart(6, '0')}`, bright: state >= 2, flash: (state & 1) === 1 };
}

/** What the press last looked up shows, in words. */
export interface MaschineDocsLookUp {
  keys: string;
  does: string;
}

/** One screen as the device draws it when the help is not up. */
export interface MaschineDocsScreen {
  title: string;
  accentHex: string;
  /** MaschineScreenMode: legends, video with legends, a picture alone, or
   *  all eight knobs' legends. */
  mode: number;
  /** The knobs under this screen (four, or eight in two rows for all eight):
   *  null where a knob turns nothing, else the label the modes give it
   *  ('' when the label is the module's own). */
  knobs: Array<string | null>;
}

export interface MaschineDocsSnapshot {
  leds: Uint8Array;
  /** The help pages on the screens, or null when IDEAS is not up. */
  help: [MaschineHelpScreen, MaschineHelpScreen] | null;
  /** Design's two screens, which the app draws; null in the other modes. */
  design: [MaschineDesignScreen, MaschineDesignScreen] | null;
  screens: [MaschineDocsScreen, MaschineDocsScreen];
  /** The line the module face shows: "Play · Keyboard · Lane 1". */
  line: string;
  /** The buttons held down for you, by id. */
  holding: number[];
  lookUp: MaschineDocsLookUp | null;
}

/**
 * The sample rack in one view, with the real modes running on it. The page
 * makes one per tab. Time moves on by itself between presses, so nothing a
 * press shows for two seconds is still showing at the next one.
 */
export class MaschineDocsRig {
  readonly modes = new MaschineModes();
  readonly world: MaschineWorld = maschineDocsWorld();
  private now = 10_000;
  private readonly held = new Set<number>();

  constructor(readonly view: MaschineDocsView) {
    switch (view) {
      case 'keyboard':
        this.press(MaschineButton.KEYBOARD);
        break;
      case 'chord':
        this.press(MaschineButton.CHORDS);
        break;
      case 'step':
        this.press(MaschineButton.STEP);
        break;
      case 'record': {
        const out = this.send({ kind: 'button', id: MaschineButton.REC, down: true });
        this.send({ kind: 'button', id: MaschineButton.REC, down: false });
        const start = out.find((a) => a.kind === 'recStart');
        if (start && start.kind === 'recStart') this.arm(start.lane, start.slot);
        break;
      }
      case 'video':
        this.press(MaschineButton.CHANNEL);
        break;
      case 'scene':
        this.press(MaschineButton.CHANNEL);
        this.press(MaschineButton.CHANNEL);
        break;
      case 'design':
        this.press(MaschineButton.PLUGIN);
        break;
      case 'pad':
        break;
    }
  }

  /** What the world says once a take is armed: the clip player has made the
   *  empty clip and is waiting for a note. */
  private arm(laneIndex: number, slot: number): void {
    const l = this.world.lanes[laneIndex]!;
    const states = [...l.clips];
    states[slot] = 'rec-armed';
    (this.world.lanes as MaschineLaneWorld[])[laneIndex] = { ...l, clips: states };
    this.world.record = {
      lane: laneIndex,
      slot,
      phase: 'armed',
      overdub: false,
      step: null,
      length: 16,
      div: 3,
      divLabel: '1x',
      divCount: 7,
      root: 0,
      keyLabel: 'C maj',
      sounding: [],
    };
  }

  private send(ev: MaschineRxEvent) {
    this.now += 5000;
    return this.modes.handle(ev, this.world, this.now);
  }

  private press(id: number): void {
    this.send({ kind: 'button', id, down: true });
    this.send({ kind: 'button', id, down: false });
  }

  get helpUp(): boolean {
    return this.modes.helpUp;
  }

  /** Tap IDEAS: the help comes up and stays, or goes away again. */
  toggleHelp(): void {
    this.now += 5000;
    this.modes.handle({ kind: 'button', id: MaschineButton.IDEAS, down: true }, this.world, this.now);
    this.modes.handle({ kind: 'button', id: MaschineButton.IDEAS, down: false }, this.world, this.now + 10);
    if (!this.modes.helpUp) this.releaseHeld();
  }

  /** Turn the 4-D encoder while the help is up: the next or last page. */
  turnPage(delta: number): void {
    if (!this.modes.helpUp) this.toggleHelp();
    this.send({ kind: 'nav', delta });
  }

  /**
   * Look a control up, as a press does while the help is up. A button you
   * hold on the panel (SHIFT, SELECT, MUTE …) stays held here until it is
   * clicked again, so the next click looks up the two together.
   */
  lookUpButton(id: number): void {
    if (!this.modes.helpUp) this.toggleHelp();
    if (MASCHINE_HOLD_BUTTONS.includes(id)) {
      if (this.held.has(id)) {
        this.held.delete(id);
        this.send({ kind: 'button', id, down: false });
      } else {
        this.held.add(id);
        this.send({ kind: 'button', id, down: true });
      }
      return;
    }
    this.send({ kind: 'button', id, down: true });
    this.send({ kind: 'button', id, down: false });
  }

  lookUpPad(pad: number): void {
    if (!this.modes.helpUp) this.toggleHelp();
    this.send({ kind: 'pad', pad, down: true, velocity: 100 });
    this.send({ kind: 'pad', pad, down: false, velocity: 0 });
  }

  private releaseHeld(): void {
    for (const id of this.held) this.send({ kind: 'button', id, down: false });
    this.held.clear();
  }

  snapshot(): MaschineDocsSnapshot {
    const v = this.modes.view(this.world, this.now);
    const help = v.screens[0].help && v.screens[1].help ? ([v.screens[0].help, v.screens[1].help] as [MaschineHelpScreen, MaschineHelpScreen]) : null;
    const design = v.screens[0].design && v.screens[1].design ? ([v.screens[0].design, v.screens[1].design] as [MaschineDesignScreen, MaschineDesignScreen]) : null;
    const knob = (k: number): string | null => v.fixed?.[k]?.label ?? (v.knobs[k] ? '' : null);
    const screen = (i: 0 | 1): MaschineDocsScreen => {
      const sp = v.screens[i];
      const eight = sp.mode === MaschineScreenMode.Legends8;
      const ks = eight ? [0, 1, 2, 3, 4, 5, 6, 7] : [0, 1, 2, 3].map((k) => i * 4 + k);
      return { title: sp.title, accentHex: sp.accentHex, mode: sp.mode, knobs: ks.map(knob) };
    };
    return {
      leds: v.leds,
      help,
      design,
      screens: [screen(0), screen(1)],
      line: v.line,
      holding: [...this.held],
      lookUp: help ? lookedUp(help) : null,
    };
  }
}

/** The line the last press lit, or the note across the top. */
function lookedUp(help: [MaschineHelpScreen, MaschineHelpScreen]): MaschineDocsLookUp | null {
  for (const s of help) {
    if (s.note) {
      // "SHIFT + pad 9: Clear" is a control and what it does.
      const [keys, does] = s.note.split(': ');
      return does ? { keys: keys!, does } : { keys: '', does: s.note };
    }
    if (s.focus !== undefined) {
      const l = s.lines[s.focus];
      if (l) return { keys: l.keys, does: l.does };
    }
    if (s.focusAbove !== undefined) {
      const a = s.above[s.focusAbove];
      if (a) return { keys: `Button ${help.indexOf(s) * 4 + s.focusAbove + 1}`, does: a };
    }
  }
  return null;
}

/** Every help page for a view, both screens, the way IDEAS shows them. */
export function maschineDocsHelp(view: MaschineDocsView): Array<[MaschineHelpScreen, MaschineHelpScreen]> {
  const rig = new MaschineDocsRig(view);
  rig.toggleHelp();
  const first = rig.snapshot().help;
  if (!first) return [];
  const out = [first];
  for (let p = 1; p < first[0].pages; p++) {
    rig.turnPage(1);
    const h = rig.snapshot().help;
    if (h) out.push(h);
  }
  return out;
}

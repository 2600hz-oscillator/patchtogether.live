// The Maschine+ modes, one owner ruling at a time (docs/maschine-modes.md).
import { describe, expect, it } from 'vitest';
import type { ClipPadState } from '$lib/audio/modules/clip-types';
import {
  MASCHINE_LED_PAD,
  MaschineButton,
  MaschineLed,
  MaschineLedState,
  MaschineScreenMode,
  maschineLedByte,
  nearestMaschineColour,
  type MaschineRxEvent,
} from './maschine-protocol';
import {
  MASCHINE_DOUBLE_TAP_MS,
  MASCHINE_OVERLAY_MS,
  MaschineColour,
  MaschineModes,
  MASCHINE_RECORD_HEX,
  chordNotes,
  everyText,
  keyboardNote,
  maschineNoteName,
  stepNoteColour,
  type MaschineLaneWorld,
  type MaschineModuleView,
  type MaschineRecordWorld,
  type MaschineWorld,
} from './maschine-modes';

const mod = (id: string, n: number, picture = false): MaschineModuleView => ({
  id,
  title: id.toUpperCase(),
  controls: Array.from({ length: n }, (_, i) => ({ paramId: `${id}-p${i}` })),
  picture,
});

function lane(over: Partial<MaschineLaneWorld> = {}): MaschineLaneWorld {
  return {
    colorHex: '#ff7a10',
    modules: [],
    clips: new Array<ClipPadState>(16).fill('empty'),
    playing: null,
    queued: null,
    mono: false,
    keyRoot: 0,
    keyScale: [],
    step: null,
    ...over,
  };
}

function world(over: Partial<MaschineWorld> = {}): MaschineWorld {
  const lanes = Array.from({ length: 8 }, () => lane());
  return {
    lanes,
    scenes: new Array(16).fill(false),
    scenePlaying: null,
    sceneQueued: null,
    looks: new Array(16).fill(false),
    lookPlaying: null,
    lookQueued: null,
    videoModules: [],
    running: false,
    ...over,
  };
}

const press = (id: number): MaschineRxEvent => ({ kind: 'button', id, down: true });
const hit = (pad: number, velocity = 100): MaschineRxEvent => ({ kind: 'pad', pad, down: true, velocity });
const lift = (pad: number): MaschineRxEvent => ({ kind: 'pad', pad, down: false, velocity: 0 });
const padLed = (leds: Uint8Array, pad: number) => leds[MASCHINE_LED_PAD + pad];

describe('modes: CHANNEL cycles play → video → scene → play', () => {
  it('starts in play, PAD view, lane 1, and shows the mode name for two seconds', () => {
    const m = new MaschineModes();
    const w = world();
    expect([m.mode, m.padView, m.lane]).toEqual(['play', 'pad', 0]);
    m.handle(press(MaschineButton.CHANNEL), w, 1000);
    expect(m.mode).toBe('video');
    const shown = m.view(w, 1000 + MASCHINE_OVERLAY_MS - 1);
    expect(shown.screens[0].overlay?.text).toBe('Video');
    expect(shown.screens[1].overlay?.text).toBe('Video');
    expect(m.view(w, 1000 + MASCHINE_OVERLAY_MS).screens[0].overlay).toBeNull();
    m.handle(press(MaschineButton.CHANNEL), w, 5000);
    expect(m.mode).toBe('scene');
    m.handle(press(MaschineButton.CHANNEL), w, 6000);
    expect(m.mode).toBe('play');
  });

  it('a release does nothing', () => {
    const m = new MaschineModes();
    m.handle({ kind: 'button', id: MaschineButton.CHANNEL, down: false }, world(), 0);
    expect(m.mode).toBe('play');
  });
});

describe('play mode: lanes, the stack and the knobs', () => {
  const w = world();
  (w.lanes as MaschineLaneWorld[])[0] = lane({ modules: [mod('vco', 10), mod('filter', 3), mod('reverb', 3)] });
  (w.lanes as MaschineLaneWorld[])[2] = lane({ colorHex: '#2060ff', modules: [mod('drums', 2)] });

  it('the screens show the bottom two modules, four knobs each, titled in the lane colour', () => {
    const m = new MaschineModes();
    const v = m.view(w, 0);
    expect(v.screens.map((s) => s.title)).toEqual(['VCO', 'FILTER']);
    expect(v.screens.every((s) => s.accentHex === '#ff7a10' && s.mode === MaschineScreenMode.Legends)).toBe(true);
    expect(v.knobs.map((k) => k?.paramId ?? null)).toEqual([
      'vco-p0', 'vco-p1', 'vco-p2', 'vco-p3', 'filter-p0', 'filter-p1', 'filter-p2', null,
    ]);
  });

  it('a knob turn turns its control', () => {
    const m = new MaschineModes();
    expect(m.handle({ kind: 'encoder', slot: 5, delta: -2 }, w, 0)).toEqual([
      { kind: 'turn', moduleId: 'filter', paramId: 'filter-p1', delta: -2 },
    ]);
    expect(m.handle({ kind: 'encoder', slot: 7, delta: 1 }, w, 0)).toEqual([]);
  });

  it('down pages both screens four controls on; up goes back; it stops at the last page', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.ENCODER_DOWN), w, 0);
    expect(m.view(w, 0).knobs.map((k) => k?.paramId ?? null)).toEqual([
      'vco-p4', 'vco-p5', 'vco-p6', 'vco-p7', null, null, null, null,
    ]);
    m.handle(press(MaschineButton.ENCODER_DOWN), w, 0);
    m.handle(press(MaschineButton.ENCODER_DOWN), w, 0);
    expect(m.page).toBe(2); // 10 controls = pages 0..2
    m.handle(press(MaschineButton.ENCODER_UP), w, 0);
    expect(m.page).toBe(1);
  });

  it('right moves up the stack, left back; the right screen never runs off the top', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.ENCODER_RIGHT), w, 0);
    expect(m.view(w, 0).screens.map((s) => s.title)).toEqual(['FILTER', 'REVERB']);
    m.handle(press(MaschineButton.ENCODER_RIGHT), w, 0);
    expect(m.view(w, 0).screens.map((s) => s.title)).toEqual(['FILTER', 'REVERB']);
    m.handle(press(MaschineButton.ENCODER_LEFT), w, 0);
    expect(m.view(w, 0).screens.map((s) => s.title)).toEqual(['VCO', 'FILTER']);
  });

  it('a screen button picks its lane and starts at the bottom of the stack', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.ENCODER_RIGHT), w, 0);
    m.handle(press(MaschineButton.BUTTON_3), w, 0);
    expect(m.lane).toBe(2);
    const v = m.view(w, 0);
    expect(v.screens.map((s) => s.title)).toEqual(['DRUMS', 'LANE 3']);
    expect(v.screens[0].accentHex).toBe('#2060ff');
    expect(v.line).toBe('Play · Pad · Lane 3');
    // button 8 is bit 7, not 71
    m.handle(press(MaschineButton.BUTTON_8), w, 0);
    expect(m.lane).toBe(7);
  });

  it('lights the selected lane bright, lanes with modules dim, empty lanes off', () => {
    const m = new MaschineModes();
    const leds = m.view(w, 0).leds;
    expect(leds[MaschineLed.BUTTON_1]).toBe(maschineLedByte(31, MaschineLedState.Bright));
    expect(leds[MaschineLed.BUTTON_2]).toBe(0);
    expect(leds[MaschineLed.BUTTON_3]).toBe(maschineLedByte(31, MaschineLedState.Dim));
    expect(leds[MaschineLed.CHANNEL]).toBe(maschineLedByte(31, MaschineLedState.Bright));
  });

  it('a video module in a lane shows its picture', () => {
    const w2 = world();
    (w2.lanes as MaschineLaneWorld[])[0] = lane({ modules: [mod('cam', 2, true)] });
    const s = new MaschineModes().view(w2, 0).screens[0];
    expect([s.mode, s.sourceId]).toEqual([MaschineScreenMode.Video, 'cam']);
  });
});

describe('PAD view: the lane clips', () => {
  const clips = new Array<ClipPadState>(16).fill('empty');
  clips[0] = 'playing';
  clips[4] = 'loaded';
  clips[5] = 'queued';
  const w = world();
  (w.lanes as MaschineLaneWorld[])[0] = lane({ clips, playing: 0, queued: null });

  it('pad 0 is the top-left pad and clip 1; pad 4 (row 2, left) is clip 5', () => {
    const m = new MaschineModes();
    expect(m.handle(hit(4), w, 0)).toEqual([{ kind: 'queueLane', lane: 0, slot: 4, immediate: false }]);
  });

  it('a double tap launches now', () => {
    const m = new MaschineModes();
    m.handle(hit(4), w, 1000);
    expect(m.handle(hit(4), w, 1000 + MASCHINE_DOUBLE_TAP_MS)).toEqual([
      { kind: 'queueLane', lane: 0, slot: 4, immediate: true },
    ]);
    // positive control: too slow is two ordinary taps
    const slow = new MaschineModes();
    slow.handle(hit(4), w, 1000);
    expect(slow.handle(hit(4), w, 1001 + MASCHINE_DOUBLE_TAP_MS)).toEqual([
      { kind: 'queueLane', lane: 0, slot: 4, immediate: false },
    ]);
  });

  it('an unlit pad stops the lane at the end of its clip; the playing pad does nothing', () => {
    const m = new MaschineModes();
    expect(m.handle(hit(9), w, 0)).toEqual([{ kind: 'queueLane', lane: 0, slot: 'stop', immediate: false }]);
    expect(m.handle(hit(0), w, 5000)).toEqual([]);
  });

  it('lights only pads with clips, in the lane colour; playing flashes bright, queued flashes dim', () => {
    const leds = new MaschineModes().view(w, 0).leds;
    const c = nearestMaschineColour('#ff7a10');
    expect(padLed(leds, 0)).toBe(maschineLedByte(c, MaschineLedState.BrightFlash));
    expect(padLed(leds, 4)).toBe(maschineLedByte(c, MaschineLedState.Dim));
    expect(padLed(leds, 5)).toBe(maschineLedByte(c, MaschineLedState.DimFlash));
    expect(padLed(leds, 9)).toBe(0);
  });
});

describe('KEYBOARD view', () => {
  const w = world();

  it('starts with C4 on the bottom-left pad, rising left to right, then up', () => {
    expect(keyboardNote(60, 12)).toBe(60);
    expect(keyboardNote(60, 15)).toBe(63);
    expect(keyboardNote(60, 8)).toBe(64);
    expect(keyboardNote(60, 3)).toBe(75); // D#5 top right
    expect(maschineNoteName(75)).toBe('D#5');
  });

  it('plays the selected lane, with the pad velocity, and lets go of exactly what it played', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    m.handle(press(MaschineButton.BUTTON_2), w, 0);
    expect(m.handle(hit(12, 90), w, 0)).toEqual([{ kind: 'note', lane: 1, midi: 60, velocity: 90, on: true }]);
    // the range moves while the pad is held; the release is still the note it played
    m.handle({ kind: 'nav', delta: 1 }, w, 0);
    m.handle(press(MaschineButton.BUTTON_3), w, 0);
    expect(m.handle(lift(12), w, 0)).toEqual([{ kind: 'note', lane: 1, midi: 60, velocity: 0, on: false }]);
    expect(m.handle(lift(12), w, 0)).toEqual([]);
  });

  it('a turn moves the range one semitone and the right screen shows it for two seconds', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    m.handle({ kind: 'nav', delta: 1 }, w, 10_000);
    expect(m.keyBase).toBe(61);
    const v = m.view(w, 10_000);
    expect(v.screens[1].overlay?.text).toBe('C#4 - E5');
    expect(v.screens[0].overlay).toBeNull();
    expect(m.view(w, 10_000 + MASCHINE_OVERLAY_MS).screens[1].overlay).toBeNull();
  });

  it('colours C red, the key bright yellow and the rest light yellow; a held pad is white', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    let leds = m.view(w, 0).leds;
    expect(padLed(leds, 12)).toBe(maschineLedByte(MaschineColour.Red, MaschineLedState.Bright)); // C4
    expect(padLed(leds, 13)).toBe(maschineLedByte(MaschineColour.Yellow, MaschineLedState.Dim)); // C#4
    expect(padLed(leds, 14)).toBe(maschineLedByte(MaschineColour.Yellow, MaschineLedState.Bright)); // D4
    m.handle(hit(14), w, 0);
    leds = m.view(w, 0).leds;
    expect(padLed(leds, 14)).toBe(maschineLedByte(MaschineColour.White, MaschineLedState.Bright));
  });

  it("follows the lane's key: in A minor, A is red and C# is light", () => {
    const w2 = world();
    (w2.lanes as MaschineLaneWorld[])[0] = lane({ keyRoot: 9, keyScale: [0, 2, 3, 5, 7, 8, 10] });
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w2, 0);
    const leds = m.view(w2, 0).leds;
    expect(padLed(leds, 5)).toBe(maschineLedByte(MaschineColour.Red, MaschineLedState.Bright)); // A4 = 69
    expect(padLed(leds, 4)).toBe(maschineLedByte(MaschineColour.Yellow, MaschineLedState.Dim)); // G#4, not in A minor
    expect(padLed(leds, 13)).toBe(maschineLedByte(MaschineColour.Yellow, MaschineLedState.Dim)); // C#4
    expect(padLed(leds, 12)).toBe(maschineLedByte(MaschineColour.Yellow, MaschineLedState.Bright)); // C4
  });

  it('releaseAll lets go of every held pad', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    m.handle(hit(12), w, 0);
    m.handle(hit(13), w, 0);
    expect(m.releaseAll().filter((a) => a.kind === 'note' && !a.on)).toHaveLength(2);
    expect(m.heldPads()).toEqual([]);
  });
});

describe('CHORDS view', () => {
  it('the lower eight pads are the triads I to the octave, the upper eight the sevenths', () => {
    const l = lane();
    expect(chordNotes(l, 60, 12)).toEqual([60, 64, 67]); // I
    expect(chordNotes(l, 60, 13)).toEqual([62, 65, 69]); // ii
    expect(chordNotes(l, 60, 11)).toEqual([72, 76, 79]); // I'
    expect(chordNotes(l, 60, 4)).toEqual([60, 64, 67, 71]); // Imaj7
    expect(chordNotes(l, 60, 3)).toEqual([72, 76, 79, 83]); // I'maj7
    expect(chordNotes(lane({ keyRoot: 9, keyScale: [0, 2, 3, 5, 7, 8, 10] }), 60, 12)).toEqual([69, 72, 76]); // Am
  });

  it('plays the chord and releases all of it', () => {
    const m = new MaschineModes();
    const w = world();
    m.handle(press(MaschineButton.CHORDS), w, 0);
    expect(m.handle(hit(12, 80), w, 0).map((a) => (a.kind === 'note' ? a.midi : null))).toEqual([60, 64, 67]);
    expect(m.handle(lift(12), w, 0)).toHaveLength(3);
  });

  it('on a mono lane it is the keyboard', () => {
    const w = world();
    (w.lanes as MaschineLaneWorld[])[0] = lane({ mono: true });
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHORDS), w, 0);
    expect(m.handle(hit(13), w, 0)).toEqual([{ kind: 'note', lane: 0, midi: 61, velocity: 100, on: true }]);
  });
});

describe('STEP view', () => {
  const w = world();
  (w.lanes as MaschineLaneWorld[])[0] = lane({
    step: { slot: 2, length: 32, notes: [{ step: 1, midi: 60 }, { step: 2, midi: 64 }], playhead: 3 },
  });

  it('a pad toggles the note at its step, top left first; LEFT and RIGHT page the steps', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.STEP), w, 0);
    expect(m.handle(hit(5), w, 0)).toEqual([{ kind: 'toggleStep', lane: 0, slot: 2, step: 5, midi: 60 }]);
    m.handle(press(MaschineButton.RIGHT), w, 0);
    expect(m.handle(hit(0), w, 1000)).toEqual([{ kind: 'toggleStep', lane: 0, slot: 2, step: 16, midi: 60 }]);
    m.handle(press(MaschineButton.RIGHT), w, 0);
    expect(m.stepPage).toBe(1);
  });

  it('a turn changes the note STEP writes', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.STEP), w, 0);
    m.handle({ kind: 'nav', delta: 4 }, w, 0);
    expect(m.view(w, 0).screens[1].overlay?.text).toBe('Note E4');
    expect(m.handle(hit(5), w, 0)).toEqual([{ kind: 'toggleStep', lane: 0, slot: 2, step: 5, midi: 64 }]);
  });

  it('lights the playhead white, this note bright, other notes dim, empty steps grey', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.STEP), w, 0);
    const leds = m.view(w, 0).leds;
    const c = nearestMaschineColour('#ff7a10');
    expect(padLed(leds, 3)).toBe(maschineLedByte(MaschineColour.White, MaschineLedState.Bright));
    expect(padLed(leds, 1)).toBe(maschineLedByte(c, MaschineLedState.Bright));
    expect(padLed(leds, 2)).toBe(maschineLedByte(c, MaschineLedState.Dim));
    expect(padLed(leds, 0)).toBe(maschineLedByte(MaschineColour.Grey, MaschineLedState.Dim));
  });

  it('a lane with no clip does nothing', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.STEP), world(), 0);
    expect(m.handle(hit(0), world(), 0)).toEqual([]);
  });
});

describe('video mode', () => {
  const looks = new Array(16).fill(false);
  looks[0] = true;
  looks[6] = true;
  const w = world({
    looks,
    lookPlaying: 6,
    videoModules: [mod('out', 2, true), mod('acidwarp', 12, true), mod('qbrt', 4, true)],
  });

  it('shows the main output on the left and its controls in two rows on the right', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHANNEL), w, 0);
    const v = m.view(w, 0);
    expect([v.screens[0].mode, v.screens[0].sourceId]).toEqual([MaschineScreenMode.Picture, 'out']);
    expect(v.screens[1].mode).toBe(MaschineScreenMode.Legends8);
    expect(v.line).toBe('Video · Out');
  });

  it('a turn moves through the video modules one at a time; down pages eight controls', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHANNEL), w, 0);
    m.handle({ kind: 'nav', delta: 1 }, w, 0);
    let v = m.view(w, 0);
    expect(v.screens[0].sourceId).toBe('acidwarp');
    expect(v.knobs.map((k) => k?.paramId)).toEqual(Array.from({ length: 8 }, (_, i) => `acidwarp-p${i}`));
    expect(v.screens[1].title).toBe('ACIDWARP 1/2');
    m.handle(press(MaschineButton.ENCODER_DOWN), w, 0);
    v = m.view(w, 0);
    expect(v.knobs.map((k) => k?.paramId ?? null)).toEqual(['acidwarp-p8', 'acidwarp-p9', 'acidwarp-p10', 'acidwarp-p11', null, null, null, null]);
    m.handle({ kind: 'nav', delta: 5 }, w, 0);
    expect(m.video).toBe(2); // one at a time, clamped at the end
    expect(m.videoPage).toBe(0);
  });

  it('the pads launch saved looks, lit purple; the screen buttons do nothing', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHANNEL), w, 0);
    expect(m.handle(hit(0), w, 0)).toEqual([{ kind: 'launchLook', slot: 0, immediate: false }]);
    expect(m.handle(hit(1), w, 1000)).toEqual([]);
    const leds = m.view(w, 0).leds;
    expect(padLed(leds, 0)).toBe(maschineLedByte(MaschineColour.Purple, MaschineLedState.Dim));
    expect(padLed(leds, 6)).toBe(maschineLedByte(MaschineColour.Purple, MaschineLedState.BrightFlash));
    expect(padLed(leds, 1)).toBe(0);
    m.handle(press(MaschineButton.BUTTON_4), w, 0);
    expect(m.lane).toBe(0);
    expect(leds[MaschineLed.BUTTON_1]).toBe(0);
  });
});

describe('scene mode', () => {
  const scenes = new Array(16).fill(false);
  scenes[0] = true;
  scenes[3] = true;
  const w = world({ scenes, scenePlaying: 0, sceneQueued: 3 });
  (w.lanes as MaschineLaneWorld[])[1] = lane({ modules: [mod('bass', 4)] });

  it('a lit pad queues its scene; an unlit pad stops every lane at its end', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHANNEL), w, 0);
    m.handle(press(MaschineButton.CHANNEL), w, 0);
    expect(m.mode).toBe('scene');
    expect(m.handle(hit(3), w, 0)).toEqual([{ kind: 'launchScene', slot: 3, immediate: false }]);
    expect(m.handle(hit(7), w, 1000)).toEqual([{ kind: 'stopAll' }]);
  });

  it('lights defined scenes green; keeps the play-mode lane screens; the lane buttons still work', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHANNEL), w, 0);
    m.handle(press(MaschineButton.CHANNEL), w, 0);
    m.handle(press(MaschineButton.BUTTON_2), w, 0);
    const v = m.view(w, 0);
    expect(v.screens[0].title).toBe('BASS');
    expect(v.knobs[0]).toEqual({ moduleId: 'bass', paramId: 'bass-p0' });
    expect(padLed(v.leds, 0)).toBe(maschineLedByte(MaschineColour.Green, MaschineLedState.BrightFlash));
    expect(padLed(v.leds, 3)).toBe(maschineLedByte(MaschineColour.Green, MaschineLedState.DimFlash));
    expect(padLed(v.leds, 1)).toBe(0);
  });
});

describe('SCENES on A-H: scenes 1-8 in every mode (owner, 2026-12-23)', () => {
  const scenes = new Array(16).fill(false);
  scenes[0] = true;
  scenes[2] = true;
  const w = world({ scenes, scenePlaying: 0, sceneQueued: 2 });
  const A_TO_H = [
    MaschineButton.A, MaschineButton.B, MaschineButton.C, MaschineButton.D,
    MaschineButton.E, MaschineButton.F, MaschineButton.G, MaschineButton.H,
  ];
  const LEDS = [MaschineLed.A, MaschineLed.B, MaschineLed.C, MaschineLed.D, MaschineLed.E, MaschineLed.F, MaschineLed.G, MaschineLed.H];

  it('A-H launch scenes 1-8 in play, video, scene, record and step views alike', () => {
    const m = new MaschineModes();
    const at = (t: number) => m.handle(press(MaschineButton.C), w, t);
    expect(at(0)).toEqual([{ kind: 'launchScene', slot: 2, immediate: false }]);
    m.handle(press(MaschineButton.STEP), w, 1000);
    expect(at(2000)).toEqual([{ kind: 'launchScene', slot: 2, immediate: false }]);
    m.handle(press(MaschineButton.CHANNEL), w, 3000);
    expect(m.mode).toBe('video');
    expect(at(4000)).toEqual([{ kind: 'launchScene', slot: 2, immediate: false }]);
    m.handle(press(MaschineButton.CHANNEL), w, 5000);
    expect(m.mode).toBe('scene');
    expect(at(6000)).toEqual([{ kind: 'launchScene', slot: 2, immediate: false }]);
    expect(m.handle(press(MaschineButton.A), w, 7000)).toEqual([{ kind: 'launchScene', slot: 0, immediate: false }]);
    // nothing else moved: still scene mode, lane 1
    expect([m.mode, m.lane]).toEqual(['scene', 0]);
  });

  it('A is scene 1 and H is scene 8', () => {
    const all = world({ scenes: new Array(16).fill(true) });
    A_TO_H.forEach((b, i) => {
      expect(new MaschineModes().handle(press(b), all, 0)).toEqual([{ kind: 'launchScene', slot: i, immediate: false }]);
    });
  });

  it('a double tap launches now; an empty scene stops every lane at its end, as the scene pads do', () => {
    const m = new MaschineModes();
    expect(m.handle(press(MaschineButton.A), w, 0)).toEqual([{ kind: 'launchScene', slot: 0, immediate: false }]);
    expect(m.handle(press(MaschineButton.A), w, MASCHINE_DOUBLE_TAP_MS)).toEqual([{ kind: 'launchScene', slot: 0, immediate: true }]);
    expect(m.handle(press(MaschineButton.A), w, 5000)).toEqual([{ kind: 'launchScene', slot: 0, immediate: false }]);
    expect(m.handle(press(MaschineButton.C), w, 5000 + 10)).toEqual([{ kind: 'launchScene', slot: 2, immediate: false }]);
    expect(m.handle(press(MaschineButton.H), w, 9000)).toEqual([{ kind: 'stopAll' }]);
  });

  it('a pad tap and an A-H tap are not one double tap', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHANNEL), w, 0);
    m.handle(press(MaschineButton.CHANNEL), w, 0);
    expect(m.handle(hit(0), w, 1000)).toEqual([{ kind: 'launchScene', slot: 0, immediate: false }]);
    expect(m.handle(press(MaschineButton.A), w, 1010)).toEqual([{ kind: 'launchScene', slot: 0, immediate: false }]);
  });

  it('A-H light green like the scene pads, in every mode: playing flashes bright, queued flashes dim, empty is off', () => {
    const m = new MaschineModes();
    for (const step of [() => {}, () => m.handle(press(MaschineButton.CHANNEL), w, 0), () => m.handle(press(MaschineButton.CHANNEL), w, 0)]) {
      step();
      const leds = m.view(w, 0).leds;
      expect(leds[LEDS[0]!]).toBe(maschineLedByte(MaschineColour.Green, MaschineLedState.BrightFlash));
      expect(leds[LEDS[2]!]).toBe(maschineLedByte(MaschineColour.Green, MaschineLedState.DimFlash));
      for (const i of [1, 3, 4, 5, 6, 7]) expect(leds[LEDS[i]!]).toBe(0);
    }
    expect(m.mode).toBe('scene');
    const still = world({ scenes });
    expect(m.view(still, 0).leds[LEDS[0]!]).toBe(maschineLedByte(MaschineColour.Green, MaschineLedState.Dim));
  });
});

describe('the transport', () => {
  it('PLAY starts and STOP stops, in any mode', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHANNEL), world(), 0);
    expect(m.handle(press(MaschineButton.PLAY), world({ running: false }), 0)).toEqual([{ kind: 'transport', running: true }]);
    expect(m.handle(press(MaschineButton.PLAY), world({ running: true }), 0)).toEqual([]);
    expect(m.handle(press(MaschineButton.STOP), world({ running: true }), 0)).toEqual([{ kind: 'transport', running: false }]);
    expect(m.view(world({ running: true }), 0).leds[MaschineLed.PLAY]).toBe(maschineLedByte(31, MaschineLedState.Bright));
  });
});

// ── RECORD (owner, 2026-12-23) ──

const release = (id: number): MaschineRxEvent => ({ kind: 'button', id, down: false });
const turn = (slot: number, delta: number): MaschineRxEvent => ({ kind: 'encoder', slot, delta });

function take(over: Partial<MaschineRecordWorld> = {}): MaschineRecordWorld {
  return {
    lane: 0,
    slot: 0,
    phase: 'armed',
    overdub: false,
    step: null,
    length: 16,
    div: 3,
    divLabel: '1',
    divCount: 6,
    root: 48,
    keyLabel: 'C maj',
    sounding: [],
    ...over,
  };
}

/** SHIFT down, `id`, SHIFT up — as the panel sends them. */
function shifted(m: MaschineModes, id: number, w: MaschineWorld, now = 0) {
  const out = [...m.handle(press(MaschineButton.SHIFT), w, now), ...m.handle(press(id), w, now)];
  out.push(...m.handle(release(MaschineButton.SHIFT), w, now));
  return out;
}

describe('RECORD: SHIFT+REC starts a take', () => {
  it('from KEYBOARD it records the lane on the screens, in its first empty slot', () => {
    const w = world();
    (w.lanes as MaschineLaneWorld[])[2] = lane({ clips: ['loaded', 'loaded', ...new Array<ClipPadState>(14).fill('empty')] });
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    m.handle(press(MaschineButton.BUTTON_3), w, 0);
    expect(shifted(m, MaschineButton.REC, w)).toEqual([{ kind: 'recStart', lane: 2, slot: 2 }]);
    expect(m.padView).toBe('keyboard');
  });

  it('from CHORDS the pads stay chords', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHORDS), world(), 0);
    expect(shifted(m, MaschineButton.REC, world())).toEqual([{ kind: 'recStart', lane: 0, slot: 0 }]);
    expect(m.padView).toBe('chord');
  });

  it('REC alone does nothing', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), world(), 0);
    expect(m.handle(press(MaschineButton.REC), world(), 0)).toEqual([]);
  });

  for (const [name, setup] of [
    ['PAD', (m: MaschineModes, w: MaschineWorld) => m.handle(press(MaschineButton.PAD_MODE), w, 0)],
    ['STEP', (m: MaschineModes, w: MaschineWorld) => m.handle(press(MaschineButton.STEP), w, 0)],
    ['video', (m: MaschineModes, w: MaschineWorld) => m.handle(press(MaschineButton.CHANNEL), w, 0)],
  ] as const) {
    it(`from ${name} the left screen says "Select a lane" and a lane button picks it`, () => {
      const w = world();
      const m = new MaschineModes();
      setup(m, w);
      expect(shifted(m, MaschineButton.REC, w)).toEqual([]);
      expect(m.picking).toBe(true);
      const v = m.view(w, 60_000); // not a timed overlay: still there a minute later
      expect(v.screens[0].overlay).toEqual({ text: 'Select a lane', colorHex: MASCHINE_RECORD_HEX });
      expect(v.line).toBe('Record · Select a lane');
      // every lane button flashes; the REC light flashes
      expect(v.leds[MaschineLed.BUTTON_1 + 4] & 3).toBe(MaschineLedState.DimFlash);
      expect(v.leds[MaschineLed.REC] & 3).toBe(MaschineLedState.DimFlash);
      expect(m.handle(press(MaschineButton.BUTTON_5), w, 0)).toEqual([{ kind: 'recStart', lane: 4, slot: 0 }]);
      expect(m.picking).toBe(false);
      expect([m.mode, m.padView, m.lane]).toEqual(['play', 'keyboard', 4]);
    });
  }

  it('SHIFT+REC again while choosing gives up', () => {
    const m = new MaschineModes();
    shifted(m, MaschineButton.REC, world());
    expect(m.picking).toBe(true);
    expect(shifted(m, MaschineButton.REC, world())).toEqual([]);
    expect(m.picking).toBe(false);
  });

  it('a lane with no empty slot says so and starts nothing', () => {
    const w = world();
    (w.lanes as MaschineLaneWorld[])[0] = lane({ clips: new Array<ClipPadState>(16).fill('loaded') });
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    expect(shifted(m, MaschineButton.REC, w)).toEqual([]);
    expect(m.view(w, 0).screens[0].overlay?.text).toBe('Lane is full');
  });
});

describe('RECORD: during a take', () => {
  const w = world({ record: take({ phase: 'recording', step: 4 }) });

  it('the right screen shows where the take is and Division, Length, Key, x2 on knobs 5-8', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    const v = m.view(w, 0);
    expect(v.screens[1].title).toBe('REC 5/16');
    expect(v.screens[1].accentHex).toBe(MASCHINE_RECORD_HEX);
    expect(v.fixed?.slice(4).map((f) => [f?.label, f?.text])).toEqual([
      ['Division', '1'],
      ['Length', '16 steps'],
      ['Key', 'C maj'],
      ['x2', '/2 <  > x2'],
    ]);
    expect(v.knobs.slice(4)).toEqual([null, null, null, null]);
    expect(v.line).toBe('Play · Keyboard · Lane 1 · Rec');
    expect(v.leds[MaschineLed.REC]).toBe(maschineLedByte(MaschineColour.White, MaschineLedState.Bright));
    expect(m.view(world({ record: take() }), 0).screens[1].title).toBe('ARMED - PLAY A NOTE');
    expect(m.view(world({ record: take({ phase: 'overdubbing', step: 0 }) }), 0).screens[1].title).toBe('OVERDUB 1/16');
  });

  it('knobs 5-8 change the take; x2 doubles to the right and halves to the left (owner, 2026-12-23)', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    expect(m.handle(turn(4, -1), w, 0)).toEqual([{ kind: 'recSetting', setting: 'div', delta: -1 }]);
    expect(m.handle(turn(5, 2), w, 0)).toEqual([{ kind: 'recSetting', setting: 'length', delta: 2 }]);
    expect(m.handle(turn(6, 1), w, 0)).toEqual([{ kind: 'recSetting', setting: 'key', delta: 1 }]);
    expect(m.handle(turn(7, 1), w, 0)).toEqual([{ kind: 'recSetting', setting: 'double', delta: 1 }]);
    expect(m.handle(turn(7, -1), w, 0)).toEqual([{ kind: 'recSetting', setting: 'halve', delta: -1 }]);
  });

  it('a SHIFT tap switches overdub; SHIFT held with another button is not a tap', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    expect(m.handle(press(MaschineButton.SHIFT), w, 0)).toEqual([]);
    expect(m.view(w, 0).leds[MaschineLed.SHIFT] & 3).toBe(MaschineLedState.Bright);
    expect(m.handle(release(MaschineButton.SHIFT), w, 0)).toEqual([{ kind: 'recOverdub' }]);
    expect(m.view(w, 0).screens[1].overlay?.text).toBe('Overdub on');
    m.handle(press(MaschineButton.SHIFT), w, 0);
    m.handle(hit(12), w, 0);
    expect(m.handle(release(MaschineButton.SHIFT), w, 0)).toEqual([]);
    // and with no take, a tap does nothing
    m.handle(press(MaschineButton.SHIFT), world(), 0);
    expect(m.handle(release(MaschineButton.SHIFT), world(), 0)).toEqual([]);
  });

  it('SHIFT+REC ends the take', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    expect(shifted(m, MaschineButton.REC, w)).toEqual([{ kind: 'recStop' }]);
  });

  it('the keys the clip plays right now light white', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    const lit = m.view(world({ record: take({ phase: 'recording', step: 4, sounding: [64] }) }), 0).leds;
    expect(padLed(lit, 8)).toBe(maschineLedByte(MaschineColour.White, MaschineLedState.Bright)); // E4
    expect(padLed(lit, 12)).toBe(maschineLedByte(MaschineColour.Red, MaschineLedState.Bright)); // C4, the root
  });
});

describe('STEP: hold a step to set its chance and how often it plays', () => {
  const w = world();
  (w.lanes as MaschineLaneWorld[])[0] = lane({
    step: {
      slot: 2,
      length: 16,
      notes: [
        { step: 1, midi: 60, chance: 0.5, ownChance: true, every: 1 },
        { step: 2, midi: 60, chance: 0.75, ownChance: false, every: 1 },
        { step: 3, midi: 60, chance: 1, every: 3 },
        { step: 4, midi: 60 },
      ],
      playhead: null,
    },
  });

  it('holding a step shows STEP n and its note, with Chance and Every on knobs 5 and 6', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.STEP), w, 0);
    expect(m.handle(hit(1), w, 0)).toEqual([]); // it has the note: nothing yet
    const v = m.view(w, 0);
    expect(v.screens[1].title).toBe('STEP 2 C4');
    expect(v.fixed?.[4]).toMatchObject({ label: 'Chance', text: '50%' });
    expect(v.fixed?.[5]).toMatchObject({ label: 'Every', text: 'every loop' });
    expect(padLed(v.leds, 1)).toBe(maschineLedByte(MaschineColour.White, MaschineLedState.BrightFlash));
    expect(m.handle(turn(4, -2), w, 0)).toEqual([
      { kind: 'stepSetting', lane: 0, slot: 2, steps: [1], midi: 60, setting: 'chance', delta: -2 },
    ]);
    expect(m.handle(turn(5, 1), w, 0)).toEqual([
      { kind: 'stepSetting', lane: 0, slot: 2, steps: [1], midi: 60, setting: 'every', delta: 1 },
    ]);
    // edited, so letting go keeps the note
    expect(m.handle(lift(1), w, 0)).toEqual([]);
    expect(m.view(w, 0).fixed?.[4]).toBeNull();
  });

  it('a held step without an edit comes off when let go; an empty step takes the note at once', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.STEP), w, 0);
    m.handle(hit(4), w, 0);
    expect(m.handle(lift(4), w, 0)).toEqual([{ kind: 'toggleStep', lane: 0, slot: 2, step: 4, midi: 60 }]);
    expect(m.handle(hit(9), w, 1000)).toEqual([{ kind: 'toggleStep', lane: 0, slot: 2, step: 9, midi: 60 }]);
    expect(m.handle(lift(9), w, 1000)).toEqual([]);
  });

  it('two held steps are edited together', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.STEP), w, 0);
    m.handle(hit(2), w, 0);
    m.handle(hit(1), w, 0);
    expect(m.view(w, 0).screens[1].title).toBe('2 STEPS C4');
    expect(m.handle(turn(4, 1), w, 0)).toEqual([
      { kind: 'stepSetting', lane: 0, slot: 2, steps: [1, 2], midi: 60, setting: 'chance', delta: 1 },
    ]);
  });

  it('the clip-chance orange is never the lane colour: deep orange on a light orange or amber lane', () => {
    const clipChance = { step: 0, midi: 60, chance: 0.5, ownChance: false };
    for (let c = 1; c <= 16; c++) expect(stepNoteColour(clipChance, c), `lane colour ${c}`).not.toBe(c);
    expect(stepNoteColour(clipChance, MaschineColour.Orange)).toBe(MaschineColour.DeepOrange);
    expect(stepNoteColour(clipChance, MaschineColour.Amber)).toBe(MaschineColour.DeepOrange);
    expect(stepNoteColour(clipChance, MaschineColour.DeepOrange)).toBe(MaschineColour.Orange);
    expect(stepNoteColour(clipChance, MaschineColour.Green)).toBe(MaschineColour.Orange);
  });

  it('colours a step: purple for its own chance, orange for the clip chance, red when it skips loops', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.STEP), w, 0);
    const leds = m.view(w, 0).leds;
    expect(padLed(leds, 1)).toBe(maschineLedByte(MaschineColour.Purple, MaschineLedState.Bright));
    expect(padLed(leds, 2)).toBe(maschineLedByte(MaschineColour.Orange, MaschineLedState.Bright));
    expect(padLed(leds, 3)).toBe(maschineLedByte(MaschineColour.Red, MaschineLedState.Bright));
    expect(padLed(leds, 4)).toBe(maschineLedByte(nearestMaschineColour('#ff7a10'), MaschineLedState.Bright));
    // the lane here is #ff7a10, deep orange: the clip chance is light orange
    expect(nearestMaschineColour('#ff7a10')).toBe(MaschineColour.DeepOrange);
    expect(everyText(1)).toBe('every loop');
    expect(everyText(2)).toBe('every 2nd');
    expect(everyText(3)).toBe('every 3rd');
    expect(everyText(8)).toBe('every 8th');
  });
});

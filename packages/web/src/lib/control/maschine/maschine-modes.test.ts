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
  chordNotes,
  keyboardNote,
  maschineNoteName,
  type MaschineLaneWorld,
  type MaschineModuleView,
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

// The Maschine+ modes, one owner ruling at a time (docs/maschine-modes.md).
import { describe, expect, it } from 'vitest';
import { defaultLaneColorHex, type ClipPadState } from '$lib/audio/modules/clip-types';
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
  MASCHINE_AUDITION_MS,
  MASCHINE_AUDITION_VELOCITY,
  MASCHINE_FIXED_VELOCITY,
  MASCHINE_HELP_TAP_MS,
  MASCHINE_REPEAT_RATES,
  MASCHINE_SHIFT_PADS,
  MASCHINE_TAP_RESET_MS,
  recordColour,
  risingIndex,
  MASCHINE_CONFIRM_MS,
  MASCHINE_DOUBLE_TAP_MS,
  MASCHINE_OVERLAY_MS,
  MaschineColour,
  MaschineModes,
  MASCHINE_RECORD_HEX,
  chordNotes,
  everyColour,
  everyText,
  ownChanceColour,
  keyInColour,
  keyRootColour,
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
    expect(v.screens.map((s) => s.title)).toEqual(['LANE 1 VCO', 'LANE 1 FILTER']);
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
    expect(m.view(w, 0).screens.map((s) => s.title)).toEqual(['LANE 1 FILTER', 'LANE 1 REVERB']);
    m.handle(press(MaschineButton.ENCODER_RIGHT), w, 0);
    expect(m.view(w, 0).screens.map((s) => s.title)).toEqual(['LANE 1 FILTER', 'LANE 1 REVERB']);
    m.handle(press(MaschineButton.ENCODER_LEFT), w, 0);
    expect(m.view(w, 0).screens.map((s) => s.title)).toEqual(['LANE 1 VCO', 'LANE 1 FILTER']);
  });

  it('a screen button picks its lane and starts at the bottom of the stack', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.ENCODER_RIGHT), w, 0);
    m.handle(press(MaschineButton.BUTTON_3), w, 0);
    expect(m.lane).toBe(2);
    const v = m.view(w, 0);
    expect(v.screens.map((s) => s.title)).toEqual(['LANE 3 DRUMS', 'LANE 3']);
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

  it('an unlit pad stops the lane at the end of its clip, and so does the playing pad (owner, 2026-12-26)', () => {
    const m = new MaschineModes();
    expect(m.handle(hit(9), w, 0)).toEqual([{ kind: 'queueLane', lane: 0, slot: 'stop', immediate: false }]);
    expect(m.handle(hit(0), w, 5000)).toEqual([{ kind: 'queueLane', lane: 0, slot: 'stop', immediate: false }]);
    // with all sixteen pads holding clips there is no dark pad to hit
    const full = world();
    (full.lanes as MaschineLaneWorld[])[0] = lane({ clips: ['playing', ...new Array<ClipPadState>(15).fill('loaded')], playing: 0 });
    expect(new MaschineModes().handle(hit(0), full, 0)).toEqual([{ kind: 'queueLane', lane: 0, slot: 'stop', immediate: false }]);
  });

  it('a double tap on the playing pad still launches it now; a later tap takes a waiting stop back', () => {
    const m = new MaschineModes();
    m.handle(hit(0), w, 0);
    const stopping = world();
    (stopping.lanes as MaschineLaneWorld[])[0] = lane({ clips: ['queued', ...new Array<ClipPadState>(15).fill('empty')], playing: 0, queued: 'stop' });
    expect(m.handle(hit(0), stopping, 100)).toEqual([{ kind: 'queueLane', lane: 0, slot: 0, immediate: true }]);
    expect(new MaschineModes().handle(hit(0), stopping, 5000)).toEqual([{ kind: 'queueLane', lane: 0, slot: 0, immediate: false }]);
  });

  it('lights only pads with clips, in the lane colour; playing is steady bright, waiting flashes (review, 2026-12-24)', () => {
    const leds = new MaschineModes().view(w, 0).leds;
    const c = nearestMaschineColour('#ff7a10');
    expect(padLed(leds, 0)).toBe(maschineLedByte(c, MaschineLedState.Bright));
    expect(padLed(leds, 4)).toBe(maschineLedByte(c, MaschineLedState.Dim));
    expect(padLed(leds, 5)).toBe(maschineLedByte(c, MaschineLedState.BrightFlash));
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

  it('colours the root cyan, the key green and the rest dim grey, as the Launchpad and the Push do; a held pad is white (owner, 2026-12-26)', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    let leds = m.view(w, 0).leds;
    expect(padLed(leds, 12)).toBe(maschineLedByte(MaschineColour.Cyan, MaschineLedState.Bright)); // C4
    expect(padLed(leds, 13)).toBe(maschineLedByte(MaschineColour.Grey, MaschineLedState.Dim)); // C#4
    expect(padLed(leds, 14)).toBe(maschineLedByte(MaschineColour.Green, MaschineLedState.Bright)); // D4
    m.handle(hit(14), w, 0);
    leds = m.view(w, 0).leds;
    expect(padLed(leds, 14)).toBe(maschineLedByte(MaschineColour.White, MaschineLedState.Bright));
  });

  it("follows the lane's key: in A minor, A is cyan and C# is grey", () => {
    const w2 = world();
    (w2.lanes as MaschineLaneWorld[])[0] = lane({ keyRoot: 9, keyScale: [0, 2, 3, 5, 7, 8, 10] });
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w2, 0);
    const leds = m.view(w2, 0).leds;
    expect(padLed(leds, 5)).toBe(maschineLedByte(MaschineColour.Cyan, MaschineLedState.Bright)); // A4 = 69
    expect(padLed(leds, 4)).toBe(maschineLedByte(MaschineColour.Grey, MaschineLedState.Dim)); // G#4, not in A minor
    expect(padLed(leds, 13)).toBe(maschineLedByte(MaschineColour.Grey, MaschineLedState.Dim)); // C#4
    expect(padLed(leds, 12)).toBe(maschineLedByte(MaschineColour.Green, MaschineLedState.Bright)); // C4
  });

  it('no key takes the lane’s own colour: light blue roots on a cyan lane, lime keys on a green one', () => {
    for (let c = 1; c <= 16; c++) {
      expect(keyRootColour(c), `lane colour ${c}`).not.toBe(c);
      expect(keyInColour(c), `lane colour ${c}`).not.toBe(c);
      expect(keyInColour(c), `lane colour ${c}`).not.toBe(keyRootColour(c));
    }
    expect(keyRootColour(MaschineColour.Cyan)).toBe(MaschineColour.LightBlue);
    // the app's default lane 4 is green; its lane 5 is light blue on the pads
    expect(keyInColour(nearestMaschineColour(defaultLaneColorHex(3)))).toBe(MaschineColour.Lime);
    expect(nearestMaschineColour(defaultLaneColorHex(4))).toBe(MaschineColour.LightBlue);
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

  it('lights the tonic chords cyan, the other triads green and the sevenths dim green', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHORDS), world(), 0);
    const leds = m.view(world(), 0).leds;
    const { Bright, Dim } = MaschineLedState;
    // rising from the bottom left: I ii … vii I, then the same as sevenths
    const row = (from: number) => [0, 1, 7].map((k) => padLed(leds, [...Array(16).keys()].find((p) => risingIndex(p) === from + k)!));
    expect(row(0)).toEqual([maschineLedByte(MaschineColour.Cyan, Bright), maschineLedByte(MaschineColour.Green, Bright), maschineLedByte(MaschineColour.Cyan, Bright)]);
    expect(row(8)).toEqual([maschineLedByte(MaschineColour.Cyan, Bright), maschineLedByte(MaschineColour.Green, Dim), maschineLedByte(MaschineColour.Cyan, Bright)]);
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

  it('lights the playhead white, this note bright, another note grey and bright, empty steps grey and dim', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.STEP), w, 0);
    const leds = m.view(w, 0).leds;
    const c = nearestMaschineColour('#ff7a10');
    expect(padLed(leds, 3)).toBe(maschineLedByte(MaschineColour.White, MaschineLedState.Bright));
    expect(padLed(leds, 1)).toBe(maschineLedByte(c, MaschineLedState.Bright));
    expect(padLed(leds, 2)).toBe(maschineLedByte(MaschineColour.Grey, MaschineLedState.Bright));
    expect(padLed(leds, 0)).toBe(maschineLedByte(MaschineColour.Grey, MaschineLedState.Dim));
  });

  it('a turn plays the note it picks, briefly, so it can be heard; the tick lets it go', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.STEP), w, 0);
    expect(m.handle({ kind: 'nav', delta: 2 }, w, 0)).toEqual([{ kind: 'note', lane: 0, midi: 62, velocity: MASCHINE_AUDITION_VELOCITY, on: true }]);
    expect(m.timed).toBe(true);
    // a second turn first lets the last note go
    expect(m.handle({ kind: 'nav', delta: 1 }, w, 10)).toEqual([
      { kind: 'note', lane: 0, midi: 62, velocity: 0, on: false },
      { kind: 'note', lane: 0, midi: 63, velocity: MASCHINE_AUDITION_VELOCITY, on: true },
    ]);
    expect(m.tick(w, 10 + MASCHINE_AUDITION_MS - 1)).toEqual([]);
    expect(m.tick(w, 10 + MASCHINE_AUDITION_MS)).toEqual([{ kind: 'note', lane: 0, midi: 63, velocity: 0, on: false }]);
    expect(m.timed).toBe(false);
    // during a take every note is recorded: the turn stays quiet
    expect(m.handle({ kind: 'nav', delta: 1 }, world({ record: take(), lanes: w.lanes }), 1000)).toEqual([]);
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

  it('the pads launch saved looks, lit purple: the look on now bright', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHANNEL), w, 0);
    expect(m.handle(hit(0), w, 0)).toEqual([{ kind: 'launchLook', slot: 0, immediate: false }]);
    expect(m.handle(hit(1), w, 1000)).toEqual([]);
    const leds = m.view(w, 0).leds;
    expect(padLed(leds, 0)).toBe(maschineLedByte(MaschineColour.Purple, MaschineLedState.Dim));
    expect(padLed(leds, 6)).toBe(maschineLedByte(MaschineColour.Purple, MaschineLedState.Bright));
    expect(padLed(leds, 1)).toBe(0);
  });

  it('the eight buttons above the screens pick video modules 1-8, lit where there is one (review, 2026-12-24)', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHANNEL), w, 0);
    const leds = m.view(w, 0).leds;
    expect(leds[MaschineLed.BUTTON_1] & 3).toBe(MaschineLedState.Bright);
    expect(leds[MaschineLed.BUTTON_2] & 3).toBe(MaschineLedState.Dim);
    expect(leds[MaschineLed.BUTTON_4]).toBe(0);
    m.handle(press(MaschineButton.BUTTON_3), w, 0);
    expect(m.video).toBe(2);
    expect(m.view(w, 0).screens[0].title).toBe('QBRT');
    m.handle(press(MaschineButton.BUTTON_4), w, 0); // no fourth module
    expect([m.video, m.lane]).toEqual([2, 0]);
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
    expect(v.screens[0].title).toBe('SCENES LANE 2 BASS');
    expect(v.knobs[0]).toEqual({ moduleId: 'bass', paramId: 'bass-p0' });
    expect(padLed(v.leds, 0)).toBe(maschineLedByte(MaschineColour.Green, MaschineLedState.Bright));
    expect(padLed(v.leds, 3)).toBe(maschineLedByte(MaschineColour.Green, MaschineLedState.BrightFlash));
    expect(padLed(v.leds, 1)).toBe(0);
  });
});

describe('LOCK: the stage lock (owner, 2026-12-26)', () => {
  const clips: ClipPadState[] = ['loaded', 'playing', ...new Array<ClipPadState>(14).fill('empty')];
  const w = (over: Partial<MaschineWorld> = {}, first: Partial<MaschineLaneWorld> = {}) =>
    world({
      running: true, bpm: 120, canUndo: true, canRedo: true, canPaste: true,
      scenes: [true, ...new Array(15).fill(false)],
      lanes: Array.from({ length: 8 }, (_, i) =>
        lane(i === 0 ? { clips, playing: 1, modules: [mod('vco', 8)], step: { slot: 1, length: 16, notes: [{ step: 0, midi: 60 }], playhead: null }, ...first } : {})),
      ...over,
    });
  const locked = (view: number, at = w()) => {
    const m = new MaschineModes();
    m.handle(press(view), at, 0);
    m.handle(press(MaschineButton.LOCK), at, 0);
    return m;
  };
  const chord = (m: MaschineModes, held: number | null, ev: MaschineRxEvent, at = w(), t = 60_000) => {
    if (held !== null) m.handle(press(held), at, t);
    const out = m.handle(ev, at, t);
    const said = m.view(at, t).screens[0].overlay?.text ?? m.view(at, t).screens[1].overlay?.text;
    if (held !== null) m.handle(release(held), at, t);
    return { out, said };
  };
  const { SHIFT, SELECT, DUPLICATE, SCENE, PATTERN, TEMPO, MUTE, SOLO, PAD_MODE, KEYBOARD, STEP, CHANNEL } = MaschineButton;
  const shiftPads = [...Array(16).keys()].filter((p) => risingIndex(p) < 12);

  it('nothing that stops the music, changes the tempo or edits a clip gets through; the screen says "Locked"', () => {
    const tries: Array<[string, number, number | null, MaschineRxEvent]> = [
      ...(['REC', 'TAP', 'STOP', 'RESTART', 'PLAY'] as const).map((b): [string, number, null, MaschineRxEvent] => [b, PAD_MODE, null, press(MaschineButton[b])]),
      ['SHIFT+REC', PAD_MODE, SHIFT, press(MaschineButton.REC)],
      ['SHIFT+STOP in STEP', STEP, SHIFT, press(MaschineButton.STOP)],
      ['TEMPO+turn', PAD_MODE, TEMPO, { kind: 'nav', delta: 1 }],
      ...shiftPads.map((p): [string, number, number, MaschineRxEvent] => [`SHIFT+pad ${risingIndex(p) + 1}`, PAD_MODE, SHIFT, hit(p)]),
      ['DUPLICATE+pad', PAD_MODE, DUPLICATE, hit(0)],
      ['SCENE+pad', PAD_MODE, SCENE, hit(0)],
      ['PATTERN+pad', PAD_MODE, PATTERN, hit(5)],
      ['SELECT+dark pad', PAD_MODE, SELECT, hit(5)],
      ['a step', STEP, null, hit(2)],
      ['a dark pad', PAD_MODE, null, hit(5)],
      ['the playing pad', PAD_MODE, null, hit(1)],
    ];
    for (const [name, view, held, ev] of tries) {
      expect(chord(locked(view), held, ev), name).toEqual({ out: [], said: 'Locked' });
    }
    // the negative control: unlocked, each of them acts (or asks, or counts)
    const quiet = ['TAP', 'DUPLICATE+pad', 'SHIFT+STOP in STEP', 'SHIFT+pad 3', 'SHIFT+pad 4', 'SHIFT+pad 5', 'SHIFT+pad 6'];
    for (const [name, view, held, ev] of tries.filter(([n]) => !quiet.includes(n))) {
      const m = new MaschineModes();
      m.handle(press(view), w(), 0);
      expect(chord(m, held, ev).out.length, `${name}, unlocked`).toBeGreaterThan(0);
    }
  });

  it('a dark scene pad does not stop everything, and three taps set no tempo', () => {
    const m = locked(CHANNEL);
    m.handle(press(CHANNEL), w(), 0);
    expect(chord(m, null, hit(9))).toEqual({ out: [], said: 'Locked' });
    for (const t of [0, 500, 1000]) expect(m.handle(press(MaschineButton.TAP), w(), 70_000 + t)).toEqual([]);
  });

  it('launching, playing, knobs, lanes, modes, MUTE, SOLO and help go on', () => {
    expect(chord(locked(PAD_MODE), null, hit(0)).out).toEqual([{ kind: 'queueLane', lane: 0, slot: 0, immediate: false }]);
    // a double tap on the playing pad still launches it now
    const twice = locked(PAD_MODE);
    twice.handle(hit(1), w(), 0);
    expect(twice.handle(hit(1), w(), 100)).toEqual([{ kind: 'queueLane', lane: 0, slot: 1, immediate: true }]);
    expect(chord(locked(PAD_MODE), null, press(MaschineButton.A)).out).toEqual([{ kind: 'launchScene', slot: 0, immediate: false }]);
    expect(chord(locked(KEYBOARD), null, hit(12)).out).toEqual([{ kind: 'note', lane: 0, midi: 60, velocity: 100, on: true }]);
    expect(chord(locked(PAD_MODE), null, { kind: 'encoder', slot: 0, delta: 1 }).out).toHaveLength(1);
    expect(chord(locked(PAD_MODE), MUTE, press(MaschineButton.BUTTON_2)).out).toEqual([{ kind: 'muteLane', lane: 1 }]);
    expect(chord(locked(PAD_MODE), SOLO, press(MaschineButton.BUTTON_2)).out).toHaveLength(1);
    const m = locked(PAD_MODE);
    m.handle(press(MaschineButton.BUTTON_3), w(), 0);
    expect(m.lane).toBe(2);
    m.handle(press(CHANNEL), w(), 0);
    expect(m.mode).toBe('video');
    // a stopped clock can be started
    expect(chord(locked(PAD_MODE), null, press(MaschineButton.PLAY), w({ running: false })).out).toEqual([{ kind: 'transport', running: true }]);
    // the keys still move with SHIFT+pad 13-16, and a clip's steps can be looked at
    const k = locked(KEYBOARD);
    chord(k, SHIFT, hit([...Array(16).keys()].find((p) => risingIndex(p) === 15)!));
    expect(k.keyBase).toBe(72);
    const s = locked(PAD_MODE);
    expect(chord(s, SELECT, hit(0)).out).toEqual([]);
    expect(s.padView).toBe('step');
  });

  it('LOCK is lit while locked and the app says so; a plain LOCK does not unlock, SHIFT + LOCK does', () => {
    const m = new MaschineModes();
    const led = () => m.view(w(), 60_000).leds[MaschineLed.LOCK];
    expect(led()).toBe(maschineLedByte(MaschineColour.White, MaschineLedState.Dim));
    m.handle(press(MaschineButton.LOCK), w(), 0);
    expect(m.view(w(), 0).screens.map((s) => s.overlay?.text)).toEqual(['Locked', 'SHIFT+LOCK: unlock']);
    expect(led()).toBe(maschineLedByte(MaschineColour.White, MaschineLedState.Bright));
    expect(m.view(w(), 0).line).toBe('Play · Pad · Lane 1 · Locked');
    m.handle(press(MaschineButton.LOCK), w(), 0);
    expect(led()).toBe(maschineLedByte(MaschineColour.White, MaschineLedState.Bright));
    m.handle(press(SHIFT), w(), 0);
    m.handle(press(MaschineButton.LOCK), w(), 0);
    m.handle(release(SHIFT), w(), 0);
    expect(m.view(w(), 0).screens[0].overlay?.text).toBe('Unlocked');
    expect(led()).toBe(maschineLedByte(MaschineColour.White, MaschineLedState.Dim));
    expect(m.handle(press(MaschineButton.STOP), w(), 0)).toEqual([{ kind: 'transport', running: false }]);
  });

  it('a take under way goes on: its knobs, SHIFT tap and lane are locked too', () => {
    const rec = w({ record: take({ phase: 'armed', step: null }) });
    const m = locked(KEYBOARD, rec);
    expect(chord(m, null, { kind: 'encoder', slot: 5, delta: 1 }, rec)).toEqual({ out: [], said: 'Locked' });
    m.handle(press(SHIFT), rec, 70_000);
    expect(m.handle(release(SHIFT), rec, 70_000)).toEqual([]);
    expect(m.handle(press(MaschineButton.BUTTON_3), rec, 70_000)).toEqual([]);
    expect(m.lane).toBe(2);
  });

  it('SHIFT names no clip and warns about nothing, and "Delete clip?" is gone', () => {
    const m = new MaschineModes();
    m.handle(press(STEP), w(), 0);
    m.handle(press(SHIFT), w(), 0);
    m.handle(press(MaschineButton.STOP), w(), 0);
    m.handle(release(SHIFT), w(), 0);
    m.handle(press(MaschineButton.LOCK), w(), 0);
    expect(m.view(w(), 3000).screens[0].overlay).toBeNull();
    m.handle(press(SHIFT), w(), 3000);
    const v = m.view(w(), 3000);
    expect(v.screens[0].overlay).toBeNull();
    expect([...Array(16).keys()].some((p) => padLed(v.leds, p) >> 2 === MaschineColour.Red)).toBe(false);
  });

  it('with the help up, STOP is locked too', () => {
    const m = locked(PAD_MODE);
    m.handle(press(MaschineButton.IDEAS), w(), 0);
    expect(m.handle(press(MaschineButton.STOP), w(), 0)).toEqual([]);
    const left = m.view(w(), 0).screens[0].help!;
    expect(left.lines[left.focus!]?.does).toBe('Locked');
  });
});

describe('scene mode looks like scene mode, and a stop-all says so (owner, 2026-12-26)', () => {
  const scenes = [true, true, ...new Array(14).fill(false)];
  const on = (over: Partial<MaschineLaneWorld> = {}, stopping = false) =>
    world({ scenes, scenePlaying: 0, stopping, lanes: Array.from({ length: 8 }, () => lane({ colorHex: '#26d94d', playing: 0, modules: [mod('vco', 4)], ...over })) });
  const inScenes = (w: MaschineWorld) => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHANNEL), w, 0);
    m.handle(press(MaschineButton.CHANNEL), w, 0);
    return m;
  };

  it('both titles begin SCENES in green, with the lane number', () => {
    const w = on({ colorHex: '#2060ff' });
    const v = inScenes(w).view(w, 0);
    expect(v.screens.map((s) => s.title)).toEqual(['SCENES LANE 1 VCO', 'SCENES LANE 1']);
    expect(v.screens.map((s) => s.accentHex)).toEqual(['#20ff40', '#20ff40']);
  });

  it('a muted lane says MUTED in its titles, in play and scene mode, within what the device prints', () => {
    const w = on({ muted: true, modules: [mod('analog vco with a long name', 4)] });
    const play = new MaschineModes().view(w, 0).screens;
    expect(play.map((s) => s.title)).toEqual(['LANE 1 MUTED ANALOG VCO', 'LANE 1 MUTED']);
    const sc = inScenes(w).view(w, 0).screens;
    expect(sc[0].title).toBe('SCENES LANE 1 MUTED ANAL');
    expect(new MaschineModes().view(on(), 0).screens[0].title).toBe('LANE 1 VCO');
  });

  it('a dark scene pad says "Stop all at loop end", and the playing scene flashes until it happens', () => {
    const m = inScenes(on());
    expect(m.handle(hit(9), on(), 0)).toEqual([{ kind: 'stopAll' }]);
    expect(m.view(on(), 0).screens[0].overlay?.text).toBe('Stop all at loop end');
    const waiting = m.view(on({ queued: 'stop' }, true), 60_000).leds;
    expect(padLed(waiting, 0)).toBe(maschineLedByte(MaschineColour.Green, MaschineLedState.BrightFlash));
    expect(padLed(waiting, 1)).toBe(maschineLedByte(MaschineColour.Green, MaschineLedState.Dim));
    // with nothing playing there is no loop end to wait for
    const idle = world({ scenes });
    const q = inScenes(idle);
    q.handle(hit(9), idle, 0);
    expect(q.view(idle, 0).screens[0].overlay?.text).toBe('Nothing is playing');
  });

  it('the mode names, and everything else the device prints itself, are plain ASCII', () => {
    const w = on();
    const m = new MaschineModes();
    m.handle(press(MaschineButton.PAD_MODE), w, 0);
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      m.handle(press(MaschineButton.CHANNEL), w, 0);
      for (const s of m.view(w, 0).screens) seen.push(s.overlay!.text, s.title);
    }
    expect(seen).toContain('Play - Pad');
    for (const t of seen) expect(t).toMatch(/^[\x20-\x7e]+$/);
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

  it('a double tap launches now; a dark one does nothing, in any mode (owner, 2026-12-26)', () => {
    const m = new MaschineModes();
    expect(m.handle(press(MaschineButton.A), w, 0)).toEqual([{ kind: 'launchScene', slot: 0, immediate: false }]);
    expect(m.handle(press(MaschineButton.A), w, MASCHINE_DOUBLE_TAP_MS)).toEqual([{ kind: 'launchScene', slot: 0, immediate: true }]);
    expect(m.handle(press(MaschineButton.A), w, 5000)).toEqual([{ kind: 'launchScene', slot: 0, immediate: false }]);
    expect(m.handle(press(MaschineButton.C), w, 5000 + 10)).toEqual([{ kind: 'launchScene', slot: 2, immediate: false }]);
    const playing = world({ scenes, scenePlaying: 0, lanes: Array.from({ length: 8 }, () => lane({ playing: 0 })) });
    for (let mode = 0; mode < 3; mode++) {
      const before = JSON.stringify(m.view(playing, 60_000));
      expect(m.handle(press(MaschineButton.H), playing, 60_000)).toEqual([]);
      expect(JSON.stringify(m.view(playing, 60_000))).toBe(before);
      m.handle(press(MaschineButton.CHANNEL), playing, 0);
    }
  });

  it('a pad tap and an A-H tap are not one double tap', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHANNEL), w, 0);
    m.handle(press(MaschineButton.CHANNEL), w, 0);
    expect(m.handle(hit(0), w, 1000)).toEqual([{ kind: 'launchScene', slot: 0, immediate: false }]);
    expect(m.handle(press(MaschineButton.A), w, 1010)).toEqual([{ kind: 'launchScene', slot: 0, immediate: false }]);
  });

  it('A-H light green like the scene pads, in every mode: playing bright, queued flashing, empty off', () => {
    const m = new MaschineModes();
    for (const step of [() => {}, () => m.handle(press(MaschineButton.CHANNEL), w, 0), () => m.handle(press(MaschineButton.CHANNEL), w, 0)]) {
      step();
      const leds = m.view(w, 0).leds;
      expect(leds[LEDS[0]!]).toBe(maschineLedByte(MaschineColour.Green, MaschineLedState.Bright));
      expect(leds[LEDS[2]!]).toBe(maschineLedByte(MaschineColour.Green, MaschineLedState.BrightFlash));
      for (const i of [1, 3, 4, 5, 6, 7]) expect(leds[LEDS[i]!]).toBe(0);
    }
    expect(m.mode).toBe('scene');
    const still = world({ scenes });
    expect(m.view(still, 0).leds[LEDS[0]!]).toBe(maschineLedByte(MaschineColour.Green, MaschineLedState.Dim));
  });
});

describe('the transport', () => {
  it('PLAY starts the clock and stops it when it runs; STOP stops; in any mode', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHANNEL), world(), 0);
    expect(m.handle(press(MaschineButton.PLAY), world({ running: false }), 0)).toEqual([{ kind: 'transport', running: true }]);
    expect(m.handle(press(MaschineButton.PLAY), world({ running: true }), 0)).toEqual([{ kind: 'transport', running: false }]);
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

describe('RECORD: REC records once through, SHIFT+REC as an overdub (owner, 2026-12-24)', () => {
  it('from KEYBOARD, REC records the lane on the screens once through, in its first empty slot', () => {
    const w = world();
    (w.lanes as MaschineLaneWorld[])[2] = lane({ clips: ['loaded', 'loaded', ...new Array<ClipPadState>(14).fill('empty')] });
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    m.handle(press(MaschineButton.BUTTON_3), w, 0);
    expect(m.handle(press(MaschineButton.REC), w, 0)).toEqual([{ kind: 'recStart', lane: 2, slot: 2, overdub: false }]);
    expect(m.padView).toBe('keyboard');
    expect(m.view(w, 0).screens[0].overlay?.text).toBe('Play a note');
  });

  it('SHIFT+REC goes straight into overdub', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), world(), 0);
    expect(shifted(m, MaschineButton.REC, world())).toEqual([{ kind: 'recStart', lane: 0, slot: 0, overdub: true }]);
    expect(m.view(world(), 0).screens[0].overlay?.text).toBe('Overdub: play a note');
    // an armed overdub says so on the right screen
    const armed = world({ record: take({ overdub: true }) });
    expect(m.view(armed, 0).screens[1].title).toBe('OVERDUB LANE 1 PLAY NOTE');
  });

  it('from CHORDS the pads stay chords', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHORDS), world(), 0);
    expect(m.handle(press(MaschineButton.REC), world(), 0)).toEqual([{ kind: 'recStart', lane: 0, slot: 0, overdub: false }]);
    expect(m.padView).toBe('chord');
  });

  for (const [name, setup] of [
    ['PAD', (m: MaschineModes, w: MaschineWorld) => m.handle(press(MaschineButton.PAD_MODE), w, 0)],
    ['STEP', (m: MaschineModes, w: MaschineWorld) => m.handle(press(MaschineButton.STEP), w, 0)],
    ['video', (m: MaschineModes, w: MaschineWorld) => m.handle(press(MaschineButton.CHANNEL), w, 0)],
  ] as const) {
    for (const overdub of [false, true]) {
      it(`from ${name}, ${overdub ? 'SHIFT+REC' : 'REC'} arms the lane on the screens at once, with the pads a keyboard (review, 2026-12-24)`, () => {
        const w = world();
        const m = new MaschineModes();
        setup(m, w);
        m.handle(press(MaschineButton.BUTTON_2), w, 0);
        const out = overdub ? shifted(m, MaschineButton.REC, w) : m.handle(press(MaschineButton.REC), w, 0);
        // from video the screens' lane is still lane 1: the buttons picked a video module
        const lane = name === 'video' ? 0 : 1;
        expect(out).toEqual([{ kind: 'recStart', lane, slot: 0, overdub }]);
        expect([m.mode, m.padView, m.lane]).toEqual(['play', 'keyboard', lane]);
      });
    }
  }

  it('while the take waits for its first note, a lane button moves it there; the buttons flash', () => {
    const w = world({ record: take({ lane: 0, slot: 0 }) });
    (w.lanes as MaschineLaneWorld[])[3] = lane({ clips: ['loaded', ...new Array<ClipPadState>(15).fill('empty')] });
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    const v = m.view(w, 0);
    expect(v.leds[MaschineLed.BUTTON_1] & 3).toBe(MaschineLedState.BrightFlash);
    expect(v.leds[MaschineLed.BUTTON_1 + 4] & 3).toBe(MaschineLedState.DimFlash);
    expect(m.handle(press(MaschineButton.BUTTON_4), w, 0)).toEqual([{ kind: 'recMove', lane: 3, slot: 1 }]);
    expect(m.lane).toBe(3);
    expect(m.view(w, 0).screens[0].overlay?.text).toBe('Recording lane 4');
    // its own lane says so and moves nothing
    expect(m.handle(press(MaschineButton.BUTTON_1), w, 1000)).toEqual([]);
    expect(m.view(w, 1000).screens[0].overlay?.text).toBe('Recording here');
    // once it records, a lane button only changes the lane on the screens
    const recording = world({ record: take({ phase: 'recording', step: 2 }) });
    expect(m.handle(press(MaschineButton.BUTTON_6), recording, 2000)).toEqual([]);
    expect(m.lane).toBe(5);
  });

  it('a lane with no empty slot says so and starts nothing', () => {
    const w = world();
    (w.lanes as MaschineLaneWorld[])[0] = lane({ clips: new Array<ClipPadState>(16).fill('loaded') });
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    expect(m.handle(press(MaschineButton.REC), w, 0)).toEqual([]);
    expect(m.view(w, 0).screens[0].overlay?.text).toBe('Lane is full');
  });
});

describe('RECORD: during a take', () => {
  const w = world({ record: take({ phase: 'recording', step: 4 }) });

  it('the right screen shows where the take is and Division, Length, Key, x2 on knobs 5-8', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    const v = m.view(w, 0);
    expect(v.screens[1].title).toBe('REC LANE 1 5/16');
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
    expect(m.view(world({ record: take() }), 0).screens[1].title).toBe('ARMED LANE 1 PLAY A NOTE');
    expect(m.view(world({ record: take({ phase: 'overdubbing', step: 0 }) }), 0).screens[1].title).toBe('OVERDUB LANE 1 1/16');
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

  it('REC ends the take, with SHIFT or without', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    expect(m.handle(press(MaschineButton.REC), w, 0)).toEqual([{ kind: 'recStop' }]);
    expect(shifted(m, MaschineButton.REC, w)).toEqual([{ kind: 'recStop' }]);
  });

  it('the keys the clip plays right now light white', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    const lit = m.view(world({ record: take({ phase: 'recording', step: 4, sounding: [64] }) }), 0).leds;
    expect(padLed(lit, 8)).toBe(maschineLedByte(MaschineColour.White, MaschineLedState.Bright)); // E4
    expect(padLed(lit, 12)).toBe(maschineLedByte(MaschineColour.Cyan, MaschineLedState.Bright)); // C4, the root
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

  it('holding a step shows STEP n and its note, with Chance, Every, Velocity and Length on knobs 5-8', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.STEP), w, 0);
    expect(m.handle(hit(1), w, 0)).toEqual([]); // it has the note: nothing yet
    const v = m.view(w, 0);
    expect(v.screens[1].title).toBe('LANE 1 STEP 2 C4');
    expect(v.fixed?.[4]).toMatchObject({ label: 'Chance', text: '50%' });
    expect(v.fixed?.[5]).toMatchObject({ label: 'Every', text: 'every loop' });
    expect(padLed(v.leds, 1)).toBe(maschineLedByte(MaschineColour.White, MaschineLedState.BrightFlash));
    expect(m.handle(turn(4, -2), w, 0)).toEqual([
      { kind: 'stepSetting', lane: 0, slot: 2, steps: [1], midi: 60, setting: 'chance', delta: -2 },
    ]);
    expect(m.handle(turn(5, 1), w, 0)).toEqual([
      { kind: 'stepSetting', lane: 0, slot: 2, steps: [1], midi: 60, setting: 'every', delta: 1 },
    ]);
    // knobs 7 and 8: velocity and length (review, 2026-12-24)
    expect(v.fixed?.[6]).toMatchObject({ label: 'Velocity', text: '76' });
    expect(v.fixed?.[7]).toMatchObject({ label: 'Length', text: '1 step' });
    expect(m.handle(turn(6, 3), w, 0)).toEqual([
      { kind: 'stepSetting', lane: 0, slot: 2, steps: [1], midi: 60, setting: 'velocity', delta: 3 },
    ]);
    expect(m.handle(turn(7, 1), w, 0)).toEqual([
      { kind: 'stepSetting', lane: 0, slot: 2, steps: [1], midi: 60, setting: 'length', delta: 1 },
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
    expect(m.view(w, 0).screens[1].title).toBe('LANE 1 2 STEPS C4');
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

  it('colours a step: purple for its own chance, orange for the clip chance, red when it skips loops; those dim', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.STEP), w, 0);
    const leds = m.view(w, 0).leds;
    // a note that plays only sometimes is dim as well as coloured (review, 2026-12-24)
    expect(padLed(leds, 1)).toBe(maschineLedByte(MaschineColour.Purple, MaschineLedState.Dim));
    expect(padLed(leds, 2)).toBe(maschineLedByte(MaschineColour.Orange, MaschineLedState.Dim));
    expect(padLed(leds, 3)).toBe(maschineLedByte(MaschineColour.Red, MaschineLedState.Dim));
    expect(padLed(leds, 4)).toBe(maschineLedByte(nearestMaschineColour('#ff7a10'), MaschineLedState.Bright));
    // the lane here is #ff7a10, deep orange: the clip chance is light orange
    expect(nearestMaschineColour('#ff7a10')).toBe(MaschineColour.DeepOrange);
    expect(everyText(1)).toBe('every loop');
    expect(everyText(2)).toBe('every 2nd');
    expect(everyText(3)).toBe('every 3rd');
    expect(everyText(8)).toBe('every 8th');
  });
});

describe('CLIPS from the pads (owner, 2026-12-24)', () => {
  const clips = (): ClipPadState[] => ['loaded', 'playing', 'loaded', ...new Array<ClipPadState>(13).fill('empty')];
  const stepClip = (slot: number) => ({ slot, length: 16, notes: [{ step: 0, midi: 60 }], playhead: null });
  const w = (stepSlot = 1) => {
    const out = world();
    (out.lanes as MaschineLaneWorld[])[0] = lane({ clips: clips(), playing: 1, step: stepClip(stepSlot) });
    return out;
  };
  const withShift = (m: MaschineModes, ev: MaschineRxEvent, at: MaschineWorld, now = 0) => {
    m.handle(press(MaschineButton.SHIFT), at, now);
    const out = m.handle(ev, at, now);
    m.handle(release(MaschineButton.SHIFT), at, now);
    return out;
  };

  const withSelect = (m: MaschineModes, ev: MaschineRxEvent, at: MaschineWorld, now = 0) => {
    m.handle(press(MaschineButton.SELECT), at, now);
    const out = m.handle(ev, at, now);
    m.handle(release(MaschineButton.SELECT), at, now);
    return out;
  };

  it('SELECT+pad on a clip opens that clip in STEP; the world is told which clip (moved from SHIFT, review 2026-12-24)', () => {
    const m = new MaschineModes();
    expect(withSelect(m, hit(2), w())).toEqual([]);
    expect([m.mode, m.padView]).toEqual(['play', 'step']);
    expect(m.stepSlots()[0]).toBe(2);
    expect(m.stepSlots().slice(1).every((s) => s === null)).toBe(true);
    const v = m.view(w(2), 0);
    expect(v.screens[0].overlay?.text).toBe('Edit clip 3');
    expect(v.line).toBe('Play · Step · Lane 1 · Clip 3');
  });

  it('SELECT+pad on a dark pad makes a new clip there and opens it in STEP (owner, 2026-12-26); from KEYBOARD too', () => {
    const m = new MaschineModes();
    expect(withSelect(m, hit(7), w())).toEqual([{ kind: 'newClip', lane: 0, slot: 7 }]);
    expect([m.mode, m.padView]).toEqual(['play', 'step']);
    expect(m.stepSlots()[0]).toBe(7);
    expect(m.view(w(), 0).screens.map((s) => s.overlay?.text)).toEqual(['New clip 8', 'New clip 8']);
    // SELECT held: the pads show the clips in any play view, and a pad picks
    const k = new MaschineModes();
    k.handle(press(MaschineButton.KEYBOARD), w(), 0);
    k.handle(press(MaschineButton.SELECT), w(), 0);
    expect(padLed(k.view(w(), 0).leds, 1)).toBe(maschineLedByte(nearestMaschineColour('#ff7a10'), MaschineLedState.Bright));
    expect(k.view(w(), MASCHINE_OVERLAY_MS).screens[1].overlay?.text).toBe('Pick a clip to edit'); // once 'Keyboard' has gone
    expect(k.handle(hit(0), w(), 0)).toEqual([]);
    expect(k.padView).toBe('step');
  });

  it('SHIFT+pad is not a launch, and is not a SHIFT tap during a take', () => {
    const m = new MaschineModes();
    const rec = world({ record: take(), lanes: w().lanes });
    m.handle(press(MaschineButton.SHIFT), rec, 0);
    expect(m.handle(hit(0), rec, 0)).toEqual([]);
    expect(m.handle(release(MaschineButton.SHIFT), rec, 0)).toEqual([]);
  });

  it('in STEP, SHIFT+STOP asks "Delete clip?" on the left screen; a second SHIFT+STOP takes the clip off its pad (owner, 2026-12-26)', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.STEP), w(), 0);
    expect(withShift(m, press(MaschineButton.STOP), w(), 0)).toEqual([]);
    const v = m.view(w(), 4000); // not a timed overlay: still there after the 2 s ones
    expect(v.screens[0].overlay).toEqual({ text: 'Delete clip?', colorHex: MASCHINE_RECORD_HEX });
    expect(v.screens[1].overlay?.text).toBe('SHIFT+STOP to delete');
    expect(v.leds[MaschineLed.STOP] & 3).toBe(MaschineLedState.BrightFlash);
    expect(withShift(m, press(MaschineButton.STOP), w(), 4000)).toEqual([{ kind: 'deleteClip', lane: 0, slot: 1 }]);
    const after = m.view(w(), 4000);
    // the lane's clips, where the pad is dark now, and how to get it back
    expect(m.padView).toBe('pad');
    expect(m.stepSlots()[0]).toBeNull();
    expect(after.screens.map((s) => s.overlay?.text)).toEqual(['Clip 2 deleted', 'SHIFT+PAD 1: undo']);
    expect(after.leds[MaschineLed.STOP] & 3).toBe(MaschineLedState.Dim);
  });

  it('anything else in between means no, and so does waiting', () => {
    const m = new MaschineModes();
    const t = MASCHINE_OVERLAY_MS; // after the view's name has gone
    m.handle(press(MaschineButton.STEP), w(), 0);
    withShift(m, press(MaschineButton.STOP), w(), t);
    expect(m.view(w(), t).screens[0].overlay?.text).toBe('Delete clip?');
    m.handle(press(MaschineButton.RIGHT), w(), t + 100); // any other press
    expect(m.view(w(), t + 100).screens[0].overlay).toBeNull();
    expect(withShift(m, press(MaschineButton.STOP), w(), t + 200)).toEqual([]); // asks again
    expect(m.view(w(), t + 200 + MASCHINE_CONFIRM_MS + 1).screens[0].overlay).toBeNull();
    expect(withShift(m, press(MaschineButton.STOP), w(), t + 200 + MASCHINE_CONFIRM_MS + 1)).toEqual([]); // asks again
  });

  it('outside STEP, SHIFT+STOP stops the transport as STOP does', () => {
    const m = new MaschineModes();
    expect(withShift(m, press(MaschineButton.STOP), world({ running: true }))).toEqual([{ kind: 'transport', running: false }]);
    // and in STEP with no clip to edit
    const s = new MaschineModes();
    s.handle(press(MaschineButton.STEP), world({ running: true }), 0);
    expect(withShift(s, press(MaschineButton.STOP), world({ running: true }))).toEqual([{ kind: 'transport', running: false }]);
  });

  const holding = (m: MaschineModes, id: number, ev: MaschineRxEvent, at: MaschineWorld) => {
    m.handle(press(id), at, 0);
    const out = m.handle(ev, at, 0);
    m.handle(release(id), at, 0);
    return out;
  };

  it('SCENE+pad copies the clip, PATTERN+pad pastes into the pad', () => {
    const m = new MaschineModes();
    expect(holding(m, MaschineButton.SCENE, hit(2), w())).toEqual([{ kind: 'copyClip', lane: 0, slot: 2 }]);
    expect(m.view(w(), 0).screens[1].overlay?.text).toBe('Copied clip 3');
    const paste = world({ canPaste: true, lanes: w().lanes });
    expect(holding(m, MaschineButton.PATTERN, hit(9), paste)).toEqual([{ kind: 'pasteClip', lane: 0, slot: 9 }]);
    expect(m.view(paste, 0).screens[1].overlay?.text).toBe('Pasted into 10');
  });

  it('copying a dark pad, or pasting with nothing copied, does nothing and says so', () => {
    const m = new MaschineModes();
    expect(holding(m, MaschineButton.SCENE, hit(9), w())).toEqual([]);
    expect(m.view(w(), 0).screens[1].overlay?.text).toBe('No clip to copy');
    expect(holding(m, MaschineButton.PATTERN, hit(9), w())).toEqual([]);
    expect(m.view(w(), 0).screens[1].overlay?.text).toBe('Nothing to paste');
  });

  it('in every play view the pads show the clips while SCENE or PATTERN is held, and SCENE and PATTERN light', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w(), 0);
    expect(m.view(w(), 0).leds[MaschineLed.SCENE] & 3).toBe(MaschineLedState.Dim);
    m.handle(press(MaschineButton.SCENE), w(), 0);
    const held = m.view(w(), 0).leds;
    expect(held[MaschineLed.SCENE] & 3).toBe(MaschineLedState.Bright);
    expect(padLed(held, 1)).toBe(maschineLedByte(nearestMaschineColour('#ff7a10'), MaschineLedState.Bright)); // the playing clip
    expect(padLed(held, 9)).toBe(0); // dark: no clip
    expect(m.handle(hit(1), w(), 0)).toEqual([{ kind: 'copyClip', lane: 0, slot: 1 }]); // not a note
    m.handle(release(MaschineButton.SCENE), w(), 0);
    expect(padLed(m.view(w(), 0).leds, 12)).toBe(maschineLedByte(MaschineColour.Cyan, MaschineLedState.Bright)); // keys again
    // SCENE and PATTERN do nothing to the pads in video and scene mode
    const v = new MaschineModes();
    v.handle(press(MaschineButton.CHANNEL), w(), 0);
    expect(v.view(w(), 0).leds[MaschineLed.SCENE]).toBe(0);
    expect(holding(v, MaschineButton.SCENE, hit(0), world({ looks: [true, ...new Array(15).fill(false)] }))).toEqual([
      { kind: 'launchLook', slot: 0, immediate: false },
    ]);
  });
});

describe('HELP: hold IDEAS (owner, 2026-12-24)', () => {
  const w = world();
  (w.lanes as MaschineLaneWorld[])[0] = lane({ modules: [mod('vco', 10), mod('filter', 3)] });

  it('both screens become help pictures while IDEAS is held, and IDEAS lights', () => {
    const m = new MaschineModes();
    expect(m.view(w, 0).leds[MaschineLed.IDEAS] & 3).toBe(MaschineLedState.Dim);
    m.handle(press(MaschineButton.IDEAS), w, 0);
    const v = m.view(w, 0);
    expect(v.screens.map((s) => s.mode)).toEqual([MaschineScreenMode.Picture, MaschineScreenMode.Picture]);
    expect(v.screens[0].help?.title).toBe('HELP PAD LANE 1');
    expect(v.screens[0].title).toBe('HELP PAD LANE 1');
    expect(v.screens[1].help?.lines[0]?.keys).toBe('Pad');
    expect(v.leds[MaschineLed.IDEAS] & 3).toBe(MaschineLedState.Bright);
    expect(v.line).toMatch(/^Help 1\/\d · Play · Pad · Lane 1$/);
    // held longer than a tap: letting go puts the help away
    m.handle(release(MaschineButton.IDEAS), w, MASCHINE_HELP_TAP_MS);
    expect(m.view(w, 0).screens[0].help).toBeUndefined();
    expect(m.view(w, 0).screens[0].title).toBe('LANE 1 VCO');
  });

  it('a quick tap keeps the help up until IDEAS again (review, 2026-12-24)', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.IDEAS), w, 0);
    m.handle(release(MaschineButton.IDEAS), w, MASCHINE_HELP_TAP_MS - 1);
    expect(m.helpUp).toBe(true);
    expect(m.view(w, 60_000).screens[0].help?.title).toBe('HELP PAD LANE 1');
    m.handle(press(MaschineButton.IDEAS), w, 60_000);
    expect(m.helpUp).toBe(false);
    m.handle(release(MaschineButton.IDEAS), w, 60_000);
    expect(m.helpUp).toBe(false);
    // a quick tap after paging is not a tap: the help goes
    m.handle(press(MaschineButton.IDEAS), w, 70_000);
    m.handle({ kind: 'nav', delta: 1 }, w, 70_000);
    m.handle(release(MaschineButton.IDEAS), w, 70_001);
    expect(m.helpUp).toBe(false);
  });

  it('while the help is up a press shows its line, lit, on its page, and lights its buttons; a dead one says so', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.IDEAS), w, 0);
    m.handle(release(MaschineButton.IDEAS), w, 0); // kept up
    const pages = m.help(w);
    const at = pages.findIndex((p) => p.screens[0].lines.some((l) => l.keys === 'TAP'));
    expect(pages.length).toBeGreaterThan(1);
    // from another page, the press turns to the page its line is on
    m.handle({ kind: 'nav', delta: at === 0 ? 1 : -1 }, w, 0);
    expect(m.helpPage).not.toBe(at);
    expect(m.handle(press(MaschineButton.TAP), w, 0)).toEqual([]); // shown, not done
    const v = m.view(w, 0);
    expect(m.helpPage).toBe(at);
    const left = v.screens[0].help!;
    expect(left.lines[left.focus!]?.keys).toBe('TAP');
    expect(v.leds[MaschineLed.TAP] & 3).toBe(MaschineLedState.Bright);
    expect(v.leds[MaschineLed.PLAY] & 3).toBe(MaschineLedState.Dim); // does something: lit
    expect(v.leds[MaschineLed.MIXER]).toBe(0); // does nothing here: dark
    // with a held button: its pair
    m.handle(press(MaschineButton.SHIFT), w, 0);
    m.handle(hit(0), w, 0);
    m.handle(release(MaschineButton.SHIFT), w, 0);
    const shiftPad = m.view(w, 0).screens[1].help!;
    expect(shiftPad.lines[shiftPad.focus!]?.keys).toBe('SHIFT + pad');
    // a lane button: its place above the screen
    m.handle(press(MaschineButton.BUTTON_2), w, 0);
    expect(m.view(w, 0).screens[0].help!.focusAbove).toBe(1);
    expect(m.lane).toBe(0);
    // a button with nothing to do
    m.handle(press(MaschineButton.MIXER), w, 0);
    expect(m.view(w, 0).screens[0].help!.note).toBe('MIXER does nothing here');
  });

  it('STOP stops the clock with the help up, and shows its line; nothing else acts (owner, 2026-12-26)', () => {
    const on = world({ running: true, lanes: w.lanes });
    const m = new MaschineModes();
    m.handle(press(MaschineButton.IDEAS), on, 0);
    m.handle(release(MaschineButton.IDEAS), on, 0); // kept up
    expect(m.handle(press(MaschineButton.STOP), on, 0)).toEqual([{ kind: 'transport', running: false }]);
    expect(m.helpUp).toBe(true);
    const left = m.view(on, 0).screens[0].help!;
    expect(left.lines[left.focus!]?.keys).toBe('STOP');
    expect(m.handle(press(MaschineButton.PLAY), on, 0)).toEqual([]);
    expect(m.handle(press(MaschineButton.STOP), w, 0)).toEqual([]); // already stopped
  });

  it('with the help up, SHIFT + pad names that pad’s function, and says when it is not used here (owner, 2026-12-26)', () => {
    const padOf = (n: number) => [...Array(16).keys()].find((p) => risingIndex(p) === n - 1)!;
    const note = (m: MaschineModes, n: number) => {
      expect(m.handle(hit(padOf(n)), w, 0)).toEqual([]);
      return m.view(w, 0).screens[0].help!.note;
    };
    const m = new MaschineModes();
    m.handle(press(MaschineButton.IDEAS), w, 0);
    m.handle(press(MaschineButton.SHIFT), w, 0);
    expect(note(m, 9)).toBe('SHIFT + pad 9: Clear');
    expect(note(m, 1)).toBe('SHIFT + pad 1: Undo');
    expect(note(m, 3)).toBe('SHIFT + pad 3: Step undo (not used here)');
    expect(note(m, 14)).toBe('SHIFT + pad 14: Semitone + (not used here)');
    const k = new MaschineModes();
    k.handle(press(MaschineButton.KEYBOARD), w, 0);
    k.handle(press(MaschineButton.IDEAS), w, 0);
    k.handle(press(MaschineButton.SHIFT), w, 0);
    expect(note(k, 9)).toBe('SHIFT + pad 9: Clear (not used here)');
    expect(note(k, 14)).toBe('SHIFT + pad 14: Semitone +');
    const c = new MaschineModes();
    c.handle(press(MaschineButton.CHORDS), w, 0);
    c.handle(press(MaschineButton.IDEAS), w, 0);
    c.handle(press(MaschineButton.SHIFT), w, 0);
    expect(note(c, 14)).toBe('SHIFT + pad 14: Semitone + (not used here)');
    expect(note(c, 16)).toBe('SHIFT + pad 16: Octave +');
  });

  it('turning the encoder clockwise pages through the help and wraps; anticlockwise goes back', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.IDEAS), w, 0);
    const pages = m.help(w).length;
    expect(pages).toBeGreaterThan(1);
    for (let i = 1; i <= pages; i++) {
      m.handle({ kind: 'nav', delta: 1 }, w, 0);
      expect(m.helpPage).toBe(i % pages);
    }
    m.handle({ kind: 'nav', delta: -1 }, w, 0);
    expect(m.helpPage).toBe(pages - 1);
    expect(m.view(w, 0).screens[1].help?.page).toBe(pages - 1);
    // a new hold starts on the first page
    m.handle(release(MaschineButton.IDEAS), w, 0);
    m.handle(press(MaschineButton.IDEAS), w, 0);
    expect(m.helpPage).toBe(0);
  });

  it('while help is up nothing else acts, but a pad held from before still lets go', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    m.handle(hit(12), w, 0);
    m.handle(press(MaschineButton.IDEAS), w, 0);
    expect(m.handle(hit(13), w, 0)).toEqual([]);
    expect(m.handle(press(MaschineButton.CHANNEL), w, 0)).toEqual([]);
    expect(m.mode).toBe('play');
    expect(m.handle(turn(0, 1), w, 0)).toEqual([]);
    expect(m.handle(press(MaschineButton.PLAY), w, 0)).toEqual([]);
    expect(m.keyBase).toBe(60);
    m.handle({ kind: 'nav', delta: 1 }, w, 0);
    expect(m.keyBase).toBe(60); // the turn paged the help, not the keys
    expect(m.handle(lift(12), w, 0)).toEqual([{ kind: 'note', lane: 0, midi: 60, velocity: 0, on: false }]);
  });
});

describe('step marks never take the lane colour (owner, 2026-12-24: "yes")', () => {
  it('red becomes pink on a red lane; purple becomes magenta on a purple lane', () => {
    for (let c = 1; c <= 16; c++) {
      expect(everyColour(c), `every, lane colour ${c}`).not.toBe(c);
      expect(ownChanceColour(c), `own chance, lane colour ${c}`).not.toBe(c);
    }
    expect(everyColour(MaschineColour.Red)).toBe(MaschineColour.Pink);
    expect(everyColour(MaschineColour.Green)).toBe(MaschineColour.Red);
    expect(ownChanceColour(MaschineColour.Purple)).toBe(MaschineColour.Magenta);
    expect(ownChanceColour(MaschineColour.Green)).toBe(MaschineColour.Purple);
    // the app's default lane 1 and lane 7
    expect(nearestMaschineColour('#d92626')).toBe(MaschineColour.Red);
    expect(nearestMaschineColour('#8026d9')).toBe(MaschineColour.Purple);
    expect(stepNoteColour({ step: 0, midi: 60, every: 2 }, MaschineColour.Red)).toBe(MaschineColour.Pink);
    expect(stepNoteColour({ step: 0, midi: 60, chance: 0.5, ownChance: true }, MaschineColour.Purple)).toBe(MaschineColour.Magenta);
  });
});

// ── the review the owner accepted on 2026-12-24 ──

describe('SHIFT+pad does what Maschine prints above the pad', () => {
  /** The pad (0 = top left) with Maschine's printed number `n` (1 = bottom left). */
  const padOf = (n: number) => [...Array(16).keys()].find((p) => risingIndex(p) === n - 1)!;
  const clip = { slot: 2, length: 16, notes: [{ step: 0, midi: 60 }], playhead: null };
  const w = (over: Partial<MaschineWorld> = {}) => {
    const out = world({ canUndo: true, canRedo: true, canPaste: true, ...over });
    (out.lanes as MaschineLaneWorld[])[0] = lane({ step: clip });
    return out;
  };
  const shiftPad = (m: MaschineModes, n: number, at: MaschineWorld, now = 0) => {
    m.handle(press(MaschineButton.SHIFT), at, now);
    const out = m.handle(hit(padOf(n)), at, now);
    m.handle(release(MaschineButton.SHIFT), at, now);
    return out;
  };

  it('the table is the sixteen printed names, pad 1 bottom left', () => {
    expect(MASCHINE_SHIFT_PADS.map((f) => f.name)).toEqual([
      'Undo', 'Redo', 'Step undo', 'Step redo', 'Quantize', 'Quantize 50%', 'Nudge <', 'Nudge >',
      'Clear', 'Clear auto', 'Copy', 'Paste', 'Semitone -', 'Semitone +', 'Octave -', 'Octave +',
    ]);
    expect(padOf(1)).toBe(12);
    expect(padOf(16)).toBe(3);
  });

  it('1 and 2 undo and redo, and say when there is nothing to', () => {
    const m = new MaschineModes();
    expect(shiftPad(m, 1, w())).toEqual([{ kind: 'undo' }]);
    expect(m.view(w(), 0).screens.map((s) => s.overlay?.text)).toEqual(['Undo', 'Undone']);
    expect(shiftPad(m, 2, w())).toEqual([{ kind: 'redo' }]);
    expect(shiftPad(m, 1, w({ canUndo: false }))).toEqual([]);
    expect(m.view(w(), 0).screens[1].overlay?.text).toBe('Nothing to undo');
  });

  it('7-12 work on the clip STEP edits: nudge, clear, clear auto, copy, paste', () => {
    const m = new MaschineModes();
    expect(shiftPad(m, 7, w())).toEqual([{ kind: 'nudgeNotes', lane: 0, slot: 2, delta: -1 }]);
    expect(shiftPad(m, 8, w())).toEqual([{ kind: 'nudgeNotes', lane: 0, slot: 2, delta: 1 }]);
    expect(shiftPad(m, 9, w())).toEqual([{ kind: 'emptyClip', lane: 0, slot: 2 }]);
    expect(m.view(w(), 0).screens[1].overlay?.text).toBe('Clip 3 cleared');
    expect(shiftPad(m, 10, w())).toEqual([{ kind: 'clearAuto', lane: 0, slot: 2 }]);
    expect(shiftPad(m, 11, w())).toEqual([{ kind: 'copyClip', lane: 0, slot: 2 }]);
    expect(shiftPad(m, 12, w())).toEqual([{ kind: 'pasteClip', lane: 0, slot: 2 }]);
    expect(shiftPad(m, 12, w({ canPaste: false }))).toEqual([]);
    // a lane with no note clip has nothing to work on
    expect(shiftPad(m, 9, world())).toEqual([]);
    expect(m.view(world(), 0).screens[1].overlay?.text).toBe('No clip here');
  });

  it('3-6 are printed but not used here, and say so', () => {
    const m = new MaschineModes();
    for (const n of [3, 4, 5, 6]) {
      expect(shiftPad(m, n, w())).toEqual([]);
      expect(m.view(w(), 0).screens.map((s) => s.overlay?.text)).toEqual([MASCHINE_SHIFT_PADS[n - 1]!.name, 'Not used here']);
    }
  });

  it('13-16 move the keyboard a semitone or an octave; in STEP the note, which plays', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w(), 0);
    shiftPad(m, 14, w());
    expect(m.keyBase).toBe(61);
    shiftPad(m, 15, w());
    expect(m.keyBase).toBe(49);
    expect(m.view(w(), 0).screens[1].overlay?.text).toBe('C#3 - E4');
    // chords move by octaves only
    m.handle(press(MaschineButton.CHORDS), w(), 0);
    shiftPad(m, 14, w());
    expect(m.keyBase).toBe(49);
    shiftPad(m, 16, w());
    expect(m.keyBase).toBe(61);
    // STEP: the note it writes
    m.handle(press(MaschineButton.STEP), w(), 0);
    expect(shiftPad(m, 16, w())).toEqual([{ kind: 'note', lane: 0, midi: 72, velocity: MASCHINE_AUDITION_VELOCITY, on: true }]);
    expect(m.stepNote).toBe(72);
    // PAD view has no keys
    m.handle(press(MaschineButton.PAD_MODE), w(), 0);
    expect(shiftPad(m, 13, w())).toEqual([]);
    expect(m.view(w(), 0).screens[1].overlay?.text).toBe('Keys only');
  });

  it('undo works in video and scene mode too, and never plays the pad', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.CHANNEL), w(), 0);
    expect(shiftPad(m, 1, w({ looks: new Array(16).fill(true) }))).toEqual([{ kind: 'undo' }]);
  });

  it('the clip edits work only in PAD MODE and STEP; elsewhere they say so and do nothing (owner, 2026-12-26)', () => {
    const go: Array<[string, number[]]> = [
      ['keyboard', [MaschineButton.KEYBOARD]],
      ['chords', [MaschineButton.CHORDS]],
      ['video', [MaschineButton.CHANNEL]],
      ['scene', [MaschineButton.CHANNEL, MaschineButton.CHANNEL]],
    ];
    for (const [name, presses] of go) {
      const m = new MaschineModes();
      for (const b of presses) m.handle(press(b), w(), 0);
      for (const n of [7, 8, 9, 10, 11, 12]) {
        expect(shiftPad(m, n, w()), `${name}, pad ${n}`).toEqual([]);
        expect(m.view(w(), 0).screens[1].overlay?.text).toBe('Not used here');
      }
      expect(shiftPad(m, 1, w()), name).toEqual([{ kind: 'undo' }]);
      expect(shiftPad(m, 2, w()), name).toEqual([{ kind: 'redo' }]);
    }
    const s = new MaschineModes();
    s.handle(press(MaschineButton.STEP), w(), 0);
    expect(shiftPad(s, 9, w())).toEqual([{ kind: 'emptyClip', lane: 0, slot: 2 }]);
  });

  it('SHIFT held in PAD MODE or STEP names the clip and lights the pads that delete red (owner, 2026-12-26)', () => {
    const red = maschineLedByte(MaschineColour.Red, MaschineLedState.Bright);
    const t = 60_000; // no timed message left
    for (const b of [MaschineButton.PAD_MODE, MaschineButton.STEP]) {
      const m = new MaschineModes();
      m.handle(press(b), w(), 0);
      expect(m.view(w(), t).screens[0].overlay).toBeNull();
      m.handle(press(MaschineButton.SHIFT), w(), 0);
      const v = m.view(w(), t);
      expect(v.screens[0].overlay?.text).toBe('SHIFT: CLIP 3');
      expect([...Array(16).keys()].filter((p) => padLed(v.leds, p) === red).map((p) => risingIndex(p) + 1).sort((a, c) => a - c)).toEqual([9, 10, 12]);
      // nothing on the clipboard: Paste would delete nothing
      expect(padLed(m.view(w({ canPaste: false }), t).leds, padOf(12))).not.toBe(red);
      // no clip: nothing to delete
      expect(m.view(world(), t).screens[0].overlay?.text).toBe('SHIFT: NO CLIP');
      expect(padLed(m.view(world(), t).leds, padOf(9))).not.toBe(red);
      m.handle(release(MaschineButton.SHIFT), w(), 0);
      expect(padLed(m.view(w(), t).leds, padOf(9))).not.toBe(red);
    }
    // on a red lane the warning is pink, so it is not taken for a clip
    const redLane = w();
    (redLane.lanes as MaschineLaneWorld[])[0] = lane({ colorHex: '#d92626', step: clip });
    const m = new MaschineModes();
    m.handle(press(MaschineButton.SHIFT), redLane, 0);
    expect(padLed(m.view(redLane, 0).leds, padOf(9)) >> 2).toBe(MaschineColour.Pink);
    // KEYBOARD: no clip edits, so no clip named and no red
    const k = new MaschineModes();
    k.handle(press(MaschineButton.KEYBOARD), w(), 0);
    k.handle(press(MaschineButton.SHIFT), w(), 0);
    expect(k.view(w(), t).screens[0].overlay).toBeNull();
  });

  it('a clip picked with SELECT is forgotten on leaving STEP, by any way out (owner, 2026-12-26)', () => {
    const clips: ClipPadState[] = ['loaded', 'loaded', ...new Array<ClipPadState>(14).fill('empty')];
    const at = w();
    (at.lanes as MaschineLaneWorld[])[0] = lane({ clips, step: clip });
    for (const out of [MaschineButton.PAD_MODE, MaschineButton.KEYBOARD, MaschineButton.CHANNEL, MaschineButton.REC]) {
      const m = new MaschineModes();
      m.handle(press(MaschineButton.SELECT), at, 0);
      m.handle(hit(1), at, 0);
      m.handle(release(MaschineButton.SELECT), at, 0);
      expect(m.stepSlots()[0]).toBe(1);
      m.handle(press(MaschineButton.STEP), at, 0); // still in STEP: still picked
      expect(m.stepSlots()[0]).toBe(1);
      m.handle(press(out), at, 0);
      expect(m.stepSlots().every((s) => s === null), `button ${out}`).toBe(true);
    }
  });
});

describe('DUPLICATE: hold it, pick a clip, then the pads to copy it to', () => {
  const clips = (): ClipPadState[] => ['loaded', 'playing', ...new Array<ClipPadState>(14).fill('empty')];
  const w = () => {
    const out = world({ canPaste: true });
    (out.lanes as MaschineLaneWorld[])[0] = lane({ clips: clips(), playing: 1 });
    (out.lanes as MaschineLaneWorld[])[1] = lane({ clips: clips() });
    return out;
  };

  it('the first pad is copied, every later pad gets it, and the clip flashes white', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.DUPLICATE), w(), 0);
    expect(m.view(w(), 0).screens.map((s) => s.overlay?.text)).toEqual(['Duplicate', 'Pick a clip']);
    expect(m.handle(hit(1), w(), 0)).toEqual([{ kind: 'copyClip', lane: 0, slot: 1 }]);
    const v = m.view(w(), 0);
    expect(v.screens.map((s) => s.overlay?.text)).toEqual(['Duplicate clip 2', 'Clip 2 to: pick pad']);
    expect(padLed(v.leds, 1)).toBe(maschineLedByte(MaschineColour.White, MaschineLedState.BrightFlash));
    expect(m.handle(hit(5), w(), 0)).toEqual([{ kind: 'pasteClip', lane: 0, slot: 5 }]);
    expect(m.view(w(), 0).screens[1].overlay?.text).toBe('Clip 2 to 6');
    expect(m.handle(hit(6), w(), 100)).toEqual([{ kind: 'pasteClip', lane: 0, slot: 6 }]);
    // the clip itself is no target
    expect(m.handle(hit(1), w(), 200)).toEqual([]);
    // to another lane: a lane button while DUPLICATE is held
    m.handle(press(MaschineButton.BUTTON_2), w(), 300);
    expect(m.handle(hit(9), w(), 300)).toEqual([{ kind: 'pasteClip', lane: 1, slot: 9 }]);
    // let go: the next DUPLICATE starts again
    m.handle(release(MaschineButton.DUPLICATE), w(), 400);
    m.handle(press(MaschineButton.DUPLICATE), w(), 500);
    expect(m.handle(hit(0), w(), 500)).toEqual([{ kind: 'copyClip', lane: 1, slot: 0 }]);
  });

  it('a dark first pad has nothing to copy', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.DUPLICATE), w(), 0);
    expect(m.handle(hit(9), w(), 0)).toEqual([]);
    expect(m.view(w(), 0).screens[1].overlay?.text).toBe('No clip to copy');
  });

  it('PATTERN held says what a pad would get', () => {
    const m = new MaschineModes();
    const cb = world({ canPaste: true, clipboard: { lane: 0, slot: 2, steps: 16, notes: 5, audio: false } });
    m.handle(press(MaschineButton.PATTERN), cb, 0);
    expect(m.view(cb, 0).screens.map((s) => s.overlay?.text)).toEqual(['Paste clip 3 lane 1', '16 steps, 5 notes']);
    const empty = world();
    expect(m.view(empty, 0).screens[1].overlay?.text).toBe('Nothing to paste');
  });
});

describe('MUTE and SOLO + a lane button', () => {
  const w = (muted: boolean[] = []) => world({ lanes: Array.from({ length: 8 }, (_, i) => lane({ muted: !!muted[i] })) });

  it('MUTE + a lane button mutes it or brings it back; the buttons show what is heard', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.MUTE), w([false, true]), 0);
    const leds = m.view(w([false, true]), 0).leds;
    expect(leds[MaschineLed.MUTE] & 3).toBe(MaschineLedState.Bright);
    expect(leds[MaschineLed.BUTTON_1] & 3).toBe(MaschineLedState.Bright);
    expect(leds[MaschineLed.BUTTON_2] & 3).toBe(MaschineLedState.Dim);
    expect(m.handle(press(MaschineButton.BUTTON_3), w(), 0)).toEqual([{ kind: 'muteLane', lane: 2 }]);
    expect(m.lane).toBe(0); // not a lane change
    expect(m.view(w(), 0).screens[0].overlay?.text).toBe('Lane 3 muted');
    m.handle(press(MaschineButton.BUTTON_2), w([false, true]), 0);
    expect(m.view(w(), 0).screens[0].overlay?.text).toBe('Lane 2 unmuted');
  });

  /** Eight lanes, some of them soloed, muted, or muted in the clip player. */
  const rig = (o: { solo?: number[]; mute?: number[]; clip?: number[] }) =>
    world({
      lanes: Array.from({ length: 8 }, (_, i) =>
        lane({ soloed: !!o.solo?.includes(i), muted: !!o.mute?.includes(i), clipMuted: !!o.clip?.includes(i) })),
    });
  const lit = (m: MaschineModes, w1: MaschineWorld) =>
    Array.from({ length: 8 }, (_, i) => i).filter((i) => (m.view(w1, 0).leds[MaschineLed.BUTTON_1 + i] & 3) === MaschineLedState.Bright);
  const says = (m: MaschineModes, w1: MaschineWorld) => m.view(w1, 0).screens[0].overlay?.text;

  it('SOLO + a lane button solos that lane alone; again, no lane is soloed', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.SOLO), rig({}), 0);
    expect(m.handle(press(MaschineButton.BUTTON_2), rig({}), 0)).toEqual([{ kind: 'soloLane', lane: 1 }]);
    expect(says(m, rig({ solo: [1] }))).toBe('Lane 2 solo');
    expect(lit(m, rig({ solo: [1] }))).toEqual([1]);
    expect(m.handle(press(MaschineButton.BUTTON_5), rig({ solo: [1] }), 0), 'another lane takes over').toEqual([{ kind: 'soloLane', lane: 4 }]);
    expect(m.handle(press(MaschineButton.BUTTON_5), rig({ solo: [1, 4] }), 0), 'one of several, from the screen').toEqual([{ kind: 'soloLane', lane: 4 }]);
    expect(m.handle(press(MaschineButton.BUTTON_5), rig({ solo: [4] }), 0)).toEqual([{ kind: 'soloLane', lane: null }]);
    expect(says(m, rig({}))).toBe('Solo off');
  });

  it('a muted lane stays silent when soloed, and one muted in the clip player says so (owner, 2026-12-27)', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.SOLO), rig({}), 0);
    expect(lit(m, rig({ solo: [1], mute: [1] }))).toEqual([]);
    m.handle(press(MaschineButton.BUTTON_2), rig({ mute: [1] }), 0);
    expect(says(m, rig({ solo: [1], mute: [1] }))).toBe('Lane 2 solo, but muted');
    m.handle({ ...press(MaschineButton.SOLO), down: false } as never, rig({}), 0);
    m.handle(press(MaschineButton.MUTE), rig({}), 0);
    expect(lit(m, rig({ clip: [0, 7] }))).toEqual([1, 2, 3, 4, 5, 6]);
    m.handle(press(MaschineButton.BUTTON_1), rig({ clip: [0], mute: [0] }), 0);
    expect(says(m, rig({ clip: [0] }))).toBe('Muted in Clip Player');
  });

  it('with no mixer in the rack, both say so and do nothing', () => {
    const none = world({ lanes: Array.from({ length: 8 }, () => lane({ volume: null })) });
    for (const b of [MaschineButton.MUTE, MaschineButton.SOLO]) {
      const m = new MaschineModes();
      m.handle(press(b), none, 0);
      expect(m.handle(press(MaschineButton.BUTTON_2), none, 0)).toEqual([]);
      expect(says(m, none)).toBe('No mixer');
    }
  });
});

describe('TEMPO, TAP, RESTART, PLAY, FIXED VEL and SHIFT+CHANNEL', () => {
  it('TEMPO + turn: a beat a minute a click, a tenth with SHIFT; the left screen shows it while held', () => {
    const m = new MaschineModes();
    const w = world({ bpm: 120 });
    m.handle(press(MaschineButton.TEMPO), w, 0);
    expect(m.view(w, 60_000).screens[0].overlay?.text).toBe('Tempo 120');
    expect(m.handle({ kind: 'nav', delta: 2 }, w, 0)).toEqual([{ kind: 'tempo', bpm: 122 }]);
    m.handle(press(MaschineButton.SHIFT), w, 0);
    expect(m.handle({ kind: 'nav', delta: -1 }, w, 0)).toEqual([{ kind: 'tempo', bpm: 119.9 }]);
    expect(m.handle({ kind: 'nav', delta: -1 }, world({ bpm: 10 }), 0)).toEqual([]); // the floor
    m.handle(release(MaschineButton.SHIFT), w, 0);
    m.handle(release(MaschineButton.TEMPO), w, 0);
    expect(m.handle({ kind: 'nav', delta: 1 }, w, 0)).toEqual([]); // the turn is the pads' again
  });

  it('TAP: three taps set the tempo from their gaps, two never do (owner, 2026-12-26); a long pause starts again', () => {
    const m = new MaschineModes();
    const w = world({ bpm: 120 });
    expect(m.handle(press(MaschineButton.TAP), w, 1000)).toEqual([]);
    expect(m.view(w, 1000).screens[0].overlay?.text).toBe('Tap again');
    expect(m.handle(press(MaschineButton.TAP), w, 1200)).toEqual([]); // 0.2 s apart: not 300 BPM
    expect(m.view(w, 1200).screens[0].overlay?.text).toBe('Tap again');
    const t = 1200 + MASCHINE_TAP_RESET_MS + 1;
    expect(m.handle(press(MaschineButton.TAP), w, t)).toEqual([]);
    expect(m.handle(press(MaschineButton.TAP), w, t + 500)).toEqual([]);
    expect(m.handle(press(MaschineButton.TAP), w, t + 1000)).toEqual([{ kind: 'tempo', bpm: 120 }]);
    expect(m.handle(press(MaschineButton.TAP), w, t + 1350)).toEqual([{ kind: 'tempo', bpm: 133.3 }]);
    expect(m.view(w, t + 1350).screens[0].overlay?.text).toBe('Tempo 133.3');
  });

  it('RESTART takes every lane to the start of its clip, and starts a stopped clock', () => {
    const m = new MaschineModes();
    expect(m.handle(press(MaschineButton.RESTART), world({ running: true }), 0)).toEqual([{ kind: 'restart' }]);
    expect(m.handle(press(MaschineButton.RESTART), world({ running: false }), 0)).toEqual([
      { kind: 'restart' },
      { kind: 'transport', running: true },
    ]);
  });

  it('FIXED VEL: every pad plays at one level until pressed again; it lights while on', () => {
    const m = new MaschineModes();
    const w = world();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    m.handle(press(MaschineButton.FIXED_VEL), w, 0);
    expect(m.view(w, 0).leds[MaschineLed.FIXED_VEL] & 3).toBe(MaschineLedState.Bright);
    expect(m.handle(hit(12, 10), w, 0)).toEqual([{ kind: 'note', lane: 0, midi: 60, velocity: MASCHINE_FIXED_VELOCITY, on: true }]);
    m.handle(press(MaschineButton.FIXED_VEL), w, 0);
    expect(m.handle(hit(13, 10), w, 0)).toEqual([{ kind: 'note', lane: 0, midi: 61, velocity: 10, on: true }]);
  });

  it('SHIFT+CHANNEL goes back a mode', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.SHIFT), world(), 0);
    m.handle(press(MaschineButton.CHANNEL), world(), 0);
    expect(m.mode).toBe('scene');
    m.handle(press(MaschineButton.CHANNEL), world(), 0);
    expect(m.mode).toBe('video');
    m.handle(release(MaschineButton.SHIFT), world(), 0);
    m.handle(press(MaschineButton.CHANNEL), world(), 0);
    expect(m.mode).toBe('scene');
  });
});

describe('VOLUME, SHIFT+knob and touching a knob', () => {
  const vol = (i: number) => ({ moduleId: 'mix', paramId: `ch${i + 1}_volume` });
  const w = () => {
    const out = world({ lanes: Array.from({ length: 8 }, (_, i) => lane({ volume: vol(i) })) });
    (out.lanes as MaschineLaneWorld[])[0] = lane({ volume: vol(0), modules: [mod('vco', 8), mod('vcf', 4)] });
    return out;
  };

  it('VOLUME held: the knobs are the eight lane volumes, and the encoder turns this lane', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.BUTTON_3), w(), 0);
    m.handle(press(MaschineButton.VOLUME), w(), 0);
    const v = m.view(w(), 0);
    expect(v.screens.map((s) => s.title)).toEqual(['VOLUME LANES 1-4', 'VOLUME LANES 5-8']);
    expect(v.knobs[5]).toEqual({ ...vol(5), label: 'Lane 6' });
    expect(m.handle(turn(5, 1), w(), 0)).toEqual([{ kind: 'turn', ...vol(5), delta: 1 }]);
    expect(m.handle({ kind: 'nav', delta: -1 }, w(), 0)).toEqual([{ kind: 'turn', ...vol(2), delta: -1 }]);
    m.handle(release(MaschineButton.VOLUME), w(), 0);
    expect(m.view(w(), 0).knobs[5]).toBeNull();
  });

  it('SHIFT + a knob turns it finely', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.SHIFT), w(), 0);
    expect(m.handle(turn(0, 1), w(), 0)).toEqual([{ kind: 'turn', moduleId: 'vco', paramId: 'vco-p0', delta: 1, fine: true }]);
    m.handle(release(MaschineButton.SHIFT), w(), 0);
    expect(m.handle(turn(0, 1), w(), 0)).toEqual([{ kind: 'turn', moduleId: 'vco', paramId: 'vco-p0', delta: 1 }]);
  });

  it('touching a knob marks its screen for the surface to show it big; it is not a press', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.STEP), w(), 0);
    expect(m.handle(press(MaschineButton.TOUCH_KNOB_6), w(), 0)).toEqual([]);
    const v = m.view(w(), 0);
    expect([v.screens[0].touched, v.screens[1].touched]).toEqual([undefined, 5]);
    m.handle(release(MaschineButton.TOUCH_KNOB_6), w(), 0);
    expect(m.view(w(), 0).screens[1].touched).toBeUndefined();
    // a touch does not say no to "Delete clip?", and with SHIFT held it is no SHIFT tap
    const rec = world({ record: take({ phase: 'recording' }) });
    m.handle(press(MaschineButton.SHIFT), rec, 0);
    m.handle(press(MaschineButton.TOUCH_KNOB_1), rec, 0);
    expect(m.handle(release(MaschineButton.SHIFT), rec, 0)).toEqual([]);
  });
});

describe('NOTE REPEAT: hold it and the held pads repeat', () => {
  const w = world({ bpm: 120 });
  const sixteenth = 125; // ms at 120 bpm

  it('a pad held with NOTE REPEAT plays again every 1/16 at the tempo, letting go half way', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    m.handle(press(MaschineButton.NOTE_REPEAT), w, 0);
    expect(m.view(w, 60_000).screens[1].overlay?.text).toBe('Repeat 1/16');
    expect(m.handle(hit(12, 90), w, 0)).toEqual([{ kind: 'note', lane: 0, midi: 60, velocity: 90, on: true }]);
    expect(m.timed).toBe(true);
    expect(m.tick(w, sixteenth / 2 - 1)).toEqual([]);
    expect(m.tick(w, sixteenth / 2)).toEqual([{ kind: 'note', lane: 0, midi: 60, velocity: 0, on: false }]);
    expect(m.tick(w, sixteenth)).toEqual([{ kind: 'note', lane: 0, midi: 60, velocity: 90, on: true }]);
    // a late tick catches up without a burst
    expect(m.tick(w, 4 * sixteenth)).toEqual([
      { kind: 'note', lane: 0, midi: 60, velocity: 0, on: false },
      { kind: 'note', lane: 0, midi: 60, velocity: 90, on: true },
    ]);
    // let go: the sounding note ends, and nothing more comes
    expect(m.handle(lift(12), w, 4 * sixteenth + 1)).toEqual([{ kind: 'note', lane: 0, midi: 60, velocity: 0, on: false }]);
    expect(m.tick(w, 10 * sixteenth)).toEqual([]);
  });

  it('the encoder picks the rate while it is held; letting go of NOTE REPEAT stops the repeats', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.KEYBOARD), w, 0);
    m.handle(press(MaschineButton.NOTE_REPEAT), w, 0);
    m.handle({ kind: 'nav', delta: -1 }, w, 0);
    expect(MASCHINE_REPEAT_RATES[m.repeatRate]!.label).toBe('1/8T');
    expect(m.keyBase).toBe(60); // the turn was the rate's
    m.handle({ kind: 'nav', delta: -9 }, w, 0); // every detent counts, to the end
    expect(MASCHINE_REPEAT_RATES[m.repeatRate]!.label).toBe('1/4');
    m.handle({ kind: 'nav', delta: 2 }, w, 0);
    expect(MASCHINE_REPEAT_RATES[m.repeatRate]!.label).toBe('1/8T');
    m.handle(hit(12), w, 0);
    m.handle(release(MaschineButton.NOTE_REPEAT), w, 10);
    expect(m.tick(w, 1000)).toEqual([]);
    expect(m.handle(lift(12), w, 1000)).toEqual([{ kind: 'note', lane: 0, midi: 60, velocity: 0, on: false }]);
  });

  it('only where the pads play notes: in PAD view NOTE REPEAT changes nothing', () => {
    const m = new MaschineModes();
    m.handle(press(MaschineButton.NOTE_REPEAT), w, 0);
    expect(m.view(w, 0).leds[MaschineLed.NOTE_REPEAT]).toBe(0);
    expect(m.timed).toBe(false);
  });
});

describe('a clip recording on a red lane is pink (review, 2026-12-24)', () => {
  it('recording and armed pads take the record colour, which is never the lane colour', () => {
    for (let c = 1; c <= 16; c++) expect(recordColour(c)).not.toBe(c);
    const w = world();
    (w.lanes as MaschineLaneWorld[])[0] = lane({
      colorHex: '#d92626',
      clips: ['rec-active', 'rec-armed', ...new Array<ClipPadState>(14).fill('empty')],
    });
    const leds = new MaschineModes().view(w, 0).leds;
    expect(padLed(leds, 0)).toBe(maschineLedByte(MaschineColour.Pink, MaschineLedState.BrightFlash));
    expect(padLed(leds, 1)).toBe(maschineLedByte(MaschineColour.Pink, MaschineLedState.Dim));
  });
});

// CLAP — hand-clap voice. Three decoupled layers into one bus, the kick
// drum's shape applied to a clap:
//
//   1 BURST — the hands: how many, how far apart, how loose, how long each
//             one rings, and how their levels run from first to last.
//   2 NOISE — what a hand is made of: filtered noise, plus a lower BODY band
//             and a high AIR band.
//   3 ROOM  — the tail behind the hands: its length, colour, shape (natural
//             fade to gated reverb), where it starts, and its balance against
//             the hands.
//   BUS     — drive → crush → low cut → tilt → transient shaper → glue →
//             level → ceiling, then a stereo pair beside the mono output.
//
// DSP: packages/dsp/src/lib/clap-dsp.ts. Worklet: packages/dsp/src/clap.ts.
//
// ⚠ THIS MODULE WAS REWORKED IN PLACE, AND OLD RACKS MUST KEEP WORKING.
// The first clap had ten params, five inputs and one mono output. A saved
// rack stores a clap as its type id plus the params the user touched, and its
// cables by port id; there is no migration step. So:
//   * the type id is still `clap`;
//   * the ten original params are BYTE-IDENTICAL (id, default, min, max,
//     curve). Not even widened: clip automation is stored normalised 0..1 and
//     mapped back through the range, so a wider range would move saved
//     automation;
//   * the five original inputs keep their ids and their meaning, and
//     `audio_out` is still there, still mono, still worklet output 0;
//   * every param added by the rework defaults to a value that leaves
//     `audio_out` exactly as it was. packages/dsp/src/lib/
//     clap-dsp.v1-parity.test.ts runs the old code beside the new and requires
//     a difference of exactly zero; clap-saved-rack.test.ts loads a rack file
//     saved with the first clap and checks its cables and params survive.
// Read those before changing a default, a range or a port here.
//
// Trigger semantics (declared): trigger_in edge:'trigger' — ONE clap per
// rising edge (the burst and the accent are latched at that instant);
// per-sample edge-detect in the worklet. choke_in edge:'gate' — damps WHILE
// high. The CLAP pad writes the `strike` param (the press-param pattern), which
// the worklet ORs with trigger_in.

import type { AudioDomainNodeHandle } from '$lib/audio/engine';
import type { AudioModuleDef } from '$lib/audio/module-registry';
import workletUrl from '@patchtogether.live/dsp/dist/clap.js?url';

import { createWorkletNode } from '$lib/audio/worklet-guard';
import { fmtAmount, fmtBipolar, fmtDb, fmtHz, fmtMs } from './kickdrum-format';
import {
  fmtClapColor,
  fmtClapCrush,
  fmtClapDecay,
  fmtClapLowCut,
  fmtClapRoomTone,
  fmtClapSnap,
  fmtClapSpread,
  fmtClapStereo,
  fmtClapWidth,
} from './clap-format';

const PROCESSOR_NAME = 'clap';
const loadedContexts = new WeakSet<BaseAudioContext>();

/** The worklet's audio-rate node inputs, in input-index order. */
const NODE_INPUTS = [
  'trigger_in', 'accent_in', 'tone_cv', 'tail_cv', 'spread_cv', 'choke_in',
] as const;

/** The worklet's outputs, in output-index order: one mono channel each. */
const NODE_OUTPUTS = ['audio_out', 'stereo_l', 'stereo_r'] as const;

export const clapDef: AudioModuleDef = {
  type: 'clap',
  palette: { top: 'Audio modules', sub: 'Full voices' },
  domain: 'audio',
  label: 'clap',
  category: 'sources',
  size: '2u',
  hp: 3,

  inputs: [
    // The STRIKE: one clap per rising edge. Accent is read from accent_in
    // at that exact edge (per-hit latch), and the burst (count, spacing incl.
    // spread_cv, looseness, build) latches at the same instant.
    { id: 'trigger_in', type: 'gate', edge: 'trigger' },
    { id: 'accent_in',  type: 'cv' },
    // The three CVs the first clap had. They are worklet NODE INPUTS with
    // their own octave laws in the DSP (not AudioParam connections), and they
    // stay that way: a saved cable into one of these must do what it did.
    { id: 'tone_cv',    type: 'cv' },
    { id: 'tail_cv',    type: 'cv' },
    { id: 'spread_cv',  type: 'cv' },
    // CHOKE: level-sensitive (damps WHILE high, short ramp) — open-hat style.
    { id: 'choke_in',   type: 'gate', edge: 'gate' },
    // One CV per control → the matching AudioParam (paramTarget), in face
    // order. cvScale follows each param's curve: log for the two log-swept
    // params, discrete for the hand count, linear for the rest.
    { id: 'pulses_cv',      type: 'cv', paramTarget: 'pulses',      cvScale: { mode: 'discrete' } },
    { id: 'loose_cv',       type: 'cv', paramTarget: 'loose',       cvScale: { mode: 'linear' } },
    { id: 'burst_decay_cv', type: 'cv', paramTarget: 'burst_decay', cvScale: { mode: 'log' } },
    { id: 'build_cv',       type: 'cv', paramTarget: 'build',       cvScale: { mode: 'linear' } },
    { id: 'color_cv',       type: 'cv', paramTarget: 'color',       cvScale: { mode: 'linear' } },
    { id: 'width_cv',       type: 'cv', paramTarget: 'width',       cvScale: { mode: 'linear' } },
    { id: 'body_cv',        type: 'cv', paramTarget: 'body',        cvScale: { mode: 'linear' } },
    { id: 'air_cv',         type: 'cv', paramTarget: 'air',         cvScale: { mode: 'linear' } },
    { id: 'snap_cv',        type: 'cv', paramTarget: 'snap',        cvScale: { mode: 'linear' } },
    { id: 'room_tone_cv',   type: 'cv', paramTarget: 'room_tone',   cvScale: { mode: 'linear' } },
    { id: 'room_gate_cv',   type: 'cv', paramTarget: 'room_gate',   cvScale: { mode: 'linear' } },
    { id: 'room_early_cv',  type: 'cv', paramTarget: 'room_early',  cvScale: { mode: 'linear' } },
    { id: 'drive_cv',       type: 'cv', paramTarget: 'drive',       cvScale: { mode: 'linear' } },
    { id: 'crush_cv',       type: 'cv', paramTarget: 'crush',       cvScale: { mode: 'linear' } },
    { id: 'low_cut_cv',     type: 'cv', paramTarget: 'low_cut',     cvScale: { mode: 'log' } },
    { id: 'tilt_cv',        type: 'cv', paramTarget: 'tilt',        cvScale: { mode: 'linear' } },
    { id: 'attack_cv',      type: 'cv', paramTarget: 'attack',      cvScale: { mode: 'linear' } },
    { id: 'sustain_cv',     type: 'cv', paramTarget: 'sustain',     cvScale: { mode: 'linear' } },
    { id: 'glue_cv',        type: 'cv', paramTarget: 'glue',        cvScale: { mode: 'linear' } },
    { id: 'level_cv',       type: 'cv', paramTarget: 'level',       cvScale: { mode: 'linear' } },
    { id: 'stereo_cv',      type: 'cv', paramTarget: 'stereo',      cvScale: { mode: 'linear' } },
    { id: 'ceiling_cv',     type: 'cv', paramTarget: 'ceiling',     cvScale: { mode: 'linear' } },
  ],
  outputs: [
    // `audio_out` stays FIRST and stays mono, and is otherwise untouched: it
    // is the jack every rack saved with the first clap is patched from.
    //
    // ⚠ WHY THE PAIR IS `stereo_l` / `stereo_r` AND NOT THE KICK'S `audio_l` /
    // `audio_r`. A jack prints its id with the `_out` suffix stripped, so the
    // mono jack reads AUDIO. A stereo pair collapses to ONE jack named from the
    // stem its two ids share — and `audio_l` + `audio_r` share `audio`, which
    // also reads AUDIO. Two jacks called AUDIO on one rail, one mono and one
    // stereo, is exactly what stereo-jack-collapse.test.ts refuses (and a
    // `label` on the def would not fix it: the patch panel prints from the id).
    // The kick and the snare have no mono jack, so they never meet this. Here
    // the pair is named for what it is: the panel shows AUDIO and STEREO.
    { id: 'audio_out', type: 'audio' },
    { id: 'stereo_l',  type: 'audio' },
    { id: 'stereo_r',  type: 'audio' },
  ],
  // Declared L/R pair: a cable from one leg offers its sibling.
  stereoPairs: [['stereo_l', 'stereo_r']],

  params: [
    // ── THE FIRST CLAP'S TEN PARAMS. Do not change id, default, min, max or
    // curve on any of these (see the header). `format` is display only. ──
    { id: 'pulses', label: 'Pulses', defaultValue: 3,    min: 2,   max: 5,    curve: 'discrete' },
    { id: 'spread', label: 'Spread', defaultValue: 10,   min: 4,   max: 25,   curve: 'log',    units: 'ms', format: fmtClapSpread },
    { id: 'tone',   label: 'Tone',   defaultValue: 1000, min: 400, max: 3000, curve: 'log',    units: 'Hz', format: fmtHz },
    { id: 'width',  label: 'Width',  defaultValue: 0.5,  min: 0,   max: 1,    curve: 'linear', format: fmtClapWidth },
    { id: 'tail',   label: 'Tail',   defaultValue: 150,  min: 30,  max: 800,  curve: 'log',    units: 'ms', format: fmtMs },
    { id: 'color',  label: 'Color',  defaultValue: 0.15, min: 0,   max: 1,    curve: 'linear', format: fmtClapColor },
    { id: 'snap',   label: 'Snap',   defaultValue: 0.5,  min: 0,   max: 1,    curve: 'linear', format: fmtClapSnap },
    { id: 'drive',  label: 'Drive',  defaultValue: 0.2,  min: 0,   max: 1,    curve: 'linear', format: fmtAmount },
    { id: 'level',  label: 'Level',  defaultValue: 0,    min: -24, max: 12,   curve: 'linear', units: 'dB', format: fmtDb },
    // The card's manual CLAP pad (held 0/1; the worklet ORs it with
    // trigger_in — its rising edge fires exactly one clap).
    { id: 'strike', label: 'Clap',   defaultValue: 0,    min: 0,   max: 1,    curve: 'discrete' },

    // ── ADDED BY THE REWORK. Each default leaves `audio_out` exactly as the
    // first clap made it (STEREO only ever reaches the left/right pair). ──
    // Burst
    { id: 'loose',       label: 'Loose',     defaultValue: 0,   min: 0,    max: 1,    curve: 'linear', format: fmtAmount },
    { id: 'burst_decay', label: 'Decay',     defaultValue: 1,   min: 0.25, max: 4,    curve: 'log',    format: fmtClapDecay },
    { id: 'build',       label: 'Build',     defaultValue: 0,   min: -1,   max: 1,    curve: 'linear', format: fmtBipolar },
    // Noise
    { id: 'body',        label: 'Body',      defaultValue: 0,   min: 0,    max: 1,    curve: 'linear', format: fmtAmount },
    { id: 'air',         label: 'Air',       defaultValue: 0,   min: 0,    max: 1,    curve: 'linear', format: fmtAmount },
    // Room
    { id: 'room_tone',   label: 'Room Tone', defaultValue: 0,   min: -1,   max: 1,    curve: 'linear', format: fmtClapRoomTone },
    { id: 'room_gate',   label: 'Gate',      defaultValue: 0,   min: 0,    max: 1,    curve: 'linear', format: fmtAmount },
    { id: 'room_early',  label: 'Early',     defaultValue: 0,   min: 0,    max: 1,    curve: 'linear', format: fmtAmount },
    // Bus
    { id: 'crush',       label: 'Crush',     defaultValue: 0,   min: 0,    max: 1,    curve: 'linear', format: fmtClapCrush },
    { id: 'low_cut',     label: 'Low Cut',   defaultValue: 20,  min: 20,   max: 1000, curve: 'log',    units: 'Hz', format: fmtClapLowCut },
    { id: 'tilt',        label: 'Tilt',      defaultValue: 0,   min: -1,   max: 1,    curve: 'linear', format: fmtBipolar },
    { id: 'attack',      label: 'Attack',    defaultValue: 0,   min: -1,   max: 1,    curve: 'linear', format: fmtBipolar },
    { id: 'sustain',     label: 'Sustain',   defaultValue: 0,   min: -1,   max: 1,    curve: 'linear', format: fmtBipolar },
    { id: 'glue',        label: 'Glue',      defaultValue: 0,   min: 0,    max: 1,    curve: 'linear', format: fmtAmount },
    { id: 'ceiling',     label: 'Ceiling',   defaultValue: 0,   min: 0,    max: 1,    curve: 'linear', format: fmtAmount },
    { id: 'stereo',      label: 'Stereo',    defaultValue: 0.5, min: 0,    max: 1,    curve: 'linear', format: fmtClapStereo },
  ],

  // ── RACKLINE face. UI CURATION ONLY, outside the I/O contract — see
  // ModuleFace in $lib/graph/types.
  //
  // WHAT THIS MODULE IS, in one sentence: three layers you set separately (the
  // hands, the noise they are made of, the room behind them), then one bus.
  //
  // ⚠ `order` and `pages` ANSWER DIFFERENT QUESTIONS. `order` is a PRIORITY
  // ranking for the tiers that show a SUBSET; `pages` is FUNCTION order for the
  // one tier that shows EVERYTHING. They disagree here on purpose.
  //
  // THE TIER LADDER (glyph 'scope' ⇒ mini 1 / compact 2 / plate 6):
  //   mini    (1)   SPREAD — the identity knob: it sets the gap between hands,
  //                 how long each rings, and when the room starts.
  //   compact (2)   + PULSES. Spread means little without the hand count.
  //   plate   (6)   + SNAP, TONE, WIDTH, TAIL — the hands/room balance, the
  //                 band, and the room's length.
  //   dock          everything, in the five bands below, under a hero.
  //
  // ⚠ RANKS 1–6 ARE THE FIRST CLAP'S, UNCHANGED. The lane plate is the part of
  // this face people already know, and the rework added depth, not a new
  // identity. Everything new is rank 7+ and therefore dock-only.
  //
  // ⚠ THE AUDITION RANKS 7, NOT 6 — the kickdrum/tomtom precedent. A momentary
  // pad in a 46 px lane knob column is a bare glyph, and rank 7 is where the
  // faceplate reads it anyway. The hero slot promotes it to the top of the
  // dock, which is where a voice that makes NO SOUND AT ALL until something
  // strikes it needs its pad.
  face: {
    order: [
      // ── the lane budget: ranks 1–6, and it ends HERE ──
      'spread', 'pulses', 'snap',
      'tone', 'width', 'tail',
      // ── dock-only tail, in FACEPLATE reading order ──
      'strike',
      // THE HERO PICTURE. A panel's first legal rank is 7 (module-face-lint
      // fails any panel SELECTED at a lane tier).
      'clap-hero-{n}',
      // burst
      'loose', 'burst_decay', 'build',
      // noise
      'color', 'body', 'air',
      // room
      'room_tone', 'room_gate', 'room_early',
      // bus, in DSP order
      'drive', 'crush', 'low_cut', 'tilt',
      'attack', 'sustain', 'glue', 'level', 'stereo', 'ceiling',
    ],
    // FUNCTION order: the three layers in the order the sound is made, then
    // the bus in two bands split where the kick splits its own — tone-shaping
    // stages first, dynamics and output second. Five bands, under the tab-rail
    // threshold (DOCK_TAB_MIN_BANDS = 7).
    //
    // ⚠ THE THREE PROMOTED KEYS ARE LISTED IN BAND 1, and they must be.
    // `face.hero` does not ADD a cell — it MOVES one, and `heroFacePlan` can
    // only move a key some band already claims.
    //
    // ⚠ PAGE IDS ARE CHECKED AGAINST THE CURATED REAR GROUP IDS. The rear's
    // leading group is 'voice'; no page may be called that.
    pages: [
      {
        id: 'burst',
        label: '1 · burst — the hands',
        hint: 'How many hands, how far apart, how loose, how long each one rings. The count and the timing are fixed at the moment of the hit.',
        controls: ['clap-hero-{n}', 'strike', 'spread', 'pulses', 'loose', 'burst_decay', 'build'],
      },
      {
        id: 'noise',
        label: '2 · noise — the material',
        hint: 'What a hand is made of: filtered noise. COLOR darkens it, TONE and WIDTH set the band, BODY adds weight under it and AIR adds sizzle over it.',
        controls: ['color', 'tone', 'width', 'body', 'air'],
      },
      {
        id: 'room',
        label: '3 · room — the tail',
        hint: 'What follows the hands. TAIL is how long, SNAP is how much of it you hear, GATE turns the fade into a held-then-cut gated reverb.',
        controls: ['tail', 'snap', 'room_tone', 'room_gate', 'room_early'],
      },
      {
        id: 'drive',
        label: 'bus · drive · tone',
        hint: 'Dirt and tone for the whole clap, in this order: drive, crush, low cut, tilt.',
        controls: ['drive', 'crush', 'low_cut', 'tilt'],
      },
      {
        id: 'dynamics',
        label: 'bus · dynamics · out',
        hint: 'Shape the hit and the tail, press them together, then set the level, the width and how hard it runs into the final clip.',
        controls: ['attack', 'sustain', 'glue', 'level', 'stereo', 'ceiling'],
        clusters: [
          { label: 'transient · glue', controls: ['attack', 'sustain', 'glue'] },
          // CEILING sits with LEVEL and STEREO because it is what they run
          // INTO: level and the side both feed the per-channel clip.
          { label: 'level · stereo · ceiling', controls: ['level', 'stereo', 'ceiling'] },
        ],
      },
    ],
    glyph: 'scope',
    // STRIKE is a PAD, not a value: the worklet ORs this param with trigger_in
    // and fires on the RISING EDGE, so the control must press-and-release. Its
    // ParamDef shape is IDENTICAL to a latching switch's, which is why the
    // intent is DECLARED here — and why the shell's press path writes the
    // ENGINE only, never the Y.Doc ($lib/audio/momentary-params: a rack must
    // not be saveable with the pad held down).
    momentary: ['strike'],

    title: 'Voice',
    hint:
      'Three layers into one bus: the hands, the noise they are made of, and ' +
      'the room behind them. Then drive, tone, dynamics and a stereo pair.',

    // THE HERO. SPREAD leads because it is the only knob that moves three
    // things at once; the pad rides beside it because this voice is SILENT
    // until something strikes it; the graph shows what the voice IS before
    // you strike it.
    hero: {
      cell: 'clap-hero-{n}',
      control: 'spread',
      action: 'strike',
    },

    // REAR CARD curation (rear-card-model).
    //   * the leading band holds the three jacks that PLAY the voice rather
    //     than set it: strike it, weight the strike, cut it short.
    //   * the dynamics band carries six CV holes, split the way the front
    //     clusters split the same six controls.
    //   * audioRate = the CVs that are read AND USED per sample with no
    //     smoothing: TONE_CV and TAIL_CV (worklet node inputs evaluated inside
    //     the sample loop). SPREAD_CV is read per sample but LATCHED at the
    //     strike, so it is not ticked. Every per-param CV lands on an 80 Hz
    //     smoothed AudioParam — control-rate by construction.
    rear: {
      groups: [
        { id: 'voice', label: 'strike · accent · choke', ports: ['trigger_in', 'accent_in', 'choke_in'] },
      ],
      clusters: [
        { group: 'dynamics', label: 'transient · glue', ports: ['attack_cv', 'sustain_cv', 'glue_cv'] },
        { group: 'dynamics', label: 'level · stereo · ceiling', ports: ['level_cv', 'stereo_cv', 'ceiling_cv'] },
      ],
      audioRate: ['tone_cv', 'tail_cv'],
    },
  },

  // THE ONE BESPOKE CELL THIS FACE NEEDS — the burst + room graph promoted
  // into the hero slot. Everything else is declared data the shared platform
  // paints.
  controlFamilies: [
    { id: 'clap-hero', label: 'Burst + room envelope', kind: 'cell', testidPrefix: 'clap-hero' },
  ],

  // ── DOCS. Owner asked for plain words here: short sentences, say what each
  // control does to the sound. Keep it that way when you add one.
  docs: {
    blurb: 'Hand clap drum sound',
    explanation:
      "A hand-clap voice. It is built from three layers that you set on their own, and one output bus after them. The BURST is the hands: a few short hits, a few milliseconds apart. The NOISE is what each hit is made of: filtered noise, with extra weight below and sizzle above if you want them. The ROOM is the tail that comes after the hands. Then the whole clap goes through drive, crush, a low cut, tilt, a transient shaper, a compressor and a final soft clip. It can do a tight machine clap, a loose group clap where no two hits are the same, a long gated-reverb clap and a finger snap. The defaults are the classic three-hit analog clap. It makes no sound until you trigger it: patch a trigger or gate into TRIGGER, or press the CLAP pad. There is a stereo pair, where the hands sit in different places and the room is wide, and a mono output. Some places to start. Machine clap: Pulses 4 or 5, Spread near 5 ms, Tone near 2 kHz, Color 0, Snap up. Group clap: Loose around 0.6, Pulses 5, Spread 15 ms, Stereo up. Gated reverb: Tail 500 ms or more, Gate near 1, Snap around 0.3. Finger snap: Pulses 2, Spread 4 ms, Snap near the top, Tail short, Width low, Tone high, a little Air.",
    inputs: {
      trigger_in:
        "Plays the clap. Each rising edge fires one clap. It does not matter how long the signal stays high: this is a trigger, not a hold. The number of hands, their timing and the accent are all read at that moment. Patch a sequencer, a drum lane or a clock here.",
      accent_in:
        "How hard this hit is, from 0 to 1. It is read once, at the moment of the trigger, and ignored between hits. A harder hit is louder and also excites the room more, so it sounds bigger and not only louder.",
      tone_cv:
        "Moves TONE. One volt up raises the pitch of the noise by an octave and a half, one volt down lowers it by the same. A swing of plus and minus one volt covers the whole knob. It is read all the time, so an envelope or audio here changes the tone while the clap is sounding.",
      tail_cv:
        "Moves TAIL. One volt up makes the room four times as long, one volt down makes it a quarter as long. It is read all the time, so you can open or shut the room while it rings.",
      spread_cv:
        "Moves SPREAD. Plus and minus one volt covers the whole knob. It is read once, at the moment of the trigger, so a slow LFO here gives each clap a slightly different timing.",
      choke_in:
        "Cuts the clap short. While this is high the sound fades out fast, in about 30 ms. When it goes low again the voice comes back smoothly. Hold it high to mute a long tail, or let another drum's gate cut this one off. It does not play the clap.",
      pulses_cv:
        "CV for PULSES. Plus and minus one volt covers the whole range, in whole hands. Read at the moment of the trigger.",
      loose_cv:
        "CV for LOOSE. Plus and minus one volt covers the whole knob, around where the knob is set. Read at the moment of the trigger.",
      burst_decay_cv:
        "CV for DECAY. Plus and minus one volt covers the whole knob, around where the knob is set.",
      build_cv:
        "CV for BUILD. Plus and minus one volt covers the whole knob, around where the knob is set. Read at the moment of the trigger.",
      color_cv:
        "CV for COLOR. Plus and minus one volt covers the whole knob, around where the knob is set.",
      width_cv:
        "CV for WIDTH. Plus and minus one volt covers the whole knob, around where the knob is set.",
      body_cv:
        "CV for BODY. Plus and minus one volt covers the whole knob, around where the knob is set.",
      air_cv:
        "CV for AIR. Plus and minus one volt covers the whole knob, around where the knob is set.",
      snap_cv:
        "CV for SNAP. Plus and minus one volt covers the whole knob, around where the knob is set. Use it to push the room forward on some hits and pull it back on others.",
      room_tone_cv:
        "CV for ROOM TONE. Plus and minus one volt covers the whole knob, around where the knob is set.",
      room_gate_cv:
        "CV for GATE. Plus and minus one volt covers the whole knob, around where the knob is set.",
      room_early_cv:
        "CV for EARLY. Plus and minus one volt covers the whole knob, around where the knob is set. Read at the moment of the trigger.",
      drive_cv:
        "CV for DRIVE. Plus and minus one volt covers the whole knob, around where the knob is set.",
      crush_cv:
        "CV for CRUSH. Plus and minus one volt covers the whole knob, around where the knob is set.",
      low_cut_cv:
        "CV for LOW CUT. Plus and minus one volt covers the whole knob, around where the knob is set.",
      tilt_cv:
        "CV for TILT. Plus and minus one volt covers the whole knob, around where the knob is set.",
      attack_cv:
        "CV for ATTACK. Plus and minus one volt covers the whole knob, around where the knob is set.",
      sustain_cv:
        "CV for SUSTAIN. Plus and minus one volt covers the whole knob, around where the knob is set.",
      glue_cv:
        "CV for GLUE. Plus and minus one volt covers the whole knob, around where the knob is set.",
      level_cv:
        "CV for LEVEL. Plus and minus one volt covers the whole knob, around where the knob is set. An envelope here works as a volume control that runs into the final clip.",
      stereo_cv:
        "CV for STEREO. Plus and minus one volt covers the whole knob, around where the knob is set. It only changes the stereo pair, not the mono output.",
      ceiling_cv:
        "CV for CEILING. Plus and minus one volt covers the whole knob, around where the knob is set.",
    },
    outputs: {
      audio_out:
        "The clap in mono. This is the original output. A rack made before the stereo pair was added is patched from here, and it sounds the same as it did. STEREO does not change this output.",
      stereo_l:
        "The left side of the stereo pair. The hands sit at different places between left and right, and the room is different in each speaker. How far apart is set by STEREO. Mix left and right together and you get the mono clap back, as long as the final clip is not working hard.",
      stereo_r:
        "The right side of the stereo pair. Patch it together with STEREO L. At STEREO 0 it is the same signal as STEREO L and as the mono output.",
    },
    controls: {
      pulses: "How many hands clap: 2 to 5. Three is the classic clap. Four or five is a denser machine clap. Two is a tight flam, or a snap. The last hand always rings twice as long as the others. Read at the moment of the trigger.",
      spread: "The gap between one hand and the next, from 4 to 25 ms. Short and the hands blur into one thick crack. Long and you hear each hand on its own, like a few people clapping. It also sets how long each hand rings and when the room starts, so it changes the size of the whole clap. Read at the moment of the trigger.",
      tone: "The pitch of the noise, from 400 Hz to 3 kHz. Low is a soft dark pat. Around 1 kHz is the classic clap. High is a bright crack. The room follows it.",
      width: "How narrow the band of noise is. Low is narrow: it rings and almost has a note. High is wide: a broad splash of noise. The loudness stays about the same across the knob.",
      tail: "How long the room rings after the hands, from 30 to 800 ms. Short is a dry clap in a small space. Long is a hall.",
      color: "Darkens the noise before it is filtered. At 0 the noise is bright and white. Turn it up and the whole clap gets darker and heavier, room included. The loudness stays about the same.",
      snap: "The balance between the hands and the room. All the way up is the hands only: dry and short. All the way down is the room only: a soft wash with no crack. The middle is both.",
      drive: "Saturation for the whole clap. Low is clean. Higher makes it thicker and louder, and rounds off the peaks. It also narrows the stereo picture a little, because the hands are pushed into the same clip.",
      level: "Output volume in dB. It comes before the final clip, so turning it up a lot makes the clap more saturated, not just louder.",
      strike: "The CLAP pad. Press it to hear one clap. Holding it does not repeat the clap. It is there so you can set the sound up without patching a trigger. While you hold it, triggers coming in on TRIGGER are blocked until you let go. A press lands on the next audio block, a few milliseconds later at most.",
      loose: "Makes the hands human. At 0 every hand lands exactly on time and every clap is identical. Turn it up and each hand lands a little early or late, at its own level, with its own tone and its own place between left and right, and every clap is different from the last. The first hand always stays on the beat. Read at the moment of the trigger.",
      burst_decay: "How long each hand rings, compared with the gap to the next hand. At ×1 a hand dies away just as the next one lands, which is the classic clap. Lower and there is a gap of silence between hands, so they sound sharper and more separate. Higher and the hands run into each other, so the clap sounds thicker and smoother.",
      build: "The loudness of the hands from first to last. In the middle they are all the same. Turn it up and the first hands are quiet and the clap swells into the last one. Turn it down and the first hand is the loudest and the rest fall away. Read at the moment of the trigger.",
      body: "Adds a second band of noise lower down, a bit more than an octave under TONE. It gives the clap weight and chest. At 0 it is off.",
      air: "Adds bright noise above 6 kHz to the hands. It gives the clap sizzle and makes it cut through. It still works when COLOR is dark. It is mostly in the hands, not the room. At 0 it is off.",
      room_tone: "The colour of the room. In the middle it is the classic clap. Turn it down and the room is darker and duller than the hands. Turn it up and the room is as bright as the hands. The loudness of the room stays about the same.",
      room_gate: "Changes how the room ends. At 0 it fades away naturally. Turn it up and the room stays loud for most of its length and then cuts off quickly. All the way up is the 1980s gated-reverb clap. TAIL still sets how long it is.",
      room_early: "When the room starts. At 0 it starts with the last hand, so the hands stay clear. Turn it up and the room starts sooner. All the way up it starts with the first hand, and the hands are washed in room from the start. Read at the moment of the trigger.",
      crush: "Plays the clap back at a lower sample rate, like an old sampler. At 0 it is off. A little adds grit to the top end. A lot makes it crunchy and metallic. The readout shows the sample rate.",
      low_cut: "Removes the low end below the frequency you set, from 20 Hz to 1 kHz. At the bottom it is off. Use it to make room for a kick or snare, or to thin the clap out.",
      tilt: "Tips the tone of the whole clap. Up is brighter and thinner. Down is darker and fuller. The middle is flat.",
      attack: "Changes how hard the start of the clap hits. Up makes the hands punchier. Down softens them and pushes the clap back. The tail is left alone. The middle is off.",
      sustain: "Changes how loud the tail is after the hit. Up brings the room forward and makes the clap seem longer. Down makes it tighter and drier. The hit itself is left alone. The middle is off.",
      glue: "A compressor. It holds the loud hit back and brings the quiet tail up, so the clap sounds denser and more like one piece. At 0 it is off.",
      ceiling: "How hard the clap is pushed into the final soft clip. At 0 only loud settings reach the clip. Turn it up and the clap gets louder, flatter and more aggressive. Each output is clipped on its own, so nothing leaves the module above full level.",
      stereo: "How wide the stereo pair is. At 0 both sides are the mono clap. Turn it up and the hands move apart, some to the left and some to the right with the last one in the centre, and the room becomes different in each speaker. It does not change the mono output.",
      "clap-hero-{n}": "A picture of the clap before you play it. The spikes are the hands. There is one spike for each hand, spaced by SPREAD, and the last one is longer. Their heights follow BUILD, and how far each one falls before the next follows DECAY. The dashed curve is the room. It starts where EARLY puts it, lasts as long as TAIL, and takes the held-then-cut shape when you turn GATE up. SNAP sets how tall the hands and the room are against each other, so the picture shows the balance you will hear. The dotted orange line marks where the room starts. The dotted grey line marks where the whole clap has died away. The picture moves as you turn the knobs. The button switches between a short view and a long view for long tails. That button only changes your own screen. It is not saved with the rack and other people do not see it. The picture shows where the knobs are. It does not show CV coming in on the jacks, and it does not show what LOOSE will do, because that is different on every hit.",
    },
  },

  async factory(ctx, node): Promise<AudioDomainNodeHandle> {
    if (!loadedContexts.has(ctx)) {
      await ctx.audioWorklet.addModule(workletUrl);
      loadedContexts.add(ctx);
    }

    // 6 audio-rate node inputs (NODE_INPUTS, by index) and THREE mono outputs
    // (NODE_OUTPUTS, by index). Output 0 is `audio_out`, as it always was.
    // Each jack gets its own worklet output, so no two ports share a node
    // output and the pair cannot collapse to one channel downstream.
    const worklet = createWorkletNode(node, ctx, PROCESSOR_NAME, {
      numberOfInputs: NODE_INPUTS.length,
      numberOfOutputs: NODE_OUTPUTS.length,
      outputChannelCount: NODE_OUTPUTS.map(() => 1),
    });

    // Keep the worklet alive with a single 0-offset silence source on every
    // input, so it processes blocks (and can be struck immediately) even
    // when nothing is patched yet. One ConstantSource, one connection each.
    const silence = ctx.createConstantSource();
    silence.offset.value = 0;
    silence.start();
    for (let i = 0; i < NODE_INPUTS.length; i++) silence.connect(worklet, 0, i);

    // Set initial params from the persisted node state (or defaults). A rack
    // saved with the first clap has no value for the params added since, so
    // those land on their defaults — which is what keeps it sounding the same.
    const params = worklet.parameters as unknown as Map<string, AudioParam>;
    const initial = node.params ?? {};
    for (const def of clapDef.params) {
      const v = initial[def.id] ?? def.defaultValue;
      params.get(def.id)?.setValueAtTime(v, ctx.currentTime);
    }

    const inputsMap = new Map<string, { node: AudioNode; input: number; param?: AudioParam }>();
    NODE_INPUTS.forEach((id, i) => inputsMap.set(id, { node: worklet, input: i }));
    // Per-control CV → AudioParam routing, derived from the def so the ports
    // and the wiring cannot disagree. `input: 0` is an unused placeholder; the
    // engine routes onto the AudioParam named by `param` (with the port's
    // cvScale applied).
    for (const port of clapDef.inputs) {
      if (!port.paramTarget) continue;
      const param = params.get(port.paramTarget);
      if (!param) continue;
      inputsMap.set(port.id, { node: worklet, input: 0, param });
    }

    const outputsMap = new Map<string, { node: AudioNode; output: number }>();
    NODE_OUTPUTS.forEach((id, i) => outputsMap.set(id, { node: worklet, output: i }));

    return {
      domain: 'audio',
      inputs: inputsMap,
      outputs: outputsMap,
      setParam(paramId, value) {
        params.get(paramId)?.setValueAtTime(value, ctx.currentTime);
      },
      readParam(paramId) {
        return params.get(paramId)?.value;
      },
      dispose() {
        try { silence.stop(); } catch { /* already stopped */ }
        try { silence.disconnect(); } catch { /* */ }
        try { worklet.disconnect(); } catch { /* */ }
      },
    };
  },
};

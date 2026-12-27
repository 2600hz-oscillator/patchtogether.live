// CYMBAL — closed hat, open hat and crash from ONE resonant metal model.
//
// The DSP is packages/dsp/src/cymbal.ts (worklet) + lib/cymbal-dsp.ts (core);
// the header of the core explains the model and why it was chosen. In short:
//
//   METAL  six square oscillators at clashing ratios (the TR-808's own six at
//          the defaults), ring-modulated and mixed with white noise
//   TONE   three resonant band-pass filters around COLOR, each band with its
//          own decay, so the sound darkens as it fades
//   STRIKE closed / open / crash are that same model struck three ways
//   OUT    drive → high-pass → stereo width → level → soft bound
//
// TWO BODIES. The model runs twice inside the worklet: a HAT body that closed
// and open share (so a closed hit cuts off a ringing open hat), and a CRASH
// body (so a crash rings on while the hats play).
//
// HOW A PLAYER PICKS THE SOUND. Three dedicated trigger inputs (closed_in,
// open_in, crash_in) for a drum sequencer with one lane per sound, PLUS a
// general trigger_in that plays whichever articulation the VOICE switch (or
// voice_cv) selects, for a single-lane sequencer or a clip. trigger_in is the
// FIRST input on purpose: clip auto-wiring patches the first gate input.
//
// Trigger/gate semantics (declared per port, per AGENTS.md):
//   trigger_in / closed_in / open_in / crash_in  edge:'trigger' — one hit per
//     rising edge, compared per sample in the worklet.
//   choke_in  edge:'gate' — level-sensitive: damps WHILE high.
//
// Outputs are SEPARATE audio_l / audio_r ports (one stereo worklet output
// through a ChannelSplitter — the kickdrum idiom) so the width survives
// downstream patching; stereoPairs lets the engine auto-pair them.

import { pulseTriggerNow } from '$lib/audio/gate-trigger';
import type { AudioDomainNodeHandle } from '$lib/audio/engine';
import type { AudioModuleDef } from '$lib/audio/module-registry';
import workletUrl from '@patchtogether.live/dsp/dist/cymbal.js?url';
import { createWorkletNode } from '$lib/audio/worklet-guard';
// Readouts: every continuous control prints its value under the dial in its
// own unit. These are the drum family's shared formatters.
import { fmtAmount, fmtDb, fmtHz, fmtMs, fmtSemitones } from './kickdrum-format';

const PROCESSOR_NAME = 'cymbal';
const loadedContexts = new WeakSet<BaseAudioContext>();

/** Worklet input indices (must match packages/dsp/src/cymbal.ts). */
const IN_TRIGGER = 0;
const IN_CLOSED = 1;
const IN_OPEN = 2;
const IN_CRASH = 3;
const IN_ACCENT = 4;
const IN_CHOKE = 5;
const IN_PITCH = 6;
const NODE_INPUTS = 7;

export const cymbalDef: AudioModuleDef = {
  type: 'cymbal',
  palette: { top: 'Audio modules', sub: 'Full voices' },
  domain: 'audio',
  label: 'cymbal',
  category: 'sources',
  size: '4u',
  hp: 2,

  inputs: [
    // The general strike: plays the articulation VOICE selects. FIRST, so clip
    // auto-wiring (which takes the first gate input) lands here.
    { id: 'trigger_in', type: 'gate', edge: 'trigger' },
    // One input per sound, for a sequencer with a lane each.
    { id: 'closed_in',  type: 'gate', edge: 'trigger' },
    { id: 'open_in',    type: 'gate', edge: 'trigger' },
    { id: 'crash_in',   type: 'gate', edge: 'trigger' },
    // Read once per hit, at the strike.
    { id: 'accent_in',  type: 'cv' },
    // Level-sensitive damp: a hand on the cymbal.
    { id: 'choke_in',   type: 'gate', edge: 'gate' },
    // 1V/oct — transposes oscillators and filters together.
    { id: 'pitch_cv',   type: 'cv' },
    // Per-control CV for every knob (the kickdrum convention): −1..+1 sweeps
    // the target's full range centred on the knob. cvScale matches the curve.
    { id: 'voice_cv',        type: 'cv', paramTarget: 'voice',        cvScale: { mode: 'discrete' } },
    { id: 'tune_cv',         type: 'cv', paramTarget: 'tune',         cvScale: { mode: 'log' } },
    { id: 'spread_cv',       type: 'cv', paramTarget: 'spread',       cvScale: { mode: 'linear' } },
    { id: 'ring_cv',         type: 'cv', paramTarget: 'ring',         cvScale: { mode: 'linear' } },
    { id: 'noise_cv',        type: 'cv', paramTarget: 'noise',        cvScale: { mode: 'linear' } },
    { id: 'color_cv',        type: 'cv', paramTarget: 'color',        cvScale: { mode: 'log' } },
    { id: 'reso_cv',         type: 'cv', paramTarget: 'reso',         cvScale: { mode: 'linear' } },
    { id: 'body_cv',         type: 'cv', paramTarget: 'body',         cvScale: { mode: 'linear' } },
    { id: 'air_cv',          type: 'cv', paramTarget: 'air',          cvScale: { mode: 'linear' } },
    { id: 'damp_cv',         type: 'cv', paramTarget: 'damp',         cvScale: { mode: 'linear' } },
    { id: 'closed_decay_cv', type: 'cv', paramTarget: 'closed_decay', cvScale: { mode: 'log' } },
    { id: 'open_decay_cv',   type: 'cv', paramTarget: 'open_decay',   cvScale: { mode: 'log' } },
    { id: 'crash_decay_cv',  type: 'cv', paramTarget: 'crash_decay',  cvScale: { mode: 'log' } },
    { id: 'snap_cv',         type: 'cv', paramTarget: 'snap',         cvScale: { mode: 'linear' } },
    { id: 'crash_tune_cv',   type: 'cv', paramTarget: 'crash_tune',   cvScale: { mode: 'linear' } },
    { id: 'bloom_cv',        type: 'cv', paramTarget: 'bloom',        cvScale: { mode: 'linear' } },
    { id: 'wash_cv',         type: 'cv', paramTarget: 'wash',         cvScale: { mode: 'linear' } },
    { id: 'drive_cv',        type: 'cv', paramTarget: 'drive',        cvScale: { mode: 'linear' } },
    { id: 'hpf_cv',          type: 'cv', paramTarget: 'hpf',          cvScale: { mode: 'log' } },
    { id: 'width_cv',        type: 'cv', paramTarget: 'width',        cvScale: { mode: 'linear' } },
    { id: 'level_cv',        type: 'cv', paramTarget: 'level',        cvScale: { mode: 'linear' } },
  ],
  outputs: [
    { id: 'audio_l', type: 'audio' },
    { id: 'audio_r', type: 'audio' },
  ],
  stereoPairs: [['audio_l', 'audio_r']],

  // Ranges and defaults are the worklet's PARAM_TABLE (cymbal.test.ts holds
  // the two together). Every continuous control carries a `format`; VOICE is a
  // three-state switch and names its own position through `options`.
  params: [
    {
      id: 'voice', label: 'Voice', defaultValue: 0, min: 0, max: 2, curve: 'discrete',
      options: [
        { value: 0, label: 'CLOSED', title: 'TRIG and STRIKE play a closed hat' },
        { value: 1, label: 'OPEN',   title: 'TRIG and STRIKE play an open hat' },
        { value: 2, label: 'CRASH',  title: 'TRIG and STRIKE play a crash' },
      ],
    },
    // ── METAL ──
    { id: 'tune',         label: 'Tune',       defaultValue: 205,  min: 100,  max: 1000,  curve: 'log',    units: 'Hz', format: fmtHz },
    { id: 'spread',       label: 'Spread',     defaultValue: 0.5,  min: 0,    max: 1,     curve: 'linear', format: fmtAmount },
    { id: 'ring',         label: 'Ring',       defaultValue: 0.35, min: 0,    max: 1,     curve: 'linear', format: fmtAmount },
    { id: 'noise',        label: 'Noise',      defaultValue: 0.25, min: 0,    max: 1,     curve: 'linear', format: fmtAmount },
    // ── TONE ──
    { id: 'color',        label: 'Color',      defaultValue: 7000, min: 2000, max: 12000, curve: 'log',    units: 'Hz', format: fmtHz },
    { id: 'reso',         label: 'Reso',       defaultValue: 0.3,  min: 0,    max: 1,     curve: 'linear', format: fmtAmount },
    { id: 'body',         label: 'Body',       defaultValue: 0.3,  min: 0,    max: 1,     curve: 'linear', format: fmtAmount },
    { id: 'air',          label: 'Air',        defaultValue: 0.4,  min: 0,    max: 1,     curve: 'linear', format: fmtAmount },
    { id: 'damp',         label: 'Damp',       defaultValue: 0.5,  min: 0,    max: 1,     curve: 'linear', format: fmtAmount },
    // ── DECAY ──
    { id: 'closed_decay', label: 'Closed',     defaultValue: 60,   min: 10,   max: 400,   curve: 'log',    units: 'ms', format: fmtMs },
    { id: 'open_decay',   label: 'Open',       defaultValue: 500,  min: 100,  max: 4000,  curve: 'log',    units: 'ms', format: fmtMs },
    { id: 'crash_decay',  label: 'Crash',      defaultValue: 1800, min: 300,  max: 8000,  curve: 'log',    units: 'ms', format: fmtMs },
    { id: 'snap',         label: 'Snap',       defaultValue: 0.25, min: 0,    max: 1,     curve: 'linear', format: fmtAmount },
    // ── CRASH ONLY ──
    { id: 'crash_tune',   label: 'Crash Tune', defaultValue: -7,   min: -24,  max: 12,    curve: 'linear', units: 'st', format: fmtSemitones },
    { id: 'bloom',        label: 'Bloom',      defaultValue: 25,   min: 0,    max: 150,   curve: 'linear', units: 'ms', format: fmtMs },
    { id: 'wash',         label: 'Wash',       defaultValue: 0.5,  min: 0,    max: 1,     curve: 'linear', format: fmtAmount },
    // ── OUT (in signal order) ──
    { id: 'drive',        label: 'Drive',      defaultValue: 0.15, min: 0,    max: 1,     curve: 'linear', format: fmtAmount },
    { id: 'hpf',          label: 'HPF',        defaultValue: 1400, min: 100,  max: 8000,  curve: 'log',    units: 'Hz', format: fmtHz },
    { id: 'width',        label: 'Width',      defaultValue: 0.6,  min: 0,    max: 1,     curve: 'linear', format: fmtAmount },
    { id: 'level',        label: 'Level',      defaultValue: 0,    min: -24,  max: 12,    curve: 'linear', units: 'dB', format: fmtDb },
  ],

  // ── The face (UI curation only — not the I/O contract) ──────────────────
  //
  // `order` is a PRIORITY ranking, read by the tiers that show a subset;
  // `pages` is FUNCTION order, read by the dock, which shows everything.
  //
  // The lane budget is six cells. They are the six things a player reaches
  // for first on a cymbal: how bright it is, how long each of the three
  // sounds rings, and the two source controls that change its character the
  // most. Rank 7 on is dock-only: the audition button and the picture (a
  // button and a panel may not sit in a lane), then everything else in the
  // order the dock shows it.
  face: {
    order: [
      // ── the lane budget: ranks 1–6 ──
      'color', 'closed_decay', 'open_decay',
      'crash_decay', 'tune', 'noise',
      // ── dock-only, in faceplate reading order ──
      'cymbal-strike-{n}',
      'cymbal-hero-{n}',
      'voice',
      'spread', 'ring',
      'reso', 'body', 'air', 'damp',
      'snap',
      'crash_tune', 'bloom', 'wash',
      'drive', 'hpf', 'width', 'level',
    ],
    // FIVE bands under a hero slot. The three promoted keys (the picture, the
    // VOICE switch and STRIKE) are listed in band 1 because `face.hero` MOVES
    // a key some band already claims; it does not add one.
    //
    // No page is called 'voice' or 'signal': those ids are the rear card's
    // leading band, and a page with the same id would be drawn twice.
    pages: [
      {
        id: 'metal',
        label: '1 · metal',
        hint: 'Six square oscillators at clashing ratios, ring-modulated and mixed with noise.',
        controls: ['cymbal-hero-{n}', 'cymbal-strike-{n}', 'voice', 'tune', 'spread', 'ring', 'noise'],
      },
      {
        id: 'tone',
        label: '2 · tone',
        hint: 'Three resonant bands around COLOR. BODY is the low one, AIR the high one. DAMP makes the top fade first.',
        controls: ['color', 'reso', 'body', 'air', 'damp'],
      },
      {
        id: 'decay',
        label: '3 · decay',
        hint: 'How long each sound rings. SNAP is the stick click at the start of every hit.',
        controls: ['closed_decay', 'open_decay', 'crash_decay', 'snap'],
      },
      {
        id: 'crash',
        label: 'crash only',
        hint: 'These three change the crash and leave the hats alone.',
        controls: ['crash_tune', 'bloom', 'wash'],
      },
      {
        id: 'out',
        label: 'out',
        hint: 'Drive, then the high-pass, then width, then level, in that order.',
        controls: ['drive', 'hpf', 'width', 'level'],
      },
    ],
    glyph: 'scope',

    title: 'Voice',
    hint:
      'One metal model struck three ways. Closed and open share a body, so closed ' +
      'cuts off open. The crash has its own body and rings over the hats.',

    // The hero: the picture of the three decays, the VOICE switch that picks
    // which one TRIG and STRIKE play, and STRIKE itself. The switch and the
    // button sit together because they are one gesture: choose a sound, hit it.
    hero: {
      cell: 'cymbal-hero-{n}',
      control: 'voice',
      action: 'cymbal-strike-{n}',
    },

    // REAR CARD. The seven performance jacks are pinned into the leading band,
    // headed 'strike'. That also keeps `pitch_cv` out of derivation: its stem
    // is 'pitch', and a param of that name would otherwise claim it.
    // `voice_cv` rides with them because it only matters to trigger_in.
    // No jack is marked audio-rate: the worklet reads pitch at its control
    // rate, accent once per hit, and every other CV lands on a smoothed param.
    rear: {
      groups: [
        {
          id: 'voice',
          label: 'strike',
          ports: ['trigger_in', 'voice_cv', 'closed_in', 'open_in', 'crash_in', 'accent_in', 'choke_in', 'pitch_cv'],
        },
      ],
    },
  },

  // Two controls with no backing param: the picture and the audition button.
  // STRIKE is deliberately NOT a param (the kickdrum shape): it is a host-side
  // source summed into trigger_in, so it writes nothing to the patch.
  controlFamilies: [
    { id: 'cymbal-hero', label: 'Decay graph', kind: 'cell', testidPrefix: 'cymbal-hero' },
    { id: 'cymbal-strike', label: 'Strike', kind: 'other', testidPrefix: 'cymbal-strike' },
  ],

  docs: {
    blurb: 'Cymbal drum voice for hi-hats and crashes',
    explanation:
      "A cymbal voice that plays a closed hat, an open hat and a crash. All three come from one model. Six square-wave oscillators tuned to clashing ratios make the metal sound, and white noise can be mixed in. Three resonant band-pass filters shape that into a cymbal. Each filter band fades at its own rate, so the sound gets darker as it dies away. Closed, open and crash are the same model struck three ways. They differ in how long they ring. The crash is also tuned lower, can swell in, and can be made noisier. There are two copies of the model inside. The closed and open hat share one, so a closed hit cuts off an open hat that is still ringing, like a real hi-hat. The crash has the other, so it keeps ringing while the hats play. Patch a trigger into CLOSED, OPEN or CRASH to play that sound. Or patch one trigger into TRIG and choose the sound with the VOICE switch. STRIKE plays the chosen sound by hand. CHOKE silences everything while it is held high. ACCENT makes a hit louder, a little longer and brighter. The output is stereo, and it never reaches full scale. The oscillators keep running between hits, as they do on the hardware this is modelled on, so no two hits are exactly the same.",
    inputs: {
      trigger_in:
        "Plays one hit on each rising edge. The VOICE switch chooses whether it is a closed hat, an open hat or a crash. How long the trigger stays high does not matter. STRIKE plays through this same input.",
      closed_in:
        "Each rising edge plays a closed hat. It also cuts off an open hat that is still ringing.",
      open_in:
        "Each rising edge plays an open hat. If a closed and an open trigger arrive at the same moment, the open hat wins.",
      crash_in:
        "Each rising edge plays a crash. The crash rings on its own, so hats played after it do not cut it off.",
      accent_in:
        "How hard the hit is, from 0 to 1. It is read once, at the moment of each hit. A higher value makes that hit louder, a little longer and brighter. Changes between hits do nothing.",
      choke_in:
        "Mutes the cymbal while this is held high, like a hand on the metal. Everything that is ringing dies away in about 30 ms. A hit that arrives while it is held is only a short tick. Letting go does not bring the old sound back.",
      pitch_cv:
        "Moves the whole voice up or down, one octave per volt. The oscillators and the filters move together, so the cymbal keeps its character at the new pitch.",
      voice_cv:
        "Chooses the sound that TRIG plays, in place of the VOICE switch: below −0.5 is closed, from −0.5 up to 0.5 is open, and 0.5 or more is crash. It is read at the moment of each trigger, so it can change on the same step as the trigger.",
      tune_cv:
        "Moves TUNE. A signal from −1 to +1 covers the knob's whole range (100–1000 Hz), centred on where the knob is set.",
      spread_cv:
        "Moves SPREAD. A signal from −1 to +1 covers the knob's whole range, centred on where the knob is set.",
      ring_cv:
        "Moves RING. A signal from −1 to +1 covers the knob's whole range, centred on where the knob is set.",
      noise_cv:
        "Moves NOISE. A signal from −1 to +1 covers the knob's whole range, centred on where the knob is set.",
      color_cv:
        "Moves COLOR. A signal from −1 to +1 covers the knob's whole range (2–12 kHz), centred on where the knob is set. An envelope here gives a filter sweep on every hit.",
      reso_cv:
        "Moves RESO. A signal from −1 to +1 covers the knob's whole range, centred on where the knob is set.",
      body_cv:
        "Moves BODY. A signal from −1 to +1 covers the knob's whole range, centred on where the knob is set.",
      air_cv:
        "Moves AIR. A signal from −1 to +1 covers the knob's whole range, centred on where the knob is set.",
      damp_cv:
        "Moves DAMP. A signal from −1 to +1 covers the knob's whole range, centred on where the knob is set.",
      closed_decay_cv:
        "Moves the CLOSED decay. A signal from −1 to +1 covers the knob's whole range (10–400 ms), centred on where the knob is set.",
      open_decay_cv:
        "Moves the OPEN decay. A signal from −1 to +1 covers the knob's whole range (100–4000 ms), centred on where the knob is set. A slow signal here makes the hat open and close by itself.",
      crash_decay_cv:
        "Moves the CRASH decay. A signal from −1 to +1 covers the knob's whole range (300–8000 ms), centred on where the knob is set.",
      snap_cv:
        "Moves SNAP. A signal from −1 to +1 covers the knob's whole range, centred on where the knob is set.",
      crash_tune_cv:
        "Moves CRASH TUNE. A signal from −1 to +1 covers the knob's whole range (−24 to +12 semitones), centred on where the knob is set.",
      bloom_cv:
        "Moves BLOOM. A signal from −1 to +1 covers the knob's whole range (0–150 ms), centred on where the knob is set.",
      wash_cv:
        "Moves WASH. A signal from −1 to +1 covers the knob's whole range, centred on where the knob is set.",
      drive_cv:
        "Moves DRIVE. A signal from −1 to +1 covers the knob's whole range, centred on where the knob is set.",
      hpf_cv:
        "Moves the HPF. A signal from −1 to +1 covers the knob's whole range (100–8000 Hz), centred on where the knob is set.",
      width_cv:
        "Moves WIDTH. A signal from −1 to +1 covers the knob's whole range, centred on where the knob is set.",
      level_cv:
        "Moves LEVEL. A signal from −1 to +1 covers the knob's whole range (−24 to +12 dB), centred on where the knob is set.",
    },
    outputs: {
      audio_l:
        "Left side of the stereo output. With WIDTH at 0 it is the same as the right side. For a mono cymbal, patch this output alone and set WIDTH to 0, so that it carries all six oscillators.",
      audio_r:
        "Right side of the stereo output. With WIDTH turned up it carries a different half of the oscillators and noise from the left side. That difference is what makes the cymbal sound wide.",
    },
    controls: {
      voice:
        "Which sound TRIG and STRIKE play: CLOSED, OPEN or CRASH. The CLOSED, OPEN and CRASH inputs ignore this switch and always play their own sound.",
      tune:
        "The pitch of the six oscillators (100–1000 Hz). At 205 Hz, with SPREAD in the middle, they sit where the TR-808's cymbal oscillators do. Lower is denser and closer to noise. Higher has fewer partials and sounds more like a bell. The loudness stays about the same.",
      spread:
        "How far apart the six oscillators are tuned. Low settings pack them close together, so they beat against each other. High settings spread them wide, which is harsher. The middle is the TR-808 spacing.",
      ring:
        "Mixes in ring modulation between the oscillators. At 0 you hear the plain oscillators, which is the classic drum machine sound. Turning it up multiplies them together and fills the sound with many more partials, which is closer to real metal.",
      noise:
        "Fades from the metal oscillators to white noise. A little adds sizzle. All the way up there is no pitch left, only filtered noise. The loudness stays about the same.",
      color:
        "The centre of the three filter bands (2–12 kHz). This is the main dark-to-bright control. Low settings are dark and gong-like. High settings are thin and bright.",
      reso:
        "How narrow the filter bands are. Low is a broad wash. High makes each band ring at its own pitch, which sounds more tuned. The loudness stays about the same.",
      body:
        "The level of the low filter band, which sits at about half the COLOR frequency. Turn it up for a thicker, heavier cymbal.",
      air:
        "The level of the high filter band, which sits at about 1.75 times the COLOR frequency. Turn it up for more sizzle on top.",
      damp:
        "How much sooner the higher bands fade than the low one. At 0 all three bands ring for the full decay time, and the tone stays the same as it fades. Turned up, the top goes first and the tail gets darker, as it does on a real cymbal.",
      closed_decay:
        "How long a closed hat rings (10–400 ms). The time is how long the low band takes to fade to silence. With DAMP turned up the higher bands are gone sooner, so the hit sounds a little shorter than the number.",
      open_decay:
        "How long an open hat rings (100–4000 ms). A closed hit ends it early.",
      crash_decay:
        "How long a crash rings (300–8000 ms).",
      snap:
        "A short click of noise at the start of every hit, like the stick landing. At 0 the hit starts with the metal alone.",
      crash_tune:
        "Tunes the crash up or down against the hats, in semitones (−24 to +12). Lower sounds like a bigger cymbal. It moves the crash's oscillators and filters together.",
      bloom:
        "How long the crash takes to swell to full level (0–150 ms). At 0 it starts with a sharp hit. Turned up, the low band arrives first and the top follows, like a cymbal played with a soft mallet.",
      wash:
        "Changes the crash only. It adds more noise and ring modulation, fills in the low band and widens the filters, so the crash is a broad wash and not a pitched clang. At 0 the crash is the hat sound, lower and longer.",
      drive:
        "A soft clipper on the whole voice. It keeps the loud start of a hit where it is and lifts the quieter tail, so the cymbal sounds thicker and rougher. At 0 it is off.",
      hpf:
        "A high-pass filter after the drive (100–8000 Hz). Raise it to take out the low clang and thin the cymbal.",
      width:
        "How wide the stereo image is. At 0 the left and right sides are identical. At 1 half of the oscillators and noise are on the left and the other half are on the right. Each side stays at the same level. A mono mix of a fully wide cymbal is about 3 dB quieter.",
      level:
        "Output level in dB (−24 to +12). The output passes through a soft limiter that never reaches full scale, so a high setting gets denser and does not clip.",
      "cymbal-hero-{n}":
        "A graph of how the three sounds fade. The three lines show the level of the closed hat, the open hat and the crash in the time after a hit, worked out from where the knobs are now. The top of the graph is full level and the bottom is silence. The sound that VOICE has chosen is filled in. The time axis is stretched so that the short closed hat can be seen next to the long crash. The button on the right switches between a 2 second and an 8 second view. That choice is only for your own screen. It is not saved and not shared.",
      "cymbal-strike-{n}":
        "Plays one hit of the sound that VOICE has chosen, the same as a trigger at TRIG. Use it to hear the cymbal while you set it up. It changes nothing in the patch.",
    },
  },

  async factory(ctx, node): Promise<AudioDomainNodeHandle> {
    if (!loadedContexts.has(ctx)) {
      await ctx.audioWorklet.addModule(workletUrl);
      loadedContexts.add(ctx);
    }

    // Seven audio-rate node inputs (see the IN_* indices) and ONE stereo
    // output, fanned into separate L / R ports below.
    const worklet = createWorkletNode(node, ctx, PROCESSOR_NAME, {
      numberOfInputs: NODE_INPUTS,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });

    const splitter = ctx.createChannelSplitter(2);
    worklet.connect(splitter, 0);

    // Keep the worklet processing (and strikeable straight away) with one
    // 0-offset silence source on every input.
    const silence = ctx.createConstantSource();
    silence.offset.value = 0;
    silence.start();
    for (let i = 0; i < NODE_INPUTS; i++) silence.connect(worklet, 0, i);

    // Manual STRIKE: a dedicated ConstantSource summed into the TRIGGER input,
    // so it plays whatever VOICE selects and works with or without a cable in
    // trigger_in (Web Audio sums the two; the worklet detects the crossing).
    // Host-side on purpose: it writes nothing to the patch.
    const strikeCs = ctx.createConstantSource();
    strikeCs.offset.value = 0;
    strikeCs.start();
    strikeCs.connect(worklet, 0, IN_TRIGGER);

    const params = worklet.parameters as unknown as Map<string, AudioParam>;
    const initial = node.params ?? {};
    for (const def of cymbalDef.params) {
      const v = initial[def.id] ?? def.defaultValue;
      params.get(def.id)?.setValueAtTime(v, ctx.currentTime);
    }

    const inputsMap = new Map<string, { node: AudioNode; input: number; param?: AudioParam }>();
    inputsMap.set('trigger_in', { node: worklet, input: IN_TRIGGER });
    inputsMap.set('closed_in',  { node: worklet, input: IN_CLOSED });
    inputsMap.set('open_in',    { node: worklet, input: IN_OPEN });
    inputsMap.set('crash_in',   { node: worklet, input: IN_CRASH });
    inputsMap.set('accent_in',  { node: worklet, input: IN_ACCENT });
    inputsMap.set('choke_in',   { node: worklet, input: IN_CHOKE });
    inputsMap.set('pitch_cv',   { node: worklet, input: IN_PITCH });
    // Per-control CV → AudioParam. `input: 0` is an unused placeholder; the
    // engine routes onto the AudioParam named by `param`, through the def's
    // cvScale hint. Derived from the def so the two cannot drift.
    for (const port of cymbalDef.inputs) {
      if (!port.paramTarget) continue;
      const param = params.get(port.paramTarget);
      if (param) inputsMap.set(port.id, { node: worklet, input: 0, param });
    }

    return {
      domain: 'audio',
      inputs: inputsMap,
      outputs: new Map([
        ['audio_l', { node: splitter, output: 0 }],
        ['audio_r', { node: splitter, output: 1 }],
      ]),
      setParam(paramId, value) {
        params.get(paramId)?.setValueAtTime(value, ctx.currentTime);
      },
      readParam(paramId) {
        return params.get(paramId)?.value;
      },
      // The `manualTrigger` read-key seam every struck voice shares: returns a
      // function that fires one trigger pulse at the worklet's trigger input.
      //
      // `pulseTriggerNow`, not `fireTrigger(cs, ctx.currentTime)`: a pulse
      // scheduled AT currentTime can already be behind the render thread by
      // the time it lands, and then it renders as nothing. This one raises the
      // line immediately and lowers it once the pulse has been rendered.
      read(key: string): unknown {
        if (key === 'manualTrigger') {
          return () => {
            try { pulseTriggerNow(strikeCs); } catch { /* context torn down */ }
          };
        }
        return undefined;
      },
      dispose() {
        try { silence.stop(); } catch { /* already stopped */ }
        try { silence.disconnect(); } catch { /* */ }
        try { strikeCs.stop(); } catch { /* */ }
        try { strikeCs.disconnect(); } catch { /* */ }
        try { splitter.disconnect(); } catch { /* */ }
        try { worklet.disconnect(); } catch { /* */ }
      },
    };
  },
};

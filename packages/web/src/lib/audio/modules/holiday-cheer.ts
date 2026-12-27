// HOLIDAY CHEER — a gate + pitch melody player for public-domain Christmas
// carols. Patch PITCH and GATE into any synth voice (a VCO's pitch input and an
// ADSR's gate) and it plays a medley, or loops one song.
//
// It is a PLAYER, not a sequencer: the notes are fixed (the song book lives in
// packages/dsp/src/lib/holiday-cheer-songs.ts) and the controls only choose the
// song, the tempo, the key and how legato it is.
//
// Clocking: with nothing patched to CLOCK it runs on its own TEMPO. Patch a
// clock and every rising edge advances one 16th note (TIMELORDE's 4x output
// runs it at the rack tempo); the TEMPO knob is then ignored. Whether CLOCK is
// patched is decided at graph level and pushed to the worklet as a k-rate
// param — the sample-hold pattern.
//
// DSP: packages/dsp/src/holiday-cheer.ts (AudioWorklet) around the pure
// packages/dsp/src/lib/holiday-cheer-core.ts.

import type { AudioDomainNodeHandle } from '$lib/audio/engine';
import type { AudioModuleDef } from '$lib/audio/module-registry';
import { liveInputConnected } from '$lib/graph/live-graph-index';
// Relative import for the same reason sample-hold.ts gives: worktrees may not
// symlink the workspace package, and this is the IDENTICAL song book the
// worklet plays.
import { SONGS } from '../../../../../dsp/src/lib/holiday-cheer-songs';
import workletUrl from '@patchtogether.live/dsp/dist/holiday-cheer.js?url';
import { createWorkletNode } from '$lib/audio/worklet-guard';

const PROCESSOR_NAME = 'holiday-cheer';
const loadedContexts = new WeakSet<BaseAudioContext>();
const CLOCK_POLL_MS = 120;

/** Song roster for the `song` param: 0 = medley, then the song book in order. */
export const HOLIDAY_CHEER_SONG_NAMES: readonly string[] = ['Medley', ...SONGS.map((s) => s.title)];

export const holidayCheerDef: AudioModuleDef = {
  type: 'holidayCheer',
  palette: { top: 'Audio modules', sub: 'sequencers' },
  domain: 'audio',
  label: 'holiday cheer',
  category: 'sources',
  inputs: [
    { id: 'clock', type: 'gate', edge: 'trigger' },
    { id: 'reset', type: 'gate', edge: 'trigger' },
  ],
  outputs: [
    { id: 'pitch', type: 'pitch' },
    { id: 'gate', type: 'gate', edge: 'gate' },
  ],
  params: [
    {
      id: 'song',
      label: 'Song',
      defaultValue: 0,
      min: 0,
      max: SONGS.length,
      curve: 'discrete',
      options: HOLIDAY_CHEER_SONG_NAMES.map((label, value) => ({ value, label })),
    },
    { id: 'tempo', label: 'Tempo', defaultValue: 120, min: 40, max: 240, curve: 'linear', units: 'bpm' },
    { id: 'transpose', label: 'Key', defaultValue: 0, min: -24, max: 24, curve: 'discrete', units: 'st' },
    { id: 'length', label: 'Length', defaultValue: 0.8, min: 0.05, max: 1, curve: 'linear' },
  ],

  docs: {
    blurb: 'Plays Christmas carols as notes for a synth voice',
    explanation:
      "A melody player that plays classic Christmas carols as a PITCH + GATE pair, so it drops straight onto any synth voice: patch PITCH into an oscillator's pitch input and GATE into an envelope's gate. By default it plays a MEDLEY of every song in its book (Jingle Bells, Deck the Halls, Good King Wenceslas, Joy to the World, Silent Night and We Wish You a Merry Christmas), with one silent bar between songs, and loops forever; pick a single song with SONG to loop just that one. It is a player rather than a sequencer — the notes are fixed and the controls only set which song, how fast, which key and how detached the notes are. It runs on its own TEMPO until you patch a CLOCK, at which point every rising clock edge advances one 16th note (TIMELORDE's 4x output follows the rack tempo) and the TEMPO knob is ignored. Every song is a public-domain carol.",
    inputs: {
      clock:
        "Optional external clock: each rising edge advances the melody one 16th note. Patch TIMELORDE's 4x output to play at the rack tempo. With CLOCK patched the internal TEMPO is ignored and the melody stops when the clock stops; unpatched, the module free-runs on TEMPO.",
      reset: "A rising edge restarts the current song — or the medley from its first song — on the next step.",
    },
    outputs: {
      pitch:
        "The melody as 1 V/octave pitch CV, with C4 at 0 V, shifted by KEY. It holds the last note through rests and between gates, so the oscillator never glides to a stray value while the gate is low.",
      gate: "High while each note sounds and low between notes; every note re-opens it, so repeated notes re-trigger the envelope. Its width is LENGTH times the note's written duration.",
    },
    controls: {
      song: "Which song to play: MEDLEY (the default) plays every song in order and loops; any single title loops that one song. Changing it restarts playback at the start of the new selection.",
      tempo: "The internal tempo in quarter-note BPM (40 to 240, default 120). Only used while nothing is patched into CLOCK.",
      transpose: "Shifts every note by semitones (−24 to +24), moving the whole melody into another key or octave without changing the tune.",
      length: "Gate length as a fraction of each note's written duration: low values give short, plucked notes; 1 is fully legato (still with a tiny gap so repeated notes re-strike). Default 0.8.",
    },
  },

  // RANK: SONG is the module's whole identity — it decides what plays — so it
  // leads. TEMPO next (the first thing a player adjusts), then KEY to fit the
  // voice, then LENGTH as articulation polish. `glyph: 'none'` is forced: no
  // output is `audio`, so `primaryAudioOutPortId` is null.
  face: {
    order: ['song', 'tempo', 'transpose', 'length'],
    glyph: 'none',
  },

  async factory(ctx, node): Promise<AudioDomainNodeHandle> {
    if (!loadedContexts.has(ctx)) {
      await ctx.audioWorklet.addModule(workletUrl);
      loadedContexts.add(ctx);
    }

    const nodeId = node.id;
    const workletNode = createWorkletNode(node, ctx, PROCESSOR_NAME, {
      numberOfInputs: 2,
      numberOfOutputs: 2,
      outputChannelCount: [1, 1],
    });

    const params = workletNode.parameters as unknown as Map<string, AudioParam>;
    for (const def of holidayCheerDef.params) {
      const v = (node.params ?? {})[def.id] ?? def.defaultValue;
      params.get(def.id)?.setValueAtTime(v, ctx.currentTime);
    }

    const clockConnectedParam = params.get('clockConnected');
    let lastConnected: boolean | null = null;
    function refreshClockConnected(): void {
      const connected = liveInputConnected(nodeId, 'clock');
      if (connected !== lastConnected) {
        lastConnected = connected;
        clockConnectedParam?.setValueAtTime(connected ? 1 : 0, ctx.currentTime);
      }
    }
    refreshClockConnected();
    const pollId = setInterval(refreshClockConnected, CLOCK_POLL_MS);

    return {
      domain: 'audio',
      inputs: new Map([
        ['clock', { node: workletNode, input: 0 }],
        ['reset', { node: workletNode, input: 1 }],
      ]),
      outputs: new Map([
        ['pitch', { node: workletNode, output: 0 }],
        ['gate', { node: workletNode, output: 1 }],
      ]),
      setParam(paramId, value) {
        params.get(paramId)?.setValueAtTime(value, ctx.currentTime);
      },
      readParam(paramId) {
        return params.get(paramId)?.value;
      },
      dispose() {
        clearInterval(pollId);
        workletNode.disconnect();
      },
    };
  },
};

// MMBRIDGE: the MetaModule's eight Out jacks, in the rack.
//
// What is patched into `out3` comes out of Out 3 on a 4ms MetaModule, as a real
// voltage, over USB MIDI. The MetaModule has to be running the patch we ship
// (static/metamodule/pt-bridge-1.yml). The wire is docs/metamodule-protocol.md.
//
//   cable -> mm-tap (audio thread) -> sender (timed MIDI) -> port -> the patch
//
// The `sync{n}_*` params and inputs are for the two sync patches, which draw
// shapes locked to the video rack's field ramp. They go to those patches only.
// pt-sync-1.yml plays none of the jacks; pt-sync-jacks-1.yml plays out4 to out8.
//
// The type id is `mmbridge` because "meta module" already means something else in
// this codebase (meta/module-registry.ts). The label is the hardware's name.
//
// SAVED RACKS KEEP THESE FOR EVER: the port ids, the param ids, the numbers for
// class and range, and the defaults. Add; never renumber.
//
// The MIDI port belongs to $lib/metamodule/link, one link per node, never to a
// view. Nothing is asked for or sent until the player presses Connect.

import type { AudioDomainNodeHandle } from '$lib/audio/engine';
import type { AudioModuleDef } from '$lib/audio/module-registry';
import { es9Snapshot } from '$lib/audio/es9/bridge-owner';
import { createWorkletNode } from '$lib/audio/worklet-guard';
import { patch as livePatch } from '$lib/graph/store';
import type { ModuleFace, ParamOption } from '$lib/graph/types';
import { closeMmLink, openMmLink } from '$lib/metamodule/link';
import { browserDelayS, createDelaySmoother, es9DelayS } from '$lib/metamodule/output-delay';
import { createMmSender, type MmChanges } from '$lib/metamodule/sender';
import {
  MM_CLASS,
  MM_JACK_COUNT,
  MM_RANGE,
  MM_SYNC_BARS_MAX,
  MM_SYNC_BARS_MIN,
  MM_SYNC_CONTROLS,
  MM_SYNC_CV_CONTROLS,
  MM_SYNC_OUTPUTS,
  MM_TAP_LANES,
  syncCvLane,
} from '$lib/metamodule/wire';
import workletUrl from '@patchtogether.live/dsp/dist/mm-tap.js?url';

export const MMBRIDGE_TYPE = 'mmbridge';

export const MM_CLASS_OPTIONS: readonly ParamOption[] = [
  { value: MM_CLASS.cv, label: 'cv' },
  { value: MM_CLASS.pitch, label: 'pitch' },
  { value: MM_CLASS.gate, label: 'gate' },
];

export const MM_RANGE_OPTIONS: readonly ParamOption[] = [
  { value: MM_RANGE.lzx, label: '0–1 V' },
  { value: MM_RANGE.eurorack, label: '±5 V' },
];

const JACKS = Array.from({ length: MM_JACK_COUNT }, (_, j) => j + 1);

/** The two range ids per jack, for the gates that list two-way switches. */
export const MM_RANGE_PARAM_IDS: readonly string[] = JACKS.map((n) => `out${n}_range`);

const SYNC_OUTS = Array.from({ length: MM_SYNC_OUTPUTS }, (_, o) => o + 1);

/** Which sync control a param id is, or null. */
function syncParam(paramId: string): { control: (typeof MM_SYNC_CONTROLS)[number]; output: number } | null {
  for (const n of SYNC_OUTS) {
    for (const control of MM_SYNC_CONTROLS) {
      if (paramId === `sync${n}_${control}`) return { control, output: n - 1 };
    }
  }
  return null;
}

/** Each jack's class and range, from the node's params. */
export function mmTapConfig(params: Record<string, number> | undefined): {
  classes: number[];
  ranges: number[];
} {
  return {
    classes: JACKS.map((n) => params?.[`out${n}_class`] ?? MM_CLASS.cv),
    ranges: JACKS.map((n) => params?.[`out${n}_range`] ?? MM_RANGE.lzx),
  };
}

/** What a cable into each sync control does. The knob is where 0 leaves it. */
const SYNC_CV_DOCS: Record<(typeof MM_SYNC_CV_CONTROLS)[number], (n: number) => string> = {
  phase: (n) =>
    `Slides Out ${n}'s bars. It adds to Out ${n} phase: 0 leaves the knob's place alone, and a full LFO, -1 to +1, slides them half a bar each way. Past one whole bar it starts again, so a rising ramp scrolls without a jump.`,
  shape: (n) =>
    `Moves Out ${n}'s edge between soft and hard. It adds to Out ${n} shape: 0 leaves the knob alone, and with the knob in the middle a full LFO, -1 to +1, goes from one end to the other.`,
  level: (n) =>
    `Moves how bright Out ${n}'s bars are. It adds to Out ${n} level: 0 leaves the knob alone, and +1 is half a volt brighter. The jack never leaves 0 to 1 V, so turn the knob down from the top to leave room.`,
};

function inputDocs(): Record<string, string> {
  return Object.fromEntries([
    ...JACKS.map((n) => [
      `out${n}`,
      `Goes to Out ${n} on the MetaModule. Takes cv, pitch or gate cables, not sound. Out ${n} class says what the signal means and Out ${n} range says how big it is at the jack. ${
        n <= MM_SYNC_OUTPUTS
          ? 'Works with PT Bridge 1 only.'
          : 'Works with PT Bridge 1 and PT Sync Jacks 1.'
      }`,
    ]),
    ...SYNC_OUTS.flatMap((n) =>
      MM_SYNC_CV_CONTROLS.map((control) => [
        `sync${n}_${control}_cv`,
        `${SYNC_CV_DOCS[control](n)} The picture changes at the next field. Works with the two sync patches.`,
      ]),
    ),
  ]);
}

function controlDocs(): Record<string, string> {
  const docs: Record<string, string> = {
    'mmbridge-connect-{n}':
      'Asks the browser for MIDI once, finds the MetaModule by name and starts sending. Until you press it, nothing is sent. In a shared room it connects only your own computer.',
    'mmbridge-pushall-{n}':
      'Sends the current value of every jack again, so the rack matches the screen. This also happens by itself when you connect, when the MetaModule comes back after being unplugged, and when sound starts again.',
    delayMs:
      'Moves all eight jacks earlier or later, up to 50 ms, to line them up with the ES-9 or the speakers. Zero is the best guess.',
  };
  for (const n of JACKS) {
    docs[`out${n}_class`] =
      `What the signal in out${n} means. cv is a moving value. pitch is one volt per octave with 0 V at C4. gate is on or off, sent on the exact sample it changes.`;
    docs[`out${n}_range`] =
      `How big the voltage is at Out ${n}. 0–1 V suits LZX video modules: cv below zero stays at 0 V, and a gate is 1 V. ±5 V suits Eurorack: cv spans −5 to +5 V and a gate is 5 V.`;
  }
  for (const n of SYNC_OUTS) {
    docs[`sync${n}_bars`] =
      `How many bright bars Out ${n} draws from the top of the picture to the bottom, 1 to 32. Always a whole number, so the last bar meets the first.`;
    docs[`sync${n}_phase`] =
      `Slides Out ${n}'s bars down the picture. Zero to one is one whole bar, and then it starts again. Use it to move the bars back to where you want them, because everything from the MetaModule lands a little low.`;
    docs[`sync${n}_shape`] =
      `The edge of Out ${n}'s bars. Zero is a soft fade up and down. One is a hard edge.`;
    docs[`sync${n}_level`] =
      `How bright Out ${n}'s bars are, as volts at the jack: 0 to 1 V.`;
  }
  return docs;
}

export const MMBRIDGE_FACE: ModuleFace = {
  glyph: 'none',
  extension: 'mmbridge',
  order: [
    'mmbridge-connect-{n}', 'mmbridge-pushall-{n}',
    'out1_class', 'out1_range',
    'out2_class', 'out2_range',
    'out3_class', 'out3_range',
    'out4_class', 'out4_range',
    'out5_class', 'out5_range',
    'out6_class', 'out6_range',
    'out7_class', 'out7_range',
    'out8_class', 'out8_range',
    'delayMs',
    'sync1_bars', 'sync1_phase', 'sync1_shape', 'sync1_level',
    'sync2_bars', 'sync2_phase', 'sync2_shape', 'sync2_level',
    'sync3_bars', 'sync3_phase', 'sync3_shape', 'sync3_level',
  ],
  pages: [
    {
      id: 'link',
      label: 'link',
      hint:
        'Connect finds the MetaModule by name. Push all sends every jack again. Delay lines the '
        + 'jacks up with the ES-9 or the speakers.',
      controls: ['mmbridge-connect-{n}', 'mmbridge-pushall-{n}', 'delayMs'],
    },
    {
      id: 'jacks',
      label: 'to the rack',
      hint:
        'One row for each Out jack on the MetaModule. Class says what the signal means; range '
        + 'says how big it is at the jack. PT Bridge 1 plays all eight, PT Sync Jacks 1 plays 4 to 8, '
        + 'and PT Sync 1 plays none.',
      controls: [
        'out1_class', 'out1_range',
        'out2_class', 'out2_range',
        'out3_class', 'out3_range',
        'out4_class', 'out4_range',
        'out5_class', 'out5_range',
        'out6_class', 'out6_range',
        'out7_class', 'out7_range',
        'out8_class', 'out8_range',
      ],
      clusters: [
        { label: 'out 1', controls: ['out1_class', 'out1_range'] },
        { label: 'out 2', controls: ['out2_class', 'out2_range'] },
        { label: 'out 3', controls: ['out3_class', 'out3_range'] },
        { label: 'out 4', controls: ['out4_class', 'out4_range'] },
        { label: 'out 5', controls: ['out5_class', 'out5_range'] },
        { label: 'out 6', controls: ['out6_class', 'out6_range'] },
        { label: 'out 7', controls: ['out7_class', 'out7_range'] },
        { label: 'out 8', controls: ['out8_class', 'out8_range'] },
      ],
    },
    {
      id: 'sync',
      label: 'still shapes',
      hint:
        'For the two PT Sync patches, with a vertical ramp from the video rack in In 2. Each output '
        + 'draws bars across the picture that stand still. The bridge patch ignores these.',
      controls: [
        'sync1_bars', 'sync1_phase', 'sync1_shape', 'sync1_level',
        'sync2_bars', 'sync2_phase', 'sync2_shape', 'sync2_level',
        'sync3_bars', 'sync3_phase', 'sync3_shape', 'sync3_level',
      ],
      clusters: [
        { label: 'out 1', controls: ['sync1_bars', 'sync1_phase', 'sync1_shape', 'sync1_level'] },
        { label: 'out 2', controls: ['sync2_bars', 'sync2_phase', 'sync2_shape', 'sync2_level'] },
        { label: 'out 3', controls: ['sync3_bars', 'sync3_phase', 'sync3_shape', 'sync3_level'] },
      ],
    },
  ],
};

const loadedContexts = new WeakSet<BaseAudioContext>();

export const mmbridgeDef: AudioModuleDef = {
  type: 'mmbridge',
  palette: { top: 'Audio modules', sub: 'I/O' },
  domain: 'audio',
  label: 'metamodule',
  category: 'utilities',
  // One MetaModule, one owner of its MIDI port.
  maxInstances: 1,
  size: '3u',
  hp: 2,

  // cv, not audio: a cv port takes cv, pitch and gate cables and refuses sound,
  // and sound cannot cross this bridge.
  inputs: [
    { id: 'out1', type: 'cv' },
    { id: 'out2', type: 'cv' },
    { id: 'out3', type: 'cv' },
    { id: 'out4', type: 'cv' },
    { id: 'out5', type: 'cv' },
    { id: 'out6', type: 'cv' },
    { id: 'out7', type: 'cv' },
    { id: 'out8', type: 'cv' },
    // Each adds to the knob of the same name, in the tap's lane order.
    { id: 'sync1_phase_cv', type: 'cv' },
    { id: 'sync1_shape_cv', type: 'cv' },
    { id: 'sync1_level_cv', type: 'cv' },
    { id: 'sync2_phase_cv', type: 'cv' },
    { id: 'sync2_shape_cv', type: 'cv' },
    { id: 'sync2_level_cv', type: 'cv' },
    { id: 'sync3_phase_cv', type: 'cv' },
    { id: 'sync3_shape_cv', type: 'cv' },
    { id: 'sync3_level_cv', type: 'cv' },
  ],
  outputs: [],
  params: [
    // class: 0 cv, 1 pitch, 2 gate. range: 0 is 0 to 1 V, 1 is -5 to +5 V.
    { id: 'out1_class', label: 'Out 1 class', defaultValue: 0, min: 0, max: 2, curve: 'discrete', options: MM_CLASS_OPTIONS },
    { id: 'out1_range', label: 'Out 1 range', defaultValue: 0, min: 0, max: 1, curve: 'discrete', options: MM_RANGE_OPTIONS },
    { id: 'out2_class', label: 'Out 2 class', defaultValue: 0, min: 0, max: 2, curve: 'discrete', options: MM_CLASS_OPTIONS },
    { id: 'out2_range', label: 'Out 2 range', defaultValue: 0, min: 0, max: 1, curve: 'discrete', options: MM_RANGE_OPTIONS },
    { id: 'out3_class', label: 'Out 3 class', defaultValue: 0, min: 0, max: 2, curve: 'discrete', options: MM_CLASS_OPTIONS },
    { id: 'out3_range', label: 'Out 3 range', defaultValue: 0, min: 0, max: 1, curve: 'discrete', options: MM_RANGE_OPTIONS },
    { id: 'out4_class', label: 'Out 4 class', defaultValue: 0, min: 0, max: 2, curve: 'discrete', options: MM_CLASS_OPTIONS },
    { id: 'out4_range', label: 'Out 4 range', defaultValue: 0, min: 0, max: 1, curve: 'discrete', options: MM_RANGE_OPTIONS },
    { id: 'out5_class', label: 'Out 5 class', defaultValue: 0, min: 0, max: 2, curve: 'discrete', options: MM_CLASS_OPTIONS },
    { id: 'out5_range', label: 'Out 5 range', defaultValue: 0, min: 0, max: 1, curve: 'discrete', options: MM_RANGE_OPTIONS },
    { id: 'out6_class', label: 'Out 6 class', defaultValue: 0, min: 0, max: 2, curve: 'discrete', options: MM_CLASS_OPTIONS },
    { id: 'out6_range', label: 'Out 6 range', defaultValue: 0, min: 0, max: 1, curve: 'discrete', options: MM_RANGE_OPTIONS },
    { id: 'out7_class', label: 'Out 7 class', defaultValue: 0, min: 0, max: 2, curve: 'discrete', options: MM_CLASS_OPTIONS },
    { id: 'out7_range', label: 'Out 7 range', defaultValue: 0, min: 0, max: 1, curve: 'discrete', options: MM_RANGE_OPTIONS },
    { id: 'out8_class', label: 'Out 8 class', defaultValue: 0, min: 0, max: 2, curve: 'discrete', options: MM_CLASS_OPTIONS },
    { id: 'out8_range', label: 'Out 8 range', defaultValue: 0, min: 0, max: 1, curve: 'discrete', options: MM_RANGE_OPTIONS },
    { id: 'delayMs', label: 'Delay', defaultValue: 0, min: -50, max: 50, curve: 'linear', units: 'ms' },
    // For the sync patch. Bars are whole bars down one field; phase is one bar's
    // worth of travel; shape is soft to hard; level is volts.
    { id: 'sync1_bars', label: 'Out 1 bars', defaultValue: 4, min: MM_SYNC_BARS_MIN, max: MM_SYNC_BARS_MAX, curve: 'discrete' },
    { id: 'sync1_phase', label: 'Out 1 phase', defaultValue: 0, min: 0, max: 1, curve: 'linear' },
    { id: 'sync1_shape', label: 'Out 1 shape', defaultValue: 0, min: 0, max: 1, curve: 'linear' },
    { id: 'sync1_level', label: 'Out 1 level', defaultValue: 1, min: 0, max: 1, curve: 'linear', units: 'V' },
    { id: 'sync2_bars', label: 'Out 2 bars', defaultValue: 4, min: MM_SYNC_BARS_MIN, max: MM_SYNC_BARS_MAX, curve: 'discrete' },
    { id: 'sync2_phase', label: 'Out 2 phase', defaultValue: 0, min: 0, max: 1, curve: 'linear' },
    { id: 'sync2_shape', label: 'Out 2 shape', defaultValue: 0, min: 0, max: 1, curve: 'linear' },
    { id: 'sync2_level', label: 'Out 2 level', defaultValue: 1, min: 0, max: 1, curve: 'linear', units: 'V' },
    { id: 'sync3_bars', label: 'Out 3 bars', defaultValue: 4, min: MM_SYNC_BARS_MIN, max: MM_SYNC_BARS_MAX, curve: 'discrete' },
    { id: 'sync3_phase', label: 'Out 3 phase', defaultValue: 0, min: 0, max: 1, curve: 'linear' },
    { id: 'sync3_shape', label: 'Out 3 shape', defaultValue: 0, min: 0, max: 1, curve: 'linear' },
    { id: 'sync3_level', label: 'Out 3 level', defaultValue: 1, min: 0, max: 1, curve: 'linear', units: 'V' },
  ],

  face: MMBRIDGE_FACE,

  controlFamilies: [
    { id: 'mmbridge-connect', label: 'Connect', kind: 'other', testidPrefix: 'mmbridge-connect' },
    { id: 'mmbridge-pushall', label: 'Push all', kind: 'other', testidPrefix: 'mmbridge-pushall' },
  ],

  docs: {
    blurb: 'Sends eight voltages to a 4ms MetaModule over USB',
    explanation:
      "Patch something into one of the eight jacks and it comes out of the same Out jack on a real 4ms MetaModule. It carries slow voltages, pitch and gates, not sound: use the es-9 module for sound and for anything that must be exactly in time. Load the PT Bridge 1 patch on the MetaModule, set its USB mode to Device and MIDI, and turn on 14-bit CC in its settings. Then press Connect. Without 14-bit CC it still works, but in coarse steps. A new jack starts at 0 to 1 V, the range LZX video modules use. If the USB cable is pulled, all eight jacks drop to 0 V, and they come back when it is plugged in again. Removing the module also puts them at 0 V. There are two patches for video. Give either one a vertical ramp from the video rack in In 2 and it draws bars on Out 1 to 3 that stand still on the screen. Cables into the sync inputs move the bars. PT Sync Jacks 1 also plays the cables in out4 to out8. PT Sync 1 plays none of the eight, and is there in case the bigger one is too much for the MetaModule. They can only draw shapes that change from the top of the picture to the bottom, never from left to right: the MetaModule is far too slow to draw inside a line. The full guide is linked from this page.",
    inputs: inputDocs(),
    outputs: {},
    controls: controlDocs(),
  },

  async factory(ctx, node): Promise<AudioDomainNodeHandle> {
    if (!loadedContexts.has(ctx)) {
      await ctx.audioWorklet.addModule(workletUrl);
      loadedContexts.add(ctx);
    }
    const params: Record<string, number> = { ...(node.params ?? {}) };

    // The tap has nothing to say on its output; it exists so that a silent path
    // to the destination keeps the node running.
    const tap = createWorkletNode(node, ctx, 'mm-tap', {
      numberOfInputs: MM_TAP_LANES,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: 'explicit',
      channelInterpretation: 'discrete',
      processorOptions: mmTapConfig(params),
    });
    const pin = ctx.createGain();
    pin.gain.value = 0;
    tap.connect(pin);
    pin.connect(ctx.destination);

    const smooth = createDelaySmoother();
    const sender = createMmSender({
      nowMs: () => performance.now(),
      ctxTimeS: () => ctx.currentTime,
      sampleRate: ctx.sampleRate,
      outputDelayS() {
        const es9 = Object.values(livePatch.nodes).find((n) => n?.type === 'es9');
        return smooth((es9 ? es9DelayS(es9Snapshot(es9.id)) : null) ?? browserDelayS(ctx as AudioContext));
      },
      delayMs: () => params.delayMs ?? 0,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
    });
    for (const p of mmbridgeDef.params) {
      const sync = syncParam(p.id);
      if (sync) sender.setSync(sync.control, sync.output, params[p.id] ?? p.defaultValue);
    }
    const link = openMmLink(node.id, sender);

    tap.port.onmessage = (e: MessageEvent<{ type?: string } & MmChanges>) => {
      if (e.data?.type === 'changes') sender.changes(e.data);
    };

    // Time stood still while sound was off, so say everything again.
    const onCtxState = (): void => {
      if (ctx.state === 'running') link.pushAll();
    };
    ctx.addEventListener?.('statechange', onCtxState);

    const onPageHide = (): void => closeMmLink(node.id);
    const page = typeof window !== 'undefined' && 'addEventListener' in window ? window : null;
    page?.addEventListener('pagehide', onPageHide);

    return {
      domain: 'audio',
      inputs: new Map([
        ...JACKS.map((n) => [`out${n}`, { node: tap, input: n - 1 }] as const),
        ...SYNC_OUTS.flatMap((n) =>
          MM_SYNC_CV_CONTROLS.map(
            (control) =>
              [`sync${n}_${control}_cv`, { node: tap, input: syncCvLane(control, n - 1) }] as const,
          ),
        ),
      ]),
      outputs: new Map(),
      setParam(paramId, value) {
        params[paramId] = value;
        if (/^out\d+_(class|range)$/.test(paramId)) {
          tap.port.postMessage({ type: 'config', ...mmTapConfig(params) });
        }
        const sync = syncParam(paramId);
        if (sync) sender.setSync(sync.control, sync.output, value);
      },
      readParam: (paramId) => params[paramId],
      read: (key) => (key === 'stats' ? sender.stats() : undefined),
      dispose() {
        page?.removeEventListener('pagehide', onPageHide);
        ctx.removeEventListener?.('statechange', onCtxState);
        // Puts the eight jacks at 0 V on its way out.
        closeMmLink(node.id);
        sender.dispose();
        tap.port.onmessage = null;
        tap.port.postMessage({ type: 'dispose' });
        try { tap.disconnect(); } catch { /* already gone */ }
        try { pin.disconnect(); } catch { /* already gone */ }
      },
    };
  },
};

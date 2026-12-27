// packages/web/src/lib/video/modules/blood.ts
//
// BLOOD — single-instance, owner-only interactive video module (the NBlood/
// Build-engine port; the DOOM module's analogue). Phase 1 is SINGLE-PLAYER:
// one shared owner-spawned node, this peer runs its own WASM-backed NBlood
// instance + renders the Build software framebuffer into a GL texture.
//
// Engine reuse map (from DOOM): build-doom-wasm.sh → build-blood-wasm.sh;
// doom-runtime.ts → blood-runtime.ts; doomkeys.ts → blood-keys.ts; DoomCard →
// BloodCard. The multiplayer lockstep stack (doom-lockstep/doom-netcode) is
// reused VERBATIM in a later phase; Phase 1 ships single-player only.
//
// DATA: the 1997 SHAREWARE set (episode 1) is BUNDLED + committed under
// static/blood/, so there IS out-of-box play; the full game stays a
// user-supplied override (picker or `task setup:blood`). Canonical answer:
// docs/adr/007-game-asset-distribution.md (it supersedes PHASE0-STATUS.md §3,
// which still says "user-supplied only"). If the required RFFs cannot be
// resolved at all the card shows "Blood data missing".
//
// Inputs (CV-typed gates — single player, one group, unlike DOOM's 4 per-slot):
//   up/down/left/right, fire, altfire, use, jump, crouch, weapnext/weapprev,
//   esc, enter — rising edges enqueue Build scancodes into the WASM input queue.
// Outputs:
//   out (video): the Build software framebuffer (aspect-correct letterboxed).
//   audio_l / audio_r (audio): the live game-audio mixer (MultiVoc SFX + OPL3
//     music), captured via a blood-pcm AudioWorklet (see setupPcmWorklet).
//
// NOTE (kill-gate status): blood.wasm LINKS and the engine renders the real
// BLOOD main menu from the bundled shareware (PHASE1-STATUS.md §2) — the
// kill-gate is PASSED, nothing is gating a rendered frame. `task setup:blood`
// only widens episode 1 to the full game.

import type { VideoModuleDef } from '$lib/video/module-registry';
import type { VideoNodeHandle, VideoNodeSurface } from '$lib/video/engine';
import { aspectFitScale } from '$lib/video/video-res';
import { BloodRuntime, loadBloodData } from '$lib/blood/blood-runtime';
import {
  makePcmPumpState,
  planPcmPump,
  PCM_MAX_CHUNK_FRAMES,
} from '$lib/blood/blood-pcm-schedule';
import { detectEdge, makeEdgeState, type EdgeState } from '$lib/doom/cv-gate-edge';
import {
  CV_GATE_PORT_IDS,
  SCANCODE_FOR_CV_GATE,
  SCANCODE_FOR_KEYBOARD_CODE as KEYBOARD_CODE_SCANCODE,
  type BloodCvGatePortId,
} from '$lib/blood/blood-keys';

// Fragment shader: sample the Build framebuffer (RGBA8 from softsurface) +
// letterbox into the engine FBO. Build games render at 320×200 (10:8 → 1.6:1
// pixel-aspect, like DOOM); the letterbox math is res-adaptive via ctx.res.
const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uTex;
uniform float uHasFrame;
uniform vec2 uLetterbox;

void main() {
  if (uHasFrame < 0.5) {
    // Idle: dark red scanline texture — reads as "alive, no signal" (Blood-red).
    float scan = 0.5 + 0.5 * sin(vUv.y * 100.0);
    outColor = vec4(0.06, 0.01, 0.01, 1.0) * scan;
    return;
  }
  vec2 centered = (vUv - 0.5) / uLetterbox + 0.5;
  if (centered.x < 0.0 || centered.x > 1.0 || centered.y < 0.0 || centered.y > 1.0) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  // softsurface emits RGBA (R in low byte — we set the masks in the shim), so
  // no BGRA swizzle here (DOOM's was BGRA).
  outColor = vec4(texture(uTex, centered).rgb, 1.0);
}`;

interface BloodParams {
  audioGain: number; // 0..2
  fillMode: number; // 0 = letterbox (default), 1 = fill (cover-crop)
}

const DEFAULTS: BloodParams = { audioGain: 1.0, fillMode: 0 };

// Default Build framebuffer size (320×200) until the engine reports a real one.
const DEFAULT_W = 320;
const DEFAULT_H = 200;

// AudioWorkletProcessor URL — served as a static asset under
// /blood/blood-pcm-worklet.js. Loaded lazily per AudioContext (WeakSet avoids a
// double-add on hot-reload / second spawn within the same context; addModule
// twice in ONE context throws). maxInstances:1 means we hit this once per page.
const BLOOD_PCM_WORKLET_URL = '/blood/blood-pcm-worklet.js';
const PCM_WORKLET_LOADED = new WeakSet<BaseAudioContext>();

async function ensureBloodPcmWorklet(ac: BaseAudioContext): Promise<void> {
  if (PCM_WORKLET_LOADED.has(ac)) return;
  await ac.audioWorklet.addModule(BLOOD_PCM_WORKLET_URL);
  PCM_WORKLET_LOADED.add(ac);
}

// ⚠ THERE IS NO `PCM_MIX_RATE` CONSTANT ANY MORE, AND ITS ABSENCE IS THE FIX.
// The pump used to post a fixed `Math.round(44100 / 60)` = 735 frames per
// `setInterval(..., 16)` tick. The ring it feeds is drained at the CONTEXT's
// rate (this app pins 48 000 Hz), and the tick fires whenever the main thread —
// busy running the Build engine in rAF — allows, so production was
// `735 × whatever` against a flat 48 000/s drain: 62 % of demand on an IDLE box,
// 1.7 % under a forced stall, and the worklet's "generous headroom" could never
// accumulate because production never once exceeded consumption. The frames a
// tick owes now come from `planPcmPump` (imported above), off the context clock.
// See `$lib/blood/blood-pcm-schedule.ts` for the measurements and the arithmetic.

/** Card-facing handle (engine.read(id, 'extras')). The BLOOD analogue of
 *  DoomHandleExtras, trimmed to the single-player Phase-1 surface. */
export interface BloodHandleExtras {
  /** The live runtime (null while WASM/data load, or if not built). */
  getRuntime(): BloodRuntime | null;
  /** Load the WASM + user-supplied data, then boot the engine. Returns an error
   *  string (e.g. data-missing / not-built) or null on success. Idempotent. */
  ensureLoaded(): Promise<string | null>;
  /** Push a KeyboardEvent.code (the card translates → Build scancode). Returns
   *  true if the code is mapped. */
  pushKeyboardKey(code: string, pressed: boolean): boolean;
  /** Names of any REQUIRED Blood data files that were missing at load (so the
   *  card can show the "load your data" prompt). Empty once loaded OK. */
  missingDataFiles(): string[];
  /** Discard a prior (failed) load so a fresh ensureLoaded() re-attempts — used
   *  after the owner supplies in-browser data, so the data-missing result can be
   *  retried without re-spawning the node. Disposes any partly-booted runtime. */
  resetLoad(): void;
}

export const bloodDef: VideoModuleDef = {
  type: 'blood',
  palette: { top: 'Games', sub: 'Emulators' },
  domain: 'video',
  label: 'blood',
  category: 'sources',
  // ONE BLOOD node per rack (mirrors DOOM's one-shared-node model).
  maxInstances: 1,
  // Owner-only: like DOOM, only the rack owner may add it.
  ownerOnly: true,
  inputs: [
    ...CV_GATE_PORT_IDS.map((base) => ({
      id: base,
      type: 'cv' as const,
      // Movement/action gates are level-sensitive (held while HIGH); esc/enter
      // are menu triggers. Both flow through the unified cv/gate cable.
      edge: (base === 'esc' || base === 'enter' ? 'trigger' : 'gate') as 'trigger' | 'gate',
      paramTarget: `cv_${base}`,
    })),
  ],
  outputs: [
    { id: 'out', type: 'video' },
    { id: 'audio_l', type: 'audio' },
    { id: 'audio_r', type: 'audio' },
  ],
  params: [
    { id: 'audioGain', label: 'Gain', defaultValue: 1, min: 0, max: 2, curve: 'linear' },
    { id: 'fillMode', label: 'Fill', defaultValue: DEFAULTS.fillMode, min: 0, max: 1, curve: 'discrete' },
    // Synthetic CV-edge params (one per gate port), hidden from the card.
    ...CV_GATE_PORT_IDS.map((base) => ({
      id: `cv_${base}`,
      label: base.toUpperCase(),
      defaultValue: 0,
      min: 0,
      max: 1,
      curve: 'linear' as const,
    })),
  ],
  docs: {
    blurb: 'First-person shooter from 1997, shown as video',
    explanation:
      'BLOOD runs the NBlood (Build-engine) port of Blood as an interactive video source. ' +
      'It is owner-only and single-instance — the rack owner spawns it and plays; the ' +
      'video output is the Build software-rendered framebuffer, letterboxed into the engine ' +
      'canvas. The card boots OUT-OF-BOX: the 1997 Blood SHAREWARE data ("The Way of All ' +
      'Flesh", episode 1) is bundled under static/blood/, so no picker is needed. The ' +
      '"Load full Blood data…" picker is an OPTIONAL override — point it at a copy of the ' +
      'full game you own (GOG/Steam One Unit Whole Blood or Fresh Supply) to play all episodes.',
    inputs: {
      up: 'CV gate — move forward while the gate is held HIGH.',
      down: 'CV gate — move backward while held HIGH.',
      left: 'CV gate — turn left while held HIGH.',
      right: 'CV gate — turn right while held HIGH.',
      fire: 'CV gate — fire the current weapon while the gate is held HIGH.',
      altfire: 'CV gate — alternate fire while held HIGH.',
      use: 'CV gate — open doors / use switches while held HIGH.',
      jump: 'CV gate — jump while held HIGH.',
      crouch: 'CV gate — stay crouched while held HIGH.',
      weapnext: 'CV gate — select the next weapon while held HIGH.',
      weapprev: 'CV gate — select the previous weapon while held HIGH.',
      esc: 'CV trigger — open / back out of the menu (fires once per rising edge).',
      enter: 'CV trigger — confirm the highlighted menu item (fires once per rising edge).',
    },
    outputs: {
      out: 'The Build software-rendered game framebuffer, aspect-correct letterboxed into the canvas.',
      audio_l: 'Left channel of the live game audio — MultiVoc SFX + the OPL3 software-FM music synth, captured from the engine mixer and scaled by Gain. Patch it into a SCOPE, RECORDERBOX, or your output bus.',
      audio_r: 'Right channel of the same live game-audio mixer stream (real stereo, not a duplicated channel), scaled by Gain, so the two sides can be routed independently downstream.',
    },
    controls: {
      audioGain: 'Trims the game-audio level feeding audio_l/audio_r (0..2, default 1), applied live on top of the worklet makeup gain.',
      fillMode: 'Letterbox (preserve aspect, default) vs fill (cover-crop) the canvas.',
    },
  },

  // ⚠ THE THIRTEEN CV-GATE PARAMS HAVE NO USER CONTROL AND NEVER DID (#1726).
  // Each is the synthetic target of the identically-named `paramTarget` jack
  // above — the CV bridge writes a raw 0..1 swing and `setParam` edge-detects it
  // into a Build scancode — so there is nothing here for a player to turn. The
  // card never painted one either; the difference is that the fact is now
  // DECLARED, which is what lets `module-face-lint` demand a rank for every
  // OTHER param instead of shrugging at fifteen. `writer: 'cv-port'` is anchored
  // to this def's own `inputs` in both directions by `no-user-control.ts`, so
  // the claim cannot describe a wiring the engine does not have.
  //
  // ZERO ATTEST: `noUserControl` is stripped by the shared normalizer
  // (`scripts/attest-code-basis.ts`) alongside `face`/`docs`/`controlFamilies`,
  // so declaring it on a video def costs no GPU re-attest.
  noUserControl: CV_GATE_PORT_IDS.map((base) => ({
    param: `cv_${base}`,
    writer: 'cv-port' as const,
    why:
      `synthetic CV-gate target: the \`${base}\` jack writes it and blood.ts edge-detects that `
      + 'level into a Build scancode. There is no control here — the player patches a gate, or '
      + 'clicks the picture and uses the keyboard.',
  })),

  face: {
    // ⚠ `'none'` AND IT IS THE ONLY HONEST LITERAL, though — unlike modtris or
    // tempolock — it is not MECHANICALLY forced: blood really does have
    // `audio_l`, so `primaryAudioOutPortId` resolves and a `'scope'` or
    // `'meter'` glyph would bind to a live tap rather than a dead static one.
    // It is still wrong here for two reasons. `laneGlyphFor` short-circuits to
    // `'picture'` for a video def, so the declared literal would paint NOTHING
    // at any tier; and it would spin up an AnalyserNode tap on the game mixer
    // whose output no surface ever reads. A glyph nobody can see, costing a tap.
    glyph: 'none',

    // The dock body — see $lib/ui/modules/blood/. This is not the #1928 shape:
    // BloodCard owns no picture, so nothing visual is rescued by it. What it
    // rescues is the module's BOOT, which had exactly one caller in the tree and
    // it was that card. See the extension's own header.
    extension: 'blood',

    order: [
      // 1. The only continuous control on the module, and the only one that
      //    changes anything a player can hear: it trims the whole game mixer
      //    (MultiVoc SFX + the OPL3 music synth) feeding audio_l/audio_r, live,
      //    on top of the worklet's makeup gain.
      'audioGain',
      // 2. LETTERBOX vs FILL. `discrete 0..1`, so `paramCellKind` derives a
      //    TOGGLE for free — and no `options[]` roster is declared for its two
      //    captions ON PURPOSE: `params` is NOT hash-transparent on a def inside
      //    the WebGL attest basis, so two words would cost a real-GPU re-attest
      //    plus a contract re-pin. It ranks below GAIN because it changes how
      //    the picture is CROPPED and nothing about what the module does; it is
      //    also the control the player sets once and leaves, which is exactly
      //    why it is in ACKNOWLEDGED_LATCHING rather than `face.momentary`.
      'fillMode',
    ],

    // ONE band. Two controls is not two ideas, and padding this to a second
    // page to reach a tab rail is the shape the owner's control-heavy ruling
    // was written against. The band is where the two controls sit; the module
    // itself is the body above them.
    pages: [{ id: 'output', label: 'output', controls: ['audioGain', 'fillMode'] }],
  },

  factory(ctx, node): VideoNodeHandle {
    const gl = ctx.gl;
    const program = ctx.compileFragment(FRAG_SRC);
    const uTex = gl.getUniformLocation(program, 'uTex');
    const uHasFrame = gl.getUniformLocation(program, 'uHasFrame');
    const uLetterbox = gl.getUniformLocation(program, 'uLetterbox');

    const { fbo, texture } = ctx.createFbo();
    const bloodAspect = DEFAULT_W / DEFAULT_H;

    const sourceTex = gl.createTexture();
    if (!sourceTex) throw new Error('BLOOD: createTexture failed');
    let texW = DEFAULT_W;
    let texH = DEFAULT_H;
    gl.bindTexture(gl.TEXTURE_2D, sourceTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, texW, texH, 0, gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array(texW * texH * 4));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    let runtime: BloodRuntime | null = null;
    let loaded = false;
    let loadError: string | null = null;
    let loadPending: Promise<string | null> | null = null;
    let hasFrame = false;
    let missingFiles: string[] = [];

    const edgeStates = new Map<string, EdgeState>();
    for (const base of CV_GATE_PORT_IDS) edgeStates.set(base, makeEdgeState());

    const params: BloodParams & Record<string, number> = {
      ...DEFAULTS,
      ...(node.params as Partial<BloodParams>),
    };

    // Persistent audio bridges. MultiVoc (SFX) + the OPL3 music synth mix into
    // interleaved-stereo pages drained by a blood-pcm AudioWorklet into these
    // gains. Same identity contract as DOOM so an early-wired cable lights up
    // once the worklet loads (the cable captures the ref at addEdge time).
    const audioSources = new Map<string, { node: AudioNode; output: number }>();
    let leftGain: GainNode | null = null;
    let rightGain: GainNode | null = null;
    let pcmWorklet: AudioWorkletNode | null = null;
    let pumpInterval: ReturnType<typeof setInterval> | null = null;
    // Silent keep-alive (worklet -> gain(0) -> destination): without ANY path to
    // ctx.destination Chromium treats the worklet as an orphan + process() never
    // runs, so posted PCM never reaches a downstream SCOPE (its AnalyserNode is a
    // sink but doesn't terminate the graph). Gain 0 = inaudible here; the real
    // signal flows through leftGain/rightGain in parallel. Mirrors DOOM.
    let pcmKeepAlive: GainNode | null = null;
    if (ctx.audioCtx) {
      const ac = ctx.audioCtx;
      leftGain = ac.createGain();
      leftGain.gain.value = 1;
      rightGain = ac.createGain();
      rightGain.gain.value = 1;
      audioSources.set('audio_l', { node: leftGain, output: 0 });
      audioSources.set('audio_r', { node: rightGain, output: 0 });
      void setupPcmWorklet(ac);
    }

    // Wire the blood-pcm worklet: split its stereo output to audio_l/audio_r,
    // keep it alive, and pump the WASM mixer at ~60 Hz. Defined after the call
    // site (function-declaration hoisting); `runtime` is filled in by
    // ensureLoaded and the pump no-ops until it is initialized.
    async function setupPcmWorklet(ac: BaseAudioContext): Promise<void> {
      try {
        await ensureBloodPcmWorklet(ac);
        const node = new AudioWorkletNode(ac, 'blood-pcm', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        pcmWorklet = node;
        const splitter = ac.createChannelSplitter(2);
        node.connect(splitter);
        if (leftGain) splitter.connect(leftGain, 0);
        if (rightGain) splitter.connect(rightGain, 1);
        if ('destination' in ac && ac.destination) {
          pcmKeepAlive = ac.createGain();
          pcmKeepAlive.gain.value = 0;
          node.connect(pcmKeepAlive);
          pcmKeepAlive.connect(ac.destination);
        }
        // ⚠ THE TICK OWES WHAT THE CONTEXT CLOCK SAYS, NOT A CONSTANT. See the
        // note beside the deleted `PCM_MIX_RATE` above and the full derivation in
        // `blood-pcm-schedule.ts`. `planPcmPump` is pure and unit-tested; all this
        // does is run its answer against the mixer.
        //
        // ⚠ THE TICK PERIOD IS STILL 16 ms AND THAT IS NOT A BUDGET. It is how
        // often we ASK; how much we mix is decided by the clock, so a tick that
        // arrives 900 ms late mixes 900 ms of audio instead of 15 ms of it. That
        // is the whole difference between this and what it replaced.
        let pump = makePcmPumpState();
        pumpInterval = setInterval(() => {
          if (!runtime || !runtime.isInitialized() || !pcmWorklet) return;
          const plan = planPcmPump(pump, ac.currentTime, ac.sampleRate);
          pump = plan.next;
          // `bpt_pump_audio` clamps to its own scratch, so a catch-up tick makes
          // several calls. Each returns a freshly-allocated interleaved chunk.
          let owed = plan.frames;
          while (owed > 0) {
            const want = owed > PCM_MAX_CHUNK_FRAMES ? PCM_MAX_CHUNK_FRAMES : owed;
            const frames = runtime.getPcmFrames(want);
            const got = frames.length >> 1;
            if (got <= 0) break; // mixer returned nothing — stop asking this tick
            pcmWorklet.port.postMessage({ type: 'pcm', samples: frames });
            owed -= got;
          }
          // The mixer gave us less than the clock asked for; do not book the
          // shortfall as delivered or the ring accounting drifts permanently.
          if (owed > 0) pump = { ...pump, delivered: pump.delivered - owed };
        }, 16);
        try { pcmWorklet.port.postMessage({ type: 'gain', value: params.audioGain }); } catch { /* */ }
      } catch (e) {
        // Worklet load failed (CSP / static asset missing) — audio_l/r stay silent.
        // eslint-disable-next-line no-console
        console.warn('[BLOOD] AudioWorklet load failed; audio_l/r will be silent', e);
      }
    }

    async function ensureLoaded(): Promise<string | null> {
      if (loaded) return loadError;
      if (loadPending) return loadPending;
      const work = (async () => {
        const { runtime: rt, error: rtErr } = await BloodRuntime.load();
        if (!rt) {
          loadError = rtErr ?? 'BLOOD runtime failed to load';
          loaded = true;
          return loadError;
        }
        const { files, missing } = await loadBloodData();
        missingFiles = missing;
        if (missing.length > 0) {
          loadError = `Blood data missing (${missing.join(', ')}) — run \`task setup:blood\` with a copy you own.`;
          loaded = true;
          return loadError;
        }
        try {
          rt.init(files);
        } catch (e) {
          // The engine aborts in its resource loader if a required file is bad.
          loadError = e instanceof Error ? e.message : String(e);
          loaded = true;
          return loadError;
        }
        runtime = rt;
        loaded = true;
        loadError = null;
        return null;
      })();
      loadPending = work;
      return work;
    }

    function resetLoad(): void {
      // Tear down a partly-booted runtime + clear the load latch so a fresh
      // ensureLoaded() (after the owner supplies in-browser data) re-attempts.
      if (runtime) {
        try {
          runtime.dispose();
        } catch {
          /* */
        }
      }
      runtime = null;
      loaded = false;
      loadError = null;
      loadPending = null;
      missingFiles = [];
      hasFrame = false;
    }

    function pushKeyboardKey(code: string, pressed: boolean): boolean {
      if (!runtime) return false;
      // Lazy import avoided — the card already has the map; here we re-derive
      // from blood-keys via the runtime path. Keep it simple: the card passes
      // already-translated keys via the runtime; this convenience handles codes.
      const scancode = KEYBOARD_CODE_SCANCODE[code];
      if (scancode === undefined) return false;
      runtime.setKey(scancode, pressed);
      return true;
    }

    function uploadFramebufferToTexture(buf: Uint8ClampedArray, w: number, h: number): void {
      gl.bindTexture(gl.TEXTURE_2D, sourceTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      if (w !== texW || h !== texH) {
        // Resolution changed (engine set its real video mode) — reallocate.
        texW = w;
        texH = h;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      }
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      hasFrame = true;
    }

    const surface: VideoNodeSurface = {
      fbo,
      texture,
      draw(frame) {
        if (runtime && runtime.isInitialized()) {
          try {
            runtime.runFrame();
          } catch {
            /* an asyncify rewind fault must never break the surface tick */
          }
          if (runtime.hasFrame()) {
            const { width, height } = runtime.resolution();
            const fb = runtime.getFramebuffer();
            if (fb && width > 0 && height > 0) uploadFramebufferToTexture(fb, width, height);
          }
        }

        const g = frame.gl;
        g.bindFramebuffer(g.FRAMEBUFFER, fbo);
        g.viewport(0, 0, ctx.res.width, ctx.res.height);
        g.useProgram(program);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, sourceTex);
        g.uniform1i(uTex, 0);
        g.uniform1f(uHasFrame, hasFrame ? 1.0 : 0.0);
        const { sx, sy } = aspectFitScale(
          bloodAspect,
          ctx.res.width / ctx.res.height,
          params.fillMode >= 0.5 ? 'fill' : 'letterbox',
        );
        g.uniform2f(uLetterbox, sx, sy);
        ctx.drawFullscreenQuad();
        g.bindFramebuffer(g.FRAMEBUFFER, null);
      },
      dispose() {
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(texture);
        gl.deleteTexture(sourceTex);
        gl.deleteProgram(program);
        if (pumpInterval !== null) { clearInterval(pumpInterval); pumpInterval = null; }
        if (pcmWorklet) {
          try { pcmWorklet.port.postMessage({ type: 'reset' }); } catch { /* */ }
          try { pcmWorklet.disconnect(); } catch { /* */ }
          pcmWorklet = null;
        }
        if (pcmKeepAlive) { try { pcmKeepAlive.disconnect(); } catch { /* */ } pcmKeepAlive = null; }
        if (leftGain) try { leftGain.disconnect(); } catch { /* */ }
        if (rightGain) try { rightGain.disconnect(); } catch { /* */ }
        if (runtime) runtime.dispose();
        runtime = null;
      },
    };

    const extras: BloodHandleExtras = {
      getRuntime() {
        return runtime;
      },
      ensureLoaded,
      pushKeyboardKey,
      missingDataFiles() {
        return missingFiles;
      },
      resetLoad,
    };

    return {
      domain: 'video',
      surface,
      audioSources,
      setParam(paramId, value) {
        if (paramId in params) (params as Record<string, number>)[paramId] = value;
        // Forward the Gain knob to the worklet's makeup multiplier live.
        if (paramId === 'audioGain' && pcmWorklet) {
          try { pcmWorklet.port.postMessage({ type: 'gain', value }); } catch { /* */ }
        }
        // CV-gate edge → scancode key. Single group (single-player).
        if (paramId.startsWith('cv_')) {
          const base = paramId.slice(3) as BloodCvGatePortId;
          const state = edgeStates.get(base);
          if (!state) return;
          const sc = SCANCODE_FOR_CV_GATE[base];
          if (sc === undefined) return;
          const ev = detectEdge(state, value);
          if (!ev || !runtime) return;
          runtime.setKey(sc, ev.pressed);
        }
      },
      readParam(paramId) {
        return (params as Record<string, number>)[paramId];
      },
      read(key) {
        if (key === 'extras') return extras;
        if (key === 'loaded') return loaded;
        if (key === 'loadError') return loadError;
        if (key === 'hasFrame') return hasFrame;
        return undefined;
      },
      dispose() {
        surface.dispose();
      },
    };
  },
};

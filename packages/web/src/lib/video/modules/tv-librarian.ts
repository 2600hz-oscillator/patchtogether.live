// packages/web/src/lib/video/modules/tv-librarian.ts
//
// TV LIBRARIAN — international live-TV source. A country picker (2D world map)
// → channel list → HLS stream → an UNTAINTED video texture + stereo audio.
// Built on the VIDEOBOX pattern (external <video> element → engine FBO texture
// → `video` out + extracted stereo audio); the ONLY difference is the source:
// a remote HLS stream attached via hls.js (in the card) instead of a local
// object-URL file.
//
// Phase-0 spike (validated under the real /r/ COEP require-corp headers): a
// famelack <video crossorigin=anonymous> fed by hls.js (a) plays and (b)
// yields an untainted WebGL2 texture (readPixels with no SecurityError) for
// every sampled stream (6/6 played + untainted, 0 COEP-blocked). So `video`
// out is a genuine downstream-usable texture, not play-only. Streams lacking
// ACAO simply fail to load under COEP → the card marks them "unavailable" and
// auto-skips; they never taint or hang.
//
// The factory is DOM-free + multiplayer-agnostic. The CARD owns hls.js, the
// <video> element, the dataset fetch, the picker UI, and the channel-selection
// writes to node.data (synced to rack-mates). The factory owns the FBO + the
// frame uploader (shared video-frame-upload pump) + the audio splitter + the
// two gate OUTPUT ConstantSourceNodes (channel_changed / stream_online), which
// the card drives via the handle extras.
//
// Inputs (CV, optional — both play-only-safe triggers):
//   next   (gate, edge:'trigger', paramTarget=cv_next):   rising edge → next channel in country.
//   random (gate, edge:'trigger', paramTarget=cv_random): rising edge → random channel.
//
// Outputs:
//   video            (video):  the live frame texture (untainted for streams w/ ACAO).
//   audio_l/audio_r  (audio):  stereo from the stream's audio track (MediaElementSource).
//   channel_changed  (gate, edge:'trigger'): one pulse when a new channel is tuned.
//   stream_online    (gate, edge:'gate'):    high while the stream is actually playing.

import type { VideoModuleDef } from '$lib/video/module-registry';
import type { VideoNodeHandle, VideoNodeSurface } from '$lib/video/engine';
import { createVideoFrameUploader } from '$lib/video/video-frame-upload';
import { createVideoAudioKeepAlive, type VideoAudioKeepAlive } from '$lib/video/video-audio-keepalive';
import { TRIGGER_PULSE_S, pulseTriggerNow } from '$lib/audio/gate-trigger';

// Shader: passthrough of the source texture with a mute-time idle pattern so an
// empty card reads as "alive but empty" (mirrors VIDEOBOX / CAMERA idle look).
const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uTex;
uniform float uHasInput;
uniform float uGain;       // post-multiplier on RGB

void main() {
  if (uHasInput < 0.5) {
    float v = vUv.y * 0.05;
    outColor = vec4(0.05, 0.05, 0.09 + v, 1.0);
    return;
  }
  outColor = vec4(texture(uTex, vUv).rgb * uGain, 1.0);
}`;

/** Metadata for a tuned channel, persisted so peers without the dataset loaded
 *  still render an informative label (and tune to the same stream). */
export interface TvChannelMeta {
  nanoid: string;
  name: string;
  /** The HLS stream URL (so a peer can attach hls.js to the same stream). */
  streamUrl: string;
  country: string;
  languages: string[];
}

/** Persisted shape on node.data. The CARD is the only writer (Yjs-CRDT type);
 *  the factory NEVER touches data. */
export interface TvLibrarianData {
  /** Selected country (UPPERCASE ISO-2), or null until the user picks one. */
  countryCode: string | null;
  /** The currently-tuned channel, or null. Carries name + url so peers tune too. */
  channel: TvChannelMeta | null;
}

export const TV_LIBRARIAN_DATA_DEFAULTS: TvLibrarianData = {
  countryCode: null,
  channel: null,
};

/** Handle extras — the card calls these to drive audio + the gate outputs. */
export interface TvLibrarianHandleExtras {
  /** Wire the <video> element's audio into audio_l / audio_r. Call AFTER the
   *  element has a live src (hls attached + first frame). Idempotent. */
  wireAudio(): void;
  /** Tear down the MediaElementSource (channel swap / unmount). */
  unwireAudio(): void;
  isAudioWired(): boolean;
  /** Pulse the channel_changed trigger output (one short rising edge). */
  pulseChannelChanged(): void;
  /** Drive the stream_online gate output high/low (level-sensitive). */
  setStreamOnline(on: boolean): void;
}

interface TvLibrarianParams {
  gain: number;
  /** Synthetic edge-detector params for the two trigger inputs (the bridge
   *  writes the gate level here; the card reads + edge-detects). */
  cv_next: number;
  cv_random: number;
}

const DEFAULTS: TvLibrarianParams = {
  gain: 1.0,
  cv_next: 0,
  cv_random: 0,
};

export const tvLibrarianDef: VideoModuleDef = {
  type: 'tvLibrarian',
  palette: { top: 'Video modules', sub: 'Sources' },
  domain: 'video',
  label: 'tv librarian',
  category: 'sources',
  // No hard cap — multiple "TVs" tuned to different countries is a legit
  // wall-of-screens use case (like VIDEOBOX).
  inputs: [
    // next / random: gate (trigger) inputs routed through the standard CV
    // bridge as synthetic params so the engine setParam path catches edges
    // (mirrors VIDEOBOX's play_trigger → cv_play_trigger). edge:'trigger'
    // declares the consumer interpretation (fire ONCE per rising edge).
    { id: 'next',   type: 'gate', edge: 'trigger', paramTarget: 'cv_next' },
    { id: 'random', type: 'gate', edge: 'trigger', paramTarget: 'cv_random' },
  ],
  outputs: [
    { id: 'video',   type: 'video' },
    { id: 'audio_l', type: 'audio' },
    { id: 'audio_r', type: 'audio' },
    // channel_changed: a trigger pulse on each tune. stream_online: a held gate
    // (high while playing). edge declares the consumer interpretation.
    { id: 'channel_changed', type: 'gate', edge: 'trigger' },
    { id: 'stream_online',   type: 'gate', edge: 'gate' },
  ],
  params: [
    { id: 'gain',      label: 'Gain',         defaultValue: DEFAULTS.gain,   min: 0, max: 2, curve: 'linear' },
    // Hidden synthetic edge-detector params for the trigger inputs.
    { id: 'cv_next',   label: 'Next',         defaultValue: 0, min: 0, max: 1, curve: 'linear' },
    { id: 'cv_random', label: 'Random',       defaultValue: 0, min: 0, max: 1, curve: 'linear' },
  ],

  docs: {
    blurb: 'Live TV channels from around the world',
    explanation: "An international live-TV source: pick a country (click the 2D equirectangular world map, which snaps to the nearest country centroid that has channels, or use the country dropdown), pick a channel from that country's list, and the NODE attaches that channel's HLS (.m3u8) stream via hls.js to an internal crossorigin video element — the stream's lifetime belongs to the node, not to whichever surface is mounted, so it tunes, keeps playing and answers its triggers with no card and no faceplate open. The engine samples that element into a WebGL framebuffer — the fragment shader is a straight passthrough of the live frame (when no stream is up it draws a dim near-black idle gradient so the card reads as \"alive but empty\"), so the video output is a genuine downstream-usable texture, not play-only. Frames are uploaded at the source's decode cadence (requestVideoFrameCallback, Firefox falls back to a currentTime-advance check) and downscaled to the engine resolution, so a high-bitrate stream doesn't flood GPU texture traffic. The stream's audio track is split into a stereo pair on the audio outs, with a silent gain-0 keep-alive that keeps the element decoding at full rate even when audio isn't patched. Channel metadata (country + channel name + stream URL) is persisted to the node so rack-mates tune to the SAME stream; geo-blocked entries are kept and marked, youtube-only entries are dropped, and a stream that fails to load (no CORS/ACAO under COEP, or 12s with no frame) is marked unavailable and auto-skips to the next channel rather than hanging. The faceplate\'s tuner body carries a 16:9 picture of the module\'s own video output with a SCREEN on/off switch, a map/list segmented toggle, the country picker, the channel list (geo-blocked entries badged) and \"random\" / \"next ▸\" buttons (DOM-only, not module params), plus a legal disclaimer and Famelack/iptv-org attribution. Usage: drop it as a video source and feed its output into a mixer or any video module; patch a clock into next to channel-surf hands-free, or random to roulette.",
    inputs: {
      next: "Trigger (gate cable, edge:'trigger'): a rising edge advances to the NEXT channel in the current country's list, wrapping to the first. Level-while-high does nothing; it fires once per rising edge. Patch a clock here to channel-surf in time.",
      random: "Trigger (gate cable, edge:'trigger'): a rising edge tunes a RANDOM channel from the current country (picked from the OTHERS when more than one exists, so it reliably changes). Fires once per rising edge, not while held.",
    },
    outputs: {
      video: "The live stream's frame as a video texture (untainted/downstream-usable for streams that send CORS/ACAO). Dim near-black gradient when nothing is tuned.",
      audio_l: "Left channel of the tuned stream's stereo audio (split from the stream's MediaElementSource). Silent (gain-0 constant source) when no stream is playing.",
      audio_r: "Right channel of the tuned stream's stereo audio. Silent (gain-0 constant source) when no stream is playing.",
      channel_changed: "Trigger out (gate cable, edge:'trigger'): one short rising-edge pulse each time a new channel is tuned. Patch into a downstream clock/reset/sample-and-hold.",
      stream_online: "Gate out (gate cable, edge:'gate'): held high while the stream is actually playing, low while loading, idle, or unavailable.",
    },
    controls: {
      gain: "Gain — output level for the picture (0 to 2, linear; default 1.0). The passthrough shader multiplies the sampled RGB by this (the uGain uniform), so 0 blacks the output, 1.0 is the identity and 2 doubles it (clipped at full scale by the 8-bit framebuffer). It scales the VIDEO only — the audio_l/audio_r outs are unaffected.",
      cv_next: "Next (hidden synthetic param, 0 to 1, default 0): the CV bridge writes the next input's gate level here; the node-owned HLS controller polls readParam and edge-detects a rising edge (<0.5 → >=0.5) to advance one channel. Not a user-facing knob.",
      cv_random: "Random (hidden synthetic param, 0 to 1, default 0): the CV bridge writes the random input's gate level here; the node-owned HLS controller polls readParam and edge-detects a rising edge to tune a random channel. Not a user-facing knob.",
    },
  },
  // ── THE FACE ───────────────────────────────────────────────────────────────
  //
  // TV LIBRARIAN is a PICTURE plus a ROSTER plus two navigation gestures, and
  // exactly one of those is param-shaped. So the face is one ranked control and
  // a body, which is what an honest face for this module looks like — compact
  // is the default and width is earned by the picture, not by padding.
  face: {
    // ⚠ A REAL CHOICE HERE, NOT A FORCED ONE, which is why it carries a reason.
    // `glyphBinding()` short-circuits on the first `type: 'audio'` OUTPUT, and
    // this def HAS two (audio_l / audio_r) — so unlike acidwarp or picturebox a
    // glyph literal here would resolve to a LIVE binding and the dead-glyph
    // clause would not catch it. It is 'none' because for a video module the
    // picture IS the module's identity in a rack and outranks a meter competing
    // with it for the tile (#1785). The tile picture arrives from
    // `hasVideoSurface(def)` — `domain === 'video'` and nothing else — so it is
    // free, per-node, and needs no glyph at all.
    glyph: 'none',

    // The tuner body — see $lib/ui/modules/tvLibrarian/. Promotion is what stops
    // BOTH surfaces rendering `TvLibrarianCard.svelte`, and this module's entire
    // browse-and-tune flow lives there, so without this file the promotion would
    // delete the only way to choose a station (#1928).
    extension: 'tvLibrarian',

    // One ranked key, because the module has one control a player turns. `gain`
    // scales the picture the module hands downstream; the two synthetic params
    // below are bridge caches and are declared out of the ranking rather than
    // ranked, which is the difference between a face and a wall of knobs.
    order: ['gain'],

    // A linear 0..2 output level whose landmark is unity at the MIDDLE of the
    // throw — the reading a fader gives for free and a rotary does not. There is
    // no card choice being preserved or overturned: the card never exposed
    // `gain` at all, so this is a fresh decision.
    paramCells: { gain: 'fader' },
  },

  // ⚠ WITHOUT THIS THE FACE PAINTS TWO CONTINUOUS ROTARIES OVER RAW GATE LEVELS.
  // `cv_next` / `cv_random` are bridge-written caches, not settings, and face
  // completeness is unconditional for a promoted def — so they are declared out
  // rather than left to be ranked. `'cv-port'` is the only legal writer for each
  // (`next` / `random` declare `paramTarget`, so `'internal'` is RED at
  // no-user-control.ts) and it is also the TRUE one.
  //
  // ⚠ IT IS NOT COSMETIC BEYOND THE FACEPLATE, and the PR body says so:
  // `exposable-controls.ts` drops a `noUserControl` param from
  // `listExposableControls` and `push-card-schema.ts` drops it from the Push 2
  // card. tvLibrarian has no explicit `PUSH_CARD_CONTROLS` entry, so its push
  // card is resolved from the live def and re-ranks itself from three params to
  // one. That is an improvement — a raw gate cache should never have been on a
  // hardware controller — but it is a behaviour change outside the face.
  noUserControl: [
    {
      param: 'cv_next',
      writer: 'cv-port',
      why:
        'written by the `next` gate bridge as a raw level (0..1). It is a CACHE, not a setting: '
        + 'the node-owned HLS controller polls it and edge-detects a rising edge to advance one '
        + 'channel, so a player turning a dial here would be overwritten by the next bridge write.',
    },
    {
      param: 'cv_random',
      writer: 'cv-port',
      why:
        'written by the `random` gate bridge as a raw level (0..1). Same cache shape as cv_next: '
        + 'the node-owned HLS controller edge-detects a rising edge on it to tune a random channel '
        + 'from the current country, and any value a player set would be replaced on the next edge.',
    },
  ],

  factory(ctx, node): VideoNodeHandle {
    const gl = ctx.gl;
    const program = ctx.compileFragment(FRAG_SRC);

    const uTex      = gl.getUniformLocation(program, 'uTex');
    const uHasInput = gl.getUniformLocation(program, 'uHasInput');
    const uGain     = gl.getUniformLocation(program, 'uGain');

    const { fbo, texture: outTexture } = ctx.createFbo();

    // rVFC-driven, engine-resolution-downscaled frame pump (shared with
    // VIDEOBOX). Replaces a per-tick full-res texImage2D(<video>) path.
    const uploader = createVideoFrameUploader({
      gl,
      width: ctx.res.width,
      height: ctx.res.height,
    });
    let videoEl: HTMLVideoElement | null = null;

    const params: TvLibrarianParams = { ...DEFAULTS };

    // ---- Audio plumbing (exact VIDEOBOX pattern) ----
    const audioSources = new Map<string, { node: AudioNode; output: number }>();
    let silentLeft: ConstantSourceNode | null = null;
    let silentRight: ConstantSourceNode | null = null;
    let mediaElSrc: MediaElementAudioSourceNode | null = null;
    let splitter: ChannelSplitterNode | null = null;
    let keepAlive: VideoAudioKeepAlive | null = null;
    let audioWired = false;

    // ---- Gate OUTPUT ConstantSourceNodes (channel_changed / stream_online) ----
    // Created at t=0 + published to audioSources so a cable can anchor to them
    // before the first event (mirrors DOOM's event gates). The card drives them
    // via the extras (pulseChannelChanged / setStreamOnline).
    let chChangedGate: ConstantSourceNode | null = null;
    let onlineGate: ConstantSourceNode | null = null;

    if (ctx.audioCtx) {
      const ac = ctx.audioCtx;
      const t0 = ac.currentTime;
      const l = ac.createConstantSource();
      l.offset.setValueAtTime(0, t0); l.start(); silentLeft = l;
      const r = ac.createConstantSource();
      r.offset.setValueAtTime(0, t0); r.start(); silentRight = r;
      audioSources.set('audio_l', { node: l, output: 0 });
      audioSources.set('audio_r', { node: r, output: 0 });

      const cc = ac.createConstantSource();
      cc.offset.setValueAtTime(0, t0); cc.start(); chChangedGate = cc;
      const og = ac.createConstantSource();
      og.offset.setValueAtTime(0, t0); og.start(); onlineGate = og;
      audioSources.set('channel_changed', { node: cc, output: 0 });
      audioSources.set('stream_online',   { node: og, output: 0 });
    }

    function wireAudio(): void {
      if (audioWired) return;
      if (!ctx.audioCtx) return;
      if (!videoEl) return;
      const ac = ctx.audioCtx;
      try {
        const ka = createVideoAudioKeepAlive(ac, videoEl);
        const split = ac.createChannelSplitter(2);
        ka.source.connect(split);
        keepAlive = ka;
        mediaElSrc = ka.source;
        splitter = split;
        audioSources.set('audio_l', { node: split, output: 0 });
        audioSources.set('audio_r', { node: split, output: 1 });
        audioWired = true;
        ctx.notifyAudioSourcesChanged?.(node.id);
      } catch (err) {
        console.warn('[tvLibrarian] createMediaElementSource failed:', err);
      }
    }

    function unwireAudio(): void {
      if (keepAlive) keepAlive.disconnect();
      if (splitter) try { splitter.disconnect(); } catch { /* */ }
      if (mediaElSrc) try { mediaElSrc.disconnect(); } catch { /* */ }
      keepAlive = null; mediaElSrc = null; splitter = null;
      const wasWired = audioWired;
      audioWired = false;
      if (silentLeft && silentRight) {
        audioSources.set('audio_l', { node: silentLeft, output: 0 });
        audioSources.set('audio_r', { node: silentRight, output: 0 });
      }
      if (wasWired) ctx.notifyAudioSourcesChanged?.(node.id);
    }

    function pulseChannelChanged(): void {
      if (!ctx.audioCtx || !chChangedGate) return;
      // Short rising-edge pulse (canonical trigger width); a downstream
      // edge-detector counts exactly one edge.
      //
      // ⚠ NOT a hand-rolled setValueAtTime pair — a rise+fall scheduled at
      // `currentTime` can land wholly behind the render frontier and collapse
      // to NOTHING, per boot, for every pulse. The shared primitive carries
      // the mechanism + measurements ($lib/audio/gate-trigger).
      pulseTriggerNow(chChangedGate, TRIGGER_PULSE_S);
    }

    function setStreamOnline(on: boolean): void {
      if (!ctx.audioCtx || !onlineGate) return;
      const ac = ctx.audioCtx;
      const t = ac.currentTime;
      onlineGate.offset.cancelScheduledValues(t);
      onlineGate.offset.setValueAtTime(on ? 1 : 0, t);
    }

    const surface: VideoNodeSurface = {
      fbo,
      texture: outTexture,
      draw(frame) {
        const g = frame.gl;
        const uploaded = uploader.uploadIfReady();
        const sourceTexture = uploader.texture;
        g.bindFramebuffer(g.FRAMEBUFFER, fbo);
        g.viewport(0, 0, ctx.res.width, ctx.res.height);
        g.useProgram(program);
        g.uniform1f(uHasInput, uploaded ? 1.0 : 0.0);
        g.uniform1f(uGain, params.gain);
        // ALWAYS bind unit 0: the frame when there is one, else null. This is
        // the #1390 fix (video-out.ts, recorderbox.ts) applied here. `uHasInput`
        // only decides whether the shader READS uTex; GL still checks the
        // binding on every draw. When nothing is tuned, unit 0 keeps whatever
        // was bound last, and that is often THIS node's own output: createFbo
        // leaves it bound, and the preview blit that paints the dock screen
        // and the lane thumbnail binds it every frame. Our FBO is the render
        // target, so the draw is a feedback loop and GL drops it. Measured
        // on CI (PR #2471, run 50851442809): 88 "Feedback loop formed"
        // warnings for 89 draws, and the screen stayed black because the
        // idle gradient was never drawn once. Whether ANY draw got through
        // depended on which preview blit ran last before the step, so a
        // change in loop timing (the frame cap) was enough to flip it.
        // A null binding reads as black and can never be the render target.
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, uploaded && sourceTexture ? sourceTexture : null);
        g.uniform1i(uTex, 0);
        ctx.drawFullscreenQuad();
        g.bindFramebuffer(g.FRAMEBUFFER, null);
      },
      resize(w, h) {
        uploader.setSize(w, h);
      },
      dispose() {
        unwireAudio();
        if (silentLeft) try { silentLeft.disconnect(); } catch { /* */ }
        if (silentRight) try { silentRight.disconnect(); } catch { /* */ }
        if (chChangedGate) try { chChangedGate.disconnect(); } catch { /* */ }
        if (onlineGate) try { onlineGate.disconnect(); } catch { /* */ }
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(outTexture);
        uploader.dispose();
        gl.deleteProgram(program);
        videoEl = null;
      },
    };

    const extras: TvLibrarianHandleExtras = {
      wireAudio,
      unwireAudio,
      isAudioWired: () => audioWired,
      pulseChannelChanged,
      setStreamOnline,
    };

    return {
      domain: 'video',
      surface,
      audioSources,
      setParam(paramId, value) {
        if (paramId in params) {
          (params as unknown as Record<string, number>)[paramId] = value;
        }
        // cv_next / cv_random edge detection is owned by the card (it polls
        // readParam + applies "next"/"random" channel selection). We accept the
        // value here so the bridge can route it.
      },
      readParam(paramId) {
        return (params as unknown as Record<string, number>)[paramId];
      },
      attachExternalSource(kind, el) {
        if (kind !== 'video') return;
        if (videoEl !== el) unwireAudio();
        videoEl = (el as HTMLVideoElement) ?? null;
        if (videoEl) uploader.attach(videoEl);
        else uploader.detach();
      },
      read(key) {
        if (key === 'extras') return extras;
        if (key === 'hasVideoElement') return videoEl !== null;
        if (key === 'audioWired') return audioWired;
        if (key === 'hasKeepAlive') return keepAlive !== null;
        if (key === 'uploadCount') return uploader.uploadCount;
        if (key === 'rvfcSupported') return uploader.rvfcSupported;
        return undefined;
      },
      dispose() { surface.dispose(); },
    };
  },
};

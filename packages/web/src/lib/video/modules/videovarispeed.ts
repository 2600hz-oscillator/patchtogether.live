// packages/web/src/lib/video/modules/videovarispeed.ts
//
// VIDEOVARISPEED — local-file video player with a performant varispeed
// transport (speed knob / START-END window / loop-vs-one-shot / CV gates).
//
// This is the PERFORMANT redo of the transport features that were rolled back
// out of VIDEOBOX (PR #291). #291 broke in two ways:
//
//   1. Reverse playback scrubbed <video>.currentTime EVERY animation frame.
//      Each seek triggers a decode / keyframe seek — at 60 fps that floods
//      the decode pipeline + stalls the main thread ("atrocious" perf).
//
//   2. Non-1x playback STOPPED streaming downstream. #291 inherited the
//      per-frame texImage2D upload that uploads "if readyState >= 2", but the
//      per-frame currentTime scrub leaves the element mid-seek (readyState
//      drops below HAVE_CURRENT_DATA), so the upload was skipped and the
//      downstream VIDEO-OUT / BENTBOX texture froze / went black at any speed
//      that involved scrubbing. The texture cadence was coupled to the
//      element's seek state.
//
// VIDEOVARISPEED avoids both:
//
//   * The output texture is driven by requestVideoFrameCallback (rVFC) — the
//     same proven pattern CAMERA-INPUT uses. rVFC fires whenever the <video>
//     produces a NEW frame, which is the element's OWN decode cadence and is
//     completely INDEPENDENT of playbackRate. At 2x rVFC fires ~twice as
//     fast, at 0.5x ~half as fast, in reverse it fires after each scrub-seek
//     settles — but it ALWAYS fires on a genuinely fresh, fully-decoded
//     frame. The upload is therefore never gated on a state that non-1x
//     playback fails. (Falls back to per-engine-rAF upload gated on
//     readyState >= HAVE_CURRENT_DATA where rVFC is unavailable.)
//
//   * Forward varispeed uses <video>.playbackRate (native, cheap, audio
//     pitch/tempo-shifts = the varispeed distortion). Reverse scrubs
//     currentTime at a THROTTLED ~10 Hz cadence (see
//     videovarispeed-transport.ts reverseScrubStep) so the decoder keeps up.
//
// File-load + <video> + the per-frame-upload output pattern is reused from
// VIDEOBOX (that part works); the transport math lives in
// videovarispeed-transport.ts. The factory stores params + samples the element
// into its FBO.
//
// ⚠ NOTHING IN THIS PARAGRAPH IS THE CARD'S ANY MORE, and the correction is
// worth reading because this header asserted the opposite for two waves. The
// playbackRate / scrub / window transport, the seven preloaded <video>
// elements, the gate-driven slot switch, the audio re-wire, the CV poll, the
// per-slot LOADER and the saved-handle restore all belong to
// `$lib/ui/media/node-varispeed-registry`, on GRAPH lifetime (LEG-02 P2 #1511
// moved the transport; the wave-4 face PR moved the loader). The module is
// faced, so under the default shell NO card is mounted anywhere — if any of it
// still needed one, the module would simply not work.
//
// 7-SLOT ASSET SELECTOR: the NODE owns up to 7 preloaded <video> elements (one
// per slot) and swaps which one is the ACTIVE source via attachExternalSource
// on a gate-driven slot switch — the factory itself stays single-element (it
// samples whatever element is currently attached). A clip player's note/gate
// output picks the slot (see asset-select.ts for the 7-note → slot map); on the
// gate edge the newly-active video jumps to that slot's live virtual position
// and the audio is re-wired to the new element. The per-slot file BYTES stay
// LOCAL (objectUrl/handle) exactly like the single video — only per-slot
// fileMeta syncs so collaborators can re-link.
//
// Inputs:
//   cv_start / cv_pause / cv_reset / cv_loop_toggle (gate, paramTarget=…):
//     rising-edge transport gates.
//   asset_pitch (pitch, RAW V/oct passthrough): slot-select pitch. NO cvScale
//     so the bridge passes the raw V/oct through; the node's controller reads it
//     on each asset_gate rising edge.
//   asset_gate (gate, paramTarget): rising-edge slot-select trigger.
//   speedCv / startCv / endCv (cv, linear, paramTarget=…): per-param CV displacement.
//
// Outputs:
//   video (video): decoded frames at the user's transport state.
//   audio_l / audio_r (audio): stereo bridges from the ACTIVE slot's audio.
//
// Params:
//   speed (linear 0..1): playback rate (0 = stop, mapped to negative…positive multiplier).
//   start / end (linear 0..1): in-and-out window into the file.
//   speedCv / startCv / endCv (linear -1..1): cached CV values.
//   cv_start / cv_pause / cv_reset / cv_loop_toggle (linear 0..1):
//     cached state from the gate inputs.
//   asset_pitch (raw V/oct cache) / asset_gate (raw gate level; the node's
//     controller edge-detects).

import type { VideoModuleDef } from '$lib/video/module-registry';
import type { VideoNodeHandle, VideoNodeSurface } from '$lib/video/engine';
import { createVideoAudioKeepAlive, type VideoAudioKeepAlive } from '$lib/video/video-audio-keepalive';
import { createKeepAliveRegistry } from '$lib/video/video-keepalive-registry';
import { ASSET_SLOTS } from '$lib/video/asset-select';
import { createCropPass } from '$lib/video/crop-render';
import type { CropRect } from '$lib/video/crop-core';
import type { VideoboxFileMeta } from './videobox-sync';

// Passthrough sample of the source texture, with an idle pattern so an empty
// module reads as "alive but empty" rather than "broken" (mirrors VIDEOBOX /
// CAMERA so the file-input modules look consistent). ⚠ It is also what makes
// the FACE's VRT scenes deterministic: a scene loads no clip, so uHasInput is 0
// and this branch runs — a pure function of position, no clock, no accumulator.
const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uTex;
uniform float uHasInput;
// (sx, sy) — UV scale that fits the SOURCE aspect into the engine FBO
// without stretching. (1,1) = source already matches FBO aspect. The
// FBO is currently 4:3, so a 16:9 clip gets sy<1 (letterbox bars
// top/bottom); a square source gets sx<1 (pillarbox bars left/right).
// Computed adaptively per ctx.res from the <video> element dimensions.
uniform vec2 uLetterbox;

void main() {
  if (uHasInput < 0.5) {
    float v = vUv.y * 0.05;
    outColor = vec4(0.05, 0.05, 0.08 + v, 1.0);
    return;
  }
  // Centre + scale the active region so the source keeps its native aspect
  // inside the engine FBO; outside the active region renders pure black bars.
  vec2 centered = (vUv - 0.5) / uLetterbox + 0.5;
  if (centered.x < 0.0 || centered.x > 1.0 || centered.y < 0.0 || centered.y > 1.0) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  outColor = vec4(texture(uTex, centered).rgb, 1.0);
}`;

/** Per-slot file size cap. 7 preloaded <video> elements are memory-heavy, so
 *  each slot's file is capped to keep total resident memory bounded. Documented
 *  in the module's DESCRIPTIONS entry. */
export const VIDEOVARISPEED_MAX_SLOT_BYTES = 100 * 1024 * 1024; // 100 MB

/** Persisted shape on node.data. The NODE's controller is the writer — every
 *  surface originates its gestures through it, never by writing here. */
export interface VideoVarispeedData {
  /** Metadata about the file the loader picked. Null until a file is picked.
   *  Local-only player, but we keep it on data so it survives reload. This is
   *  the ACTIVE / slot-0 file (back-compat with the single-video model). */
  fileMeta: VideoboxFileMeta | null;
  /** True when the transport is logically playing. */
  isPlaying: boolean;
  /** Transport mode: true = LOOP (jump to START at END), false = ONE-SHOT
   *  (stop at END). Persisted so the loop button + loop_toggle gate flip the
   *  same state across reload. */
  loop: boolean;
  /** 7-slot per-slot file meta (parallel to the asset slots). Each entry
   *  mirrors `fileMeta` so collaborators can re-link their own copy of each
   *  slot's video; the actual bytes stay LOCAL (objectUrl / FileSystemFileHandle)
   *  exactly like the single-video model. null = empty slot. */
  slotMeta?: (VideoboxFileMeta | null)[];
  /** CROP output rectangle — normalized (top-left origin, y-down): x,y,w in
   *  0..1, height derived from the output aspect (see $lib/video/crop-core).
   *  ONE per node. `active` false / absent ⇒ the CROP output passes the full
   *  frame through. Synced + undoable; per-NODE (slot switches never touch it).
   *  Read only through coerceCrop() (clamps + fits into the frame). */
  crop?: { active: boolean; x: number; y: number; w: number };
}

/** Default state stamped onto a freshly spawned VIDEOVARISPEED. */
export const VIDEOVARISPEED_DATA_DEFAULTS: VideoVarispeedData = {
  fileMeta: null,
  isPlaying: false,
  loop: true,
  slotMeta: new Array(ASSET_SLOTS).fill(null),
};

/** Handle extras — the NODE's controller calls these to drive the audio wiring
 *  once a slot's <video> has loaded its file. Mirrors VIDEOBOX. */
export interface VideoVarispeedHandleExtras {
  /** Wire the ACTIVE element's audio into the graph (after src + metadata).
   *  Idempotent; re-points audio_l/r when the active element changed. */
  wireAudio(): void;
  /** Revert audio_l/r to the silent placeholders (full detach) — does NOT
   *  destroy any element's persistent keep-alive. */
  unwireAudio(): void;
  /** True once the active element's audio is exposed on audio_l/r. */
  isAudioWired(): boolean;
  /** Create (once) a PERSISTENT keep-alive for a loaded slot element that is
   *  NOT the active source, so its decode never throttles to ~1 fps while it
   *  waits to be switched in. Idempotent per element; never torn down on switch
   *  (only on module dispose). The controller calls this for every loaded slot so a
   *  random/melodic switch pattern always lands on an already-warm element. */
  keepSlotAlive(el: HTMLVideoElement): void;
  /** Push the current crop rect for the CROP output. `null` ⇒ passthrough (the
   *  full frame). The NODE's controller reads node.data.crop (synced), coerces +
   *  fits it via $lib/video/crop-core, and calls this on every change / aspect
   *  flip — including at node creation, which is what makes a rack saved WITH a
   *  crop apply it on load even though no surface mounts;
   *  the engine's crop pass windows the module's own output by this rect. */
  setCrop(rect: CropRect | null): void;
}

interface VideoVarispeedParams {
  /** Varispeed knob, normalized 0..1. 0=-4x, 0.5=+1x, 1=+4x. Default 0.5. */
  speed: number;
  /** START slider, fraction of duration 0..1. Default 0 = beginning. */
  start: number;
  /** END slider, fraction of duration 0..1. Default 1 = end of video. */
  end: number;
  // CV inputs (bipolar -1..+1), separate from the knob/slider params so the
  // cross-domain CV bridge's raw-sample write doesn't clobber the user's
  // setting; the controller reads both + combines them.
  speedCv: number;
  startCv: number;
  endCv: number;
  // Gate edge-detector params (synthetic; the bridge writes the gate level
  // here, the controller edge-detects).
  cv_start: number;
  cv_pause: number;
  cv_reset: number;
  cv_loop_toggle: number;
  // Asset-selector synthetic params. asset_pitch caches the RAW V/oct of the
  // slot-select pitch (NO cvScale ⇒ raw passthrough); asset_gate caches the
  // raw gate level the controller edge-detects.
  asset_pitch: number;
  asset_gate: number;
}

const DEFAULTS: VideoVarispeedParams = {
  speed: 0.5,
  start: 0,
  end: 1,
  speedCv: 0,
  startCv: 0,
  endCv: 0,
  cv_start: 0,
  cv_pause: 0,
  cv_reset: 0,
  cv_loop_toggle: 0,
  asset_pitch: 0,
  asset_gate: 0,
};

export const videoVarispeedDef: VideoModuleDef = {
  type: 'videovarispeed',
  palette: { top: 'Video modules', sub: 'Sources' },
  domain: 'video',
  label: 'videovarispeed',
  category: 'sources',
  // No cap — files are user-supplied; multiple cards is a legit use case.
  inputs: [
    // --- Gate inputs (rising-edge). Each routes through the standard CV
    //     bridge into a synthetic cv_<x> param; the controller polls + edge-detects
    //     (mirrors DOOM / VIDEOBOX). port id == paramTarget per PR #264. ---
    // start: (re)start playback from the START point.
    { id: 'cv_start',       type: 'gate', edge: 'trigger', paramTarget: 'cv_start' },
    // pause: toggle pause / unpause.
    { id: 'cv_pause',       type: 'gate', edge: 'trigger', paramTarget: 'cv_pause' },
    // reset: seek to the START point.
    { id: 'cv_reset',       type: 'gate', edge: 'trigger', paramTarget: 'cv_reset' },
    // loop_toggle: flip LOOP <-> ONE-SHOT on rising edge.
    { id: 'cv_loop_toggle', type: 'gate', edge: 'trigger', paramTarget: 'cv_loop_toggle' },
    // --- 7-slot asset selector ---
    // asset_pitch: V/oct slot-select pitch. NO cvScale ⇒ raw passthrough so
    // the node's controller reads the raw V/oct on each gate edge. `pitch`-typed so a clip
    // player's pitch (polyPitchGate → lane 0) can patch in.
    { id: 'asset_pitch', type: 'pitch', paramTarget: 'asset_pitch' },
    // asset_gate: rising-edge slot-select trigger (raw passthrough; card edge-detects).
    { id: 'asset_gate',  type: 'gate', edge: 'trigger', paramTarget: 'asset_gate' },
    // --- CV inputs (bipolar -1..+1), separate paramTargets from the
    //     knob/fader params; the controller sums them. ---
    { id: 'speedCv', type: 'cv', paramTarget: 'speedCv', cvScale: { mode: 'linear' } },
    { id: 'startCv', type: 'cv', paramTarget: 'startCv', cvScale: { mode: 'linear' } },
    { id: 'endCv',   type: 'cv', paramTarget: 'endCv',   cvScale: { mode: 'linear' } },
  ],
  outputs: [
    { id: 'video',   type: 'video' },
    // CROP: the boxed sub-region of the `video` output, scaled to full output
    // resolution (a first-class zoom). Passes the full frame through until a
    // crop is defined via the surface's "add crop" overlay, so it is never black +
    // always streams. Shared crop core: $lib/video/crop-core + crop-render.
    { id: 'crop',    type: 'video' },
    { id: 'audio_l', type: 'audio' },
    { id: 'audio_r', type: 'audio' },
  ],
  params: [
    // Transport user params. speed: 0..1 normalized knob (0.5 = +1x).
    { id: 'speed', label: 'Speed', defaultValue: DEFAULTS.speed, min: 0, max: 1, curve: 'linear' },
    { id: 'start', label: 'Start', defaultValue: DEFAULTS.start, min: 0, max: 1, curve: 'linear' },
    { id: 'end',   label: 'End',   defaultValue: DEFAULTS.end,   min: 0, max: 1, curve: 'linear' },
    // CV target params (bipolar). curve:linear so setParam values arrive raw.
    { id: 'speedCv', label: 'Speed CV', defaultValue: 0, min: -1, max: 1, curve: 'linear' },
    { id: 'startCv', label: 'Start CV', defaultValue: 0, min: -1, max: 1, curve: 'linear' },
    { id: 'endCv',   label: 'End CV',   defaultValue: 0, min: -1, max: 1, curve: 'linear' },
    // Edge-detector params for the gate inputs. Declared `noUserControl` (the
    // ports render as gate handles). curve:linear so values arrive raw.
    { id: 'cv_start',        label: 'Start gate', defaultValue: 0, min: 0, max: 1, curve: 'linear' },
    { id: 'cv_pause',        label: 'Pause gate', defaultValue: 0, min: 0, max: 1, curve: 'linear' },
    { id: 'cv_reset',        label: 'Reset gate', defaultValue: 0, min: 0, max: 1, curve: 'linear' },
    { id: 'cv_loop_toggle',  label: 'Loop gate',  defaultValue: 0, min: 0, max: 1, curve: 'linear' },
    // Asset-selector synthetic params. asset_pitch carries the raw V/oct (wide
    // range); asset_gate is the 0/1 gate level the controller edge-detects.
    { id: 'asset_pitch', label: 'Asset pitch', defaultValue: 0, min: -10, max: 10, curve: 'linear' },
    { id: 'asset_gate',  label: 'Asset gate',  defaultValue: 0, min: 0,   max: 1,  curve: 'linear' },
  ],

  docs: {
    blurb: 'Plays a video file at any speed, forward or backward',
    explanation: "A local-file video player with a performant varispeed transport. Drop or pick a video and it decodes into the VIDEO output (rVFC-driven, so the texture streams at ANY speed without freezing). The SPEED knob is an asymmetric analog-clock face: full-left = -4x (reverse), 12 o'clock = +1x normal, full-right = +4x — forward speeds drive native <video>.playbackRate (audio pitch/tempo-shifts like tape varispeed) while reverse scrubs currentTime at a throttled ~10 Hz (audio muted in reverse); the live multiplier is printed beside the scrubber. START/END faders carve a play window into the clip; at the END edge LOOP jumps back to START while ONE-SHOT stops. The source aspect is letterboxed/pillarboxed into the 4:3 FBO so clips never stretch. The NODE owns all seven <video> elements, their object URLs, the transport, the CV gates, the per-slot loader and the saved-file restore (a node-scoped controller created with the graph — the clip keeps playing, switching and answering CV with no surface mounted at all). Gestures — not patch params — handle the rest: \"Choose video…\" / drag-drop / Chromium one-click re-allow / re-link, Play/Pause, a seek scrubber, and a LOOP↔1-SHOT toggle. The ASSET BANK holds up to 7 preloaded slots mapped to the C-major scale rows C..B; a clip player or any pitch+gate source can switch which clip plays via the ASSET ports, each slot running its own virtual playhead so a switch jumps to that clip's live, de-synced position. CROP: press \"add crop\" to overlay a resizable, aspect-locked rectangle (thin red border) on the picture — drag inside to move it, drag a corner to resize; the box always keeps the current output aspect (16:9 or 4:3), and the CROP output re-samples just that boxed region scaled up to the full output resolution, i.e. a live zoom into part of the frame as its own first-class video output (\"remove crop\" returns CROP to a full-frame passthrough). The faceplate also carries a SCREEN ON/OFF switch: OFF collapses the preview and reclaims its space while the clip KEEPS PLAYING and keeps feeding the video, crop and audio outs. Use it to scratch, reverse, freeze, and loop-window a clip live, punch a zoomed detail out to a second screen, or as a 7-clip melodic video switcher feeding BENTBOX / a CRT chain.",
    inputs: {
      cv_start: "Gate (rising-edge / trigger). On the edge it (re)starts playback from the START window point and begins playing; if the window is empty (START past END) it instead seeks the current spot and stays paused.",
      cv_pause: "Gate (rising-edge / trigger). Each rising edge toggles pause/unpause — it flips the play state on the edge, it is not level-held.",
      cv_reset: "Gate (rising-edge / trigger). On the edge it seeks the playhead back to the START point (or 0 if there is no valid window) without changing play/pause state.",
      cv_loop_toggle: "Gate (rising-edge / trigger). Each rising edge flips the transport between LOOP (jump to START at END) and ONE-SHOT (stop at END), the same state the LOOP button shows.",
      asset_pitch: "Pitch (raw V/oct passthrough, no cvScale). Selects which of 7 asset slots plays: pitch class C=slot1 D E F G A B=slot7 (octave-independent); a black-key class selects no slot. Read on each ASSET GATE rising edge.",
      asset_gate: "Gate (rising-edge / trigger). On the edge it reads ASSET PITCH, maps it to a slot, and if that slot holds a loaded video makes it the active source — jumping the output to that slot's live virtual position (re-triggering the already-active slot restarts it from the window start). Empty or out-of-key selections are ignored.",
      speedCv: "CV (bipolar -1..+1, modulates Speed). Sums into the SPEED knob position before the varispeed map, so +-1 sweeps the full reverse-to-forward span centred on the knob setting.",
      startCv: "CV (bipolar -1..+1, modulates Start). Sums into the START fader only while patched (unpatched normals to 0), shifting the window's start/reset point earlier or later.",
      endCv: "CV (bipolar -1..+1, modulates End). Sums into the END slider only while patched (unpatched normals to full duration); negative CV pulls the window's end point earlier.",
    },
    outputs: {
      video: "Video. The decoded clip at the current transport state (speed, scrub, window), aspect-preserved (letterbox/pillarbox) into the engine FBO; an idle dark gradient before a file loads.",
      crop: "Video. The CROP region of the VIDEO output — the aspect-locked rectangle set by \"add crop\" on the picture, re-sampled and scaled up to fill the full output resolution (a live zoom). Until a crop is added it passes the full VIDEO frame through unchanged (never black), so it always streams; \"remove crop\" restores that passthrough. The crop rect is normalized on the node (synced + undoable) and re-fits when the output aspect (16:9↔4:3) flips.",
      audio_l: "Audio (left). Left channel of the ACTIVE slot's audio, tapped from its media-element source; varispeed pitch/tempo-shifts it on forward play and it is muted during reverse.",
      audio_r: "Audio (right). Right channel of the active slot's audio, following the same active slot as audio_l and re-pointed automatically when the asset slot switches.",
    },
    controls: {
      speed: "Speed knob (0..1, default 0.5). Asymmetric varispeed: 0 = -4x reverse, 0.5 = +1x normal forward, 1 = +4x; the live multiplier is printed beside the scrubber on the faceplate body. Summed with Speed CV.",
      start: "Start fader (0..1 of duration, default 0). The play-from and reset-to point of the playback window. Summed with Start CV when patched.",
      end: "End fader (0..1 of duration, default 1). The end of the playback window; if START passes END the window is empty and playback halts. Summed with End CV when patched (unpatched normals to full duration).",
      speedCv: "Cached Speed CV value (-1..+1, default 0). Holds the live bipolar sample from the speedCv input, summed into the SPEED knob; not a user-facing control.",
      startCv: "Cached Start CV value (-1..+1, default 0). Holds the live bipolar sample from the startCv input, summed into the START fader while patched; not a user-facing control.",
      endCv: "Cached End CV value (-1..+1, default 0). Holds the live bipolar sample from the endCv input, summed into the END fader only while patched; not a user-facing control.",
      cv_start: "Synthetic Start-gate cache (0..1, default 0). Holds the cv_start gate level the node's controller polls and edge-detects to fire a window-start restart; no on-screen control.",
      cv_pause: "Synthetic Pause-gate cache (0..1, default 0). Holds the cv_pause gate level the node's controller edge-detects to toggle pause/unpause; no on-screen control.",
      cv_reset: "Synthetic Reset-gate cache (0..1, default 0). Holds the cv_reset gate level the node's controller edge-detects to seek to START; no on-screen control.",
      cv_loop_toggle: "Synthetic Loop-gate cache (0..1, default 0). Holds the cv_loop_toggle gate level the node's controller edge-detects to flip LOOP vs ONE-SHOT; no on-screen control.",
      asset_pitch: "Synthetic Asset-pitch cache (raw V/oct, default 0, range -10..10). Holds the raw asset_pitch value the node's controller reads on each asset-gate edge to pick a slot; no on-screen control.",
      asset_gate: "Synthetic Asset-gate cache (0..1, default 0). Holds the asset_gate level the node's controller edge-detects to trigger a slot switch; not shown on the faceplate.",
    },
  },

  // ── THE FACE (wave-4 promotion) ───────────────────────────────────────────
  face: {
    // ⚠ A REAL CHOICE, NOT A FORCED ONE — the videobox/tvLibrarian argument on
    // a def that shares their audio plumbing. `glyphBinding()` short-circuits on
    // the first `type: 'audio'` OUTPUT and this def HAS two (audio_l/audio_r),
    // so any other literal resolves to a LIVE `live-audio` binding and the
    // dead-glyph clause would NOT catch it. It is 'none' because a VU of the
    // CLIP'S SOUNDTRACK would sit where the module's own picture belongs: for a
    // video module the picture IS its identity in a rack (#1785). The tile
    // picture arrives from `hasVideoSurface(def)` — `domain === 'video'` and
    // nothing else — so it is free, per-node, and outranks the cells.
    glyph: 'none',

    // The transport body — see $lib/ui/modules/videovarispeed/. Promotion stops
    // BOTH default surfaces rendering `VideoVarispeedCard.svelte`, and
    // videovarispeed is in neither `DOM_SOURCE_LANE_TYPES` nor
    // `CARD_PRODUCER_LANE_TYPES`, so there is no `<HeadlessSourceHost>` either:
    // under the shell NO card is mounted anywhere. Without this file a promoted
    // videovarispeed could not be given a clip, scrubbed, cropped, or switched
    // between its seven slots.
    extension: 'videovarispeed',

    // Three ranked keys, because a player turns three things: how fast, and the
    // two ends of the window. Everything else this module does is a GESTURE (a
    // file pick, a slot strike, a crop drag, a scrub) and lives in the body;
    // the nine synthetic params are bridge caches, declared out below.
    //
    // ⚠ NO `pages`. Three cells is not control-heavy, and the 2026-08-19 ruling
    // forbids padding pages to manufacture a tab rail. The plan that scoped
    // this promotion proposed a transport/window split; three cells in one band
    // is the honest shape and this is the correction.
    order: ['speed', 'start', 'end'],

    // START and END are the two ends of one linear span over the clip, and the
    // card has always drawn them as horizontal `<input type=range>` sliders —
    // a fader is that primitive, so this preserves the gesture rather than
    // substituting a rotary for it.
    //
    // ⚠ SPEED IS DELIBERATELY *NOT* A FADER. The card draws it as a `<Knob>`,
    // and its law is an ASYMMETRIC ANALOG-CLOCK FACE (full-left −4×, twelve
    // o'clock +1×, full-right +4×) that a rotary reads and a linear throw does
    // not. Substituting the primitive on the headline control is a look change,
    // not parity. Its live multiplier is painted BODY-SIDE beside the scrubber
    // (owner decision 2026-08-31 §8) rather than through a `ParamDef.format`,
    // which would edit an in-basis `params` array and cost a GPU re-attest for
    // a readout.
    paramCells: { start: 'fader', end: 'fader' },
  },

  // ⚠ NINE BRIDGE CACHES, DECLARED OUT RATHER THAN RANKED. Face completeness is
  // unconditional for a promoted def, so without this every one of them would
  // paint a turnable cell over a value the CV bridge overwrites on its next
  // write — nine dials that do nothing and then snap back. Each is anchored by
  // its OWN input port's `paramTarget`, which makes `'cv-port'` the only legal
  // writer (`'internal'` is RED at no-user-control.ts) and also the true one.
  //
  // ⚠ NOT COSMETIC BEYOND THE FACEPLATE: `exposable-controls.ts` drops a
  // `noUserControl` param from `listExposableControls` and `push-card-schema`
  // drops it from the Push 2 card, which re-ranks itself from twelve params to
  // three — an improvement (raw gate levels and a V/oct cache had no business
  // on a hardware controller), but a behaviour change outside the face.
  noUserControl: [
    {
      param: 'speedCv',
      writer: 'cv-port',
      why:
        'written by the `speedCv` input bridge as a raw bipolar sample (-1..+1). It is a CACHE, '
        + 'not a setting: the transport sums it into the SPEED knob every frame, so a player '
        + 'turning a dial here would be overwritten by the next bridge write.',
    },
    {
      param: 'startCv',
      writer: 'cv-port',
      why:
        'written by the `startCv` input bridge as a raw bipolar sample (-1..+1), summed into the '
        + 'START slider only while that port is patched. A cache the bridge rewrites, not a '
        + 'setting a player holds.',
    },
    {
      param: 'endCv',
      writer: 'cv-port',
      why:
        'written by the `endCv` input bridge as a raw bipolar sample (-1..+1), summed into the '
        + 'END slider only while that port is patched. A cache the bridge rewrites, not a '
        + 'setting a player holds.',
    },
    {
      param: 'cv_start',
      writer: 'cv-port',
      why:
        'written by the `cv_start` gate bridge as a raw level (0..1). The node controller polls '
        + 'it at ~30 Hz and edge-detects a rising crossing to restart from the window START; the '
        + 'level itself is never a value anyone sets.',
    },
    {
      param: 'cv_pause',
      writer: 'cv-port',
      why:
        'written by the `cv_pause` gate bridge as a raw level (0..1). The node controller '
        + 'edge-detects it to toggle pause/unpause; the cached level is bridge state, not a '
        + 'control.',
    },
    {
      param: 'cv_reset',
      writer: 'cv-port',
      why:
        'written by the `cv_reset` gate bridge as a raw level (0..1). The node controller '
        + 'edge-detects it to seek back to START; the cached level is bridge state, not a '
        + 'control.',
    },
    {
      param: 'cv_loop_toggle',
      writer: 'cv-port',
      why:
        'written by the `cv_loop_toggle` gate bridge as a raw level (0..1). The node controller '
        + 'edge-detects it to flip LOOP vs ONE-SHOT — the state the body\'s LOOP button shows, '
        + 'which is where a player operates it.',
    },
    {
      param: 'asset_pitch',
      writer: 'cv-port',
      why:
        'written by the `asset_pitch` input bridge as a RAW V/oct value (no cvScale), read on '
        + 'each ASSET GATE edge to pick one of the seven slots. A dial over a raw pitch would be '
        + 'overwritten by the patched source on its next sample; the slot is chosen by clicking '
        + 'a row in the body\'s bank.',
    },
    {
      param: 'asset_gate',
      writer: 'cv-port',
      why:
        'written by the `asset_gate` gate bridge as a raw level (0..1). The node controller '
        + 'edge-detects it to perform the slot switch; the cached level is bridge state, not a '
        + 'control.',
    },
  ],
  factory(ctx, node): VideoNodeHandle {
    const gl = ctx.gl;
    const program = ctx.compileFragment(FRAG_SRC);

    const uTex       = gl.getUniformLocation(program, 'uTex');
    const uHasInput  = gl.getUniformLocation(program, 'uHasInput');
    const uLetterbox = gl.getUniformLocation(program, 'uLetterbox');

    const { fbo, texture: outTexture } = ctx.createFbo();

    // ---- CROP output ----
    // The crop rect is SYNCED node state (node.data.crop); the controller
    // coerces/fits it via $lib/video/crop-core and pushes it here through
    // extras.setCrop(). null ⇒ passthrough (full frame → the CROP output equals
    // the VIDEO output, never black, always streaming). The pass re-samples the
    // main output (outTexture) windowed by the rect, scaled to the full output
    // resolution, into its own managed FBO exposed on read('outputTexture:crop').
    // Frame aspect === region aspect === the live output aspect (ctx.res), so
    // the aspect-locked rect is a normalized square. Reusable core: crop-render.
    const cropPass = createCropPass(ctx);
    let cropRect: CropRect | null = null;

    let sourceTexture: WebGLTexture | null = null;
    let sourceTexAllocated = false;
    let videoEl: HTMLVideoElement | null = null;

    // rVFC drives the upload cadence off the <video>'s OWN frame production,
    // which is independent of playbackRate. This is THE fix for the #291
    // non-1x-no-stream bug: the upload never depends on the playback speed or
    // on the element's seek state. `frameDirty` is set on each rVFC tick; we
    // upload only when a fresh frame is queued (after the first upload).
    let frameDirty = false;
    let rvfcId: number | null = null;
    let rvfcSupported = false;
    // Count of actual texImage2D uploads. Engine-internal liveness signal so
    // e2e can prove this source's decode->upload path is live WITHOUT sampling
    // rendered pixels on software-GL (which flakes under CI rAF throttling).
    // Mirrors VIDEOBOX's uploader.uploadCount.
    let uploadCount = 0;

    const params: VideoVarispeedParams = { ...DEFAULTS };

    // ---- Audio plumbing (PERSISTENT per-element keep-alive Map) ----
    //
    // The 7-slot asset selector swaps which <video> the engine samples, but the
    // audio keep-alive for EVERY loaded element must persist for the module's
    // whole life — NOT be torn down on a switch. `createMediaElementSource` is
    // permanent + once-per-element (a 2nd call on the same element throws
    // InvalidStateError) and a hidden, non-audio-pulled <video> decode-throttles
    // to ~1 fps. The pre-fix engine kept ONE shared keep-alive it destroyed on
    // every switch, so after one slot cycle every switched-away slot froze on
    // frame 0 and re-select threw + never recovered (the multi-slot stall). We
    // now mirror TOYBOX's identity-guarded persistent per-element Map: each
    // element's keep-alive (createMediaElementSource → gain(0) → destination)
    // is created AT MOST ONCE and lives until dispose, so every loaded slot
    // keeps decoding at full rate and re-select is never cold-re-wired.
    const audioSources = new Map<string, { node: AudioNode; output: number }>();
    let silentLeft: ConstantSourceNode | null = null;
    let silentRight: ConstantSourceNode | null = null;
    // Persistent per-element keep-alive registry — created once per element,
    // never torn down on switch (only on module dispose). Injects the audio
    // plumbing so the identity invariant is unit-testable with a fake create.
    const keepAlives = createKeepAliveRegistry<VideoAudioKeepAlive>((el) =>
      ctx.audioCtx ? createVideoAudioKeepAlive(ctx.audioCtx, el) : null,
    );
    // Per-element splitter (keep-alive.source → splitter) so audio_l / audio_r
    // can re-point to whichever element is ACTIVE without disturbing the others'
    // persistent keep-alives. Keyed by element; built lazily alongside the
    // keep-alive, torn down only on dispose.
    const splitters = new Map<HTMLVideoElement, ChannelSplitterNode>();
    // The element whose splitter audio_l / audio_r currently expose. Lets a
    // repeated wireAudio() detect when the ACTIVE element changed (so it
    // re-points + notifies) vs a redundant call (no-op).
    let wiredEl: HTMLVideoElement | null = null;
    let audioWired = false;

    if (ctx.audioCtx) {
      const ac = ctx.audioCtx;
      const l = ac.createConstantSource();
      l.offset.setValueAtTime(0, ac.currentTime);
      l.start();
      silentLeft = l;
      const r = ac.createConstantSource();
      r.offset.setValueAtTime(0, ac.currentTime);
      r.start();
      silentRight = r;
      audioSources.set('audio_l', { node: l, output: 0 });
      audioSources.set('audio_r', { node: r, output: 0 });
    }

    function attachRvfc(): void {
      if (!videoEl) return;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = videoEl as any;
      if (typeof v.requestVideoFrameCallback !== 'function') {
        rvfcSupported = false;
        return;
      }
      rvfcSupported = true;
      const tick = (): void => {
        frameDirty = true;
        if (videoEl) rvfcId = v.requestVideoFrameCallback(tick);
      };
      rvfcId = v.requestVideoFrameCallback(tick);
    }

    function detachRvfc(): void {
      if (rvfcId === null || !videoEl) return;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = videoEl as any;
      if (typeof v.cancelVideoFrameCallback === 'function') {
        v.cancelVideoFrameCallback(rvfcId);
      }
      rvfcId = null;
    }

    function ensureSourceTexture(): WebGLTexture {
      if (sourceTexture) return sourceTexture;
      const tex = gl.createTexture();
      if (!tex) throw new Error('VIDEOVARISPEED: createTexture failed');
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      sourceTexture = tex;
      return tex;
    }

    /** Upload the current <video> frame into the source texture. Returns true
     *  if the texture holds a sampleable frame. CRITICAL: this is NOT gated on
     *  playbackRate. We gate only on readyState >= HAVE_CURRENT_DATA (a frame
     *  exists) + skip redundant uploads when rVFC says no new frame is ready
     *  — so the upload cadence tracks the element's decode cadence at ANY
     *  speed (the #291 fix). The first upload always runs so a paused
     *  element still streams its first decoded frame downstream. */
    function uploadIfReady(): boolean {
      if (!videoEl) return false;
      if (videoEl.readyState < 2) return false; // HAVE_CURRENT_DATA
      if (videoEl.videoWidth === 0 || videoEl.videoHeight === 0) return false;

      // rVFC wired + already uploaded once + no new frame queued -> the
      // texture already holds the latest frame; skip the GPU upload (cheap).
      // We do NOT consult playbackRate here at all.
      if (rvfcSupported && !frameDirty && sourceTexAllocated) return true;
      frameDirty = false;

      const tex = ensureSourceTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      try {
        // Full texImage2D (re-spec) each upload rather than texSubImage2D —
        // the object-URL <video> path raised GL_INVALID_OPERATION on
        // texSubImage2D in this WebGL2 context (see VIDEOBOX #288), freezing
        // the texture at its first black upload. A same-size re-spec is a
        // cheap in-place driver update; correctness wins for a file player.
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, videoEl);
        sourceTexAllocated = true;
        uploadCount++;
      } catch (err) {
        console.warn('[videovarispeed] texImage2D failed:', err);
        return false;
      } finally {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      }
      return true;
    }

    /** Lazily build (once) the splitter fed from `el`'s persistent keep-alive
     *  so audio_l / audio_r can tap it. Returns null when the element has no
     *  keep-alive (no AudioContext / createMediaElementSource threw). */
    function ensureSplitter(el: HTMLVideoElement): ChannelSplitterNode | null {
      const existing = splitters.get(el);
      if (existing) return existing;
      if (!ctx.audioCtx) return null;
      const ka = keepAlives.ensure(el);
      if (!ka) return null;
      const split = ctx.audioCtx.createChannelSplitter(2);
      ka.source.connect(split);
      splitters.set(el, split);
      return split;
    }

    // Wire the ACTIVE element's audio into the graph + keep its (and every other
    // loaded element's) decode alive. IDEMPOTENT: a repeated call on the same
    // active element is a no-op; a call after the active element changed
    // re-points audio_l / audio_r to the new element's splitter and re-resolves
    // downstream bridges. The keep-alive itself is created at most once per
    // element (registry identity guard) and is NEVER torn down here — that's
    // what stops a switched-away slot from throttling + re-select from throwing.
    function wireAudio(): void {
      if (!ctx.audioCtx) return;
      if (!videoEl) return;
      // Same active element already exposed → nothing to do.
      if (audioWired && wiredEl === videoEl) return;
      const split = ensureSplitter(videoEl);
      if (!split) {
        // createMediaElementSource failed (e.g. element already has a source
        // after HMR) — stay on the silent CSN fallback so downstream audio
        // patches don't pop.
        console.warn('[videovarispeed] createMediaElementSource failed: keep-alive unavailable for the active element');
        return;
      }
      audioSources.set('audio_l', { node: split, output: 0 });
      audioSources.set('audio_r', { node: split, output: 1 });
      wiredEl = videoEl;
      audioWired = true;
      // The audio_l / audio_r nodes just changed identity (silent ConstantSource
      // → this element's live splitter, or another slot's splitter → this one's
      // on a switch). Any cross-domain audio bridge connected to the previous
      // node is now stale; ask the engine to re-resolve it so the active
      // splitter reaches the destination (audio follows the switched video).
      ctx.notifyAudioSourcesChanged?.(node.id);
    }

    // Revert audio_l / audio_r to the silent placeholders WITHOUT destroying any
    // element's persistent keep-alive (that would re-introduce the throttle + the
    // once-per-element re-create throw on the next select). Used on a full
    // detach (attachExternalSource(null)) where there is no active element to
    // expose; switching BETWEEN loaded slots goes through wireAudio() instead and
    // never lands here. disposeAll() (module dispose) tears the keep-alives down.
    function unwireAudio(): void {
      const wasWired = audioWired;
      audioWired = false;
      wiredEl = null;
      if (silentLeft && silentRight) {
        audioSources.set('audio_l', { node: silentLeft, output: 0 });
        audioSources.set('audio_r', { node: silentRight, output: 0 });
      }
      // Re-resolve any bridge so it tracks the placeholder rather than a now
      // off-air splitter (keeps downstream from popping). The splitters + the
      // keep-alives themselves stay live so the elements keep decoding.
      if (wasWired) ctx.notifyAudioSourcesChanged?.(node.id);
    }

    /** Tear DOWN every persistent keep-alive + splitter (module dispose only). */
    function disposeAudio(): void {
      for (const split of splitters.values()) {
        try { split.disconnect(); } catch { /* */ }
      }
      splitters.clear();
      keepAlives.disposeAll();
      wiredEl = null;
      audioWired = false;
    }

    const surface: VideoNodeSurface = {
      fbo,
      texture: outTexture,
      draw(frame) {
        const g = frame.gl;
        const uploaded = uploadIfReady();

        g.bindFramebuffer(g.FRAMEBUFFER, fbo);
        g.viewport(0, 0, ctx.res.width, ctx.res.height);
        g.useProgram(program);
        g.uniform1f(uHasInput, uploaded ? 1.0 : 0.0);

        // Aspect-preserving letterbox: fit the source's native aspect into
        // the engine FBO (currently 4:3) so a non-matching clip isn't
        // stretched. sx/sy <= 1; the shorter axis gets bars. Defaults to
        // (1,1) when dimensions are unknown (idle / pre-metadata).
        let lbX = 1.0;
        let lbY = 1.0;
        if (videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
          const fboAspect = ctx.res.width / ctx.res.height;
          const srcAspect = videoEl.videoWidth / videoEl.videoHeight;
          // Wider source than FBO -> shrink height (letterbox top/bottom).
          // Narrower source -> shrink width (pillarbox left/right).
          lbX = Math.min(1.0, srcAspect / fboAspect);
          lbY = Math.min(1.0, fboAspect / srcAspect);
        }
        g.uniform2f(uLetterbox, lbX, lbY);

        if (uploaded && sourceTexture) {
          g.activeTexture(g.TEXTURE0);
          g.bindTexture(g.TEXTURE_2D, sourceTexture);
          g.uniform1i(uTex, 0);
        }

        ctx.drawFullscreenQuad();
        g.bindFramebuffer(g.FRAMEBUFFER, null);

        // CROP output: re-sample the main output frame windowed by the
        // (card-owned) crop rect into the crop FBO at full output resolution.
        // A null rect is a straight full-frame copy (passthrough), so the crop
        // output always streams. Frame/region aspect = the live output aspect.
        const outAspect = ctx.res.height > 0 ? ctx.res.width / ctx.res.height : 1;
        cropPass.render(outTexture, cropRect, outAspect, outAspect);
      },
      dispose() {
        detachRvfc();
        disposeAudio();
        if (silentLeft) try { silentLeft.disconnect(); } catch { /* */ }
        if (silentRight) try { silentRight.disconnect(); } catch { /* */ }
        cropPass.dispose();
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(outTexture);
        if (sourceTexture) gl.deleteTexture(sourceTexture);
        gl.deleteProgram(program);
        sourceTexture = null;
        sourceTexAllocated = false;
        videoEl = null;
      },
    };

    const extras: VideoVarispeedHandleExtras = {
      wireAudio,
      unwireAudio,
      isAudioWired: () => audioWired,
      keepSlotAlive: (el) => { keepAlives.ensure(el); },
      setCrop: (rect) => { cropRect = rect; },
    };

    return {
      domain: 'video',
      surface,
      audioSources,
      setParam(paramId, value) {
        if (paramId in params) {
          (params as unknown as Record<string, number>)[paramId] = value;
        }
        // Gate edge-detection is owned by the node's controller (it polls readParam).
      },
      readParam(paramId) {
        return (params as unknown as Record<string, number>)[paramId];
      },
      attachExternalSource(kind, el) {
        if (kind !== 'video') return;
        // New ACTIVE element -> move rVFC to it; force a re-spec on the first
        // upload against new dimensions. We do NOT tear down the OUTGOING
        // element's audio keep-alive: it persists in the registry so the
        // switched-away slot keeps decoding at full rate and a later re-select
        // never re-creates its (permanent) MediaElementSource. A full detach
        // (el === null, on destroy / slot-clear) reverts audio_l/r to the
        // silent placeholders; a switch BETWEEN loaded slots leaves audio on
        // the old splitter until the controller's wireAudio() re-points it to the new
        // element (so audio never drops to silence mid-switch).
        detachRvfc();
        sourceTexAllocated = false;
        videoEl = (el as HTMLVideoElement) ?? null;
        if (videoEl) {
          attachRvfc();
          // Eagerly create the new element's persistent keep-alive so it never
          // sat throttled before the controller wires audio. Idempotent per element.
          keepAlives.ensure(videoEl);
        } else {
          // True detach (no active element): revert to silent placeholders.
          unwireAudio();
        }
      },
      read(key) {
        if (key === 'extras') return extras;
        // Per-output texture for the engine's multi-output lookupInput path
        // (mirrors OUTLINES). The `video` output stays surface.texture.
        if (key === 'outputTexture:crop') return cropPass.texture;
        // e2e/telemetry: whether a crop rect is currently active (non-passthrough).
        if (key === 'cropActive') return cropRect !== null;
        if (key === 'hasVideoElement') return videoEl !== null;
        if (key === 'audioWired') return audioWired;
        // Keep-alive instrumentation: lets the e2e assert the silent
        // gain(0)->destination bridge is live (the thing that stops the
        // <video> decode from throttling when N sources are unpatched). The
        // ACTIVE element always has one when audio is wired; `keepAliveCount`
        // exposes the persistent per-element total so the switch-path e2e can
        // prove every loaded slot stays warm (never torn down on switch).
        if (key === 'hasKeepAlive') return videoEl !== null && keepAlives.has(videoEl);
        if (key === 'keepAliveCount') return keepAlives.size();
        if (key === 'rvfcSupported') return rvfcSupported;
        // Engine-internal liveness for e2e: how many real frame uploads this
        // source has done. Sampling this over a step()-driven window proves the
        // decode->upload path is alive deterministically, without reading
        // software-GL framebuffer pixels.
        if (key === 'uploadCount') return uploadCount;
        return undefined;
      },
      dispose() { surface.dispose(); },
    };
  },
};

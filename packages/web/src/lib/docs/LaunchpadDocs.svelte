<script lang="ts">
  import { onMount } from 'svelte';
  let ready = $state(false);
  onMount(() => { ready = true; });
  // Device-specific controls for the shipped Launchpad Mini Mk3 adapter.
  // Clip Player owns musical behavior, routing, media and recovery guidance.
  // Diagrams import the live map; source-checked gesture details live here.
  import LaunchpadDiagram from './LaunchpadDiagram.svelte';
  import { AUDIO_ENTRY, AUDIO_COLOR, AUDIO_RIGHT_BINDINGS, pairAudioPad, paintAudioCapture } from '$lib/control/launchpad/launchpad-audio-map';
  import {
    RGB_LOADED,
    RGB_PLAYING,
    RGB_QUEUED,
    RGB_QUEUED_STOP,
    RGB_RECORDING,
    RGB_SCENE,
    RGB_STOP_IDLE,
    RGB_STOP_ACTIVE,
    RGB_FUNC,
    RGB_FUNC_ON,
    RGB_TRANSPORT_ON,
    RGB_SONG_ARRANGE,
    RGB_DECK_EDIT,
    RGB_DECK_COPY,
    RGB_DECK_DBL,
    RGB_DECK_LEN,
    RGB_DECK_NOW,
    RGB_COPY_BUFFER,
    // NOTE COLOUR = firing PROBABILITY (source-aware) — the note channel that
    // REPLACED velocity-blue: WHITE = always fires · PURPLE = a note's own
    // probability · ORANGE = following the clip default (brightness ∝
    // probability). Same paint truth on the Launchpad LEDs and the card cells.
    RGB_WHITE,
    RGB_PROB,
    RGB_PROB_ORANGE,
    probNoteRgb,
    probNoteRgbOrange,
    probPadOrdinal,
    probLitCount,
    RGB_NOTE_PLAYHEAD,
    RGB_PLAYHEAD_WASH,
    RGB_ROOT_GUIDE,
    RGB_EXIT,
    RGB_LEN_BLOCK,
    RGB_LEN_END,
    // SINGLE-MODE (4-view rework) palettes — the permanent-top-row NAVIGATION
    // palette + the right-column function TAXONOMY (every swatch is the live
    // firmware RGB, so the docs can't drift from the constants).
    RGB_VIEW_IDLE,
    RGB_VIEW_ACTIVE,
    RGB_SHIFT_OFF,
    RGB_SHIFT_HELD,
    RGB_TRANSPORT_STOP,
    RGB_SYS,
    RGB_SYS_DIM,
    RGB_PATTERN,
    RGB_PATTERN_ARMED,
    RGB_TIMING,
    RGB_TIMING_ARMED,
    RGB_KEYS_ENTRY,
    RGB_SWING_UP,
    RGB_SWING_DOWN,
    RGB_ARRANGER_DIM,
    RGB_VEL_WASH,
    RGB_SONG_SESSION,
    // KEYS mode (note/keyboard + CLIP RECORD)
    RGB_KEY_ROOT,
    RGB_KEY_INSCALE,
    RGB_KEY_OUTSCALE,
    RGB_KEY_PRESSED,
    RGB_KEYS_PH_CUR,
    RGB_KEYS_PH_BASE,
    RGB_QREC_IDLE,
    RGB_QREC_ARMED,
    RGB_QREC_REC,
    RGB_OD,
    RGB_OD_ON,
    RGB_KEYS_REC_HOLD,
    RGB_KEYS_OD_HOLD,
    // performance controls (P1 RESET · P4 MONO · P3 MUTE · P2 RATE · P5 tempo · P7 panic)
    RGB_RESET,
    RGB_MONO_ON,
    RGB_MONO_OFF,
    RGB_MUTE_ON,
    RGB_MUTE_OFF,
    RGB_RATE_BY_INDEX,
    RGB_TEMPO_NUDGE,
    RGB_PANIC,
    hexToRgb127,
    // SCENE-REPEAT count view — the diagram below is generated from the REAL
    // frame painter (computeSingleGridFrame + repeatPadOrdinal), so the picture
    // IS the firmware paint for that state (drift-guarded in the unit test).
    computeSingleGridFrame,
    computeSingleClipFrame,
    RGB_PLAY_EVERY_RED,
    playEveryRgb,
    repeatPadOrdinal,
    type Rgb,
  } from '$lib/control/launchpad/launchpad-map';
  import { emptyFrame } from '$lib/control/launchpad/launchpad-device.svelte';
  import { padNote, SCENE_CCS } from '$lib/control/launchpad/launchpad-sysex';
  import { keyboardCellToMidi, noteRole } from '$lib/audio/modules/keyboard-map';
  import { defaultLaneColorHex, defaultNoteClip, type ClipPlayerData } from '$lib/audio/modules/clip-types';

  // ── TAB STATE (local; no router involvement). ──
  const TOP_TABS = [
    { id: 'single', label: '1 Launchpad' },
    { id: 'pair', label: '2 Launchpads' },
  ] as const;
  type TopTab = (typeof TOP_TABS)[number]['id'];
  const SINGLE_TABS = [
    { id: 'grid', label: 'Grid Mode' },
    { id: 'clip', label: 'Clip Mode' },
    { id: 'arranger', label: 'Arranger (reserved)' },
    { id: 'control', label: 'Control Mode' },
    { id: 'audio', label: 'Audio' },
    { id: 'walkthrough', label: 'Walkthrough' },
  ] as const;
  type SingleTab = (typeof SINGLE_TABS)[number]['id'];
  // Pair subtabs mirror the real pair-mode structure: Unit L is permanently the
  // live matrix; Unit R is the deck, which flips to the note editor / length
  // page; KEYS takes over BOTH units.
  const PAIR_TABS = [
    { id: 'matrix', label: 'Matrix (Unit L)' },
    { id: 'deck', label: 'Deck (Unit R)' },
    { id: 'editor', label: 'Note Editor (Unit R)' },
    { id: 'keys', label: 'Keys (both units)' },
    { id: 'audio', label: 'Audio (Unit R)' },
  ] as const;
  type PairTab = (typeof PAIR_TABS)[number]['id'];

  // Optional INITIAL-tab props — the doc route renders with the defaults; the
  // SSR unit test uses them to render EVERY panel (the CPY/PST-absence guard
  // must cover the pair note editor, not just the default Grid panel).
  type Props = { initialTopTab?: TopTab; initialSingleTab?: SingleTab; initialPairTab?: PairTab };
  const { initialTopTab = 'single', initialSingleTab = 'grid', initialPairTab = 'matrix' }: Props = $props();

  // The props are INITIAL values by design (tab state is then local) — the
  // initial-only capture the warning points at is exactly what we want.
  // svelte-ignore state_referenced_locally — the `initial*` props are SEEDS by name and by
  // contract: they pick which tab opens, after which the tab is owned by the reader clicking it.
  // Re-deriving from the prop would yank the reader back to the initial tab.
  let topTab = $state<TopTab>(initialTopTab);
  // svelte-ignore state_referenced_locally — a seed for the same reason as topTab above: the reader owns the tab once open.
  let singleTab = $state<SingleTab>(initialSingleTab);
  // svelte-ignore state_referenced_locally — a seed for the same reason as topTab above: the reader owns the tab once open.
  let pairTab = $state<PairTab>(initialPairTab);

  /** Roving-tabindex arrow-key navigation for a tablist (←/→/Home/End). */
  function tabKeydown(
    e: KeyboardEvent,
    ids: readonly string[],
    current: string,
    set: (id: string) => void,
    prefix: string,
  ): void {
    const i = ids.indexOf(current);
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % ids.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + ids.length) % ids.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = ids.length - 1;
    if (next < 0) return;
    e.preventDefault();
    set(ids[next]);
    document.getElementById(`${prefix}-${ids[next]}`)?.focus();
  }

  // Render the EXACT RGB the firmware receives (0..127 → 0..255 for the screen).
  const hex = (c: Rgb) =>
    `rgb(${Math.round((c[0] / 127) * 255)},${Math.round((c[1] / 127) * 255)},${Math.round((c[2] / 127) * 255)})`;

  // ── The clip MATRIX (an illustrative live state) — pair Unit L. ──
  // y is the launchpad's BOTTOM-origin row; the matrix maps lane 1 → the TOP
  // row (y=7). yL() converts a card-lane
  // (0 = top) to its physical row.
  const yL = (lane: number) => 7 - lane;
  const matrixPads = [
    { x: 0, y: yL(0), fill: hex(RGB_PLAYING) }, // lane1/slot1 playing (TOP row)
    { x: 1, y: yL(0), fill: hex(RGB_LOADED) },
    { x: 2, y: yL(0), fill: hex(RGB_LOADED) },
    { x: 0, y: yL(1), fill: hex(RGB_QUEUED) }, // lane2/slot1 queued-launch
    { x: 1, y: yL(1), fill: hex(RGB_LOADED) },
    { x: 0, y: yL(2), fill: hex(RGB_LOADED) },
    { x: 1, y: yL(2), fill: hex(RGB_QUEUED_STOP) }, // queued-stop
    { x: 3, y: yL(3), fill: hex(RGB_LOADED) }, // a loaded clip (no copy-source glow — copy is a snapshot)
  ];
  const matrixScene = Array.from({ length: 8 }, (_, r) => ({
    row: r,
    fill: hex(RGB_SCENE),
    label: `SCENE ${r + 1}`,
  }));
  // PAIR Unit-L top row (CC 91..98) — the 8 per-lane MUTE pads (col = lane).
  // Shown: lane 3 muted (orange), the rest live (dim).
  const matrixMuteTop = Array.from({ length: 8 }, (_, col) => ({
    col,
    fill: hex(col === 2 ? RGB_MUTE_ON : RGB_MUTE_OFF),
    label: String(col + 1),
  }));
  const matrixMuteCallouts = [
    { label: 'SLOTS  1 → 8', fromCol: 0, toCol: 7, tier: 0 },
  ];

  // SINGLE-MODE (4-view rework) diagram data. The lone device is a Grid / Clip /
  // Keys / Control / Arranger surface over a PERMANENT top-row nav bar + a hybrid
  // SHIFT layer. Every colour comes from launchpad-map (permTop mirrors
  // paintPermanentTopRow; the right columns mirror the per-view classifiers), so
  // the pictures can't drift from the firmware.
  type SView = 'grid' | 'clip' | 'arranger' | 'control';
  /** The PERMANENT top row (CC 91..98) — identical in every view. Mirrors
   *  paintPermanentTopRow: transport (red stopped / green playing), the 4 view
   *  buttons (bright purple = active; Clip also bright while KEYS is open),
   *  undo/redo (orange, dim when the stack is empty), shift (yellow: dim off /
   *  bright held — MOMENTARY, no latch). */
  function permTop(
    active: SView,
    o: {
      running?: boolean;
      shift?: 'off' | 'held';
      keys?: boolean;
      undo?: boolean;
      redo?: boolean;
      /** PER-LANE automation-arm states (mirrors PermanentTopOpts.laneArms).
       *  Faithful to paintPermanentTopRow: while shift is HELD, columns 1–7
       *  paint as the ARM MAP (red = armed · dim red = available; col 8 keeps
       *  the shift LED); otherwise an ARMED lane's button red-flashes over its
       *  base colour — the diagram shows the bright (red) phase. */
      arms?: boolean[];
    } = {},
  ) {
    const v = (view: SView) =>
      hex(active === view || (view === 'clip' && o.keys) ? RGB_VIEW_ACTIVE : RGB_VIEW_IDLE);
    const sh = o.shift === 'held' ? RGB_SHIFT_HELD : RGB_SHIFT_OFF;
    const base = [
      { col: 0, fill: hex(o.running ? RGB_TRANSPORT_ON : RGB_TRANSPORT_STOP), label: o.running ? '▶' : '■' },
      { col: 1, fill: v('grid'), label: 'GRID' },
      { col: 2, fill: v('clip'), label: 'CLIP' },
      { col: 3, fill: v('arranger'), label: 'ARR' },
      { col: 4, fill: v('control'), label: 'CTRL' },
      { col: 5, fill: hex(o.undo ? RGB_SYS : RGB_SYS_DIM), label: 'UNDO' },
      { col: 6, fill: hex(o.redo ? RGB_SYS : RGB_SYS_DIM), label: 'REDO' },
      { col: 7, fill: hex(sh), label: 'SHFT' },
    ];
    // ARM LAYER (mirrors paintPermanentTopRow, so the pictures can't drift).
    const shiftActive = o.shift === 'held';
    const arms = o.arms ?? [];
    return base.map((cell, col) => {
      const armed = arms[col] === true;
      if (shiftActive && col < 7) {
        // ARM MAP while shift is active: red = armed, dim red = available,
        // labelled by LANE number (the compass labels come back off-shift).
        return { col, fill: hex(armed ? RGB_RECORDING : RGB_STOP_IDLE), label: String(col + 1) };
      }
      // Always-visible armed indicator: the red phase of the red-flash (col 8
      // alternates with the shift LED).
      return armed ? { ...cell, fill: hex(RGB_RECORDING) } : cell;
    });
  }
  const permTopGroups = [
    { label: 'TRANSPORT', fromCol: 0, tier: 0 },
    { label: 'VIEWS  ·  Grid · Clip · Arranger · Control', fromCol: 1, toCol: 4, tier: 1 },
    { label: 'UNDO / REDO', fromCol: 5, toCol: 6, tier: 0 },
    { label: 'SHIFT', fromCol: 7, tier: 1 },
  ];
  // The ARM-LAYER diagram states (shown: lane 3 armed).
  const ARMS_LANE3 = [false, false, true, false, false, false, false, false];
  const armMapGroups = [
    { label: 'ARM MAP — press = toggle that lane (red pulse = armed · dim red = available)', fromCol: 0, toCol: 6, tier: 0 },
    { label: 'SHFT — lane 8 = the pad below', fromCol: 7, tier: 1 },
  ];

  // ── GRID view — the TRANSPOSED clip matrix: x = channel/lane (0..7 left→right),
  // slot runs TOP→bottom (top row = slot 0). gp() places a clip by (lane, slot).
  // Single-mode clip states paint in each CHANNEL'S OWN colour (the picked
  // swatch, else defaultLaneColorHex) — dim = loaded, full = playing, flashing =
  // queued-launch. Only queued-STOP keeps the semantic red (mirrors
  // singleClipStateRgb in launchpad-map). ──
  const gp = (lane: number, slot: number, fill: string, label?: string) => ({ x: lane, y: 7 - slot, fill, label });
  const laneRgb = (lane: number): Rgb => hexToRgb127(defaultLaneColorHex(lane));
  /** The dim "loaded" tint of a channel colour (the same 0.32 scale the firmware uses). */
  const dimRgb = (c: Rgb): Rgb => [Math.round(c[0] * 0.32), Math.round(c[1] * 0.32), Math.round(c[2] * 0.32)];
  const gridPads = [
    gp(0, 0, hex(laneRgb(0)), 'K'), // ch1 slot 0 — playing (solid, ch-1 colour)
    gp(0, 1, hex(dimRgb(laneRgb(0)))),
    gp(0, 2, hex(dimRgb(laneRgb(0)))),
    gp(1, 0, hex(laneRgb(1)), 'S'), // ch2 slot 0 — playing
    gp(1, 1, hex(dimRgb(laneRgb(1)))),
    gp(2, 0, hex(laneRgb(2)), 'V'), // ch3 slot 0 — queued-launch (flashes in ch-3's colour)
    gp(2, 1, hex(dimRgb(laneRgb(2)))),
    gp(3, 0, hex(RGB_QUEUED_STOP)), // ch4 slot 0 — queued-stop (flashing RED — always semantic)
    gp(4, 2, hex(dimRgb(laneRgb(4)))),
  ];
  const gridCallouts = [{ label: 'CHANNELS / LANES  1 → 8', fromCol: 0, toCol: 7 }];
  // No shift → the right column is SCENE / ROW launch (a grid ROW = one clip per
  // channel = a song section). CONTENT-GATED like the firmware: amber only where
  // the scene has any clips (slots 0–2 in the state above → rows 7..5), dark
  // where empty; flashes green on the row holding the queued clip (slot 0 → the
  // TOP row).
  const gridRowScene = Array.from({ length: 8 }, (_, r) => ({
    row: r,
    fill: r === 7 ? hex(RGB_QUEUED) : r >= 5 ? hex(RGB_SCENE) : '',
    label: r === 7 ? 'ROW ▶' : undefined,
  }));
  // + shift → the function palette (scene index 0..7 = rows 7..0 top→bottom):
  // Copy · Paste · Clip-Div · Swing+ · Swing− · Length · Scroll▲ · Scroll▼ (amber).
  const gridShiftScene = [
    { row: 7, fill: hex(RGB_PATTERN), label: 'COPY' }, // green (tap-to-arm)
    { row: 6, fill: hex(RGB_COPY_BUFFER), label: 'PASTE' }, // turquoise while the buffer holds a clip
    { row: 5, fill: hex(RGB_TIMING), label: 'DIV' }, // blue (per-clip divider)
    { row: 4, fill: hex(RGB_TIMING), label: 'SW+' }, // blue idle; ramps purple while raising
    { row: 3, fill: hex(RGB_TIMING), label: 'SW−' }, // blue idle; ramps blue while lowering
    { row: 2, fill: hex(RGB_DECK_LEN), label: 'LEN' }, // yellow (owner override)
    { row: 1, fill: hex(RGB_SCENE), label: 'SCR▲' }, // amber scene-window UP (was P-REV)
    { row: 0, fill: hex(RGB_SCENE), label: 'SCR▼' }, // amber scene-window DOWN (was NOW)
  ];

  // ── SCENE-REPEAT COUNT VIEW (HOLD GRID + HOLD a scene-launch button). The
  // diagram is GENERATED from the REAL frame painter for the 16-repeats state
  // (top two rows orange, held scene button bright amber), so the picture is
  // byte-for-byte the firmware paint — the launchpad-docs unit test pins the
  // rendered SVG fills to a fresh computeSingleGridFrame run of the SAME state
  // (the paintPermanentTopRow drift-guard pattern, extended to the pads). ──
  const REPEAT_DIAGRAM_COUNT = 16;
  const repeatFrame = computeSingleGridFrame(undefined, {
    top: {
      view: 'grid',
      keysActive: false,
      transportRunning: true,
      shift: { held: false },
      canUndo: false,
      canRedo: false,
    },
    repeatView: { count: REPEAT_DIAGRAM_COUNT, sceneIndex: 0 },
  });
  const isOffLed = (c: readonly number[] | undefined): boolean =>
    !c || (c[0] === 0 && c[1] === 0 && c[2] === 0);
  const repeatPads = (() => {
    const out: { x: number; y: number; fill: string; label?: string }[] = [];
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const led = repeatFrame.leds.get(padNote(x, y));
        if (isOffLed(led)) continue;
        const k = repeatPadOrdinal(x, y)!;
        out.push({
          x,
          y,
          fill: hex(led as Rgb),
          label: k === 1 ? '1' : k === REPEAT_DIAGRAM_COUNT ? String(REPEAT_DIAGRAM_COUNT) : undefined,
        });
      }
    }
    return out;
  })();
  const repeatScene = (() => {
    const out: { row: number; fill: string; label?: string }[] = [];
    for (let i = 0; i < 8; i++) {
      const led = repeatFrame.leds.get(SCENE_CCS[i]);
      if (isOffLed(led)) continue;
      out.push({ row: 7 - i, fill: hex(led as Rgb), label: i === 0 ? 'HOLD' : undefined });
    }
    return out;
  })();

  // ── The NOTE EDITOR 8×8 (an illustrative state) — both modes; declared here
  // because the CLIP view below reuses it under the velocity-edit wash. NOTE
  // COLOUR = firing PROBABILITY, source-aware (mirrors noteProbRgb): white = a
  // 100% note (always fires), purple = a note using its own probability, orange =
  // a note following the CLIP DEFAULT probability — dimmer = a lower dice-roll
  // chance. (This replaced the old velocity-blue note channel; velocity stays
  // editable via the VEL-hold, it just no longer sets the pad colour.) ──
  const editorPads = [
    { x: 1, y: 2, fill: hex(RGB_WHITE) }, // a 100% note — always fires (white)
    { x: 3, y: 4, fill: hex(probNoteRgb(0.5)) }, // a note's own 50% probability (purple)
    { x: 5, y: 1, fill: hex(probNoteRgbOrange(0.35)) }, // a note following the clip default (orange)
    { x: 2, y: 3, fill: hex(RGB_NOTE_PLAYHEAD) }, // note under the playhead (yellow boost)
    // playhead column wash (the rest of step-column 2)
    ...[0, 1, 4, 5, 6, 7].map((y) => ({ x: 2, y, fill: hex(RGB_PLAYHEAD_WASH) })),
    // faint root-pitch guides on the lowest row
    { x: 0, y: 0, fill: hex(RGB_ROOT_GUIDE) },
    { x: 6, y: 0, fill: hex(RGB_ROOT_GUIDE) },
  ];
  // ── PER-NOTE PROBABILITY page (SHIFT + tap a note): the 8×8 becomes a 40-level
  // PURPLE bar over the TOP 5 ROWS (y = 7..3), pads 1..N lit for the note's level
  // N (all 40 = 100%); the bottom 3 rows stay dark. Built from the LIVE map
  // helpers (probPadOrdinal + probLitCount) so the picture can't drift. ──
  const NOTE_PROB_DIAGRAM_PROB = 0.6; // 60% → level 24 → pads 1..24 lit
  const probBarPads = (rgb: Rgb, prob: number) => {
    const lit = probLitCount(prob);
    const out: { x: number; y: number; fill: string; label?: string }[] = [];
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const k = probPadOrdinal(x, y);
        if (k === null || k > lit) continue;
        out.push({ x, y, fill: hex(rgb), label: k === 1 ? '1' : undefined });
      }
    }
    return out;
  };
  const noteProbPads = probBarPads(RGB_PROB, NOTE_PROB_DIAGRAM_PROB);
  // The clip-DEFAULT probability page (GRID: SHIFT + a clip pad) is the SAME 40-
  // level bar in ORANGE (reinforcing the clip-default colour source).
  const CLIP_PROB_DIAGRAM_PROB = 0.5; // 50% default for every note with no own prob
  const clipProbPads = probBarPads(RGB_PROB_ORANGE, CLIP_PROB_DIAGRAM_PROB);

  // ── CLIP view — the note editor 8×8 (reuses editorPads) + its right column. ──
  const clipRightScene = [
    { row: 7, fill: hex(RGB_PATTERN), label: 'DBL' }, // green
    { row: 6, fill: hex(RGB_PATTERN), label: 'LEN' }, // green (Clip LEN is green, not yellow)
    { row: 5, fill: hex(RGB_PATTERN_ARMED), label: 'FOL' }, // bright green = following
    { row: 4, fill: hex(RGB_KEYS_ENTRY), label: 'KEYS' }, // bright orange (owner override)
    { row: 3, fill: hex(RGB_PATTERN), label: 'R+' }, // green
    { row: 2, fill: hex(RGB_PATTERN), label: 'R−' },
    { row: 1, fill: hex(RGB_TIMING), label: 'S◀' }, // blue
    { row: 0, fill: hex(RGB_TIMING), label: 'S▶' },
  ];
  // + shift → Row± brighten (page/octave), Step± brighten (block jump).
  const clipShiftScene = [
    { row: 7, fill: hex(RGB_PATTERN), label: 'DBL' },
    { row: 6, fill: hex(RGB_PATTERN), label: 'LEN' },
    { row: 5, fill: hex(RGB_PATTERN_ARMED), label: 'FOL' },
    { row: 4, fill: hex(RGB_KEYS_ENTRY), label: 'KEYS' },
    { row: 3, fill: hex(RGB_PATTERN_ARMED), label: 'R+' }, // bright green = page/octave jump
    { row: 2, fill: hex(RGB_PATTERN_ARMED), label: 'R−' },
    { row: 1, fill: hex(RGB_TIMING_ARMED), label: 'S◀' }, // bright blue = block jump
    { row: 0, fill: hex(RGB_TIMING_ARMED), label: 'S▶' },
  ];
  // The velocity-edit wash shown while the VEL modifier is HELD (the FOLLOW-row
  // hold — no longer under shift): empty note-grid cells tint faint purple
  // (editorPads render on top — pads.find takes the first match).
  const clipVelWashPads = [
    ...editorPads,
    ...Array.from({ length: 64 }, (_, i) => ({ x: i % 8, y: Math.floor(i / 8), fill: hex(RGB_VEL_WASH) })),
  ];

  // ── KEYS view (sub-view of Clip) — keyboard from keysSinglePads; right column
  // no-shift = scale-select + arp toggle, +shift = the arp control column. ──
  const keysScaleScene = [
    { row: 7, fill: hex(RGB_PATTERN_ARMED), label: 'MAJ' }, // selected scale (bright green)
    { row: 6, fill: hex(RGB_PATTERN), label: 'MIN' },
    { row: 5, fill: hex(RGB_PATTERN), label: 'PENT' },
    { row: 4, fill: hex(RGB_PATTERN), label: 'DOR' },
    { row: 3, fill: hex(RGB_PATTERN), label: 'PHRY' },
    { row: 2, fill: hex(RGB_PATTERN), label: 'MIXO' },
    { row: 1, fill: hex(RGB_PATTERN), label: 'CHRM' },
    { row: 0, fill: hex(RGB_SYS_DIM), label: 'ARP' }, // dim orange = arp off
  ];
  const keysArpScene = [
    { row: 7, fill: hex(RGB_TIMING), label: 'DIV+' }, // blue (faster)
    { row: 6, fill: hex(RGB_TIMING), label: 'DIV−' }, // blue (slower)
    { row: 5, fill: hex(RGB_PATTERN_ARMED), label: 'UP' }, // selected direction (bright green)
    { row: 4, fill: hex(RGB_PATTERN), label: 'DOWN' },
    { row: 3, fill: hex(RGB_PATTERN), label: 'UP-DN' },
    { row: 2, fill: hex(RGB_SYS), label: 'RNG+' }, // orange
    { row: 1, fill: hex(RGB_SYS), label: 'RNG−' },
    { row: 0, fill: hex(RGB_SYS_DIM), label: 'LTCH' }, // dim orange = latch off
  ];

  // ── CONTROL view — the performance deck + the RE-HOMED transport/arranger
  // controls. (The old single AUTO pad at (2,6) is RETIRED — per-lane
  // automation arm is the permanent top row's SHIFT+column gesture.) ──
  const controlPads = [
    { ...AUDIO_ENTRY, fill: hex(AUDIO_COLOR), label: 'AUDIO' },
    // re-homed onto dark grid pads (the permanent CC row owns the real top row):
    { x: 0, y: 7, fill: hex(RGB_TEMPO_NUDGE), label: 'T−' },
    { x: 1, y: 7, fill: hex(RGB_TEMPO_NUDGE), label: 'T+' },
    { x: 3, y: 7, fill: hex(RGB_STOP_IDLE), label: 'ALL' },
    { x: 0, y: 6, fill: hex(RGB_STOP_IDLE), label: 'REC' }, // ARRANGER RECORD arm
    { x: 1, y: 6, fill: hex(RGB_SONG_SESSION), label: 'SONG' },
    // performance rows (col = channel):
    { x: 2, y: 1, fill: hex(RGB_RESET), label: 'RST' }, // RESET (row 1, col 2)
    ...Array.from({ length: 8 }, (_, x) => ({ x, y: 2, fill: hex(x === 2 ? RGB_MONO_ON : RGB_MONO_OFF) })), // MONO
    ...Array.from({ length: 8 }, (_, x) => ({ x, y: 3, fill: hex(x === 4 ? RGB_MUTE_ON : RGB_MUTE_OFF) })), // MUTE
    ...Array.from({ length: 8 }, (_, x) => ({ x, y: 4, fill: hex(RGB_RATE_BY_INDEX[3]) })), // RATE (default '1')
  ];
  const controlScene = Array.from({ length: 8 }, (_, r) => ({
    row: r,
    fill: hex(r === 7 ? RGB_STOP_ACTIVE : RGB_STOP_IDLE),
    label: `STOP ${r + 1}`,
  }));
  const controlCallouts = [
    { label: 'T−', fromCol: 0, tier: 0 },
    { label: 'T+', fromCol: 1, tier: 0 },
    { label: 'STOP-ALL', fromCol: 3, tier: 0 },
    { label: 'RESET · MONO · MUTE · RATE  (rows 1–4, one pad per channel)', fromCol: 0, toCol: 7, tier: 1 },
  ];

  // ── ARRANGER view — an inert placeholder (faint grid, dark right column). ──
  const arrangerPads = Array.from({ length: 64 }, (_, i) => ({ x: i % 8, y: Math.floor(i / 8), fill: hex(RGB_ARRANGER_DIM) }));

  // ── The COMMAND DECK 8×8 (pair Unit R). ──
  //   row 0 = EDIT · COPY · PASTE · P-REV · BUF(dark until a copy) · DBL · LEN · NOW
  //   row 1 = K● / KO (KEYS-entry holds) + RESET (col 2, steel-blue)
  //   row 2 = per-lane MONO (teal)  · row 3 = per-lane MUTE (orange when muted)
  //   row 4 = per-lane RATE (a cool→warm ramp; the shown state is all-default '1')
  const rateDefault = hex(RGB_RATE_BY_INDEX[3]); // index 3 = '1' (the default)
  const deckPads = [
    { ...AUDIO_ENTRY, fill: hex(AUDIO_COLOR), label: 'AUDIO' },
    { x: 0, y: 0, fill: hex(RGB_DECK_EDIT) }, // EDIT — orange
    { x: 1, y: 0, fill: hex(RGB_DECK_COPY) }, // COPY — green
    { x: 2, y: 0, fill: hex(RGB_DECK_COPY) }, // PASTE — green
    { x: 3, y: 0, fill: hex(RGB_DECK_COPY) }, // P-REV — green
    // col 4 = BUF (copy-buffer indicator): dark until a clip is copied
    { x: 5, y: 0, fill: hex(RGB_DECK_DBL) }, // DBL — purple
    { x: 6, y: 0, fill: hex(RGB_DECK_LEN) }, // LEN — yellow
    { x: 7, y: 0, fill: hex(RGB_DECK_NOW) }, // NOW — purple
    { x: 0, y: 1, fill: hex(RGB_KEYS_REC_HOLD), label: 'K●' }, // note-REC hold
    { x: 1, y: 1, fill: hex(RGB_KEYS_OD_HOLD), label: 'KO' }, // note-OVERDUB hold
    { x: 2, y: 1, fill: hex(RGB_RESET), label: 'RST' }, // RESET (P1)
    // row 2 = MONO (all poly here except lane 1 shown ON), row 3 = MUTE (lane 4
    // shown muted), row 4 = RATE (all default '1').
    ...Array.from({ length: 8 }, (_, x) => ({ x, y: 2, fill: hex(x === 1 ? RGB_MONO_ON : RGB_MONO_OFF) })),
    ...Array.from({ length: 8 }, (_, x) => ({ x, y: 3, fill: hex(x === 4 ? RGB_MUTE_ON : RGB_MUTE_OFF) })),
    ...Array.from({ length: 8 }, (_, x) => ({ x, y: 4, fill: rateDefault })),
  ];
  const deckScene = Array.from({ length: 8 }, (_, r) => ({
    row: r,
    fill: hex(r === 0 ? RGB_STOP_ACTIVE : RGB_STOP_IDLE),
    label: `STOP ${r + 1}`,
  }));
  const deckCallouts = [
    { label: 'EDIT', fromCol: 0, tier: 0 },
    { label: 'COPY', fromCol: 1, tier: 1 },
    { label: 'PASTE', fromCol: 2, tier: 0 },
    { label: 'P-REV', fromCol: 3, tier: 1 },
    { label: 'BUF', fromCol: 4, tier: 0 },
    { label: 'DBL', fromCol: 5, tier: 1 },
    { label: 'LEN', fromCol: 6, tier: 0 },
    { label: 'NOW', fromCol: 7, tier: 1 },
    { label: 'MONO row', fromCol: 0, toCol: 7, tier: 2 },
    { label: 'MUTE row', fromCol: 0, toCol: 7, tier: 3 },
    { label: 'RATE row', fromCol: 0, toCol: 7, tier: 4 },
  ];
  // Deck top row. The session deck LIGHTS REC · SONG · TEMPO− · TEMPO+ · PLAY ·
  // ALL (CC 95 = SHIFT functional but unlit here — it lights in the editor).
  const pairDeckTop = [
    { col: 0, fill: hex(RGB_RECORDING), label: 'REC' }, // CC 91 — ARRANGER RECORD arm
    { col: 1, fill: hex(RGB_SONG_ARRANGE), label: 'SONG' }, // CC 92 — SES⇄ARR (bright in ARR)
    { col: 2, fill: hex(RGB_TEMPO_NUDGE), label: 'T−' }, // CC 93 — tempo nudge down
    { col: 3, fill: hex(RGB_TEMPO_NUDGE), label: 'T+' }, // CC 94 — tempo nudge up
    { col: 5, fill: hex(RGB_STOP_IDLE), label: 'PLAY' }, // CC 96 — transport
    { col: 6, fill: hex(RGB_STOP_IDLE), label: 'ALL' }, // CC 97 — stop-all
  ];

  const editorTopCommon = [
    { col: 0, fill: hex(RGB_FUNC), label: '▲' },
    { col: 1, fill: hex(RGB_FUNC), label: '▼' },
    { col: 2, fill: hex(RGB_FUNC), label: '◀' },
    { col: 3, fill: hex(RGB_FUNC), label: '▶' },
    { col: 4, fill: hex(RGB_FUNC), label: 'SHFT' },
    { col: 5, fill: hex(RGB_FUNC), label: 'VEL' },
    { col: 6, fill: hex(RGB_FUNC), label: 'SCL' },
  ];
  // PAIR: FOLLOW is the CC-98 button — green while following, violet frozen.
  const pairEditTopFollowing = [...editorTopCommon, { col: 7, fill: hex(RGB_TRANSPORT_ON), label: 'FOL' }];
  const pairEditTopFrozen = [...editorTopCommon, { col: 7, fill: hex(RGB_FUNC_ON), label: 'FOL' }];
  // Editor scene column (physical rows, top = 7): EXIT 7 · DBL 6 · LEN 5 ·
  // OC+ 1 · OC− 0. Rows 4–2 are dark + inert (copy/paste is Grid-page-only) —
  // drawn unlit so the picture matches the device byte-for-byte.
  const pairEditScene = [
    { row: 7, fill: hex(RGB_EXIT), label: 'EXIT' },
    { row: 6, fill: hex(RGB_FUNC), label: 'DBL' },
    { row: 5, fill: hex(RGB_FUNC), label: 'LEN' },
    { row: 4, fill: '' },
    { row: 3, fill: '' },
    { row: 2, fill: '' },
    { row: 1, fill: hex(RGB_FUNC), label: 'OC+' },
    { row: 0, fill: hex(RGB_FUNC), label: 'OC−' },
  ];
  const editCallouts = [{ label: 'STEP WINDOW  (8 = ½ block)', fromCol: 0, toCol: 7 }];

  // ── LENGTH-EDIT page (an illustrative state: 3 blocks, end-step 4) — both. ──
  const lenPads = [
    { x: 0, y: 0, fill: hex(RGB_LEN_BLOCK), label: '1' },
    { x: 1, y: 0, fill: hex(RGB_LEN_BLOCK), label: '2' },
    { x: 2, y: 0, fill: hex(RGB_LEN_END), label: '3' },
    { x: 0, y: 1, fill: hex(RGB_LEN_BLOCK) },
    { x: 1, y: 1, fill: hex(RGB_LEN_BLOCK) },
    { x: 2, y: 1, fill: hex(RGB_LEN_BLOCK) },
    { x: 3, y: 1, fill: hex(RGB_LEN_END) },
  ];
  const lenScene = [{ row: 7, fill: hex(RGB_EXIT), label: 'EXIT' }];
  const lenCallouts = [{ label: 'END BLOCK  1 → 8', fromCol: 0, toCol: 7 }];

  // ── KEYS view — generated from the LIVE keyboard-map + role colours so the
  // picture can't drift. C3 major, an illustrative held chord + a playhead. ──
  const KEYS_ROOT = 48; // C3
  const KEYS_SCALE = 'major' as const;
  const keysPressed = new Set<number>([
    keyboardCellToMidi(2, 1, KEYS_ROOT), // a held note (unit L / single)
    keyboardCellToMidi(4, 2, KEYS_ROOT),
    keyboardCellToMidi(9, 0, KEYS_ROOT), // a held note (unit R, col 9 — pair only)
  ]);
  const keyFill = (col: number, ry: number) => {
    const midi = keyboardCellToMidi(col, ry, KEYS_ROOT);
    if (keysPressed.has(midi)) return hex(RGB_KEY_PRESSED);
    const role = noteRole(midi, KEYS_ROOT, KEYS_SCALE);
    return hex(role === 'root' ? RGB_KEY_ROOT : role === 'inscale' ? RGB_KEY_INSCALE : RGB_KEY_OUTSCALE);
  };
  const KEYS_PH_CUR_CELL = 3; // illustrative current playhead cell
  function keysUnitPads(unit: 'L' | 'R') {
    const colBase = unit === 'L' ? 0 : 8;
    const pads: { x: number; y: number; fill: string; label?: string }[] = [];
    // keyboard band y=1..6 (row 0..5)
    for (let ry = 0; ry < 6; ry++) {
      for (let x = 0; x < 8; x++) pads.push({ x, y: 1 + ry, fill: keyFill(colBase + x, ry) });
    }
    // playhead strip y=7 (pair: L cells 0..7, R cells 8..15; single: 0..7 = whole clip)
    for (let x = 0; x < 8; x++) {
      const cell = colBase + x;
      pads.push({ x, y: 7, fill: hex(cell === KEYS_PH_CUR_CELL ? RGB_KEYS_PH_CUR : RGB_KEYS_PH_BASE) });
    }
    // bottom-row controls (unit L / the single device). P7 adds OCT ± / PANIC on
    // the formerly-dead cols 3/4/5 (col 6 stays dark).
    if (unit === 'L') {
      pads.push({ x: 0, y: 0, fill: hex(RGB_EXIT), label: 'EXT' });
      pads.push({ x: 1, y: 0, fill: hex(RGB_QREC_ARMED), label: 'REC' });
      pads.push({ x: 2, y: 0, fill: hex(RGB_OD), label: 'OVR' });
      pads.push({ x: 3, y: 0, fill: hex(RGB_FUNC), label: 'O−' }); // octave down
      pads.push({ x: 4, y: 0, fill: hex(RGB_FUNC), label: 'O+' }); // octave up
      pads.push({ x: 5, y: 0, fill: hex(RGB_PANIC), label: 'PNC' }); // panic
      pads.push({ x: 7, y: 0, fill: hex(RGB_DECK_LEN), label: 'LEN' });
    }
    return pads;
  }
  const keysLPads = keysUnitPads('L');
  const keysRPads = keysUnitPads('R');
  // SINGLE KEYS: the same L-half layout, but its 8 playhead cells span the WHOLE
  // clip (the pair spreads 16 cells across both units).
  const keysSinglePads = keysUnitPads('L');
  const keysPairLCallouts = [{ label: 'PLAYHEAD cells 1–8 (of 16)', fromCol: 0, toCol: 7, tier: 0 }];
  const keysPairRCallouts = [{ label: 'KEYBOARD continues (cols 9–16)', fromCol: 0, toCol: 7 }];
  const keysSingleCallouts = [{ label: 'PLAYHEAD — the WHOLE clip in 8 cells', fromCol: 0, toCol: 7, tier: 0 }];

  // ── colour legends (per-tab reference — every swatch is the live firmware
  // RGB). ──
  // PAIR-MATRIX clip states (computeLSessionFrame): the pair unit L paints the
  // SEMANTIC palette (blue loaded / green playing / green-red queued). Rendered
  // on the pair Matrix tab only — the SINGLE grid uses channel colours (below).
  const SESSION_COLORS: { state: string; rgb: Rgb; anim: string; note: string }[] = [
    { state: 'empty slot', rgb: [0, 0, 0], anim: 'off', note: 'no clip here' },
    { state: 'loaded note clip', rgb: RGB_LOADED, anim: 'static dim', note: 'note clip, stopped' },
    { state: 'loaded audio clip', rgb: AUDIO_COLOR, anim: 'static purple', note: 'saved take, stopped; playing and queued use the ordinary matrix states' },
    { state: 'playing', rgb: RGB_PLAYING, anim: 'SOLID green', note: 'running now (steady — a blinking pad means queued, not playing)' },
    { state: 'queued-launch', rgb: RGB_QUEUED, anim: 'flash green', note: 'waiting for the loop boundary' },
    { state: 'queued-stop', rgb: RGB_QUEUED_STOP, anim: 'flash red', note: 'will stop on the boundary' },
    { state: 'ARRANGER RECORD armed', rgb: RGB_RECORDING, anim: 'pulse red', note: 'clip launches are being recorded to the song timeline' },
    { state: 'arrangement (SONG)', rgb: RGB_SONG_ARRANGE, anim: 'static white', note: 'SES⇄ARR lit in ARRANGEMENT' },
    { state: 'copy buffer (BUF)', rgb: RGB_COPY_BUFFER, anim: 'pulse turquoise', note: 'a clip is in the clipboard — the deck BUF pad (pair) / the Grid-shift PASTE button (single); tap BUF or re-tap COPY to clear' },
    { state: 'scene (matrix right col)', rgb: RGB_SCENE, anim: 'amber', note: 'fire one clip slot across all 8 lanes at once (a column of slots on pair unit L; a row on the single grid)' },
    { state: 'stop lane idle (deck right col)', rgb: RGB_STOP_IDLE, anim: 'dim red', note: 'per-lane stop' },
    { state: 'stop lane active', rgb: RGB_STOP_ACTIVE, anim: 'bright red', note: 'that lane is audible' },
  ];
  // SINGLE-GRID clip states (singleClipStateRgb): every state paints in the
  // CHANNEL'S OWN colour (picked swatch, else its default hue) so the pad
  // matches the card — only queued-STOP keeps the semantic red. The chips use
  // channel 3's default colour as the example.
  const SINGLE_GRID_COLORS: { state: string; rgb: Rgb; anim: string; note: string }[] = [
    { state: 'empty slot', rgb: [0, 0, 0], anim: 'off', note: 'no clip here (glows dim red while ARRANGER RECORD is armed)' },
    { state: 'loaded audio clip', rgb: AUDIO_COLOR, anim: 'static purple', note: 'saved take; playing / queued states keep the lane colour' },
    { state: 'loaded note clip', rgb: dimRgb(laneRgb(2)), anim: 'static dim', note: 'has notes, stopped — DIM in the channel’s own colour' },
    { state: 'playing', rgb: laneRgb(2), anim: 'SOLID', note: 'running now — full-brightness channel colour (steady; a blinking pad means queued, not playing)' },
    { state: 'queued-launch', rgb: laneRgb(2), anim: 'flash', note: 'flashes in the channel’s colour until the loop boundary' },
    { state: 'queued-stop', rgb: RGB_QUEUED_STOP, anim: 'flash RED', note: 'will stop on the boundary — always red, whatever the channel colour' },
    { state: 'scene / ROW launch (right col)', rgb: RGB_SCENE, anim: 'amber', note: 'fire one slot-row across all 8 channels; dark = empty scene; flashes green while queued' },
  ];
  // SINGLE Control-mode legend — ONLY the pads that exist in the single Control
  // view (the pair deck's EDIT/COPY/NOW/DBL/editor rows live in DECK_COLORS,
  // rendered on the pair Deck tab).
  const SINGLE_CONTROL_COLORS: { state: string; rgb: Rgb; note: string }[] = [
    { state: 'RESET (RST)', rgb: RGB_RESET, note: 'steel blue — snap every active channel back to step 1 (row 1, col 2)' },
    { state: 'MONO on / off', rgb: RGB_MONO_ON, note: 'teal — channel is MONO (one note per column); dim teal = poly (row 2)' },
    { state: 'MUTE on / off', rgb: RGB_MUTE_ON, note: 'orange: channel muted on the rack’s mixer (its clip keeps playing); dim = live (row 3)' },
    { state: 'RATE (per channel)', rgb: RGB_RATE_BY_INDEX[3], note: 'a cool→warm ramp (1/8…4x); the shown green = the default ‘1’ (row 4). Tap to cycle up' },
    { state: 'TEMPO nudge − / +', rgb: RGB_TEMPO_NUDGE, note: 'dim white — step TIMELORDE’s bpm ±2' },
    { state: 'per-lane STOP idle', rgb: RGB_STOP_IDLE, note: 'dim red — right column (also the idle REC / STOP-ALL re-homed pads, and the “available” lanes of the top-row arm map under SHIFT)' },
    { state: 'per-lane STOP active', rgb: RGB_STOP_ACTIVE, note: 'bright red — that channel is audible now' },
  ];
  const DECK_COLORS: { state: string; rgb: Rgb; note: string }[] = [
    { state: 'EDIT', rgb: RGB_DECK_EDIT, note: 'orange — opens a clip’s note editor (brightens while held/armed)' },
    { state: 'COPY / PASTE / P-REV', rgb: RGB_DECK_COPY, note: 'green — clipboard actions (brighten while held/armed)' },
    { state: 'DOUBLE', rgb: RGB_DECK_DBL, note: 'purple — duplicate the pattern + double the clip length (cap 128)' },
    { state: 'LENGTH', rgb: RGB_DECK_LEN, note: 'yellow — open the three-row length page' },
    { state: 'NOW', rgb: RGB_DECK_NOW, note: 'purple — launches ignore quantize (hold on the PAIR deck; the single-mode Grid-shift column no longer carries NOW — its bottom two buttons are the amber scene-scroll)' },
    { state: 'RESET (RST)', rgb: RGB_RESET, note: 'steel blue — snap every active lane back to step 1 (deck row 1 col 2; pair: also the R deck)' },
    { state: 'MONO on / off', rgb: RGB_MONO_ON, note: 'teal — per-lane MONO (one note per column) engaged; dim teal = poly (deck row 2)' },
    { state: 'MUTE on / off', rgb: RGB_MUTE_ON, note: 'orange: lane muted on the rack’s mixer (its clip keeps playing); dim = live (deck row 3 · pair: L top row)' },
    { state: 'RATE (per lane)', rgb: RGB_RATE_BY_INDEX[3], note: 'a cool→warm ramp (1/8…4x); the shown green = the default ‘1’ (deck row 4). Tap to cycle up' },
    { state: 'TEMPO nudge − / +', rgb: RGB_TEMPO_NUDGE, note: 'dim white — step TIMELORDE’s bpm ±2 (CC 93 / 94)' },
    { state: 'KEYS panic', rgb: RGB_PANIC, note: 'red-orange — kill every sounding KEYS note (KEYS bottom row)' },
    { state: 'nav / SHIFT / octave (editor · KEYS)', rgb: RGB_FUNC, note: '▲▼◀▶ / SHIFT / OCT ± idle' },
    { state: 'held modifier (editor)', rgb: RGB_FUNC_ON, note: 'VEL / SHIFT while held · FOLLOW while frozen' },
    { state: 'transport / FOLLOW on', rgb: RGB_TRANSPORT_ON, note: 'running / auto-scroll' },
    { state: 'EXIT', rgb: RGB_EXIT, note: 'leave editor / length page (top scene button)' },
  ];
  // NOTE COLOUR = firing PROBABILITY, source-aware (the note channel that
  // replaced velocity-blue). White = effective 100% (always fires); a note using
  // its OWN probability ramps PURPLE; a note following the clip default ramps ORANGE.
  const EDITOR_COLORS: { state: string; rgb: Rgb; note: string }[] = [
    { state: 'play every N loops', rgb: playEveryRgb(4), note: 'red, dimmer for larger N; combined probability and play-every average their tints' },
    { state: 'note · 100% (always fires)', rgb: RGB_WHITE, note: 'white — fires every pass. Effective 100% is always white, whatever the source (a note set to 100% pins white above a lower clip default)' },
    { state: 'note · own chance', rgb: probNoteRgb(0.6), note: 'purple ∝ probability — a note using its own probability (SHIFT + tap a note to set it); dimmer = a lower dice-roll chance' },
    { state: 'note · clip-default chance', rgb: probNoteRgbOrange(0.6), note: 'orange ∝ probability — a note with NO probability of its own, following the clip’s default (set on Grid: SHIFT + a clip pad)' },
    { state: 'note under playhead', rgb: RGB_NOTE_PLAYHEAD, note: 'yellow boost on the playing step (overrides the prob colour while it plays)' },
    { state: 'playhead column', rgb: RGB_PLAYHEAD_WASH, note: 'the moving step' },
    { state: 'root guide', rgb: RGB_ROOT_GUIDE, note: 'faint marker on every root-pitch row' },
    { state: 'velocity-edit wash (VEL held)', rgb: RGB_VEL_WASH, note: 'faint purple over empty cells while the VEL modifier (the FOLLOW-row hold) is down' },
    { state: 'length: counted / END', rgb: RGB_LEN_END, note: 'bright pad = current end (dim pads = counted blocks/steps)' },
  ];
  const KEYS_COLORS: { state: string; rgb: Rgb; note: string }[] = [
    { state: 'key · root', rgb: RGB_KEY_ROOT, note: 'cyan — every octave of the clip root' },
    { state: 'key · in-scale', rgb: RGB_KEY_INSCALE, note: 'green (dimmed) — a scale note' },
    { state: 'key · out-of-scale', rgb: RGB_KEY_OUTSCALE, note: 'very dim — still playable (chromatic)' },
    { state: 'key · pressed', rgb: RGB_KEY_PRESSED, note: 'white — sounding now' },
    { state: 'playhead cell', rgb: RGB_KEYS_PH_CUR, note: 'the current step (dull blue elsewhere)' },
    { state: 'CLIP RECORD (QUEUE-REC) idle', rgb: RGB_QREC_IDLE, note: 'dull yellow — not armed' },
    { state: 'CLIP RECORD armed', rgb: RGB_QREC_ARMED, note: 'bright yellow, flashes — waiting for the loop wrap' },
    { state: 'CLIP RECORD recording', rgb: RGB_QREC_REC, note: 'red, pulses — capturing notes now' },
    { state: 'OVERDUB off / on', rgb: RGB_OD_ON, note: 'light purple (off) → bright purple (on, additive)' },
    { state: 'note-REC / OVERDUB hold', rgb: RGB_KEYS_REC_HOLD, note: 'deck row 1 — the KEYS entry holds (dim red / dim purple)' },
  ];
  // ── SINGLE-MODE palettes: (a) the PERMANENT TOP-ROW navigation palette;
  // (b) the RIGHT-COLUMN function taxonomy. ──
  const NAV_COLORS: { state: string; rgb: Rgb; note: string }[] = [
    { state: 'transport — stopped', rgb: RGB_TRANSPORT_STOP, note: 'red — CC 91; tap to start' },
    { state: 'transport — playing', rgb: RGB_TRANSPORT_ON, note: 'green — CC 91; tap to stop' },
    { state: 'view — inactive', rgb: RGB_VIEW_IDLE, note: 'dim purple — a view you are NOT in (Grid · Clip · Arranger · Control)' },
    { state: 'view — active', rgb: RGB_VIEW_ACTIVE, note: 'bright purple — the current view (Clip is bright while KEYS is open)' },
    { state: 'undo / redo — available', rgb: RGB_SYS, note: 'orange — CC 96 / 97; a persistent edit is on the stack' },
    { state: 'undo / redo — empty', rgb: RGB_SYS_DIM, note: 'dim orange — nothing to undo / redo' },
    { state: 'shift — off', rgb: RGB_SHIFT_OFF, note: 'dim yellow — CC 98 idle' },
    { state: 'shift — held', rgb: RGB_SHIFT_HELD, note: 'bright yellow — momentary hold (there is no latch)' },
  ];
  const TAXONOMY_COLORS: { state: string; rgb: Rgb; note: string }[] = [
    { state: 'pattern', rgb: RGB_PATTERN, note: 'green — content: copy · paste · double · follow · scales · row-nav' },
    { state: 'pattern — armed / selected', rgb: RGB_PATTERN_ARMED, note: 'bright green — armed (tap-to-arm) or the selected scale / arp direction' },
    { state: 'timing', rgb: RGB_TIMING, note: 'blue — clip divider · swing ± · step-scroll · arp division' },
    { state: 'timing — armed / jump', rgb: RGB_TIMING_ARMED, note: 'bright blue — armed clip-div, or a block / page jump under shift' },
    { state: 'length', rgb: RGB_DECK_LEN, note: 'yellow — edit clip length (owner override; not green)' },
    { state: 'KEYS entry', rgb: RGB_KEYS_ENTRY, note: 'bright orange — open the KEYS keyboard (owner override)' },
    { state: 'system', rgb: RGB_SYS, note: 'orange — arp range · arp on/off · arp latch' },
    { state: 'system — off', rgb: RGB_SYS_DIM, note: 'dim orange — that system toggle is off' },
    { state: 'copy buffer', rgb: RGB_COPY_BUFFER, note: 'turquoise (pulses) — the Paste button while the clipboard holds a clip' },
    { state: 'swing — raising', rgb: RGB_SWING_UP, note: 'purple ramp — Swing+ nudged up (pale → bright by amount)' },
    { state: 'swing — lowering', rgb: RGB_SWING_DOWN, note: 'blue ramp — Swing− nudged down' },
  ];

  const audioRowLabels = { select: 'LANE', arm: 'ARM', length: '1/∞', source: 'N/R', auto: 'AUTO', pick: 'PICK', play: 'PLAY', replace: 'REPL', exit: 'EXIT' };
  // One clip index owns both layers. This metadata only feeds the LED diagram.
  const audioExampleData: ClipPlayerData = {
    clips: { '0': { ...defaultNoteClip(), steps: [{ step: 0, midi: 60, velocity: 0.8, lengthSteps: 1 }] } },
    audio: { '0': { kind: 'audio', loop: true, mediaId: 'guide-example', lengthSteps: 16,
      frames: 96000, sampleRate: 48000, channels: 2, format: 'pcm-f32', takeAt: 1 } },
  };
  const audioExample = (pair: boolean) => paintAudioCapture(emptyFrame(), audioExampleData, {
    pair, index: 0, offset: 0, targets: Array(8).fill(0), blink: true, pick: false, replacing: false,
  });
  const singleAudioFrame = audioExample(false);
  const pairAudioFrame = audioExample(true);
  const audioPads = (pair: boolean) => Array.from({ length: 64 }, (_, i) => {
    const x = i % 8, y = Math.floor(i / 8), action = pair ? pairAudioPad(x, y) : null;
    return { x, y, fill: hex((pair ? pairAudioFrame : singleAudioFrame).leds.get(padNote(x, y))!),
      label: action ? action.action === 'select' && 'lane' in action ? String(action.lane + 1) : audioRowLabels[action.action] : undefined };
  });
  const audioScene = AUDIO_RIGHT_BINDINGS.map((binding, i) => ({
    row: 7 - i, fill: hex(singleAudioFrame.leds.get(SCENE_CCS[i])!), label: binding.legend,
  }));
  // The live painter owns the play-every diagram's current/dim red states.
  const playEveryFrame = computeSingleClipFrame(defaultNoteClip(), { top: {
    view: 'clip', keysActive: false, transportRunning: true, shift: { held: false }, canUndo: false, canRedo: false,
  }, playheadStep: -1, rowOffset: 0, colOffset: 0, followOn: true, velEditing: false, playEveryView: { playEvery: 4 } });
  const playEveryPads = Array.from({ length: 8 }, (_, x) => ({
    x, y: 7, fill: hex(playEveryFrame.leds.get(padNote(x, 7))!), label: String(x + 1),
  }));

  // ── Pad + CC reference tables, split per tab (the raw protocol is shared). ──
  type MapRow = { what: string; addr: string };
  const SINGLE_MAP_GLOBAL: MapRow[] = [
    { what: 'permanent top row (every view)', addr: 'CC 91 = transport (red stopped / green playing) · 92 = GRID · 93 = CLIP · 94 = ARRANGER · 95 = CONTROL (purple; bright = active) · 96 = UNDO · 97 = REDO (orange) · 98 = SHIFT (yellow: dim off / bright held). Without SHIFT these meanings are stable; SHIFT exposes the automation-arm map' },
    { what: 'SHIFT (CC 98)', addr: 'MOMENTARY HOLD — effective only while physically held down (bright yellow); a short tap does nothing (there is no latch). HOLD shift + tap a right-column / top-row function to use its shift meaning. Only COPY and PASTE survive releasing SHIFT; keep SHIFT held for CLIP-DIV and LENGTH targets' },
    { what: 'AUTOMATION ARM (HOLD SHIFT + top row)', addr: 'while SHIFT is HELD, the top row becomes the PER-LANE ARM MAP: press column 1–7 to toggle that lane’s automation record (red pulse = armed · dim red = available); lane 8 = the pad DIRECTLY BELOW SHFT (topmost 8×8 row, rightmost column), lit in the arm map. Works from EVERY view; the press is consumed (no transport/view/undo/launch side-effect). An armed lane’s button red-flashes over its normal colour all the time' },
    { what: 'UNDO / REDO (CC 96 / 97)', addr: 'the same steps as ↶ ↷ on Clip Player: your last edit to its clips (notes / division / swing / length / paste / scale), made here or on the screen. Never someone else’s edit, never a launch or a stop. Cmd-Z on the screen undoes edits made here too. Lit orange when the stack has something; dim otherwise. Under SHIFT these presses are the lane 6/7 arm toggles instead' },
  ];
  const SINGLE_MAP_GRID: MapRow[] = [
    { what: 'GRID — the clip matrix', addr: 'column = channel / lane (1–8 left→right), row = clip slot (top row = slot 1). One tap = launch / stop (when the loop comes round, or at once with NOW on on the screen). DOUBLE-TAP a clip = launch it now. HOLD GRID + a clip = open it in CLIP without launching. Double-tap an empty pad = make a clip and open it. No-shift right column = ROW / scene launch — a SCROLLING window of position-relative buttons over up to 64 scenes (slid by Grid+shift SCR▲/SCR▼)' },
    { what: 'CLIP-DEFAULT PROBABILITY — SHIFT + a clip pad', addr: 'SHIFT + press a clip PAD (with NO armed function) → the 8×8 becomes a 40-level ORANGE bar (top 5 rows; each pad = 2.5%) for that clip’s DEFAULT firing probability. Tap pad k = k×2.5%, pad 40 = 100% (clears the clip default); the page auto-returns on the tap, a bottom-3-row tap cancels. The default is used by EVERY note with no probability of its own (a note’s own prob is used as-is, incl 100% which pins above the default). Opens only on a pad holding a clip; single-unit only. An armed copy/paste/div/len still consumes the tap; a no-shift tap still launches. Also in Clip Player: right-click a clip pad → “note probability”' },
    { what: 'GRID + shift right column', addr: 'top→bottom: COPY · PASTE · CLIP-DIV · SWING+ · SWING− · LENGTH · SCROLL▲ · SCROLL▼ (amber). Copy / Paste / Clip-Div / Length are TAP-TO-ARM (tap → arm → tap a target). COPY/PASTE survive SHIFT release; CLIP-DIV/LENGTH require SHIFT held. Copy + a ROW/scene press grabs the WHOLE SCENE (all 8 lanes) — release SHIFT first so the column shows the ROW ▶ buttons (clip-pad targets work under either shift state); Paste is type-gated (clip→clip + scene→scene apply, the cross-type pastes are no-ops). Swing ± are direct ±2 % nudges on the SELECTED channel. SCROLL ▲▼ slide the scene window (up to 64 scenes; each dims at its limit)' },
    { what: 'SCENE REPEATS — HOLD GRID + HOLD a scene button', addr: 'the 8×8 becomes the orange REPEAT-COUNT view for that scene (no shift — SHIFT+top-row stays the arm map). Tap pad k (row-major from the upper-left) = k repeats (1–63) · pad 64 = INFINITE (default). Pads 1..N stay lit for count N; all 64 lit = infinite. The held button is POSITION-RELATIVE through the scene scroll (button i edits scene offset+i); the press never launches. Release either button = back to the grid. After N passes of the scene’s longest clip (frozen at launch) the next content scene down auto-launches via the normal quantized path' },
  ];
  const SINGLE_MAP_CLIP: MapRow[] = [
    { what: 'PLAY EVERY — SHIFT + double-tap a note', addr: 'Keep SHIFT held and tap the same note twice quickly. The top grid row selects play-every 1–8 loops (red; current value bright). Tap another row to cancel. Once the page is open all eight values remain reachable, even with SHIFT held' },
    { what: 'CLIP — note-editor right column', addr: 'top→bottom: DOUBLE · LENGTH · FOLLOW · KEYS · ROW+ · ROW− · STEP◀ · STEP▶. Shift: ROW± = a full page jump (±8 rows), STEP± = block jump. The FOLLOW row is double-duty: HOLD it (no shift) = the momentary VEL modifier (tap notes → cycle velocity); SHIFT + tap it = the FOLLOW toggle' },
    { what: 'CLIP — note colour = firing probability', addr: 'notes glow by their EFFECTIVE firing probability, not velocity: WHITE = effective 100% (always fires) · PURPLE ramp = a note using its own probability · ORANGE ramp = a note following the clip default (dimmer = less likely). Playback rolls a per-trigger dice-roll; a chord partially fires' },
    { what: 'CLIP + shift — per-note PROB page', addr: 'SHIFT + tap a note → the 8×8 becomes a 40-level PURPLE bar (top 5 rows; each pad = 2.5%), opening at the note’s current probability (its own, else the clip default). Tap pad k = k×2.5%, pad 40 = 100%; the page auto-returns on the tap, a bottom-3-row tap cancels. Sets the note’s OWN probability, used as-is (incl 100% = white, always fires, pinning above a lower clip default). Opens only on a cell holding a note; single-unit only' },
    { what: 'KEYS — scale select (no shift)', addr: 'top→bottom: MAJOR · MINOR · PENTATONIC · DORIAN · PHRYGIAN · MIXOLYDIAN · CHROMATIC · ARP on/off. Selected scale glows bright green. The scale lights the keyboard but does NOT snap live input (pads stay chromatic)' },
    { what: 'KEYS + shift — the arp column', addr: 'top→bottom: DIV+ · DIV− · UP · DOWN · UP-AND-DOWN · RANGE+ · RANGE− · LATCH. Divisions 8x…1/8 (1x default); ranges 1 oct / +1..−1 / +2..−2 (symmetric); up-and-down is an exclusive pendulum' },
    { what: 'KEYS entry / exit', addr: 'enter from CLIP → the KEYS button (right column, bright orange) on the selected clip. In KEYS the bottom row is EXIT · QUEUE-REC (clip record) · OVERDUB · OCT− · OCT+ · PANIC · LENGTH. A view button exits KEYS; EXIT steps back (recording → armed → idle → the views)' },
    { what: 'LENGTH-EDIT page', addr: 'opened from GRID+shift LENGTH or CLIP LENGTH. Bottom row = end BLOCK (1–8 ×16), next two rows = end STEP (1–8, 9–16). Length = (endBlock−1)×16 + endStep, up to 128. EXIT = top scene button' },
  ];
  const SINGLE_MAP_CONTROL: MapRow[] = [
    { what: 'CONTROL — the performance deck', addr: 'RESET (row 1, col 2, steel blue) · MONO row (teal) · MUTE row (orange) · RATE row (rate ramp) — one pad per channel. Right column = per-lane STOP. Re-homed on dark pads: TEMPO− / TEMPO+ / STOP-ALL (top grid row); REC (arranger record) · SONG one row below. AUDIO = column 5, second row from top. Automation arm = SHIFT + the lane’s top-row button (every view)' },
  ];
  const SINGLE_MAP_ARRANGER: MapRow[] = [
    { what: 'ARRANGER', addr: 'inert placeholder (faint grid, dark right column). The arrangement engine exists but has no launchpad UI yet; ARRANGER RECORD (REC) + SONG live in CONTROL for now' },
  ];
  const PAIR_MAP_MATRIX: MapRow[] = [
    { what: 'Unit L top row (CC 91..98)', addr: 'the 8 per-lane MUTE pads (col = lane) — orange = muted on the rack’s mixer (the clip keeps playing), dim = live. On the always-visible matrix unit' },
  ];
  const PAIR_MAP_DECK: MapRow[] = [
    { what: 'deck hold-modifiers (R, row 0)', addr: 'EDIT · COPY · PASTE · P-REV · NOW — hold on R + tap a clip on L. BUF (col 4) = tap to clear the clipboard' },
    { what: 'deck globals (R top row)', addr: 'CC 91 = REC (ARRANGER RECORD arm) · 92 = SONG (SES⇄ARR) · 93 = TEMPO− · 94 = TEMPO+ · 96 = PLAY (transport) · 97 = ALL (stop-all) · 95 = SHIFT (editor ×8)' },
    { what: 'automation arm (pair mode)', addr: 'R deck → AUDIO (column 5, second row from top) → AUTO row (fifth row from top), one pad per lane. This is the same automation arm as the AUTO row on Clip Player’s Audio Recorder tab; independent of audio arm' },
    { what: 'RESET / MONO / MUTE / RATE (R deck)', addr: 'row 1 col 2 = RESET · row 2 = MONO · row 3 = MUTE · row 4 = RATE (per lane) — identical to the single deck (single IS the R brain)' },
  ];
  const PAIR_MAP_EDITOR: MapRow[] = [
    { what: 'editor nav (R top row)', addr: 'CC 91 ▲ · 92 ▼ · 93 ◀ · 94 ▶ (±1; hold SHIFT/CC 95 = ±8) · 96 = VEL (hold + tap) · 97 = SCALE · 98 = FOLLOW' },
    { what: 'editor scene column (top→bottom)', addr: 'EXIT (row 7) · DBL (row 6) · LEN (row 5) · rows 4–2 dark (copy/paste is Grid-only) · OCT+ (row 1) · OCT− (row 0)' },
  ];
  const PAIR_MAP_KEYS: MapRow[] = [
    { what: 'KEYS entry', addr: 'hold note-REC (R deck row 1 col 0) or note-OVERDUB (col 1) + DOUBLE-TAP a clip on L (REC = overdub off · OVERDUB = overdub on; both capture additively)' },
    { what: 'KEYS layout', addr: 'top rows = 16-cell playhead (L 1–8, R 9–16) · 6 keyboard rows continuous across the L|R seam · bottom row (L) = EXIT · QUEUE-REC · OVERDUB · OCT− · OCT+ · PANIC · LEN' },
  ];
  const HW_MAP: MapRow[] = [
    { what: '8×8 pads (programmer mode)', addr: 'note = row*10 + col · 11 = bottom-left · 88 = top-right' },
    { what: 'top row buttons', addr: 'CC 91 · 92 · 93 · 94 · 95 · 96 · 97 · 98 (left → right)' },
    { what: 'right scene column (top→bottom)', addr: 'CC 89 · 79 · 69 · 59 · 49 · 39 · 29 · 19' },
    { what: 'per-LED full RGB', addr: 'F0 00 20 29 02 0D 03  03 <pad> <R> <G> <B>  F7   (0–127)' },
  ];
</script>

{#snippet mapTable(rows: MapRow[])}
  <div class="table-scroll">
    <table class="map">
      <tbody>
        {#each rows as r (r.what)}
          <tr><td class="m-what">{r.what}</td><td class="m-addr"><code>{r.addr}</code></td></tr>
        {/each}
      </tbody>
    </table>
  </div>
{/snippet}

{#snippet swatches3(colors: { state: string; rgb: Rgb; note: string }[])}
  <div class="swatch-grid">
    {#each colors as c (c.state)}
      <div class="swatch-row two">
        <span class="chip" style:background={hex(c.rgb)}></span>
        <span class="s-state">{c.state}</span>
        <span class="s-note">{c.note}</span>
      </div>
    {/each}
  </div>
{/snippet}

{#snippet stateSwatches(colors: { state: string; rgb: Rgb; anim: string; note: string }[])}
  <div class="swatch-grid">
    {#each colors as c (c.state)}
      <div class="swatch-row">
        <span class="chip" style:background={hex(c.rgb)}></span>
        <span class="s-state">{c.state}</span>
        <span class="s-anim">{c.anim}</span>
        <span class="s-note">{c.note}</span>
      </div>
    {/each}
  </div>
{/snippet}

{#snippet lengthEditSection()}
  <h3>LENGTH-EDIT — set an exact clip length</h3>
  <LaunchpadDiagram
    pads={lenPads}
    scene={lenScene}
    callouts={lenCallouts}
    accent={hex(RGB_LEN_END)}
    caption="LENGTH-EDIT page (shown: 3 blocks, end-step 4 → 36 steps). A full-device takeover. Bottom row = end BLOCK (1–8, ×16 steps each); the next two rows = end STEP (1–8, then 9–16). The bright pad is the current end — tap to set. Non-destructive; EXIT (top scene button) returns to where you came from."
  />
  <p class="muted">
    Length = (endBlock−1)×16 + endStep, up to 128. Each clip's length is independent — polymeter is
    the point — and all playing clips re-align to step 1 when the transport starts (or on a RESET).
  </p>
{/snippet}

{#snippet audioWorkflow()}
  <ol class="steps">
    <li><strong>Select the existing clip whose sound you want to capture</strong> without launching it. Pick <strong>1 / ENDLESS</strong>, then press <strong>ARM</strong>. The recorder fixes that same lane and slot at arming; later inspection cannot redirect it.</li>
    <li>Launch that clip and press transport Play if stopped. Arming alone starts neither; it can wait while another clip plays. Capture renders the target’s notes and measures its own loop. <strong>1</strong> ends after one loop; <strong>ENDLESS</strong> finishes on that clip’s loop boundary after another ARM / FINISH press. During a one-loop take that press cancels the unfinished take. Use the status line on Clip Player’s Audio Recorder tab for readiness or refusal details.</li>
    <li>Saving attaches the take and selects <strong>RECORDED on the same clip</strong>. <strong>PLAY TAKE</strong> queues that clip with its take; the source button switches <strong>NOTES / RECORDED</strong>. NOTES drives the voice; RECORDED plays the attached audio instead of generating notes. On screen, RECORDED is the AUDIO TAKE choice on Clip Player’s Edit tab. Automation continues in either source.</li>
    <li><strong>REPLACE TAKE twice</strong> confirms replacement of only that clip’s audio layer. Any other press cancels that confirmation. The old take remains until successful save; notes and automation stay intact. Copy the whole clip first to keep a version with the old take.</li>
  </ol>
  <p><strong>LEDs:</strong> amber flashes while armed; red means recording; alternating red/amber means finishing; purple marks a stopped clip with saved audio. Leaving AUDIO or unplugging the controller does not cancel capture. Finish from the Clip Player screen if needed. Leave the voice’s mixer input cables connected: recorded playback replaces live monitoring through the same MIXMSTRS channel.</p>
  <p>For source selection, monitoring, recovery and saved media, read <a href="/docs/modules/clipplayer#audio">Clip Player audio</a> and <a href="/docs/modules/clipplayer#routing">routing</a>. The hardware issues the same actions as the screen.</p>
{/snippet}

<section class="hero" id="overview">
  <h1>Launchpad Mini Mk3</h1>
  <p class="lede">Connect one device for a switchable performance surface, or two for a live matrix beside a command deck. This guide covers the physical controls, gestures and LEDs of the <strong>launchpad control</strong> module.</p>
  <p>Start with the <a href="/docs/modules/clipplayer#quick-start">Clip Player quick start</a> for sound wiring and clip playback. See that guide for <a href="/docs/modules/clipplayer#notes">note editing</a>, <a href="/docs/modules/clipplayer#audio">audio capture</a>, <a href="/docs/modules/clipplayer#automation">automation</a>, <a href="/docs/modules/clipplayer#scenes">scenes</a> and <a href="/docs/modules/clipplayer#song">arrangement and Print</a>. For Ableton hardware, use the separate <a href="/docs/modules/push2Control">Push 2 guide</a>.</p>
  <div class="rec-vocab">
    <h2>Choose the recording control for the job</h2>
    <dl>
      <dt>CLIP RECORD — notes</dt><dd>KEYS → <strong>QUEUE-REC</strong> captures played notes into the selected note clip.</dd>
      <dt>AUTO — control movement</dt><dd>One device: <strong>HOLD SHIFT</strong> + lane 1–7’s top button; lane 8 uses the pad directly below SHIFT. Two devices: R → AUDIO → AUTO row. AUTO is independent of audio recording. Assignment and playback are explained in <a href="/docs/modules/clipplayer#automation">Clip Player automation</a>.</dd>
      <dt>AUDIO RECORD — sound</dt><dd>CONTROL → <strong>AUDIO</strong> selects a destination and arms mixer-channel capture. Use the Audio tab below for the device layout.</dd>
      <dt>ARRANGER RECORD — launches</dt><dd>Single CONTROL → <strong>REC</strong>, or paired R’s top-left <strong>REC</strong>, captures clip launches for arrangement playback.</dd>
    </dl>
  </div>
</section>

<div class="tabs top-tabs" role="tablist" aria-label="Launchpad configurations">
  {#each TOP_TABS as t (t.id)}
    <button
      type="button"
      role="tab"
      disabled={!ready}
      id={`lp-tab-${t.id}`}
      aria-selected={topTab === t.id}
      aria-controls={topTab === t.id ? `lp-panel-${t.id}` : undefined}
      tabindex={topTab === t.id ? 0 : -1}
      class:active={topTab === t.id}
      onclick={() => (topTab = t.id)}
      onkeydown={(e) => tabKeydown(e, TOP_TABS.map((x) => x.id), topTab, (id) => (topTab = id as TopTab), 'lp-tab')}
    >{t.label}</button>
  {/each}
</div>

{#if topTab === 'single'}
<div class="mode-section" id="lp-panel-single" role="tabpanel" tabindex="0" aria-labelledby="lp-tab-single">
  <h2 class="mode-title">1 Launchpad — one device, four views</h2>
  <p>
    One Launchpad switches between the views below. The lone device is a <strong>four-view surface</strong> —
    <strong>GRID</strong> (launch clips), <strong>CLIP</strong> (edit notes; its KEYS sub-view plays,
    clip-records + arpeggiates), <strong>ARRANGER</strong> (reserved) and <strong>CONTROL</strong> (the
    performance deck) — laid over a <strong>permanent top-row nav bar</strong> with a shared SHIFT arm layer,
    with a one-hand <strong>SHIFT</strong> layer. New to the device? Start with the
    <strong>Walkthrough</strong> tab. Setup + the shared top-row / SHIFT foundation sit in the two
    collapsible panels just below the tabs.
  </p>

  <div class="tabs sub-tabs" role="tablist" aria-label="Single-Launchpad modes">
    {#each SINGLE_TABS as t (t.id)}
      <button
        type="button"
        role="tab"
      disabled={!ready}
        id={`lp1-tab-${t.id}`}
        aria-selected={singleTab === t.id}
        aria-controls={singleTab === t.id ? `lp1-panel-${t.id}` : undefined}
        tabindex={singleTab === t.id ? 0 : -1}
        class:active={singleTab === t.id}
        onclick={() => (singleTab = t.id)}
        onkeydown={(e) => tabKeydown(e, SINGLE_TABS.map((x) => x.id), singleTab, (id) => (singleTab = id as SingleTab), 'lp1-tab')}
      >{t.label}</button>
    {/each}
  </div>

  <!-- Shared foundation — collapsed so the mode tabs stay the first thing you
       see; everything inside applies to EVERY view. -->
  <details class="shared" id="setup">
    <summary>Setup, binding and reconnection</summary>
    <ol class="steps">
      <li>Add <strong>launchpad control</strong> and <strong>clip player</strong>. This controller module has no audio ports; wire sound through Clip Player and your instruments.</li>
      <li>Plug in a <strong>Launchpad Mini Mk3</strong> and press <strong>Connect single</strong> on the Launchpad module face. Grant the browser’s Web MIDI and SysEx request. The first matching MIDI port binds; there is no press-a-pad handshake.</li>
      <li>The rack's own Clip Player, the one the lanes are wired to, is bound automatically. Open the Launchpad module to check <strong>LINK</strong> (hardware connected) and <strong>CLIP</strong> (Clip Player bound). <strong>Bind to clip-player</strong> / <strong>Unbind clip-player</strong> changes that binding; there is no picker for arbitrary players.</li>
      <li>A fresh Connect single gesture starts in <strong>GRID</strong>. Device IDs, deployment and view are saved on this computer; reconnect after reload. The on-screen <strong>GRID / CLIP / ARR / CTRL</strong> segment also changes the hardware view.</li>
    </ol>
    <p>The implemented protocol targets Mini Mk3. Launchpad X and Pro Mk3 have different device IDs; their presence in source constants is not support for those models. A shared controller engine serves one active Push/Launchpad surface at a time; adding another module does not create an independent controller session.</p>
  </details>

  <details class="shared">
    <summary>Shared in every view — the permanent top row, SHIFT, the colour language + the automation ARM layer</summary>
    <h3>The permanent top row — your compass</h3>
    <LaunchpadDiagram
      top={permTop('grid', { running: true, undo: true, redo: true })}
      callouts={permTopGroups}
      accent={hex(RGB_VIEW_ACTIVE)}
      caption="The 8 top-row buttons (CC 91–98) mean the SAME thing in every view. Left→right: transport (red stopped / green playing) · GRID · CLIP · ARRANGER · CONTROL (purple; the active view is bright) · UNDO · REDO (orange) · SHIFT (yellow). The 8×8 below is dark here only to spotlight the row."
    />
    <ul class="tight">
      <li><strong>Transport (CC 91):</strong> start / stop the rack transport (TIMELORDE). Red = stopped,
        green = playing — the only red/green button on the row.</li>
      <li><strong>GRID · CLIP · ARRANGER · CONTROL (CC 92–95):</strong> the four view buttons — dim purple
        when you're not in them, <strong>bright purple</strong> for the one you're in. While
        <strong>KEYS</strong> is open (a sub-view of Clip) the <strong>CLIP</strong> button also lights
        bright; pressing any view button leaves KEYS for that view.</li>
      <li><strong>UNDO / REDO (CC 96 / 97):</strong> the same steps as ↶ ↷ on Clip Player. They
        take back your last edit to its clips (notes, division, swing, length, paste, scale), made here or
        on the screen, never someone else's edit and never a launch or a stop. Cmd-Z (Ctrl-Z on Windows)
        on the screen undoes edits made here too. Orange when there's something on the stack, dim
        when empty.</li>
      <li><strong>SHIFT (CC 98):</strong> the alt-layer key (next). Dim yellow off, bright yellow while
        held. <strong>Momentary hold only</strong> — a short tap does nothing; there is no latch.</li>
      <li><strong>AUTOMATION ARM — HOLD SHIFT + a lane's top button (every view):</strong> while SHIFT is
        <strong>held</strong>, the top row becomes the <strong>per-lane automation arm map</strong>:
        pressing <strong>column 1–7 toggles that lane's clip-automation record</strong> (red pulse =
        armed, dim red = available), and the press is <strong>consumed</strong> — shift+▶ never touches
        the transport, shift+GRID never switches views, shift+UNDO never undoes.
        <strong>Lane 8's top button IS the shift button</strong>, so lane 8 lives on the
        <strong>pad directly below SHFT</strong> (the topmost 8×8 row, rightmost column) — while shift
        is held, tap it to toggle lane 8's arm (it lights in the arm map too). Because this lives on the
        global row, <strong>you can arm or disarm any lane from any screen</strong> — and an ARMED
        lane's top button <strong>red-flashes over its normal colour</strong> all the time, in every
        view, as the always-visible record indicator.</li>
    </ul>

    <h4 id="single-arm">The arm layer in pictures</h4>
    <LaunchpadDiagram
      top={permTop('grid', { running: true, shift: 'held', arms: ARMS_LANE3 })}
      callouts={armMapGroups}
      accent={hex(RGB_RECORDING)}
      caption="SHIFT held — the top row becomes the PER-LANE ARM MAP, in EVERY view: columns 1–7 are lanes 1–7 (red pulse = armed — lane 3 here; dim red = available; the press toggles the arm and is consumed). Column 8 keeps the SHIFT LED — lane 8 lives on the PAD DIRECTLY BELOW SHFT (topmost 8×8 row, rightmost column; dim red = available, red pulse = armed), tapped while shift is held."
    />
    <LaunchpadDiagram
      top={permTop('grid', { running: true, arms: ARMS_LANE3 })}
      callouts={permTopGroups}
      accent={hex(RGB_RECORDING)}
      caption="Shift released — the compass comes back, but ARMED lane 3's button keeps RED-FLASHING, alternating with its base colour (shown on the red phase), in every view, until the lane is disarmed. A RED-FAMILY base (the stopped transport button) alternates with a DIM red instead, so the blink stays legible."
    />

    <h3 id="single-shift">SHIFT and armed actions</h3>
    <p>SHIFT (CC 98) is a <strong>momentary hold</strong>. In Grid, hold it and tap COPY, PASTE, CLIP-DIV or LENGTH to arm that action. Only one action can be armed at a time.</p>
    <ul class="tight">
      <li><strong>COPY / PASTE:</strong> release SHIFT, then tap a clip or scene target. The arm remains active until used, cancelled, timed out (about four seconds), or you leave Grid.</li>
      <li><strong>CLIP-DIV / LENGTH:</strong> keep SHIFT held for the target tap. Releasing SHIFT commits the divider preview or cancels an unused length arm.</li>
      <li>Tap the armed function again to disarm. These temporary edit arms are separate from the lane’s audio and automation recording arms.</li>
    </ul>
    <h4>Navigation palette (permanent top row)</h4>
    {@render swatches3(NAV_COLORS)}
    <h4>Right-column function taxonomy</h4>
    {@render swatches3(TAXONOMY_COLORS)}
  </details>

  {#if singleTab === 'grid'}
  <div id="lp1-panel-grid" role="tabpanel" tabindex="0" aria-labelledby="lp1-tab-grid">
    <h3>GRID Mode — launch clips</h3>
    <LaunchpadDiagram
      top={permTop('grid', { running: true })}
      pads={gridPads}
      scene={gridRowScene}
      callouts={gridCallouts}
      accent={hex(RGB_SCENE)}
      caption="GRID view (no shift). The 8×8 is the clip matrix, TRANSPOSED to match the launch grid on Clip Player’s Play tab: each COLUMN is a channel/lane (1–8 left→right), each ROW is a clip slot (top row = slot 1). Clip states paint in each CHANNEL'S OWN colour: dim = loaded · solid = playing · flashing = queued-launch · flashing RED = queued-stop (red is the one semantic exception). Right column = ROW / scene launch (amber where the scene has clips, dark where empty; the top row flashes green — its scene holds the queued clip)."
    />
    <ul class="tight">
      <li><strong>Every channel's clip states glow in that channel's own colour</strong> (the colour you
        picked in Clip Player, else its default hue) — <strong>dim</strong> = loaded, <strong>solid full
        brightness</strong> = playing, <strong>flashing</strong> = queued-launch. Only
        <strong>queued-stop flashes RED</strong> on every channel, so a pending stop always reads. The pad
        matches Clip Player’s swatch for the same channel.</li>
      <li><strong>Tap a loaded clip</strong> (dim) to <strong>launch</strong> it — it flashes (queued) until
        the next quantize boundary, then turns solid (playing). Tap the playing clip to
        queue a <strong>stop</strong> (flashes red until the boundary).</li>
      <li><strong>Columns are channels, rows are slots</strong> — the same orientation as the
        launch grid on Clip Player’s Play tab, so the pad you see lit is the clip you see on screen.</li>
      <li><strong>Row / scene launch (right column):</strong> a grid <strong>row</strong> is one clip per
        channel — an Ableton-style scene / song section. Scene button <em>N</em> fires <strong>that row's
        slot across every channel that has a clip</strong> and <strong>stops</strong> the channels that
        don't. It flashes green while any channel in that row is queued. The column is a
        <strong>scrolling window</strong> over <strong>up to 64 scenes</strong> (slide it with Grid + shift
        <strong>SCR▲ / SCR▼</strong>; an empty scene is dark and its launch is a no-op).</li>
      <li>Empty pads glow dim red while <strong>ARRANGER RECORD</strong> is armed.</li>
    </ul>

    <h4 id="single-select">Launch versus inspect</h4>
    <p><strong>Tap</strong> a clip to launch or stop it when the loop comes round. If NOW is on on the screen, it happens at once. <strong>Tap it twice quickly</strong> to launch it now, whatever NOW says. If the clip was playing, it plays on. <strong>HOLD GRID + tap a clip</strong> selects and opens it without changing playback. Note clips open CLIP, including those with attached audio; their recording and source controls stay in CONTROL → AUDIO. Legacy standalone audio clips open AUDIO. On an empty pad, HOLD GRID + tap, or two quick taps, makes a note clip and opens it.</p>
    <p>The selected note clip is the target for CLIP, KEYS and Swing ±. <a href="/docs/modules/clipplayer#session">Clip Player Session</a> explains lane, clip and queue behavior. A clip with saved audio keeps the same launch/stop gestures and has a purple loaded-state LED. Choose NOTES in AUDIO to hear note edits; they do not change the saved take. Whole-clip copy/paste carries notes, automation and attached audio together.</p>

    <h4>GRID + shift — the function palette (home of copy/paste)</h4>
    <LaunchpadDiagram
      top={permTop('grid', { running: true, shift: 'held' })}
      pads={gridPads}
      scene={gridShiftScene}
      callouts={gridCallouts}
      accent={hex(RGB_PATTERN_ARMED)}
      caption="GRID + shift (SHIFT HELD, bright yellow). The right column becomes the function palette, top→bottom: COPY · PASTE · CLIP-DIV · SWING+ · SWING− · LENGTH · SCR▲ · SCR▼. Green = pattern, blue = timing, yellow = length, amber = scene-scroll. PASTE shows turquoise here because the clipboard holds a clip. While shift is held, the TOP ROW is the per-lane automation ARM MAP (dim red = available — none armed here)."
    />
    <p class="muted">
      That shift-state top row is the <strong>automation ARM MAP</strong> —
      <a href="#single-arm">see the arm layer in pictures ↑</a> (in the shared foundation above).
    </p>
    <ul class="tight">
      <li><strong>COPY</strong> (green): arm, then tap a loaded clip → snapshot that CLIP to the clipboard,
        OR tap a <strong>ROW / scene-launch</strong> button → snapshot the WHOLE SCENE (all 8 channels at
        that slot). <em>For a scene target, release SHIFT first so the column shows the ROW ▶
        buttons again — while shift is held, that column is still this function palette (clip-pad targets
        work under either shift state).</em> The clipboard is <strong>typed</strong>: a clip buffer pulses
        turquoise, a scene buffer pulses amber. Re-tap COPY while loaded to clear it. (Copy is a snapshot —
        edit after copying? re-copy.)</li>
      <li><strong>PASTE</strong> (green; only arms when the clipboard holds something): arm, then tap a
        <strong>clip pad</strong> to drop a clip buffer there, or a <strong>ROW / scene-launch</strong>
        button (again with SHIFT released) to full-REPLACE that whole scene from a scene
        buffer. The paste is
        <strong>type-gated</strong> — clip→clip and scene→scene apply; clip→scene and scene→clip are no-ops
        (nothing is written). A scene paste is a single undo step. Copy/paste carries each clip's
        <strong>recorded automation</strong> with it (the envelope belongs to the clip): the destination's
        old automation is replaced — or cleared when the source clip had none.
        <em>This Grid palette is the ONLY copy/paste on the Launchpad — clips and scenes, right here; the
        note editor deliberately has none. (PASTE-REV, the time-reversed clip paste, is a pair-deck hold —
        see 2 Launchpads; it pastes the automation time-reversed to match.)</em></li>
      <li><strong>CLIP-DIV</strong> (blue): the per-clip divider. Arm, then <strong>tap a clip
        repeatedly</strong> to cycle its own clock division (1/8 · 1/4 · 1/2 · 1 · 2x · 4x). While you
        cycle, the target clip pad itself pulses in time with the chosen division. It writes once when you
        disarm, applied at the clip's next loop start. A clip's own div overrides its channel's
        CONTROL-mode RATE.</li>
      <li><strong>SWING+ / SWING−</strong> (blue): direct ±2 % nudges (one per press) to the
        <strong>selected channel's</strong> swing — odd steps slide late for a shuffle. The buttons ramp
        <span style:color={hex(RGB_SWING_UP)}>purple</span> while you raise and
        <span style:color={hex(RGB_SWING_DOWN)}>blue</span> while you lower, and both
        <strong>flash green</strong> on the nudge that returns swing to dead-centre (straight).</li>
      <li><strong>LENGTH</strong> (yellow): arm, tap a loaded clip → its length page opens (a full-device
        takeover, detailed below; EXIT returns to Grid).</li>
      <li><strong>SCR▲ / SCR▼</strong> (amber): slide the scene-launch window UP (toward scene 1) / DOWN
        (up to 64 scenes; DOWN lazily reveals one empty scene past your deepest clip; each button dims at
        its scroll limit). Direct — no arming.</li>
    </ul>

    <h4 id="single-scene-repeats">Scene repeats — HOLD GRID + HOLD a scene button</h4>
    <p>
      Scenes <strong>loop forever by default</strong> (repeats = infinite). To make a scene play
      <strong>N times and then auto-launch the next scene down</strong> (skipping empty rows; the last
      content scene keeps looping), set its repeat count with a <strong>3-button, two-hands
      gesture</strong>: <strong>HOLD the GRID button</strong> (permanent top row) <strong>+ HOLD one of
      the 8 scene-launch buttons</strong>. The scene press under GRID-hold <strong>selects only — it
      never launches</strong>.
    </p>
    <LaunchpadDiagram
      top={permTop('grid', { running: true })}
      pads={repeatPads}
      scene={repeatScene}
      accent={hex(RGB_SCENE)}
      caption="REPEAT-COUNT view while HOLDING GRID + HOLDING the top scene button — shown: 16 repeats, so pads 1–16 (the top two rows) glow system orange, counted row-major from the upper-left. ALL 64 pads lit = INFINITE (the default). The held scene button stays bright amber. Releasing either held button returns to the normal grid."
    />
    <ul class="tight">
      <li>While both buttons are held, <strong>tap pad k</strong> (1-indexed row-major: upper-left = 1,
        second in the top row = 2, …) to set <strong>k repeats</strong> (1–63);
        <strong>pad 64</strong> (bottom-right) sets it back to <strong>INFINITE</strong>. The bar
        updates live as you tap, and always shows pads 1..N lit for count N.</li>
      <li><strong>Scroll-aware:</strong> the held scene button is <strong>position-relative</strong>
        through the scene window — with the column scrolled (SCR▲/▼), button <em>i</em> edits scene
        <em>offset + i</em>, the same scene it would launch.</li>
      <li>Counts are saved with the scene and travel with whole-scene copy/paste. See <a href="/docs/modules/clipplayer#scenes">scene timing, auto-advance and manual overrides</a> for how repeats behave.</li>
      <li>No collision with the automation arm: that gesture is <strong>SHIFT</strong> + a top-row
        button — this one is a GRID hold <strong>without</strong> shift.</li>
    </ul>

    <h4 id="single-clip-prob">Clip-default probability — SHIFT + a clip pad</h4>
    <p>
      Every note has a firing probability, always: until you set a note's own, it <strong>uses the clip's
      probability</strong>. Give a WHOLE clip a <strong>default firing probability</strong> — the chance every
      note that has no probability of its own rolls each time it plays. <strong>HOLD SHIFT and press a clip
      pad</strong> (one that already holds a clip, with <em>no</em> function armed) → the 8×8 becomes a
      <strong>40-level ORANGE bar</strong> over the top 5 rows (the orange echoes the clip-default note
      colour). <strong>Tap pad <em>k</em></strong> = <em>k</em> × 2.5%; <strong>pad 40 = 100%</strong> (every
      note fires). The page auto-returns to the grid on that tap; a dark-row tap cancels.
    </p>
    <LaunchpadDiagram
      top={permTop('grid', { running: true })}
      pads={clipProbPads}
      accent={hex(RGB_PROB_ORANGE)}
      caption="CLIP-DEFAULT PROBABILITY page (shown: 50% → pads 1–20 lit ORANGE over the top 5 rows). SHIFT + a Grid clip pad opens it; the next pad tap writes the clip’s default and returns. The default is used by every note that has not had its own probability set — in the note editor those notes render orange (∝ the default), a note using its own probability renders purple, and any effective 100% is white."
    />
    <ul class="tight">
      <li><strong>Precedence:</strong> once a note has its OWN probability it uses THAT value in all cases; a
        note that has none <strong>follows the clip default</strong>; with neither it always fires. So the
        default colours only the notes with no probability of their own (they turn <strong>orange</strong> in
        the editor); notes using their own probability stay <strong>purple</strong> (white at effective 100%).</li>
      <li><strong>It gates playback, and a note pins over it:</strong> a clip default of 0% silences every note
        that follows it — but a note set to <strong>100% fires 100%</strong> (white) and thereby sits ABOVE a
        lower clip default, and a note set to <strong>50% fires 50%</strong> even under a 100% clip. A note's
        own probability is used as-is, including exactly 100% (no delete, no special-casing). Setting the
        <em>clip</em> default to <strong>100% clears the clip default</strong> (every note then fires unless it
        has its own lower value; old clips stay byte-identical).</li>
      <li>Under shift an <strong>armed</strong> copy / paste / clip-div / length still consumes the clip-pad
        tap (unchanged); a <strong>no-shift</strong> tap still launches. Empty pads don't open the page
        (there's no clip to carry a default). <em>Single-unit only</em> — in Clip Player, right-click a clip
        pad → <strong>note probability</strong>.</li>
      <li><strong>The top-right clip pad (physical x=7, y=7) is claimed by the lane-8 arm</strong> from every view, so a
        SHIFT-tap there arms lane 8 rather than opening that clip's default-probability page. Set that clip's
        default in Clip Player instead: <strong>right-click the clip pad → note probability</strong>.</li>
    </ul>

    {@render lengthEditSection()}
    <h4>Clip-state colours (in the channel's own colour)</h4>
    {@render stateSwatches(SINGLE_GRID_COLORS)}
    <h4>Reference</h4>
    {@render mapTable([...SINGLE_MAP_GLOBAL, ...SINGLE_MAP_GRID])}
  </div>
  {:else if singleTab === 'clip'}
  <div id="lp1-panel-clip" role="tabpanel" tabindex="0" aria-labelledby="lp1-tab-clip">
    <h3>CLIP Mode — the note editor</h3>
    <p>
      CLIP edits the <strong>selected clip</strong> (HOLD GRID + tap one in Grid, or press the
      <strong>CLIP</strong> top-row button to open the current selection). X = step (an 8-step window =
      half a 16-step block), Y = pitch (in-key rows, bottom = lowest). The right column is CLIP's own
      controls. <em>There is no copy/paste here — that lives on the Grid page.</em>
    </p>
    <LaunchpadDiagram
      top={permTop('clip', { running: true })}
      pads={editorPads}
      scene={clipRightScene}
      callouts={editCallouts}
      accent={hex(RGB_PATTERN_ARMED)}
      caption="CLIP view (no shift), FOLLOW on. The amber column is the playhead. NOTE COLOUR = firing PROBABILITY: white = a 100% note (always fires) · purple = a per-note chance · orange = a note on the clip default (dimmer = less likely). A yellow-boosted note sits under the playhead; faint dots mark root-pitch rows. Right column, top→bottom: DOUBLE · LENGTH · FOLLOW · KEYS · ROW+ · ROW− · STEP◀ · STEP▶."
    />
    <ul class="tight">
      <li><strong>Tap</strong> a pad to toggle a note; <strong>hold a note + tap another in its row</strong>
        to tie a held span.</li>
      <li><strong>Notes glow by firing PROBABILITY</strong> (not velocity): <strong>white</strong> = always
        fires (the default), a <strong>purple</strong> ramp = a per-note chance, an <strong>orange</strong>
        ramp = a note taking the clip default — dimmer means a lower dice-roll chance. Set a per-note chance
        with <strong>SHIFT + tap a note</strong> (the PROB page, below); set a whole-clip default on the Grid
        (<strong>SHIFT + a clip pad</strong>). Velocity is still editable — it just no longer colours the
        pad.</li>
      <li><strong>DOUBLE</strong> (green) duplicates the pattern into the back half and doubles the length
        (cap 128). <strong>LENGTH</strong> (green in this view) opens the length page.</li>
      <li><strong>FOLLOW</strong> (green → bright green while following) auto-scrolls the window with the
        playhead; a manual step scroll freezes it. <em>Its scene-row is a DOUBLE-DUTY button now:</em>
        <strong>HOLD it (no shift) = the momentary VEL modifier</strong> (below), and <strong>SHIFT + tap it
        = the FOLLOW toggle</strong> (resume / freeze). A plain no-shift tap does nothing on its own — it is
        purely the VEL hold.</li>
      <li><strong>KEYS</strong> (bright orange) drops the device into the KEYS keyboard for this clip
        (below).</li>
      <li><strong>ROW+ / ROW−</strong> (green) scroll the pitch window ±1 row; <strong>STEP◀ /
        STEP▶</strong> (blue) scroll the 8-step window ±1 step.</li>
    </ul>

    <h4 id="single-note-prob">Per-note probability — SHIFT + tap a note (the PROB page)</h4>
    <p>
      Give a note its <strong>own firing probability</strong> so it only sounds some of the time (until you
      do, it uses the clip's probability): <strong>HOLD SHIFT and tap a note</strong> → the 8×8 turns into a
      <strong>40-level purple bar</strong> over the <strong>top 5 rows</strong> (each pad = 2.5%; the same
      layout as the Grid's repeat-count and clip-default pages). The bar opens at the note's <em>current</em>
      probability — its own if set, otherwise the clip default. <strong>Tap pad <em>k</em></strong> (row-major
      from the upper-left) to set <em>k</em> × 2.5%; <strong>pad 40 = 100%</strong>. The page auto-returns to
      the editor on that one tap; a tap in the dark bottom rows cancels without changing anything.
    </p>
    <LaunchpadDiagram
      top={permTop('clip', { running: true })}
      pads={noteProbPads}
      scene={clipRightScene}
      accent={hex(RGB_PROB)}
      caption="PER-NOTE PROBABILITY page (shown: 60% → pads 1–24 lit purple over the top 5 rows; the bottom 3 rows stay dark). Tap pad k = k × 2.5%; pad 40 = 100%. Setting a value gives the note its OWN probability (used as-is, incl 100% = always fires, white — which pins it above a lower clip default). The right column + top row still show underneath."
    />
    <ul class="tight">
      <li>The bar always lights pads <strong>1..N</strong> for the note's level N (all 40 = 100%). Setting a
        note to <strong>100%</strong> gives it its own 100% — it turns <strong>white</strong> and always
        fires, sitting <strong>above</strong> a lower clip default; a sub-100% value stays
        <strong>purple</strong>. A note you've never touched follows the clip (orange when the clip default is
        below 100%).</li>
      <li><strong>Playback rolls the dice once per step:</strong> the note fires when a per-trigger random
        draw beats its effective probability (a chord partially fires). A note's own probability is used as-is
        — it is independent of the clip default. The arranger PRINT bakes the realized hits — the printed take
        equals what actually sounded.</li>
      <li>You can also set it in Clip Player: <strong>right-click a note cell → Probability</strong> (100%
        default … 2.5%). <em>The PROB page is single-unit only</em> — in two-Launchpad mode set per-note
        probability in Clip Player (the pair note editor has no PROB page).</li>
      <li><strong>The top-right cell (physical x=7, y=7) is claimed by the lane-8 arm</strong> from every view, so a
        SHIFT-tap there arms lane 8 rather than opening that note's PROB page. Open <em>that</em> note's
        probability in Clip Player instead: <strong>right-click the note cell → Probability</strong>.</li>
    </ul>

    <h4 id="single-play-every">Play every N loops — SHIFT + double-tap a note</h4>
    <p>Keep SHIFT held and tap the same note twice quickly. The first tap opens probability; the second opens <strong>PLAY EVERY</strong>. The top grid row becomes eight red choices. Pick <strong>1–8</strong> from left to right; 1 means every loop. A tap in another row cancels. Once this selector is open, every value is available even while SHIFT stays held.</p>
    <LaunchpadDiagram top={permTop('clip', { running: true })} pads={playEveryPads} scene={clipRightScene} accent={hex(RGB_PLAY_EVERY_RED)} caption="PLAY EVERY: the top grid row chooses loops 1–8, shown with 4 selected. Only the current value is bright. All other grid rows cancel without editing." />
    <p>The note editor adds a red tint for play-every values above 1; higher values are dimmer. Probability and play-every tints blend when both apply. The pair editor displays the same state but has no probability or play-every selector. For the playback rules and other note properties, see <a href="/docs/modules/clipplayer#notes">Clip Player notes</a>.</p>

    <h4>CLIP + shift — big jumps (and the PROB page)</h4>
    <LaunchpadDiagram
      top={permTop('clip', { running: true, shift: 'held' })}
      pads={editorPads}
      scene={clipShiftScene}
      callouts={editCallouts}
      accent={hex(RGB_TIMING_ARMED)}
      caption="CLIP + shift (HELD). ROW± brighten (they jump a full page — 8 rows) and STEP± brighten (they jump a full block). SHIFT + tapping a NOTE opens the per-note PROB page (above); SHIFT + tapping the FOLLOW row toggles FOLLOW. The notes keep their probability colours. The TOP ROW is the automation ARM MAP while shift is held (dim red = available)."
    />
    <ul class="tight">
      <li><strong>Big jumps:</strong> under shift <strong>ROW±</strong> jump the pitch window a full page
        (8 rows — the pair editor's OC± buttons are the true-octave jump) and <strong>STEP±</strong> jump a
        full 8-step block.</li>
      <li><strong>SHIFT + tap a note</strong> opens the per-note PROB page (above); <strong>SHIFT + tap the
        FOLLOW row</strong> toggles FOLLOW. (Shift no longer cycles velocity — that moved to the VEL hold.)</li>
      <li>The clip's <strong>scale</strong> is set in KEYS (there's no separate scale button here).</li>
    </ul>

    <h4>Velocity — HOLD the VEL modifier (the FOLLOW row)</h4>
    <LaunchpadDiagram
      top={permTop('clip', { running: true })}
      pads={clipVelWashPads}
      scene={clipRightScene}
      callouts={editCallouts}
      accent={hex(RGB_VEL_WASH)}
      caption="VELOCITY-cycle: HOLD the FOLLOW-row button (no shift) as a momentary VEL modifier — empty cells wash faint purple — then tap notes to cycle their velocity. (This replaced the old SHIFT-8×8 velocity mode, which freed SHIFT+tap for the PROB page; it mirrors the pair editor's dedicated VEL button.)"
    />
    <ul class="tight">
      <li><strong>Velocity:</strong> <strong>hold the FOLLOW-row button</strong> (a momentary VEL modifier —
        no shift) and tap a note to <strong>cycle its velocity</strong>. The faint purple wash marks the
        mode. Releasing the row ends it — and, being momentary, it never toggles FOLLOW (that is
        <strong>SHIFT + the same row</strong>).</li>
      <li>The Mini Mk3 uses a fixed note-entry velocity. Hold VEL to cycle velocity after entry; pad colour represents probability and play-every, not velocity.</li>
    </ul>

    <h3 id="single-keys">KEYS — play, CLIP-RECORD notes + arpeggiate</h3>
    <p>
      <strong>KEYS</strong> turns the device into a playable <strong>isomorphic keyboard</strong>
      (LinnStrument-style, chromatic fourths) routed live to the selected clip's channel, <em>and</em> the
      <strong>CLIP RECORD</strong> surface for notes, <em>and</em> an <strong>arpeggiator</strong>. Enter
      it from <strong>CLIP → KEYS</strong> (bright orange, right column). Entering KEYS launches the selected note clip immediately; the keyboard is live, and recording is idle until you tap QUEUE-REC.
    </p>
    <LaunchpadDiagram
      top={permTop('clip', { running: true, keys: true })}
      pads={keysSinglePads}
      scene={keysScaleScene}
      callouts={keysSingleCallouts}
      accent={hex(RGB_PATTERN_ARMED)}
      caption="KEYS (no shift) — scale select. The permanent nav row is on top (CLIP lit — KEYS is a Clip sub-view). Middle 6 rows = the keyboard (root cyan, in-scale green, out-of-scale dim, pressed white). Grid top row = the whole clip's playhead in 8 cells. Bottom row = EXIT · QUEUE-REC · OVERDUB · OCT− · OCT+ · PANIC · LEN. RIGHT COLUMN = scale select, top→bottom: MAJOR (selected, bright green) · MINOR · PENTATONIC · DORIAN · PHRYGIAN · MIXOLYDIAN · CHROMATIC · ARP on/off (dim orange = off)."
    />
    <ul class="tight">
      <li><strong>Scale select (right column):</strong> tap a scale to set the clip's scale — the selected
        one glows bright green. The scale <em>lights</em> the keyboard (root cyan, in-scale green) but does
        <strong>not</strong> snap what you play — the pads stay fully chromatic.</li>
      <li><strong>CLIP RECORD:</strong> QUEUE-REC arms and starts transport if needed. Capture begins on the first played note while transport runs, or the next loop wrap, whichever comes first. Recording <strong>adds notes</strong>; OVERDUB off does not erase untouched steps. Toggle OVERDUB from on to off during capture to finish at the next wrap, or press EXIT to stop immediately and stay in KEYS. QUEUE-REC cannot arm while ARRANGER RECORD or arrangement playback is active.</li>
      <li><strong>Note duration:</strong> onsets follow the capture grid; releases preserve the time you held each key, including fractions of a step, up to the clip’s end. Captured durations override the global GATE duty. See <a href="/docs/modules/clipplayer#notes">note lengths and screen ties</a>.</li>
      <li><strong>OCT− / OCT+</strong> shift the whole keyboard an octave; <strong>PANIC</strong> kills
        every sounding note; <strong>LEN</strong> opens the length page (EXIT returns straight to
        KEYS).</li>
      <li><strong>Getting out:</strong> <strong>EXIT</strong> while recording stops the take (you stay in
        KEYS); EXIT again returns to the views. A <strong>view button</strong> also leaves KEYS at any
        time.</li>
      <li><strong>ARP on/off</strong> (bottom of the right column, orange) turns the arpeggiator on — then
        hold SHIFT for its controls (next).</li>
    </ul>
    <h4>KEYS + shift — the arpeggiator</h4>
    <LaunchpadDiagram
      top={permTop('clip', { running: true, keys: true, shift: 'held' })}
      pads={keysSinglePads}
      scene={keysArpScene}
      callouts={keysSingleCallouts}
      accent={hex(RGB_TIMING)}
      caption="KEYS + shift (SHIFT held, bright yellow) — the arp control column, top→bottom: DIV+ · DIV− (blue) · UP · DOWN · UP-AND-DOWN (green; UP selected, bright) · RANGE+ · RANGE− (orange) · LATCH (dim orange = off). The keyboard + playhead stay live; the notes you hold feed the arp. As everywhere, the top row is the automation ARM MAP while shift is active."
    />
    <ul class="tight">
      <li><strong>Turn it on</strong> (ARP button, no-shift) and hold a chord — the arp sequences your held
        notes through the SAME channel output as the keyboard, at the transport's tempo (tempo-matched but
        free-running: it isn't phase-locked to the clock and keeps stepping while the transport is
        stopped).</li>
      <li><strong>DIV+ / DIV−</strong> set the rate: <strong>8x · 4x · 2x · 1x</strong> (default)
        <strong>· 1/2 · 1/4 · 1/8</strong> of the clock. DIV+ is faster.</li>
      <li><strong>UP · DOWN · UP-AND-DOWN</strong> set the direction (the selected one glows bright green).
        Up-and-down is an exclusive pendulum — each extreme is played once (C-E-G-E-C…), so 2–3 note
        chords don't stutter.</li>
      <li><strong>RANGE+ / RANGE−</strong> widen the octave span: <strong>1 oct</strong> (default)
        <strong>· +1..−1 · +2..−2</strong> (symmetric around the held notes).</li>
      <li><strong>LATCH</strong> (orange): hold the note set after you release the keys. A fresh press
        after a full release replaces the set; pressing while a key is still down adds to it. Switching views keeps a latched arp running; explicit KEYS EXIT or PANIC stops it.</li>
      <li>ARP is a single-device live performance function. Its generated notes are not written by QUEUE-REC; record its sound with AUDIO if you need a take.</li>
    </ul>

    {@render lengthEditSection()}
    <h4>Editor colours</h4>
    {@render swatches3(EDITOR_COLORS)}
    <h4>KEYS colours</h4>
    {@render swatches3(KEYS_COLORS)}
    <h4>Reference</h4>
    {@render mapTable([...SINGLE_MAP_GLOBAL, ...SINGLE_MAP_CLIP])}
  </div>
  {:else if singleTab === 'arranger'}
  <div id="lp1-panel-arranger" role="tabpanel" tabindex="0" aria-labelledby="lp1-tab-arranger">
    <h3>ARRANGER Mode — reserved</h3>
    <p class="tbd-banner">
      <strong>Reserved.</strong> The arrangement <em>engine</em> (ARRANGER RECORD — record + replay your live
      clip launches as a song) already exists, but this view has no launchpad UI yet: it's a lit-but-inert
      placeholder. Everything below works <em>today</em> from Control Mode and Clip Player’s screen.
    </p>
    <LaunchpadDiagram
      top={permTop('arranger')}
      pads={arrangerPads}
      accent={hex(RGB_VIEW_ACTIVE)}
      caption="ARRANGER view is an inert placeholder for now: a faint dim 8×8 and a dark right column, with the ARRANGER nav button lit bright purple. No pad or scene handlers are wired to it yet."
    />
    <h4>Where ARRANGER RECORD actually lives</h4>
    <ul class="tight">
      <li><strong>On this Launchpad:</strong> <strong>Control Mode</strong> hosts the two arranger
        controls — <strong>REC</strong> (the ARRANGER RECORD arm, first pad on the second grid row; it
        pulses red while recording) and <strong>SONG</strong> (SESSION ⇄ ARRANGEMENT playback) right
        beside it. Flip to the <em>Control Mode</em> tab for the full picture.</li>
      <li><strong>On screen:</strong> the <strong>●</strong> in Clip Player’s header, on every tab. Its
        Arrange tab has REPLACE / OVERDUB, the PLAYS FROM switch (SESSION / ARRANGEMENT) and the
        full-window <strong>FULL EDITOR ⤢</strong>.</li>
      <li><strong>With two Launchpads:</strong> the pair deck's top-left <strong>REC</strong> button
        (CC 91) — see the <em>2 Launchpads → Deck</em> tab.</li>
    </ul>
    <p class="muted">
      Remember the split: ARRANGER RECORD captures <strong>launches</strong> (which clips fire, when).
      Recording <strong>into</strong> a clip — notes or knob moves — is <strong>CLIP RECORD</strong>
      (KEYS QUEUE-REC · the per-lane automation arm — SHIFT+top-row / Clip Player’s per-lane ◉).
    </p>
    <h4>Reference</h4>
    {@render mapTable([...SINGLE_MAP_GLOBAL, ...SINGLE_MAP_ARRANGER])}
  </div>
  {:else if singleTab === 'control'}
  <div id="lp1-panel-control" role="tabpanel" tabindex="0" aria-labelledby="lp1-tab-control">
    <h3>CONTROL Mode — the performance deck</h3>
    <LaunchpadDiagram
      top={permTop('control', { running: true })}
      pads={controlPads}
      scene={controlScene}
      callouts={controlCallouts}
      accent={hex(RGB_RESET)}
      caption="CONTROL view. RESET (row 1 col 2, steel blue) · MONO row (teal) · MUTE row (orange when muted) · RATE row (a cool→warm ramp; shown all-default '1') — one pad per channel. Right column = per-lane STOP (bright red = that channel is audible). Re-homed onto the dark top grid rows: TEMPO− · TEMPO+ · STOP-ALL, and REC · SONG one row below. (Automation arm is SHIFT + a lane's top-row button — every view.) AUDIO is column 5, second row from the top."
    />
    <ul class="tight">
      <li><strong>RESET (RST, steel blue):</strong> snap every playing channel back to step 1 at one shared
        instant. Same field as Clip Player’s RST button and the reset gate. Reset ≠ stop: clips keep playing,
        just re-aligned.</li>
      <li><strong>MONO row (teal):</strong> toggle a channel between MONO (one note per column) and POLY.
        <strong>MUTE row (orange):</strong> the same MUTE as the channel’s button on the rack’s mixer. Its
        clip keeps playing, but you don’t hear it. A send set to PRE still carries it, so a reverb can ring
        on. (Per-lane STOP is different: it stops the clip.)</li>
      <li><strong>RATE row:</strong> tap to cycle a channel's clock division up through <strong>1/8 · 1/4 ·
        1/2 · 1 · 2x · 4x</strong> (wrapping; green = the default '1'). A clip's own Grid-shift CLIP-DIV
        overrides this per clip.</li>
      <li><strong>Per-lane STOP (right column):</strong> stop one channel (bright red = audible now).</li>
      <li><strong>TEMPO− / TEMPO+ / STOP-ALL</strong> (top grid row): nudge the rack tempo ±2 bpm; queue a
        stop on every channel.</li>
      <li><strong>REC + SONG = ARRANGER RECORD:</strong> <strong>REC</strong> arms ARRANGER RECORD (it
        records your live clip <em>launches</em> — not notes, not knobs; the pad pulses red while
        recording), and <strong>SONG</strong> flips SESSION ⇄ ARRANGEMENT to replay the recorded song.
        Same synced state as the <strong>●</strong> in Clip Player’s header and PLAYS FROM on its Arrange tab.</li>
      <li><strong>AUDIO:</strong> column {AUDIO_ENTRY.x + 1}, row {8 - AUDIO_ENTRY.y} from the top. Opens target selection and audio capture; see the Audio tab.</li>
      <li><strong>AUTO:</strong> hold SHIFT + lane 1–7’s top button; lane 8 uses the pad directly below SHIFT. This toggles the same lane arm as the AUTO row on Clip Player’s Audio Recorder tab. See <a href="/docs/modules/clipplayer#automation">assignment, capture timing and clearing automation</a>.</li>
    </ul>
    <h4>Control-mode colours</h4>
    {@render swatches3(SINGLE_CONTROL_COLORS)}
    <h4>Reference</h4>
    {@render mapTable([...SINGLE_MAP_GLOBAL, ...SINGLE_MAP_CONTROL])}
  </div>
  {:else if singleTab === 'audio'}
  <div id="lp1-panel-audio" role="tabpanel" tabindex="0" aria-labelledby="lp1-tab-audio">
    <h3>Single-device AUDIO — select, record, replay</h3>
    <p>Press CONTROL, then <strong>AUDIO</strong> at column {AUDIO_ENTRY.x + 1}, row {8 - AUDIO_ENTRY.y} from the top. Select the same clip you use in Grid or Clip; recording adds a take alongside its notes and automation. Inspecting a legacy standalone audio clip also opens this page.</p>
    <LaunchpadDiagram top={permTop('control')} pads={audioPads(false)} scene={audioScene} accent={hex(AUDIO_COLOR)} caption="AUDIO target grid. Columns = lanes 1–8; rows = an eight-slot bank, top to bottom. White flashes on the inspected clip (lane 1, slot 1 here). These grid taps select without launching; its take stays in this same slot. Right-column labels come directly from the implemented audio map." />
    <p><strong>BANK UP / DOWN</strong> moves eight slots at a time through all 64 destinations. <strong>EXIT AUDIO</strong> returns to Grid; a view button can also leave. The permanent top buttons and SHIFT automation-arm map retain their functions. Release SHIFT before selecting the top-right target, because SHIFT + that pad arms lane 8.</p>
    {@render audioWorkflow()}
    {@render mapTable(AUDIO_RIGHT_BINDINGS.map((b, i) => ({ what: b.legend, addr: `Right column, ${i + 1} from top · CC ${SCENE_CCS[i]}` })))}
  </div>
  {:else if singleTab === 'walkthrough'}
  <div id="lp1-panel-walkthrough" role="tabpanel" tabindex="0" aria-labelledby="lp1-tab-walkthrough">
    <h3>A short single-device session</h3>
    <p>Build the sound path using the <a href="/docs/modules/clipplayer#quick-start">Clip Player quick start</a>, then connect the Launchpad as described above.</p>
    <ol class="steps">
      <li><strong>Make notes:</strong> HOLD GRID + an empty pad. Tap the note grid to add or remove notes; hold one and tap another in the same row for a longer note. Press transport Play.</li>
      <li><strong>Play the keyboard:</strong> CLIP → KEYS. This launches the selected clip. Play the middle six rows; tap QUEUE-REC to capture additively. EXIT stops capture first, then exits when idle.</li>
      <li><strong>Make a variation:</strong> return to Grid. HOLD SHIFT + COPY, release SHIFT, tap the source. HOLD SHIFT + PASTE, release SHIFT, tap a destination. HOLD GRID + that destination to edit while the previous clip keeps playing.</li>
      <li><strong>Perform scenes:</strong> press the Grid right column. Set scene repeats by <strong>HOLD GRID + HOLD the scene button</strong>, then tap a count. Use SHIFT + SCR▲ / SCR▼ to move the scene window.</li>
      <li><strong>Capture sound:</strong> CONTROL → AUDIO; select your playing clip, choose 1 / ENDLESS and ARM. Saving attaches the take to that clip and selects RECORDED (AUDIO TAKE on screen). Use NOTES / RECORDED to switch what the same clip plays.</li>
      <li><strong>Capture controls:</strong> follow <a href="/docs/modules/clipplayer#automation">Assign to automation lane</a>, play its note clip, then HOLD SHIFT + the lane’s top button to arm AUTO. Disarm the same way.</li>
      <li><strong>Capture the performance:</strong> use CONTROL → REC, perform launches in Grid, then CONTROL → REC to finish. SONG switches arrangement playback. Read <a href="/docs/modules/clipplayer#song">arrangement versus Print</a> before replacing or printing a take.</li>
    </ol>
    <p>UNDO / REDO on the permanent row takes back edits to this Clip Player’s clips, made here or on the screen. Launches and stops are not edits, so undo leaves them alone. The pair has no undo buttons: use Cmd-Z (Ctrl-Z on Windows) on the screen.</p>
  </div>
  {/if}
</div>
{:else}
<div class="mode-section pair" id="lp-panel-pair" role="tabpanel" tabindex="0" aria-labelledby="lp-tab-pair">
  <h2 class="mode-title">2 Launchpads — matrix + command deck</h2>
  <p>
    With a pair, the <strong>LEFT</strong> unit is <strong>permanently the 8×8 clip matrix</strong> — it
    never flips away, so your performance surface is always visible — and the <strong>RIGHT</strong> unit is
    the <strong>command deck</strong>, which becomes the <strong>note editor</strong> or the
    <strong>length page</strong> while you edit. <strong>KEYS</strong> takes over both units. Every deck
    function is a held or tapped button on R acting on clips you tap on L.
  </p>

  <h3>Setup — pairing</h3>
  <ol class="steps">
    <li>Add a <strong>launchpad control</strong> and a <strong>clip player</strong> to the canvas.</li>
    <li>Click <strong>Pair Launchpads</strong> (grants Web-MIDI/sysex on first click).
      <strong>Both units flood with colour</strong> — one green, one blue.</li>
    <li><strong>Press any pad on the unit you want as LEFT</strong> (the matrix). The other becomes RIGHT.
      Pairing auto-binds the rack's own clip player.</li>
    <li>Two identical units are told apart automatically by port order — if L/R come out swapped, just
      <strong>Re-pair</strong> and press the other unit.</li>
  </ol>

  <div class="tabs sub-tabs" role="tablist" aria-label="Two-Launchpad surfaces">
    {#each PAIR_TABS as t (t.id)}
      <button
        type="button"
        role="tab"
      disabled={!ready}
        id={`lp2-tab-${t.id}`}
        aria-selected={pairTab === t.id}
        aria-controls={pairTab === t.id ? `lp2-panel-${t.id}` : undefined}
        tabindex={pairTab === t.id ? 0 : -1}
        class:active={pairTab === t.id}
        onclick={() => (pairTab = t.id)}
        onkeydown={(e) => tabKeydown(e, PAIR_TABS.map((x) => x.id), pairTab, (id) => (pairTab = id as PairTab), 'lp2-tab')}
      >{t.label}</button>
    {/each}
  </div>

  {#if pairTab === 'matrix'}
  <div id="lp2-panel-matrix" role="tabpanel" tabindex="0" aria-labelledby="lp2-tab-matrix">
    <h3>Unit L — the clip matrix (always live)</h3>
    <LaunchpadDiagram
      top={matrixMuteTop}
      pads={matrixPads}
      scene={matrixScene}
      callouts={matrixMuteCallouts}
      accent={hex(RGB_MUTE_ON)}
      caption="PAIR · UNIT L. Rows = the 8 instrument lanes (top→bottom, lane 1 is the top row; this is rotated relative to the launch grid on Clip Player’s Play tab), columns = the 8 clip slots. Tap a clip to launch it / stop its lane (next quantize boundary; tap twice quickly, or hold NOW on R — a Deck hold, see the Deck tab — to fire instantly). Right column = scene launch (amber). TOP ROW = the 8 per-lane MUTE pads (numbered 1–8; orange = muted, dim = live)."
    />
    <ul class="tight">
      <li><strong>Tap a loaded clip</strong> (dim blue) to <strong>launch</strong> — flashing green =
        queued for the boundary, solid green = playing. Tap the playing clip to queue a
        <strong>stop</strong> (flashes red). <strong>Tap a clip twice quickly</strong> to launch it now;
        a clip that was playing plays on.</li>
      <li>Pad <code>(slot, lane)</code> is clip <code>lane*64 + slot</code> (a fixed stride-64 flat clip
        key, independent of the 8 visible slots); <strong>lane 1 = the TOP physical row</strong>, matching
        the card.</li>
      <li><strong>Scene launch (right column):</strong> scene button <em>N</em> fires <strong>slot N in
        every lane that has a clip</strong> and <strong>stops</strong> the lanes that don't — a one-press
        section switch. Same quantize rules; hold <strong>NOW</strong> on R (a Deck hold — see the
        <em>Deck</em> tab) to fire instantly.</li>
      <li>Empty pads glow <strong>dim red</strong> while <strong>ARRANGER RECORD</strong> is armed — armed
        from the Deck's <strong>REC</strong> button (CC 91; see the <em>Deck</em> tab).</li>
      <li><strong>TOP ROW = per-lane MUTE:</strong> tap CC <em>N</em> to mute lane <em>N</em> or hear it again,
        right on the always-visible matrix. It is the MUTE of that channel on the rack’s mixer. The clip
        keeps playing; orange = muted, dim = live. The R deck's per-lane STOP is different: it stops the clip.</li>
      <li>The matrix <strong>stays live while you edit</strong> — editing happens on Unit R.</li>
    </ul>
    <h4>Clip-state colours</h4>
    {@render stateSwatches(SESSION_COLORS)}
    <h4>Reference</h4>
    {@render mapTable(PAIR_MAP_MATRIX)}
  </div>
  {:else if pairTab === 'deck'}
  <div id="lp2-panel-deck" role="tabpanel" tabindex="0" aria-labelledby="lp2-tab-deck">
    <h3>Unit R — the command deck</h3>
    <LaunchpadDiagram
      pads={deckPads}
      top={pairDeckTop}
      scene={deckScene}
      callouts={deckCallouts}
      caption="PAIR · UNIT R (session deck). Row 0 = function pads: EDIT (orange), COPY/PASTE/P-REV (green), BUF (dark until you copy), DBL + NOW (purple), LEN (yellow). Row 1 = KEYS-entry holds K● / KO + RST (steel blue). Rows 2/3/4 = per-lane MONO (teal) / MUTE (orange) / RATE (rate ramp). Right column = per-lane STOP. Top row: REC (arranger record) · SONG · T− · T+ · PLAY · ALL."
    />
    <ul class="tight">
      <li><strong>EDIT (hold) + tap a clip on L</strong> → open its note editor on R (an empty pad gets a
        fresh clip). The tap doesn't launch.</li>
      <li><strong>COPY / PASTE / PASTE-REV (hold) + tap a clip on L</strong> → copy / paste /
        paste-reversed. Copy takes a <strong>snapshot</strong>; the <strong>BUF</strong> pad pulses
        turquoise while the clipboard holds a clip — <strong>tap BUF to clear it</strong>. These act on the
        <em>matrix</em> (the grid) — the note editor has no copy/paste of its own.</li>
      <li><strong>DOUBLE</strong> duplicates the pattern + doubles the length (cap 128).
        <strong>LENGTH</strong> opens the three-row length page on R. <strong>NOW (hold)</strong> makes
        launches ignore quantize.</li>
      <li><strong>Per-lane STOP (right column):</strong> row <em>N</em> stops lane <em>N</em> (bright red =
        audible now). <strong>PLAY (CC 96)</strong> toggles the transport; <strong>ALL (CC 97)</strong>
        queues a stop on every lane.</li>
      <li><strong>K● / KO (row 1):</strong> the KEYS-entry holds — see the <em>Keys</em> tab.</li>
    </ul>
    <h4>Performance controls on the R deck</h4>
    <ul class="tight">
      <li><strong>RST (row 1, col 2):</strong> snap every playing lane back to step 1 — a shared re-sync
        (the RESET button on Clip Player’s Setup tab, and its reset gate input).</li>
      <li><strong>MONO row (row 2):</strong> per-lane MONO ⇄ POLY (teal = mono).</li>
      <li><strong>MUTE row (row 3):</strong> the MUTE of that lane’s channel on the rack’s mixer (orange =
        muted). Unit L's top row does the same.</li>
      <li><strong>RATE row (row 4):</strong> tap to cycle a lane's clock division 1/8…4x (colour ramps with
        the rate; green = the default ‘1’).</li>
      <li><strong>T− / T+ (CC 93 / 94):</strong> nudge the transport tempo ±2 bpm per tap.</li>
    </ul>

    <h4>ARRANGER RECORD — record a song</h4>
    <p class="muted">
      ARRANGER RECORD captures your <strong>live clip-launch performance</strong> — which clips you fire,
      in which lanes, exactly when — and plays it back as a song. It records <em>launches</em>, not notes
      or knob moves (that's CLIP RECORD), so the clips stay fully editable. Identical to the
      <strong>●</strong> in Clip Player’s header and <strong>PLAYS FROM</strong> on its Arrange tab (both write the same synced state).
    </p>
    <ol class="steps">
      <li>Be in <strong>SESSION</strong> (SONG / CC 92 dim white) with the <strong>transport
        running</strong> (PLAY / CC 96) so song-time advances.</li>
      <li>Press <strong>REC</strong> (CC 91, top-left of the R deck) — it pulses red. In the default
        <strong>REPLACE</strong> mode arming clears the previous take and restarts at bar 1; choose
        OVERDUB on Clip Player’s Arrange tab for overdub-merge.</li>
      <li><strong>Perform on L</strong> — every launch/stop/scene is captured exactly when it applies
        (quantized launches on the boundary; NOW launches instantly).</li>
      <li>Press <strong>REC</strong> again to disarm. Press <strong>SONG</strong> (CC 92) to switch to
        <strong>ARRANGEMENT</strong> (bright white) — playback runs your recorded launches from the top,
        looping. <strong>SONG</strong> again returns to live SESSION play.</li>
    </ol>
    <h4>Deck-function colours</h4>
    {@render swatches3(DECK_COLORS)}
    <h4>Reference</h4>
    {@render mapTable(PAIR_MAP_DECK)}
  </div>
  {:else if pairTab === 'editor'}
  <div id="lp2-panel-editor" role="tabpanel" tabindex="0" aria-labelledby="lp2-tab-editor">
    <h3>Unit R — the note editor</h3>
    <LaunchpadDiagram
      pads={editorPads}
      top={pairEditTopFollowing}
      scene={pairEditScene}
      callouts={editCallouts}
      caption="PAIR · UNIT R flips here while editing, FOLLOW ON. X = step (an 8-step window = half a 16-step block), Y = pitch (in-key, bottom = lowest). The amber column is the playhead. NOTE COLOUR = firing PROBABILITY (white = 100% · purple = a per-note chance · orange = the clip default) — the same source-aware channel as single mode. FOL (CC 98) is green while the window auto-scrolls with the playhead. Right column, top→bottom: EXIT · DBL · LEN · (three dark rows) · OC+ · OC−. Unit L keeps the live matrix the whole time."
    />
    <LaunchpadDiagram
      pads={editorPads}
      top={pairEditTopFrozen}
      scene={pairEditScene}
      callouts={editCallouts}
      accent={hex(RGB_FUNC_ON)}
      caption="PAIR · UNIT R editor, FOLLOW FROZEN. FOL (CC 98) turns violet: the window stays put while the playhead runs on. Any manual ◀/▶ scroll freezes automatically; tap FOL to resume following."
    />
    <ul class="tight">
      <li><strong>Get in:</strong> hold <strong>EDIT</strong> on R + tap a clip on L.
        <strong>Get out:</strong> <strong>EXIT</strong> (top scene button on R).</li>
      <li><strong>Tap</strong> a pad to toggle a note; <strong>hold a note + tap another in its
        row</strong> to tie a held span.</li>
      <li><strong>▲ ▼</strong> scroll pitch ±1 row; <strong>◀ ▶</strong> scroll the step window ±1 step.
        <strong>Hold SHIFT</strong> (CC 95) → both jump a full screen (±8).</li>
      <li><strong>VEL</strong> (CC 96, hold + tap a note) cycles its velocity;
        <strong>SCALE</strong> (CC 97) cycles the clip scale.</li>
      <li><strong>Note colour = firing probability</strong> (white 100% · purple per-note · orange clip
        default), the same as single mode. The pair note editor has <strong>no PROB page</strong> — set a
        per-note or clip-default probability from <strong>Clip Player</strong> (right-click a note cell →
        note probability, or a clip pad → note probability) or on a single-unit Launchpad.</li>
      <li><strong>FOLLOW (CC 98):</strong> green = the window auto-scrolls with the playhead; violet =
        frozen on the page you chose. A manual ◀/▶ scroll freezes; <strong>tap FOL to resume
        following</strong>.</li>
      <li><strong>Scene column (top→bottom):</strong> <strong>EXIT</strong> on the top button (row 7), then
        <strong>DBL</strong> (row 6) doubles the clip and <strong>LEN</strong> (row 5) opens the length
        page. The bottom two buttons, <strong>OC+ / OC−</strong> (rows 1 / 0), jump the pitch
        <em>window</em> up / down a whole octave — they scroll the view, they don't transpose the notes.
        The three rows between are dark and inert: <em>copy/paste is a Grid-page feature and deliberately
        does not exist in the note editor</em> (in pair mode, use the deck's hold-COPY / PASTE on matrix
        clips).</li>
    </ul>
    {@render lengthEditSection()}
    <h4>Editor colours</h4>
    {@render swatches3(EDITOR_COLORS)}
    <h4>Reference</h4>
    {@render mapTable(PAIR_MAP_EDITOR)}
  </div>
  {:else if pairTab === 'audio'}
  <div id="lp2-panel-audio" role="tabpanel" tabindex="0" aria-labelledby="lp2-tab-audio">
    <h3>Paired AUDIO — record from R while L stays live</h3>
    <p>On R’s normal deck, press AUDIO at column {AUDIO_ENTRY.x + 1}, row {8 - AUDIO_ENTRY.y} from the top. R changes to the layout below; L keeps its clip matrix.</p>
    <LaunchpadDiagram top={pairDeckTop} pads={audioPads(true)} scene={deckScene} accent={hex(AUDIO_COLOR)} caption="Unit R AUDIO. Top five grid rows: select lane; audio ARM / FINISH; 1 / ENDLESS; NOTES / RECORDED (N/R); AUTO arm. Each column controls the numbered lane. Two rows are reserved. Bottom row: PICK, PLAY, REPLACE, then EXIT at the right. The normal top-row globals and right-column lane stops remain available." />
    <ol class="steps">
      <li>Press <strong>PICK</strong> (bottom-left on R), then your existing clip’s pad on L. That next pad selects it without launching; later L taps launch normally. Recording attaches audio to this same clip. Press PICK again to cancel before choosing.</li>
      <li>Use the desired lane’s <strong>ARM</strong>, <strong>1/∞</strong> and <strong>N/R</strong> pads on R. N/R switches NOTES / RECORDED for that lane’s selected clip. Lanes run left to right on R, even though they run top to bottom on L.</li>
      <li><strong>PLAY / REPLACE</strong> act on the selected clip’s attached take. L shows slots 1–8; choose a slot beyond that bank on Clip Player’s Edit tab (‹ and › step through every slot of the lane, Shift-click moves eight at a time), then use that lane on R.</li>
      <li><strong>AUTO</strong> (fifth grid row from top) toggles per-lane automation arm. Red = armed. It is separate from the AUDIO arm row. <strong>EXIT</strong> restores the ordinary R deck without stopping capture. R’s right-column stops keep their original order: lane 1 at the bottom through lane 8 at the top.</li>
    </ol>
    {@render audioWorkflow()}
  </div>
  {:else if pairTab === 'keys'}
  <div id="lp2-panel-keys" role="tabpanel" tabindex="0" aria-labelledby="lp2-tab-keys">
    <h3 id="pair-keys">KEYS — play + CLIP-RECORD notes across both units</h3>
    <p class="muted">
      <strong>KEYS</strong> turns the <strong>pair</strong> into one wide playable <strong>isomorphic
      keyboard</strong> (LinnStrument-style, chromatic fourths) routed live to a clip's track, <em>and</em>
      the <strong>CLIP RECORD</strong> surface for notes. Both units flip to KEYS together (the matrix is
      hidden until you EXIT) and the keyboard is <strong>continuous across the L|R seam</strong> — a chord
      shape crossing the two units is the same shape.
    </p>
    <div class="diagram-pair">
      <LaunchpadDiagram
        pads={keysLPads}
        callouts={keysPairLCallouts}
        accent={hex(RGB_QREC_REC)}
        caption="PAIR · KEYS, UNIT L. Top row = playhead cells 1–8 (of 16). Middle 6 rows = the keyboard's left half (root cyan, in-scale green, out-of-scale dim, pressed white). Bottom row = controls: EXIT (red), QUEUE-REC (yellow → red), OVERDUB (purple), O− / O+ (octave), PNC (panic), LEN (yellow)."
      />
      <LaunchpadDiagram
        pads={keysRPads}
        callouts={keysPairRCallouts}
        caption="PAIR · KEYS, UNIT R. The keyboard continues (columns 9–16) so shapes cross the seam unbroken; the top row shows playhead cells 9–16. R's bottom row is dark — the controls live on unit L."
      />
    </div>
    <h4>Getting in — a two-step safety gesture</h4>
    <ol class="steps">
      <li><strong>Hold K●</strong> (note-REC — enter with overdub OFF) or <strong>KO</strong>
        (note-OVERDUB — enter with overdub ON) on the RIGHT deck (the row just above
        EDIT/COPY). While held, taps on the LEFT matrix <strong>don't launch</strong>.</li>
      <li><strong>Double-tap a clip on the LEFT</strong> (two quick taps of the same pad) → both units flip
        to <strong>KEYS</strong> for that clip (an empty pad makes a fresh clip). The clip starts
        <strong>playing</strong>, the keyboard is <strong>live</strong>, and CLIP RECORD is
        <strong>idle</strong> until you press QUEUE-REC.</li>
    </ol>
    <h4>CLIP RECORD — record a loop of notes</h4>
    <ul class="tight">
      <li><strong>QUEUE-REC</strong> (bottom row, L) arms and starts transport if stopped. Capture punches in on the first played note while running or the next wrap, whichever comes first. Re-tap while armed to cancel; EXIT stops an active recording. Arming is blocked during ARRANGER RECORD or arrangement playback.</li>
      <li><strong>Both recording modes add notes.</strong> OVERDUB off does not clear untouched steps. While recording, turn OVERDUB from on to off to finish at the loop boundary. Otherwise capture continues until stopped.</li>
      <li><strong>Note duration:</strong> both units capture how long you hold each key independently of onset snapping, including fractions of a step, up to the clip’s end. These captured durations override GATE; use the note editor’s hold-and-tap gesture to replace a duration with a tied span. See <a href="/docs/modules/clipplayer#notes">note lengths</a>.</li>
      <li><strong>LEN</strong> opens the length page on R (EXIT returns straight to KEYS while L keeps the
        live keyboard), so you can resize the loop without leaving — the length-page layout is in the
        <em>Note Editor</em> tab.</li>
      <li><strong>O− / O+ (octave, unit L bottom row):</strong> shift the whole keyboard down / up an
        octave. <strong>PNC (panic):</strong> kill every sounding note instantly (stays in KEYS).</li>
      <li>Mini Mk3 entry uses a fixed velocity; edit it with the note editor’s VEL hold. Pair KEYS has no scale-select or arpeggiator column. Set the scale in the pair note editor before entering KEYS.</li>
    </ul>
    <h4>Getting out</h4>
    <ul class="tight">
      <li><strong>EXIT while recording</strong> = stop recording, <strong>stay in KEYS</strong> (the clip
        keeps playing). <strong>EXIT while armed</strong> = cancel the arm. <strong>EXIT while idle</strong>
        = back to the session (L = matrix, R = deck).</li>
    </ul>
    <h4>KEYS colours</h4>
    {@render swatches3(KEYS_COLORS)}
    <h4>Reference</h4>
    {@render mapTable(PAIR_MAP_KEYS)}
  </div>
  {/if}
</div>
{/if}

<h2>Hardware protocol — implemented Mini Mk3 adapter</h2>
{@render mapTable(HW_MAP)}

<style>
  .hero { margin-bottom: 1.25rem; }
  .diagram-pair { display: flex; flex-wrap: wrap; gap: 1.25rem; align-items: flex-start; }
  /* The two KEYS unit diagrams sit SIDE-BY-SIDE like the physical pair. Without
     a basis, each figure's preferred width is its (long) caption's max-content,
     which forced a wrap — the units stacked even on a wide screen. */
  .diagram-pair > :global(.lp-diagram) { flex: 1 1 360px; min-width: 300px; max-width: 520px; }
  .lede { color: var(--muted, #9aa0b2); line-height: 1.5; max-width: 62ch; }
  .muted { color: var(--muted, #9aa0b2); font-size: 0.9rem; max-width: 70ch; }
  h2 { margin-top: 1.8rem; }
  h3 { margin-top: 1.4rem; }
  h4 { margin-top: 1.1rem; }
  /* ── The record-vocabulary explainer box. ── */
  .rec-vocab {
    margin-top: 1rem;
    padding: 0.7rem 1rem;
    border: 1px solid var(--doc-border-dim, #2a2d36);
    border-left: 3px solid #d33;
    border-radius: 8px;
    max-width: 74ch;
  }
  .rec-vocab h2 { margin: 0 0 0.4rem; font-size: 1rem; letter-spacing: 0.02em; }
  .rec-vocab dl { margin: 0; }
  .rec-vocab dt { font-weight: 700; margin-top: 0.4rem; }
  .rec-vocab dd { margin: 0.15rem 0 0; color: var(--muted, #9aa0b2); line-height: 1.5; }
  /* ── Tabs (role=tablist/tab/tabpanel; local state only). ── */
  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin: 1.2rem 0 0;
    border-bottom: 1px solid var(--doc-border-dim, #2a2d36);
    padding-bottom: 0;
  }
  .tabs button {
    appearance: none;
    background: transparent;
    color: var(--muted, #9aa0b2);
    border: 1px solid transparent;
    border-bottom: none;
    border-radius: 8px 8px 0 0;
    padding: 0.45rem 0.9rem;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  .tabs button:hover { color: inherit; }
  .tabs button.active {
    color: inherit;
    border-color: var(--doc-border-dim, #2a2d36);
    border-bottom: 2px solid #16d6d6;
    margin-bottom: -1px;
  }
  .tabs button:focus-visible { outline: 2px solid #16d6d6; outline-offset: -2px; }
  .top-tabs button { font-size: 1.05rem; }
  .top-tabs button.active { border-bottom-color: #16d6d6; }
  .sub-tabs { margin-top: 1rem; }
  /* Shared-foundation collapsibles directly under the sub-tab strip: collapsed
     by default so the mode panels are the first full content a reader sees;
     everything inside applies to EVERY view. */
  details.shared {
    margin: 0.8rem 0;
    border: 1px solid var(--doc-border-dim, #2a2d36);
    border-radius: 8px;
    padding: 0.4rem 0.9rem;
    max-width: 74ch;
  }
  details.shared > summary { cursor: pointer; font-weight: 600; color: var(--muted, #9aa0b2); }
  details.shared > summary:hover { color: inherit; }
  details.shared[open] > summary { color: inherit; margin-bottom: 0.4rem; }
  .sub-tabs button { font-size: 0.9rem; padding: 0.35rem 0.75rem; }
  .sub-tabs button.active { border-bottom-color: #b06be0; }
  .tbd-banner {
    border: 1px dashed var(--doc-border-dim, #6a4a12);
    border-radius: 8px;
    padding: 0.6rem 0.9rem;
    max-width: 70ch;
    color: var(--muted, #9aa0b2);
  }
  /* The two mode panels read as clearly separated "chapters": a left rule in the
     section's own hue. */
  .mode-section {
    margin-top: 1rem;
    padding-left: 14px;
    border-left: 2px solid #0a5c5c;
  }
  .mode-section.pair { border-left-color: #274a72; }
  .mode-title {
    font-size: 1.4rem;
    letter-spacing: 0.02em;
  }
  ol.steps { line-height: 1.6; max-width: 70ch; }
  ol.steps li { margin-bottom: 0.3rem; }
  ul.tight { line-height: 1.5; max-width: 70ch; margin-top: 0.4rem; }
  ul.tight li { margin-bottom: 0.2rem; }
  .swatch-grid { display: flex; flex-direction: column; gap: 4px; margin: 0.5rem 0 1rem; }
  .swatch-row { display: grid; grid-template-columns: 24px 200px 110px 1fr; align-items: center; gap: 10px; font-size: 0.85rem; }
  .swatch-row.two { grid-template-columns: 24px 200px 1fr; }
  .chip { width: 22px; height: 22px; border-radius: 5px; border: 1px solid #2b2e38; display: inline-block; flex: none; }
  .s-state { font-weight: 600; }
  .s-anim { color: var(--muted, #9aa0b2); font-style: italic; }
  .s-note { color: var(--muted, #9aa0b2); }
  /* Narrow screens: the rigid 4-column swatch grid overflows (measured +47px at
     420px wide) — stack the text under the chip+state row instead. */
  @media (max-width: 640px) {
    .swatch-row,
    .swatch-row.two {
      grid-template-columns: 24px minmax(0, 1fr);
    }
    .swatch-row .s-anim,
    .swatch-row .s-note {
      grid-column: 2;
    }
  }
  /* Reference tables scroll inside their own container instead of widening the
     page (the m-what column is nowrap by design). */
  .table-scroll { overflow-x: auto; max-width: 100%; }
  table.map { border-collapse: collapse; margin: 0.5rem 0 1.5rem; width: 100%; }
  table.map td { padding: 5px 10px; border-bottom: 1px solid #2a2d36; vertical-align: top; }
  .m-what { font-weight: 600; white-space: nowrap; }
  .m-addr code { font-size: 0.8rem; color: var(--muted, #cfd3df); }
</style>

<script lang="ts">
  // ClipplayerLaunchPanel — the clip player's SESSION view: the 8×8 launch grid.
  //
  // COLUMNS ARE THE 8 INSTRUMENT LANES, ROWS ARE THE 8 CLIP SLOTS (the scenes),
  // which is the transposed-Launchpad / Ableton-Session convention the card and
  // the hardware already use. The flat storage key is `clipIndex(slot, lane)`.
  //
  // ⚠ WHY A PF-14 PANEL AND NOT A ROW OF CELLS. `kria` is the precedent, stated
  // in its own face: the grid IS the module, everything a player plays lives in
  // `node.data`, and the only two controls the PARAM system knows about here are
  // global playback settings. A launcher whose faceplate paints seven knobs and
  // no pads is not a launcher.
  //
  // ⚠ IT IS THE FIRST BAND OF A TABBED FACE, NOT A `face.hero`, AND THAT IS THE
  // OWNER'S 2026-09-04 P0. A hero is promoted OUT of its band and painted above
  // every tab panel, so a hero grid cannot be hidden — and the whole instruction
  // was "when we double click on a grid cell … we do not see the grid". This
  // panel is therefore an ordinary rank-8 panel on the `session` page, which is
  // the face's FIRST page and so its default tab: what a freshly opened
  // faceplate paints is unchanged. See the def's face block.
  //
  // ⚠ THE PAD GEOMETRY IS PIXEL-FROZEN, AND IT IS NOT A STYLE CHOICE. 28×28 with
  // a 3 px gap, and the scene column is `position: absolute` OUTSIDE the row's
  // flex, exactly as the card has it — so adding or removing a scene control can
  // never shift a pad and the VRT baseline stays deterministic. The card's own
  // comment records that this was learned the hard way.
  //
  // ⚠ NO `control-<paramId>` TESTID ANYWHERE (shell-cells panel rule 1): every
  // affordance here writes `node.data`, not a ParamDef.

  import { patch } from '$lib/graph/store';
  import { nodeVersion, nodesStructuralVersion } from '$lib/graph/node-versions.svelte';
  import { readVideoPlaying } from '$lib/audio/modules/clip-video';
  import { videoCellView, videoLookWatchIds } from '$lib/graph/video-looks-store';
  import type { ModuleNode } from '$lib/graph/types';
  import {
    CLIP_LANES,
    CLIP_SLOTS,
    laneOf,
    readClip,
    slotOf,
    type ClipPlayerData,
  } from '$lib/audio/modules/clip-types';
  import {
    clipplayerLaneViews,
    clipplayerPadViews,
    clipplayerSceneViews,
    type ClipplayerMenuAt,
  } from './clipplayer-face-model';
  import {
    ensureClipplayerClip,
    launchClipplayerPad,
    launchClipplayerScene,
    setClipplayerAudioTarget,
    stopAllClipplayerLanes,
    toggleClipplayerLaneMute,
    stopClipplayerLane,
  } from './clipplayer-face-actions';
  import {
    clipplayerNowSticky,
    clipplayerInspectClip,
    clipplayerSelectedClip,
    clipplayerSetNowSticky,
  } from './clipplayer-face-selection.svelte';
  import { requestFaceTab } from '$lib/ui/workflow/face-tab-request.svelte';
  import ClipplayerClipMenu from './ClipplayerClipMenu.svelte';
  import ClipplayerVideoMenu from './ClipplayerVideoMenu.svelte';
  import { launchClipplayerVideoLook, saveClipplayerVideoLook } from './clipplayer-video-actions';
  import './_clipplayer-face.css';

  interface Props {
    nodeId: string;
  }
  let { nodeId }: Props = $props();

  /** ⚠ THE VERSION IS CARRIED IN THE RESULT (the ModuleShell `liveCell`
   *  pattern). `patch.nodes[id]` is a stable SyncedStore proxy, so a `$derived`
   *  that bumps on `nodeVersion(id)` and returns it BARE is `===` to its
   *  previous value and the whole grid freezes at first render — the
   *  proxy-identity trap this repo has shipped more than once. */
  let live = $derived.by(() => ({
    v: nodeVersion(nodeId),
    d: (patch.nodes[nodeId] as ModuleNode | undefined)?.data as ClipPlayerData | undefined,
  }));

  let pads = $derived(clipplayerPadViews(live.d));
  let lanes = $derived(clipplayerLaneViews(live.d));
  /** Each scene's repeat count, for the small badge on its launch button. The
   *  count is SET on the Arrange tab (the scene chain); here you only see it. */
  let scenes = $derived(clipplayerSceneViews(live.d));
  /** Pads indexed by `[slot][lane]` for the row-major render. */
  let rows = $derived(
    Array.from({ length: CLIP_SLOTS }, (_, slot) =>
      Array.from({ length: CLIP_LANES }, (_, lane) => pads[lane * CLIP_SLOTS + slot]!),
    ),
  );

  let menu = $state<ClipplayerMenuAt | null>(null);

  // ── THE VIDEO COLUMN (purple, far right): one VIDEO CLIP per scene row. ──
  //
  // A video clip holds a LOOK — how every module in the purple video area was
  // set when it was saved. Launching the scene brings its look on with the
  // music; clicking the purple cell brings on the look alone.
  //
  // ⚠ THREE THINGS CAN CHANGE WHAT A CELL PAINTS, AND THE CLIP PLAYER'S OWN
  // VERSION IS ONLY THE FIRST. The orange "changed since it was saved" dot
  // compares the look that is ON against the live modules it names (and the
  // controllers whose mappings it records), so it has to re-derive when one
  // of THOSE changes; the red "!" says a module
  // the look names is gone, so it has to re-derive when the set of modules
  // changes. Reading those versions here is what makes the dot appear while a
  // knob in the video area is still being turned. Only the look that is on is
  // compared (see `videoCellView`), so a knob drag costs one compare, not eight.
  let videoCells = $derived.by(() => {
    void live.v;
    void nodesStructuralVersion();
    const on = readVideoPlaying(live.d);
    if (on !== null) for (const id of videoLookWatchIds(nodeId, on)) void nodeVersion(id);
    return Array.from({ length: CLIP_SLOTS }, (_, slot) => videoCellView(nodeId, slot));
  });

  /** The video cell the line under the grid is describing, or null when it is
   *  describing a pad. View-local: it is only "what did I click last". */
  let videoSel = $state<number | null>(null);
  let videoMenu = $state<{ x: number; y: number; slot: number } | null>(null);

  /** What the line under the grid says about a video cell. */
  function videoHolds(slot: number): string {
    const c = videoCells[slot];
    if (!c || c.state === 'empty') return 'empty · double-click to save the video area here';
    const parts = [`look · ${c.modules} ${c.modules === 1 ? 'module' : 'modules'}`];
    if (c.missing > 0) parts.push(`${c.missing} missing`);
    if (c.state === 'queued') parts.push('comes on at the bar line');
    else if (c.changed) parts.push('changed since it was saved');
    else if (c.state === 'active') parts.push('on');
    return parts.join(' · ');
  }
  function videoCellTitle(slot: number): string {
    const c = videoCells[slot];
    if (!c || c.state === 'empty') {
      return `Scene ${slot + 1} has no video clip. Double-click: save how the video area is set right now · Right-click: paste a copied one`;
    }
    return `Scene ${slot + 1} video clip (${videoHolds(slot)}). Click: bring this look on · Right-click: save video state, copy, paste, clear`;
  }

  /** CLICK = bring this look on (at the bar line; NOW or shift = right away).
   *  On an empty cell a click only selects it: there is nothing to launch, and
   *  making a clip is the double-click, exactly as on a pad. */
  function onVideoClick(slot: number, ev: MouseEvent) {
    videoSel = slot;
    launchClipplayerVideoLook(nodeId, slot, ev.shiftKey || nowSticky);
  }
  /**
   * DOUBLE-CLICK ON AN EMPTY CELL = make the video clip, filled with how the
   * video area is set right now, and STAY ON THIS TAB.
   *
   * ⚠ NO `requestFaceTab` HERE, AND THAT IS THE WHOLE DIFFERENCE FROM A PAD.
   * The owner's words: "it initializes and fills in, but we do not see the
   * usual note grid, it just turns the video clip on but leaves us on the clip
   * view". A look has no notes to edit; its editor IS the video area.
   *
   * On a cell that already holds a look the two clicks have already launched
   * it, so there is nothing more to do — and overwriting a saved look on a
   * double-click would be a costly slip of the hand.
   */
  function onVideoDblClick(slot: number) {
    videoSel = slot;
    if (videoCells[slot]?.state !== 'empty') return;
    saveClipplayerVideoLook(nodeId, slot);
  }
  function openVideoMenu(e: MouseEvent, slot: number) {
    e.preventDefault();
    e.stopPropagation(); // don't also open the node's "Module actions" menu
    videoSel = slot;
    videoMenu = { x: e.clientX, y: e.clientY, slot };
  }

  /** THE SELECTED CLIP, for the one line under the grid that names it and says
   *  what it holds. Clicking a pad selects it; the line is how you see which
   *  clip EDIT opens without the two dropdowns that used to repeat the click. */
  let selected = $derived.by(() => {
    const index = clipplayerSelectedClip(nodeId);
    const pad = pads.find((p) => p.index === index);
    const lane = laneOf(index);
    const slot = slotOf(index);
    const holds = !pad || (!pad.hasClip && !pad.hasAudio)
      ? 'empty'
      : pad.hasAudio
        ? readClip(live.d, index)?.kind === 'audio'
          ? 'audio take'
          : 'notes + audio take'
        : 'notes';
    return {
      lane,
      slot,
      color: lanes[lane]?.color ?? '#3a3f47',
      holds: pad?.hasAuto ? `${holds} · automation` : holds,
    };
  });

  /** STICKY NOW — while on, a plain pad click launches IMMEDIATELY, ignoring
   *  QNT, exactly as a shift-click does.
   *
   *  ⚠ IT IS NODE-KEYED RATHER THAN COMPONENT STATE, and the scenes band is
   *  why. This panel is not the only cell that launches: `ClipplayerScenePanel`
   *  is a separate PF-14 cell whose ▶ calls the same `launchClipplayerScene`,
   *  and the legacy card has ONE `nowSticky` governing pads and scenes alike.
   *  Held here, the modifier reached the pads and not the scenes band — two
   *  launch affordances on one faceplate disagreeing about what NOW means.
   *  The registry lives in `clipplayer-face-selection.svelte.ts`, which already
   *  existed to carry the clip selection across the same two mounts.
   *
   *  Still view-local and never synced: it is a performance modifier, not patch
   *  content, and must not reach a collaborator's screen. */
  let nowSticky = $derived(clipplayerNowSticky(nodeId));

  // Single-click launches; double-click opens the editor instead. A click
  // waits 220 ms before it launches, so a double-click can cancel it; without
  // the wait every double-click also fires a launch on its way to the editor.
  //
  // ⚠ ONE TIMER PER PAD, NOT ONE FOR THE GRID. It used to be a single timer,
  // so a click on a second pad inside those 220 ms cancelled the first pad's
  // launch and only the second clip started: two pads hit together lost one.
  // A double-click is two clicks on the SAME pad, so that is all a pad's timer
  // has to answer to.
  const clickTimers = new Map<number, ReturnType<typeof setTimeout>>();
  function cancelPadClick(index: number) {
    const t = clickTimers.get(index);
    if (t === undefined) return;
    clearTimeout(t);
    clickTimers.delete(index);
  }
  function onPadClick(index: number, ev: MouseEvent) {
    const now = ev.shiftKey || nowSticky;
    videoSel = null; // the line under the grid describes this pad again
    // CLAUSE 2 — a plain click also aims this lane's RECORD button at this pad.
    // Immediate (not inside the double-click timer) so the target moves the
    // instant you touch a pad, and separate from the editor selection so it
    // neither creates a clip nor navigates away from the grid.
    clipplayerInspectClip(nodeId, index);
    setClipplayerAudioTarget(nodeId, laneOf(index), slotOf(index));
    cancelPadClick(index);
    clickTimers.set(
      index,
      setTimeout(() => {
        clickTimers.delete(index);
        launchClipplayerPad(nodeId, index, now);
      }, 220),
    );
  }
  /**
   * DOUBLE-CLICK = OPEN THIS CLIP IN THE EDITOR, and "open" means NAVIGATE —
   * the third line is the P0 the two before it were missing.
   *
   * ⚠ SELECTING WITHOUT NAVIGATING IS THE DEFECT THE OWNER REPORTED (2026-09-04:
   * "we do NOT want the clip viewer always visible. we want to see it when we
   * double click on a grid cell, at which point, we do not see the grid").
   * `ensureClip` + `select` are the card's first two statements; its third is
   * `cardView = 'clip'`, and the face had no equivalent because it had no views
   * — the grid and the piano roll were two bands of one scrolling column, both
   * on screen always. `face.tabbed` gives the face the card's views back, and
   * this call is the card's third statement in the face's vocabulary.
   *
   * ⚠ THE PAGE ID IS THE `face.pages` ID, not a testid and not a label. It is
   * resolved against the LIVE tab roster by `activeDockTab`, which falls back to
   * the first tab if it no longer exists — so a re-paged face degrades to the
   * grid rather than to a blank plate.
   */
  function onPadDblClick(index: number) {
    videoSel = null;
    cancelPadClick(index);
    ensureClipplayerClip(nodeId, index);
    clipplayerInspectClip(nodeId, index);
    requestFaceTab(nodeId, 'edit');
  }
  $effect(() => () => {
    for (const t of clickTimers.values()) clearTimeout(t);
    clickTimers.clear();
  });

  function openPadMenu(e: MouseEvent, idx: number) {
    e.preventDefault();
    e.stopPropagation(); // don't also open the node's "Module actions" menu
    menu = { kind: 'clip', x: e.clientX, y: e.clientY, idx };
  }
</script>

<div class="launch" data-testid="clipplayer-face-grid">
  <!-- ONE GRID, top to bottom: lane chips, mute, the eight scene rows, stop.
       The left column holds what acts on a whole ROW (NOW, the scene launch,
       stop-all); the eight columns are the eight lanes. Recording arms and the
       colour picker used to sit in a six-row header here; they are on the
       Audio Recorder and Setup tabs now, and the header's lamp strip shows
       what is armed from this tab. -->
  <!-- ⚠ `with-video` ADDS TWO TRACKS TO THIS GRID ONLY: a 9 px gutter and the
       30 px purple video column. The eight lane columns keep their numbers, so
       a pad sits exactly where it always did and every other tab's lane grid
       still lines up with it. -->
  <div class="cpf-grid pads with-video" role="grid" aria-label="clip launch grid">
    <div class="line" role="row">
      <span role="presentation"></span>
      {#each lanes as l (l.lane)}
        <span
          class="cpf-chip"
          role="columnheader"
          style={`--lane-color:${l.color}`}
          aria-label={`channel ${l.lane + 1}`}
          data-testid={`clipplayer-lane-chip-${l.lane}`}>{l.lane + 1}</span
        >
      {/each}
      <span
        class="cpf-chip vid-chip"
        role="columnheader"
        aria-label="video"
        title="Video: one video clip per scene. It holds how every module in the purple video area is set."
        data-testid={`clipplayer-video-chip-${nodeId}`}>VID</span
      >
    </div>
    <div class="line" role="row">
      <button
        class="cpf-cell now"
        class:on={nowSticky}
        aria-pressed={nowSticky}
        title={nowSticky
          ? 'NOW on — launches drop immediately (ignore QNT). Yours only, not shared.'
          : 'NOW off — launches follow QNT (shift-click a pad for a one-off immediate launch)'}
        data-testid={`clipplayer-now-${nodeId}`}
        onclick={() => clipplayerSetNowSticky(nodeId, !nowSticky)}>NOW</button
      >
      {#each lanes as l (l.lane)}
        <button
          class="cpf-cell"
          class:on={l.muted}
          aria-label={`channel ${l.lane + 1} mute`}
          aria-pressed={l.muted}
          title={`Mute channel ${l.lane + 1}; the clip keeps advancing`}
          data-testid={`clipplayer-mute-${l.lane}`}
          onclick={() => toggleClipplayerLaneMute(nodeId, l.lane)}>M</button
        >
      {/each}
    </div>
    {#each rows as row, slot (slot)}
      {@const repeat = scenes[slot]}
      {@const vc = videoCells[slot]!}
      <div class="line grid-row" role="row">
        <!-- SCENE LAUNCH — fire this slot across every lane that has content.
             A scene with a repeat count shows it as a small badge. -->
        <button
          class="scene-launch"
          title={`Launch scene ${slot + 1} (this slot across all channels)${nowSticky ? ' — NOW' : ''}${
            repeat && repeat.count > 0 ? ` — moves on after ${repeat.count} passes (set on the Arrange tab)` : ''
          }`}
          aria-label={`launch scene ${slot + 1}`}
          data-slot={slot}
          data-repeat={repeat?.count ?? 0}
          data-testid={`clipplayer-scene-launch-${slot}`}
          onclick={(e) => launchClipplayerScene(nodeId, slot, e.shiftKey || nowSticky)}
          >▶{#if repeat && repeat.count > 0}<small aria-hidden="true">{repeat.label}</small>{/if}</button
        >
        {#each row as pad (pad.index)}
          <button
            class="pad {pad.state}"
            class:has-audio={pad.hasAudio}
            class:selected={clipplayerSelectedClip(nodeId) === pad.index}
            role="gridcell"
            style={`--lane-color:${lanes[pad.lane]!.color}`}
            aria-label={`lane ${pad.lane + 1} slot ${pad.slot + 1} ${pad.state}${
              pad.hasAuto ? ' (has automation)' : ''
            }${pad.hasAudio ? ' (holds recorded audio)' : ''}`}
            title={pad.hasClip
              ? 'Click: launch/stop · Double-click: edit · Right-click: note probability, pitch probability, skip every, copy / paste / clear'
              : 'Click: launch/stop · Double-click: edit · Right-click: paste a copied clip here'}
            data-clip={pad.index}
            data-lane={pad.lane}
            data-slot={pad.slot}
            data-state={pad.state}
            data-auto={pad.hasAuto ? '1' : undefined}
            data-audio={pad.hasAudio ? '1' : undefined}
            data-testid={`clipplayer-pad-${pad.index}`}
            onclick={(e) => onPadClick(pad.index, e)}
            ondblclick={() => onPadDblClick(pad.index)}
            oncontextmenu={(e) => openPadMenu(e, pad.index)}
            >{#if pad.hasClip}<span class="clip-kind" aria-hidden="true">{pad.hasAudio ? 'A' : 'N'}</span>{/if}{#if pad.hasAuto}<span class="auto-dot" aria-hidden="true"></span>{/if}</button
          >
        {/each}
        <!-- THE SCENE'S VIDEO CLIP. `data-video-slot`, NOT `data-clip` or
             `data-slot`: those are a pad's, and the clip menu and many specs
             find a pad by them. -->
        <button
          class="vcell {vc.state}"
          class:selected={videoSel === slot}
          role="gridcell"
          aria-label={`scene ${slot + 1} video clip ${vc.state === 'empty' ? 'empty' : vc.state === 'active' ? 'on' : vc.state === 'queued' ? 'queued' : 'saved'}${
            vc.changed ? ' (changed since it was saved)' : ''
          }${vc.missing > 0 ? ` (${vc.missing} missing)` : ''}`}
          title={videoCellTitle(slot)}
          data-video-slot={slot}
          data-state={vc.state}
          data-modules={vc.modules}
          data-changed={vc.changed ? '1' : undefined}
          data-missing={vc.missing > 0 ? vc.missing : undefined}
          data-testid={`clipplayer-video-${slot}`}
          onclick={(e) => onVideoClick(slot, e)}
          ondblclick={() => onVideoDblClick(slot)}
          oncontextmenu={(e) => openVideoMenu(e, slot)}
          >{#if vc.state !== 'empty'}<span class="clip-kind" aria-hidden="true">V</span>{/if}{#if vc.missing > 0}<span class="vwarn" aria-hidden="true">!</span>{/if}{#if vc.changed}<span class="vdot" aria-hidden="true"></span>{/if}</button
        >
      </div>
    {/each}
    <!-- STOP sits under the grid, with stop-all in its corner. -->
    <div class="line" role="row">
      <button
        class="cpf-cell stopall"
        title="Stop all lanes"
        aria-label="stop all lanes"
        data-testid={`clipplayer-stopall-${nodeId}`}
        onclick={() => stopAllClipplayerLanes(nodeId)}>■ ALL</button
      >
      {#each lanes as l (l.lane)}
        <button
          class="cpf-cell"
          aria-label={`channel ${l.lane + 1} stop`}
          title={`Queue stop for channel ${l.lane + 1}`}
          data-testid={`clipplayer-stop-${l.lane}`}
          onclick={() => stopClipplayerLane(nodeId, l.lane)}>■</button
        >
      {/each}
    </div>
  </div>

  <!-- THE SELECTED CLIP, in one line, with the way into the editor. -->
  <!-- `data-selected-clip`, NOT `data-clip`: that one is a pad's, and the clip
       menu and several specs find a pad by it. -->
  <div class="selbar" data-testid={`clipplayer-selected-${nodeId}`} data-selected-clip={clipplayerSelectedClip(nodeId)}>
    {#if videoSel !== null}
      <!-- A VIDEO CLIP is selected. It has no notes, so there is no EDIT
           button: you change a look in the video area and save it again. -->
      <span class="dot vid" aria-hidden="true"></span>
      <span class="where" data-testid={`clipplayer-video-selected-${nodeId}`} data-video-slot={videoSel}>VID·S{videoSel + 1}</span>
      <em>{videoHolds(videoSel)}</em>
    {:else}
      <span class="dot" style={`background:${selected.color}`} aria-hidden="true"></span>
      <span class="where">L{selected.lane + 1}·S{selected.slot + 1}</span>
      <em>{selected.holds}</em>
      <span class="cpf-sp"></span>
      <button
        class="cpf-btn"
        title="Open this clip on the Edit tab (double-clicking a pad does the same)"
        data-testid={`clipplayer-edit-open-${nodeId}`}
        onclick={() => requestFaceTab(nodeId, 'edit')}>EDIT ▸</button
      >
    {/if}
  </div>
</div>

<ClipplayerClipMenu {nodeId} at={menu} onclose={() => (menu = null)} />
<ClipplayerVideoMenu {nodeId} at={videoMenu} onclose={() => (videoMenu = null)} />

<style>
  .launch {
    display: grid;
    gap: 6px;
    justify-items: start;
  }
  /* The rows are real elements (for the grid's row roles) that take no box of
     their own, so every button sits directly on the shared lane grid. */
  .line {
    display: contents;
  }
  .now,
  .stopall {
    font-size: 8px;
    letter-spacing: 0.04em;
  }
  .scene-launch {
    appearance: none;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 2px;
    padding: 0;
    font: 600 9px var(--mono);
    line-height: 1;
    color: #c9cfd8;
    background: #23272d;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    cursor: pointer;
  }
  .scene-launch:hover {
    border-color: #566070;
    color: #fff;
  }
  .scene-launch small {
    font-size: 7.5px;
    color: #ffb347;
  }
  .clip-kind {
    position: absolute;
    top: 2px;
    left: 3px;
    color: #eee;
    font: 8px monospace;
    pointer-events: none;
  }
  .pad.selected {
    box-shadow: inset 0 0 0 1px #eee;
  }
  .selbar {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    box-sizing: border-box;
    padding: 4px 4px 4px 7px;
    background: var(--module-bg-deep);
    border: 1px solid var(--border);
    border-radius: 5px;
    font: 600 10px var(--mono);
    color: #c9cfd8;
  }
  .selbar .dot {
    width: 8px;
    height: 8px;
    border-radius: 2px;
    flex: none;
  }
  .selbar .dot.vid {
    background: #b57bff;
  }
  .selbar em {
    font-style: normal;
    color: var(--ink-faint);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .pad {
    position: relative;
    width: 28px;
    height: 28px;
    padding: 0;
    border-radius: 3px;
    border: 1px solid rgb(255 255 255 / 0.1);
    background: rgb(255 255 255 / 0.04);
    cursor: pointer;
  }
  .pad.loaded {
    background: color-mix(in srgb, var(--lane-color) 38%, transparent);
    border-color: color-mix(in srgb, var(--lane-color) 60%, transparent);
  }
  /* CLAUSE 7 — A PURPLE BORDER MARKS A CLIP HOLDING RECORDED AUDIO.
     ⚠ AN OVERLAY, NOT A STATE. It is declared AFTER `.loaded` but BEFORE
     `playing`/`queued`, and re-asserted below them with the same specificity
     trick they use, because "holds a take" is orthogonal to "what is this pad
     doing right now": a recorded clip must keep its border while it plays,
     which is exactly when a player most needs to see it. Painting it as a
     `clipPadState` rung instead would have lost it the moment the clip
     sounded, since `playing` and `queued` outrank `loaded`. */
  .pad.has-audio {
    border-color: #a855f7;
  }
  .pad.playing {
    background: var(--lane-color);
    border-color: #fff;
  }
  /* QUEUED WINS OVER PLAYING and it BLINKS, because "a change is coming" is the
     single most important thing this grid can say. */
  .pad.queued {
    background: color-mix(in srgb, var(--lane-color) 55%, transparent);
    border-color: #fff;
    animation: clipplayer-pad-blink 0.5s steps(2, end) infinite;
  }
  /* …and the purple survives PLAYING and QUEUED — see the note on
     `.pad.has-audio`. It deliberately does NOT override the rec-* states: a pad
     mid-take is showing something more urgent than what it already holds. */
  .pad.has-audio.playing,
  .pad.has-audio.queued,
  .pad.has-audio.loaded {
    border-color: #a855f7;
  }
  @keyframes clipplayer-pad-blink {
    0% {
      opacity: 1;
    }
    100% {
      opacity: 0.45;
    }
  }
  /* AUDIO CLIP-RECORD states (shared clipPadState vocabulary, spec §4.9) —
     the same pictures the legacy card paints: rec-armed = hollow ring in the
     lane colour, slow pulse ("reserved, not yet content"); rec-active =
     filled RED (the product's record colour) while the take captures. */
  .pad.rec-armed {
    background: transparent;
    border-color: var(--lane-color);
    box-shadow: inset 0 0 0 1px var(--lane-color);
    animation: clipplayer-pad-blink 1.2s steps(2, end) infinite;
  }
  .pad.rec-active {
    background: #ff3b30;
    border-color: #ff3b30;
    box-shadow: 0 0 6px rgb(255 59 48 / 0.7);
  }
  @media (prefers-reduced-motion: reduce) {
    .pad.queued,
    .pad.rec-armed {
      animation: none;
      opacity: 0.7;
    }
  }
  .auto-dot {
    position: absolute;
    right: 2px;
    bottom: 2px;
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: #4dd6c1;
  }

  /* ── THE VIDEO COLUMN ───────────────────────────────────────────────────
     Two more tracks on the launch grid: a 9 px gutter that sets video apart
     from the eight lanes, then the 30 px column. The lane tracks are the
     shared `.cpf-grid` numbers, untouched, so no pad moves.

     ⚠ THE ROWS ARE `display: contents`, SO PLACEMENT HAS TO BE SPELLED OUT.
     The mute and stop rows have no video cell: without the first rule below,
     the next row's first button would flow into their two empty tracks and
     every row after it would be shifted. Pinning each row's first child to
     column 1 starts every row on a fresh line whatever the row before held. */
  .pads.with-video {
    grid-template-columns: 35px repeat(8, 28px) 9px 30px;
  }
  .pads.with-video .line > :first-child {
    grid-column-start: 1;
  }
  .vid-chip,
  .vcell {
    grid-column: 11;
  }
  .vid-chip {
    background: #b57bff;
    font-size: 8px;
    letter-spacing: 0.04em;
  }
  /* A video cell. EMPTY is a dashed outline: a place a look can go. */
  .vcell {
    position: relative;
    width: 30px;
    height: 28px;
    padding: 0;
    border-radius: 3px;
    border: 1px dashed rgb(181 123 255 / 0.4);
    background: transparent;
    cursor: pointer;
  }
  .vcell:hover {
    border-color: #b57bff;
  }
  /* HOLDS A LOOK. */
  .vcell.look {
    background: rgb(181 123 255 / 0.34);
    border: 1px solid rgb(181 123 255 / 0.75);
  }
  /* WAITING FOR THE BAR LINE — the pads' own blink, so "a change is coming"
     looks the same in every column. */
  .vcell.queued {
    background: rgb(181 123 255 / 0.55);
    border: 1px solid #fff;
    animation: clipplayer-pad-blink 0.5s steps(2, end) infinite;
  }
  /* THE LOOK THAT IS ON. */
  .vcell.active {
    background: #b57bff;
    border: 1px solid #fff;
  }
  .vcell.active .clip-kind {
    color: #1a0b2c;
    font-weight: 700;
  }
  .vcell.selected {
    box-shadow: inset 0 0 0 1px #eee;
  }
  /* CHANGED SINCE IT WAS SAVED — the look is on and something in the video
     area was moved after. Orange, bottom right. */
  .vdot {
    position: absolute;
    right: 3px;
    bottom: 3px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: #ffb347;
    box-shadow: 0 0 0 1px #1a0b2c;
  }
  /* A MODULE THE LOOK NAMES IS GONE. */
  .vwarn {
    position: absolute;
    right: 2px;
    top: 1px;
    font: 700 8px monospace;
    color: #ff6b5e;
    pointer-events: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .vcell.queued {
      animation: none;
      opacity: 0.7;
    }
  }
</style>

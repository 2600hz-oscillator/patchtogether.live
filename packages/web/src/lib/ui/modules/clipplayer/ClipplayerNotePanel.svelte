<script lang="ts">
  import { heldFor, shortcutLabel } from '$lib/graph/shortcuts';
  import { visualScaleOf } from '$lib/ui/dock/dock-zoom';
  import './_clipplayer-face.css';
  import { untrack } from 'svelte';
  import ClipplayerAudioPanel from './ClipplayerAudioPanel.svelte';
  import { readClip, readClipAudio } from '$lib/audio/modules/clip-types';
  // ClipplayerNotePanel — the `clipplayer-cell` family's cell, and the whole of
  // the EDIT tab: one clip, and everything about it (owner-accepted design,
  // 2026-12-19). Top to bottom:
  //
  //   · the CLIP BAR — ‹ › step the selected clip through its lane's slots,
  //     with the lane's colour and "L n · S n" between them, and the face's
  //     ONLY Now / Queue pair at the right;
  //   · the clip tools — scale, length, ×2, DIV, swing, VEL, custom scale;
  //   · the PIANO ROLL;
  //   · the clip's audio take, when it has one (`ClipplayerAudioPanel`);
  //   · the foot — CLR AUTO and EMPTY CLIP.
  //
  // X = step, Y = pitch. The WHOLE editable grid renders at once — every
  // editable pitch row tall by every step wide, up to 128 — so editing on a
  // computer never needs the Launchpad's pitch-window or step-page scrolling.
  // That is the owner's instruction ("we just always show the whole editable
  // grid") and it is why this panel declares a wide `minWidth`.
  //
  // ⚠ WHICH CLIP IT SHOWS IS NOT IN `node.data`. It comes from the node-keyed
  // selection registry next door, set by double-clicking a pad in the launch
  // panel — two INDEPENDENT shell cells sharing one selection, the dx7
  // map/detail precedent. Syncing the selection would drag a collaborator's
  // editor to your clip mid-edit; the card's own spec calls the equivalent
  // card-local state "a personal authoring lens".
  //
  // ⚠ THE SAME DOUBLE-CLICK ALSO NAVIGATES HERE. This band is the `edit` page
  // of a TABBED face (owner P0, 2026-09-04), so it is HIDDEN while the grid is
  // showing and the grid is hidden while it is — the legacy card's mutually
  // exclusive `cardView` branches, restored. `requestFaceTab` in the launch
  // panel is the seam; the PLAY tab is the way back.
  //
  // ⚠ ONE PIECE OF IDENTITY IS PAINTED: "L n · S n", BETWEEN ‹ AND ›. The
  // 2026-08-17/19 rulings moved the card's `L1·S1`, root note name and range
  // span off the surface and into the accessible name; the owner-accepted
  // design of 2026-12-19 puts the lane and slot back, because ‹ › need to show
  // what they stepped to. The root and the painted range are STILL only the
  // clip bar's accessible name. The other text here is control CAPTIONS that
  // show their own state — the scale button, the length button, the DIV
  // button, the swing amount.
  //
  // ⚠ THE ROLL OPENS ON THE CLIP, NOT AT THE TOP. The whole grid is eight
  // octaves tall and its box is 260 px, so a roll that opens at scroll 0 shows
  // C8 — and a new clip's first click lands far above anything a synth plays
  // (found 2026-12-19, walking the tutorial by hand). When the selected clip
  // changes, the roll scrolls its lowest note into view, or its root when it
  // has no notes yet. See `focusRoll`.
  //
  // ⚠ THE PLAYHEAD POLL IS SCOPED TO A PLAYING CLIP, deliberately. It reads ONE
  // engine value (`currentStep:{lane}`) and only while the edited clip is the
  // one sounding in its lane; with nothing launched — which is every fresh
  // spawn and every VRT capture — the loop makes no engine call and the column
  // highlight is off, so this panel is a pure function of stored data at rest.
  //
  // ⚠ NO `control-<paramId>` TESTID (shell-cells panel rule 1). `restrictRange`
  // and `rangeFloor` are real params and therefore have their OWN cells in this
  // band, beside the roll — the one thing that moved rather than being
  // reproduced here, so the faceplate paints each of them exactly once.

  import { patch } from '$lib/graph/store';
  import { nodeVersion } from '$lib/graph/node-versions.svelte';
  import { useEngine } from '$lib/audio/engine-context';
  import type { ModuleNode } from '$lib/graph/types';
  import { clipplayerDef } from '$lib/audio/modules/clipplayer';
  import { noteNameForMidi } from '$lib/audio/note-entry';
  import {
    CLIP_SLOTS,
    SCENE_STRIDE,
    DEFAULT_CLIP_STEPS,
    MAX_CLIP_STEPS,
    autoClipHasTracks,
    clipIndex,
    laneColorEff,
    editableRowRange,
    laneCustomScale,
    laneCustomScaleOn,
    defaultNoteClip,
    laneOf,
    lanePlaying,
    laneQueued,
    laneSwing,
    isSwingCentered,
    noteCovering,
    restrictedRowWindow,
    rowToMidi,
    slotOf,
    visibleNoteRows,
    type ClipPlayerData,
    type NoteClipRecord,
  } from '$lib/audio/modules/clip-types';
  import { RATE_LABELS, clipDivIndex } from '$lib/audio/modules/clip-clock';
  import { clearClipAutomation } from '$lib/graph/automation-assign';
  import {
    noteCellFill,
    noteCellPitchProb,
    noteCellPitchUnstable,
  } from '../clipplayer-prob-color';
  import { pitchProbLabel } from '$lib/audio/pitch-probability';
  import type { ClipplayerMenuAt } from './clipplayer-face-model';
  import {
    clipplayerClipAt,
    cycleClipplayerClipDiv,
    cycleClipplayerClipLength,
    cycleClipplayerClipScale,
    cycleClipplayerNoteVelocity,
    doubleClipplayerClip,
    emptyClipplayerClip,
    ensureClipplayerClip,
    nudgeClipplayerLaneSwing,
    queueClipplayerLane,
    setClipplayerCustomScaleOn,
    toggleClipplayerNote,
    tieClipplayerNote,
    toggleClipplayerScaleRow,
  } from './clipplayer-face-actions';
  import { clipplayerInspectClip, clipplayerSelectedClip } from './clipplayer-face-selection.svelte';
  import { setClipplayerAudioFeedback } from './clipplayer-audio-feedback.svelte';
  import { editFocusMidi, editFocusRow, scrollTopForRow, stepLaneSlot } from './clipplayer-edit-model';
  import { clipUndoBreak } from '$lib/control/clip-undo';
  import { announceDeleted } from '$lib/control/edit-undo';
  import ClipplayerClipMenu from './ClipplayerClipMenu.svelte';

  interface Props {
    nodeId: string;
  }
  let { nodeId }: Props = $props();

  const engineCtx = useEngine();

  /** The version is carried in the result — a bare SyncedStore proxy is `===`
   *  to itself and the roll would freeze at first render. */
  let live = $derived.by(() => ({
    v: nodeVersion(nodeId),
    n: patch.nodes[nodeId] as ModuleNode | undefined,
  }));
  let data = $derived(live.n?.data as ClipPlayerData | undefined);

  function pdef(pid: string) {
    return clipplayerDef.params.find((p) => p.id === pid)!;
  }
  /** The DISPLAY-only pitch window pair. Read from the params (which the band's
   *  own cells write) — never mirrored into this component's state. */
  let restrictRange = $derived((live.v, (live.n?.params?.restrictRange ?? 0) >= 0.5));
  let rangeFloor = $derived(
    (live.v, Math.round(live.n?.params?.rangeFloor ?? pdef('rangeFloor').defaultValue)),
  );
  /** Window height when restricted. Matches `restrictedRowWindow`'s own default
   *  — the constant is interpolated into every string below rather than spelled
   *  out, which is the only reason the card's tooltips stayed correct while
   *  seven authored surfaces drifted to "4-octave". */
  const RESTRICT_OCTAVES = 3;

  let selectedClip = $derived(clipplayerSelectedClip(nodeId));
  let storedClip = $derived.by<NoteClipRecord | null>(() => {
    void live.v;
    return clipplayerClipAt(nodeId, selectedClip);
  });
  /**
   * The clip the roll draws. An EMPTY slot draws a DEFAULT clip's grid rather
   * than a placeholder, and the first edit creates it for real.
   *
   * ⚠ THE FACE DOES HAVE VIEWS AGAIN (owner P0, 2026-09-04), SO THIS IS NO
   * LONGER A DIFFERENCE FROM THE CARD — BUT IT IS STILL THE RIGHT DEFAULT, for
   * a reason the card never had. On the card the ONLY way into the editor is a
   * double-click on a pad, and that gesture creates the clip on the way in, so
   * the editor never sees an empty slot. On the face there is a SECOND way in:
   * the tab rail, which the card's GRID/CLIP strip is the ancestor of and which
   * performs no `ensureClip`. Opening the EDITOR tab directly therefore CAN land
   * on an empty slot, and the two honest options are a blank band or a live one.
   * Drawing a real grid you can write into is exactly what double-clicking the
   * pad would have given you, so that is what it draws.
   *
   * ⚠ AND IT STILL MUST NOT BE THE FIRST PAGE. `face.pages[0]` is the default
   * tab; `session` holds it, so a freshly opened faceplate shows the GRID and
   * this roll is not on screen at all until you ask for it. That is the whole
   * of the owner's report ("we do NOT want the clip viewer always visible").
   *
   * ⚠ IT WRITES NOTHING ON MOUNT. `ensureClipplayerClip` runs on the first
   * EDIT, never in a `$derived` and never in an `$effect` — a band that
   * committed a clip to the Y.Doc just for being rendered would put a write in
   * every rack boot and in every VRT capture.
   */
  let clip = $derived(storedClip ?? defaultNoteClip());
  let pending = $derived(storedClip === null);
  let editLane = $derived(laneOf(selectedClip));
  let editSlot = $derived(slotOf(selectedClip));

  /** Whatever is stored in the selected slot, of either kind, or null. */
  let anyClip = $derived((live.v, readClip(data, selectedClip)));
  /** The slot holds an audio take and no notes: there is no roll to draw. */
  let audioOnly = $derived(anyClip?.kind === 'audio');
  let hasTake = $derived((live.v, readClipAudio(data, selectedClip) !== null));
  let laneColor = $derived((live.v, laneColorEff(data, editLane)));

  /** ‹ › — step the editor to the previous / next slot of the SAME lane,
   *  wrapping. Selection only: it writes nothing to the rack, so stepping
   *  through a lane never moves a collaborator's editor. It DOES move this
   *  user's own selection, and with it where this lane's next audio take will
   *  land (the CLIP row on the Audio Recorder tab), exactly as the LANE / SLOT
   *  dropdowns it replaces did. Clicking a pad on the Play tab is still the
   *  way to another lane.
   *
   *  It walks ALL of the lane's slots, not only the eight on the Play grid:
   *  the SLOT dropdown it replaces listed every one, and that was the only way
   *  on screen to a slot past the grid (a take a Launchpad recorded into a
   *  later bank, say). Shift moves a grid's worth at a time, so the last slot
   *  is a few presses away instead of dozens. */
  function stepClip(dir: 1 | -1, grid = false) {
    const by = dir * (grid ? CLIP_SLOTS : 1);
    clipplayerInspectClip(nodeId, clipIndex(stepLaneSlot(editSlot, by, SCENE_STRIDE), editLane));
    setClipplayerAudioFeedback(nodeId, '');
  }

  let editRange = $derived(
    restrictRange
      ? restrictedRowWindow(clip.root, clip.scale, rangeFloor, RESTRICT_OCTAVES)
      : editableRowRange(clip.root, clip.scale),
  );
  let editCols = $derived(Math.min(MAX_CLIP_STEPS, clip.lengthSteps || DEFAULT_CLIP_STEPS));

  /** VIEW-LOCAL (never synced): revealing the checkbox column is a personal
   *  authoring lens, like holding shift. The MEMBERSHIP and the APPLIED flag
   *  both live on node.data. */
  let pickingScale = $state(false);

  let velMode = $state(false);
  let selectedNote = $state<{ clip: number; step: number; midi: number } | null>(null);
  $effect(() => {
    void selectedClip;
    selectedNote = null;
  });

  function clickNote(e: MouseEvent, step: number, midi: number) {
    ensureThenEdit(() => {
      if (velMode || heldFor('clip-velocity', e)) {
        cycleClipplayerNoteVelocity(nodeId, selectedClip, step, midi);
        return;
      }
      const anchor = selectedNote;
      if (heldFor('clip-tie', e)) {
        if (anchor?.clip === selectedClip && anchor.midi === midi && step >= anchor.step) {
          tieClipplayerNote(nodeId, selectedClip, anchor.step, step, midi);
        }
        return;
      }
      const note = noteCovering(clip, step, midi);
      if (note && !(anchor?.clip === selectedClip && anchor.step === note.step && anchor.midi === midi)) {
        selectedNote = { clip: selectedClip, step: note.step, midi };
        return;
      }
      toggleClipplayerNote(nodeId, selectedClip, note?.step ?? step, midi);
      selectedNote = note ? null : { clip: selectedClip, step, midi };
    });
  }


  let customScaleNotes = $derived((live.v, laneCustomScale(data, editLane)));
  let customScaleOn = $derived((live.v, laneCustomScaleOn(data, editLane)));

  /** THE ONE ROW LIST the roll renders — the same `visibleNoteRows` the
   *  Launchpad and monome read. While PICKING it is deliberately UNFILTERED, so
   *  rows can be ADDED (a filtered picker could only ever remove them). */
  let editRowMidis = $derived.by<number[]>(() => {
    void live.v;
    return visibleNoteRows(clip, pickingScale ? undefined : data, editLane, editRange);
  });
  let editRows = $derived(editRowMidis.length || editRange.count || 8);

  /** THE FUNNEL: every note gesture resolves its pitch through here. */
  function midiForDisplayRow(c: NoteClipRecord, displayRow: number): number {
    const list = editRowMidis;
    if (list.length > 0) return list[Math.max(0, Math.min(list.length - 1, displayRow))]!;
    const r = editRange;
    return rowToMidi(r.hi - displayRow, c.root, c.scale);
  }

  // ── OPENING THE ROLL ON THE CLIP ───────────────────────────────────────────
  //
  // `focusOwed` is set when the selected clip changes and cleared once the
  // roll has actually been scrolled. The two are separate moments because this
  // band is HIDDEN (zero height, nothing to scroll) whenever another tab is
  // showing — and the usual way in is a pad click or double-click on the PLAY
  // tab, which changes the selection while this band is hidden. So the debt is
  // paid by whichever comes first: the selection effect (the band is already
  // showing: ‹ ›), or the size observer (the band has just been shown).
  //
  // It is paid ONCE per selection. After that the scroll position is the
  // player's own and survives a flip to another tab and back.
  //
  // A plain variable, not `$state`: nothing renders from it.
  let rollEl = $state<HTMLDivElement>();
  let focusOwed = true;
  function focusRoll(): boolean {
    const el = rollEl;
    if (!el || el.clientHeight === 0) return false;
    const rows = Array.from({ length: editRows }, (_, r) => midiForDisplayRow(clip, r));
    const row = editFocusRow(rows, editFocusMidi(clip));
    const rowEl = row < 0 ? null : el.querySelector<HTMLElement>(`[data-roll-row="${row}"]`);
    if (!rowEl) return false;
    // ZOOM. The two rects are in SCREEN px; `scrollTop`, `offsetHeight`,
    // `clientHeight` and `scrollHeight` are in LAYOUT px. In a zoomed dock pane
    // those differ by the pane's scale, so the on-screen distance is divided by
    // it before it is added to a scroll offset — otherwise the roll opens
    // above the clip at 75% and below it at 125%.
    const zoom = visualScaleOf(el).y;
    const top =
      (rowEl.getBoundingClientRect().top - el.getBoundingClientRect().top) / zoom + el.scrollTop;
    el.scrollTop = scrollTopForRow(top, rowEl.offsetHeight, el.clientHeight, el.scrollHeight);
    return true;
  }
  $effect(() => {
    void selectedClip;
    void rollEl;
    focusOwed = true;
    untrack(() => {
      if (focusRoll()) focusOwed = false;
    });
  });
  $effect(() => {
    const el = rollEl;
    if (!el) return;
    const seen = new ResizeObserver(() => {
      if (focusOwed && focusRoll()) focusOwed = false;
    });
    seen.observe(el);
    return () => seen.disconnect();
  });

  let editorHasAuto = $derived.by(() => {
    void live.v;
    return autoClipHasTracks((data?.auto ?? {})[String(selectedClip)]);
  });
  let clipDivLabel = $derived((live.v, RATE_LABELS[clipDivIndex(storedClip, data, editLane)] ?? '1'));
  let swingPct = $derived((live.v, Math.round(laneSwing(data, editLane) * 100)));
  let scaleLabel = $derived(clip.scale ?? 'chromatic');

  // ── THE PLAYHEAD. One engine read per frame, and ONLY while the edited clip
  // is the one sounding in its lane — so a rack at rest does no work here and
  // the panel renders identically on a frozen graph. `curStep` is reset to -1
  // the moment the clip stops, or the column would stay lit where it stopped.
  let curStep = $state(-1);
  let clipIsSounding = $derived((live.v, lanePlaying(data, editLane) === editSlot));
  $effect(() => {
    if (!clipIsSounding) {
      curStep = -1;
      return;
    }
    const node = live.n;
    let raf = 0;
    const frame = () => {
      const e = engineCtx.get();
      if (e && node) {
        const cs = e.read(node, `currentStep:${editLane}`);
        if (typeof cs === 'number' && cs !== curStep) curStep = cs;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  });

  let menu = $state<ClipplayerMenuAt | null>(null);
  /** RIGHT-CLICK a note cell → the shared clip menu, NOTE-scoped. REFUSES on a
   *  cell that holds no note — the card's `openProbMenu` guard (`noteCovering`),
   *  mirrored verbatim: a note-scoped menu on an empty cell would offer
   *  probability rows for a note that does not exist. A PENDING slot has no
   *  stored clip at all, so it refuses everywhere. preventDefault still runs
   *  first, exactly as on the card, so the refusal does not fall through to the
   *  node's "Module actions" menu. */
  function openNoteMenu(e: MouseEvent, step: number, displayRow: number) {
    e.preventDefault();
    e.stopPropagation();
    if (!storedClip) return;
    const midi = midiForDisplayRow(storedClip, displayRow);
    if (!noteCovering(storedClip, step, midi)) return;
    menu = { kind: 'note', x: e.clientX, y: e.clientY, idx: selectedClip, step, midi, row: displayRow };
  }

  /** Every edit gesture in this band goes through here first: an empty slot is
   *  CREATED on the first edit, exactly as double-clicking its pad would have.
   *  Never called from a `$derived` or an `$effect` — only from a click. */
  function ensureThenEdit(edit: () => void) {
    if (pending) ensureClipplayerClip(nodeId, selectedClip, true);
    edit();
  }

  function emptyClip() {
    clipUndoBreak(nodeId); // its own undo step
    emptyClipplayerClip(nodeId, selectedClip);
    announceDeleted();
  }

  function cellTitle(c: NoteClipRecord, step: number, midi: number): string {
    const base =
      `Click: add/select note; click selected note again: erase · ${shortcutLabel('clip-tie')}: hold through this step on the same row · ${shortcutLabel('clip-velocity')}: cycle velocity · Right-click: note probability (colour = purple ∝ probability, white = 100%), pitch probability, skip every — plus copy / paste / clear for the whole clip`;
    const pp = noteCellPitchProb(c, step, midi);
    return pp > 0 ? `${base} — PITCH PROBABILITY ${pitchProbLabel(pp)} (dashed border)` : base;
  }
</script>

<!-- THE CLIP BAR. Drawn for every selected slot, note clip or audio take, so
     ‹ › and Now / Queue are always in the same place.

     It is the tab's one `role="group"`, and its accessible name carries the
     clip's whole identity: channel, slot, and for a note clip the root and the
     painted pitch range. Only the lane and slot are painted. -->
{#snippet clipBar()}
  <div
    class="cpf-row clip-bar"
    role="group"
    aria-label={audioOnly
      ? `channel ${editLane + 1} slot ${editSlot + 1}, audio take`
      : `channel ${editLane + 1} slot ${editSlot + 1}, root ${noteNameForMidi(
          clip.root,
        )}, showing ${noteNameForMidi(midiForDisplayRow(clip, editRows - 1))} to ${noteNameForMidi(
          midiForDisplayRow(clip, 0),
        )}`}
  >
    <button
      class="cpf-btn sq"
      title={`Previous slot in lane ${editLane + 1}. ${shortcutLabel('clip-jump')} goes back ${CLIP_SLOTS}.`}
      aria-label="previous slot in this lane"
      data-testid={`clipplayer-edit-prev-${nodeId}`}
      onclick={(e) => stepClip(-1, heldFor('clip-jump', e))}>‹</button
    >
    <span
      class="clip-id"
      data-lane={editLane}
      data-slot={editSlot}
      data-testid={`clipplayer-edit-id-${nodeId}`}
      ><span class="swatch" style={`background:${laneColor}`} aria-hidden="true"></span>L{editLane +
        1}·S{editSlot + 1}</span
    >
    <button
      class="cpf-btn sq"
      title={`Next slot in lane ${editLane + 1}. ${shortcutLabel('clip-jump')} goes on ${CLIP_SLOTS}.`}
      aria-label="next slot in this lane"
      data-testid={`clipplayer-edit-next-${nodeId}`}
      onclick={(e) => stepClip(1, heldFor('clip-jump', e))}>›</button
    >
    <span class="cpf-sp"></span>
    <!-- Launch the clip you are editing without leaving the editor. The
         face's only Now / Queue pair. -->
    <button
      class="cpf-btn"
      class:on={clipIsSounding}
      title="Jump into this clip NOW (immediate — ignores QNT)"
      disabled={!anyClip}
      data-testid="clipplayer-edit-now"
      onclick={() => queueClipplayerLane(nodeId, editLane, editSlot, true)}>NOW</button
    >
    <button
      class="cpf-btn"
      class:on={laneQueued(data, editLane) === editSlot}
      title="Queue this clip (drops in on the lane's next loop boundary)"
      disabled={!anyClip}
      data-testid="clipplayer-edit-queue"
      onclick={() => queueClipplayerLane(nodeId, editLane, editSlot, false)}>QUEUE</button
    >
  </div>
{/snippet}

{#if audioOnly}
  <!-- An audio take with no notes: there is no roll to draw, so the tab is the
       clip bar and the take. -->
  <div class="edit-clip" data-testid="clipplayer-face-audio-clip">{@render clipBar()}</div>
  <ClipplayerAudioPanel {nodeId} />
{:else}
<div class="edit-clip" class:pending data-testid="clipplayer-face-editor" data-pending={pending ? '1' : '0'}>
    {@render clipBar()}

    <!-- THE CLIP TOOLS. Every button shows its OWN current value as its
         caption. SCALE and LENGTH cycle on a click; ×2, DIV, per-lane SWING ±
         and the VEL modifier reuse the same helpers the Launchpad does. -->
    <div class="cpf-row tools" data-testid={`clipplayer-clip-ops-${nodeId}`}>
      <button
        class="cpf-btn"
        title="Cycle this clip's scale — the note rows are its degrees"
        data-testid={`clipplayer-face-scale-${nodeId}`}
        onclick={() => ensureThenEdit(() => cycleClipplayerClipScale(nodeId, selectedClip))}>{scaleLabel}</button
      >
      <button
        class="cpf-btn"
        title={`Cycle this clip's length in steps (now ${clip.lengthSteps})`}
        data-testid={`clipplayer-face-length-${nodeId}`}
        onclick={() => ensureThenEdit(() => cycleClipplayerClipLength(nodeId, selectedClip))}>{clip.lengthSteps}st</button
      >
      <button
        class="cpf-btn"
        title="DOUBLE — copy the clip's notes into a clip of twice the length"
        data-testid={`clipplayer-double-${nodeId}`}
        onclick={() => ensureThenEdit(() => doubleClipplayerClip(nodeId, selectedClip))}>×2</button
      >
      <button
        class="cpf-btn"
        title={`Clip-Div — this clip's own division (${clipDivLabel}), overrides the lane rate; latched at the loop boundary`}
        data-testid={`clipplayer-clipdiv-${nodeId}`}
        onclick={() => ensureThenEdit(() => cycleClipplayerClipDiv(nodeId, selectedClip))}>DIV {clipDivLabel}</button
      >
      <span class="swing" title={`Swing this lane (odd steps pushed late) — ${swingPct}%`}>
        <button
          class="cpf-btn sq"
          aria-label="swing down"
          data-testid={`clipplayer-swing-down-${nodeId}`}
          onclick={() => nudgeClipplayerLaneSwing(nodeId, selectedClip, -1)}>−</button
        >
        <span
          class="swing-val"
          class:on={!isSwingCentered(laneSwing(data, editLane))}
          data-testid={`clipplayer-swing-${nodeId}`}>SW {swingPct}</span
        >
        <button
          class="cpf-btn sq"
          aria-label="swing up"
          data-testid={`clipplayer-swing-up-${nodeId}`}
          onclick={() => nudgeClipplayerLaneSwing(nodeId, selectedClip, 1)}>+</button
        >
      </span>
      <button
        class="cpf-btn"
        class:on={velMode}
        aria-pressed={velMode}
        title={`VELOCITY mode — clicking a cell cycles its velocity. ${shortcutLabel('clip-velocity')} does the same for one click.`}
        data-testid={`clipplayer-velmode-${nodeId}`}
        onclick={() => (velMode = !velMode)}>VEL</button
      >
    </div>

    <!-- CUSTOM SCALE, and the note-row colour KEY beside it: which rows are C
         and which are F. The key is static captions over static swatches — a
         legend, not a readout. -->
    <div class="cpf-row tools">
      <button
        class="cpf-btn"
        class:on={pickingScale}
        aria-pressed={pickingScale}
        title="CUSTOM SCALE picker — reveal a checkbox per row to choose this lane's note set. Your screen only: the picker's open state is never shared or saved."
        data-testid={`clipplayer-customscale-${nodeId}`}
        onclick={() => (pickingScale = !pickingScale)}>SCALE…</button
      >
      <button
        class="cpf-btn"
        class:on={customScaleOn}
        disabled={!customScaleOn && customScaleNotes.length === 0}
        aria-pressed={customScaleOn}
        title={customScaleOn
          ? `Remove custom scale — unhide every row (the ${customScaleNotes.length}-note set is kept, so re-applying is one click)`
          : customScaleNotes.length === 0
            ? 'Apply custom scale — check one or more rows in the CUSTOM SCALE picker first'
            : `Apply custom scale — show ONLY the ${customScaleNotes.length} checked row(s) on this lane (face + Push/Launchpad). Hidden rows keep their notes and keep playing.`}
        data-testid={`clipplayer-customscale-apply-${nodeId}`}
        onclick={() => {
          const next = !customScaleOn;
          setClipplayerCustomScaleOn(nodeId, editLane, next);
          if (next) pickingScale = false;
        }}>{customScaleOn ? 'REMOVE SCALE' : 'APPLY SCALE'}</button
      >
      <span class="cpf-sp"></span>
      <span
        class="noterow-legend"
        aria-label="note-row colour key: c row, f row, other rows"
        data-testid="clipplayer-noterow-legend"
      >
        <span class="lg-row"><span class="lg-lbl">c</span><span class="lg-sw c" aria-hidden="true"></span></span>
        <span class="lg-row"><span class="lg-lbl">f</span><span class="lg-sw f" aria-hidden="true"></span></span>
        <span class="lg-row"><span class="lg-lbl">other</span><span class="lg-sw o" aria-hidden="true"></span></span>
      </span>
    </div>

    <div class="roll-scroll" data-testid="clipplayer-roll-scroll" bind:this={rollEl}>
      <div class="piano-roll" class:vel-mode={velMode} data-testid="clipplayer-pianoroll">
        {#each Array(editRows) as _r, row (row)}
          <div class="pr-row" data-roll-row={row}>
            {#if pickingScale}
              {@const rowMidi = midiForDisplayRow(clip, row)}
              <label class="scale-pick" title={`Include ${noteNameForMidi(rowMidi)} in this lane's custom scale`}>
                <input
                  type="checkbox"
                  checked={customScaleNotes.includes(rowMidi)}
                  onchange={() => toggleClipplayerScaleRow(nodeId, editLane, rowMidi)}
                  aria-label={`custom scale row ${noteNameForMidi(rowMidi)}`}
                  data-testid={`clipplayer-scalerow-${nodeId}-${rowMidi}`}
                />
                <span class="sp-lbl">{noteNameForMidi(rowMidi)}</span>
              </label>
            {/if}
            {#each Array(editCols) as _c, step (step)}
              {@const midi = midiForDisplayRow(clip, row)}
              {@const fill = noteCellFill(clip, step, midi)}
              {@const note = noteCovering(clip, step, midi)}
              {@const joinsPrevious = note && step > note.step}
              {@const joinsNext = note && step + 1 < note.step + (note.lengthSteps ?? 1)}
              <button
                class="cell"
                class:joined-left={!!joinsPrevious}
                class:joined-right={!!joinsNext}
                class:selected={!!note && selectedNote?.clip === selectedClip && selectedNote.step === note.step && selectedNote.midi === midi}
                class:note={fill !== ''}
                class:unstable={noteCellPitchUnstable(clip, step, midi)}
                class:playhead={step === curStep}
                class:beat={step % 4 === 0}
                class:crow={midi % 12 === 0}
                class:frow={midi % 12 === 5}
                style={fill ? `background:${fill}` : undefined}
                data-note-start={note?.step}
                data-step={step}
                data-row={row}
                data-midi={midi}
                aria-label={`step ${step} row ${row}`}
                title={cellTitle(clip, step, midi)}
                data-testid={`clipplayer-cell-${row}-${step}`}
                onclick={(e) => clickNote(e, step, midi)}
                oncontextmenu={(e) => openNoteMenu(e, step, row)}
              ></button>
            {/each}
          </div>
        {/each}
      </div>
    </div>
</div>

{#if hasTake}
  <ClipplayerAudioPanel {nodeId} />
{/if}

<!-- THE FOOT: the two ways to take things OUT of the clip. "Empty clip"
     removes its notes and its automation and keeps the clip; the pad menu's
     Clear on the Play tab deletes the clip itself. Different words for
     different results. -->
<div class="cpf-row foot">
  {#if editorHasAuto}
    <button
      class="cpf-btn auto on"
      title="Clear THIS clip's recorded automation (keeps the notes) — undoable"
      data-testid={`clipplayer-clear-auto-${nodeId}`}
      onclick={() => clearClipAutomation(nodeId, selectedClip)}>CLR AUTO</button
    >
  {/if}
  <button
    class="cpf-btn"
    title="Empty this clip — removes its notes AND its recorded automation, keeping the clip. Undoable."
    aria-label="empty this clip"
    disabled={pending}
    data-testid="clipplayer-clear"
    onclick={emptyClip}>EMPTY CLIP</button
  >
</div>
<ClipplayerClipMenu {nodeId} at={menu} onclose={() => (menu = null)} />
{/if}

<style>
  /* `contain: inline-size` is what keeps this tab at the width the shell gave
     the panel: the tool rows wrap and a long clip scrolls inside the roll's
     own box, instead of either one widening the whole faceplate.

     ⚠ NOT CALLED `.editor`. The dock styles its own page column with a global
     `.dock-faceplate .editor` rule (22 px of padding and its own scrollport),
     and this block used to carry that class name and inherit both by
     accident — the roll sat 22 px in from every other tab's content. */
  .edit-clip {
    display: grid;
    gap: 5px;
    width: 100%;
    min-width: 0;
    contain: inline-size;
  }
  /* A slot with NO clip yet draws its grid at reduced contrast — the same
     information the launch grid's empty pad carries, said once more where the
     writing happens. The first note commits the clip and the dimming lifts. */
  .edit-clip.pending .piano-roll {
    opacity: 0.62;
  }

  .edit-clip > :global(.cpf-row),
  .foot {
    margin-bottom: 0;
  }
  /* A pixel tighter than the shared row and button, so scale, length, ×2, DIV,
     swing and VEL fit on ONE row at the lane grid's width instead of VEL
     wrapping onto a row by itself. */
  .tools {
    flex-wrap: wrap;
    gap: 3px;
  }
  .tools .cpf-btn:not(.sq) {
    padding: 0 5px;
  }
  .foot {
    width: 100%;
  }

  /* Which clip this is: the lane's colour and "L n · S n". */
  .clip-id {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font: 600 10px var(--mono);
    font-variant-numeric: tabular-nums;
    color: #c9cfd8;
    white-space: nowrap;
  }
  .swatch {
    width: 8px;
    height: 8px;
    border-radius: 2px;
    flex: none;
  }

  .swing {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
  .swing-val {
    font: 700 max(9.5px, var(--text-floor)) var(--font);
    letter-spacing: 0;
    color: var(--ink-faint);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .swing-val.on {
    color: #38d3c8;
  }

  .noterow-legend {
    display: inline-flex;
    gap: 7px;
    font-size: max(9px, var(--text-floor));
    color: rgb(255 255 255 / 0.42);
  }
  .lg-row {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .lg-sw {
    width: 10px;
    height: 8px;
    border-radius: 1px;
    display: inline-block;
  }
  /* The EXACT grid colours the roll paints, so the key cannot drift from it. */
  .lg-sw.c {
    background: #2e343c;
  }
  .lg-sw.f {
    background: #262626;
  }
  .lg-sw.o {
    background: #161616;
  }

  /* THE ONE SCROLLPORT. The card GREW to fit a 128-step clip (up to ~2,200 px);
     a dock band cannot, so the roll scrolls INSIDE its own box rather than
     making the faceplate scroll horizontally. Every row and every step is still
     rendered — nothing is paged away. */
  .roll-scroll {
    max-width: 100%;
    max-height: 260px;
    overflow: auto;
  }
  .piano-roll {
    display: grid;
    gap: 2px;
    width: max-content;
  }
  .pr-row {
    display: flex;
    gap: 2px;
  }
  .cell {
    width: 15px;
    height: 13px;
    flex: 0 0 auto;
    padding: 0;
    border: 1px solid rgb(255 255 255 / 0.06);
    border-radius: 2px;
    background: #161616;
    cursor: pointer;
  }
  .cell.beat {
    border-left-color: rgb(255 255 255 / 0.16);
  }
  .cell.crow {
    background: #2e343c;
  }
  .cell.frow {
    background: #262626;
  }
  /* PITCH PROBABILITY is a SHAPE, not a third colour: the cell already blends
     firing probability and play-every, and a third hue at 15×13 px is
     unreadable. The magnitude is in the tooltip and the menu's checkmark. */
  .cell.unstable {
    border-style: dashed;
  }
  .cell.joined-left {
    border-left: 0;
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
  }
  .cell.joined-right {
    width: 17px;
    margin-right: -2px;
    border-right: 0;
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
  }
  .cell.selected {
    border-top-color: #fff;
    border-bottom-color: #fff;
  }
  .cell.playhead {
    background: rgba(108, 170, 255, 0.22);
    border-color: var(--accent, #6cf);
  }
  .cell.note.playhead {
    border-color: var(--accent, #6cf);
  }
  .vel-mode .cell {
    cursor: ns-resize;
  }

  .scale-pick {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    width: 44px;
    flex: 0 0 auto;
    font-size: max(8px, var(--text-floor));
    color: rgb(255 255 255 / 0.42);
  }
  .scale-pick input {
    margin: 0;
  }
  .sp-lbl {
    font-variant-numeric: tabular-nums;
  }
</style>

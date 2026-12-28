<script lang="ts">
  // ClipplayerArrangeTimeline — the arrangement, drawn inline on the Arrange tab.
  //
  // A bar ruler over eight lane rows. Each block is one clip launch: it starts
  // where the launch landed and runs until the lane's next launch or stop. The
  // number on a block is the slot it launches; its colour is the lane's.
  //
  //   click a block   select it (click again to let go)
  //   drag a block    move it in time, snapped to the bar or the beat
  //   ‹ ›             step the selected block to the previous / next slot
  //   DELETE          remove the selected launch
  //   − +             make the loop one bar shorter / longer
  //
  // This is the same arrangement the full-window editor edits, through the same
  // functions (`clipplayer-arrange-edit.ts`). Nothing here keeps a copy of it:
  // a drag moves a local preview and writes ONCE, when the block is dropped.
  //
  // The playhead is the only thing that moves by itself. It is painted from
  // the shared frame ticker (`onMeterFrame`), which skips it while the timeline
  // is off screen, and it is subscribed only while the arrangement is driving
  // playback: a rack at rest does no per-frame work here.

  import { patch } from '$lib/graph/store';
  import { nodeVersion } from '$lib/graph/node-versions.svelte';
  import { useEngine } from '$lib/audio/engine-context';
  import { onMeterFrame } from '$lib/ui/meter-frame';
  import type { ModuleNode } from '$lib/graph/types';
  import type { ClipPlayerData } from '$lib/audio/modules/clip-types';
  import {
    commitMove,
    dragPreviewBeat,
    nudgeArrangeLength,
    removeBlock,
    stepBlockSlot,
    xToBeat,
  } from '../clipplayer-arrange-edit';
  import { clipplayerLaneViews } from './clipplayer-face-model';
  import {
    ARRANGE_LANES,
    arrangeTimelineView,
    findArrangeBlock,
    playheadPct,
    type ArrangeBlockView,
  } from './clipplayer-arrange-view';
  import './_clipplayer-face.css';

  interface Props {
    nodeId: string;
    /** Beats a dragged block snaps to: 4 (bar) or 1 (beat). */
    snapTo: number;
    /** Opens the full-window editor. */
    onOpenEditor: () => void;
  }
  let { nodeId, snapTo, onOpenEditor }: Props = $props();

  const engineCtx = useEngine();

  let live = $derived.by(() => ({
    v: nodeVersion(nodeId),
    n: patch.nodes[nodeId] as ModuleNode | undefined,
  }));
  let data = $derived(live.n?.data as ClipPlayerData | undefined);
  let view = $derived((live.v, arrangeTimelineView(data)));
  let laneColors = $derived((live.v, clipplayerLaneViews(data).map((l) => l.color)));
  let arrangeMode = $derived((live.v, data?.clipMode === 'arrangement'));

  // ── selection ────────────────────────────────────────────────────────────
  let sel = $state<{ lane: number; startBeat: number } | null>(null);
  let selected = $derived(findArrangeBlock(view, sel));
  const isSel = (b: ArrangeBlockView) => !!selected && selected.key === b.key;

  function toggleSelect(b: ArrangeBlockView) {
    sel = isSel(b) ? null : { lane: b.lane, startBeat: b.startBeat };
  }
  function stepSlot(dir: 1 | -1) {
    if (!selected) return;
    stepBlockSlot(nodeId, selected.lane, selected.startBeat, dir);
  }
  function deleteSelected() {
    if (!selected) return;
    removeBlock(nodeId, selected.lane, selected.startBeat);
    sel = null;
  }

  // ── drag to move: a local preview, ONE write on drop ─────────────────────
  let lanesEl: HTMLDivElement | null = $state(null);
  let drag = $state<{
    lane: number;
    startBeat: number;
    grabBeat: number;
    previewBeat: number;
    moved: boolean;
  } | null>(null);
  /** A drag ends with a click on the same block; that click must not also
   *  toggle the selection the drop just made. */
  let swallowClick = false;

  const isDragging = (b: ArrangeBlockView) =>
    !!drag && drag.lane === b.lane && Math.abs(drag.startBeat - b.startBeat) < 1e-6;

  function pointerBeat(ev: PointerEvent): number {
    const rect = lanesEl?.getBoundingClientRect();
    if (!rect) return 0;
    return xToBeat(ev.clientX - rect.left, rect.width, view.lengthBeats);
  }
  function onBlockDown(b: ArrangeBlockView, ev: PointerEvent) {
    if (ev.button !== 0) return;
    swallowClick = false;
    drag = {
      lane: b.lane,
      startBeat: b.startBeat,
      grabBeat: pointerBeat(ev),
      previewBeat: b.startBeat,
      moved: false,
    };
    (ev.currentTarget as Element).setPointerCapture?.(ev.pointerId);
  }
  function onBlockMove(ev: PointerEvent) {
    if (!drag) return;
    const previewBeat = dragPreviewBeat({
      startBeat: drag.startBeat,
      grabBeat: drag.grabBeat,
      pointerBeat: pointerBeat(ev),
      snapTo,
      lengthBeats: view.lengthBeats,
    });
    drag = {
      ...drag,
      previewBeat,
      moved: drag.moved || Math.abs(previewBeat - drag.startBeat) > 1e-6,
    };
  }
  function onBlockUp(ev: PointerEvent) {
    if (!drag) return;
    const d = drag;
    drag = null;
    try {
      (ev.currentTarget as Element).releasePointerCapture?.(ev.pointerId);
    } catch {
      /* the capture was already released */
    }
    if (!d.moved) return;
    swallowClick = true;
    if (Math.abs(d.previewBeat - d.startBeat) > 1e-6) {
      commitMove(nodeId, d.lane, d.startBeat, d.previewBeat, snapTo);
      // The block keeps its selection at the beat it landed on.
      sel = { lane: d.lane, startBeat: d.previewBeat };
    }
  }
  function onBlockCancel() {
    drag = null;
  }
  function onBlockClick(b: ArrangeBlockView) {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    toggleSelect(b);
  }

  // ── the playhead ─────────────────────────────────────────────────────────
  let headEl: HTMLSpanElement | null = $state(null);
  let headOn = $state(false);
  $effect(() => {
    const node = live.n;
    const lanes = lanesEl;
    const length = view.lengthBeats;
    if (!arrangeMode || !lanes || !node) {
      headOn = false;
      return;
    }
    const h = onMeterFrame(lanes, () => {
      const e = engineCtx.get();
      if (!e) return;
      const running = (e.read(node, 'transportRunning') as number | undefined) ?? 0;
      const on = running >= 0.5;
      if (on !== headOn) headOn = on;
      if (!on || !headEl) return;
      const beat = e.read(node, 'songBeat');
      if (typeof beat === 'number') headEl.style.left = `${playheadPct(beat, length)}%`;
    });
    return () => h.stop();
  });
</script>

<div class="timeline nodrag" data-testid={`clipplayer-arrange-timeline-${nodeId}`}>
  <div class="tl">
    <div class="ruler" aria-hidden="true">
      {#each view.ruler as r (r.bar)}
        <span style={`left:${r.leftPct}%`}>{r.bar}</span>
      {/each}
    </div>
    <div class="body">
      <div class="gutter" aria-hidden="true">
        {#each Array(ARRANGE_LANES) as _l, lane (lane)}
          <span class="lane-n" style={`--lane-color:${laneColors[lane] ?? '#3a3f47'}`}>{lane + 1}</span>
        {/each}
      </div>
      <div
        class="lanes"
        bind:this={lanesEl}
        role="group"
        aria-label={`arrangement, ${view.bars} ${view.bars === 1 ? 'bar' : 'bars'}, ${view.blocks.length} ${view.blocks.length === 1 ? 'block' : 'blocks'}`}
        data-bars={view.bars}
        data-blocks={view.blocks.length}
        data-testid={`clipplayer-arrange-tl-${nodeId}`}
        style={`--bar:${view.barPct}%`}
      >
        {#each Array(ARRANGE_LANES) as _l, lane (lane)}
          <div class="ln" data-lane={lane}>
            {#each view.blocks.filter((b) => b.lane === lane) as b (b.key)}
              {@const dragging = isDragging(b)}
              <button
                type="button"
                class="blk"
                class:sel={isSel(b)}
                class:dragging
                style={`left:${dragging && drag ? (drag.previewBeat / view.lengthBeats) * 100 : b.leftPct}%;width:calc(${b.widthPct}% - 1px);--lane-color:${laneColors[lane] ?? '#3a3f47'}`}
                title={`Lane ${lane + 1}, slot ${b.slot + 1}, bars ${b.firstBar}–${b.lastBar}. Click to select, drag to move.`}
                aria-label={`lane ${lane + 1} slot ${b.slot + 1} bars ${b.firstBar} to ${b.lastBar}`}
                aria-pressed={isSel(b)}
                data-lane={lane}
                data-slot={b.slot}
                data-start={b.startBeat}
                data-testid="clipplayer-arrange-block"
                onpointerdown={(ev) => onBlockDown(b, ev)}
                onpointermove={onBlockMove}
                onpointerup={onBlockUp}
                onpointercancel={onBlockCancel}
                onclick={() => onBlockClick(b)}>{b.slot + 1}</button
              >
            {/each}
          </div>
        {/each}
        <span
          class="head"
          bind:this={headEl}
          hidden={!headOn}
          aria-hidden="true"
          data-on={headOn ? '1' : '0'}
          data-testid={`clipplayer-arrange-playhead-${nodeId}`}
        ></span>
      </div>
    </div>
  </div>

  <!-- THE SELECTED BLOCK. One row: which block, its slot, delete. -->
  <div class="cpf-row sel-row" data-testid={`clipplayer-arrange-sel-${nodeId}`}>
    {#if selected}
      <span class="which">
        <span class="dot" style={`--lane-color:${laneColors[selected.lane] ?? '#3a3f47'}`}></span>
        L{selected.lane + 1} · BARS {selected.firstBar}–{selected.lastBar}
      </span>
      <span class="cpf-sp"></span>
      <button
        type="button"
        class="cpf-btn sq"
        title="Previous slot"
        aria-label="previous slot"
        data-testid={`clipplayer-arrange-slot-prev-${nodeId}`}
        onclick={() => stepSlot(-1)}>‹</button
      >
      <span class="slot" data-testid={`clipplayer-arrange-slot-${nodeId}`}>SLOT {selected.slot + 1}</span>
      <button
        type="button"
        class="cpf-btn sq"
        title="Next slot"
        aria-label="next slot"
        data-testid={`clipplayer-arrange-slot-next-${nodeId}`}
        onclick={() => stepSlot(1)}>›</button
      >
      <button
        type="button"
        class="cpf-btn"
        title="Delete this launch. The clip before it in the lane plays on."
        data-testid={`clipplayer-arrange-del-${nodeId}`}
        onclick={deleteSelected}>DELETE</button
      >
    {:else if view.blocks.length > 0}
      <span class="cpf-msg hint">Select a block to edit it. Drag to move.</span>
    {/if}
  </div>

  <div class="cpf-row">
    <span class="cpf-cap dim">LENGTH</span>
    <span class="cpf-step">
      <button
        type="button"
        title="Shorten the loop by a bar"
        aria-label="shorten the arrangement by a bar"
        data-testid={`clipplayer-arrange-shorten-${nodeId}`}
        onclick={() => nudgeArrangeLength(nodeId, -1)}>−</button
      >
      <output data-testid={`clipplayer-arrange-bars-${nodeId}`}>{view.bars}</output>
      <button
        type="button"
        title="Lengthen the loop by a bar"
        aria-label="lengthen the arrangement by a bar"
        data-testid={`clipplayer-arrange-lengthen-${nodeId}`}
        onclick={() => nudgeArrangeLength(nodeId, 1)}>+</button
      >
    </span>
    <span class="cpf-cap dim">BARS</span>
    <span class="cpf-sp"></span>
    <button
      type="button"
      class="cpf-btn"
      title="Open the full-window arranger editor"
      data-testid={`clipplayer-arrange-open-${nodeId}`}
      onclick={onOpenEditor}>FULL EDITOR ⤢</button
    >
  </div>
</div>

<style>
  .timeline {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  .tl {
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--module-bg-deep);
    padding: 3px 3px 4px;
  }
  /* The ruler sits over the lanes only, so it starts after the lane gutter. */
  .ruler {
    position: relative;
    height: 11px;
    margin-left: 14px;
    font: 600 var(--text-floor)/1 var(--mono);
    color: var(--ink-faint);
  }
  .ruler span {
    position: absolute;
    top: 0;
  }
  .body {
    display: grid;
    grid-template-columns: 12px minmax(0, 1fr);
    gap: 2px;
  }
  .gutter,
  .lanes {
    display: grid;
    grid-auto-rows: 15px;
    gap: 2px;
  }
  .lane-n {
    border-radius: 2px;
    background: var(--lane-color);
    color: rgb(0 0 0 / 0.72);
    font: 700 max(8px, var(--text-floor)) var(--mono);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .lanes {
    position: relative;
    touch-action: none;
  }
  /* Lane rows with a faint line at every bar. */
  .ln {
    position: relative;
    background: repeating-linear-gradient(
      90deg,
      #1b1e23 0 calc(var(--bar) - 1px),
      #0a0c0f calc(var(--bar) - 1px) var(--bar)
    );
  }
  .blk {
    appearance: none;
    position: absolute;
    top: 0;
    bottom: 0;
    min-width: 5px;
    border-radius: 2px;
    border: 1px solid rgb(0 0 0 / 0.4);
    background: var(--lane-color);
    font: 700 max(8px, var(--text-floor)) var(--mono);
    color: rgb(0 0 0 / 0.78);
    display: flex;
    align-items: center;
    padding: 0 0 0 3px;
    overflow: hidden;
    cursor: grab;
    touch-action: none;
  }
  .blk.sel {
    outline: 2px solid #fff;
    outline-offset: -1px;
    z-index: 1;
  }
  .blk.dragging {
    cursor: grabbing;
    opacity: 0.85;
    outline: 2px solid #fff;
    outline-offset: -1px;
    z-index: 2;
  }
  .head {
    position: absolute;
    top: -2px;
    bottom: -2px;
    width: 1px;
    background: #fff;
    box-shadow: 0 0 4px #fff;
    pointer-events: none;
    z-index: 3;
  }
  .sel-row {
    min-height: 22px;
    margin-bottom: 0;
  }
  .which,
  .slot {
    font: 600 max(9.5px, var(--text-floor)) var(--mono);
    letter-spacing: 0;
    color: #c9cfd8;
    white-space: nowrap;
  }
  .dot {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 2px;
    background: var(--lane-color);
    margin-right: 4px;
  }
  .hint {
    margin-top: 0;
  }
</style>

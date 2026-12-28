<script lang="ts">
  // ClipplayerScenePanel — the ARRANGE tab, and the `clipplayer-scene-repeat`
  // family's cell (owner-accepted design, 2026-12-19).
  //
  // The tab is the arranger. Top to bottom:
  //
  //   PLAYS FROM     Session | Arrangement — the one switch for what drives
  //                  playback. It replaces two header buttons that both read
  //                  SES and wrote the same field.
  //   ● mode + SNAP  what the header's record button does to the take that is
  //                  already there (Replace | Overdub), and what a dragged
  //                  block snaps to (Bar | Beat).
  //   THE TIMELINE   `ClipplayerArrangeTimeline`: the recorded launches as
  //                  blocks, with select / slot / delete / drag / length.
  //   one line       how to fill it, or that it is recording now.
  //   SCENE CHAIN    the sixteen scene repeat counts. A scene with a count hands
  //                  over to the next scene with content after that many
  //                  passes. Click cycles ∞ → 2 → 3 → 4 → 8 → ∞. While a scene
  //                  counts, its button shows the pass it is on (2/4).
  //   PRINT          collapsed. The printed song: the notes that actually
  //                  sounded. Nothing about it is deleted; it moved here from
  //                  the header.
  //
  // The header keeps the record button itself (`data.recording`), because a
  // performance has to be recordable while the Play tab is showing.
  //
  // ⚠ THE CLICK CYCLE IS IMPORTED, not re-typed: `cycleClipplayerSceneRepeat`
  // is the same gesture the Launchpad mirrors.
  //
  // ⚠ THE OLD TOGGLES' TEST IDS ARE GONE, NOT REUSED. `clipplayer-mode-{id}`,
  // `clipplayer-recmode-{id}` and `clipplayer-song2-recmode-{id}` each named a
  // one-button toggle. Each is now a two-button switch with an id per side
  // (`…-session-` / `…-arrangement-`, `…-replace-` / `…-overdub-`), and the
  // group around them carries a different id (`…-switch-{id}`), so a test
  // written against a toggle fails to find it instead of clicking a group.
  //
  // ⚠ NO SCENE LAUNCH BUTTON HERE. The old scenes band carried a second ▶ per
  // scene that called the same function as the launch grid's own. It is gone;
  // scenes are launched from the Play tab.
  //
  // ⚠ SCENE PROGRESS IS ENGINE STATE. The engine exposes the counting scene's
  // slot and its completed passes (`sceneRepeat:slot`, `sceneRepeat:done`;
  // plain reads, nothing is consumed). They are polled from the shared frame
  // ticker, only while some scene has a finite count, and only while the chain
  // is on screen. With every scene on ∞ nothing can count, so nothing polls.

  import { patch } from '$lib/graph/store';
  import { nodeVersion } from '$lib/graph/node-versions.svelte';
  import { useEngine } from '$lib/audio/engine-context';
  import { onMeterFrame } from '$lib/ui/meter-frame';
  import type { ModuleNode } from '$lib/graph/types';
  import type { ClipPlayerData } from '$lib/audio/modules/clip-types';
  import { coerceSongRecState } from '$lib/audio/modules/clip-song';
  import ClipArrangeEditor from '../ClipArrangeEditor.svelte';
  import ClipplayerArrangeTimeline from './ClipplayerArrangeTimeline.svelte';
  import {
    arrangeTimelineView,
    printView,
    sceneChainItems,
    type SceneCounting,
  } from './clipplayer-arrange-view';
  import {
    cycleClipplayerSceneRepeat,
    toggleClipplayerSongRec,
    toggleClipplayerSongRecMode,
    writeClipplayerData,
  } from './clipplayer-face-actions';
  import './_clipplayer-face.css';

  interface Props {
    nodeId: string;
  }
  let { nodeId }: Props = $props();

  const engineCtx = useEngine();

  let live = $derived.by(() => ({
    v: nodeVersion(nodeId),
    n: patch.nodes[nodeId] as ModuleNode | undefined,
  }));
  let data = $derived(live.n?.data as ClipPlayerData | undefined);

  // ── what drives playback ─────────────────────────────────────────────────
  // Three stored values: 'session' (the default, also when absent),
  // 'arrangement', and 'song' (the print is playing; see the Print section).
  let clipMode = $derived(
    (live.v,
    data?.clipMode === 'arrangement' ? 'arrangement' : data?.clipMode === 'song' ? 'song' : 'session'),
  );
  const setClipMode = (mode: 'session' | 'arrangement') =>
    writeClipplayerData(nodeId, (d) => {
      d.clipMode = mode;
    });

  // ── the arrangement recorder ─────────────────────────────────────────────
  let recording = $derived((live.v, data?.recording === true));
  let recordMode = $derived((live.v, data?.recordMode === 'overdub' ? 'overdub' : 'replace'));
  const setRecordMode = (mode: 'replace' | 'overdub') =>
    writeClipplayerData(nodeId, (d) => {
      d.recordMode = mode;
    });

  /** What a dragged block snaps to. Yours only: not stored, not shared. */
  let snapBar = $state(true);
  let snapTo = $derived(snapBar ? 4 : 1);

  let hasBlocks = $derived((live.v, arrangeTimelineView(data).blocks.length > 0));
  let fillLine = $derived(
    recording
      ? 'Recording. Every clip you launch on the Play tab lands here as a block.'
      : clipMode === 'song'
        ? 'The print is playing. Pick Session or Arrangement above to go back.'
        : !hasBlocks
          ? 'Press ● in the header, then launch clips on the Play tab to fill the timeline.'
          : recordMode === 'overdub'
            ? '● in the header adds what you launch to this take.'
            : '● in the header records a new take over this one.',
  );

  let editorOpen = $state(false);

  // ── the scene chain ──────────────────────────────────────────────────────
  let counting = $state<SceneCounting | null>(null);
  let scenes = $derived((live.v, sceneChainItems(data, counting)));
  /** Read off the stored counts, not off `scenes`, so the poll below does not
   *  depend on the state it writes. */
  let anyFinite = $derived((live.v, sceneChainItems(data, null).some((s) => s.count > 0)));
  let chainEl: HTMLDivElement | null = $state(null);
  $effect(() => {
    const node = live.n;
    const el = chainEl;
    if (!anyFinite || !el || !node) {
      counting = null;
      return;
    }
    const h = onMeterFrame(el, () => {
      const e = engineCtx.get();
      if (!e) return;
      const slot = e.read(node, 'sceneRepeat:slot');
      if (typeof slot !== 'number' || slot < 0) {
        if (counting !== null) counting = null;
        return;
      }
      const done = e.read(node, 'sceneRepeat:done');
      const d = typeof done === 'number' ? Math.trunc(done) : 0;
      if (!counting || counting.slot !== slot || counting.done !== d) counting = { slot, done: d };
    });
    return () => h.stop();
  });

  // ── the print ────────────────────────────────────────────────────────────
  let songMode = $derived(clipMode === 'song');
  let songRecArmed = $derived((live.v, coerceSongRecState(data?.songRec)?.armed === true));
  let songRecMode = $derived(
    (live.v, coerceSongRecState(data?.songRec)?.mode === 'overdub' ? 'overdub' : 'replace'),
  );
  let print = $derived((live.v, printView(data)));
  const toggleSongMode = () =>
    writeClipplayerData(nodeId, (d) => {
      d.clipMode = d.clipMode === 'song' ? 'session' : 'song';
    });
  /** The stored mode only has a toggle (`toggleClipplayerSongRecMode`), so a
   *  two-way switch presses it only when the other side is the one showing. */
  const setSongRecMode = (mode: 'replace' | 'overdub') => {
    if (songRecMode !== mode) toggleClipplayerSongRecMode(nodeId);
  };
</script>

<div class="arrange" data-testid="clipplayer-face-arrange" data-clip-mode={clipMode}>
  <div class="cpf-row">
    <span class="cpf-cap dim">PLAYS FROM</span>
    <span
      class="cpf-seg"
      role="group"
      aria-label="what drives playback"
      data-mode={clipMode}
      data-testid={`clipplayer-plays-${nodeId}`}
    >
      <button
        type="button"
        class:on={clipMode === 'session'}
        aria-pressed={clipMode === 'session'}
        title="SESSION — launch clips live."
        data-testid={`clipplayer-plays-session-${nodeId}`}
        onclick={() => setClipMode('session')}>SESSION</button
      >
      <button
        type="button"
        class:on={clipMode === 'arrangement'}
        aria-pressed={clipMode === 'arrangement'}
        title="ARRANGEMENT (experimental) — play the recorded song."
        data-testid={`clipplayer-plays-arrangement-${nodeId}`}
        onclick={() => setClipMode('arrangement')}>ARRANGEMENT</button
      >
    </span>
  </div>

  <div class="cpf-row">
    <span
      class="rec-dot"
      class:on={recording}
      title={recording
        ? 'The header record button is recording clip launches into this timeline.'
        : 'What the header record button does to the take that is already here.'}
      aria-hidden="true">●</span
    >
    <span
      class="cpf-seg"
      role="group"
      aria-label="arrangement record mode"
      data-mode={recordMode}
      data-testid={`clipplayer-recmode-switch-${nodeId}`}
    >
      <button
        type="button"
        class:on={recordMode === 'replace'}
        aria-pressed={recordMode === 'replace'}
        title="REPLACE — arranger record clears + records fresh."
        data-testid={`clipplayer-recmode-replace-${nodeId}`}
        onclick={() => setRecordMode('replace')}>REPLACE</button
      >
      <button
        type="button"
        class:on={recordMode === 'overdub'}
        aria-pressed={recordMode === 'overdub'}
        title="OVERDUB — arranger record keeps the take + merges new launches."
        data-testid={`clipplayer-recmode-overdub-${nodeId}`}
        onclick={() => setRecordMode('overdub')}>OVERDUB</button
      >
    </span>
    <span class="cpf-sp"></span>
    <span class="cpf-cap dim">SNAP</span>
    <span class="cpf-seg" role="group" aria-label="snap dragged blocks to">
      <button
        type="button"
        class:on={snapBar}
        aria-pressed={snapBar}
        title="Dragged blocks snap to the bar (4 beats)"
        data-testid={`clipplayer-arrange-snap-bar-${nodeId}`}
        onclick={() => (snapBar = true)}>BAR</button
      >
      <button
        type="button"
        class:on={!snapBar}
        aria-pressed={!snapBar}
        title="Dragged blocks snap to the beat"
        data-testid={`clipplayer-arrange-snap-beat-${nodeId}`}
        onclick={() => (snapBar = false)}>BEAT</button
      >
    </span>
  </div>

  <ClipplayerArrangeTimeline {nodeId} {snapTo} onOpenEditor={() => (editorOpen = true)} />

  <div
    class="cpf-msg"
    class:live={recording}
    data-recording={recording ? '1' : '0'}
    data-testid={`clipplayer-arrange-msg-${nodeId}`}
  >
    {fillLine}
  </div>

  <div class="cpf-card">
    <h4>SCENE CHAIN · SESSION ONLY</h4>
    <div
      class="chain"
      bind:this={chainEl}
      data-testid="clipplayer-face-scene-row"
      role="group"
      aria-label="scene repeats"
    >
      {#each scenes as s (s.slot)}
        <span class="it" class:cur={s.counting}>
          <span class="n" aria-hidden="true">{s.slot + 1}</span>
          <button
            type="button"
            class="cpf-cell rep"
            class:finite={s.count > 0}
            title={s.count === 0
              ? `Scene ${s.slot + 1} repeats forever. Click to set a finite count — after that many passes of the scene's longest clip the player auto-advances to the next content scene.`
              : `Scene ${s.slot + 1} plays ${s.count} times, then auto-advances to the next content scene. Click to change.`}
            aria-label={`scene ${s.slot + 1} repeats ${s.count === 0 ? 'infinite' : s.count} — click to change`}
            data-slot={s.slot}
            data-repeat={s.count}
            data-counting={s.counting ? '1' : '0'}
            data-testid={`clipplayer-scene-repeat-${s.slot}`}
            onclick={() => cycleClipplayerSceneRepeat(nodeId, s.slot)}>{s.label}</button
          >
        </span>
      {/each}
    </div>
    <div class="cpf-msg">A scene with a count moves on to the next scene after that many passes.</div>
  </div>

  <details class="print" data-testid={`clipplayer-print-${nodeId}`}>
    <summary>
      <span class="cpf-led" class:g={songMode} class:r={songRecArmed && !songMode} aria-hidden="true"></span>
      PRINT · NOTES AS PLAYED ·
      <span
        data-notes={print.notes}
        data-bars={print.bars}
        data-has={print.hasAny ? '1' : '0'}
        data-testid={`clipplayer-song2-info-${nodeId}`}>{print.summary}</span
      >
    </summary>
    <div class="cpf-msg">
      Records the notes that actually sounded, after probability and swing. No editor yet.
    </div>
    <div class="cpf-row print-row">
      <button
        type="button"
        class="cpf-btn"
        class:on={songMode}
        aria-pressed={songMode}
        title={songMode
          ? 'SONG playback (authoritative) — song time drives the printed channels out the lane outputs; clips do not launch live. Click for SESSION.'
          : 'SESSION — launch clips live (perform + PRINT here under SONG-REC). Click to PLAY the recorded SONG.'}
        data-testid={`clipplayer-song2-mode-${nodeId}`}
        onclick={toggleSongMode}>PLAY PRINT</button
      >
      <button
        type="button"
        class="cpf-btn rec"
        class:on={songRecArmed}
        aria-pressed={songRecArmed}
        title={songRecArmed
          ? 'SONG-REC armed — perform in SESSION and the concrete result PRINTS to the song channels. Click to disarm (punch out).'
          : `SONG-REC (${songRecMode === 'overdub' ? 'OVERDUB' : 'REPLACE'}): arm, then perform in SESSION to PRINT into the song.`}
        data-testid={`clipplayer-song2-rec-${nodeId}`}
        onclick={() => toggleClipplayerSongRec(nodeId)}>● PRINT</button
      >
      <span
        class="cpf-seg"
        role="group"
        aria-label="print record mode"
        data-mode={songRecMode}
        data-testid={`clipplayer-song2-recmode-switch-${nodeId}`}
      >
        <button
          type="button"
          class:on={songRecMode === 'replace'}
          aria-pressed={songRecMode === 'replace'}
          title="REPLACE — SONG-REC clears + prints fresh."
          data-testid={`clipplayer-song2-recmode-replace-${nodeId}`}
          onclick={() => setSongRecMode('replace')}>REPLACE</button
        >
        <button
          type="button"
          class:on={songRecMode === 'overdub'}
          aria-pressed={songRecMode === 'overdub'}
          title="OVERDUB — SONG-REC keeps the take + merges new performance."
          data-testid={`clipplayer-song2-recmode-overdub-${nodeId}`}
          onclick={() => setSongRecMode('overdub')}>OVERDUB</button
        >
      </span>
    </div>
  </details>
</div>

{#if editorOpen}
  <ClipArrangeEditor id={nodeId} node={live.n} onClose={() => (editorOpen = false)} />
{/if}

<style>
  /* As wide as the lane grid on the other tabs (35 + 8 × 28 + 8 × 3), so the
     faceplate does not change width when the tab changes. */
  .arrange {
    width: 283px;
    max-width: 100%;
    min-width: 0;
  }
  .rec-dot {
    width: 12px;
    text-align: center;
    font-size: 10px;
    line-height: 1;
    color: var(--ink-faint);
  }
  .rec-dot.on {
    color: #ff5a5f;
  }
  .arrange > .cpf-msg {
    margin: 4px 0 0;
  }
  .chain {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
  }
  .it {
    display: flex;
    align-items: center;
    gap: 4px;
    font: 600 max(9.5px, var(--text-floor)) var(--mono);
    color: #9aa2ad;
  }
  .it.cur {
    color: var(--text);
  }
  .n {
    width: 12px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .rep {
    width: 34px;
    height: 20px;
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
  }
  /* A count is the state worth seeing across sixteen scenes; ∞ stays quiet. */
  .rep.finite {
    background: #4a3a12;
    border-color: #ffb347;
    color: #ffe9c2;
  }
  .it.cur .rep {
    border-color: #fff;
    color: #fff;
  }
  .print {
    margin-top: 8px;
    border: 1px dashed var(--border-strong);
    border-radius: 6px;
    padding: 5px 8px;
  }
  .print summary {
    font: 700 max(8.5px, var(--text-floor)) var(--mono);
    letter-spacing: 0;
    color: var(--ink-faint);
    cursor: pointer;
    text-transform: uppercase;
  }
  .print summary .cpf-led {
    display: inline-block;
    margin-right: 3px;
    vertical-align: middle;
  }
  .print .cpf-msg {
    margin-top: 4px;
  }
  .print-row {
    margin: 6px 0 0;
    flex-wrap: wrap;
  }
</style>

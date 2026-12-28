<script lang="ts">
  // ClipplayerMonoPanel — the `clipplayer-mono` family's cell, and the top of
  // the SETUP tab's lane grid: the numbered lane chips, the COLOUR row and the
  // VOICES row (owner-accepted design, 2026-12-19). `ClipplayerRatePanel` sits
  // directly under it and continues the same grid with the RATE row.
  //
  // ⚠ EIGHT AT ONCE, NOT ONE FOR A "SELECTED" LANE, and that is the whole
  // reason this is a panel rather than a `toggle` cell. A shell cell binds ONE
  // control; kria's per-track cells solve that by reading a SELECTED track out
  // of `node.data`. A launcher cannot: the thing a player does here is compare
  // the eight lanes against each other, and a face that shows one lane's badge
  // and hides the other seven is a functional loss dressed as tidiness.
  //
  // ── COLOUR ──────────────────────────────────────────────────────────────
  //
  // ⚠ THIS ROW IS THE ONLY WRITER IN THE APP OF `node.data.laneColor`, which
  // the shell reads live to paint the mixmstrs face's channel accents (and
  // which tints the lane's pads here and on the Launchpad). It used to sit in
  // the launch grid's header; the lane chip on the Play tab is now a label and
  // the colour is picked here. Dropping it would freeze every channel accent
  // in the rack at its default, with no gate able to see it.
  //
  // ── VOICES ──────────────────────────────────────────────────────────────
  //
  // ⚠ MONOPHONY IS AN EDIT-TIME CONSTRAINT AND THE ENGINE NEVER READS IT.
  // `laneMono` is consumed by the editor, the monome control and `toggleNoteAt`
  // only: on ADD, MONO clears every note whose span covers the column and
  // places one (replace-on-add); POLY caps the column at the poly cable's voice
  // width and steals the oldest. Playback plays whatever the column holds.
  //
  // The button says MONO or POLY in words. (It used to show `1` and `∑`, which
  // needed a tooltip to read.) The tooltip INTERPOLATES `POLY_CHANNEL_PAIRS`
  // rather than restating a number: a literal "5" once drifted from a
  // long-dead cable width.

  import './_clipplayer-face.css';
  import { patch } from '$lib/graph/store';
  import { nodeVersion } from '$lib/graph/node-versions.svelte';
  import type { ModuleNode } from '$lib/graph/types';
  import type { ClipPlayerData } from '$lib/audio/modules/clip-types';
  import { POLY_CHANNEL_PAIRS } from '$lib/audio/poly';
  import { clipplayerLaneViews } from './clipplayer-face-model';
  import { setClipplayerLaneColor, toggleClipplayerLaneMono } from './clipplayer-face-actions';

  interface Props {
    nodeId: string;
  }
  let { nodeId }: Props = $props();

  let live = $derived.by(() => ({
    v: nodeVersion(nodeId),
    d: (patch.nodes[nodeId] as ModuleNode | undefined)?.data as ClipPlayerData | undefined,
  }));
  let lanes = $derived(clipplayerLaneViews(live.d));
</script>

<div class="cpf-grid" data-testid="clipplayer-face-mono-row" role="group" aria-label="lane colour and voices">
  <span></span>
  {#each lanes as l (l.lane)}
    <span class="cpf-chip" style={`--lane-color:${l.color}`}>{l.lane + 1}</span>
  {/each}

  <span class="cpf-lab">colour</span>
  {#each lanes as l (l.lane)}
    <input
      class="lane-color"
      type="color"
      value={l.color}
      title={`Channel ${l.lane + 1} clip colour — tints its whole column, its Launchpad pads and every mixmstrs channel accent bound to this lane`}
      aria-label={`channel ${l.lane + 1} colour`}
      data-lane={l.lane}
      data-testid={`clipplayer-color-${l.lane}`}
      oninput={(e) => setClipplayerLaneColor(nodeId, l.lane, e.currentTarget.value)}
    />
  {/each}

  <span class="cpf-lab">voices</span>
  {#each lanes as l (l.lane)}
    <button
      class="cpf-cell voices"
      aria-pressed={l.mono}
      aria-label={`channel ${l.lane + 1} ${l.mono ? 'mono' : 'poly'}`}
      title={l.mono
        ? `Channel ${l.lane + 1} is MONO — one note per column (adding a note replaces the one under it). Click for POLY.`
        : `Channel ${l.lane + 1} is POLY — notes stack into a chord, up to the poly cable's ${POLY_CHANNEL_PAIRS} voices. Click for MONO.`}
      data-lane={l.lane}
      data-mono={l.mono ? '1' : '0'}
      data-testid={`clipplayer-mono-${l.lane}`}
      onclick={() => toggleClipplayerLaneMono(nodeId, l.lane)}>{l.mono ? 'MONO' : 'POLY'}</button
    >
  {/each}
</div>

<style>
  /* The lane's colour, as a flat chip you click to change it. */
  .lane-color {
    display: block;
    width: 100%;
    height: 22px;
    padding: 0;
    border: 1px solid rgb(0 0 0 / 0.3);
    border-radius: 4px;
    background: none;
    cursor: pointer;
  }
  /* Chrome/Safari draw their own swatch chrome inside the control; strip it so
     the row reads as eight flat colour chips. */
  .lane-color::-webkit-color-swatch-wrapper {
    padding: 0;
  }
  .lane-color::-webkit-color-swatch {
    border: none;
    border-radius: 3px;
  }
  .lane-color::-moz-color-swatch {
    border: none;
    border-radius: 3px;
  }
  /* Four letters in a 28 px lane column. */
  .voices {
    font: 600 var(--text-floor) var(--mono);
    letter-spacing: 0;
  }
</style>

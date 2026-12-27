<script lang="ts">
  // ClipplayerRatePanel — the `clipplayer-rate` family's cell, and the rest of
  // the SETUP tab's lane grid: the RATE row, drawn on the same columns as the
  // COLOUR and VOICES rows above it (`ClipplayerMonoPanel`), and the DEVICES
  // card underneath (owner-accepted design, 2026-12-19).
  //
  // ── RATE ────────────────────────────────────────────────────────────────
  //
  // Each button divides or multiplies that lane's step rate off the GLOBAL
  // STEP grid (1/8 · 1/4 · 1/2 · 1 · 2x · 4x) — polyrhythms without leaving
  // the surface. All lanes count from a shared phase origin (transport start
  // or RESET), so a divided lane stays locked to the others rather than
  // drifting.
  //
  // ⚠ EIGHT AT ONCE — the same argument the voices row makes: the reason to
  // look at this control is to see which lanes are OFF the grid, which is a
  // comparison across all eight.
  //
  // ⚠ THE ROSTER IS IMPORTED, NEVER RE-TYPED. `RATE_LABELS` is the same array
  // the engine indexes with `RATE_MULTS` and the Launchpad's per-lane RATE row
  // paints; a local copy would let this surface offer a division the clock does
  // not implement.
  //
  // ⚠ A CYCLING BUTTON, NOT A `<select>`, AND THE REASON IS THE GATE RATHER
  // THAN TASTE. A panel cell declares an operability probe, and the sweep's
  // only interactions are CLICK and DRAG — clicking a native `<select>` opens
  // a menu the harness cannot commit, so a select row is a cell that cannot be
  // proven alive. The Launchpad deck's per-lane RATE row is "tap to cycle up",
  // so the face and the hardware perform the same gesture. Shift-click (or
  // right-click) cycles DOWN, so any of the six values is at most three clicks
  // away in either direction.
  //
  // ── DEVICES ─────────────────────────────────────────────────────────────
  //
  // Two controls that left the header because they are set once, not played:
  //
  //   · MONOME GRID — connect a monome grid over WebSerial and bind it to THIS
  //     clip player; click again to release it. Disabled where the browser has
  //     no WebSerial.
  //   · RESET — send every playing lane back to step 1 and re-anchor the shared
  //     rate-phase origin. ⚠ ITS MIDI BINDING IS DOCUMENTED AND PERSISTED (the
  //     keys live in localStorage as `${nodeId}:reset`), so it stays wrapped in
  //     the same `MidiAssignButton` on the same `paramId`. A bare button here
  //     would silently orphan every saved binding. The module's `reset` trigger
  //     INPUT is the engine's and is untouched by where this button sits.
  //
  // Neither is a shell cell: neither has a ParamDef, and neither has a gesture
  // the operability sweep could prove on a fresh node (a serial port prompt;
  // a nonce bump with nothing playing).

  import { heldFor, shortcutLabel } from '$lib/graph/shortcuts';
  import './_clipplayer-face.css';
  import { patch } from '$lib/graph/store';
  import { nodeVersion } from '$lib/graph/node-versions.svelte';
  import type { ModuleNode } from '$lib/graph/types';
  import type { ClipPlayerData } from '$lib/audio/modules/clip-types';
  import { RATE_DEFAULT_INDEX, RATE_LABELS } from '$lib/audio/modules/clip-clock';
  import MidiAssignButton from '$lib/ui/controls/MidiAssignButton.svelte';
  import {
    serialAvailable as gridSerialAvailable,
    connect as gridConnect,
    isConnected as gridIsConnected,
    connectedRune as gridConnectedRune,
  } from '$lib/control/monome/monome-device.svelte';
  import {
    bindGridToClip,
    unbindGrid,
    boundClipNode,
    bindingRune,
  } from '$lib/control/monome/monome-control.svelte';
  import { clipplayerLaneViews } from './clipplayer-face-model';
  import { resetClipplayerLanes, setClipplayerLaneRate } from './clipplayer-face-actions';

  interface Props {
    nodeId: string;
  }
  let { nodeId }: Props = $props();

  let live = $derived.by(() => ({
    v: nodeVersion(nodeId),
    d: (patch.nodes[nodeId] as ModuleNode | undefined)?.data as ClipPlayerData | undefined,
  }));
  let lanes = $derived(clipplayerLaneViews(live.d));

  /** Step one lane's rate around the roster, wrapping in both directions. */
  function cycle(lane: number, cur: number, dir: 1 | -1) {
    const n = RATE_LABELS.length;
    setClipplayerLaneRate(nodeId, lane, (cur + dir + n) % n);
  }

  // ── monome GRID bind ─────────────────────────────────────────────────────
  const gridSupported = gridSerialAvailable();
  let gridBoundHere = $derived((bindingRune(), gridConnectedRune(), boundClipNode() === nodeId));
  async function toggleGrid() {
    if (boundClipNode() === nodeId) {
      unbindGrid();
      return;
    }
    const ok = await gridConnect();
    if (ok || gridIsConnected()) bindGridToClip(nodeId);
  }
</script>

<div class="cpf-grid" data-testid="clipplayer-face-rate-row" role="group" aria-label="channel clock rate">
  <span class="cpf-lab">rate</span>
  {#each lanes as l (l.lane)}
    <button
      class="cpf-cell rate"
      class:offgrid={l.rate !== RATE_DEFAULT_INDEX}
      style={`--lane-color:${l.color}`}
      title={`Ch ${l.lane + 1} clock rate — ×/÷ the STEP grid (now ${l.rateLabel}). Click to cycle up, ${shortcutLabel('clip-rate-back')} or right-click to cycle down.`}
      aria-label={`channel ${l.lane + 1} clock rate ${l.rateLabel}`}
      data-lane={l.lane}
      data-rate={l.rate}
      data-testid={`clipplayer-rate-${l.lane}`}
      onclick={(e) => cycle(l.lane, l.rate, heldFor('clip-rate-back', e) ? -1 : 1)}
      oncontextmenu={(e) => {
        e.preventDefault();
        cycle(l.lane, l.rate, -1);
      }}>{l.rateLabel}</button
    >
  {/each}
</div>

<div class="cpf-card devices" data-testid="clipplayer-face-devices">
  <h4>devices</h4>
  <div class="cpf-row">
    <button
      class="cpf-btn"
      class:on={gridBoundHere}
      disabled={!gridSupported}
      aria-pressed={gridBoundHere}
      title={!gridSupported
        ? 'monome grid needs WebSerial (Chromium only)'
        : gridBoundHere
          ? 'Disconnect monome grid'
          : 'Connect a monome grid to launch clips'}
      data-testid={`clipplayer-grid-${nodeId}`}
      onclick={toggleGrid}>MONOME GRID{gridBoundHere ? ' · BOUND' : ''}</button
    >
    <span class="cpf-sp"></span>
    <MidiAssignButton moduleId={nodeId} paramId="reset" label="RESET" momentary={false} onToggle={() => resetClipplayerLanes(nodeId)}>
      <button
        class="cpf-btn"
        title="Reset all active clips to step 1 (re-anchors lane clock phase; queued launches keep). Right-click to MIDI-assign."
        data-testid="clipplayer-reset"
        onclick={() => resetClipplayerLanes(nodeId)}>RESET</button
      >
    </MidiAssignButton>
  </div>
</div>

<style>
  /* A lane that is NOT on the STEP grid is the whole reason to look at this
     row, so it is the state that gets the lane's colour. */
  .rate.offgrid {
    color: #fff;
    border-color: var(--lane-color);
    background: color-mix(in srgb, var(--lane-color) 26%, transparent);
  }
  /* The card is exactly as wide as the lane grid above it. */
  .devices {
    width: 100%;
    margin-top: 4px;
  }
  .devices > :global(.cpf-row) {
    margin-bottom: 0;
  }
</style>

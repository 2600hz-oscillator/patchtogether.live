<script lang="ts">
  // The connection's status on the lane tile, in the same words as the dock's
  // CONNECT button. Nothing before the first press, so a fresh tile is bare.
  import { maschineTileStatus } from '$lib/ui/modules/maschine-cell-actions';

  let _props: { nodeId: string } = $props();
  let status = $derived(maschineTileStatus());
</script>

{#if status}
  <div class="mc-tile-status" data-tone={status.tone} data-testid="maschine-control-tile-status">{status.text}</div>
{/if}

<style>
  .mc-tile-status {
    padding: 2px 6px 4px;
    font-size: max(0.62rem, var(--text-floor));
    text-align: center;
    color: #9aa3b2;
  }
  .mc-tile-status[data-tone='ok'] {
    color: #bff0d4;
  }
  .mc-tile-status[data-tone='warn'] {
    color: #ffe3a3;
  }
</style>

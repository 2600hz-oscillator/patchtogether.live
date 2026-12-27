<script lang="ts">
  // Other people's cursors, each on the same spot of the rack its owner is
  // pointing at. A child of <SvelteFlow>, so it follows this tab's own view. For
  // a cursor outside the view, a marker at the nearest edge points the way.
  import { onDestroy } from 'svelte';
  import { useViewport } from '@xyflow/svelte';
  import type { CollabProvider } from '$lib/multiplayer/provider';
  import { EDGE_MARK, edgeMarks, rackToPane } from '$lib/multiplayer/cursor-coords';
  import { readRemotePresence, type RemotePresence } from '$lib/multiplayer/presence';

  interface Props {
    provider: CollabProvider | null;
  }
  let { provider }: Props = $props();

  const view = useViewport();
  let remotes = $state<RemotePresence[]>([]);
  let width = $state(0);
  let height = $state(0);

  const cursors = $derived(remotes.flatMap((r) => (r.cursor ? [{ r, at: rackToPane(r.cursor, view.current) }] : [])));
  // Before the layer is measured there is no edge to put a marker at.
  const marks = $derived(width > 0 ? edgeMarks(cursors.map((c) => c.at), { width, height }) : []);

  $effect(() => {
    const p = provider;
    if (!p) {
      remotes = [];
      return;
    }
    const awareness = p.awareness;
    if (!awareness) return;
    const refresh = () => {
      remotes = readRemotePresence(awareness, awareness.clientID);
    };
    refresh();
    // `change` only: `update` also fires for a peer's unchanged keep-alive
    // and for every repeat of the same state, which would rebuild this list
    // for nothing.
    awareness.on('change', refresh);
    return () => {
      awareness.off('change', refresh);
    };
  });

  onDestroy(() => {
    remotes = [];
  });
</script>

<div class="awareness-layer" data-testid="awareness-layer" aria-hidden="true" bind:clientWidth={width} bind:clientHeight={height}>
  {#each cursors as { r, at }, i (r.clientId)}
    {@const mark = marks[i]}
    {#if mark}
      <div
        class="edge-cursor"
        class:arrow-last={mark.arrowLast}
        data-testid="remote-cursor-edge"
        data-user-id={r.user.id}
        data-client-id={r.clientId}
        style:width="{EDGE_MARK.width}px"
        style:height="{EDGE_MARK.height}px"
        style:transform="translate({mark.x}px, {mark.y}px)"
        style:--cursor-color={r.user.color}
      >
        <svg class="cursor-arrow" width="16" height="16" viewBox="-8 -8 16 16" xmlns="http://www.w3.org/2000/svg">
          <path
            d="M7 0 L-5 6 L-2 0 L-5 -6 Z"
            transform="rotate({mark.angle})"
            fill="var(--cursor-color)"
            stroke="#0e1116"
            stroke-width="1"
            stroke-linejoin="round"
          />
        </svg>
        <span class="name-pill" data-testid="remote-cursor-name">{r.user.displayName}</span>
      </div>
    {:else}
      <div
        class="remote-cursor"
        data-testid="remote-cursor"
        data-user-id={r.user.id}
        data-client-id={r.clientId}
        style:transform="translate({at.x}px, {at.y}px)"
        style:--cursor-color={r.user.color}
      >
        <svg
          class="cursor-arrow"
          width="18"
          height="18"
          viewBox="0 0 18 18"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M2 2 L14 9 L8 10 L6 15 Z"
            fill="var(--cursor-color)"
            stroke="#0e1116"
            stroke-width="1"
            stroke-linejoin="round"
          />
        </svg>
        <span class="name-pill" data-testid="remote-cursor-name">{r.user.displayName}</span>
      </div>
    {/if}
  {/each}
</div>

<style>
  .awareness-layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
    overflow: hidden;
    z-index: 5;
  }
  .remote-cursor {
    position: absolute;
    top: 0;
    left: 0;
    will-change: transform;
    display: flex;
    align-items: flex-start;
    gap: 4px;
  }
  .edge-cursor {
    position: absolute;
    top: 0;
    left: 0;
    will-change: transform;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 3px;
    box-sizing: border-box;
  }
  .edge-cursor.arrow-last {
    flex-direction: row-reverse;
  }
  .edge-cursor .name-pill {
    margin: 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cursor-arrow {
    flex: 0 0 auto;
    filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.6));
  }
  .name-pill {
    position: relative;
    margin-top: 14px;
    margin-left: -2px;
    padding: 2px 6px;
    border-radius: 3px;
    background: var(--cursor-color);
    color: #0e1116;
    font-family: ui-sans-serif, system-ui, sans-serif;
    font-size: max(0.7rem, var(--text-floor));
    line-height: 1;
    white-space: nowrap;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
  }
</style>

<script lang="ts">
  // CymbalHeroPanel — the faceplate's picture: how the closed hat, the open
  // hat and the crash fade after a hit, on one time axis.
  //
  // NOT A TRACE. Every point comes from `cymbal-face-model`, which works the
  // three envelopes out from the LIVE param values through the worklet core's
  // own laws. So the picture says what the voice WILL do before anything has
  // struck it, which a scope on a silent rack cannot.
  //
  // The articulation the VOICE switch selects is filled in: it is the one TRIG
  // and STRIKE play.
  //
  // This panel emits NO `control-<paramId>` testid (shell-cells rule 1). Its
  // one writable thing is the plot WINDOW, which is private view state held in
  // the component, never `node.data`: zooming your own plot must not zoom
  // everybody else's or dirty the patch.
  //
  // It paints no derived numbers. The only text is the axis (which the window
  // button's probe reads) and the three curve names.

  import { patch } from '$lib/graph/store';
  import { nodeVersion } from '$lib/graph/node-versions.svelte';
  import {
    CYMBAL_GRAPH_WINDOWS_MS,
    CYMBAL_VOICE_NAMES,
    cymbalFaceParams,
    cymbalGraph,
    cymbalGraphTicks,
    type CymbalFaceParams,
    type CymbalVoiceName,
  } from './cymbal-face-model';

  interface Props {
    nodeId: string;
  }
  let { nodeId }: Props = $props();

  // The version is carried IN the result (the ModuleShell `liveCell` pattern).
  // `patch.nodes[id]` is a stable proxy, so a derived that returned it bare
  // would be `===` to its last value and the picture would freeze.
  let live = $derived.by(() => ({ v: nodeVersion(nodeId), n: patch.nodes[nodeId] }));

  let voice = $derived.by<CymbalFaceParams>(() =>
    cymbalFaceParams((id) => {
      const v = live.n?.params?.[id];
      return typeof v === 'number' ? v : undefined;
    }),
  );

  let windowMs = $state<number>(CYMBAL_GRAPH_WINDOWS_MS[0]);
  let otherWindowMs = $derived(
    windowMs === CYMBAL_GRAPH_WINDOWS_MS[0] ? CYMBAL_GRAPH_WINDOWS_MS[1] : CYMBAL_GRAPH_WINDOWS_MS[0],
  );
  let graph = $derived(cymbalGraph(voice, windowMs));
  let ticks = $derived(cymbalGraphTicks(windowMs));

  const PLOT_W = 100;
  const PLOT_H = 100;

  function series(key: CymbalVoiceName): string {
    return graph.points
      .map((p) => `${(p.x * PLOT_W).toFixed(2)},${((1 - p[key]) * PLOT_H).toFixed(2)}`)
      .join(' ');
  }

  let selectedArea = $derived(`0,${PLOT_H} ${series(graph.selected)} ${PLOT_W},${PLOT_H}`);
</script>

<div class="cymbal-hero" data-testid="cymbal-hero" data-selected={graph.selected}>
  <svg
    viewBox="0 0 {PLOT_W} {PLOT_H}"
    preserveAspectRatio="none"
    role="img"
    aria-label="how the closed hat, the open hat and the crash fade over the first {windowMs} ms after a hit; {graph.selected} is selected"
  >
    {#each ticks as t (t.x)}
      <line class="grid" x1={t.x * PLOT_W} x2={t.x * PLOT_W} y1="0" y2={PLOT_H} />
    {/each}
    <polygon class="fill" points={selectedArea} />
    {#each CYMBAL_VOICE_NAMES as name (name)}
      <polyline
        class="curve"
        class:c-closed={name === 'closed'}
        class:c-open={name === 'open'}
        class:c-crash={name === 'crash'}
        class:selected={graph.selected === name}
        data-testid="cymbal-curve-{name}"
        points={series(name)}
      />
    {/each}
    {#if graph.ringX !== null}
      <line class="ring-end" x1={graph.ringX * PLOT_W} x2={graph.ringX * PLOT_W} y1="0" y2={PLOT_H} />
    {/if}
  </svg>

  <div class="axis">
    <!-- The axis row is the window button's probe target. Its labels are
         computed from the window through the warp, so a button that did
         nothing cannot change them. -->
    <span class="axis-ticks" data-testid="cymbal-graph-axis">
      <span>0</span>
      {#each ticks as t (t.x)}<span>{t.ms} ms</span>{/each}
    </span>
    <button
      type="button"
      class="win"
      data-testid="cymbal-graph-window"
      title="Plot window: switch to {otherWindowMs} ms. Your screen only; this is not shared or saved."
      onclick={() => (windowMs = otherWindowMs)}
    >{windowMs} ms</button>
  </div>

  <div class="key">
    {#each CYMBAL_VOICE_NAMES as name (name)}
      <span
        class:k-closed={name === 'closed'}
        class:k-open={name === 'open'}
        class:k-crash={name === 'crash'}
        class:selected={graph.selected === name}
      >{name}</span>
    {/each}
  </div>
</div>

<style>
  .cymbal-hero {
    width: 100%;
    display: grid;
    grid-template-rows: 1fr auto auto;
    gap: 3px;
  }

  .cymbal-hero svg {
    width: 100%;
    height: 104px;
    display: block;
    background: rgb(0 0 0 / 0.35);
    border: 1px solid rgb(255 255 255 / 0.08);
    border-radius: 3px;
  }

  /* `vector-effect` keeps a 1px stroke 1px wide under the non-uniform viewBox
     scale. The selected curve strokes in the module's domain hue. */
  .curve,
  .ring-end {
    fill: none;
    vector-effect: non-scaling-stroke;
  }
  .curve {
    stroke-width: 1.25;
    opacity: 0.75;
  }
  .curve.selected {
    stroke-width: 2;
    opacity: 1;
  }
  .c-closed {
    stroke: var(--domain, #4dd6c1);
  }
  .c-open {
    stroke: #f0a44a;
    stroke-dasharray: 5 2;
  }
  .c-crash {
    stroke: #e8e8f0;
    stroke-dasharray: 1 2;
  }
  .fill {
    fill: rgb(255 255 255 / 0.1);
    stroke: none;
  }
  .ring-end {
    stroke: rgb(255 255 255 / 0.3);
    stroke-width: 1;
    stroke-dasharray: 2 2;
  }
  .grid {
    stroke: rgb(255 255 255 / 0.07);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }

  .axis {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: max(9px, var(--text-floor));
    color: rgb(255 255 255 / 0.42);
    font-variant-numeric: tabular-nums;
  }
  .axis-ticks {
    flex: 1 1 auto;
    min-width: 0;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
  }
  .axis-ticks > span {
    text-align: left;
  }

  .win {
    appearance: none;
    background: rgb(255 255 255 / 0.06);
    border: 1px solid rgb(255 255 255 / 0.12);
    border-radius: 3px;
    color: inherit;
    font: inherit;
    padding: 1px 5px;
    cursor: pointer;
    font-variant-numeric: tabular-nums;
  }
  .win:hover {
    background: rgb(255 255 255 / 0.12);
  }

  .key {
    display: flex;
    gap: 10px;
    font-size: max(9px, var(--text-floor));
    letter-spacing: 0;
    text-transform: uppercase;
  }
  .key > span {
    opacity: 0.6;
  }
  .key > span.selected {
    opacity: 1;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .k-closed {
    color: var(--domain, #4dd6c1);
  }
  .k-open {
    color: #f0a44a;
  }
  .k-crash {
    color: #e8e8f0;
  }
</style>

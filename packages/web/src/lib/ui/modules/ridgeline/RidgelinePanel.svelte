<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { patch } from '$lib/graph/store';
  import { setNodeParam } from '$lib/graph/mutate';
  import { nodeVersion } from '$lib/graph/node-versions.svelte';
  import { useEngine } from '$lib/audio/engine-context';
  import { ridgelineDef } from '$lib/audio/modules/ridgeline';
  import { drawRidgeline } from '$lib/audio/ridgeline-draw';
  import { loadTerrain, skiArea, terrainProfile } from '$lib/audio/ridgeline-terrain';
  import { clampRange } from '$lib/audio/wavecel-math';
  import { createDragCommit } from '$lib/ui/controls/drag-commit';
  import { onMeterFrame } from '$lib/ui/meter-frame';
  import { paramSpec } from '../card-kit';
  import { toggleTerrainProfile } from './terrain-actions';

  let { nodeId }: { nodeId: string } = $props();
  const engine = useEngine();
  const scan = paramSpec(ridgelineDef, 'morph');
  const width = paramSpec(ridgelineDef, 'spread');
  let canvas: HTMLCanvasElement;
  let terrain = $state.raw<Awaited<ReturnType<typeof loadTerrain>>>();
  let live = $derived.by(() => ({ version: nodeVersion(nodeId), node: patch.nodes[nodeId] }));
  let area = $derived(skiArea(live.node?.data));
  let profile = $derived(terrainProfile(live.node?.data));
  let table = $derived(terrain?.(live.node?.data));
  let morph = $derived(live.node?.params.morph ?? scan.defaultValue);
  let spread = $derived(live.node?.params.spread ?? width.defaultValue);

  onMount(() => {
    void loadTerrain().then((resolve) => { terrain = resolve; });
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let previous: typeof table;
    let lastMorph = NaN;
    let lastSpread = NaN;
    const meter = onMeterFrame(canvas, () => {
      if (!table) return;
      // Three writers can move the scan, and only one of them is the patch:
      //   the knob          → node.params (what `morph` / `spread` hold)
      //   clip automation   → engine.scheduleParam, which never touches the
      //                       patch, so the stored value sits still while the
      //                       sound and the knob move
      //   a CV cable        → summed in the audio thread, read off the tap
      // readParam returns the engine's live base value (knob or automation);
      // the tap already carries the scaled AudioParam delta.
      const eng = engine.get();
      const node = live.node;
      const base = (id: string, stored: number) => (node ? eng?.readParam(node, id) : undefined) ?? stored;
      const m = base(scan.id, morph) + (eng?.readModulatorTap(nodeId, 'morph_cv') ?? 0);
      const s = base(width.id, spread) + (eng?.readModulatorTap(nodeId, 'spread_cv') ?? 0);
      if (previous === table && m === lastMorph && s === lastSpread) return;
      drawRidgeline(ctx, table, canvas.width, canvas.height, m, s);
      previous = table;
      lastMorph = m;
      lastSpread = s;
    });
    return () => meter.stop();
  });

  const drag = createDragCommit((v) => setNodeParam(nodeId, scan.id, v));
  onDestroy(() => drag.dispose());
  function scrub(event: PointerEvent) {
    if (!canvas.hasPointerCapture(event.pointerId)) return;
    const rect = canvas.getBoundingClientRect();
    const t = clampRange((event.clientY - rect.top) / rect.height, 0, 1);
    drag.commit(scan.min + t * (scan.max - scan.min));
  }
  function keydown(event: KeyboardEvent) {
    const step = (scan.max - scan.min) / ((table?.rows.length ?? 2) - 1);
    const values: Record<string, number> = {
      ArrowDown: morph + step, ArrowRight: morph + step,
      ArrowUp: morph - step, ArrowLeft: morph - step,
      Home: scan.min, End: scan.max,
    };
    const next = values[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    setNodeParam(nodeId, scan.id, clampRange(next, scan.min, scan.max));
  }
</script>

<div class="terrain nodrag">
  <canvas
    bind:this={canvas}
    width="900" height="450"
    data-testid="ridgeline-terrain"
    role="slider" tabindex="0"
    aria-label={`Scan ${area.label} from north to south`}
    aria-orientation="vertical"
    aria-valuemin={scan.min} aria-valuemax={scan.max} aria-valuenow={morph}
    title={`${area.label} · ${area.km} km square · ${area.lat}° N ${-area.lon}° W · Drag vertically to scan`}
    onpointerdown={(event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.stopPropagation();
      canvas.setPointerCapture(event.pointerId);
      scrub(event);
    }}
    onpointermove={scrub}
    onlostpointercapture={() => drag.flush()}
    onkeydown={keydown}
  ></canvas>
  <button
    type="button" data-testid="ridgeline-profile-1"
    aria-label="Use slope instead of height" aria-pressed={profile === 'slope'}
    onclick={() => toggleTerrainProfile(nodeId)}
  >
    <span class:active={profile === 'height'}>Height</span>
    <span class:active={profile === 'slope'}>Slope</span>
  </button>
</div>

<style>
  .terrain {
    width: 520px;
    max-width: 100%;
    position: relative;
    border-radius: 5px;
    background: #090914;
  }
  canvas {
    display: block;
    width: 100%;
    max-width: 100%;
    height: auto;
    cursor: ns-resize;
    touch-action: none;
  }
  button {
    position: absolute;
    top: 7px;
    left: 8px;
    display: flex;
    padding: 2px;
    border: 1px solid #66364b;
    border-radius: 4px;
    background: #100e1c;
    color: #d8b1c5;
    font: 600 10px/1.5 system-ui, sans-serif;
    cursor: pointer;
  }
  span { padding: 1px 6px; border-radius: 2px; }
  .active { color: #231225; background: #ffcd85; }
  button:focus-visible, canvas:focus-visible { outline: 2px solid var(--accent); }
</style>

<script lang="ts">
  // A small lamp that lights while sound arrives at one channel of a mixer.
  // Declared by `face.signalLamps`; the module answers `read('signals')` with
  // one boolean per channel. Runs on the shared meter ticker, so it stops when
  // it is off screen.
  import { onMeterFrame } from '$lib/ui/meter-frame';
  import { useEngine } from '$lib/audio/engine-context';
  import { patch } from '$lib/graph/store';
  import type { ModuleNode } from '$lib/graph/types';

  interface Props {
    nodeId: string;
    /** 0-based channel. */
    channel: number;
  }
  let { nodeId, channel }: Props = $props();

  const engineCtx = useEngine();
  let el: HTMLElement | null = $state(null);
  let lit = $state(false);

  $effect(() => {
    const id = nodeId;
    const ch = channel;
    if (!el) return;
    const h = onMeterFrame(el, () => {
      const node = patch.nodes[id] as ModuleNode | undefined;
      const lamps = node && engineCtx.get()?.read(node, 'signals');
      const next = Array.isArray(lamps) && lamps[ch] === true;
      if (next !== lit) lit = next;
    });
    return () => h.stop();
  });

  let label = $derived(`Channel ${channel + 1}: ${lit ? 'sound coming in' : 'no sound'}`);
</script>

<span
  bind:this={el}
  class="signal-lamp"
  class:lit
  role="img"
  aria-label={label}
  title={label}
  data-testid={`signal-lamp-${channel + 1}`}
  data-lit={lit}
></span>

<style>
  .signal-lamp {
    --_ka: var(--ka, var(--domain, var(--accent)));
    width: 8px;
    height: 8px;
    margin-bottom: 4px;
    border-radius: 50%;
    border: 1px solid var(--border-strong, #333b48);
    background: var(--module-bg-deep, #0a0c0f);
  }
  .signal-lamp.lit {
    border-color: var(--_ka);
    background: var(--_ka);
    box-shadow: 0 0 6px var(--_ka);
  }
</style>

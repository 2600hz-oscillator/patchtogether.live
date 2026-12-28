<script lang="ts">
  // The rack's help overlays, mounted once (Canvas.svelte). Which one is
  // open, and the keys, live in help-overlay.svelte.ts.
  import { onMount, untrack } from 'svelte';
  import { helpOverlay, maybeAutoOpenTutorial } from './help-overlay.svelte';
  import ShortcutSheet from './ShortcutSheet.svelte';
  import TutorialCard from './TutorialCard.svelte';
  import WiringKeyOverlay from './WiringKeyOverlay.svelte';

  /** `shared`: true in a shared room (reached by a link). The tutorial never
   *  opens by itself there.
   *  `patchBayOpen`: true while the drop-to-patch bay is up. The tutorial card
   *  shrinks and steps aside for it. */
  let { shared, patchBayOpen = false }: { shared: boolean; patchBayOpen?: boolean } = $props();

  onMount(() => {
    maybeAutoOpenTutorial({ shared: untrack(() => shared) });
    // Leaving the rack closes them; the next rack starts clean.
    return () => helpOverlay.reset();
  });
</script>

{#if helpOverlay.tutorialOpen}
  <TutorialCard compact={patchBayOpen} />
{/if}
{#if helpOverlay.wiringOpen}
  <WiringKeyOverlay />
{/if}
{#if helpOverlay.sheetOpen}
  <ShortcutSheet />
{/if}

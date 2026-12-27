<script lang="ts">
  // MASCHINE CONTROL — the module's guide. Right-click the module → "View docs"
  // opens this page (/docs/modules/maschineControl).
  import MaschineDocs from '$lib/docs/MaschineDocs.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
</script>

<svelte:head>
  <title>Maschine+ control · modules · patchtogether.live</title>
  <meta
    name="description"
    content="Play the rack from a Maschine+: set up, the panel in every view, clips from the pads, recording, the IDEAS help and what the lights mean."
  />
</svelte:head>

<MaschineDocs stick={data.stick} />

// The MetaModule bridge's link strip. The port list lives behind the browser's
// MIDI permission and differs per computer, so it cannot be a face cell. Connect
// and Push all are cells, which also puts them on the lane tile.

import type { ShellExtension } from '$lib/ui/workflow/shell-extensions';
import MmbridgeLinkBody from './MmbridgeLinkBody.svelte';

export default {
  fullViewBody: MmbridgeLinkBody,
} satisfies ShellExtension;

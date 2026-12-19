// MASCHINE CONTROL — the faceplate's bespoke half. The board (eight encoder
// proxies, two screen pickers) is a `fullViewBody`: none of it can be a ranked
// cell, because every control on it proxies a param on ANOTHER node. It paints
// above the band that carries CONNECT.

import type { ShellExtension } from '$lib/ui/workflow/shell-extensions';
import MaschineBoardBody from './MaschineBoardBody.svelte';

export default {
  fullViewBody: MaschineBoardBody,
} satisfies ShellExtension;

// MASCHINE CONTROL — the faceplate's bespoke half. The board (the mode line and
// a small copy of each screen) is a `fullViewBody`: none of it is a control, it
// shows what the device is doing. It paints above the band that carries
// CONNECT. The lane tile gets the connection's status as a
// line of its own (`tileBody`), because the button there is only an arrow.

import type { ShellExtension } from '$lib/ui/workflow/shell-extensions';
import MaschineBoardBody from './MaschineBoardBody.svelte';
import MaschineTileStatus from './MaschineTileStatus.svelte';

export default {
  fullViewBody: MaschineBoardBody,
  tileBody: MaschineTileStatus,
} satisfies ShellExtension;

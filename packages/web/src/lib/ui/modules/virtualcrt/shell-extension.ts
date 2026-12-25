// The VIRTUAL CRT SHELL EXTENSION: the module-owned end of the extension seam
// (#1512), on the `fullViewBody` slot like BENTBOX and TUBESET.
//
// `virtualcrtDef.face.extension: 'virtualcrt'` declares this file: the id IS
// this directory's name, and the non-eager glob in
// `$lib/ui/workflow/shell-extensions.ts` is the one resolver. ModuleShell loads
// it lazily and never imports a virtualcrt component itself, which keeps
// `module-shell-import-guard` green.
//
// The module's whole output is a screen, so this body carries the live
// picture, SCREEN ON/OFF, fullscreen, full-frame, present-on-a-second-display
// and the resize handle. Dock-only (`dockFullViewHeadPlan`): the lane keeps the
// generic `VideoTileThumb`.

import type { ShellExtension } from '$lib/ui/workflow/shell-extensions';
import VirtualcrtOutputBody from './VirtualcrtOutputBody.svelte';

export default {
  fullViewBody: VirtualcrtOutputBody,
} satisfies ShellExtension;

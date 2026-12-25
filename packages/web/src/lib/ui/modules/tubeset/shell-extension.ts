// The TUBESET SHELL EXTENSION — the module-owned end of the extension seam
// (#1512), on the `fullViewBody` slot.
//
// `tubesetDef.face.extension: 'tubeset'` declares this file — the id IS this
// directory's name, and the non-eager glob in
// `$lib/ui/workflow/shell-extensions.ts` is the one resolver. ModuleShell loads
// it lazily and never imports a tubeset component itself.
//
// ⚠ WHY THIS SLOT (#1928): a faced video module has NO route to a SCREEN ON/OFF
// switch except here. Dock-only, enforced by `dockFullViewHeadPlan`: the lane
// keeps the generic `VideoTileThumb`.

import type { ShellExtension } from '$lib/ui/workflow/shell-extensions';
import TubesetOutputBody from './TubesetOutputBody.svelte';

export default {
  fullViewBody: TubesetOutputBody,
} satisfies ShellExtension;

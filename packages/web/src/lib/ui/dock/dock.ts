// DOCKING — pure zone model.
//
// Allowlisted modules can be PARKED in the TOP rail, the LEFT rail (= the
// workflow left toolbar, owner Q5) or the bottom rail: they stay FIXED
// independent of canvas scroll/pan, and zoom independently of canvas zoom
// (50–150% discrete — dock-entries.ts).
//
// The bottom edge is also where PANES open — a module's full faceplate, one
// per module, any number side by side (dock-store.svelte.ts). The mixer and
// Electra Control open there like everything else; the single-occupant tray
// they used to have is gone.
//
// Dock state is LOCAL VIEW STATE (per tab, like rear-view / minimap) —
// never synced into the Y.Doc. Which panes a performer has open is their
// own business; rack-mates each keep their own dock state.
//
// PURE + framework-free: the reactive store lives in dock-store.svelte.ts;
// this module is the zone types so the semantics unit-test against plain
// values.

/** Every dock zone the system will ever place cards in. P2.5a implements
 *  'bottom' + 'top' + 'left' (owner answer Q5: three zones in v1); 'right'
 *  stays typed-but-unimplemented (P3's asset column owns that edge). */
export type DockZone = 'bottom' | 'top' | 'left' | 'right';

/** Zones the dock rails actually render today. Attempting to dock into an
 *  unimplemented zone is a no-op (guarded in the store). */
export const IMPLEMENTED_DOCK_ZONES: readonly DockZone[] = ['bottom', 'top', 'left'];

/** Is `zone` renderable in this build? */
export function isImplementedDockZone(zone: DockZone): boolean {
  return IMPLEMENTED_DOCK_ZONES.includes(zone);
}

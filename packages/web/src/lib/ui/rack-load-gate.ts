// When may the rack page write its own defaults? The one question behind the
// seeding effects in Canvas.svelte (the pinned modules, the device slots, the
// default wires, the video-area defaults and their placement, the lane
// push-up) and the clip-media sweep.
//
// Every one of them writes at fixed ids, or decides from what the rack holds.
// Run before the rack has loaded, they act on an empty copy: on the scratch
// `/rack` that raced the IndexedDB copy, and on a shared room `/r/<room>` it
// wrote a newcomer's fresh defaults over the room's own. (Owner, 2026-12-21:
// "someone joining a shared room writes their default modules before they've
// received the room's rack - fix and add test".) Yjs settles two writes to one
// key that never saw each other by client id, so about half the time the
// newcomer's untouched defaults replaced what the room had made of them
// (measured in rtc-provider.test.ts and e2e/tests/rack-share.spec.ts).
//
// A room could not use the provider's `synced` for this, for two reasons. The
// route creates its provider in an effect, so Canvas mounts with no provider
// at all and the old test, "a provider that has not synced", read as "no
// provider, nothing to wait for". And `synced` turns true on the first answer,
// which may come from someone still fetching the rack. So the room route says
// it outright, in `roomRackLoaded`: this tab's own saved copy of the room has
// loaded, and the provider holds the rack.

export interface RackLoadGateInput {
  /** The scratch `/rack` IndexedDB copy: false while it loads, true once it
   *  has; undefined where there is none. */
  scratchSeeded: boolean | undefined;
  /** A shared room `/r/<room>`: false until this tab's saved copy has loaded
   *  and the provider holds the rack, then true; undefined elsewhere. */
  roomRackLoaded: boolean | undefined;
  /** A provider came in as a prop. */
  hasProvider: boolean;
  /** That provider has fired 'synced'. */
  providerHasSynced: boolean;
}

/** True while the rack this tab will start from is still on its way. */
export function awaitingRackLoad(input: RackLoadGateInput): boolean {
  if (input.scratchSeeded === false) return true;
  if (input.roomRackLoaded !== undefined) return !input.roomRackLoaded;
  // Unchanged from before rooms said so themselves: the dev-only `/` +
  // `__attachProvider` pages, and the scratch `/rack` with no copy.
  return input.hasProvider && !input.providerHasSynced;
}

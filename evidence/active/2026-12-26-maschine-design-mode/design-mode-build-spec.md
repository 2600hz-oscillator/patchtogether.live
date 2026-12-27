# Maschine+ Design mode: build spec

Consolidated 2026-12-26. This page says which design is being built and what
changes were made to it. It is short on purpose: the design itself is in
`design-base-spec.html`, beside this file.

## Standing of each source

| Source | What it is | Standing |
|---|---|---|
| Owner request, 2026-12-26 | "an additional entire mode called Design. this would let us add instruments to lanes, and also add video instruments to the video area, directly from maschine ... re-order instruments inside a lane ... a matrix editor to be able to use the two screens to show 2 modules sude by side (in the same lane or different lanes, and also including our built ins like Mixer, Synesthesia, recorderbox) to manually do actual specific patch cables. the goal would be to do entire rack design in the most simple / intuitive way possible right on maschine+" | Owner request |
| Owner direction, 2026-12-26 | "once design is ready for review you can go ahead and start building in a branch towards that spec, but that doesn't merge without my review" | Owner ruling: build on a branch, no merge without review |
| `design-base-spec.html` | The second spec (written by another agent, copied here unchanged from `~/Documents/workspace/usability-design/maschine-plus-design.html`). It quotes the owner as writing "i like this but another agent will build". | **The design being built.** The owner's liking is reported by that page, not said in this session. |
| `maschine-design-mode-spec.html` | The first spec. | Superseded, except the two items carried over below. Kept for its prior-art survey. |
| Everything under "Changes" and "Defaults" below | | Recommendation, open to the owner's review |

## Changes to the base spec

1. **Stage lock.** The base spec was written before the stage lock was ruled
   and shipped (LOCK turns it on, SHIFT+LOCK off). With the lock on, Design
   cannot be opened: PLUG-IN and BROWSER show `Locked`. Turning the lock on
   while in Design drops any draft and returns to the view Design was entered
   from. (Carried over from the first spec.)
2. **SHIFT + pads.** Since the same ruling, SHIFT + pad clip edits work only in
   PAD MODE and STEP. In Design, SHIFT + printed pad 1 and 2 are undo and redo
   of rack edits; the other shifted pads say `Not used here`. This is the base
   spec's proposal and now fits the general rule instead of being an exception.
3. **One undo.** Design's edits go through the app's shared edit undo, so
   Cmd-Z on screen and SHIFT + pad 1 on the device step through the same
   history. No second history for the device.
4. **A-H.** They launch scenes in Design as everywhere. A dark A-H button does
   nothing (owner ruling, 2026-12-26).
5. **Losing the device.** The app now notices an unplugged Maschine+ and
   resumes in the same mode. For Design the base spec's rule holds: a pending
   draft or approval is discarded, and the device comes back in the performance
   view Design was entered from, not in the middle of an edit.
6. **Build order.** The first slice pulls add, move, remove, connect and unplug
   out of `Canvas.svelte` into shared plan-and-apply functions. (Carried over
   from the first spec; the base spec asks for the same extraction.)

## Defaults being built (each is the base spec's own recommendation)

The owner can overrule any of these at review; the branch does not merge first.

1. Design opens on PLUG-IN and is not a stop on the CHANNEL round.
2. No pad press ever changes the rack. A pad picks a place or a crossing; a
   labelled button commits. Replacing a live feed asks on a different key.
3. A new video module is placed and not connected. The screen says
   `Placed, not on air` and offers Patch out.
4. A new lane module lands at the end of the lane unless a gap is chosen.
5. After an add the device returns to Rack with the new module selected.

## First build: what is in and what is not

In: Rack (with the pad map and Detail), Add to a lane, Add to the video area,
Move within a lane, Remove, Matrix (inspect, Connect, width choice, Review and
Replace, Unplug, Cables trace), built-ins as patch ends, help pages, docs.

Not in the first build: moving a module to another lane, copying a module,
replacing one in place, stars in the browser (Recent stays). DOOM is not
addable from the device and is excluded by name from every sweep; whether it
should be is the owner's question.

## Slices

One branch, `feat/maschine-design`, one draft pull request. It is not merged
without the owner's review.

0. **Seams.** Shared plan and apply functions for add to lane (with a gap), add
   to video (bounded placement that fails closed when the area is full), move
   within a lane, remove, connect and unplug with the managed-link protection
   Canvas has today; a side-effect-free before-and-after route preview. The
   screen keeps its behaviour exactly; its existing tests are the proof.
1. **Device shell, read-only.** The Design state machine, entry and exit, Rack,
   the pad map, the place and instance pickers, Detail, help. No rack writes.
2. **Add, Move, Remove.** With the before-and-after preview and Review. Test:
   from an empty lane, add a voice from the simulated device, play it from the
   keyboard view, assert audible output on both master legs (AGENTS.md rule 8).
3. **Matrix.** Navigation, crossing states (reusing the app's MATRIXMIX cell
   logic), Connect, the width choice, Review and Replace, Unplug, Cables.
   Tests: a pad-only navigation run makes zero rack edits; a replacement cannot
   be confirmed with the key that started it.
4. **Hardening.** Commits wait for the screens to acknowledge the picture;
   everything is re-checked against the live rack just before a commit; peers;
   reconnect; `docs/maschine-modes.md` and the in-app guide.

Acceptance is the base spec's section 11.

## Needs the device in hand (the owner)

Text sizes at playing distance, the pad colours, how the screens feel at about
five frames a second in Edge, and the base spec's first-minute trial with the
browser out of sight.

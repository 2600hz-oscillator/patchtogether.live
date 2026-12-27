// packages/web/src/lib/ui/help/help-overlay.svelte.ts
//
// Which of the help overlays is open, and which tutorial slide is showing.
//
//   K  the default wiring key   a picture OVER the rack; K, Esc or a click
//                               outside closes it
//   T  the tutorial             a card in the corner that does NOT block the
//                               rack, so each step can be done while it is up
//
//   ?  every shortcut           a dialog; the other shortcuts are off behind it
//
// They are separate switches: the key can be opened for a look while the
// tutorial stays where it was.
//
// One module-level store, like the dock store: there is one rack on screen.
// The key handling lives here as a plain function (`handleHelpKey`) so the
// rack's one keydown listener calls it and nothing adds a second listener.
import { hitShortcut, type KeyEventLike } from '$lib/graph/shortcuts';
import { TUTORIAL_SLIDES } from './tutorial';

let wiringOpen = $state(false);
let tutorialOpen = $state(false);
let sheetOpen = $state(false);
let slide = $state(0);

const lastSlide = TUTORIAL_SLIDES.length - 1;
const clampSlide = (i: number): number => Math.max(0, Math.min(lastSlide, Math.trunc(i)));

export const helpOverlay = {
  get wiringOpen(): boolean {
    return wiringOpen;
  },
  get tutorialOpen(): boolean {
    return tutorialOpen;
  },
  get sheetOpen(): boolean {
    return sheetOpen;
  },
  /** 0-based. Kept while the tutorial is hidden, so T brings back the slide
   *  that was left. */
  get slide(): number {
    return slide;
  },
  toggleWiring(): void {
    wiringOpen = !wiringOpen;
  },
  closeWiring(): void {
    wiringOpen = false;
  },
  toggleSheet(): void {
    sheetOpen = !sheetOpen;
  },
  closeSheet(): void {
    sheetOpen = false;
  },
  toggleTutorial(): void {
    tutorialOpen = !tutorialOpen;
  },
  openTutorial(): void {
    tutorialOpen = true;
  },
  hideTutorial(): void {
    tutorialOpen = false;
  },
  /** Step by `d` slides; stops at either end. */
  step(d: number): void {
    slide = clampSlide(slide + d);
  },
  goTo(i: number): void {
    slide = clampSlide(i);
  },
  /** Back to nothing open and slide 1. Tests and page teardown. */
  reset(): void {
    wiringOpen = false;
    tutorialOpen = false;
    sheetOpen = false;
    slide = 0;
  },
};

// ── keys ───────────────────────────────────────────────────────────────────

interface ElementLike {
  closest?: (selector: string) => unknown;
}

/** Things that already use the arrow keys when they have focus: sliders,
 *  grids, tab rails, the note editor. The tutorial leaves the arrows to them. */
const ARROW_OWNERS =
  'button, a[href], [tabindex]:not([tabindex="-1"]), [role="slider"], [role="grid"], [role="tablist"], [role="listbox"], [role="menu"], [role="spinbutton"]';
/** …unless the focus is on the tutorial card's own buttons. */
const TUTORIAL_CARD = '[data-help-overlay="tutorial"]';

function arrowsBelongToSomethingElse(target: unknown): boolean {
  const el = target as ElementLike | null | undefined;
  if (!el || typeof el.closest !== 'function') return false;
  if (el.closest(TUTORIAL_CARD)) return false;
  return !!el.closest(ARROW_OWNERS);
}

/**
 * The help overlays' share of the rack's keydown. Returns true when the key
 * was theirs, so the caller stops there.
 *
 * The keys, and when each is off, are in the shortcut table. `?` is not here:
 * the sheet closes itself, and the rack opens it.
 *
 * Esc closes the wiring key first, then hides the tutorial, and only then
 * falls through to whatever Esc did before (closing the dock). One press, one
 * thing closed.
 */
export function handleHelpKey(e: KeyEventLike): boolean {
  if (hitShortcut('close', e)) {
    if (wiringOpen) {
      wiringOpen = false;
      return true;
    }
    if (tutorialOpen) {
      tutorialOpen = false;
      return true;
    }
    return false;
  }
  if (hitShortcut('wiring-key', e)) {
    wiringOpen = !wiringOpen;
    return true;
  }
  if (hitShortcut('tutorial', e)) {
    tutorialOpen = !tutorialOpen;
    return true;
  }
  if (tutorialOpen && !wiringOpen && hitShortcut('tutorial-step', e)) {
    if (arrowsBelongToSomethingElse(e.target)) return false;
    slide = clampSlide(slide + (e.key === 'ArrowRight' ? 1 : -1));
    return true;
  }
  return false;
}

// ── opening by itself, once ────────────────────────────────────────────────

/** Browser storage key: set once the tutorial has opened by itself here. */
export const TUTORIAL_SEEN_KEY = 'pt.tutorial.seen';

export interface AutoOpenInputs {
  /** The tutorial has already opened by itself in this browser. */
  seen: boolean;
  /** The rack is a shared room, reached through someone's link. */
  shared: boolean;
  /** The browser is being driven by a test tool, not a person. */
  automated: boolean;
}

/**
 * Should the tutorial open by itself right now?
 *
 * Once, the first time someone opens a rack of their own. Never for a visitor
 * who arrived through a friend's link: they came to play in someone else's
 * rack, and a card about starting from nothing would be in the way.
 *
 * ⚠ BUILT ON A RECOMMENDATION, NOT A RULING. The design page proposed this and
 * the owner's reply to the page was "that looks great, keep building". To turn
 * it off, make this return false; T still opens the tutorial.
 *
 * `automated` is here because every browser test starts as a first-time
 * visitor, and a card opening over the rack in each of them would be testing
 * the tutorial instead of the rack. The one test that is about this passes
 * `automated: false` on purpose (see workflow-help-overlays.spec.ts).
 */
export function shouldAutoOpenTutorial(i: AutoOpenInputs): boolean {
  return !i.seen && !i.shared && !i.automated;
}

function readSeen(): boolean {
  try {
    return globalThis.localStorage?.getItem(TUTORIAL_SEEN_KEY) === '1';
  } catch {
    // Storage blocked: treat as seen. Opening on every visit would be worse
    // than never opening by itself.
    return true;
  }
}

function markSeen(): void {
  try {
    globalThis.localStorage?.setItem(TUTORIAL_SEEN_KEY, '1');
  } catch {
    /* storage blocked: nothing to remember it in */
  }
}

/** Open the tutorial if this is the first rack of their own this browser has
 *  seen, and remember that it did. Call once, when the rack mounts. */
export function maybeAutoOpenTutorial(opts: { shared: boolean }): void {
  const automated = (globalThis.navigator as { webdriver?: boolean } | undefined)?.webdriver === true;
  if (!shouldAutoOpenTutorial({ seen: readSeen(), shared: opts.shared, automated })) return;
  markSeen();
  tutorialOpen = true;
  slide = 0;
}

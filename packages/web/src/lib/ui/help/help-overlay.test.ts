// The help overlays' keys, and the rule for the tutorial opening by itself.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TUTORIAL_HOTKEY, WIRING_KEY_HOTKEY } from '$lib/graph/workflow-pins';
import {
  TUTORIAL_SEEN_KEY,
  handleHelpKey,
  helpOverlay,
  maybeAutoOpenTutorial,
  shouldAutoOpenTutorial,
} from './help-overlay.svelte';
import { TUTORIAL_SLIDES } from './tutorial';

const press = (key: string, target?: unknown) => handleHelpKey({ key, target });
/** A focused element that sits inside whatever `inside` matches. */
const focusedIn = (...inside: string[]) => ({
  closest: (selector: string) => (inside.some((s) => selector.includes(s)) ? {} : null),
});

beforeEach(() => helpOverlay.reset());

describe('K: the wiring key', () => {
  it('opens and closes on K, either case', () => {
    expect(press(WIRING_KEY_HOTKEY)).toBe(true);
    expect(helpOverlay.wiringOpen).toBe(true);
    expect(press(WIRING_KEY_HOTKEY.toUpperCase())).toBe(true);
    expect(helpOverlay.wiringOpen).toBe(false);
  });

  it('closes on Esc', () => {
    press(WIRING_KEY_HOTKEY);
    expect(press('Escape')).toBe(true);
    expect(helpOverlay.wiringOpen).toBe(false);
  });
});

describe('T: the tutorial', () => {
  it('opens and hides on T, and comes back on the slide it was left on', () => {
    press(TUTORIAL_HOTKEY);
    expect(helpOverlay.tutorialOpen).toBe(true);
    press('ArrowRight');
    press('ArrowRight');
    expect(helpOverlay.slide).toBe(2);
    press(TUTORIAL_HOTKEY);
    expect(helpOverlay.tutorialOpen).toBe(false);
    press(TUTORIAL_HOTKEY);
    expect(helpOverlay.tutorialOpen).toBe(true);
    expect(helpOverlay.slide).toBe(2);
  });

  it('the arrows stop at both ends', () => {
    press(TUTORIAL_HOTKEY);
    expect(press('ArrowLeft')).toBe(true);
    expect(helpOverlay.slide).toBe(0);
    for (let i = 0; i < TUTORIAL_SLIDES.length + 5; i++) press('ArrowRight');
    expect(helpOverlay.slide).toBe(TUTORIAL_SLIDES.length - 1);
  });

  it('the arrows are not its keys while it is hidden', () => {
    expect(press('ArrowRight')).toBe(false);
    expect(helpOverlay.slide).toBe(0);
  });

  it('leaves the arrows to a control that already uses them', () => {
    press(TUTORIAL_HOTKEY);
    expect(press('ArrowRight', focusedIn('[role="slider"]'))).toBe(false);
    expect(press('ArrowRight', focusedIn('[role="grid"]'))).toBe(false);
    expect(press('ArrowRight', focusedIn('button'))).toBe(false);
    expect(helpOverlay.slide).toBe(0);
  });

  it('…but takes them from its own buttons', () => {
    press(TUTORIAL_HOTKEY);
    expect(press('ArrowRight', focusedIn('button', '[data-help-overlay="tutorial"]'))).toBe(true);
    expect(helpOverlay.slide).toBe(1);
  });
});

describe('Esc closes one thing per press', () => {
  it('the wiring key first, then the tutorial, then it is not theirs', () => {
    press(TUTORIAL_HOTKEY);
    press(WIRING_KEY_HOTKEY);
    expect(press('Escape')).toBe(true);
    expect([helpOverlay.wiringOpen, helpOverlay.tutorialOpen]).toEqual([false, true]);
    expect(press('Escape')).toBe(true);
    expect([helpOverlay.wiringOpen, helpOverlay.tutorialOpen]).toEqual([false, false]);
    // Nothing of theirs is open: Esc goes on to close the dock, as before.
    expect(press('Escape')).toBe(false);
  });

  it('the arrows do not move the tutorial under an open wiring key', () => {
    press(TUTORIAL_HOTKEY);
    press(WIRING_KEY_HOTKEY);
    expect(press('ArrowRight')).toBe(false);
    expect(helpOverlay.slide).toBe(0);
  });

  it('any other key is not theirs', () => {
    for (const key of ['c', 'm', 's', 'e', 'Tab', 'Enter', ' ', '1']) expect(press(key), key).toBe(false);
  });
});

describe('the tutorial opening by itself', () => {
  it('only for a first visit to a rack of your own', () => {
    expect(shouldAutoOpenTutorial({ seen: false, shared: false, automated: false })).toBe(true);
    expect(shouldAutoOpenTutorial({ seen: true, shared: false, automated: false })).toBe(false);
    expect(shouldAutoOpenTutorial({ seen: false, shared: true, automated: false })).toBe(false);
    expect(shouldAutoOpenTutorial({ seen: false, shared: false, automated: true })).toBe(false);
  });

  describe('against browser storage', () => {
    let store: Record<string, string>;
    beforeEach(() => {
      store = {};
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => {
          store[k] = v;
        },
      });
      vi.stubGlobal('navigator', { webdriver: false });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('opens once on slide 1 and remembers', () => {
      helpOverlay.goTo(4);
      maybeAutoOpenTutorial({ shared: false });
      expect(helpOverlay.tutorialOpen).toBe(true);
      expect(helpOverlay.slide).toBe(0);
      expect(store[TUTORIAL_SEEN_KEY]).toBe('1');

      helpOverlay.reset();
      maybeAutoOpenTutorial({ shared: false });
      expect(helpOverlay.tutorialOpen).toBe(false);
    });

    it('a visitor arriving by a share link is left alone, and not marked as having seen it', () => {
      maybeAutoOpenTutorial({ shared: true });
      expect(helpOverlay.tutorialOpen).toBe(false);
      expect(store[TUTORIAL_SEEN_KEY]).toBeUndefined();
      // Their own rack, later: it opens there.
      maybeAutoOpenTutorial({ shared: false });
      expect(helpOverlay.tutorialOpen).toBe(true);
    });

    it('a browser driven by a test tool is left alone', () => {
      vi.stubGlobal('navigator', { webdriver: true });
      maybeAutoOpenTutorial({ shared: false });
      expect(helpOverlay.tutorialOpen).toBe(false);
      expect(store[TUTORIAL_SEEN_KEY]).toBeUndefined();
    });

    it('with storage blocked it stays shut instead of opening on every visit', () => {
      vi.stubGlobal('localStorage', {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('blocked');
        },
      });
      maybeAutoOpenTutorial({ shared: false });
      expect(helpOverlay.tutorialOpen).toBe(false);
    });
  });
});

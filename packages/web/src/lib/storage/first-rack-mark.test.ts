import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TUTORIAL_SEEN_KEY } from '$lib/ui/help/help-overlay.svelte';
import { firstRackDone, firstRackIsWaiting } from './first-rack-mark';

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
});

describe('the first rack in this browser', () => {
  it('is waiting until it has been dealt with, through a refresh and the tutorial opening', () => {
    expect(firstRackIsWaiting()).toBe(true);
    store.set(TUTORIAL_SEEN_KEY, '1');
    expect(firstRackIsWaiting()).toBe(true);
    firstRackDone();
    expect(firstRackIsWaiting()).toBe(false);
  });

  it('is not this one when the browser has had a rack before', () => {
    store.set(TUTORIAL_SEEN_KEY, '1');
    expect(firstRackIsWaiting()).toBe(false);
  });

  it('is never this one when nothing can be remembered', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => { throw new Error('blocked'); },
    });
    expect(firstRackIsWaiting()).toBe(false);
  });
});

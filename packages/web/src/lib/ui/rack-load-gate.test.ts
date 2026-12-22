import { describe, expect, it } from 'vitest';
import { awaitingRackLoad, type RackLoadGateInput } from './rack-load-gate';

const base: RackLoadGateInput = {
  scratchSeeded: undefined,
  roomRackLoaded: undefined,
  hasProvider: false,
  providerHasSynced: false,
};
const gate = (over: Partial<RackLoadGateInput>) => awaitingRackLoad({ ...base, ...over });

describe('awaitingRackLoad', () => {
  describe('a shared room', () => {
    it('waits at mount, before the route has made its provider', () => {
      // The case that used to read as "nothing to wait for".
      expect(gate({ roomRackLoaded: false })).toBe(true);
    });

    it('waits while the first answer is in but the rack is not', () => {
      expect(gate({ roomRackLoaded: false, hasProvider: true, providerHasSynced: true })).toBe(true);
    });

    it('goes once the rack is in, whatever `synced` says', () => {
      expect(gate({ roomRackLoaded: true, hasProvider: true, providerHasSynced: true })).toBe(false);
      expect(gate({ roomRackLoaded: true, hasProvider: true, providerHasSynced: false })).toBe(false);
    });
  });

  describe('everywhere else, as before', () => {
    it('the scratch /rack waits for its saved copy, then goes', () => {
      expect(gate({ scratchSeeded: false })).toBe(true);
      expect(gate({ scratchSeeded: true })).toBe(false);
    });

    it('a page with no saved copy and no provider goes at once', () => {
      expect(gate({})).toBe(false);
    });

    it('a page given a provider waits for its first sync', () => {
      expect(gate({ hasProvider: true })).toBe(true);
      expect(gate({ hasProvider: true, providerHasSynced: true })).toBe(false);
    });

    it('a scratch copy still loading wins over everything', () => {
      expect(gate({ scratchSeeded: false, roomRackLoaded: true })).toBe(true);
      expect(gate({ scratchSeeded: false, hasProvider: true, providerHasSynced: true })).toBe(true);
    });
  });
});

import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { hasRoomRack, markRoomRack } from './room-rack';
import { attachLocalReplica } from './local-replica';
import { shareRack, takeHandedRack } from './share';
import { useFakeIndexedDB } from '../__fixtures__/fake-indexeddb';

useFakeIndexedDB();

const copyOf = (update: Uint8Array): Y.Doc => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, update);
  return doc;
};

describe('is there a rack in this copy of the room?', () => {
  it('a blank document has none, and neither does one with only a clock in it', () => {
    const doc = new Y.Doc();
    expect(hasRoomRack(doc)).toBe(false);
    doc.getMap('meta').set('epoch_ms', 12);
    expect(hasRoomRack(doc)).toBe(false);
  });

  it('the mark travels with the document', () => {
    const doc = new Y.Doc();
    markRoomRack(doc);
    expect(hasRoomRack(copyOf(Y.encodeStateAsUpdate(doc)))).toBe(true);
  });

  it('a room from before the mark is known by its modules', () => {
    const doc = new Y.Doc();
    doc.getMap('nodes').set('a', { id: 'a' });
    expect(hasRoomRack(doc)).toBe(true);
  });
});

describe('what the browser keeps', () => {
  // y-indexeddb stores a row for a document nobody has written in, so the next
  // visit reports 'seeded'. That word must not be read as "has the rack".
  it('a blank room that was visited before comes back seeded, and still has no rack', async () => {
    const id = `room-${crypto.randomUUID()}`;
    for (const expected of ['fresh', 'seeded']) {
      const doc = new Y.Doc();
      const replica = attachLocalReplica(id, doc);
      expect(await replica.whenSeeded).toBe(expected);
      expect(hasRoomRack(doc)).toBe(false);
      await replica.destroy();
      doc.destroy();
    }
  });
});

describe('sharing a rack', () => {
  it('puts a marked copy in the room and leaves the private rack unmarked', async () => {
    const mine = new Y.Doc();
    const link = await shareRack(mine);
    expect(hasRoomRack(mine)).toBe(false);
    const room = new Y.Doc();
    const replica = attachLocalReplica(link.roomId, room);
    await replica.whenSeeded;
    expect(hasRoomRack(room)).toBe(true);
    await replica.destroy();
    expect(takeHandedRack(link.roomId)).toBeNull();
  });

  it('hands the rack over in memory when the browser stores nothing', async () => {
    const real = globalThis.indexedDB;
    const mine = new Y.Doc();
    mine.getMap('nodes').set('a', { id: 'a' });
    (globalThis as { indexedDB?: unknown }).indexedDB = undefined;
    const link = await shareRack(mine).finally(() => { globalThis.indexedDB = real; });
    expect(takeHandedRack('some-other-room')).toBeNull();
    const handed = takeHandedRack(link.roomId);
    expect(copyOf(handed!).getMap('nodes').has('a')).toBe(true);
    expect(takeHandedRack(link.roomId)).toBeNull();
  });
});

// Edits to a shared room that this browser had not saved when the page went.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { useFakeIndexedDB } from '../__fixtures__/fake-indexeddb';
import { attachLocalReplica } from '../multiplayer/local-replica';
import { setRecordingElsewhere } from '../graph/recording-lock';
import { putBackEdits } from './put-back';
import { ROOM_EDITS_KEPT_MS, keepUnsavedEdits, readUnsavedEdits } from './unsaved-edits';

useFakeIndexedDB();

let store: Map<string, string>;
let page: EventTarget;
let n = 0;
beforeEach(() => {
  store = new Map();
  page = new EventTarget();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  });
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
});

const params = (doc: Y.Doc) => (doc.getMap('nodes').get('synth') as Y.Map<Y.Map<number>>).get('params')!;
const send = (from: Y.Doc, to: Y.Doc) => Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)), 'peer');
const person = (clientID: number, room?: Y.Doc) => {
  const doc = new Y.Doc();
  doc.clientID = clientID;
  if (room) send(room, doc);
  return doc;
};
/** A room with one synth in it. */
const newRoom = () => {
  const doc = person(500);
  doc.transact(() => {
    const synth = new Y.Map<unknown>();
    doc.getMap('nodes').set('synth', synth);
    synth.set('params', new Y.Map([['cutoff', 1], ['level', 1]]));
  });
  return doc;
};
/** What `doc` keeps if the page goes right after `edit`, none of it saved. */
const leave = (doc: Y.Doc, edit: () => void): Uint8Array => {
  const id = `room-${++n}`;
  const kept = keepUnsavedEdits(id, doc, () => false, true);
  edit();
  page.dispatchEvent(new Event('pagehide'));
  kept.stop();
  return readUnsavedEdits(id, true)!;
};

// Yjs settles two edits that never saw each other by the higher client id, so
// every rule is tried with the person who left on both sides of the other.
describe.each([['lower', 1], ['higher', 999]])('a kept edit from the %s client id', (_, me) => {
  it('is back for its maker, reaches the others, and leaves their newer edits alone', () => {
    const other = newRoom();
    const mine = person(me, other);
    const kept = leave(mine, () => {
      params(mine).set('cutoff', 2);
      params(mine).set('cutoff', 3); // twice, as in a drag
      params(mine).set('level', 5);
      mine.getMap('nodes').set('new', new Y.Map([['type', 'noise']]));
    });
    params(other).set('cutoff', 8);
    params(other).set('cutoff', 9);
    other.getMap('nodes').set('theirs', new Y.Map());

    const back = person(700, other);
    putBackEdits(back, kept, 'kept');
    send(back, other);
    for (const doc of [back, other]) {
      expect(params(doc).toJSON()).toEqual({ cutoff: 9, level: 5 });
      expect([...doc.getMap('nodes').keys()].sort()).toEqual(['new', 'synth', 'theirs']);
    }
  });

  it('wins over a value its maker had seen', () => {
    const other = newRoom();
    params(other).set('cutoff', 9);
    const mine = person(me, other);
    const kept = leave(mine, () => params(mine).set('cutoff', 3));
    const back = person(700, other);
    putBackEdits(back, kept, 'kept');
    expect(params(back).get('cutoff')).toBe(3);
  });

  it('does not replace a module someone else has put at the same place since', () => {
    const other = newRoom();
    const mine = person(me, other);
    const kept = leave(mine, () => mine.getMap('nodes').set('synth', new Y.Map([['type', 'old']])));
    other.getMap('nodes').set('synth', new Y.Map([['type', 'newer']]));
    const back = person(700, other);
    putBackEdits(back, kept, 'kept');
    send(back, other);
    expect(other.getMap('nodes').toJSON()).toEqual({ synth: { type: 'newer' } });
    expect(back.getMap('nodes').toJSON()).toEqual({ synth: { type: 'newer' } });
  });
});

it('control: merged by Yjs alone, the same old edit does undo the newer one', () => {
  const other = newRoom();
  const mine = person(999, other);
  const kept = leave(mine, () => params(mine).set('cutoff', 3));
  params(other).set('cutoff', 9);
  Y.applyUpdate(other, kept);
  expect(params(other).get('cutoff')).toBe(3);
});

it('only this person\'s own edits are kept', () => {
  const other = newRoom();
  const mine = person(1, other);
  const kept = leave(mine, () => {
    params(other).set('level', 7);
    send(other, mine);
  });
  expect(kept).toBeNull();
});

it('goes back once the room is ready, not before, and is let go once saved', async () => {
  const id = `room-${++n}`;
  const other = newRoom();
  const mine = person(1, other);
  const leaving = keepUnsavedEdits(id, mine, () => false, true);
  params(mine).set('level', 5);
  page.dispatchEvent(new Event('pagehide'));
  leaving.stop();

  const back = person(700);
  const replica = attachLocalReplica(id, back, { keepUnsaved: 'room' });
  await replica.whenSeeded;
  send(other, back);
  // An edit of this visit is saved meanwhile; that must not let go of the old one.
  back.getMap('nodes').set('now', new Y.Map());
  page.dispatchEvent(new Event('pagehide'));
  await vi.waitFor(async () => expect(await rows(id)).toBeGreaterThan(1));
  expect(params(back).get('level')).toBe(1);
  expect(readUnsavedEdits(id, true)).not.toBeNull();

  replica.roomReady();
  await vi.waitFor(() => expect(params(back).get('level')).toBe(5));
  await vi.waitFor(() => expect(readUnsavedEdits(id, true)).toBeNull());
  await replica.destroy();
});

describe('a delete made just before leaving, of a module someone else now records on', () => {
  const nodes = (doc: Y.Doc) => [...doc.getMap('nodes').keys()].sort();
  let recording: string[] = [];
  let stop = () => {};
  beforeEach(() => {
    recording = ['tape'];
    stop = setRecordingElsewhere(() => recording);
    return () => stop();
  });
  /** What the app does to remove a module: its cables and it, in one go. */
  const remove = (doc: Y.Doc, id: string) => doc.transact(() => {
    doc.getMap('edges').delete(`${id}-out`);
    doc.getMap('nodes').delete(id);
  });
  async function comeBack(edit: (mine: Y.Doc) => void) {
    const id = `room-${++n}`;
    const other = newRoom();
    for (const m of ['tape', 'plain']) {
      other.getMap('nodes').set(m, new Y.Map());
      other.getMap('edges').set(`${m}-out`, new Y.Map());
    }
    const mine = person(1, other);
    const leaving = keepUnsavedEdits(id, mine, () => false, true);
    edit(mine);
    page.dispatchEvent(new Event('pagehide'));
    leaving.stop();
    const back = person(700, other);
    const onRecordingKept = vi.fn();
    const replica = attachLocalReplica(id, back, { keepUnsaved: 'room', onRecordingKept });
    await replica.whenSeeded;
    replica.roomReady();
    await vi.waitFor(() => expect(readUnsavedEdits(id, true), 'let go, so it cannot come back later').toBeNull());
    await replica.destroy();
    return { back, onRecordingKept };
  }

  it('is left out, cables and all; the edits around it go in, and the person is told', async () => {
    const { back, onRecordingKept } = await comeBack((mine) => {
      params(mine).set('cutoff', 2);
      remove(mine, 'tape');
      remove(mine, 'plain');
      params(mine).set('level', 5);
    });
    expect(nodes(back)).toEqual(['synth', 'tape']);
    expect([...back.getMap('edges').keys()]).toEqual(['tape-out']);
    expect(params(back).toJSON()).toEqual({ cutoff: 2, level: 5 });
    expect(onRecordingKept).toHaveBeenCalledTimes(1);
  });

  it('is let go when it was the only edit', async () => {
    const { back, onRecordingKept } = await comeBack((mine) => remove(mine, 'tape'));
    expect(nodes(back)).toEqual(['plain', 'synth', 'tape']);
    expect(onRecordingKept).toHaveBeenCalledTimes(1);
  });

  it('one edit that removes it and adds something is left out, with what came after', async () => {
    const { back } = await comeBack((mine) => {
      params(mine).set('cutoff', 2);
      mine.transact(() => {
        mine.getMap('nodes').set('swapped-in', new Y.Map());
        mine.getMap('nodes').delete('tape');
      });
      params(mine).set('level', 5);
    });
    expect(nodes(back)).toEqual(['plain', 'synth', 'tape']);
    expect(params(back).toJSON()).toEqual({ cutoff: 2, level: 1 });
    expect(back.store.pendingStructs).toBeNull();
  });

  it('control: goes in when nobody is recording', async () => {
    recording = [];
    const { back, onRecordingKept } = await comeBack((mine) => remove(mine, 'tape'));
    expect(nodes(back)).toEqual(['plain', 'synth']);
    expect(onRecordingKept).not.toHaveBeenCalled();
  });
});

it('each room has its own, and one not opened for a long time is dropped', () => {
  const doc = newRoom();
  const now = vi.spyOn(Date, 'now');
  try {
    now.mockReturnValue(1000);
    leave(doc, () => params(doc).set('level', 2));
    now.mockReturnValue(2000);
    leave(doc, () => params(doc).set('level', 3));
    expect(store.size).toBe(2);
    now.mockReturnValue(1000 + ROOM_EDITS_KEPT_MS);
    keepUnsavedEdits('another-rack', new Y.Doc(), () => false).stop();
    expect([...store.keys()]).toEqual([`pt:room-unsaved:room-${n}`]);
  } finally {
    now.mockRestore();
  }
});

const rows = (id: string) => new Promise<number>((resolve, reject) => {
  const open = indexedDB.open(`pt-rack-v1-${id}`);
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const count = open.result.transaction('updates', 'readonly').objectStore('updates').count();
    count.onsuccess = () => { open.result.close(); resolve(count.result); };
  };
});

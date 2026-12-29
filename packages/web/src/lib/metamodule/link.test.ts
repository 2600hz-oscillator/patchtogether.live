import { describe, expect, it, vi } from 'vitest';
import type { MIDIAccessLike, MidiAccessOutcome } from '$lib/audio/midi-access';
import { mmStatusLine } from '$lib/ui/modules/mmbridge/mmbridge-status-model';
import { createFakeMetaModule } from './fake-metamodule';
import {
  closeMmLink,
  createMmLink,
  openMmLink,
  subscribeMmLink,
  type MmLinkSnapshot,
} from './link';
import { PING_TIMEOUT_MS, createMmSender } from './sender';
import { voltsToNumber } from './wire';

interface FakePort {
  name: string;
  state: string;
  sent: number[][];
  send(data: Uint8Array | number[]): void;
  onmidimessage: ((ev: { data: Uint8Array }) => void) | null;
}

function rig() {
  let now = 1000;
  const mm = createFakeMetaModule();
  const asked = vi.fn();
  const port = (name: string): FakePort => ({
    name,
    state: 'connected',
    sent: [],
    onmidimessage: null,
    send(data) {
      this.sent.push([...data]);
      if (!/metamodule/i.test(name)) return;
      for (const reply of mm.receive(data)) {
        input.onmidimessage?.({ data: Uint8Array.from(reply) });
      }
    },
  });
  const input = port('MetaModule MIDI');
  const access = {
    inputs: new Map([['in', input]]),
    outputs: new Map([
      ['synth', port('Some Synth')],
      ['out', port('MetaModule MIDI')],
    ]),
    onstatechange: null as (() => void) | null,
  };
  let outcome: MidiAccessOutcome = {
    kind: 'granted',
    access: access as unknown as MIDIAccessLike,
  };
  let late: (a: MIDIAccessLike) => void = () => {};
  let ticker: (() => void) | null = null;
  const sender = createMmSender({
    nowMs: () => now,
    ctxTimeS: () => now / 1000,
    sampleRate: 48000,
    outputDelayS: () => 0,
    delayMs: () => 0,
    setTimer: () => 0,
    clearTimer: () => {},
  });
  const states: string[] = [];
  const link = createMmLink({
    sender,
    requestAccess: async (onLate) => {
      asked();
      late = onLate;
      return outcome;
    },
    every: (fn) => {
      ticker = fn;
      return () => (ticker = null);
    },
    onChange: (s) => states.push(s.state),
  });
  return {
    mm,
    asked,
    access,
    link,
    sender,
    states,
    out: () => access.outputs.get('out')!,
    synth: () => access.outputs.get('synth')!,
    input,
    answerWith: (o: MidiAccessOutcome) => (outcome = o),
    grantLate: () => late(access as unknown as MIDIAccessLike),
    ticking: () => ticker !== null,
    tick(n = 1) {
      for (let i = 0; i < n; i++) {
        now += PING_TIMEOUT_MS + 1;
        ticker?.();
      }
    },
    report: (jack: number, volts: number) =>
      sender.changes({ frames: [now * 48], jacks: [jack], numbers: [voltsToNumber(volts)] }),
    replug(state: string) {
      access.outputs.get('out')!.state = state;
      input.state = state;
      access.onstatechange?.();
    },
  };
}

describe('connecting', () => {
  it('asks for nothing and sends nothing until Connect', () => {
    const r = rig();
    r.report(0, 1);
    expect(r.asked).not.toHaveBeenCalled();
    expect(r.link.snapshot().state).toBe('off');
    expect(r.link.pushAll()).toBe(false);
  });

  it('finds the MetaModule by name, tells it every jack, and hears the patch', async () => {
    const r = rig();
    r.report(2, 1);
    await r.link.connect();
    expect(r.link.snapshot()).toMatchObject({ state: 'connected', port: { id: 'out' } });
    expect(r.mm.volts(2)).toBeCloseTo(1, 3);
    expect(r.synth().sent).toEqual([]);
    expect(r.states).toEqual(['asking', 'connected']);
  });

  it('asks in the press itself, before any await', () => {
    const r = rig();
    void r.link.connect();
    expect(r.asked).toHaveBeenCalledOnce();
  });

  it.each([
    [{ kind: 'unsupported' }, 'unsupported'],
    [{ kind: 'denied', message: 'no' }, 'refused'],
    [{ kind: 'no-prompt' }, 'no-prompt'],
  ] as [MidiAccessOutcome, string][])('names the outcome %o', async (outcome, state) => {
    const r = rig();
    r.answerWith(outcome);
    await r.link.connect();
    expect(r.link.snapshot().state).toBe(state);
  });

  it('takes a late yes', async () => {
    const r = rig();
    r.answerWith({ kind: 'no-prompt' });
    await r.link.connect();
    r.grantLate();
    expect(r.link.snapshot().state).toBe('connected');
  });

  it('with no MetaModule it picks nothing, and takes one that is plugged in later', async () => {
    const r = rig();
    const out = r.out();
    r.access.outputs.delete('out');
    await r.link.connect();
    expect(r.link.snapshot()).toMatchObject({ state: 'not-found', port: null });
    expect(r.synth().sent).toEqual([]);
    r.access.outputs.set('out', out);
    r.access.onstatechange!();
    expect(r.link.snapshot().state).toBe('connected');
  });

  it('pressing Connect again sends every jack again', async () => {
    const r = rig();
    await r.link.connect();
    r.out().sent.length = 0;
    await r.link.connect();
    expect(r.out().sent).toHaveLength(1);
    expect(r.asked).toHaveBeenCalledOnce();
  });
});

describe('the patch', () => {
  it('one missed ping changes nothing; three in a row do, and one answer mends it', async () => {
    const r = rig();
    await r.link.connect();
    r.mm.answering = false;
    r.tick(3);
    expect(r.link.snapshot().state).toBe('connected');
    r.tick(8);
    expect(r.link.snapshot().state).toBe('no-answer');
    // Still sending: the player may run a patch of their own.
    r.report(0, 1);
    expect(r.mm.volts(0)).toBeCloseTo(1, 3);
    r.mm.answering = true;
    r.tick(3);
    expect(r.link.snapshot().state).toBe('connected');
  });

  it('is being looked for until it answers', async () => {
    const r = rig();
    r.mm.answering = false;
    await r.link.connect();
    expect(r.link.snapshot().state).toBe('checking');
  });
});

describe('the sync patch', () => {
  const RAMP = (t: number): number => (t % 1600) / 1600;
  const syncRig = () => {
    const r = rig();
    r.mm.patch = 'sync';
    /** Play a while and pass on what the patch says. */
    const play = (ramp: (t: number) => number, samples = 32_000): void => {
      for (const data of r.mm.play(samples, ramp).replies) r.input.onmidimessage?.({ data });
    };
    return { ...r, play };
  };
  const syncCcs = (sent: number[][]): number[] =>
    sent.flat().filter((_, i, all) => i % 3 === 1 && (all[i]! < 20 || all[i]! >= 107));

  it('gets its controls once it has said what it is, and the bridge never does', async () => {
    const r = syncRig();
    r.sender.setSync('level', 0, 1);
    await r.link.connect();
    expect(r.link.snapshot()).toMatchObject({ state: 'connected', syncPatch: true });
    expect(syncCcs(r.out().sent)).toEqual(expect.arrayContaining([14, 19, 107, 109]));

    const b = rig();
    b.sender.setSync('level', 0, 1);
    await b.link.connect();
    b.sender.setSync('bars', 0, 9);
    b.link.pushAll();
    b.tick(4);
    expect(b.link.snapshot()).toMatchObject({ syncPatch: false, ramp: null });
    expect(syncCcs(b.out().sent)).toEqual([]);
  });

  it('says whether a ramp is running, at once when it stops and starts', async () => {
    const r = syncRig();
    await r.link.connect();
    r.tick(2);
    expect(r.link.snapshot().ramp).toBe(false);
    r.play(RAMP);
    expect(r.link.snapshot().ramp).toBe(true);
    r.tick(6);
    expect(r.link.snapshot().ramp).toBe(true);
    r.play(() => 0.5);
    expect(r.link.snapshot().ramp).toBe(false);
  });

  it('notices when the player opens the other patch', async () => {
    const r = syncRig();
    await r.link.connect();
    r.mm.patch = 'bridge';
    r.tick(8);
    expect(r.link.snapshot()).toMatchObject({ state: 'connected', syncPatch: false, ramp: null });
    r.mm.patch = 'sync';
    r.tick(4);
    expect(r.link.snapshot().syncPatch).toBe(true);
  });

  it('tells the two sync patches apart, and plays the jacks one of them has', async () => {
    const r = syncRig();
    await r.link.connect();
    r.report(3, 1);
    expect(r.link.snapshot()).toMatchObject({ syncPatch: true, syncJacks: false });
    expect(r.mm.volts(3)).toBe(0);
    for (const data of r.mm.open('sync-jacks')) r.input.onmidimessage?.({ data });
    r.tick(2);
    expect(r.link.snapshot()).toMatchObject({ syncPatch: true, syncJacks: true });
    expect(r.mm.volts(3)).toBeCloseTo(1, 3);
    expect(r.mm.volts(2)).toBe(0);
    for (const data of r.mm.open('sync')) r.input.onmidimessage?.({ data });
    r.tick(2);
    expect(r.link.snapshot()).toMatchObject({ syncPatch: true, syncJacks: false });
  });

  it('is left dark when the port is let go, and lit again when it is back', async () => {
    const r = syncRig();
    r.sender.setSync('level', 2, 1);
    await r.link.connect();
    const brightest = (): number =>
      Math.max(...r.mm.play(4800, RAMP).outs.slice(3200).map((o) => o[2]!));
    expect(brightest()).toBeCloseTo(1, 2);
    r.link.choose(null);
    expect(brightest()).toBe(0);
    r.link.choose('out');
    r.tick(3);
    expect(brightest()).toBeCloseTo(1, 2);
  });
});

describe('the cable', () => {
  it('pulled: stops at once. Back: carries on with the newest voltages', async () => {
    const r = rig();
    await r.link.connect();
    r.replug('disconnected');
    r.mm.unplug();
    expect(r.link.snapshot()).toMatchObject({ state: 'lost', port: { name: 'MetaModule MIDI' } });
    expect(r.ticking()).toBe(false);
    expect(r.input.onmidimessage).toBeNull();
    const count = r.out().sent.length;
    r.report(4, 1);
    expect(r.out().sent).toHaveLength(count);
    expect(r.mm.volts(4)).toBe(0);
    r.replug('connected');
    expect(r.link.snapshot().state).toBe('connected');
    expect(r.mm.volts(4)).toBeCloseTo(1, 3);
  });

  it('hears the patch even when the input port turns up after the output', async () => {
    const r = rig();
    await r.link.connect();
    r.replug('disconnected');
    r.out().state = 'connected';
    r.access.onstatechange!();
    expect(r.link.snapshot().state).toBe('checking');
    r.input.state = 'connected';
    r.access.onstatechange!();
    r.tick(2);
    expect(r.link.snapshot().state).toBe('connected');
  });

  it('comes back under a new id', async () => {
    const r = rig();
    await r.link.connect();
    const out = r.out();
    r.replug('disconnected');
    r.access.outputs.delete('out');
    out.state = 'connected';
    r.input.state = 'connected';
    r.access.outputs.set('new-id', out);
    r.access.onstatechange!();
    expect(r.link.snapshot()).toMatchObject({ state: 'connected', port: { id: 'new-id' } });
  });

  it('a change to some other port does not disturb it', async () => {
    const r = rig();
    await r.link.connect();
    const count = r.out().sent.length;
    r.synth().state = 'disconnected';
    r.access.onstatechange!();
    expect(r.out().sent).toHaveLength(count);
  });
});

describe('letting go', () => {
  it('picking none leaves the jacks at 0 V, and picking it again restores them', async () => {
    const r = rig();
    await r.link.connect();
    r.report(0, 1);
    r.link.choose(null);
    expect(r.mm.volts(0)).toBe(0);
    expect(r.link.snapshot().state).toBe('off');
    r.link.choose('out');
    expect(r.mm.volts(0)).toBeCloseTo(1, 3);
  });

  it('dispose puts all eight at 0 V and goes quiet', async () => {
    const r = rig();
    await r.link.connect();
    for (let j = 0; j < 8; j++) r.report(j, 1);
    r.link.dispose();
    for (let j = 0; j < 8; j++) expect(r.mm.volts(j)).toBe(0);
    expect(r.ticking()).toBe(false);
    expect(r.access.onstatechange).toBeNull();
    const count = r.out().sent.length;
    r.report(0, 0.5);
    await r.link.connect();
    expect(r.out().sent).toHaveLength(count);
  });

  it('a yes that comes after the module is gone sends nothing', async () => {
    const r = rig();
    r.answerWith({ kind: 'no-prompt' });
    await r.link.connect();
    r.link.dispose();
    r.grantLate();
    expect(r.out().sent).toEqual([]);
  });
});

describe('views', () => {
  it('one that is there before the module still hears about it, and unsubscribing ends that only', async () => {
    const r = rig();
    const heard: MmLinkSnapshot[] = [];
    const stop = subscribeMmLink('n1', (s) => heard.push(s));
    expect(heard.map((s) => s.state)).toEqual(['off']);
    vi.stubGlobal('navigator', {
      requestMIDIAccess: async () => r.access,
    });
    const link = openMmLink('n1', r.sender);
    await link.connect();
    expect(heard.at(-1)!.state).toBe('connected');
    stop();
    expect(link.snapshot().state).toBe('connected');
    closeMmLink('n1');
    expect(link.snapshot().state).toBe('off');
    vi.unstubAllGlobals();
  });
});

describe('the words', () => {
  it('say what is connected and what to do, and carry no numbers that move', () => {
    const at = (state: MmLinkSnapshot['state'], more: Partial<MmLinkSnapshot> = {}): string =>
      mmStatusLine({
        state,
        port: { id: 'out', name: 'MetaModule MIDI' },
        outputs: [],
        roundTripMs: 6,
        late: 3,
        syncPatch: false,
        syncJacks: false,
        ramp: null,
        ...more,
      });
    expect(at('connected')).toContain('MetaModule MIDI');
    // The same sentence whatever the round trip or the late count.
    expect(at('connected', { roundTripMs: 41, late: 977 })).toBe(at('connected'));
    expect(at('no-answer')).toContain('PT Bridge 1');
    expect(at('not-found')).toContain('USB');
    expect(at('lost')).toContain('drop to 0 V');
    expect(at('lost')).not.toContain('holding');
    const sync = (ramp: boolean | null): string => at('connected', { syncPatch: true, ramp });
    expect(sync(true)).toContain('a ramp is reaching In 2');
    expect(sync(false)).toContain('no ramp is reaching In 2');
    expect(sync(null)).toContain('Looking for a ramp');
    // Each patch says which cables are live.
    expect(at('connected')).toContain('eight voltages');
    expect(at('connected')).toContain('The sync inputs do nothing in this patch');
    for (const ramp of [true, false, null]) {
      expect(sync(ramp)).toContain('PT Sync 1 is playing');
      expect(sync(ramp)).toContain('Cables into out1 to out8 do nothing');
      const both = at('connected', { syncPatch: true, syncJacks: true, ramp });
      expect(both).toContain('PT Sync Jacks 1 is playing');
      expect(both).toContain('Cables into out4 to out8 are live; out1 to out3 do nothing');
    }
  });
});

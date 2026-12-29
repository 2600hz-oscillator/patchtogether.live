<script lang="ts">
  // The MetaModule bench page: for a person at the rack, checking what the
  // MetaModule really does before the app relies on it.
  //
  // It sends nothing by itself. A person connects, picks a port, and presses a
  // button; the work behind each button is $lib/metamodule/bench.
  import { onDestroy, onMount } from 'svelte';
  import {
    midiOutcomeMessage,
    requestMidiAccess,
    type MIDIAccessLike,
  } from '$lib/audio/midi-access';
  import { formatDeviceLabel } from '$lib/audio/devices';
  import { createMidiInputClaim } from '$lib/midi/input-attach';
  import type { MidiEventLike, MidiInputLike } from '$lib/audio/modules/midi-cv-buddy';
  import {
    BOUNDARY_WAYS,
    boundaryRamp,
    calibrationStep,
    createCcMonitor,
    deepestDip,
    pingMany,
    programChange,
    rateSweep,
    readStep,
    setVolts,
    type BenchIo,
    type CcTally,
    type PingResult,
    type PingWay,
    type SweepResult,
  } from '$lib/metamodule/bench';
  import { openRecorder, type BenchRecorder } from '$lib/metamodule/bench-recorder';
  import {
    BENCH_PATCH_FILE,
    BRIDGE_PATCH_FILE,
    SCOPE_PATCH_FILE,
    SYNC_JACKS_PATCH_FILE,
    SYNC_PATCH_FILE,
  } from '$lib/metamodule/patch-file';
  import { MM_JACK_COUNT, readCcs } from '$lib/metamodule/wire';

  interface PortChoice {
    id: string;
    name: string;
  }
  interface OutPort {
    state?: string;
    send(data: Uint8Array, atMs?: number): void;
  }

  const PING_COUNT = 500;
  const VOLTS = [-5, 0, 1, 5];

  let access: MIDIAccessLike | null = null;
  let connected = $state(false);
  let outputs = $state<PortChoice[]>([]);
  let inputs = $state<PortChoice[]>([]);
  let outputId = $state('');
  let inputId = $state('');
  let status = $state('Not connected. Nothing is sent until you press a button.');
  let running = $state('');
  let ready = $state(false);

  let pings = $state<{ way: PingWay; result: PingResult }[]>([]);
  let sweep = $state<SweepResult[]>([]);
  let dips = $state<{ way: string; millivolts: number | null }[]>([]);
  let tallies = $state<CcTally[]>([]);

  let audioInputs = $state<PortChoice[]>([]);
  let audioId = $state('');
  let recorder = $state.raw<BenchRecorder | null>(null);

  const claim = createMidiInputClaim('metamodule-bench');
  const ccListeners = new Set<(cc: number, value: number, atMs: number) => void>();
  const monitor = createCcMonitor();
  let stopRun: (() => void) | null = null;

  const canSend = $derived(connected && outputId !== '' && running === '');

  onMount(() => {
    ready = true;
  });
  onDestroy(() => {
    stopRun?.();
    claim.detach();
    recorder?.close();
    if (access) access.onstatechange = null;
  });

  function listPorts(ports: MIDIAccessLike['outputs']): PortChoice[] {
    return [...ports]
      .filter(([, p]) => p.state !== 'disconnected')
      .map(([id, p]) => ({ id, name: p.name ?? id }));
  }

  function refresh(): void {
    if (!access) return;
    outputs = listPorts(access.outputs);
    inputs = listPorts(access.inputs);
    if (outputId && !outputs.some((p) => p.id === outputId)) {
      outputId = '';
      stopRun?.();
      status = 'That output went away. Pick it again when it is back.';
    }
    if (inputId && !inputs.some((p) => p.id === inputId)) {
      inputId = '';
      listen();
    }
  }

  function adopt(granted: MIDIAccessLike): void {
    access = granted;
    access.onstatechange = refresh;
    connected = true;
    status = 'Connected. Pick the MetaModule in both lists.';
    refresh();
  }

  // No await before the request: the browser only asks during the press itself.
  async function connect(): Promise<void> {
    const outcome = await requestMidiAccess({ onLateResolve: adopt });
    if (outcome.kind === 'granted') adopt(outcome.access);
    else status = midiOutcomeMessage(outcome);
  }

  function onMidi(ev: MidiEventLike): void {
    if (!ev.data) return;
    const stamp = (ev as { timeStamp?: number }).timeStamp;
    const atMs = stamp && stamp > 0 ? stamp : performance.now();
    for (const { cc, value } of readCcs(ev.data)) {
      monitor.add(cc, value, atMs);
      for (const fn of ccListeners) fn(cc, value, atMs);
    }
    tallies = monitor.list();
  }

  function listen(): void {
    const input = inputId ? access?.inputs.get(inputId) : undefined;
    claim.attachOnly(input ? [input as unknown as MidiInputLike] : [], onMidi);
  }

  /** The port and clock a run uses, and the way to stop it. */
  function makeIo(): { io: BenchIo; stop: () => void } {
    const port = access?.outputs.get(outputId) as unknown as OutPort | undefined;
    if (!port) throw new Error('Pick an output first.');
    let stopped = false;
    let cancelWait: (() => void) | null = null;
    return {
      io: {
        send: (bytes, atMs) => port.send(bytes, atMs),
        now: () => performance.now(),
        wait: (ms) =>
          new Promise((resolve, reject) => {
            if (stopped) return reject(new Error('Stopped.'));
            const timer = setTimeout(() => {
              cancelWait = null;
              resolve();
            }, ms);
            cancelWait = () => {
              clearTimeout(timer);
              reject(new Error('Stopped.'));
            };
          }),
        onCc(fn) {
          ccListeners.add(fn);
          return () => ccListeners.delete(fn);
        },
      },
      stop() {
        stopped = true;
        cancelWait?.();
      },
    };
  }

  async function run(label: string, work: (io: BenchIo) => Promise<void> | void): Promise<void> {
    if (!canSend) return;
    running = label;
    status = `${label}…`;
    try {
      const { io, stop } = makeIo();
      stopRun = stop;
      await work(io);
      status = `${label}: done.`;
    } catch (err) {
      status = err instanceof Error ? err.message : String(err);
    } finally {
      recorder?.stop();
      running = '';
      stopRun = null;
    }
  }

  const ping = (way: PingWay): Promise<void> =>
    run(way === 'patch' ? 'Ping' : 'MIDI Feedback ping', async (io) => {
      const result = await pingMany(io, PING_COUNT, way);
      pings = [...pings, { way, result }];
    });

  const sweepRates = (): Promise<void> =>
    run('Rate sweep', async (io) => {
      sweep = [];
      await rateSweep(io, (r) => (sweep = [...sweep, r]));
    });

  const boundary = (): Promise<void> =>
    run('Boundary test', async (io) => {
      dips = [];
      let perVolt: number | null = null;
      if (recorder) {
        recorder.start();
        await calibrationStep(io);
        perVolt = readStep(recorder.stop(), recorder.sampleRate);
        if (perVolt === null) {
          setVolts(io, 0, 0);
          throw new Error('No 1 V step came in. Is Out 1 patched to input 1 of the audio device?');
        }
      }
      for (const way of BOUNDARY_WAYS) {
        // Past the end of the last run's way home to 0 V.
        await io.wait(300);
        recorder?.start();
        await boundaryRamp(io, way);
        const dip =
          recorder && perVolt !== null
            ? deepestDip(recorder.stop(), recorder.sampleRate, perVolt) * 1000
            : null;
        dips = [...dips, { way, millivolts: dip }];
      }
    });

  async function openAudio(): Promise<void> {
    recorder?.close();
    recorder = null;
    try {
      recorder = await openRecorder(audioId || null);
      const devices = await navigator.mediaDevices.enumerateDevices();
      audioInputs = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, i) => ({ id: d.deviceId, name: formatDeviceLabel(d, i) }));
      status = 'Audio input open.';
    } catch (err) {
      status = `Could not open the audio input: ${err instanceof Error ? err.message : err}`;
    }
  }

  function closeAudio(): void {
    recorder?.close();
    recorder = null;
  }

  function clearMonitor(): void {
    monitor.clear();
    tallies = [];
  }

  const ms = (v: number | null): string => (v === null ? '-' : `${v.toFixed(1)} ms`);
</script>

<svelte:head><title>MetaModule bench</title></svelte:head>

<main data-testid="mm-bench" data-ready={ready}>
  <h1>MetaModule bench</h1>
  <p>
    This page checks what a MetaModule does with the messages this app will send it. These buttons
    move real voltages. Before you press one, unplug anything on the MetaModule's outputs that you
    don't want moved.
  </p>
  <div class="bar">
    <button disabled={running === ''} onclick={() => stopRun?.()}>Stop</button>
    <span role="status" data-testid="mm-status">{status}</span>
  </div>

  <section>
    <h2>1. Patches</h2>
    <p>
      Copy these to the MetaModule's card or USB drive. On the MetaModule, turn on 14-bit CC in
      Settings, Prefs, MIDI. Then open PT Bridge 1.
    </p>
    <p>
      <a href="/metamodule/{BRIDGE_PATCH_FILE}" download>{BRIDGE_PATCH_FILE}</a>
      <a href="/metamodule/{BENCH_PATCH_FILE}" download>{BENCH_PATCH_FILE}</a>
      <a href="/metamodule/{SYNC_PATCH_FILE}" download>{SYNC_PATCH_FILE}</a>
      <a href="/metamodule/{SYNC_JACKS_PATCH_FILE}" download>{SYNC_JACKS_PATCH_FILE}</a>
      <a href="/metamodule/{SCOPE_PATCH_FILE}" download>{SCOPE_PATCH_FILE}</a>
    </p>
  </section>

  <section>
    <h2>2. Ports</h2>
    <button onclick={connect} disabled={connected}>Connect MIDI</button>
    <label>
      Send to
      <select bind:value={outputId} disabled={!connected || running !== ''} data-testid="mm-output">
        <option value="">Pick an output</option>
        {#each outputs as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
      </select>
    </label>
    <label>
      Listen to
      <select
        bind:value={inputId}
        onchange={listen}
        disabled={!connected || running !== ''}
        data-testid="mm-input"
      >
        <option value="">Pick an input</option>
        {#each inputs as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
      </select>
    </label>
  </section>

  <section>
    <h2>3. Is it there?</h2>
    <p>
      Sends {PING_COUNT} pings and times the answers. The second button works with MIDI Feedback
      instead of the patch's own reply.
    </p>
    <button disabled={!canSend || !inputId} onclick={() => ping('patch')}>Ping</button>
    <button disabled={!canSend || !inputId} onclick={() => ping('feedback')}>
      Ping by MIDI Feedback
    </button>
    {#if pings.length > 0}
      <table data-testid="mm-pings">
        <thead>
          <tr><th>Way</th><th>Answered</th><th>Fastest</th><th>Middle</th><th>Slowest</th></tr>
        </thead>
        <tbody>
          {#each pings as { way, result }, i (i)}
            <tr>
              <td>{way === 'patch' ? 'Patch' : 'MIDI Feedback'}</td>
              <td>{result.answered} of {result.sent}</td>
              <td>{ms(result.fastestMs)}</td>
              <td>{ms(result.middleMs)}</td>
              <td>{ms(result.slowestMs)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </section>

  <section>
    <h2>4. Set a voltage</h2>
    <p>Read each jack with a meter. Pull the USB cable while one is up: it should drop to 0 V.</p>
    <table>
      <tbody>
        {#each { length: MM_JACK_COUNT } as _, jack (jack)}
          <tr>
            <th scope="row">Out {jack + 1}</th>
            {#each VOLTS as v (v)}
              <td>
                <button
                  disabled={!canSend}
                  aria-label="Out {jack + 1} to {v} V"
                  onclick={() => run(`Out ${jack + 1} to ${v} V`, (io) => setVolts(io, jack, v))}
                >
                  {v} V
                </button>
              </td>
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
  </section>

  <section>
    <h2>5. How fast can it go?</h2>
    <p>
      Moves Out 1 between 0 and 1 V at 50 to 1000 changes a second, pinging all the while. Slow or
      missing answers show where it gives up. About 20 seconds.
    </p>
    <button disabled={!canSend || !inputId} onclick={sweepRates}>Rate sweep</button>
    {#if sweep.length > 0}
      <table data-testid="mm-sweep">
        <thead><tr><th>Per second</th><th>Answered</th><th>Middle</th><th>Slowest</th></tr></thead>
        <tbody>
          {#each sweep as r (r.rate)}
            <tr>
              <td>{r.rate}</td>
              <td>{r.answered} of {r.sent}</td>
              <td>{ms(r.middleMs)}</td>
              <td>{ms(r.slowestMs)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </section>

  <section>
    <h2>6. Does a slow ramp dip?</h2>
    <p>
      Each voltage goes out as two messages, so it may dip for a moment between them. This ramps Out
      1 down three ways. Watch it on a scope, or patch Out 1 to input 1 of an audio device and open
      that device here to have the dip measured.
    </p>
    <button onclick={openAudio} disabled={running !== ''}>Open audio input</button>
    <button onclick={closeAudio} disabled={!recorder || running !== ''}>Close it</button>
    {#if audioInputs.length > 0}
      <label>
        Audio device
        <select bind:value={audioId} onchange={openAudio} disabled={running !== ''}>
          <option value="">The usual one</option>
          {#each audioInputs as d (d.id)}<option value={d.id}>{d.name}</option>{/each}
        </select>
      </label>
    {/if}
    <button disabled={!canSend} onclick={boundary}>Boundary test</button>
    {#if dips.length > 0}
      <table data-testid="mm-dips">
        <thead><tr><th>Way</th><th>Deepest dip</th></tr></thead>
        <tbody>
          {#each dips as d (d.way)}
            <tr>
              <td>{d.way}</td>
              <td>{d.millivolts === null ? 'not measured' : `${d.millivolts.toFixed(0)} mV`}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </section>

  <section>
    <h2>7. Change patch from here</h2>
    <p>Sends Program Change 1. It only does something if you gave a patch that number.</p>
    <button
      disabled={!canSend}
      onclick={() => run('Program Change 1', (io) => programChange(io, 1))}
    >
      Program Change 1
    </button>
  </section>

  <section>
    <h2>8. What comes back</h2>
    <p>
      Open PT Bench 1 and turn knob A slowly from end to end, then patch a voltage into In 1. Knob A
      is CC 105 and In 1 is CC 106.
    </p>
    <button onclick={clearMonitor} disabled={tallies.length === 0}>Clear</button>
    {#if tallies.length > 0}
      <table data-testid="mm-monitor">
        <thead>
          <tr><th>CC</th><th>Last</th><th>Different values</th><th>Messages</th><th>Most in a second</th></tr>
        </thead>
        <tbody>
          {#each tallies as t (t.cc)}
            <tr>
              <td>{t.cc}</td><td>{t.last}</td><td>{t.values}</td><td>{t.messages}</td>
              <td>{t.perSecond}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </section>
</main>

<style>
  main {
    /* The app's body does not scroll, so this page does. */
    height: 100vh;
    overflow-y: auto;
    padding: 24px max(24px, calc(50vw - 360px)) 64px;
    background: var(--bg);
    color: var(--text);
    line-height: 1.5;
  }
  h1 {
    margin: 0 0 8px;
    font-size: 20px;
  }
  h2 {
    margin: 0 0 4px;
    font-size: 15px;
  }
  p {
    margin: 0 0 12px;
  }
  section {
    margin-top: 24px;
    padding-top: 16px;
    border-top: 1px solid var(--border);
  }
  /* Stop stays in reach however far down the page a test was started. */
  .bar {
    position: sticky;
    top: -24px;
    display: flex;
    align-items: center;
    padding: 8px 0;
    background: var(--bg);
    font-weight: 600;
  }
  .bar button {
    margin-bottom: 0;
  }
  button,
  select {
    margin: 0 8px 8px 0;
    padding: 6px 12px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--surface-2);
    color: var(--text);
    font: inherit;
  }
  button:disabled,
  select:disabled {
    opacity: 0.45;
  }
  a {
    margin-right: 16px;
    color: inherit;
  }
  table {
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }
  th,
  td {
    padding: 4px 16px 4px 0;
    text-align: left;
    font-weight: 400;
  }
  th {
    color: var(--text-dim);
  }
  td button {
    margin: 0;
  }
</style>

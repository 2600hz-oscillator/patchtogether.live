<script lang="ts" module>
  import { MASCHINE_DIAGRAM_SPOTS } from './MaschineDiagram.svelte';
  import { MASCHINE_DOCS_VIEWS, maschineDocsHelp, type MaschineDocsView } from './maschine-docs-rig';
  import { maschineHelpPresses } from '$lib/control/maschine/maschine-help';
  import { MASCHINE_SCENE_BUTTONS } from '$lib/control/maschine/maschine-modes';
  import { MaschineButton } from '$lib/control/maschine/maschine-protocol';

  /** Buttons no view gives anything to do, worked out from the help itself. */
  export function maschineUnusedButtons(): string[] {
    const used = [
      MaschineButton.IDEAS,
      // A-H work wherever there is a scene; the sample rack has five.
      ...MASCHINE_SCENE_BUTTONS,
      ...MASCHINE_DOCS_VIEWS.flatMap((v) => maschineHelpPresses(maschineDocsHelp(v.id).map((screens) => ({ screens }))).flat()),
    ];
    return MASCHINE_DIAGRAM_SPOTS.map(([name]) => name).filter(
      (name) => !used.includes((MaschineButton as Record<string, number>)[name] ?? -1),
    );
  }

  export type { MaschineDocsView };
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import MaschineDiagram, { printedName } from './MaschineDiagram.svelte';
  import { MaschineDocsRig } from './maschine-docs-rig';
  import { stickCheckLine, type StickManifest } from '$lib/ui/modules/maschineControl/maschine-stick';
  import type { MaschineHelpLine } from '$lib/control/maschine/maschine-help';
  import {
    MASCHINE_REPEAT_RATES,
    MASCHINE_SHIFT_PADS,
    chordDegree,
    keyboardNote,
    maschineNoteName,
    MASCHINE_KEYBOARD_START,
  } from '$lib/control/maschine/maschine-modes';

  type Props = { initialView?: MaschineDocsView; stick?: StickManifest | null };
  const { initialView = 'pad', stick = null }: Props = $props();

  let ready = $state(false);
  onMount(() => {
    ready = true;
  });

  // svelte-ignore state_referenced_locally — a seed: the reader owns the tab once the page is open.
  let view = $state<MaschineDocsView>(initialView);
  // svelte-ignore state_referenced_locally — the rig follows the tab; see pick().
  let rig = $state(new MaschineDocsRig(initialView));
  let tick = $state(0);
  /** A knob you clicked: its line comes from the help's knob labels. */
  let knobNote = $state<number | null>(null);
  const snap = $derived.by(() => {
    void tick;
    return rig.snapshot();
  });
  const pages = $derived(maschineDocsHelp(view));
  const leftLines = $derived(pages.flatMap((p) => p[0].lines));
  const rightLines = $derived(pages.flatMap((p) => p[1].lines));
  const lanes = $derived(pages[0] ? [...pages[0][0].above, ...pages[0][1].above] : []);
  const knobs = $derived(pages[0] ? [pages[0][0].below, pages[0][1].below] : []);

  function pick(v: MaschineDocsView) {
    view = v;
    rig = new MaschineDocsRig(v);
    knobNote = null;
    tick++;
  }

  function act(go: () => void) {
    knobNote = null;
    go();
    tick++;
  }

  const ROMAN = ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii', 'I'];
  const padLabels = $derived(
    Array.from({ length: 16 }, (_, p) => {
      switch (view) {
        case 'keyboard':
        case 'record':
          return maschineNoteName(keyboardNote(MASCHINE_KEYBOARD_START, p));
        case 'chord': {
          const up = (3 - (p >> 2)) * 4 + (p & 3) >= 8;
          return `${ROMAN[chordDegree(p)]}${up ? '7' : ''}`;
        }
        case 'design': // the numbers printed on the panel
          return String((3 - (p >> 2)) * 4 + (p & 3) + 1);
        default:
          return String(p + 1);
      }
    }),
  );

  const held = $derived(snap.holding.map((id) => printedName(Object.entries(MaschineButton).find(([, v]) => v === id)?.[0] ?? '')));

  function tabKeydown(e: KeyboardEvent) {
    const ids = MASCHINE_DOCS_VIEWS.map((v) => v.id);
    const i = ids.indexOf(view);
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % ids.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + ids.length) % ids.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = ids.length - 1;
    if (next < 0) return;
    e.preventDefault();
    pick(ids[next]!);
    document.getElementById(`mx-tab-${ids[next]}`)?.focus();
  }

  function swatch(l: MaschineHelpLine): string {
    if (!l.light) return '';
    return l.light.dim ? `${l.light.hex}55` : l.light.hex;
  }

  // What SHIFT and each pad does, by the number printed on the pad (1 is
  // bottom left). The names come from the modes, so a pad that starts doing
  // something new shows up here as soon as MASCHINE_SHIFT_PADS says so.
  const SHIFT_DOES: Record<number, string> = {
    1: 'Undo the last clip edit',
    2: 'Redo it',
    7: 'Every note a step earlier',
    8: 'Every note a step later',
    9: 'Delete the clip’s notes',
    10: 'Delete its automation, keep the notes',
    11: 'Copy the clip',
    12: 'Paste into the clip',
    13: 'The keys or the step note, down a semitone',
    14: 'Up a semitone',
    15: 'Down an octave',
    16: 'Up an octave',
  };
  const shiftRows = [13, 9, 5, 1].map((first) => [0, 1, 2, 3].map((k) => first + k));

  // What packages/maschine-plus/README.md says to type, in the folder with the file.
  const COPY_LINE =
    "ssh root@192.168.99.1 'tar -C /data -xzf - && sh /data/pt-maschine/stick.sh install' < pt-maschine-stick.tar.gz";

  const BY_HAND =
    "ssh -t root@192.168.99.1 'systemctl stop pt-maschine ni-maschine-plus-demo ni-mh1071-console; /data/pt-maschine/pt-maschine-linux-amd64'";

  const unused = maschineUnusedButtons().map(printedName);
  const rates = MASCHINE_REPEAT_RATES.map((r) => r.label);
</script>

<div class="mxdocs" data-testid="maschine-guide">
  <h1>Maschine+ control</h1>
  <p class="lede">
    Play the rack from a Maschine+. The pads launch clips and play notes, the knobs turn what’s on the
    screens, and there’s nothing to map: the Maschine follows the lane you pick.
  </p>

  <nav class="guide-nav" aria-label="Maschine+ guide contents">
    <a href="#setup">Set up</a>
    <a href="#panel">The panel</a>
    <a href="#everywhere">In every mode</a>
    <a href="#clips">Clips from the pads</a>
    <a href="#record">Recording</a>
    <a href="#ideas">Help on the device</a>
    <a href="#lights">Lights</a>
    <a href="#trouble">If it doesn’t work</a>
  </nav>

  <h2 id="setup">Set up</h2>
  <p>
    This doesn’t use NI’s Maschine software. The Maschine+ starts from a USB stick and runs a small program of
    ours, <code>pt-maschine</code>, which sends the panel to the browser and draws what the browser sends back
    on the screens. Your Maschine’s own storage, with your projects on it, isn’t touched: pull the stick out
    and it starts the way it always has.
  </p>
  <p>
    You need a USB stick of 16 GB or more that you can erase, a USB keyboard for one step, a USB cable, and a
    Mac. You only do steps 1 to 8 once.
  </p>
  <p class="warn">
    <strong>Step 2 can’t be undone.</strong> Unlocking a Maschine+ is permanent, and NI says it may void the
    warranty. Step 1 is a normal update, but there’s no way back to the older version either.
  </p>
  <ol data-testid="maschine-setup">
    <li>
      <strong>Update the Maschine+.</strong> Open SETTINGS, then SYSTEM. If the version is older than 2.4.0,
      install the update.
    </li>
    <li>
      <strong>Unlock it.</strong> In the same place, press ADVANCED, read the warning, and press UNLOCK.
    </li>
    <li>
      <strong>Make the stick.</strong> Download the developer image for Maschine+ 2.4.0 from NI’s
      <a href="https://docs.native-instruments.com/online-guides/maschine-plus-manual/en/maschine-plus-lab">Maschine Plus Lab page</a>
      (about 1 GB) and write it to the stick with balenaEtcher. This erases the stick, so check you picked the
      right one.
    </li>
    <li>
      <strong>Start from the stick.</strong> Switch the Maschine+ off, plug the stick in and switch it on. NI’s
      demo comes up on the left screen, and white text on the right one. Anyone on the same network can log in
      while it runs from the stick, so only use networks you trust.
    </li>
    <li>
      <strong>Turn on its USB link.</strong> Connect the Maschine+ to the Mac with the cable, in the port you’d
      use for Controller mode. Plug the keyboard into the other USB port, type this and press Return:
      <pre><code>ni-system-tools-cli otg set ethernet midi</code></pre>
      Wait about ten seconds. You can unplug the keyboard now.
    </li>
    <li>
      <strong>Get our files.</strong> In patchtogether.live, add <strong>maschine control</strong> to a rack.
      It’s under Hybrid. Open it and press <strong>Download the stick files</strong>. This program gets full
      control of the Maschine+, so check that you have the right file before you use it. In Terminal on the Mac:
      {#if stick}
        <pre><code>{stickCheckLine(stick.sha256)}</code></pre>
        It should end in “OK”. If it says “FAILED”, delete the file and download it again. The file’s SHA-256 is
        <code class="sha" data-testid="maschine-stick-sha">{stick.sha256}</code>.
      {:else}
        <span data-testid="maschine-stick-sha-none">this copy of the guide was built without the file, so it has
        no line to check it with. The guide on patchtogether.live does.</span>
      {/if}
      You can also build the file yourself from our source code, with
      <code>flox activate -- task maschine:build</code>. It lands in <code>packages/maschine-plus/bin</code>.
    </li>
    <li>
      <strong>Copy them to the stick.</strong> In the same Terminal window, in the folder with the file:
      <pre><code>{COPY_LINE}</code></pre>
      If it asks whether to trust the Maschine, type <code>yes</code>. It’s done when it says “Installed”.
    </li>
    <li>
      <strong>Switch the Maschine+ off and on.</strong> Leave the stick and the cable in. After a minute or so
      the screens say “waiting for patchtogether.live”. It does this by itself every time you switch it on.
    </li>
    <li>
      <strong>Add a clip player.</strong> The Maschine plays the rack’s clip player, so the rack needs one of
      those as well as maschine control;
      <a href="/docs/modules/clipplayer#quick-start">Clip Player’s guide</a> shows how to wire it.
    </li>
    <li>
      <strong>Connect.</strong> Press <strong>Connect Maschine</strong> in Chrome or Edge. The browser may ask
      two things: to use MIDI devices, and to reach devices on your local network. Allow both. The button says
      <strong>Connected</strong> and CHANNEL lights up on the Maschine.
    </li>
  </ol>
  <p>
    Step 8 is new and hasn’t been tried on a real Maschine+ yet. If the screens never say “waiting”,
    <a href="#byhand">start it by hand</a>.
  </p>
  <p>
    <strong>To update later,</strong> delete the old file, then do steps 6 and 7 again.
    <strong>To stop using it,</strong> switch off and pull the stick out. To keep the stick but get NI’s demo
    back, run <code>ssh root@192.168.99.1 sh /data/pt-maschine/stick.sh uninstall</code>.
  </p>
  <p>
    The module has nothing to set. It shows which mode you’re in and a small copy of each screen. Video for
    the screens goes over the USB cable’s network link when the browser allows it, and over MIDI when it
    doesn’t, which is slower. While video is on, the number next to the mode is how many pictures a second
    the screens get.
  </p>
  <p>
    You can pull the cable, restart the Maschine or close the laptop. When it’s back it connects by itself, in
    the mode and lane you left. Reloading the page connects it again too. <strong>Disconnect</strong> ends it.
  </p>

  <h2 id="panel">The panel</h2>
  <p>
    Pick a view to see the panel the way it looks with a small example rack: lane 1 has an analog vco, a
    filter and a delay, clip 2 is playing and clip 3 is waiting to start. <strong>Click any control</strong> to
    find out what it does there, the way IDEAS does on the Maschine. Buttons you hold down on the panel, like
    SHIFT, SELECT or MUTE, stay down here until you click them again.
  </p>

  <div class="tabs" role="tablist" aria-label="Maschine+ views">
    {#each MASCHINE_DOCS_VIEWS as t (t.id)}
      <button
        type="button"
        role="tab"
        disabled={!ready}
        id="mx-tab-{t.id}"
        aria-selected={view === t.id}
        aria-controls="mx-panel"
        tabindex={view === t.id ? 0 : -1}
        class:active={view === t.id}
        onclick={() => pick(t.id)}
        onkeydown={tabKeydown}
      >{t.label}</button>
    {/each}
  </div>

  <div id="mx-panel" class="view" role="tabpanel" tabindex="0" aria-labelledby="mx-tab-{view}" data-view={view}>
    <MaschineDiagram
      leds={snap.leds}
      screens={snap.screens}
      help={snap.help}
      design={snap.design}
      holding={snap.holding}
      {padLabels}
      onbutton={(id) => act(() => rig.lookUpButton(id))}
      onpad={(p) => act(() => rig.lookUpPad(p))}
      onknob={(k) => act(() => {
        if (!rig.helpUp) rig.toggleHelp();
        knobNote = k;
      })}
    />
    <div class="readout">
      <p class="lookup" aria-live="polite" data-testid="maschine-lookup">
        {#if knobNote !== null && snap.help}
          {@const b = snap.help[knobNote >> 2].below}
          <strong>Knob {knobNote + 1}</strong>
          {b ? ('span' in b ? b.span : (b.cells[knobNote & 3] ?? 'Nothing here')) : 'Nothing here'}
        {:else if snap.lookUp}
          {#if snap.lookUp.keys}<strong>{snap.lookUp.keys}</strong>{/if}
          {snap.lookUp.does}
        {:else if held.length}
          <strong>{held.join(' + ')}</strong> held. Click another control, or click it again to let go.
        {:else}
          {snap.line}. Click a control to see what it does.
        {/if}
      </p>
      <div class="help-buttons">
        <button type="button" disabled={!ready} onclick={() => act(() => { knobNote = null; rig.toggleHelp(); })}>
          {snap.help ? 'Close the help' : 'Show the help (IDEAS)'}
        </button>
        {#if snap.help && snap.help[0].pages > 1}
          <button type="button" aria-label="Last page" onclick={() => act(() => rig.turnPage(-1))}>◀</button>
          <span>Page {snap.help[0].page + 1} of {snap.help[0].pages}</span>
          <button type="button" aria-label="Next page" onclick={() => act(() => rig.turnPage(1))}>▶</button>
        {/if}
      </div>
    </div>

    {#if view === 'pad'}
      <h3>Pad mode: launch clips</h3>
      <p>
        The pads are the lane’s first 16 clips, clip 1 at the top left, reading across and down. A clip is dim
        in the lane’s colour, the playing clip is bright, and a clip waiting to start flashes.
      </p>
      <ul>
        <li>Hit a pad to start its clip at the end of the loop, as a launch in the app does. If nothing is playing, it starts at once.</li>
        <li>Hit it twice quickly to start it now.</li>
        <li>Hit the playing pad, or a dark one, to stop the lane at the end of the loop.</li>
      </ul>
      <p>The four buttons above the pads pick what the pads do: PAD MODE, KEYBOARD, CHORDS and STEP.</p>
    {:else if view === 'keyboard'}
      <h3>Keyboard: play notes</h3>
      <p>
        Sixteen notes a semitone apart on the lane you’re on, C4 at the bottom left, rising across and up to
        D#5. The key’s root is cyan, the other notes in the key are green and the rest are dim grey, as on a
        Launchpad or a Push. The key
        comes from the lane’s clip; with no key set it’s C major. A pad you hold turns white. Notes play with the
        transport stopped too.
      </p>
      <ul>
        <li>Turn the 4-D encoder to move the keys a semitone a click. Push it to go back to C4. SHIFT with pads 13 to 16 moves a semitone or an octave.</li>
        <li><strong>FIXED VEL</strong> makes every pad play at the same level, however hard you hit it. It’s bright while it’s on.</li>
        <li>Hold <strong>NOTE REPEAT</strong> and hold pads, and the notes repeat in time with the clock. Turn the encoder while you hold it to change the rate: {rates.join(', ')}.</li>
      </ul>
      <p>On a mono instrument, a note you hold takes over from the playing clip.</p>
    {:else if view === 'chord'}
      <h3>Chords: one pad, one chord</h3>
      <p>
        Each pad is a chord in the lane’s key. The bottom two rows are the key’s chords from I up to the I an
        octave higher; the top two rows are the same chords with a seventh. The chords on I are cyan, the other
        chords green and the other sevenths dim green. Turn the encoder to move them an octave. FIXED VEL and NOTE REPEAT work here
        too.
      </p>
      <p>A key that doesn’t have seven notes builds its chords on major. On a mono instrument the pads play single notes, like the keyboard.</p>
    {:else if view === 'step'}
      <h3>Step: edit a clip</h3>
      <p>
        The pads are 16 steps of one clip: the one you opened with SELECT and a pad, or else the one playing,
        or else the lane’s first note clip. Hit an empty step to put the note on it and hit it again to take it
        off. Turn the encoder to pick the note; you hear each one as you turn. ◀ and ▶ move through a clip longer
        than 16 steps.
      </p>
      <p>
        <strong>Hold a step to change it.</strong> It flashes white, and knobs 5 to 8 set its chance, how often
        it plays (every loop, every second loop, up to every eighth), how hard it plays and how long it lasts.
        Hold several steps to change them together.
      </p>
      <p>
        The colours say how a note plays. The lane’s colour plays every time. Red plays only some loops, purple
        has a chance of its own and orange follows the clip’s chance; these three are dim, so they look
        different in brightness as well as colour. None of them is ever the lane’s own colour: on a red lane,
        like the one here, red shows as pink. Grey is a step with a different note on it, and the white pad is
        where the clip is playing.
      </p>
      <p>
        SHIFT and STOP asks <strong>Delete clip?</strong> on the left screen. SHIFT and STOP again within five
        seconds takes the clip off its pad, and anything else keeps it. You’re back in pad mode, where the pad is
        dark now. SHIFT and pad 1 brings the clip back. To delete only the notes, use SHIFT and pad 9.
      </p>
    {:else if view === 'record'}
      <h3>Record: a new clip</h3>
      <p>
        This is the panel just after REC: the pads are a keyboard, REC flashes and the take waits for your
        first note. More in <a href="#record">Recording</a> below.
      </p>
    {:else if view === 'video'}
      <h3>Video: looks and video modules</h3>
      <p>
        CHANNEL takes you here from play mode. The pads are the clip player’s video looks: dim purple is a saved
        look, bright is the one on now, and flashing is waiting to come on. Hit a pad to change look at the end
        of the loop, or twice quickly to change now.
      </p>
      <p>
        The left screen shows a video module’s picture, starting with the main output. Turn the encoder, tilt
        it left or right, or press a button above the screens to pick another video module; push the encoder to
        go back to the main output. The right screen and all eight knobs are that module’s controls. Tilt up or
        down for more of them.
      </p>
    {:else if view === 'scene'}
      <h3>Scene: launch scenes</h3>
      <p>
        CHANNEL again brings you here. Each pad is a scene: green where there is one, bright while it plays,
        flashing while it waits. Hit one to launch it at the end of the loop, twice quickly to launch it now,
        and a dark pad to stop everything. The screen says <strong>Stop all at loop end</strong>, and the
        playing scene flashes until it happens. The screens’ titles begin with SCENES in green, and the knobs
        and lane buttons stay as they were, so you can keep playing the lane. CHANNEL goes on to play mode, and SHIFT with CHANNEL goes back one mode.
      </p>
    {:else if view === 'design'}
      <h3>Design: build the rack</h3>
      <p>
        Here you can add modules, move them, take them out and patch cables without going back to the
        computer. PLUG-IN opens it from any mode, and PLUG-IN again goes back to where you were. The music
        keeps playing.
      </p>
      <p>
        Pads, knobs and the encoder only look around. The rack changes when you press the button whose word
        says so, and the Maschine says it’s done only once it is.
      </p>
      <h4>Finding your way</h4>
      <p>
        The left screen lists what’s in one place, and in a lane the first module is at the bottom. The right screen
        shows where its signal goes. Pads 1 to 8 are the lanes. Pad 9 is the video area, 10 the mixer,
        11 Synesthesia, 12 Recorderbox, 13 and 14 the two sends, 15 the clip player and 16 Output 1. These are
        the numbers printed on the panel. Turn the encoder to pick a module; in a lane, right is up. Knob 8
        shows more about it, like each of its cables.
      </p>
      <h4>Add, move, take out</h4>
      <ul>
        <li><strong>Add</strong>, or BROWSER, lists what you can put here. Turn the encoder to go through it, and knobs 1 and 2 to look at another family or group. Knob 4 puts the module between two others. Press button 8 to add it.</li>
        <li>A lane patches a new module in for you. The video area doesn’t, so press <strong>Patch out</strong> when you want to see it.</li>
        <li><strong>Setup in app</strong> beside a name: that module does nothing until you pick a file, or allow the camera, microphone or MIDI, on the computer. The left screen says which.</li>
        <li><strong>Move</strong> slides the module up or down its lane while you turn, and button 8 puts it there.</li>
        <li>ERASE asks before it takes a module out. Button 6 takes it out, button 1 keeps it.</li>
      </ul>
      <h4>Patching</h4>
      <ul>
        <li><strong>Patch out</strong> and <strong>Patch in</strong> open the Matrix. Outputs are on the left, inputs on the right, and each pad is where one output meets one input. Press a pad to pick it, then button 8 to connect.</li>
        <li>A bright pad is already connected. An orange one means the input has a cable: button 8 says Review, and button 6 swaps the cable. A dark one won’t go together, and the screen says why.</li>
        <li>Too many jacks? Knobs 3 and 7 leave only one kind of signal, or one part of the module, like Aux Sends on the mixer. The names are the ones on the back of the module on screen.</li>
        <li><strong>From</strong> and <strong>To</strong> find another module, <strong>Cables</strong> lists what’s connected, and <strong>Unplug</strong> asks first.</li>
        <li>When one end is stereo and the other isn’t, you’re asked which side. <strong>Legs</strong> shows left and right as jacks of their own.</li>
      </ul>
      <h4>When it asks, and when it says no</h4>
      <ul>
        <li>If an edit would cost you something, like a cable you made yourself, button 8 says <strong>Review</strong>. The left screen is the rack now, the right one how it would be. Button 6 goes ahead.</li>
        <li><strong>Wait for the screens</strong>: you were quicker than the pictures. The button is dark until they catch up, then press again.</li>
        <li><strong>It changed: look</strong>: somebody else in the room changed the rack since you read the screen. Look again before you press.</li>
        <li><strong>It has gone</strong>: somebody took that module or cable out.</li>
        <li><strong>Stop recording first</strong>: that TWOTRACKS is recording and you’d lose the take. If it says <strong>Someone is recording</strong>, it’s another person’s take.</li>
        <li><strong>You are watching</strong>: you’re in the room to watch, so you can’t edit.</li>
        <li>The rack’s own devices, like the mixer, can’t be taken out.</li>
      </ul>
      <p>
        SHIFT with pads 1 and 2 is undo and redo, the same ones as Cmd-Z on the computer. Hold SHIFT
        and the screens say what each would do. If the last edit wasn’t made in Design, it takes a second press.
        In the middle of an edit they just drop it. If the cable comes out, an edit you hadn’t confirmed is dropped too.
      </p>
      <p>The clock, the scenes, MUTE, SOLO, VOLUME, TEMPO and REC work here as they do everywhere. With LOCK on, Design doesn’t open.</p>
    {/if}

    <details class="every" open>
      <summary>Every control in this view</summary>
      <p class="small">The same list IDEAS shows on the Maschine’s screens, left side of the panel first.</p>
      <div class="two">
        <table data-testid="maschine-left-table">
          <caption>Left side</caption>
          <tbody>
            {#each leftLines as l, i (i)}
              <tr><th scope="row">{l.keys}</th><td>{l.does}</td></tr>
            {/each}
          </tbody>
        </table>
        <table data-testid="maschine-right-table">
          <caption>Pad side</caption>
          <tbody>
            {#each rightLines as l, i (i)}
              <tr>
                <th scope="row">
                  {#if l.light}<span class="sw" class:flashing={l.light.flash} style:background={swatch(l)}></span>{/if}{l.keys}
                </th>
                <td>{l.does}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <table class="wide" data-testid="maschine-above-table">
        <caption>Buttons above the screens, and the knobs</caption>
        <tbody>
          <tr>
            <th scope="row">Buttons 1–8</th>
            <td>{lanes.map((l, i) => `${i + 1}: ${l ?? 'nothing'}`).join(' · ')}</td>
          </tr>
          {#each knobs as b, s (s)}
            <tr>
              <th scope="row">Knobs {s ? '5–8' : '1–4'}</th>
              <td>{b ? ('span' in b ? b.span.replace(/^Knobs [0-9-]+: /, '') : b.cells.join(' · ')) : 'Nothing here'}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </details>
  </div>

  <h2 id="everywhere">In every mode</h2>
  <dl class="facts">
    <dt>Modes</dt>
    <dd>CHANNEL goes from play to video to scene and back to play. SHIFT and CHANNEL goes back one. The mode’s name shows big on both screens for a moment.</dd>
    <dt>Design</dt>
    <dd>PLUG-IN opens the rack on both screens, over the mode you’re in. PLUG-IN again closes it. CHANNEL doesn’t stop there.</dd>
    <dt>Knobs</dt>
    <dd>The knobs turn the controls on the screens. Touch one to see its name and value big. Hold SHIFT while you turn for small steps.</dd>
    <dt>Transport</dt>
    <dd>PLAY starts the clock or stops it. STOP stops it. RESTART takes every clip back to its start, and starts the clock if it’s stopped.</dd>
    <dt>Tempo</dt>
    <dd>Hold TEMPO and turn the encoder, a beat per minute a click, or a tenth with SHIFT. Or tap TAP in time, three times or more. With no clock in the rack, both say <strong>No clock</strong>.</dd>
    <dt>Scenes on A–H</dt>
    <dd>The eight group buttons launch scenes 1 to 8 from any mode, lit like the scene pads. Twice quickly launches now. A dark one does nothing.</dd>
    <dt>Mute and solo</dt>
    <dd>Hold MUTE and press a lane button to mute or unmute it. Hold SOLO and press one to hear only that lane, and again to hear them all. These are the MUTE and SOLO buttons of that lane’s channel on the rack’s mixer, so its reverb on a send can go on. A lane that is both muted and soloed stays silent. While you hold either button, the lane buttons are bright for the lanes you can hear. The screens of a lane you can’t hear say MUTED.</dd>
    <dt>Volume</dt>
    <dd>Hold VOLUME: the encoder turns this lane’s volume on the rack’s mixer, and the eight knobs are the eight lanes’ volumes.</dd>
    <dt>Lock</dt>
    <dd>Press LOCK before a show. While it’s lit, nothing on the Maschine can stop the music, change the tempo or change a clip: those presses say <strong>Locked</strong>. You can still launch clips and scenes, play notes, turn knobs, mute, solo and move around. SHIFT and LOCK unlocks. Pulling the cable and putting it back doesn’t.</dd>
  </dl>

  <h3>In play and scene mode</h3>
  <dl class="facts">
    <dt>Lanes</dt>
    <dd>The eight buttons above the screens pick lanes 1 to 8. The picked lane is bright, lanes with modules in them are dim, and empty lanes are dark.</dd>
    <dt>Screens</dt>
    <dd>The left screen shows the lane’s bottom module and the right screen the one above it, each titled with the lane’s number and with its four main controls in the lane’s colour. A video module shows its picture.</dd>
    <dt>4-D encoder</dt>
    <dd>Tilt it left or right to move along the lane’s modules, up or down for more of their controls. Its arrows light where there’s somewhere to go.</dd>
  </dl>

  <h2 id="clips">Clips from the pads</h2>
  <p>These work in every play view. While you hold one of the four buttons, the pads show the lane’s clips, so you can see what you’re picking.</p>
  <dl class="facts">
    <dt>SELECT + pad</dt>
    <dd>Opens that clip in STEP. On a dark pad, makes a new, empty clip there and opens that.</dd>
    <dt>DUPLICATE + two pads</dt>
    <dd>Copies the first pad’s clip to the second. Keep holding and hit more pads for more copies.</dd>
    <dt>SCENE + pad</dt>
    <dd>Copies the clip with its automation and audio. It’s the same copy as the clip player’s right-click <strong>copy</strong>, so it pastes in the app, on a Launchpad or on a Push too.</dd>
    <dt>PATTERN + pad</dt>
    <dd>Pastes the copied clip there, over any clip that’s in that pad. While you hold PATTERN, the screens say what you’d paste.</dd>
  </dl>

  <h3 id="shift-pads">SHIFT and a pad</h3>
  <p>Hold SHIFT and hit a pad to do what’s printed above it. Pad 1 is the bottom left. Pads 7 to 12 edit a clip, so they work only in pad mode and STEP. While you hold SHIFT there, the left screen says which clip, like <strong>SHIFT: CLIP 3</strong>, and the pads that would delete something light red.</p>
  <div class="shift-grid" data-testid="maschine-shift-grid">
    {#each shiftRows as row, r (r)}
      {#each row as n (n)}
        {@const f = MASCHINE_SHIFT_PADS[n - 1]!}
        <div class="shift-pad" class:unused={!f.used}>
          <span class="n">{n}</span>
          <strong>{f.name}</strong>
          <span>{f.used ? (SHIFT_DOES[n] ?? '') : 'Not used here'}</span>
        </div>
      {/each}
    {/each}
  </div>
  <p class="small">Each press is its own undo step. The left screen says what happened, like <strong>Undone</strong> or <strong>Nothing to paste</strong>.</p>

  <h2 id="record">Recording</h2>
  <ul>
    <li><strong>REC</strong> records a new clip on the lane you’re on, once through. <strong>SHIFT + REC</strong> records it as an overdub, which keeps going round.</li>
    <li>The Maschine goes to play mode and the pads become a keyboard (CHORDS stays CHORDS). The take goes in the lane’s first empty slot, 16 steps long. A lane with no room says <strong>Lane is full</strong>.</li>
    <li>Until you play the first note, the lane buttons flash. Press one to move the take to that lane.</li>
    <li>With the transport stopped, your first note starts it from the top. With it running, the lane plays on as it was until your first note; then the new clip takes over, from its first step.</li>
    <li>While you record, the keys the clip is playing light white. Tap SHIFT to turn overdub on or off. REC stops the take. If you played nothing, the empty clip goes away.</li>
    <li>Knobs 5 to 8 set the clip’s speed, its length and its key. Knob 8 doubles the clip turning right, and halves it turning left.</li>
  </ul>
  <p>Recording only adds notes. It never takes any away.</p>

  <h2 id="ideas">Help on the device: IDEAS</h2>
  <p>
    Tap <strong>IDEAS</strong> and both screens show what every control does in the mode you’re in. Tap it
    again to close it, or hold it instead and let go when you’re done. Turn the encoder for more pages. The left
    screen covers the left side of the panel, the right screen the pad side.
  </p>
  <p>
    While the help is up, pressing a control doesn’t do anything, except STOP, which still stops the clock. It finds that control’s line and lights it,
    and a button that does nothing here says so. The buttons that do something are lit; the dark ones do
    nothing in this mode. Hold SHIFT and hit a pad to see that pad’s function by name. The panel above works the same way: press <strong>Show the help</strong> to see the
    pages the Maschine draws.
  </p>

  <h2 id="lights">Lights</h2>
  <table class="wide lights" data-testid="maschine-lights-table">
    <tbody>
      <tr><th scope="row">Dim</th><td>Something is there: a clip, a scene, a look, a lane with modules, a button you can use.</td></tr>
      <tr><th scope="row">Bright</th><td>Playing, picked, on, or held down.</td></tr>
      <tr><th scope="row">Flashing</th><td>Waiting: a clip, scene or look about to start, a scene about to stop, a take waiting for its first note (the lane buttons too), or <strong>Delete clip?</strong> waiting for a second SHIFT + STOP (STOP).</td></tr>
      <tr><th scope="row">REC</th><td>Flashing dim: a take is waiting. Bright: recording. Flashing bright: an overdub.</td></tr>
      <tr><th scope="row">White pad</th><td>You’re holding it, it’s where STEP’s clip is playing, or the take’s clip plays that note now. Flashing white is a step you’re holding to edit, or the clip DUPLICATE is copying.</td></tr>
      <tr><th scope="row">Red pad</th><td>Recording, or, while you hold SHIFT, a pad that would delete something. On a red lane both are pink.</td></tr>
      <tr><th scope="row">Cyan, green pads</th><td>On the keyboard: the key’s root, and the other notes in the key. A cyan or a green lane swaps in light blue or lime.</td></tr>
      <tr><th scope="row">LOCK</th><td>Bright: the Maschine is locked.</td></tr>
      <tr><th scope="row">Purple, green</th><td>Video looks, scenes.</td></tr>
      <tr><th scope="row">CHANNEL</th><td>The Maschine is connected and following the rack.</td></tr>
    </tbody>
  </table>

  <h3 id="unused">Not used</h3>
  <p data-testid="maschine-unused">
    {unused.join(', ')}, and SHIFT with pads 3 to 6. They stay dark, and IDEAS says so if you press one.
  </p>

  <h2 id="trouble">If it doesn’t work</h2>
  <dl class="facts">
    <dt>No Maschine found</dt>
    <dd>The browser can’t see it. Check the cable and that the Maschine started from the stick. It can take a minute after you switch it on. If its screens still show NI’s demo, do <a href="#setup">steps 7 and 8</a>, or <a href="#byhand">start it by hand</a>. It connects by itself once the browser sees it.</dd>
    <dt>Maschine unplugged</dt>
    <dd>It was connected and went away. Plug it back in. If it restarted, give it a minute.</dd>
    <dt>Maschine not ready</dt>
    <dd>It’s plugged in, but <code>pt-maschine</code> isn’t running. Switch the Maschine off and on, or <a href="#byhand">start it by hand</a>. It connects by itself.</dd>
    <dt>Update needed</dt>
    <dd>The Maschine is running a different version of <code>pt-maschine</code> from this page. The line under the button gives both numbers. If the Maschine’s is lower, do <a href="#setup">steps 6 and 7</a> again. If it’s higher, reload the page.</dd>
    <dt>MIDI not allowed</dt>
    <dd>Allow MIDI for this site in the browser’s settings and press again.</dd>
    <dt>Allow MIDI first</dt>
    <dd>The browser never answered. It may have hidden its question behind a small icon by the address bar. Click that, allow MIDI and press again.</dd>
    <dt>Use Chrome or Edge</dt>
    <dd>This browser can’t use MIDI devices.</dd>
    <dt>In another tab</dt>
    <dd>Another tab has the Maschine. Press the button to use it here instead.</dd>
    <dt>Connected · slow screens</dt>
    <dd>Everything works, but video is going over MIDI, about 5 pictures a second. In Chrome, allow local network access for this site and press the button. Edge on a Mac blocks the fast link; use Chrome there.</dd>
  </dl>
  <h3 id="byhand">Starting it by hand</h3>
  <p>
    If the Maschine+ doesn’t start <code>pt-maschine</code> by itself, do step 5 of the setup again, then run
    this in Terminal on the Mac and leave the window open:
  </p>
  <pre><code>{BY_HAND}</code></pre>
  <p>
    The screens should say “waiting for patchtogether.live”. If they don’t, the window says why. What happened
    at switch-on is in <code>/data/pt-maschine/run.log</code> on the stick.
  </p>

  <p class="small">
    The pictures and lists on this page come from the same code the Maschine runs, so they match what you see
    on the device. The panel is drawn to show where things are, not to scale.
  </p>
</div>

<style>
  .mxdocs {
    max-width: 980px;
    margin: 0 auto;
    padding: 1.5rem 1rem 4rem;
    color: var(--text, #cfd3df);
    line-height: 1.55;
  }
  h1 {
    font-size: 1.7rem;
    margin: 0 0 0.6rem;
  }
  h2 {
    font-size: 1.2rem;
    margin: 2.2rem 0 0.6rem;
    scroll-margin-top: 85px;
  }
  h3 {
    font-size: 1.02rem;
    margin: 1.4rem 0 0.4rem;
    scroll-margin-top: 85px;
  }
  h4 {
    font-size: 0.92rem;
    margin: 1.1rem 0 0.3rem;
  }
  .lede {
    font-size: 1.05rem;
    color: #b6bccb;
  }
  .guide-nav {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem 1.1rem;
    padding: 0.8rem 0;
    border-bottom: 1px solid #2a2f3a;
  }
  ol li {
    margin: 0.45rem 0;
  }
  pre {
    /* The whole line shows; it still copies as one. */
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    margin: 0.4rem 0;
    padding: 0.55rem 0.8rem;
    background: #181b22;
    border: 1px solid #2c313c;
    border-radius: 6px;
    font-size: 0.88rem;
  }
  .sha {
    overflow-wrap: anywhere;
  }
  .warn {
    padding: 0.6rem 0.8rem;
    border-left: 3px solid #e8433a;
    background: #221a1c;
  }
  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    margin: 1rem 0 0;
    border-bottom: 1px solid #2f3542;
  }
  .tabs button {
    background: none;
    border: 0;
    border-bottom: 3px solid transparent;
    color: #9aa0b2;
    font: inherit;
    font-weight: 600;
    padding: 0.45rem 0.75rem;
    cursor: pointer;
  }
  .tabs button:hover {
    color: inherit;
  }
  .tabs button.active {
    color: #f2f3f7;
    border-bottom-color: #e8433a;
  }
  .tabs button:focus-visible {
    outline: 2px solid #8fb4ff;
    outline-offset: -2px;
  }
  .readout {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem 1rem;
    padding: 0.6rem 0.8rem;
    background: #181b22;
    border: 1px solid #2c313c;
    border-radius: 8px;
  }
  .lookup {
    margin: 0;
    min-height: 1.5em;
  }
  .lookup strong {
    color: #fff;
    margin-right: 0.35rem;
  }
  .help-buttons {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.9rem;
  }
  .help-buttons button {
    background: #262b36;
    color: #e6e8ee;
    border: 1px solid #3a4150;
    border-radius: 6px;
    padding: 0.3rem 0.65rem;
    font: inherit;
    cursor: pointer;
  }
  .help-buttons button:hover {
    background: #2f3542;
  }
  .every {
    margin-top: 1.2rem;
  }
  .every summary {
    cursor: pointer;
    font-weight: 600;
  }
  .two {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1.2rem;
  }
  @media (max-width: 720px) {
    .two {
      grid-template-columns: 1fr;
    }
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.9rem;
    margin: 0.5rem 0;
  }
  caption {
    text-align: left;
    font-weight: 600;
    color: #9aa0b2;
    padding-bottom: 0.25rem;
  }
  th,
  td {
    text-align: left;
    vertical-align: top;
    padding: 4px 8px;
    border-bottom: 1px solid #262b35;
  }
  th {
    font-weight: 700;
    color: #e4e6ec;
    white-space: nowrap;
  }
  .lights th {
    width: 9rem;
  }
  .sw {
    display: inline-block;
    width: 0.8em;
    height: 0.8em;
    border-radius: 2px;
    margin-right: 0.4rem;
    vertical-align: -0.05em;
  }
  .sw.flashing {
    outline: 1px dashed #cfd3df;
    outline-offset: 1px;
  }
  .facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 0.45rem 1.2rem;
  }
  .facts dt {
    font-weight: 700;
    color: #e8e9ee;
  }
  .facts dd {
    margin: 0;
  }
  @media (max-width: 600px) {
    .facts {
      grid-template-columns: 1fr;
    }
    .facts dd {
      margin-bottom: 0.5rem;
    }
    th {
      white-space: normal;
    }
  }
  .shift-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 6px;
    max-width: 640px;
  }
  .shift-pad {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    min-height: 5.2rem;
    padding: 0.45rem 0.55rem;
    border-radius: 8px;
    background: #23262f;
    border: 1px solid #3a3f4c;
    font-size: 0.82rem;
    line-height: 1.3;
  }
  .shift-pad strong {
    color: #fff;
    font-size: 0.9rem;
  }
  .shift-pad .n {
    color: #7d8394;
    font-size: 0.75rem;
  }
  .shift-pad.unused {
    background: #17191f;
    color: #6f7585;
  }
  .shift-pad.unused strong {
    color: #8a90a0;
  }
  .small {
    font-size: 0.85rem;
    color: #9aa0b2;
  }
</style>

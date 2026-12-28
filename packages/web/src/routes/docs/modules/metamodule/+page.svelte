<script lang="ts">
  // METAMODULE BRIDGE — the player's guide. The module's own reference page
  // (/docs/modules/mmbridge) links here.
  import { BRIDGE_PATCH_FILE, SYNC_JACKS_PATCH_FILE, SYNC_PATCH_FILE } from '$lib/metamodule/patch-file';
</script>

<svelte:head>
  <title>MetaModule · modules · patchtogether.live</title>
  <meta
    name="description"
    content="Send voltages from the app to a 4ms MetaModule: set it up, load the patch, what the face tells you, and what to do when nothing happens."
  />
</svelte:head>

<section class="hero">
  <h1>MetaModule</h1>
  <div class="sub">Eight voltages from the app to a 4ms MetaModule, over one USB cable.</div>
</section>

<p>
  The <a href="/docs/modules/mmbridge">metamodule</a> module sends slow voltages, pitch and gates
  to the eight Out jacks of a real MetaModule. It does not send sound. For sound, and for anything
  that must land exactly on the beat, use the es-9 module.
</p>
<p>
  <strong>This is new and has not been tried on a real MetaModule yet.</strong> The first time,
  watch the outputs on a meter or a scope before you plug them into anything you care about.
</p>

<h2 id="setup">Set up the MetaModule once</h2>
<ol>
  <li>Update its firmware to 2.4.3. We wrote the patches against that version.</li>
  <li>
    Open Settings, Prefs, USB. Set <strong>USB Mode</strong> to Device Only and
    <strong>Device Mode</strong> to MIDI.
  </li>
  <li>Open Settings, Prefs, MIDI. Turn on <strong>14-bit CC</strong>.</li>
  <li>Plug the MetaModule into the computer with USB. If it was already plugged in, unplug it and plug it back in.</li>
</ol>
<p>
  Without 14-bit CC everything still works, but voltages move in steps of about 80 millivolts and
  pitch will sound out of tune. The app cannot see this setting, so check it yourself.
</p>

<h2 id="load">Load the patch file</h2>
<p>The app and the MetaModule only understand each other while one of our patches is playing.</p>
<ol>
  <li>
    Download <a href="/metamodule/{BRIDGE_PATCH_FILE}" download>PT Bridge 1</a>. For still shapes on
    video, download <a href="/metamodule/{SYNC_PATCH_FILE}" download>PT Sync 1</a> and
    <a href="/metamodule/{SYNC_JACKS_PATCH_FILE}" download>PT Sync Jacks 1</a> as well.
  </li>
  <li>
    Copy the file onto the MetaModule's microSD card. Put it at the top of the card, or one folder
    down. A USB drive will not work while the MetaModule is in Device Only mode.
  </li>
  <li>Put the card back. On the MetaModule, find the patch in the list, open it and press play.</li>
</ol>
<p>Only one patch plays at a time. Each one makes a different set of jacks work:</p>
<table>
  <thead>
    <tr><th>Patch</th><th>Out 1 to 3</th><th>Out 4 to 8</th><th>Sync inputs</th></tr>
  </thead>
  <tbody>
    <tr><td>PT Bridge 1</td><td>your cables</td><td>your cables</td><td>do nothing</td></tr>
    <tr><td>PT Sync Jacks 1</td><td>still shapes</td><td>your cables</td><td>work</td></tr>
    <tr><td>PT Sync 1</td><td>still shapes</td><td>nothing, 0 V</td><td>work</td></tr>
  </tbody>
</table>
<p>
  The module's face says which patch is playing and which jacks are live. <strong>Unplug the Out
  jacks before you open a different patch.</strong> For a moment, until the app has spoken to the new
  patch, a jack can be 5 volts too high.
</p>

<h2 id="bridge">Send a voltage</h2>
<ol>
  <li>In the app, add <strong>metamodule</strong> from Audio modules, I/O, and open it.</li>
  <li>Press <strong>Connect</strong>. The browser asks about MIDI the first time. Say yes. Chrome and Edge can do this; Safari cannot.</li>
  <li>Patch an LFO into <code>out1</code>. It comes out of Out 1 on the MetaModule.</li>
</ol>
<p>Each jack has two settings:</p>
<ul>
  <li>
    <strong>Class</strong> says what the signal is. <em>cv</em> is a moving value, <em>pitch</em> is
    one volt per octave, <em>gate</em> is on or off.
  </li>
  <li>
    <strong>Range</strong> says how big it is. Pick <em>0–1 V</em> for LZX video modules and
    <em>±5 V</em> for Eurorack.
  </li>
</ul>
<p>
  If the USB cable comes out, all eight jacks drop to 0 V. Plug it back in and they return by
  themselves. Removing the module from the rack also leaves the jacks at 0 V.
</p>

<h2 id="face">What the face tells you</h2>
<p>The sentence at the top always says what is happening or what to do next. The lamps say the same in short:</p>
<ul>
  <li><strong>SENDING</strong> is lit while voltages are going out.</li>
  <li><strong>PATCH</strong> is lit while one of our patches is answering. Hover over it to see how long a trip there and back takes.</li>
  <li><strong>RAMP</strong> shows up only with the two PT Sync patches. It is lit while a ramp is running on In 2.</li>
</ul>

<h2 id="sync">Shapes that stand still on the screen</h2>
<p>
  The PT Sync patches turn the MetaModule into a small video generator. The MetaModule cannot read video
  sync, so you give it a voltage that climbs from 0 to 1 V once down every field. The patch works
  out its shapes from that voltage, so they stay put.
</p>
<ol>
  <li>Set the MetaModule to a sample rate of <strong>96 kHz</strong> and a block size of <strong>16</strong>.</li>
  <li>
    On an LZX DWO3, set an oscillator to a locked vertical range and turn its frequency down until
    one soft fade fills the screen from top to bottom. Patch its sawtooth into
    <strong>In 2</strong> on the MetaModule. A vertical ramp from a TBC2 works too.
  </li>
  <li>Play PT Sync 1. In the app, press Connect. The RAMP lamp lights.</li>
  <li>
    To use Out 4 to 8 for your own cables at the same time, play PT Sync Jacks 1 instead. It gives the
    MetaModule more to do, so if it says it is overloaded, go back to PT Sync 1.
  </li>
  <li>Patch <strong>Out 1</strong>, <strong>Out 2</strong> or <strong>Out 3</strong> into the video rack. Each one is 0 to 1 V.</li>
  <li>
    Use the <strong>still shapes</strong> page of the module. <em>Bars</em> is how many, <em>phase</em>
    slides them, <em>shape</em> goes from a soft fade to a hard edge, <em>level</em> is how bright.
  </li>
</ol>
<p>
  A change waits for the next field to start, so turning a knob never tears the picture. If the ramp
  stops, the outputs go to 0 V about a fifth of a second later.
</p>

<h3>Move the shapes with a cable</h3>
<p>
  On the back of the module, phase, shape and level each have an input for each of the three outputs,
  such as <code>sync1_phase_cv</code>. The cable adds to the knob. At 0 the knob is where you left it.
  A full LFO, −1 to +1, moves it half its range each way.
</p>
<ul>
  <li><strong>Phase</strong> goes round and round, so a rising ramp scrolls the bars without a jump.</li>
  <li><strong>Shape</strong> and <strong>level</strong> stop at their ends. Put the knob in the middle to use a whole LFO.</li>
  <li>Level starts at the top. Turn it down first, or a cable can only make the bars darker.</li>
</ul>
<p>These wait for the next field too. Bars has no input.</p>

<h3>What it cannot draw</h3>
<p>
  It draws horizontal bars, and anything made from them. <strong>It cannot draw anything that changes
  from left to right</strong>: no vertical bars, no circles, no dots. One line of standard
  definition video lasts about 6 samples at 96 kHz, or 3 at 48 kHz, which is nowhere near enough
  to draw with. Let the DWO3 draw across the line and mix the two.
</p>

<h3>Why it sits a little low, and the seam</h3>
<p>
  A signal takes a moment to pass through the MetaModule, so the picture lands lower than the ramp.
  4ms measured under 1 millisecond at 96 kHz with a block of 16, and about 3.9 at 48 kHz with a block
  of 64. In NTSC that is about 14 lines, which the blanking at the top should hide, or about 61 lines, which
  you will see. In HD the same delay covers more lines, so expect to see it even at the fast setting.
  The delay does not change while you play. Slide the bars back with <em>phase</em>.
</p>
<p>
  At that height the last bar meets the first. If you see a line or a jump there, the ramp is
  not quite 1 V tall. Turn <strong>knob A</strong> on the MetaModule slowly until the jump closes.
</p>

<h2 id="nothing">When nothing happens</h2>
<ul>
  <li>
    <strong>"No MetaModule found."</strong> Check the USB mode and the cable. Some USB-C cables only
    charge, and some make the MetaModule take the wrong role; a USB-C to USB-A cable is the safe choice.
  </li>
  <li>
    <strong>"The bridge patch is not answering."</strong> The MetaModule is there, but our patch is
    not playing. Open one of our patches on it and press play.
  </li>
  <li>
    <strong>The browser never asked about MIDI.</strong> Look for a MIDI icon in the address bar,
    allow it, and press Connect again.
  </li>
  <li>
    <strong>Both lamps are lit and the jack does nothing.</strong> Check that the cable in the app
    goes to the same number as the jack. Press <strong>Push all</strong>. If you are in someone
    else's rack, only the computer that pressed Connect sends.
  </li>
  <li>
    <strong>The voltage is too small.</strong> A new jack starts at 0 to 1 V. For Eurorack, set its
    range to ±5 V.
  </li>
  <li>
    <strong>Notes come early or late next to the ES-9.</strong> Move <strong>Delay</strong> until they
    line up.
  </li>
  <li>
    <strong>The bars stand still but my cables do nothing.</strong> PT Sync 1 is playing. Open PT Sync
    Jacks 1 and use Out 4 to 8.
  </li>
  <li>
    <strong>RAMP is dark.</strong> Nothing useful is reaching In 2. Check that the oscillator is in a
    locked vertical range, and that you used the sawtooth.
  </li>
  <li>
    <strong>The bars roll or shimmer.</strong> The ramp is not locked to the same sync as the picture,
    or it is a horizontal one. Check the sync cable behind the DWO3.
  </li>
  <li>
    <strong>The MetaModule says it is overloaded.</strong> If PT Sync Jacks 1 is
    playing, open PT Sync 1. If it still says so, set it to 48 kHz. The shapes will then sit lower on
    the screen.
  </li>
</ul>

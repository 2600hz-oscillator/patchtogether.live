<script lang="ts">
  import { CLIP_LANES } from '$lib/audio/modules/clip-types';
  let { view = 'session' }: { view?: 'session' | 'notes' | 'audio' | 'song' } = $props();
  const colors = ['#ef6574', '#e1b34e', '#a3ce61', '#63ce94', '#55ced1', '#7694ed', '#ba86ed', '#db7cc0'];
  const lanes = Array.from({ length: CLIP_LANES }, (_, i) => i);
  // The view ids are stable anchors (tests and old bookmarks use them). What
  // each one draws follows the five-tab face: `session` is the Play tab under
  // the header, `notes` is the Edit tab, `audio` is the Audio Recorder tab with
  // the Edit tab's NOTES / AUDIO TAKE choice, `song` is Arrange and Print.
  const titles = {
    session: 'Play tab: the header on top, mutes above the launch grid, stops under it',
    notes: 'Edit tab: step and launch the clip at the top, then the tools and the piano roll',
    audio: 'Audio Recorder tab arms a lane; the Edit tab picks NOTES or AUDIO TAKE',
    song: 'The arrangement and a print are different recordings',
  };
</script>

<figure class="guide-figure" data-testid={`clip-guide-${view}`}>
  <svg viewBox="0 0 760 360" role="img" aria-label={titles[view]}>
    <title>{titles[view]}</title>
    <rect width="760" height="360" rx="10" fill="#171d25" />
    {#if view === 'session'}
      <text x="28" y="29" class="heading">PLAY TAB</text>
      <text x="520" y="29" class="muted">SCREEN LAYOUT · annotated guide</text>
      <!-- the header: on every tab -->
      <rect x="28" y="42" width="24" height="20" rx="3" fill="#292f38" stroke="#49515c" /><text x="40" y="56" text-anchor="middle">▶</text>
      <rect x="56" y="42" width="24" height="20" rx="3" fill="#292f38" stroke="#49515c" /><text x="68" y="56" text-anchor="middle">●</text>
      <rect x="84" y="42" width="84" height="20" rx="3" fill="#292f38" stroke="#49515c" /><text x="126" y="56" text-anchor="middle">−  120  +</text>
      <rect x="352" y="42" width="24" height="20" rx="3" fill="#292f38" stroke="#49515c" /><text x="364" y="56" text-anchor="middle">↶</text>
      <rect x="380" y="42" width="24" height="20" rx="3" fill="#292f38" stroke="#49515c" /><text x="392" y="56" text-anchor="middle">↷</text>
      <circle cx="33" cy="76" r="4" fill="#6dcea2" /><text x="42" y="80" class="tiny">SESSION</text>
      <circle cx="113" cy="76" r="4" fill="#3b4652" /><text x="122" y="80" class="tiny">ARR REC</text>
      <circle cx="193" cy="76" r="4" fill="#3b4652" /><text x="202" y="80" class="tiny">AUDIO</text>
      <circle cx="259" cy="76" r="4" fill="#3b4652" /><text x="268" y="80" class="tiny">AUTO</text>
      <!-- the launch grid: NOW and mutes above, stops under -->
      <rect x="28" y="114" width="40" height="20" rx="3" fill="#292f38" stroke="#49515c" /><text x="48" y="128" text-anchor="middle" class="tiny">NOW</text>
      {#each lanes as lane}
        <rect x={74 + lane * 42} y="94" width="36" height="14" rx="2" fill={colors[lane]} />
        <text x={92 + lane * 42} y="105" text-anchor="middle" class="tiny" style="fill:#17212b">{lane + 1}</text>
        <rect x={74 + lane * 42} y="114" width="36" height="20" rx="3" fill="#292f38" stroke="#49515c" />
        <text x={92 + lane * 42} y="128" text-anchor="middle">M</text>
        {#each Array(4) as _, slot}
          <rect x={74 + lane * 42} y={140 + slot * 26} width="36" height="22" rx="3" fill={slot === 0 ? colors[lane] : '#242b34'} fill-opacity={slot === 0 ? '.38' : '1'} stroke={lane === 0 && slot === 0 ? '#bf93ef' : '#454c56'} stroke-width={lane === 0 && slot === 0 ? 2 : 1} />
          {#if slot === 0}<text x={92 + lane * 42} y={155 + slot * 26} text-anchor="middle">{lane === 0 ? 'A' : 'N'}</text>{/if}
        {/each}
        <rect x={74 + lane * 42} y="246" width="36" height="20" rx="3" fill="#292f38" stroke="#49515c" />
        <text x={92 + lane * 42} y="260" text-anchor="middle">■</text>
      {/each}
      {#each Array(4) as _, slot}
        <rect x="28" y={140 + slot * 26} width="40" height="22" rx="3" fill="#242b34" stroke="#454c56" />
        <text x="48" y={155 + slot * 26} text-anchor="middle">▶</text>
      {/each}
      <rect x="28" y="246" width="40" height="20" rx="3" fill="#3a2630" stroke="#a45f6e" /><text x="48" y="260" text-anchor="middle" class="tiny">■ ALL</text>
      <rect x="28" y="280" width="376" height="26" rx="4" fill="#272f3a" stroke="#697586" />
      <text x="40" y="297">L1·S1</text><text x="92" y="297" class="muted">notes + audio take</text><text x="394" y="297" text-anchor="end">EDIT ▸</text>
      <text x="28" y="336" class="muted">Tabs: play · edit · audio recorder · arrange · setup</text>
      <path d="M412 58 H468 M412 124 H468 M412 186 H468 M412 293 H468" class="leader" />
      <text x="480" y="62" class="number">1</text><text x="501" y="62">The header is on every tab</text>
      <text x="480" y="83" class="muted">Transport, record, tempo, undo, four lamps.</text>
      <text x="480" y="128" class="number">2</text><text x="501" y="128">Mute above, stop under</text>
      <text x="480" y="149" class="muted">■ ALL in the corner stops every lane.</text>
      <text x="480" y="190" class="number">3</text><text x="501" y="190">Each row is a scene</text>
      <text x="480" y="211" class="muted">A = audio take attached. N = notes only.</text>
      <text x="480" y="232" class="muted">Eight slots are visible; four shown here.</text>
      <text x="480" y="297" class="number">4</text><text x="501" y="297">The selected clip</text>
      <text x="480" y="318" class="muted">EDIT ▸ opens it on the Edit tab.</text>
    {:else if view === 'notes'}
      <text x="28" y="29" class="heading">EDIT TAB · NOTES</text>
      <!-- the clip bar -->
      <rect x="28" y="42" width="24" height="24" rx="4" fill="#29313b" stroke="#667580" /><text x="40" y="59" text-anchor="middle">‹</text>
      <rect x="58" y="50" width="9" height="9" rx="2" fill={colors[0]} /><text x="73" y="59">L1·S1</text>
      <rect x="120" y="42" width="24" height="24" rx="4" fill="#29313b" stroke="#667580" /><text x="132" y="59" text-anchor="middle">›</text>
      <rect x="318" y="42" width="70" height="24" rx="4" fill="#224037" stroke="#6dcea2" />
      <rect x="394" y="42" width="83" height="24" rx="4" fill="#493d26" stroke="#dbb66e" />
      <text x="353" y="59" text-anchor="middle">NOW</text><text x="435" y="59" text-anchor="middle">QUEUE</text>
      <!-- the clip tools -->
      <rect x="28" y="74" width="449" height="27" rx="4" fill="#29313b" />
      <text x="40" y="92">major · 16st · ×2 · DIV 1 · − SW 0 + · VEL · SCALE…</text>
      {#each Array(7) as _, row}
        {#each Array(16) as _, col}
          {@const on = row === 4 && col % 4 === 0 || row === 2 && col % 4 === 2 || row === 0 && col === 12}
          <rect x={42 + col * 27} y={114 + row * 24} width="24" height="21" rx="2" fill={on ? '#69c79e' : col === 6 ? '#444c59' : '#29313b'} stroke={col % 4 === 0 ? '#667580' : '#39424c'} />
        {/each}
      {/each}
      <rect x="42" y="210" width="105" height="21" rx="2" fill="#69c79e" stroke="#effff8" stroke-width="2" />
      <text x="94" y="224" text-anchor="middle" class="tiny" style="fill:#17382a">selected tie</text>
      <text x="28" y="301" class="muted">← steps → · pitch increases upward</text>
      <rect x="28" y="314" width="104" height="26" rx="4" fill="#29313b" stroke="#667580" /><text x="80" y="331" text-anchor="middle">EMPTY CLIP</text>
      <text x="150" y="331" class="muted">RANGE: RNGLIM · RNGFLR</text>
      <text x="509" y="50" class="number">1</text><text x="531" y="50">Step to a clip and hear it</text>
      <text x="509" y="71" class="muted">‹ › step through the lane’s slots.</text>
      <text x="509" y="91" class="muted">NOW is immediate. QUEUE follows QNT.</text>
      <text x="509" y="126" class="number">2</text><text x="531" y="126">Clip tools</text>
      <text x="509" y="147" class="muted">Scale, length, division and velocity.</text>
      <text x="509" y="182" class="number">3</text><text x="531" y="182">Draw in the piano roll</text>
      <text x="509" y="203" class="muted">Click: add / select.</text>
      <text x="509" y="223" class="muted">Click the selected note: erase.</text>
      <text x="509" y="243" class="muted">Shift-click its endpoint: tie.</text>
      <text x="509" y="263" class="muted">Alt-click or VEL: change velocity.</text>
      <text x="509" y="283" class="muted">Right-click a note: its note menu.</text>
      <text x="509" y="318" class="number">4</text><text x="531" y="318">Under the editor</text>
      <text x="509" y="339" class="muted">EMPTY CLIP, then the RANGE controls.</text>
    {:else if view === 'audio'}
      <text x="28" y="29" class="heading">AUDIO RECORDER TAB</text>
      <text x="28" y="80" class="tiny">CLIP</text><text x="28" y="106" class="tiny">AUDIO</text><text x="28" y="132" class="tiny">LENGTH</text>
      {#each lanes as lane}
        <rect x={78 + lane * 46} y="44" width="40" height="14" rx="2" fill={colors[lane]} />
        <text x={98 + lane * 46} y="55" text-anchor="middle" class="tiny" style="fill:#17212b">{lane + 1}</text>
        <rect x={78 + lane * 46} y="66" width="40" height="20" rx="3" fill="#222831" stroke="#454c56" />
        <text x={98 + lane * 46} y="80" text-anchor="middle" class={lane === 0 ? '' : 'muted'}>{lane === 0 ? 'S1' : '–'}</text>
        <rect x={78 + lane * 46} y="92" width="40" height="20" rx="3" fill={lane === 0 ? '#5a2530' : '#292f38'} stroke={lane === 0 ? '#ef6574' : '#49515c'} />
        <circle cx={98 + lane * 46} cy="102" r="5" fill={lane === 0 ? '#ef6574' : '#4a525e'} />
        <rect x={78 + lane * 46} y="118" width="40" height="20" rx="3" fill="#292f38" stroke="#49515c" />
        <text x={98 + lane * 46} y="132" text-anchor="middle">{lane === 1 ? '∞' : '1'}</text>
      {/each}
      <rect x="28" y="146" width="412" height="24" rx="4" fill="#222831" />
      <text x="38" y="162" class="tiny">Arm a lane to record its mixer channel into the clip shown above it.</text>
      <text x="28" y="204" class="heading">EDIT TAB · THE SAME CLIP</text>
      <text x="28" y="233" class="tiny">PLAYS</text>
      <rect x="78" y="216" width="90" height="26" rx="4" fill="#29313b" stroke="#667580" />
      <rect x="176" y="216" width="120" height="26" rx="4" fill="#594073" stroke="#bf93ef" />
      <text x="123" y="234" text-anchor="middle">NOTES</text><text x="236" y="234" text-anchor="middle">AUDIO TAKE</text>
      <rect x="28" y="252" width="412" height="58" rx="4" fill="#222831" />
      {#each Array(66) as _, i}
        {@const height = 7 + Math.abs(Math.sin(i * 1.82) * Math.cos(i * .17)) * 41}
        <rect x={38 + i * 6} y={281 - height / 2} width="3" height={height} rx="1" fill="#b98ee8" />
      {/each}
      <text x="28" y="336" class="muted">Same clip → same mixer channel · cables stay connected</text>
      <text x="489" y="62" class="number">1</text><text x="511" y="62">Aim, then arm</text>
      <text x="489" y="84" class="muted">CLIP shows the slot the take goes to.</text>
      <text x="489" y="106" class="muted">AUDIO arms it. LENGTH: 1 loop or ∞.</text>
      <text x="489" y="150" class="number">2</text><text x="511" y="150">Replacing asks first</text>
      <text x="489" y="172" class="muted">REPLACE AND ARM, or CANCEL.</text>
      <text x="489" y="194" class="muted">Old take stays until the new one saves.</text>
      <text x="489" y="238" class="number">3</text><text x="511" y="238">Choose what this clip plays</text>
      <text x="489" y="260" class="muted">NOTES drives the voice.</text>
      <text x="489" y="282" class="muted">AUDIO TAKE plays its attached take.</text>
      <text x="489" y="304" class="muted">Automation plays with either.</text>
    {:else}
      <text x="28" y="30" class="heading">TWO WAYS TO CAPTURE A PERFORMANCE</text>
      <text x="28" y="64" fill="#dbb66e">ARRANGE TAB · timeline of launches</text>
      {#each Array(4) as _, lane}
        <rect x="28" y={78 + lane * 21} width="690" height="18" fill="#242c35" />
        <rect x={28 + lane * 34} y={80 + lane * 21} width={lane % 2 ? 310 : 204} height="14" rx="3" fill={colors[lane]} fill-opacity=".6" />
        <text x={38 + lane * 34} y={91 + lane * 21} class="tiny">slot {lane + 1}</text>
      {/each}
      <text x="28" y="187" class="muted">Records which clip launched, stopped or switched. Playback follows those clips.</text>
      <text x="28" y="222" fill="#78d2aa">PRINT · notes as played</text>
      {#each Array(4) as _, row}
        <line x1="28" y1={240 + row * 19} x2="718" y2={240 + row * 19} stroke="#3b4652" />
        {#each Array(5) as _, note}
          <rect x={38 + note * 124 + row * 18} y={230 + row * 19} width={24 + row * 6} height="8" rx="2" fill={colors[row]} />
        {/each}
      {/each}
      <text x="28" y="336" class="muted">Records emitted MIDI notes, gates and velocity. Neither row records an audio waveform.</text>
    {/if}
  </svg>
  <figcaption>{titles[view]}. Illustrative layout; the guide below explains the actual controls.</figcaption>
</figure>

<style>
  .guide-figure { margin:1.2rem 0 1.8rem; }
  svg { display:block; width:100%; height:auto; border:1px solid var(--doc-border-dim,#29434a); border-radius:10px; }
  text { font-family:ui-sans-serif,system-ui,sans-serif; font-size:13px; fill:#eef1f6; }
  .heading { font-size:15px; font-weight:700; letter-spacing:.7px; }
  .muted { fill:#bac4d0; font-size:12px; }
  .tiny { font-size:10px; }
  .number { fill:#91daeb; font-weight:800; }
  .leader { fill:none; stroke:#607586; }
  figcaption { color:var(--doc-fg-dim,#aab9be); font-size:max(.85em, var(--text-floor)); margin-top:.5rem; }
</style>

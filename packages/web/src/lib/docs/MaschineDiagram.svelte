<script lang="ts" module>
  // The Maschine+ panel, drawn for the guide. Where each group sits follows
  // NI's own description of the MK3 top panel, which NI says the Maschine+
  // shares (Maschine accessibility guide, "Maschine hardware layout"): the
  // twelve buttons top left in two columns of six; the eight screen buttons,
  // the two screens and the eight knobs to their right; the 4-D encoder under
  // the top-left buttons with VOLUME, SWING and TEMPO in a column to its right
  // and NOTE REPEAT and LOCK right of those; then PITCH, MOD, PERFORM and
  // NOTES, the touch strip, the group buttons A-H and the transport, down the
  // left; FIXED VEL, PAD MODE, KEYBOARD, CHORDS and STEP above the pads, and
  // SCENE to MUTE in a column beside them. The sizes are drawn, not measured.

  /** [name in MaschineButton and MaschineLed, x, y, w, h] */
  type Spot = readonly [string, number, number, number, number];

  const SCREEN_X = [186, 594] as const;
  const SCREEN_Y = 52;
  const SCREEN_W = 376;
  const SCREEN_H = 212;
  const quarter = (s: number, i: number) => SCREEN_X[s]! + (SCREEN_W * (i + 0.5)) / 4;

  const PAD_X = 594;
  const PAD_Y = 384;
  const PAD_PITCH = 94;
  const PAD_SIZE = 84;

  const LEFT_COLS = [24, 137, 250, 363];
  const LEFT_W = 100;

  export const MASCHINE_DIAGRAM_SPOTS: readonly Spot[] = [
    // Top left, two columns of six.
    ...[
      ['CHANNEL', 'PLUGIN'],
      ['IDEAS', 'MIXER'],
      ['BROWSER', 'SAMPLING'],
      ['LEFT', 'RIGHT'],
      ['FILE', 'SETTINGS'],
      ['AUTO', 'MACRO'],
    ].flatMap(([a, b], r) => [
      [a!, 24, 52 + r * 36, 66, 26] as const,
      [b!, 98, 52 + r * 36, 66, 26] as const,
    ]),
    // The eight buttons above the screens.
    ...Array.from({ length: 8 }, (_, i) => [`BUTTON_${i + 1}`, quarter(i >> 2, i & 3) - 38, 24, 76, 16] as const),
    // Beside the 4-D encoder.
    ['VOLUME', 150, 346, 88, 26],
    ['SWING', 150, 377, 88, 26],
    ['TEMPO', 150, 408, 88, 26],
    ['NOTE_REPEAT', 252, 346, 110, 40],
    ['LOCK', 252, 394, 110, 40],
    // Down the left.
    ...['PITCH', 'MOD', 'PERFORM', 'NOTES'].map((n, i) => [n, LEFT_COLS[i]!, 456, LEFT_W, 22] as const),
    ...['A', 'B', 'C', 'D'].map((n, i) => [n, LEFT_COLS[i]!, 520, LEFT_W, 34] as const),
    ...['E', 'F', 'G', 'H'].map((n, i) => [n, LEFT_COLS[i]!, 562, LEFT_W, 34] as const),
    ...['RESTART', 'ERASE', 'TAP', 'FOLLOW'].map((n, i) => [n, LEFT_COLS[i]!, 626, LEFT_W, 34] as const),
    ...['PLAY', 'REC', 'STOP', 'SHIFT'].map((n, i) => [n, LEFT_COLS[i]!, 668, LEFT_W, 34] as const),
    // Above and beside the pads.
    ['FIXED_VEL', 498, 342, 76, 28],
    ...['PAD_MODE', 'KEYBOARD', 'CHORDS', 'STEP'].map((n, c) => [n, PAD_X + PAD_PITCH * c, 342, PAD_SIZE, 28] as const),
    ...['SCENE', 'PATTERN', 'EVENTS', 'VARIATION', 'DUPLICATE', 'SELECT', 'SOLO', 'MUTE'].map(
      (n, k) => [n, 498, PAD_Y + k * 47, 76, 38] as const,
    ),
  ];

  const PRINTED: Record<string, string> = {
    PLUGIN: 'PLUG-IN',
    LEFT: '◀',
    RIGHT: '▶',
    NOTE_REPEAT: 'NOTE REPEAT',
    FIXED_VEL: 'FIXED VEL',
    PAD_MODE: 'PAD MODE',
  };

  /** The name printed on a control: "NOTE REPEAT", "PLUG-IN", "3". */
  export function printedName(name: string): string {
    if (name.startsWith('BUTTON_')) return name.slice(7);
    return PRINTED[name] ?? name;
  }
</script>

<script lang="ts">
  import { MASCHINE_LED_PAD, MASCHINE_VIDEO, MaschineButton, MaschineLed } from '$lib/control/maschine/maschine-protocol';
  import type { MaschineHelpScreen } from '$lib/control/maschine/maschine-help';
  import { paintMaschineHelp } from '$lib/control/maschine/maschine-help-paint';
  import type { MaschineDesignScreen } from '$lib/control/maschine/maschine-design';
  import { paintMaschineDesign } from '$lib/control/maschine/maschine-design-paint';
  import { maschineDocsLight, type MaschineDocsLight, type MaschineDocsScreen } from './maschine-docs-rig';
  import { MaschineScreenMode } from '$lib/control/maschine/maschine-protocol';

  interface Props {
    leds: Uint8Array;
    screens: [MaschineDocsScreen, MaschineDocsScreen];
    /** The help pages, drawn on the screens by the app's own painter. */
    help?: [MaschineHelpScreen, MaschineHelpScreen] | null;
    /** Design's screens, drawn the same way while the help is not up. */
    design?: [MaschineDesignScreen, MaschineDesignScreen] | null;
    /** Buttons held down, by id: ringed. */
    holding?: readonly number[];
    /** A short label on each pad, pad 0 (top left) first. */
    padLabels?: readonly string[];
    onbutton?: (id: number) => void;
    onpad?: (pad: number) => void;
    onknob?: (knob: number) => void;
    caption?: string;
  }
  let { leds, screens, help = null, design = null, holding = [], padLabels = [], onbutton, onpad, onknob, caption }: Props = $props();

  const W = 1000;
  const H = 770;
  const OFF_FILL = '#1c1f27';
  const OFF_STROKE = '#30343f';

  function light(name: string): MaschineDocsLight {
    const led = (MaschineLed as Record<string, number>)[name];
    return led === undefined ? { hex: null, bright: false, flash: false } : maschineDocsLight(leds[led] ?? 0);
  }

  function padLight(pad: number): MaschineDocsLight {
    return maschineDocsLight(leds[MASCHINE_LED_PAD + pad] ?? 0);
  }

  function lightWord(l: MaschineDocsLight): string {
    if (!l.hex) return 'dark';
    return `${l.bright ? 'bright' : 'dim'}${l.flash ? ', flashing' : ''}`;
  }

  /** Text on a lit control: dark on a bright light, light otherwise. */
  function ink(l: MaschineDocsLight): string {
    if (!l.hex) return '#6b7080';
    return l.bright ? '#111318' : '#eceef3';
  }

  const id = (name: string) => (MaschineButton as Record<string, number>)[name];

  function key(e: KeyboardEvent, go: () => void) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      go();
    }
  }

  // The help pages or Design, painted where the screens are.
  const drawn = $derived(help ?? design);
  let canvases: HTMLCanvasElement[] = $state([]);
  $effect(() => {
    if (!drawn) return;
    drawn.forEach((h, i) => {
      const c = canvases[i];
      const ctx = c?.getContext('2d');
      if (!c || !ctx) return;
      if ('lines' in h) paintMaschineHelp(ctx, h);
      else paintMaschineDesign(ctx, h);
      // The device writes the title top left in its own font; this stands in.
      ctx.font = '600 12px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f0f0f0';
      ctx.fillText(h.title, 8, 12);
      // For the browser test: how many times this screen has been drawn.
      c.dataset.painted = String(Number(c.dataset.painted ?? '0') + 1);
    });
  });

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;

  // The screens' dials: a ring from the bottom left, round clockwise, as far
  // as the value. The values are made up; the device shows the real ones.
  const DIAL_FRACS = [0.35, 0.62, 0.8, 0.5, 0.25, 0.7, 0.45, 0.9];
  function dialArc(cx: number, cy: number, frac: number): string {
    const r = 17;
    const at = (deg: number) => {
      const t = (deg * Math.PI) / 180;
      return `${(cx + r * Math.sin(t)).toFixed(1)} ${(cy - r * Math.cos(t)).toFixed(1)}`;
    };
    const sweep = frac * 270;
    return `M ${at(-135)} A ${r} ${r} 0 ${sweep > 180 ? 1 : 0} 1 ${at(-135 + sweep)}`;
  }
  const encoder = { cx: 82, cy: 388, r: 38 };
  const arrows: ReadonlyArray<readonly [string, string]> = [
    ['ENCODER_UP', `M ${encoder.cx - 8} ${encoder.cy - 46} l 8 -9 l 8 9 z`],
    ['ENCODER_DOWN', `M ${encoder.cx - 8} ${encoder.cy + 46} l 8 9 l 8 -9 z`],
    ['ENCODER_LEFT', `M ${encoder.cx - 46} ${encoder.cy - 8} l -9 8 l 9 8 z`],
    ['ENCODER_RIGHT', `M ${encoder.cx + 46} ${encoder.cy - 8} l 9 8 l -9 8 z`],
  ];
</script>

<figure class="mx-diagram" data-testid="maschine-diagram">
  <div class="panel">
    <svg viewBox="0 0 {W} {H}" role="group" aria-label="Maschine+ panel">
      <defs>
        <linearGradient id="mx-picture" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#2a1d4a" />
          <stop offset="0.55" stop-color="#14233f" />
          <stop offset="1" stop-color="#3a1630" />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width={W} height={H} rx="14" fill="#14161c" />

      <!-- The screens. -->
      {#each SCREEN_X as sx, s (sx)}
        <rect x={sx} y={SCREEN_Y} width={SCREEN_W} height={SCREEN_H} rx="4" fill="#0a0b0f" stroke={OFF_STROKE} />
        {#if !drawn}
          {@const sc = screens[s]}
          {#if sc.mode === MaschineScreenMode.Picture || sc.mode === MaschineScreenMode.Video}
            <rect x={sx + 1} y={SCREEN_Y + 1} width={SCREEN_W - 2} height={SCREEN_H - 2} rx="3" fill="url(#mx-picture)" />
            <text x={sx + SCREEN_W / 2} y={SCREEN_Y + SCREEN_H / 2 + 4} text-anchor="middle" class="screen-note">the module’s picture</text>
          {/if}
          <text x={sx + 12} y={SCREEN_Y + 22} class="screen-title" fill={sc.accentHex}>{sc.title}</text>
          {#if sc.mode !== MaschineScreenMode.Picture}
            {@const rows = sc.knobs.length > 4 ? 2 : 1}
            {#each sc.knobs as label, k (k)}
              {@const cx = sx + (SCREEN_W * ((k % 4) + 0.5)) / 4}
              {@const cy = SCREEN_Y + SCREEN_H - (rows === 2 ? (k < 4 ? 112 : 46) : 52)}
              {#if label !== null}
                <circle {cx} {cy} r="17" fill="none" stroke="#2c303a" stroke-width="4" />
                <path
                  d={dialArc(cx, cy, DIAL_FRACS[k % DIAL_FRACS.length]!)}
                  fill="none"
                  stroke={sc.accentHex}
                  stroke-width="4"
                  stroke-linecap="round"
                />
                {#if label}
                  <text x={cx} y={cy + 34} text-anchor="middle" class="screen-knob">{label}</text>
                {/if}
              {/if}
            {/each}
          {/if}
        {/if}
      {/each}

      <!-- The knobs. -->
      {#each Array.from({ length: 8 }, (_, i) => i) as k (k)}
        <g
          class="ctl"
          role="button"
          tabindex="0"
          aria-label="Knob {k + 1}"
          onclick={() => onknob?.(k)}
          onkeydown={(e) => key(e, () => onknob?.(k))}
        >
          <circle cx={quarter(k >> 2, k & 3)} cy="300" r="17" fill="#22252e" stroke="#3a3f4c" stroke-width="2" />
          <line x1={quarter(k >> 2, k & 3)} y1="286" x2={quarter(k >> 2, k & 3)} y2="294" stroke="#9aa0b2" stroke-width="2" />
          <text x={quarter(k >> 2, k & 3)} y="330" text-anchor="middle" class="small">{k + 1}</text>
        </g>
      {/each}

      <!-- The 4-D encoder and its four lights. -->
      <g
        class="ctl"
        role="button"
        tabindex="0"
        aria-label="4-D encoder, push"
        onclick={() => onbutton?.(MaschineButton.PUSH_ENCODER)}
        onkeydown={(e) => key(e, () => onbutton?.(MaschineButton.PUSH_ENCODER))}
      >
        <circle cx={encoder.cx} cy={encoder.cy} r={encoder.r} fill="#262a34" stroke="#41475a" stroke-width="3" />
        <circle cx={encoder.cx} cy={encoder.cy} r={encoder.r - 12} fill="#1d2029" />
      </g>
      {#each arrows as [name, d] (name)}
        {@const l = light(name)}
        <path
          {d}
          class="ctl {l.flash ? 'flash' : ''}"
          role="button"
          tabindex="0"
          aria-label="Encoder {name.slice(8).toLowerCase()}, {lightWord(l)}"
          fill={l.hex ?? OFF_FILL}
          fill-opacity={l.hex && !l.bright ? 0.4 : 1}
          stroke={OFF_STROKE}
          onclick={() => onbutton?.(id(name)!)}
          onkeydown={(e) => key(e, () => onbutton?.(id(name)!))}
        />
      {/each}

      <!-- The touch strip: not used yet. -->
      <rect x="24" y="488" width="452" height="16" rx="8" fill="#0f1116" stroke={OFF_STROKE} />

      <!-- Every button. -->
      {#each MASCHINE_DIAGRAM_SPOTS as [name, x, y, w, h] (name)}
        {@const l = light(name)}
        {@const held = holding.includes(id(name) ?? -1)}
        <g
          class="ctl"
          role="button"
          tabindex="0"
          aria-label="{printedName(name)}, {lightWord(l)}{held ? ', held' : ''}"
          aria-pressed={held}
          data-control={name}
          onclick={() => onbutton?.(id(name)!)}
          onkeydown={(e) => key(e, () => onbutton?.(id(name)!))}
        >
          <rect
            {x}
            {y}
            width={w}
            height={h}
            rx="4"
            class={l.flash ? 'flash' : ''}
            fill={l.hex ?? OFF_FILL}
            fill-opacity={l.hex && !l.bright ? 0.32 : 1}
            stroke={held ? '#ffffff' : l.hex && !l.bright ? l.hex : OFF_STROKE}
            stroke-width={held ? 3 : 1}
          />
          <text x={x + w / 2} y={y + h / 2 + 4} text-anchor="middle" class="label" fill={ink(l)}>{printedName(name)}</text>
        </g>
      {/each}

      <!-- The pads: pad 0 is the top left. -->
      {#each Array.from({ length: 16 }, (_, p) => p) as p (p)}
        {@const l = padLight(p)}
        {@const x = PAD_X + PAD_PITCH * (p & 3)}
        {@const y = PAD_Y + PAD_PITCH * (p >> 2)}
        <g
          class="ctl"
          role="button"
          tabindex="0"
          aria-label="Pad {(3 - (p >> 2)) * 4 + (p & 3) + 1}{padLabels[p] ? `, ${padLabels[p]}` : ''}, {lightWord(l)}"
          data-pad={p}
          onclick={() => onpad?.(p)}
          onkeydown={(e) => key(e, () => onpad?.(p))}
        >
          <rect
            {x}
            {y}
            width={PAD_SIZE}
            height={PAD_SIZE}
            rx="7"
            class={l.flash ? 'flash' : ''}
            fill={l.hex ?? OFF_FILL}
            fill-opacity={l.hex && !l.bright ? 0.3 : 1}
            stroke={l.hex && !l.bright ? l.hex : OFF_STROKE}
          />
          {#if padLabels[p]}
            <text x={x + 9} y={y + PAD_SIZE - 10} class="pad-label" fill={ink(l)}>{padLabels[p]}</text>
          {/if}
        </g>
      {/each}
    </svg>
    {#if drawn}
      {#each SCREEN_X as sx, s (sx)}
        <canvas
          bind:this={canvases[s]}
          width={MASCHINE_VIDEO.width}
          height={MASCHINE_VIDEO.visibleHeight}
          class="screen"
          data-testid="maschine-diagram-screen-{s}"
          style:left={pct(sx, W)}
          style:top={pct(SCREEN_Y, H)}
          style:width={pct(SCREEN_W, W)}
          style:height={pct(SCREEN_H, H)}
          aria-label="{s ? 'Right' : 'Left'} screen: {drawn[s].title}"
        ></canvas>
      {/each}
    {/if}
  </div>
  {#if caption}<figcaption>{caption}</figcaption>{/if}
</figure>

<style>
  .mx-diagram {
    margin: 1rem 0 0.6rem;
  }
  .panel {
    position: relative;
    border: 1px solid #343a48;
    border-radius: 14px;
    overflow: hidden;
  }
  svg {
    display: block;
    width: 100%;
    height: auto;
  }
  .screen {
    position: absolute;
    border-radius: 3px;
    image-rendering: auto;
  }
  .ctl {
    cursor: pointer;
    outline: none;
  }
  .ctl:focus-visible rect,
  .ctl:focus-visible circle,
  path.ctl:focus-visible {
    stroke: #8fb4ff;
    stroke-width: 3;
  }
  .label {
    font: 700 11px/1 system-ui, -apple-system, 'Segoe UI', sans-serif;
    letter-spacing: 0.02em;
    pointer-events: none;
  }
  .small {
    font: 600 10px/1 system-ui, -apple-system, 'Segoe UI', sans-serif;
    fill: #7d8394;
  }
  .pad-label {
    font: 700 13px/1 system-ui, -apple-system, 'Segoe UI', sans-serif;
    pointer-events: none;
  }
  .screen-title {
    font: 700 15px/1 system-ui, -apple-system, 'Segoe UI', sans-serif;
    letter-spacing: 0.03em;
  }
  .screen-note {
    font: italic 13px/1 system-ui, -apple-system, 'Segoe UI', sans-serif;
    fill: #8d93a6;
  }
  .screen-knob {
    font: 600 11px/1 system-ui, -apple-system, 'Segoe UI', sans-serif;
    fill: #c4c8d2;
  }
  .flash {
    animation: mx-flash 0.9s steps(1, end) infinite;
  }
  @keyframes mx-flash {
    50% {
      opacity: 0.35;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .flash {
      animation: none;
      stroke-dasharray: 5 4;
    }
  }
  figcaption {
    margin-top: 0.5rem;
    font-size: 0.85rem;
    color: #9aa0b2;
  }
</style>

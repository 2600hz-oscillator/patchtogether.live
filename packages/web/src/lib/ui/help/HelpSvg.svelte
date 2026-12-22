<script lang="ts">
  // Paints a help drawing (see help-svg.ts). Decoration only: the words that
  // matter are in the text beside it, so the picture is hidden from assistive
  // tech unless the caller gives it a label.
  import type { HelpNode } from './help-svg';

  let {
    nodes,
    width,
    height,
    label,
  }: { nodes: readonly HelpNode[]; width: number; height: number; label?: string } = $props();

  const SANS = "-apple-system, 'Segoe UI', Roboto, sans-serif";
  const MONO = 'ui-monospace, Menlo, monospace';
</script>

<svg
  viewBox="0 0 {width} {height}"
  preserveAspectRatio="xMidYMid meet"
  role={label ? 'img' : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : 'true'}
>
  {#each nodes as n, i (i)}
    {#if n.t === 'rect'}
      <rect
        x={n.x}
        y={n.y}
        width={n.w}
        height={n.h}
        rx={n.rx}
        fill={n.fill}
        stroke={n.stroke}
        stroke-width={n.sw}
        stroke-dasharray={n.dash}
        opacity={n.op}
      />
    {:else if n.t === 'text'}
      <text
        x={n.x}
        y={n.y}
        font-size={n.size}
        fill={n.fill}
        font-weight={n.bold ? 700 : undefined}
        font-family={n.mono ? MONO : SANS}
        text-anchor={n.anchor}
        letter-spacing={n.spacing}>{n.s}</text
      >
    {:else if n.t === 'path'}
      <path
        d={n.d}
        fill={n.fill}
        stroke={n.stroke}
        stroke-width={n.sw}
        stroke-linecap={n.round ? 'round' : undefined}
        stroke-dasharray={n.dash}
        opacity={n.op}
      />
    {:else}
      <circle cx={n.cx} cy={n.cy} r={n.r} fill={n.fill} opacity={n.op} />
    {/if}
  {/each}
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    height: auto;
  }
</style>

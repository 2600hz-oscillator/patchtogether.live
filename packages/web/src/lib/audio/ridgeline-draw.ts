import { clamp01, spreadTaps } from './wavecel-math';
import type { TerrainTable } from './ridgeline-terrain';

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Oblique projection of the surveyed elevations. The bright transect and
 * the cycle underneath both interpolate at the fractional play position. */
export function drawRidgeline(
  ctx: Context, table: TerrainTable, width: number, height: number, morph: number, spread: number,
): void {
  const { rows, low, high, frames } = table;
  const last = rows.length - 1;
  const position = clamp01(morph) * last;
  ctx.save();
  ctx.scale(width / 720, height / 360);
  ctx.fillStyle = '#090914';
  ctx.fillRect(0, 0, 720, 360);
  ctx.lineJoin = 'round';

  // The long axis runs west to east. North is the back edge.
  const x = (u: number, v: number) => 174 - 142 * v + 515 * u;
  const y = (u: number, v: number) => 148 + 109 * v + 30 * u;
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#43233e';
  ctx.beginPath();
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    ctx.moveTo(x(t, 0), y(t, 0));
    ctx.lineTo(x(t, 1), y(t, 1));
    ctx.moveTo(x(0, t), y(0, t));
    ctx.lineTo(x(1, t), y(1, t));
  }
  ctx.stroke();

  function trace(index: number) {
    const v = index / last;
    const a = rows[Math.floor(index)]!;
    const b = rows[Math.ceil(index)]!;
    const mix = index % 1;
    ctx.beginPath();
    for (let i = 0; i < a.length; i++) {
      const u = i / (a.length - 1);
      const z = (a[i]! + (b[i]! - a[i]!) * mix - low) / (high - low);
      ctx.lineTo(x(u, v), y(u, v) - 140 * z);
    }
  }

  const snow = ctx.createLinearGradient(0, 50, 0, 270);
  snow.addColorStop(0, '#ffe4a1');
  snow.addColorStop(0.35, '#ff925b');
  snow.addColorStop(0.68, '#d64b7c');
  snow.addColorStop(1, '#563672');
  for (let i = 0; i <= last; i++) {
    const v = i / last;
    trace(i);
    ctx.strokeStyle = snow;
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.lineTo(x(1, v), y(1, v));
    ctx.lineTo(x(0, v), y(0, v));
    ctx.fillStyle = 'rgba(10, 8, 24, 0.22)';
    ctx.fill();
  }

  for (const tap of spreadTaps(spread, position)) {
    if (tap.pan === 0 || tap.frameFloat < 0 || tap.frameFloat > last) continue;
    trace(tap.frameFloat);
    ctx.strokeStyle = `rgba(255, 194, 107, ${0.72 * tap.weight})`;
    ctx.lineWidth = 1.7;
    ctx.stroke();
  }
  const v = position / last;
  trace(position);
  ctx.strokeStyle = '#fff5bf';
  ctx.lineWidth = 3.6;
  ctx.stroke();
  ctx.lineTo(x(1, v), y(1, v));
  ctx.lineTo(x(0, v), y(0, v));
  ctx.fillStyle = 'rgba(255, 101, 74, 0.28)';
  ctx.fill();

  // Show the actual detrended height or grade, before spread and fold.
  ctx.strokeStyle = '#563046';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(30, 319);
  ctx.lineTo(690, 319);
  ctx.stroke();
  const a = frames[Math.floor(position)]!;
  const b = frames[Math.ceil(position)]!;
  ctx.beginPath();
  for (let i = 0; i <= a.length; i++) {
    const j = i % a.length;
    const sample = a[j]! + (b[j]! - a[j]!) * (position % 1);
    ctx.lineTo(30 + 660 * i / a.length, 319 - 33 * sample);
  }
  ctx.strokeStyle = '#ffe8ac';
  ctx.lineWidth = 2.3;
  ctx.stroke();
  ctx.lineTo(690, 319);
  ctx.lineTo(30, 319);
  ctx.fillStyle = 'rgba(245, 64, 124, 0.45)';
  ctx.fill();
  ctx.restore();
}

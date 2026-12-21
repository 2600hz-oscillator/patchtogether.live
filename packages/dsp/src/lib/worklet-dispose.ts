// THE DISPOSE MESSAGE — how a removed module's worklet processor is let go.
//
// Most processors return `true` from process() for as long as they exist. Per
// the Web Audio spec that return value keeps the node "actively processing",
// so the browser never collects it: when a module is removed, its processor
// (and every buffer it holds) stays in memory for the life of the page, even
// though the module disconnected everything.
//
// The web side posts `{ type: 'dispose' }` to every worklet node a module
// built, right after the module's own dispose() runs (see
// `releaseOwnedWorklets` in packages/web/src/lib/audio/worklet-guard.ts and
// its call in AudioEngine.removeNode). A processor that handles the message
// drops its large buffers and returns `false` from then on, which lets the
// browser collect it.
//
// The bare string 'dispose' is accepted too: BEADS, PHASES and CV-CLOCK used
// it before this shared message existed.
//
// IMPORTANT: worklet entry files must not `export` at the top level (it leaks
// into the bundled dist file and breaks the ART classic-script eval). Import
// from here; this lib file is bundled in.

export const WORKLET_DISPOSE = 'dispose' as const;

/** True for the dispose message, in either of its two shapes. */
export function isDisposeMessage(data: unknown): boolean {
  if (data === WORKLET_DISPOSE) return true;
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { type?: unknown }).type === WORKLET_DISPOSE
  );
}

/**
 * For a processor with no other port traffic: listen for the dispose message.
 * A no-op when there is no port (the ART / unit-test registerProcessor shims
 * construct processors from a bare `class {}`).
 */
export function onDisposeMessage(port: MessagePort | undefined, fn: () => void): void {
  if (!port) return;
  port.onmessage = (e: MessageEvent) => {
    if (isDisposeMessage(e.data)) fn();
  };
}

/**
 * Set the named fields to null so the buffers behind them can be collected
 * even if something on the main thread still holds the node. Call it ONLY
 * after the processor has stopped reading those fields: process() must return
 * false before touching them, and the port handler must ignore later messages.
 * (String keys because TypeScript's `keyof` cannot see private fields; the
 * retained-bytes test in worklet-dispose.test.ts catches a misspelt name.)
 */
export function dropFields(target: object, keys: readonly string[]): void {
  const t = target as Record<string, unknown>;
  for (const k of keys) t[k] = null;
}

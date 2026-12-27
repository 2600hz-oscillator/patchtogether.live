// Which modules are not running ON THIS COMPUTER, so that their faces can say so.
//
// Written by the reconciler (a module that could not be started), the worklet
// guard (one whose sound code crashed) and the video engine (the browser took
// the graphics away). Read by ModuleShell and Canvas.
//
// It never goes into the shared rack: another person in the room may have the
// same module working.
import { SvelteMap } from 'svelte/reactivity';

export type FailureKind =
  /** Its engine could not be made. */
  | 'start'
  /** It was running and its sound code crashed. */
  | 'stopped'
  /** The browser took the graphics away from every video module. */
  | 'picture';

export interface ModuleFailure {
  readonly kind: FailureKind;
  /** How many times the player has pressed Try again. */
  readonly tries: number;
  /** A try is under way. */
  readonly trying: boolean;
}

interface FailedNode {
  readonly id: string;
  readonly type: string;
}

/** These carry on by themselves after a crash: AUDIO OUT swaps in a plain
 *  limiter (audio-out.ts), so the rack is still heard. */
const RECOVERS_ALONE: ReadonlySet<string> = new Set(['audioOut']);

const failures = new SvelteMap<string, ModuleFailure>();

export const moduleFailure = (id: string): ModuleFailure | undefined => failures.get(id);
export const allModuleFailures = (): ReadonlyMap<string, ModuleFailure> => failures;

export function noteModuleFailure(node: FailedNode, kind: FailureKind): void {
  if (kind === 'stopped' && RECOVERS_ALONE.has(node.type)) return;
  failures.set(node.id, { kind, tries: failures.get(node.id)?.tries ?? 0, trying: false });
}

export function clearModuleFailure(id: string): void {
  failures.delete(id);
}

/** The new engine is up. A crash reported while it was being made stands. */
export function moduleStarted(id: string): void {
  if (failures.get(id)?.trying) failures.delete(id);
}

export function clearAllModuleFailures(): void {
  failures.clear();
}

/** What Canvas lends the faces, which cannot reach the engine or the menu. */
interface FailureActions {
  retry(id: string): void;
  /** False, having said why, when making it again would lose something. */
  mayRetry(id: string): boolean;
  remove(id: string): void;
  canRemove(id: string): boolean;
}
let actions = $state.raw<FailureActions | null>(null);
export function setFailureActions(a: FailureActions | null): void {
  actions = a;
}

export function retryModule(id: string): void {
  const f = failures.get(id);
  if (!f || f.trying || !actions?.mayRetry(id)) return;
  failures.set(id, { ...f, tries: f.tries + 1, trying: true });
  actions.retry(id);
}
export const removeFailedModule = (id: string): void => actions?.remove(id);
export const canRemoveFailedModule = (id: string): boolean => actions?.canRemove(id) ?? false;

/** Making the engine again cannot bring the browser's graphics back. */
export const canRetry = (f: ModuleFailure): boolean => f.kind !== 'picture';

/** What the notice says. `name` is given where the module itself is not in view. */
export function failureText(f: ModuleFailure, name = 'This module'): string {
  if (f.kind === 'picture') return `${name} lost its picture. Save your rack, then reload the page.`;
  if (f.tries > 0 && !f.trying) return `${name} is still not running.`;
  return f.kind === 'start' ? `${name} did not start.` : `${name} stopped working.`;
}

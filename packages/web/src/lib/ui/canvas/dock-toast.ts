// What the rack's one toast can be given besides its words. The toast itself
// lives in Canvas.svelte (`showDockToast`).

/** One button on the toast, such as Undo. */
export interface ToastAction {
  label: string;
  run: () => void;
}

export interface ToastOptions {
  /** Screen point the toast belongs to; without one it sits bottom centre. */
  at?: { x: number; y: number } | null;
  /** Something went wrong: the colours of ErrorNotice.svelte. */
  error?: boolean;
  /** With a button the toast stays up longer. */
  action?: ToastAction | null;
  /** How long it stays, when the usual time does not suit. */
  ms?: number;
}

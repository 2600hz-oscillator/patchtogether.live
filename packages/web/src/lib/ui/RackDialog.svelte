<script lang="ts">
  // The app's own question box, for "this will replace your rack" and for
  // handing over a link the clipboard would not take. A native modal dialog, so
  // the rack underneath cannot be clicked or focused while it is up.
  import type { Snippet } from 'svelte';

  interface Props {
    title: string;
    lines?: readonly string[];
    /** The button that goes ahead. Left out, the box only has a close button. */
    confirm?: string;
    cancel?: string;
    /** A second way out. It leaves the box open; the caller closes it. */
    extra?: string;
    onConfirm?: () => void;
    onCancel: () => void;
    onExtra?: () => void;
    children?: Snippet;
  }
  let {
    title,
    lines = [],
    confirm,
    cancel = 'Cancel',
    extra,
    onConfirm,
    onCancel,
    onExtra,
    children,
  }: Props = $props();

  let el = $state<HTMLDialogElement | null>(null);
  const uid = $props.id();

  $effect(() => {
    const dialog = el;
    if (!dialog) return;
    dialog.showModal();
    // The rack listens for single keys on the window (Tab flips it, Backspace
    // deletes, M opens the mixer). None of them may act while a question is up.
    // The browser's own handling (Tab moves focus, Enter presses, Esc cancels)
    // is not stopped by this.
    const keep = (e: KeyboardEvent) => e.stopImmediatePropagation();
    window.addEventListener('keydown', keep, true);
    return () => {
      window.removeEventListener('keydown', keep, true);
      dialog.close();
    };
  });
</script>

<!-- Focus starts on the way out, so Enter alone never throws a rack away. -->
<dialog
  bind:this={el}
  data-testid="rack-dialog"
  aria-labelledby={`${uid}-title`}
  aria-describedby={`${uid}-text`}
  oncancel={(e) => {
    e.preventDefault();
    onCancel();
  }}
>
  <h2 id={`${uid}-title`}>{title}</h2>
  <div id={`${uid}-text`}>
    {#each lines as l (l)}<p>{l}</p>{/each}
  </div>
  {@render children?.()}
  <div class="actions">
    <!-- svelte-ignore a11y_autofocus -- a modal the person opened; focus must start on the way out -->
    <button type="button" data-testid="rack-dialog-cancel" autofocus={!children} onclick={onCancel}>{cancel}</button>
    {#if extra}
      <button type="button" data-testid="rack-dialog-extra" onclick={onExtra}>{extra}</button>
    {/if}
    {#if confirm}
      <button type="button" class="go" data-testid="rack-dialog-confirm" onclick={onConfirm}>{confirm}</button>
    {/if}
  </div>
</dialog>

<style>
  dialog {
    width: min(440px, calc(100vw - 32px));
    margin: auto;
    padding: 18px 20px 16px;
    border: 1px solid #404652;
    border-radius: 6px;
    background: #14171c;
    color: #eef1f5;
    font-family: system-ui, sans-serif;
    font-size: 0.85rem;
    line-height: 1.45;
    box-shadow: 0 18px 60px rgb(0 0 0 / 70%);
  }
  dialog::backdrop {
    background: rgb(6 8 12 / 60%);
  }
  h2 {
    margin: 0 0 8px;
    font-size: 1rem;
    font-weight: 600;
    color: inherit;
  }
  p {
    margin: 0 0 8px;
    color: #c3c9d3;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 14px;
  }
  button {
    padding: 6px 12px;
    border: 1px solid #404652;
    border-radius: 3px;
    background: #2a2f3a;
    color: #eef1f5;
    font: inherit;
    font-size: 0.8rem;
    cursor: pointer;
  }
  button:hover {
    background: #353a47;
  }
  button:focus-visible {
    outline: 2px solid #6fb3ff;
    outline-offset: 1px;
  }
  .go {
    border-color: #a04a4a;
    background: #3a1c20;
    color: #ffc4c4;
  }
  .go:hover {
    background: #50262b;
  }
</style>

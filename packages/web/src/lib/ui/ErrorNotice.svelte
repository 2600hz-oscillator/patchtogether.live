<script lang="ts">
  // THE way the app says that something went wrong: one look, the words first,
  // then what the player can do. For a message with no place of its own, use the
  // rack's toast (`showDockToast(…, { error: true })`), which has the same
  // colours. The style is in routes/global.css.
  import type { Snippet } from 'svelte';

  interface NoticeAction {
    label: string;
    run: () => void;
    testid?: string;
    disabled?: boolean;
  }
  interface Props {
    children: Snippet;
    testid?: string;
    actions?: NoticeAction[];
  }
  let { children, testid, actions = [] }: Props = $props();
</script>

<div class="error-notice nodrag nopan" role="alert" data-testid={testid}>
  <span>{@render children()}</span>
  {#each actions as a (a.label)}
    <button type="button" data-testid={a.testid} disabled={a.disabled} onclick={a.run}>{a.label}</button>
  {/each}
</div>

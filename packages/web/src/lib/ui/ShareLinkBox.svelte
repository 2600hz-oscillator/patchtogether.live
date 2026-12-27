<script lang="ts">
  // The share link in a box, to copy by hand when the browser refuses to.
  import RackDialog from '$lib/ui/RackDialog.svelte';

  interface Props {
    link: string;
    onClose: () => void;
  }
  let { link, onClose }: Props = $props();
</script>

<RackDialog
  title="Copy this link"
  lines={['Your browser did not let us copy it for you. Anyone with this link can join.']}
  cancel="Done"
  onCancel={onClose}
>
  <!-- svelte-ignore a11y_autofocus -- opened by the person, to copy this very field -->
  <input
    data-testid="share-link-text"
    aria-label="Share link"
    readonly
    autofocus
    value={link}
    onfocus={(e) => e.currentTarget.select()}
  />
</RackDialog>

<style>
  input {
    box-sizing: border-box;
    width: 100%;
    padding: 6px 8px;
    border: 1px solid #404652;
    border-radius: 3px;
    background: #0e1116;
    color: #eef1f5;
    font-family: ui-monospace, monospace;
    font-size: 0.75rem;
  }
</style>

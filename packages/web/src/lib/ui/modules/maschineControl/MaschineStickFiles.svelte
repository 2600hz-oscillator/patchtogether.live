<script lang="ts">
  // The download for the Maschine+'s USB stick (owner, 2026-12-26: "we can put
  // the daemon as a download button in the maschine widget").
  // `found` is undefined until the app has said whether it has the file.
  import { STICK_FILE, STICK_GUIDE_HREF, STICK_HREF, stickSize, type StickManifest } from './maschine-stick';

  let { found }: { found: StickManifest | null | undefined } = $props();
</script>

<div class="mc-stick" data-testid="maschine-stick">
  {#if found}
    <a class="mc-get nodrag" href={STICK_HREF} download={STICK_FILE} data-testid="maschine-stick-download">Download the stick files</a>
    <span data-testid="maschine-stick-size">{stickSize(found.bytes)}</span>
  {:else if found === null}
    <span data-testid="maschine-stick-none">This copy of the app doesn’t have the stick files.</span>
  {/if}
  <a class="mc-guide nodrag" href={STICK_GUIDE_HREF} target="_blank" rel="noopener">Setup guide</a>
</div>

<style>
  .mc-stick {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 24px;
    font-size: max(0.66rem, var(--text-floor));
    color: #9aa3b2;
  }
  .mc-get {
    padding: 3px 8px;
    border: 1px solid #3a4150;
    border-radius: 4px;
    color: var(--text, #e8eaed);
    text-decoration: none;
  }
  .mc-get:hover {
    border-color: #9aa3b2;
  }
  .mc-guide {
    margin-left: auto;
    color: inherit;
    text-decoration: underline;
  }
  .mc-guide:hover {
    color: var(--text, #e8eaed);
  }
</style>

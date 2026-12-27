<script lang="ts">
  // THE DEFAULT WIRING KEY (hotkey K). A picture over the rack of how a new
  // rack is wired. See wiring-key.ts for what each line style claims.
  import { shortcutLabel } from '$lib/graph/shortcuts';
  import HelpSvg from './HelpSvg.svelte';
  import { INK } from './help-svg';
  import { helpOverlay } from './help-overlay.svelte';
  import { WIRING_KEY_SIZE, wiringKeyDrawing } from './wiring-key';

  const drawing = wiringKeyDrawing();
  const key = shortcutLabel('wiring-key');

  let closeBtn = $state<HTMLButtonElement | null>(null);

  // Focus goes to the close button while this is up and back to where it was
  // after, so the keyboard is never left pointing at something underneath.
  $effect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeBtn?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  });
</script>

<!-- A click on the dimmed rack closes the key; a click on the key does not. -->
<div
  class="scrim"
  data-testid="wiring-key-scrim"
  role="presentation"
  onclick={(e) => {
    if (e.target === e.currentTarget) helpOverlay.closeWiring();
  }}
>
  <div
    class="key"
    role="dialog"
    aria-modal="true"
    aria-labelledby="wiring-key-title"
    data-help-overlay="wiring"
    data-testid="wiring-key"
  >
    <header>
      <h3 id="wiring-key-title">Default wiring</h3>
      <p>How sound and picture move through a new rack.</p>
      <button
        type="button"
        class="x"
        bind:this={closeBtn}
        onclick={() => helpOverlay.closeWiring()}
        data-testid="wiring-key-close"
        aria-label="Close the wiring key"
      >
        <kbd>{key}</kbd> or <kbd>{shortcutLabel('close')}</kbd> to close
      </button>
    </header>
    <div class="art">
      <HelpSvg
        nodes={drawing}
        width={WIRING_KEY_SIZE.width}
        height={WIRING_KEY_SIZE.height}
        label="The clip player plays notes into eight lanes. Each lane goes to its own mixer channel. The mixer's master goes to your speakers, to synesthesia and to the recorder. The main screen also goes to the recorder."
      />
    </div>
    <div class="legend">
      <span><i class="ln"></i><b>Solid</b> there when the rack is made</span>
      <span><i class="ln dash"></i><b>Dashed</b> added when you drop a module in a lane</span>
      <span><i class="ln dot"></i><b>Dotted</b> yours to patch</span>
      <span class="inks">
        <i class="sw" style:background={INK.pitch}></i>notes
        <i class="sw" style:background={INK.gate}></i>gate
        <i class="sw" style:background={INK.audio}></i>audio
        <i class="sw" style:background={INK.video}></i>video
      </span>
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 4000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    background: rgba(8, 9, 11, 0.72);
    backdrop-filter: blur(2px);
  }
  .key {
    display: flex;
    flex-direction: column;
    width: min(1060px, 100%);
    max-height: 100%;
    padding: 20px 26px 16px;
    border: 1px solid #363c46;
    border-radius: 14px;
    background: linear-gradient(180deg, #171a1f, #111418);
    box-shadow:
      0 30px 90px rgba(0, 0, 0, 0.7),
      0 0 0 1px rgba(255, 255, 255, 0.03) inset;
    color: #eef1f5;
    font-family:
      -apple-system,
      BlinkMacSystemFont,
      'Segoe UI',
      Roboto,
      sans-serif;
  }
  header {
    display: flex;
    align-items: baseline;
    gap: 14px;
    flex-wrap: wrap;
  }
  h3 {
    margin: 0;
    font-size: 20px;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  header p {
    margin: 0;
    color: #9aa2ad;
    font-size: 13.5px;
  }
  .x {
    margin-left: auto;
    padding: 2px 4px;
    border: 0;
    background: none;
    color: #9aa2ad;
    font: inherit;
    font-size: 12.5px;
    cursor: pointer;
  }
  kbd {
    padding: 1px 6px;
    border: 1px solid #454c58;
    border-bottom-width: 2px;
    border-radius: 4px;
    background: #262b33;
    color: #eef1f5;
    font:
      600 11px ui-monospace,
      Menlo,
      monospace;
  }
  .art {
    flex: 1;
    min-height: 0;
    margin-top: 6px;
    overflow: auto;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 16px;
    padding-top: 10px;
    border-top: 1px solid #262b33;
    color: #9aa2ad;
    font-size: 12px;
  }
  .legend b {
    margin-right: 0.35em;
    color: #eef1f5;
    font-weight: 600;
  }
  .ln {
    display: inline-block;
    width: 24px;
    height: 0;
    margin-right: 7px;
    border-top: 2.5px solid #9aa2ad;
    vertical-align: middle;
  }
  .ln.dash {
    border-top-style: dashed;
  }
  .ln.dot {
    border-top-style: dotted;
  }
  .inks {
    margin-left: auto;
  }
  .sw {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin: 0 6px 0 10px;
    border-radius: 99px;
    vertical-align: -1px;
  }
  .inks .sw:first-child {
    margin-left: 0;
  }
</style>

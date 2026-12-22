<script lang="ts">
  // ClipplayerVideoMenu — the right-click menu of a PURPLE cell (a scene's
  // video look). Four rows, in the owner's words: save video state / copy /
  // paste / clear.
  //
  // ⚠ ITS OWN COMPONENT, NOT A FOURTH MODE OF `ClipplayerClipMenu`. That menu
  // is three probability flyouts over a clip's notes plus copy / paste / clear
  // on the CLIP clipboard; a look has no notes and its own copy buffer. Folding
  // the two together would put a `kind === 'video'` branch on every row of a
  // menu eighteen specs locate through. The chrome below is that menu's, value
  // for value, so the two read as one family.
  //
  // ⚠ A ROW THAT CANNOT ACT IS DISABLED, NOT HIDDEN — the clip menu's rule. A
  // row that disappears reads as a missing feature; a greyed row with a title
  // says what to do first.
  //
  // ⚠ NO `control-<paramId>` TESTID (shell-cells panel rule 1): every row
  // writes `node.data`, never a ParamDef.

  import { clampMenu, portal } from '$lib/ui/menu-viewport-action';
  import { nodeVersion } from '$lib/graph/node-versions.svelte';
  import { hasVideoLook } from '$lib/audio/modules/clip-video';
  import { clipplayerData } from './clipplayer-face-actions';
  import {
    clearClipplayerVideoLook,
    copyClipplayerVideoLook,
    pasteClipplayerVideoLook,
    saveClipplayerVideoLook,
    videoAreaModuleCount,
    videoLookClipboardLoaded,
  } from './clipplayer-video-actions';

  interface Props {
    nodeId: string;
    /** null = closed. */
    at: { x: number; y: number; slot: number } | null;
    onclose: () => void;
  }
  let { nodeId, at, onclose }: Props = $props();

  /** Re-derive while open: a rack-mate may save or clear this cell. */
  let version = $derived(nodeVersion(nodeId));

  function hasLook(): boolean {
    void version;
    return !!at && hasVideoLook(clipplayerData(nodeId), at.slot);
  }

  function save() {
    if (at) saveClipplayerVideoLook(nodeId, at.slot);
    onclose();
  }
  function copy() {
    if (at) copyClipplayerVideoLook(nodeId, at.slot);
    onclose();
  }
  function paste() {
    if (at) pasteClipplayerVideoLook(nodeId, at.slot);
    onclose();
  }
  function clear() {
    if (at) clearClipplayerVideoLook(nodeId, at.slot);
    onclose();
  }
</script>

{#if at}
  {@const filled = hasLook()}
  {@const canSave = videoAreaModuleCount(nodeId) > 0}
  {@const canPaste = videoLookClipboardLoaded()}
  <div use:portal>
    <button
      type="button"
      class="vlook-menu-backdrop"
      aria-label="close video clip menu"
      onclick={onclose}
      oncontextmenu={(e) => {
        e.preventDefault();
        onclose();
      }}
    ></button>
    <div
      class="vlook-menu"
      role="menu"
      aria-label="Video clip actions"
      use:clampMenu={{ x: at.x, y: at.y }}
      data-slot={at.slot}
      data-testid={`clipplayer-video-menu-${nodeId}`}
    >
      <button
        class="vlook-menu-item"
        role="menuitem"
        disabled={!canSave}
        title={canSave
          ? filled
            ? 'Save how every module in the video area is set right now over this scene’s look. Undo with ↶.'
            : 'Save how every module in the video area is set right now as this scene’s look. Undo with ↶.'
          : 'Nothing to save yet. Put a video module in the purple video area first.'}
        data-testid={`clipplayer-video-menu-save-${nodeId}`}
        onclick={save}>save video state</button
      >
      <div class="vlook-menu-sep" role="separator"></div>
      <button
        class="vlook-menu-item"
        role="menuitem"
        disabled={!filled}
        title={filled ? 'Copy this look. Paste it onto another scene’s video clip.' : 'Nothing to copy. This video clip is empty.'}
        data-testid={`clipplayer-video-menu-copy-${nodeId}`}
        onclick={copy}>copy</button
      >
      <button
        class="vlook-menu-item"
        role="menuitem"
        disabled={!canPaste}
        title={canPaste
          ? 'Paste the copied look here. It replaces what this video clip holds. Undo with ↶.'
          : 'Nothing to paste. Copy a video clip first.'}
        data-testid={`clipplayer-video-menu-paste-${nodeId}`}
        onclick={paste}>paste</button
      >
      <div class="vlook-menu-sep" role="separator"></div>
      <button
        class="vlook-menu-item danger"
        role="menuitem"
        disabled={!filled}
        title={filled
          ? 'Empty this video clip. The modules stay as they are. Undo with ↶.'
          : 'Nothing to clear. This video clip is empty.'}
        data-testid={`clipplayer-video-menu-clear-${nodeId}`}
        onclick={clear}>clear</button
      >
    </div>
  </div>
{/if}

<style>
  /* The clip menu's chrome (ClipplayerClipMenu.svelte), value for value, so
     the two menus on this grid read as one family. */
  .vlook-menu-backdrop {
    position: fixed;
    inset: 0;
    z-index: 2000;
    background: transparent;
    border: none;
    padding: 0;
    cursor: default;
  }
  .vlook-menu {
    position: fixed;
    z-index: 2001; /* above its own backdrop */
    min-width: 84px;
    display: flex;
    flex-direction: column;
    background: #1b1b1b;
    border: 1px solid var(--border, #333);
    border-radius: 4px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.5);
    padding: 3px;
    font-size: 11px;
  }
  .vlook-menu-item {
    padding: 3px 8px;
    background: none;
    border: none;
    color: #ddd;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
    border-radius: 3px;
  }
  .vlook-menu-item:hover {
    background: hsl(280 45% 32%);
  }
  .vlook-menu-item:disabled {
    color: #666;
    cursor: default;
  }
  .vlook-menu-item:disabled:hover {
    background: none;
  }
  .vlook-menu-sep {
    height: 1px;
    margin: 3px 4px;
    background: var(--border, #333);
  }
  .vlook-menu-item.danger {
    color: #e88;
  }
  .vlook-menu-item.danger:disabled {
    color: #666;
  }
  .vlook-menu-item.danger:hover:not(:disabled) {
    background: hsl(0 55% 32%);
    color: #fff;
  }
</style>

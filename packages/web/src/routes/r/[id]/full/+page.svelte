<script lang="ts">
  // /r/[id]/full — the room has no seat AND no place left in the watching
  // queue. Reached by client-side redirect from +page.svelte when the
  // rendezvous service answers `room-full`.

  import { page } from '$app/state';

  let rackspaceId = $derived(page.params.id);
  // The link key rides along in the fragment so "Try again" is still a whole
  // share link — without it the retry would land on "this link is incomplete".
  let keyHash = $derived(page.url.hash);
</script>

<svelte:head>
  <title>Rackspace full — patchtogether.live</title>
</svelte:head>

<div class="full-page">
  <div class="full-card">
    <h1>This rack is full</h1>
    <p>
      Four people are editing and the line of people watching is full too. Try
      again in a minute — when someone leaves, a place opens up.
    </p>
    <div class="actions">
      <a class="btn primary" href="/r/{rackspaceId}{keyHash}" data-testid="full-try-again">Try again</a>
      <a class="btn" href="/rack">Open your own rack</a>
    </div>
  </div>
</div>

<style>
  .full-page {
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--bg);
    color: var(--text);
    padding: 2rem;
  }
  .full-card {
    border: 1px solid #2a2f3a;
    border-radius: 6px;
    padding: 32px;
    max-width: 440px;
    width: 100%;
  }
  .full-card h1 {
    margin-top: 0;
    font-size: 1.2rem;
  }
  .full-card p {
    color: var(--text-dim);
    font-size: 0.9rem;
  }
  .actions {
    display: flex;
    gap: 10px;
    margin-top: 20px;
  }
  .btn {
    display: inline-block;
    padding: 8px 16px;
    border-radius: 4px;
    text-decoration: none;
    font-size: 0.85rem;
    border: 1px solid #404652;
    color: var(--text);
    background: #2a2f3a;
  }
  .btn.primary {
    background: var(--cable-cv);
    border-color: var(--cable-cv);
    color: #1a1d23;
  }
  .btn:hover {
    filter: brightness(1.1);
  }
</style>

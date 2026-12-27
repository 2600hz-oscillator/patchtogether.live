import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import MaschineStickFiles from './MaschineStickFiles.svelte';
import { fetchStickManifest, readStickManifest, stickCheckLine, stickSize, type StickManifest } from './maschine-stick';

const good: StickManifest = {
  file: 'pt-maschine-stick.tar.gz',
  bytes: 3_183_909,
  sha256: 'ab'.repeat(32),
  commit: '6916dab25d798c5b2b63b92e6d55333f8b688772',
};
const answer = (body: string, status = 200) => vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch;

describe('the stick manifest', () => {
  it('reads a good one, and nothing else', () => {
    expect(readStickManifest(good)).toEqual(good);
    for (const bad of [
      null,
      'text',
      [],
      {},
      { ...good, file: '../else.tar.gz' },
      { ...good, bytes: 0 },
      { ...good, bytes: '3183909' },
      { ...good, sha256: 'ab' },
      { ...good, sha256: `${'ab'.repeat(31)}"$` },
      { ...good, commit: 'unknown' },
    ]) {
      expect(readStickManifest(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('a copy of the app without the file has no manifest: a 404, a page instead, or no answer', async () => {
    expect(await fetchStickManifest(answer(JSON.stringify(good)))).toEqual(good);
    expect(await fetchStickManifest(answer(JSON.stringify(good), 404))).toBeNull();
    expect(await fetchStickManifest(answer('<!doctype html>'))).toBeNull();
    const offline = vi.fn(async () => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch;
    expect(await fetchStickManifest(offline)).toBeNull();
  });

  it('says the size, and gives a line to check a copy with', () => {
    expect(stickSize(good.bytes)).toBe('3.2 MB');
    expect(stickCheckLine(good.sha256)).toBe(
      `cd ~/Downloads && echo "${good.sha256}  pt-maschine-stick.tar.gz" | shasum -a 256 -c`,
    );
  });
});

describe('the download on the module', () => {
  const html = (found: StickManifest | null | undefined) => render(MaschineStickFiles as never, { props: { found } } as never).body;

  it('offers the file and its size', () => {
    const h = html(good);
    expect(h).toContain('href="/maschine/pt-maschine-stick.tar.gz"');
    expect(h).toContain('3.2 MB');
    expect(h).not.toContain('doesn’t have');
  });

  it('with no manifest it says so, and has no link to a file', () => {
    const h = html(null);
    expect(h).toContain('This copy of the app doesn’t have the stick files.');
    expect(h).not.toContain('.tar.gz');
  });

  it('claims neither before it knows, and always has the setup guide', () => {
    const h = html(undefined);
    expect(h).not.toContain('.tar.gz');
    expect(h).not.toContain('doesn’t have');
    for (const f of [good, null, undefined]) expect(html(f)).toContain('href="/docs/modules/maschineControl#setup"');
  });
});

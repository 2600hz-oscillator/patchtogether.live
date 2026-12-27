// The stick files a Maschine+ needs, downloaded from the Maschine module the
// way a player does it, and checked against the manifest beside them.
//
// CI runs this against a build (`vite preview`), where the file MUST be there:
// nothing here passes without it. `task e2e:serve` starts a dev server, which
// has no such file, so run this one with E2E_PREVIEW=1 after `task build:web`.
//
// It cannot see the login: `vite preview` serves the file without the Worker.
// packages/web/scripts/check-maschine-download.mjs covers that in CI's build job.
import { test, expect } from './_fixtures';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { spawnPatch } from './_helpers';

/** The names in a tar: a 512-byte header each, then the file, padded to 512. */
function tarNames(tar: Buffer): string[] {
  const names: string[] = [];
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0; ) {
    const field = (from: number, to: number) => tar.toString('latin1', at + from, at + to).replace(/\0.*$/s, '');
    names.push(field(0, 100));
    at += 512 + Math.ceil(parseInt(field(124, 136).trim(), 8) / 512) * 512;
  }
  return names;
}

test('the Maschine module downloads the stick files, whole, and the guide shows the same SHA-256', async ({ page }) => {
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnPatch(page, [{ id: 'mc-1', type: 'maschineControl', position: { x: 700, y: 60 }, domain: 'meta' }]);
  await page.locator('.svelte-flow__node[data-id="mc-1"] [data-testid="module-shell"]').getByTestId('shell-open-dock').click();
  const stick = page.getByTestId('dock-full-view').getByTestId('maschine-stick');
  const button = stick.getByTestId('maschine-stick-download');
  await expect(button, 'this build has the file').toBeVisible();

  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  expect(download.suggestedFilename()).toBe('pt-maschine-stick.tar.gz');
  const bytes = await readFile(await download.path());
  const manifest = await (await page.request.get('/maschine/pt-maschine-stick.json')).json();

  expect([bytes[0], bytes[1]], 'gzip').toEqual([0x1f, 0x8b]);
  expect(bytes.length).toBe(manifest.bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  expect(sha256).toBe(manifest.sha256);
  await expect(stick.getByTestId('maschine-stick-size')).toHaveText(`${(bytes.length / 1e6).toFixed(1)} MB`);
  expect(tarNames(gunzipSync(bytes))).toEqual(
    expect.arrayContaining([
      'pt-maschine/pt-maschine-linux-amd64',
      'pt-maschine/pt-maschine-linux-amd64.sha256',
      'pt-maschine/stick.sh',
      'pt-maschine/pt-maschine.service',
      'pt-maschine/pt-maschine-usb.service',
    ]),
  );

  const guide = await stick.getByRole('link', { name: 'Setup guide' }).getAttribute('href');
  await page.goto(guide!);
  await expect(page.getByTestId('maschine-stick-sha')).toHaveText(sha256);
});

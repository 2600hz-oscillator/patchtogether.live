// Runs the build that gets deployed (.svelte-kit/cloudflare) in Cloudflare's
// local runtime and downloads the Maschine+ stick files from it:
//   - with a login password set, as on dev, autotest and previews: refused
//     without it, and whole with it;
//   - with none, as on the live site: whole.
//
//   task build && node packages/web/scripts/check-maschine-download.mjs
//
// It cannot see a real Cloudflare project's settings or its edge cache.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PASS = 'only-for-this-check';
const PATHS = ['/maschine/pt-maschine-stick.json', '/maschine/pt-maschine-stick.tar.gz'];

function assert(ok, what) {
  if (!ok) throw new Error(what);
  console.log(`ok: ${what}`);
}

async function freePort() {
  const s = createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address();
  s.close();
  await once(s, 'close');
  return port;
}

async function withWorker(bindings, use) {
  const port = await freePort();
  const child = spawn(
    'npx',
    ['wrangler', 'pages', 'dev', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', '0', ...bindings.flatMap((b) => ['--binding', b])],
    { cwd: WEB, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
  );
  let said = '';
  child.stdout.on('data', (d) => (said += d));
  child.stderr.on('data', (d) => (said += d));
  const gone = once(child, 'exit');
  const origin = `http://127.0.0.1:${port}`;
  try {
    const giveUp = Date.now() + 90_000;
    for (;;) {
      const up = await fetch(`${origin}/api/health`).then((r) => r.status < 500, () => false);
      if (up) break;
      if (child.exitCode !== null || Date.now() > giveUp) throw new Error(`the build did not start:\n${said}`);
      await new Promise((r) => setTimeout(r, 250));
    }
    await use(origin);
  } catch (err) {
    console.error(said);
    throw err;
  } finally {
    if (child.exitCode === null) process.kill(-child.pid, 'SIGTERM'); // npx and wrangler with it
    await gone;
  }
}

async function whole(origin, headers) {
  const m = await fetch(origin + PATHS[0], { headers });
  assert(m.status === 200, 'the manifest is there');
  const manifest = await m.json();
  const f = await fetch(origin + PATHS[1], { headers });
  assert(f.status === 200, 'the file is there');
  assert(/no-store/.test(f.headers.get('cache-control') ?? ''), 'no cache may keep it');
  // An encoding would have the browser unpack the archive as it saves it.
  assert(f.headers.get('content-encoding') === null, 'it is sent as it is');
  const bytes = Buffer.from(await f.arrayBuffer());
  assert(bytes[0] === 0x1f && bytes[1] === 0x8b, 'it is a gzip file');
  assert(bytes.length === manifest.bytes, 'its size is the one in the manifest');
  assert(createHash('sha256').update(bytes).digest('hex') === manifest.sha256, 'its SHA-256 is the one in the manifest');
}

console.log('== with a login');
await withWorker([`BETA_GATE_PASS=${PASS}`, 'BETA_GATE_USER=check'], async (origin) => {
  for (const p of [...PATHS, `${PATHS[1]}?x=1`, `${PATHS[1]}/`]) {
    const r = await fetch(origin + p, { redirect: 'manual' });
    assert(r.status !== 200, `${p} is refused without the login (${r.status})`);
  }
  assert((await fetch(origin + PATHS[1])).status === 401, 'and the file itself asks for the login');
  const authorization = `Basic ${Buffer.from(`check:${PASS}`).toString('base64')}`;
  await whole(origin, { authorization });
  assert((await fetch(origin + PATHS[1])).status === 401, 'it still asks after someone with the login has had it');
  assert((await fetch(`${origin}/maschine/other`, { headers: { authorization } })).status === 404, 'nothing else is served there');
});
console.log('== without one, like the live site');
await withWorker([], (origin) => whole(origin, {}));
console.log('[check-maschine-download] all good');

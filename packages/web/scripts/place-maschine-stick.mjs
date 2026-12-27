// POSTBUILD: put the Maschine+ stick files into the web build, at
// /maschine/pt-maschine-stick.tar.gz and .json. `task maschine:stick` makes
// them; `task build` and `task build:web` run both, so a build that cannot make
// the file fails here and nothing without it is deployed.
//
// AFTER the adapter on purpose, and never through static/: see the note in
// src/routes/maschine/[file]/+server.ts. Two copies, for the two ways a build
// is served: .svelte-kit/cloudflare is what gets deployed, and
// .svelte-kit/output is what `vite preview` (CI's e2e) serves, through
// maschineStickPreview in vite.config.ts.

import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FROM = resolve(WEB, '../maschine-plus/bin');
const FILES = ['pt-maschine-stick.tar.gz', 'pt-maschine-stick.json'];

function fail(why) {
  console.error(`[place-maschine-stick] FAIL: ${why}`);
  process.exit(1);
}

let manifest;
let archive;
try {
  manifest = JSON.parse(readFileSync(resolve(FROM, FILES[1]), 'utf8'));
  archive = readFileSync(resolve(FROM, FILES[0]));
} catch (err) {
  fail(`cannot read the stick files (${err.message}). \`task maschine:stick\` makes them.`);
}
const sha256 = createHash('sha256').update(archive).digest('hex');
if (manifest.sha256 !== sha256 || manifest.bytes !== archive.length) fail('the manifest does not describe the archive');

// The guide is made during the build and has the SHA-256 written into it.
const guide = readFileSync(resolve(WEB, '.svelte-kit/cloudflare/docs/modules/maschineControl.html'), 'utf8');
if (!guide.includes(sha256)) fail('the setup guide in this build does not show this file’s SHA-256');

for (const out of ['.svelte-kit/cloudflare', '.svelte-kit/output']) {
  mkdirSync(resolve(WEB, out, 'maschine'), { recursive: true });
  for (const f of FILES) copyFileSync(resolve(FROM, f), resolve(WEB, out, 'maschine', f));
}
console.log(`[place-maschine-stick] ok — ${archive.length} bytes, sha256 ${sha256}, commit ${manifest.commit}`);

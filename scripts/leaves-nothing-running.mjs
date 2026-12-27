#!/usr/bin/env node
// Run a command, and FAIL if it leaves a process behind.
//
//   node scripts/leaves-nothing-running.mjs npm run build -w packages/web
//
// Every site build used to leave one orphaned `workerd` (see
// packages/web/scripts/prerender-without-workerd.mjs). Nothing noticed, because
// the build's own exit code was 0.
//
// The command runs in its OWN PROCESS GROUP. A child inherits the group and
// keeps it after its parent dies, so "is anything left in that group" is an
// exact question: it cannot confuse another checkout's server, or one started
// by hand while the build ran, with a leftover of this command.
//
// WHAT IT CANNOT SEE: a child that moved itself to a new group (`detached`).
//
// Leftovers are stopped as well as reported. They are in the group this script
// made, so they are nobody else's.

import { execFileSync, spawn } from 'node:child_process';
import process from 'node:process';

/** How long a child that is already on its way out may take to go. */
const GRACE_MS = 5000;

/** @param {number} pgid @returns {{ pid: number; command: string }[]} */
function groupMembers(pgid) {
  const out = execFileSync('ps', ['-A', '-o', 'pid=,pgid=,stat=,command='], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const found = [];
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!m || Number(m[2]) !== pgid || m[3].startsWith('Z')) continue;
    found.push({ pid: Number(m[1]), command: m[4] });
  }
  return found;
}

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error('usage: leaves-nothing-running.mjs <command> [args…]');
  process.exit(2);
}

const child = spawn(command, args, { stdio: 'inherit', detached: true });
child.on('error', (e) => {
  console.error(`[leaves-nothing-running] could not start ${command}: ${e.message}`);
  process.exit(127);
});

// In its own group the command no longer hears Ctrl-C from the terminal.
for (const sig of /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP'])) {
  process.on(sig, () => {
    try {
      if (child.pid) process.kill(-child.pid, sig);
    } catch {
      /* already gone */
    }
  });
}

child.on('exit', async (code, signal) => {
  const pgid = /** @type {number} */ (child.pid);
  const deadline = Date.now() + GRACE_MS;
  let left = groupMembers(pgid);
  while (left.length > 0 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    left = groupMembers(pgid);
  }
  if (left.length > 0) {
    console.error(`[leaves-nothing-running] FAIL: "${[command, ...args].join(' ')}" left ${left.length} process(es) running:`);
    for (const p of left) console.error(`    pid ${p.pid}  ${p.command.slice(0, 160)}`);
    try {
      process.kill(-pgid, 'SIGKILL');
      console.error('  They have been stopped. Find what started them and make it clean up.');
    } catch {
      /* went away between the listing and here */
    }
  }
  if (signal) process.exit(1);
  process.exit(code || (left.length > 0 ? 1 : 0));
});

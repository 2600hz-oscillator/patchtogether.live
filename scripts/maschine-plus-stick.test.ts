// The Maschine+ stick's service script (packages/maschine-plus/stick/stick.sh),
// run for real against stand-ins: a `systemctl` and an `ni-system-tools-cli`
// that write down how they were called, and a made-up /proc and /sys.
//
// It cannot see systemd (CI's `maschine-daemon` job starts the real units on
// the runner) or the Maschine+ itself (nothing here has run on one).
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const STICK = join(dirname(fileURLToPath(import.meta.url)), '../packages/maschine-plus/stick');
const USB = 'devices/pci0000:00/0000:00:15.0/usb1/1-2/1-2:1.0/host0/target0:0:0/0:0:0:0/block/sda/sda2';
const EMMC = 'devices/pci0000:00/0000:00:1c.0/mmc_host/mmc1/mmc1:0001/block/mmcblk1/mmcblk1p2';
const NIS = 'ni-maschine-plus-demo.service ni-mh1071-console.service';

let root: string;
let home: string;
let units: string;

function put(path: string, text: string, mode = 0o644): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  chmodSync(path, mode);
}

/** A stand-in program that writes down its arguments, then runs `body`. */
const program = (name: string, body = '') =>
  put(join(root, 'bin', name), `#!/bin/sh\necho "${name} $*" >>"${root}/calls"\n${body}\n`, 0o755);

/** The system's own disk is this one, as the kernel tells it. */
function startedFrom(disk: string): void {
  put(
    join(root, 'proc/self/mountinfo'),
    '20 1 0:5 / /dev rw - devtmpfs dev rw\n21 1 8:2 / / rw,relatime - ext4 /dev/root rw\n22 21 8:3 / /data rw - ext4 /dev/sda3 rw\n',
  );
  mkdirSync(join(root, 'sys', disk), { recursive: true });
  mkdirSync(join(root, 'sys/dev/block'), { recursive: true });
  rmSync(join(root, 'sys/dev/block/8:2'), { force: true });
  symlinkSync(join(root, 'sys', disk), join(root, 'sys/dev/block/8:2'));
}

const link = (address: string) =>
  put(
    join(root, 'proc/net/fib_trie'),
    `Local:\n  +-- 0.0.0.0/0 3 0 5\n     |-- 127.0.0.1\n        /32 host LOCAL\n     |-- ${address}\n        /32 host LOCAL\n`,
  );

const calls = () =>
  existsSync(join(root, 'calls')) ? readFileSync(join(root, 'calls'), 'utf8').trimEnd().split('\n').map((c) => c.trimEnd()) : [];

function stick(verb: string) {
  const r = spawnSync('/bin/sh', [join(home, 'stick.sh'), verb], {
    encoding: 'utf8',
    timeout: 20_000,
    env: { PATH: `${root}/bin:/usr/bin:/bin:/usr/sbin:/sbin`, PTM_KERNEL_ROOT: root, PTM_UNITS: units },
  });
  return { ...r, calls: calls() };
}
const log = () => readFileSync(join(home, 'run.log'), 'utf8');

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'ptm-stick-')));
  home = join(root, 'data/pt-maschine');
  units = join(root, 'units');
  mkdirSync(units);
  cpSync(STICK, home, { recursive: true });
  put(
    join(home, 'pt-maschine-linux-amd64'),
    `#!/bin/sh\necho "daemon $*" >>"${root}/calls"\necho 'pt-maschine ready'\n`,
    0o755,
  );
  program('systemctl', 'case "$1" in is-active) exit 3 ;; esac');
  program('ni-system-tools-cli');
  program('sync');
  program('chown'); // the real one needs root
  program('sha256sum');
  startedFrom(USB);
  link('192.168.99.1');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('stick.sh install', () => {
  it('writes the two services and enables them, but starts nothing', () => {
    const r = stick('install');
    expect(r.status, r.stderr).toBe(0);
    expect(readdirSync(units).sort()).toEqual(['pt-maschine-usb.service', 'pt-maschine.service']);
    expect(readFileSync(join(units, 'pt-maschine.service'), 'utf8')).toContain(`ExecStart=/bin/sh ${home}/stick.sh run`);
    expect(r.calls).toContain('systemctl enable pt-maschine.service pt-maschine-usb.service');
    expect(r.calls.filter((c) => /systemctl (re)?start|otg/.test(c))).toEqual([]);
    expect(r.stdout).toContain('off and on again');
  });

  it('over a running one, restarts only the daemon: the USB link stays up', () => {
    program('systemctl');
    const r = stick('install');
    expect(r.status, r.stderr).toBe(0);
    expect(r.calls.filter((c) => /start/.test(c))).toEqual(['systemctl restart pt-maschine.service']);
  });

  it.each([
    ['the Maschine+’s own storage', () => startedFrom(EMMC)],
    ['a disk it cannot place', () => rmSync(join(root, 'sys/dev/block/8:2'))],
  ])('refuses, and changes nothing, on a system started from %s', (_what, arrange) => {
    arrange();
    const r = stick('install');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('Nothing was changed');
    expect(readdirSync(units)).toEqual([]);
    expect(r.calls).toEqual([]);
  });

  it('stops at a copy that does not match its checksum', () => {
    program('sha256sum', 'exit 1');
    expect(stick('install').status).not.toBe(0);
    expect(readdirSync(units)).toEqual([]);
  });
});

describe('stick.sh at power-on', () => {
  it('turns on the USB link', () => {
    const r = stick('usb');
    expect(r.status).toBe(0);
    expect(r.calls).toEqual(['ni-system-tools-cli otg set ethernet midi']);
    expect(log()).toContain('the USB link is on');
  });

  it('a link that did not come up is a failure; one that did is not, whatever the tool says', () => {
    program('ni-system-tools-cli', 'exit 1');
    expect(stick('usb').status).toBe(0);
    link('192.168.99.10');
    expect(stick('usb').status).toBe(1);
  });

  it('stops the demo and the console, then becomes the daemon, with the options file', () => {
    put(join(home, 'options'), '--counts-per-detent 8\n');
    const r = stick('run');
    expect(r.status, r.stderr).toBe(0);
    expect(r.calls).toEqual([`systemctl stop ${NIS}`, 'daemon --counts-per-detent 8']);
    expect(log()).toContain('pt-maschine ready');
  });

  it('leaves the console alone until the link is up', () => {
    link('10.0.0.5');
    // The first wait is what brings the link up.
    program('sleep', `echo ' |-- 192.168.99.1' >>"${root}/proc/net/fib_trie"`);
    expect(stick('run').calls).toEqual(['sleep 1', `systemctl stop ${NIS}`, 'daemon']);
    expect(log()).toContain('waiting for the USB link');
  });

  it('keeps the log small: a big one becomes the old one', () => {
    put(join(home, 'run.log'), 'x'.repeat(1_000_001));
    stick('run');
    expect(readFileSync(join(home, 'run.log.1'), 'utf8')).toHaveLength(1_000_001);
    expect(log()).toContain('pt-maschine ready');
    expect(log().length).toBeLessThan(1000);
  });
});

it('stick.sh uninstall takes the services away and brings the demo and console back', () => {
  stick('install');
  const before = calls().length;
  const r = stick('uninstall');
  expect(r.status, r.stderr).toBe(0);
  expect(readdirSync(units)).toEqual([]);
  expect(r.calls.slice(before)).toEqual([
    'systemctl disable pt-maschine.service pt-maschine-usb.service',
    'systemctl stop pt-maschine.service',
    'systemctl daemon-reload',
    `systemctl start ${NIS}`,
    'sync',
  ]);
});

it('nothing for the stick names the Maschine+’s storage, or the tools NI warns about', () => {
  for (const f of readdirSync(STICK)) {
    expect(readFileSync(join(STICK, f), 'utf8'), f).not.toMatch(
      /mmcblk|ni-factory-reset|ni-boot-selector|ni-barebox|remount/,
    );
  }
});

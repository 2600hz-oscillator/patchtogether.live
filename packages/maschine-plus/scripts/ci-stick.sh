#!/usr/bin/env bash
# Runs the stick's real service files under a real systemd: CI's runner stands
# in for the Maschine+. FOR A THROWAWAY MACHINE ONLY: it writes to /data,
# /etc/systemd/system and /usr/local/bin.
#
#   task maschine:build && sudo CI=true bash packages/maschine-plus/scripts/ci-stick.sh
#
# Stand-ins: NI's two services are `sleep`, `ni-system-tools-cli` puts the USB
# link's address on a dummy network interface, and the daemon runs its fake
# device. So this proves the units start, wait, restart and stop as written. It
# cannot prove NI's image has the same names and paths, nor anything about the
# panel, the screens or a real power-on.
set -euo pipefail
[[ "${CI:-}" == true && "$(id -u)" == 0 ]] || { echo 'ci-stick: only for CI, as root' >&2; exit 1; }

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
home=/data/pt-maschine
report() {
  local code=$?
  [[ $code == 0 ]] && return
  echo "--- failed ($code)"
  cat "$home"/run.log* || true
  systemctl --no-pager status pt-maschine pt-maschine-usb || true
  journalctl --no-pager -n 40 -u pt-maschine -u pt-maschine-usb || true
}
trap report EXIT

# until_ok <what> <command...>: wait for something to become true.
until_ok() {
  local what=$1 deadline=$((SECONDS + 40)); shift
  until "$@"; do
    ((SECONDS < deadline)) || { echo "ci-stick: timed out waiting for $what" >&2; return 1; }
    sleep 0.2
  done
  echo "ok: $what"
}
ready() { [[ "$(grep -c '^pt-maschine ready' "$home/run.log" 2>/dev/null)" == "$1" ]]; }
active() { systemctl is-active --quiet "$1"; }
inactive() { ! active "$1"; }

for s in ni-maschine-plus-demo ni-mh1071-console; do
  printf '[Service]\nExecStart=/bin/sleep infinity\n[Install]\nWantedBy=multi-user.target\n' >"/etc/systemd/system/$s.service"
done
cat >/usr/local/bin/ni-system-tools-cli <<'EOF'
#!/bin/sh
[ "$*" = 'otg set ethernet midi' ] || exit 1
ip link add ptm0 type dummy && ip addr add 192.168.99.1/24 dev ptm0 && ip link set ptm0 up
EOF
chmod 755 /usr/local/bin/ni-system-tools-cli
systemctl daemon-reload
systemctl enable --now ni-maschine-plus-demo ni-mh1071-console

echo '== the way the guide installs it'
mkdir -p /data
tar -C /data -xzf "$here/bin/pt-maschine-stick.tar.gz"
if sh "$home/stick.sh" install; then
  echo 'ci-stick: it installed on a system that was not started from a USB drive' >&2
  exit 1
fi
# Now say this runner was started from a USB drive.
k="$(mktemp -d)"
mkdir -p "$k/proc/self" "$k/sys/dev/block" "$k/sys/devices/usb1/block/sda"
echo '1 0 8:0 / / rw - ext4 /dev/sda rw' >"$k/proc/self/mountinfo"
ln -s "$k/sys/devices/usb1/block/sda" "$k/sys/dev/block/8:0"
PTM_KERNEL_ROOT="$k" sh "$home/stick.sh" install
echo '--backend fake --listen 192.168.99.1:7177' >"$home/options"
systemd-analyze verify /etc/systemd/system/pt-maschine.service /etc/systemd/system/pt-maschine-usb.service
systemctl is-enabled pt-maschine pt-maschine-usb

echo '== power-on'
systemctl start pt-maschine pt-maschine-usb
until_ok 'the daemon is ready' ready 1
until_ok 'the demo is stopped' inactive ni-maschine-plus-demo
until_ok 'the console is stopped' inactive ni-mh1071-console
curl -fsS http://192.168.99.1:7177/debug/state >/dev/null

echo '== the daemon dies and comes back'
systemctl kill --signal=KILL pt-maschine
until_ok 'the daemon is ready again' ready 2

echo '== a new copy, installed over a running one'
tar -C /data -xzf "$here/bin/pt-maschine-stick.tar.gz"
PTM_KERNEL_ROOT="$k" sh "$home/stick.sh" install
until_ok 'the new copy is ready' ready 3

echo '== a clean stop'
systemctl stop pt-maschine
[[ "$(systemctl show -p Result --value pt-maschine)" == success ]]
[[ "$(systemctl show -p ExecMainStatus --value pt-maschine)" == 0 ]]

echo '== off, on, uninstall'
sh "$home/stick.sh" on
until_ok 'the daemon is ready after on' ready 4
sh "$home/stick.sh" off
until_ok 'the demo is back after off' active ni-maschine-plus-demo
sh "$home/stick.sh" uninstall
until_ok 'the console is back' active ni-mh1071-console
[[ ! -e /etc/systemd/system/pt-maschine.service && ! -e /etc/systemd/system/pt-maschine-usb.service ]]
inactive pt-maschine
systemctl is-enabled ni-maschine-plus-demo ni-mh1071-console
echo 'ci-stick: all good'

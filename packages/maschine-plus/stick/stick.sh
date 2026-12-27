#!/bin/sh
# Runs pt-maschine from the USB stick every time the Maschine+ starts from it.
# It lives in /data/pt-maschine on the stick, next to the daemon.
#
#   sh stick.sh install     start pt-maschine at every power-on
#   sh stick.sh uninstall   take that away again, and bring NI's demo back
#   sh stick.sh off         stop it now and bring NI's demo back, until a restart
#   sh stick.sh on          start it again
#   sh stick.sh status      what is running, and the end of the log
#
# The two service files call `usb` and `run`.
#
# What it writes: two service files in /etc/systemd/system, and log files next
# to itself. NI's developer image keeps both places on the stick. `install`
# refuses to write anything unless the system it runs in was itself started
# from a USB drive, so it cannot change the Maschine+'s own storage.
#
# To tune the daemon, put its options in a file named `options` next to this
# one, on one line, for example: --counts-per-detent 8
set -eu

here=$(cd "$(dirname "$0")" && pwd)
daemon="$here/pt-maschine-linux-amd64"
log="$here/run.log"
max_log=1000000 # bytes; one older log is kept
address=192.168.99.1

# Only the tests set these.
kernel="${PTM_KERNEL_ROOT:-}" # where /proc and /sys are
units="${PTM_UNITS:-/etc/systemd/system}"

# systemctl on our two services, and on NI's two.
ours() { systemctl "$@" pt-maschine.service pt-maschine-usb.service; }
nis() { systemctl "$@" ni-maschine-plus-demo.service ni-mh1071-console.service; }

say() { echo "$(date '+%Y/%m/%d %H:%M:%S') stick: $*"; }

# True when the running system's own disk is a USB drive. The kernel's path
# for the disk names every bus on the way to it, so this does not depend on
# what the disk is called.
from_usb() {
  disk=$(awk '$5 == "/" { d = $3 } END { print d }' "$kernel/proc/self/mountinfo")
  case "$(readlink -f "$kernel/sys/dev/block/$disk" 2>/dev/null)" in
    */usb[0-9]*/*) return 0 ;;
    *) return 1 ;;
  esac
}

# True when the Maschine+ has its address on the USB link.
link_up() { grep -q -- "-- $address\$" "$kernel/proc/net/fib_trie"; }

# Everything said from here on goes to the log on the stick.
to_log() {
  if [ -f "$log" ] && [ "$(wc -c <"$log")" -gt "$max_log" ]; then mv -f "$log" "$log.1"; fi
  exec >>"$log" 2>&1
}

case "${1:-}" in
  usb)
    to_log
    say 'turning on the USB link (network and MIDI)'
    if ni-system-tools-cli otg set ethernet midi; then
      say 'the USB link is on'
    elif link_up; then
      say 'ni-system-tools-cli reported a problem, but the link is up'
    else
      say 'ni-system-tools-cli could not turn on the USB link'
      exit 1
    fi
    ;;

  run)
    to_log
    # Until the link is up, leave NI's demo and console alone: if it never
    # comes up, the console is still there to find out why.
    if ! link_up; then
      say "waiting for the USB link ($address)"
      until link_up; do sleep 1; done
    fi
    say 'stopping the demo and the console'
    nis stop || say 'could not stop them; the daemon will say if something is in its way'
    say 'starting pt-maschine'
    # shellcheck disable=SC2046 # why: options are words, split on purpose
    exec "$daemon" $(cat "$here/options" 2>/dev/null || true)
    ;;

  install)
    if ! from_usb; then
      echo 'This system was not started from a USB drive. Nothing was changed.' >&2
      exit 1
    fi
    if command -v sha256sum >/dev/null; then (cd "$here" && sha256sum -c "$daemon.sha256"); fi
    chown -R 0:0 "$here"
    chmod 755 "$daemon"
    for u in pt-maschine.service pt-maschine-usb.service; do
      sed "s|/data/pt-maschine|$here|g" "$here/$u" >"$units/$u"
    done
    systemctl daemon-reload
    ours enable
    sync
    if systemctl is-active --quiet pt-maschine.service; then
      systemctl restart pt-maschine.service
      echo 'Updated, and running.'
    else
      # Not started here: turning on the USB link would cut this connection.
      echo 'Installed. Switch the Maschine+ off and on again, with the stick in.'
    fi
    ;;

  uninstall)
    ours disable || true
    systemctl stop pt-maschine.service || true
    for u in pt-maschine.service pt-maschine-usb.service; do rm -f "${units:?}/${u:?}"; done
    systemctl daemon-reload
    nis start
    sync
    echo "Removed. NI's demo is back. The files are still in $here."
    ;;

  off)
    systemctl stop pt-maschine.service
    nis start
    ;;

  on) systemctl start pt-maschine.service ;;

  status)
    ours --no-pager status || true
    nis --no-pager status || true
    tail -n 30 "$log"
    ;;

  *)
    echo 'usage: sh stick.sh install | uninstall | off | on | status' >&2
    exit 2
    ;;
esac

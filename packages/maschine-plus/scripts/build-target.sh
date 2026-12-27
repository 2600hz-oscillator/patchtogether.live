#!/usr/bin/env bash
# Build pt-maschine for the Maschine+: x86-64 Linux, one static file.
#
# The Maschine+ runs an Intel Atom (x86-64) with glibc. NI's developer notes
# say a Go program cross-compiled with CGO_ENABLED=0 needs no SDK, so this is
# the whole toolchain: Go, from this package's own Flox environment.
#
#   flox activate -d packages/maschine-plus -- bash packages/maschine-plus/scripts/build-target.sh
#
# Writes bin/pt-maschine-linux-amd64 and its SHA-256 next to it, so the copy
# on the stick can be checked against the build, and packs both with the stick's
# service files into bin/pt-maschine-stick.tar.gz: one folder, pt-maschine, to
# unpack in /data on the stick.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="${1:-$here/bin/pt-maschine-linux-amd64}"
cd "$here"

mkdir -p "$(dirname "$out")"
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags='-s -w' -o "$out" ./cmd/pt-maschine

# Refuse anything that would not run on the device.
info="$(go version -m "$out")"
for want in 'CGO_ENABLED=0' 'GOOS=linux' 'GOARCH=amd64'; do
  if ! grep -q "build[[:space:]]*$want" <<<"$info"; then
    echo "build-target: $out was not built with $want" >&2
    exit 1
  fi
done
kind="$(file -b "$out")"
for want in 'ELF 64-bit LSB executable' 'x86-64' 'statically linked'; do
  if [[ "$kind" != *"$want"* ]]; then
    echo "build-target: $out is not a static x86-64 Linux executable: $kind" >&2
    exit 1
  fi
done

(cd "$(dirname "$out")" && shasum -a 256 "$(basename "$out")" >"$(basename "$out").sha256")
echo "built $out"
cat "$out.sha256"

stage="$(mktemp -d)"
trap 'rm -rf "${stage:?}"' EXIT
mkdir "$stage/pt-maschine"
cp "$out" "$here"/stick/* "$stage/pt-maschine/"
cp "$out.sha256" "$stage/pt-maschine/pt-maschine-linux-amd64.sha256"
# COPYFILE_DISABLE: no macOS "._" files in the archive.
COPYFILE_DISABLE=1 tar -C "$stage" -czf "$(dirname "$out")/pt-maschine-stick.tar.gz" pt-maschine
echo "packed $(dirname "$out")/pt-maschine-stick.tar.gz"

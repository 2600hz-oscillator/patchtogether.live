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
# unpack in /data on the stick. The archive's size, SHA-256 and commit go in
# bin/pt-maschine-stick.json. This is the only thing that makes the archive: CI,
# every deploy and `task maschine:build` all run it, and the web app serves the
# two files under /maschine/ (packages/web/scripts/place-maschine-stick.mjs).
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
archive="$(dirname "$out")/pt-maschine-stick.tar.gz"
COPYFILE_DISABLE=1 tar -C "$stage" -czf "$archive" pt-maschine

# Cloudflare refuses a file over 25 MiB. Stop far below it, so growth is noticed
# as a question about the daemon and never as a failed deploy.
max_bytes=6000000
bytes="$(wc -c <"$archive" | tr -d ' ')"
if ((bytes > max_bytes)); then
  echo "build-target: $archive is $bytes bytes, over the budget of $max_bytes" >&2
  exit 1
fi

# Go stamps the commit it built into the binary. The manifest names the same one.
commit="$(git rev-parse HEAD)"
if ! grep -q "vcs.revision=$commit" <<<"$info"; then
  echo "build-target: $out does not carry the commit $commit" >&2
  exit 1
fi
sha="$(shasum -a 256 "$archive" | cut -d' ' -f1)"
printf '{"file":"pt-maschine-stick.tar.gz","bytes":%s,"sha256":"%s","commit":"%s"}\n' \
  "$bytes" "$sha" "$commit" >"$(dirname "$out")/pt-maschine-stick.json"
echo "packed $archive ($bytes bytes)"

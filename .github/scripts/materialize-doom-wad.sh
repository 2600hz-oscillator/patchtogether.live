#!/usr/bin/env bash
# Materialize the shareware DOOM1.WAD from Git LFS and verify its SHA-1.
#
# The WAD is committed via LFS (ADR-007, amended 2026-12-18). It used to be
# downloaded from a third-party mirror behind an actions/cache key; every
# mirror died in turn (doomgeneric raw, slitaz/ibiblio, then doomworld), and
# each death stayed invisible until the cache expired. On 2026-12-18 the cache
# was gone and every build that bakes the WAD failed.
#
# A checkout with `lfs: true` already has the real bytes and the pull below is
# skipped. A checkout with `lfs: false` has a pointer stub, so pull just this
# one object, with retry: a narrow include survives the transient LFS 502s
# that a whole-repo batch does not (see ci.yml build-web).
#
# The SHA-1 is the identity of the file. It fails the step if the path holds
# a pointer stub or any other bytes, so a bundle can never bake pointer text.
set -euo pipefail

WAD=packages/web/static/doom/DOOM1.WAD
SHA1=5b2e249b9c5133ec987b3ea77596381dc0d6bc1d

verify() {
  echo "$SHA1  $WAD" | shasum -a 1 -c - >/dev/null 2>&1
}

if ! verify; then
  git lfs install --local
  pulled=0
  for i in 1 2 3 4 5; do
    if git lfs pull --include="$WAD"; then
      pulled=1
      break
    fi
    echo "::warning::git lfs pull of $WAD failed (attempt $i); retrying in $((i * 10))s"
    sleep $((i * 10))
  done
  if [ "$pulled" -ne 1 ]; then
    echo "::error::git lfs pull of $WAD failed after 5 attempts"
    exit 1
  fi
fi

echo "$SHA1  $WAD" | shasum -a 1 -c -

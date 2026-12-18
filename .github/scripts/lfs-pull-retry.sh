#!/usr/bin/env bash
# git lfs pull for one include pattern, with retry and backoff.
#
# Usage: lfs-pull-retry.sh "<include-pattern>"
#
# Why: on 2026-12-18 the LFS caches had expired after the repo sat idle, so
# all 12 vrt-strict shards and the art job pulled their full baseline sets at
# the same moment. github.com refused connections for about a minute
# ("dial tcp ...:443: connect: connection refused"), three shards failed their
# unretried pull, and a dozen other jobs failed checkout in the same window.
# The vrt-lfs-warm job removes the stampede; this script makes a single pull
# survive whatever transient failure is left.
set -euo pipefail

INCLUDE="${1:?usage: lfs-pull-retry.sh <include-pattern>}"

for i in 1 2 3 4 5; do
  if git lfs pull --include="$INCLUDE"; then
    echo "git lfs pull --include=$INCLUDE ok (attempt $i)"
    exit 0
  fi
  echo "::warning::git lfs pull --include=$INCLUDE failed (attempt $i); retrying in $((i * 10))s"
  sleep $((i * 10))
done
echo "::error::git lfs pull --include=$INCLUDE failed after 5 attempts"
exit 1

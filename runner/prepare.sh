#!/usr/bin/env bash
# Build a review workspace for one PR: the code at the PR's parent commit, with the
# PR's change as the single commit on top. No later history is copied, so the
# reviewer cannot see the fix.
# Usage: runner/prepare.sh <git-url> <merge-sha> <out-dir> "<pr title>"
set -euo pipefail
url=$1; sha=$2; out=$3; title=$4
src=$(mktemp -d)
git clone --quiet --filter=blob:none --no-checkout "$url" "$src"
parent=$(git -C "$src" rev-parse "$sha^1")
rm -rf "$out"; mkdir -p "$out"
git -C "$src" archive "$parent" | tar -x -C "$out"
git -C "$src" diff --binary "$parent" "$sha" > "$out.patch"
rm -rf "$src"
cd "$out"
git init --quiet -b review
git -c user.name=runner -c user.email=runner@example.invalid add -A
git -c user.name=runner -c user.email=runner@example.invalid commit --quiet -m "base"
git apply --index "$out.patch"
git -c user.name=runner -c user.email=runner@example.invalid commit --quiet -m "$title"
rm "$out.patch"
echo "workspace ready: $out (parent $parent, change $(git diff --shortstat HEAD~1))"

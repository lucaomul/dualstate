#!/usr/bin/env bash
# Run later on a suitably provisioned Linux runner. Does not publish or merge anything.
set -euo pipefail
agent_a=${DUALSTATE_AGENT_A:-20f1c91f3339c5d1a43998c90f6325fd177d0776}
agent_b=${DUALSTATE_AGENT_B:-e5af173b0897d1577c0298bb0843db67ca3bf4fd}
output=${DUALSTATE_HANDOFF_OUTPUT:-"$PWD/../dualstate-local-verification-$(date -u +%Y%m%dT%H%M%SZ)"}
mkdir -p "$output"
output=$(cd "$output" && pwd)
# Preserve local edits: build the candidate in a fresh detached worktree.
git fetch origin "$agent_a" "$agent_b"
tree=$(git merge-tree --write-tree "$agent_a" "$agent_b")
candidate=$(git -c user.name='DualState verification' -c user.email=verification@localhost commit-tree "$tree" -p "$agent_a" -p "$agent_b" -m 'Local Batch 03 integration verification')
printf 'A=%s\nB=%s\ncandidate=%s\ntree=%s\n' "$agent_a" "$agent_b" "$candidate" "$tree" > "$output/revisions.txt"
git worktree add --detach "$output/candidate" "$candidate"
git -C "$output/candidate" bundle create "$output/candidate.bundle" HEAD
cd "$output/candidate"
npm ci > "$output/npm-ci.log" 2>&1
# The original pinned heads predate the profile. Use the reviewed invoking checkout's script.
DUALSTATE_VALIDATION_OUTPUT="$output/results" node "${DUALSTATE_VALIDATOR:?Set DUALSTATE_VALIDATOR to the absolute path of scripts/validate.mjs in the reviewed continuation checkout}" full

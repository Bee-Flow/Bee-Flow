#!/usr/bin/env bash
# Refuse to tag release images that no prod run gated. Used by .github/workflows/release-latest.yml
# after scripts/resolve-shipped-images.sh wrote the plan ("<service> <commit> <digest>" per line).
#
# Usage:
#   scripts/require-gated-release.sh <commit> <release tag> <plan file>
#
# The plan passes when either
#   - a channel=prod run of build-push-ghcr.yml on <commit> ended green and its shipped-images
#     artifact (the digests its shipped-images / shipped-containers jobs gated) is exactly this
#     plan, or
#   - every image already carries <release tag>: the release is being published again (a rollback
#     or a repair), and these are the images it shipped before.
# Needs crane and gh on PATH, IMAGE_PREFIX, REPO (owner/name) and GH_TOKEN with actions: read;
# GITHUB_EVENT_NAME (set by Actions) decides which way out a refusal names.
set -euo pipefail

SHA="${1:?usage: require-gated-release.sh <commit> <release tag> <plan file>}"
TAG="${2:?usage: require-gated-release.sh <commit> <release tag> <plan file>}"
PLAN="${3:?usage: require-gated-release.sh <commit> <release tag> <plan file>}"
: "${IMAGE_PREFIX:?IMAGE_PREFIX must be set}" "${REPO:?REPO must be set}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
[[ -s "$PLAN" ]] || { echo "::error::The plan $PLAN is empty: nothing to compare."; exit 1; }
sort "$PLAN" > "$WORK/plan.txt"

already_tagged=true
while read -r svc _commit digest; do
  if [[ "$(crane digest "${IMAGE_PREFIX}/${svc}:${TAG}" 2>/dev/null || true)" != "$digest" ]]; then
    already_tagged=false
    break
  fi
done < "$WORK/plan.txt"
if [[ "$already_tagged" == true ]]; then
  echo "::notice::Every image already carries ${TAG}: publishing the release again with the images it shipped before."
  exit 0
fi

# Newest first. A run re-run after a failure keeps its earlier attempts' artifacts, so the
# highest attempt number that has one is the one that counts.
gh api "repos/${REPO}/actions/workflows/build-push-ghcr.yml/runs?head_sha=${SHA}&event=workflow_dispatch&status=success&per_page=20" \
  --jq '.workflow_runs[] | "\(.id) \(.html_url)"' > "$WORK/runs.txt"
while read -r run url; do
  dir="$WORK/run-${run}"
  if ! gh run download "$run" --repo "$REPO" --pattern 'shipped-images-*' --dir "$dir" >/dev/null 2>&1; then
    echo "Run ${url} has no shipped-images artifact (from before this check, or expired)."
    continue
  fi
  latest="$(find "$dir" -name shipped-images.txt -printf '%h\n' | sed 's/.*shipped-images-//' | sort -n | tail -1)"
  [[ -n "$latest" ]] || continue
  if sort "$dir/shipped-images-${latest}/shipped-images.txt" | cmp -s - "$WORK/plan.txt"; then
    echo "::notice::These images passed the gates of ${url}."
    exit 0
  fi
  echo "Run ${url} gated other images:"
  sort "$dir/shipped-images-${latest}/shipped-images.txt" | diff - "$WORK/plan.txt" || true
done < "$WORK/runs.txt"

# A published release that fails here goes back to being a draft (release-latest.yml unpublish-on-failure), and
# only publishing it again runs the whole release (the images, the installer, the latest mark); a release published
# again by hand (workflow_dispatch) stays published, so that run is started again.
if [[ "${GITHUB_EVENT_NAME:-}" == "release" ]]; then
  again="publish the release again: gh release edit ${TAG} --draft=false"
else
  again="publish the images again: gh workflow run release-latest.yml -f tag=${TAG}"
fi
echo "::error::No green channel=prod run of build-push-ghcr.yml on ${SHA:0:9} gated these images, so ${TAG} does not move :latest. A prod run builds the head of main: start it while main is at ${SHA:0:9} (gh workflow run build-push-ghcr.yml --ref main -f channel=prod -f version=${TAG}; once main has moved on, release a newer commit instead), and when it is green ${again}."
exit 1

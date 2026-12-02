#!/usr/bin/env bash
# Resolve, per service, the image a release of a commit ships: the newest :dev-sha-<c> tag for c
# on the first-parent history at or before that commit (500 commits back). Writes one
# "<service> <commit> <digest>" line per service found to <plan file>.
# Used by .github/workflows/release-latest.yml (which tags exactly these digests) and by the
# shipped-images job in build-push-ghcr.yml (which gates them before the release), so both
# always mean the same images.
#
# Usage:
#   scripts/resolve-shipped-images.sh <commit> <plan file>
#
# Needs crane on PATH, IMAGE_PREFIX (ghcr.io/bee-flow) and a clone with the history of the
# commit. server, agent-hub and pwt-runner must be found and server and pwt-runner must come
# from the same commit (the Playwright lockstep); guard, classify and office-render ship when they were built.
set -euo pipefail

SHA="${1:?usage: resolve-shipped-images.sh <commit> <plan file>}"
PLAN="${2:?usage: resolve-shipped-images.sh <commit> <plan file>}"
: "${IMAGE_PREFIX:?IMAGE_PREFIX must be set}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Newest first. 500 first-parent commits is months of main; a service
# not built in that window keeps whatever :latest it has.
git rev-list --first-parent --max-count=500 "$SHA" > "$WORK/commits.txt"

REQUIRED="server agent-hub pwt-runner"
SERVICES="server agent-hub pwt-runner guard classify office-render"
: > "$PLAN"
for svc in $SERVICES; do
  if ! crane ls "${IMAGE_PREFIX}/${svc}" > "$WORK/tags.txt" 2>/dev/null; then
    : > "$WORK/tags.txt"
  fi
  commit=""
  while IFS= read -r c; do
    if grep -qxF "dev-sha-${c}" "$WORK/tags.txt"; then commit="$c"; break; fi
  done < "$WORK/commits.txt"
  if [[ -z "$commit" ]]; then
    if [[ " $REQUIRED " == *" $svc "* ]]; then
      echo "::error::No ${svc} image built at or before ${SHA:0:9} in the last 500 commits on main."
      exit 1
    fi
    echo "::notice::${svc}: no image built at or before ${SHA:0:9}; its :latest stays where it is."
    continue
  fi
  digest="$(crane digest "${IMAGE_PREFIX}/${svc}:dev-sha-${commit}")"
  echo "${svc} ${commit} ${digest}" >> "$PLAN"
done

# The browser sidecar's Playwright must match the server's
# (scripts/check-playwright-lockstep.mjs), and build-push-ghcr.yml
# builds the runner whenever it builds the server, so the two always
# come from the same commit.
server_commit="$(awk '$1=="server"{print $2}' "$PLAN")"
runner_commit="$(awk '$1=="pwt-runner"{print $2}' "$PLAN")"
if [[ "$server_commit" != "$runner_commit" ]]; then
  echo "::error::server is from ${server_commit:0:9} but pwt-runner from ${runner_commit:0:9}; they must ship together."
  exit 1
fi
cat "$PLAN"

#!/usr/bin/env bash
# Resolve, per service, the image a release of a commit ships: the newest :dev-sha-<c> tag for c
# on the first-parent history at or before that commit (500 commits back). The one exception is
# pwt-runner: the runner of the server's commit (see below). Writes one "<service> <commit> <digest>"
# line per service found to <plan file>.
# Used by .github/workflows/release-latest.yml (which tags exactly these digests) and by the
# shipped-images job in build-push-ghcr.yml (which gates them before the release), so both
# always mean the same images.
#
# Usage:
#   scripts/resolve-shipped-images.sh <commit> <plan file>
#
# Needs crane on PATH, IMAGE_PREFIX (ghcr.io/bee-flow) and a clone with the history of the
# commit. server, agent-hub and pwt-runner must be found and server and pwt-runner must come
# from the same commit (the Playwright lockstep): build-push-ghcr.yml builds the runner whenever it
# builds the server, so the runner of the server's commit is the one that ships, even when a later
# runner exists (a push that touched only agent-hub files, or a run with services=pwt-runner, builds
# the runner alone). guard, classify and office-render ship when they were built.
#
# .github/release-hold.txt AT THAT COMMIT names optional services held out of its release, one
# "<service> <why>" per line (# starts a comment): they are left out of the plan, so neither the gate
# of a prod run nor release-latest.yml ships them and their :latest stays where it is. A required
# service or an unknown name there fails.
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
HELD=" $({ git show "${SHA}:.github/release-hold.txt" 2>/dev/null || true; } | sed -e 's/#.*//' | awk 'NF { print $1 }' | tr '\n' ' ')"
for svc in $HELD; do
  if [[ " $SERVICES " != *" $svc "* ]]; then
    echo "::error::.github/release-hold.txt names '${svc}', which is not a service (${SERVICES// /, })."
    exit 1
  fi
  if [[ " $REQUIRED " == *" $svc "* ]]; then
    echo "::error::.github/release-hold.txt holds ${svc}, but every release ships ${REQUIRED// /, }."
    exit 1
  fi
done
: > "$PLAN"
for svc in $SERVICES; do
  if [[ "$HELD " == *" $svc "* ]]; then
    echo "::notice::${svc}: held out of this release (.github/release-hold.txt); its :latest stays where it is."
    continue
  fi
  if ! crane ls "${IMAGE_PREFIX}/${svc}" > "$WORK/tags.txt" 2>/dev/null; then
    : > "$WORK/tags.txt"
  fi
  commit=""
  if [[ "$svc" == "pwt-runner" ]]; then
    # The Playwright lockstep (scripts/check-playwright-lockstep.mjs): the runner of the server's commit.
    server_commit="$(awk '$1=="server"{print $2}' "$PLAN")"
    if ! grep -qxF "dev-sha-${server_commit}" "$WORK/tags.txt"; then
      echo "::error::server is from ${server_commit:0:9} but no pwt-runner was built there; they must ship together."
      exit 1
    fi
    commit="$server_commit"
  else
    while IFS= read -r c; do
      if grep -qxF "dev-sha-${c}" "$WORK/tags.txt"; then commit="$c"; break; fi
    done < "$WORK/commits.txt"
  fi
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

cat "$PLAN"

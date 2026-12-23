#!/usr/bin/env bash
# Exercise real Nextcloud group checks with a throwaway database and no ports.
set -euo pipefail
cd "$(dirname "$0")/.."
archive="beeflow_link-$(node -p "require('./package.json').version").tar.gz"
(cd release && sha256sum --check "$archive.sha256")
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
install -m 0644 "release/$archive" "$stage/launcher.tar.gz"
docker run --rm --pull=never --network=none --cpus=1 --memory=768m --user www-data \
  --mount "type=bind,src=$stage/launcher.tar.gz,dst=/launcher.tar.gz,readonly" \
  --mount "type=bind,src=$PWD/tests,dst=/fixture,readonly" \
  -e NEXTCLOUD_UPDATE=1 -e SQLITE_DATABASE=nc -e NEXTCLOUD_ADMIN_USER=test-admin \
  -e NEXTCLOUD_ADMIN_PASSWORD="$(openssl rand -hex 18)" -e OC_PASS="$(openssl rand -hex 18)" \
  nextcloud:35.0.3-apache bash -euo pipefail /fixture/exercise.sh

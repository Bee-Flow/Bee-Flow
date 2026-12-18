#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# CALENDAR_TAR points to a local archive with calendar/appinfo/info.xml.
# Optional SCREENSHOTS_DIR, BROWSER, CHROMIUM_PATH, WEBKIT_PATH and ONESPACE_DIR.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
extension=$(cd "$here/.." && pwd)
core=$(cd "${ONESPACE_DIR:-$extension/../nextcloud-onespace}" && pwd)
calendar=$(realpath -e "${CALENDAR_TAR:?Provide a local Nextcloud Calendar 6.7.1 archive}")
(cd "$core" && sha256sum --check onespace.tar.gz.sha256)
(cd "$extension" && sha256sum --check onespace_beeflow.tar.gz.sha256)
cat "$core/onespace.tar.gz.sha256" "$extension/onespace_beeflow.tar.gz.sha256"
sha256sum "$calendar"
cleanup() { if [[ -n ${instance:-} ]]; then docker rm -fv "$instance" >/dev/null; fi; }
trap cleanup EXIT
OC_PASS=$(openssl rand -hex 18)
export OC_PASS
instance=$(docker run --detach --pull=never --network=none --cpus=2 --memory=1g \
    --mount "type=bind,src=$core/onespace.tar.gz,dst=/core.tar.gz,readonly" \
    --mount "type=bind,src=$extension/onespace_beeflow.tar.gz,dst=/extension.tar.gz,readonly" \
    --mount "type=bind,src=$extension/tests/fixture,dst=/fixture,readonly" \
    --mount "type=bind,src=$calendar,dst=/calendar.tar,readonly" \
    -e SQLITE_DATABASE=nc -e NEXTCLOUD_ADMIN_USER=test-admin -e NEXTCLOUD_ADMIN_PASSWORD="$(openssl rand -hex 18)" \
    -e NEXTCLOUD_TRUSTED_DOMAINS=127.0.0.1 -e OC_PASS nextcloud:35.0.3-apache)
docker exec "$instance" curl --fail --silent --noproxy '*' --retry 55 --retry-all-errors --retry-delay 1 --max-time 2 --retry-max-time 60 \
    http://127.0.0.1/status.php >/dev/null || { docker logs --tail 20 "$instance"; exit 1; }
docker exec --user www-data -i "$instance" bash -euo pipefail <<'CONTAINER'
cat > config/zzz-extension-test.config.php <<'PHP'
<?php
$CONFIG = [
    'memcache.local' => \OC\Memcache\ArrayCache::class,
    'appstoreenabled' => false,
    'has_internet_connection' => false,
    'updatechecker' => false,
    'default_language' => 'nl',
    'default_locale' => 'nl_NL',
];
PHP
occ() { php occ "$@"; }
occ app:disable firstrunwizard
occ group:add pilot
for user in alice bob; do
    occ user:add "$user" --password-from-env
    occ user:setting "$user" settings email "$user@fixture.invalid"
    occ user:setting "$user" core lang nl
done
occ group:adduser pilot alice
for archive in /calendar.tar /core.tar.gz /extension.tar.gz; do
    tar -xf "$archive" --no-same-owner -C custom_apps
done
occ app:enable app_api
occ app:enable calendar
occ app:enable onespace
occ app:enable --groups=pilot onespace_beeflow
test "$(occ config:app:get calendar installed_version)" = 6.7.1
php /fixture/app-api.php prepare
occ status --exit-code
CONTAINER
node "$here/extension-calendar.mjs" "$instance"

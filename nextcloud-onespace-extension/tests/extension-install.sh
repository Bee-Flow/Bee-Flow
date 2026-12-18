#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Run after packaging both apps. ONESPACE_DIR defaults to a sibling checkout.
# Optionally set ONESPACE_PREVIOUS to an original 2.5.0 archive for an upgrade.
set -euo pipefail
previous=()
if [[ -n ${ONESPACE_PREVIOUS:-} ]]; then
    previous=(--mount "type=bind,src=$(realpath -e "$ONESPACE_PREVIOUS"),dst=/previous.tar.gz,readonly")
fi
if [[ -n ${ONESPACE_DIR:-} ]]; then ONESPACE_DIR=$(cd "$ONESPACE_DIR" && pwd); fi
cd "$(dirname "$0")"
fixture="$PWD/fixture"
cd ..
core=$(cd "${ONESPACE_DIR:-../nextcloud-onespace}" && pwd)
(cd "$core" && sha256sum --check onespace.tar.gz.sha256)
sha256sum --check onespace_beeflow.tar.gz.sha256

# No published ports, shared user data, network, App Store, external app or model.
docker run --rm --pull=never --network=none --cpus=1 --memory=512m --memory-swap=512m --user www-data \
    --mount "type=bind,src=$core/onespace.tar.gz,dst=/core.tar.gz,readonly" \
    --mount "type=bind,src=$PWD/onespace_beeflow.tar.gz,dst=/extension.tar.gz,readonly" \
    --mount "type=bind,src=$fixture,dst=/fixture,readonly" "${previous[@]}" \
    -e NEXTCLOUD_UPDATE=1 -e SQLITE_DATABASE=nc -e NEXTCLOUD_ADMIN_USER=test-admin \
    -e NEXTCLOUD_ADMIN_PASSWORD="$(openssl rand -hex 18)" -e OC_PASS="$(openssl rand -hex 18)" \
    -e NEXTCLOUD_TRUSTED_DOMAINS=127.0.0.1 \
    nextcloud:35.0.3-apache bash -euo pipefail -c "$(cat <<'CONTAINER'
# CLI and PHP's web server have separate APCu caches. Use per-request caches
# so HTTP sees app, group and menu changes immediately, without restarting it.
cat > config/zzz-extension-test.config.php <<'PHP'
<?php
$CONFIG = [
    'memcache.local' => \OC\Memcache\ArrayCache::class,
    'appstoreenabled' => false,
    'has_internet_connection' => false,
    'updatechecker' => false,
];
PHP
occ() { php occ "$@"; }
menu() { php /fixture/app-api.php "$1"; }
check() { php /fixture/check.php "$@"; }
routes() {
    occ router:list --output=json | php -r '
        $actual = [];
        foreach (json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR) as $r) {
            if (str_starts_with($r["path"], "/apps/onespace/items/")) $core = true;
            if (preg_match("~^/apps/onespace(?:_beeflow)?/(editor|documents?)/~", $r["path"])) {
                $actual[] = $r["request"]." ".$r["path"];
            }
        }
        $expected = $argv[1] === "on" ? [
            "GET /apps/onespace_beeflow/documents/{fileId}/content",
            "GET /apps/onespace_beeflow/editor/{id}",
            "POST /apps/onespace_beeflow/document/{id}",
            "POST /apps/onespace_beeflow/documents/{fileId}/copy",
        ] : [];
        sort($actual);
        if (empty($core) || $actual !== $expected) {
            throw new RuntimeException("Unexpected routes: ".json_encode($actual));
        }' "$1"
}

occ group:add pilot
for user in alice bob; do occ user:add "$user" --password-from-env; done
occ group:adduser pilot alice
occ app:enable app_api
if [[ -f /previous.tar.gz ]]; then
    tar -xzf /previous.tar.gz --no-same-owner -C custom_apps
    occ app:enable onespace
    test "$(occ config:app:get onespace installed_version)" = 2.5.0
    occ user:setting alice onespace compact 1
    mv custom_apps/onespace /tmp/old-onespace
fi
tar -xzf /core.tar.gz --no-same-owner -C custom_apps
if [[ -f /previous.tar.gz ]]; then
    php -r 'require "lib/base.php"; restore_exception_handler(); if (!OCP\Server::get(OCP\App\IAppManager::class)->upgradeApp("onespace")) exit(1);'
    test "$(occ user:setting alice onespace compact)" = 1
    echo "OK upgrade from 2.5.0 retained the personal preference"
else
    occ app:enable onespace
fi
[[ "$(occ config:app:get onespace installed_version)" =~ ^2\.(6|7)\.[0-9]+$ ]]
test ! -e custom_apps/onespace/js/assistant.js
test ! -e custom_apps/onespace/css/integrations.css
occ status --exit-code
routes off
menu prepare
php -S 127.0.0.1:8765 >/tmp/http.log 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
curl -fs --noproxy '*' --retry 5 --retry-connrefused --retry-delay 1 --max-time 10 \
    http://127.0.0.1:8765/status.php >/dev/null || { cat /tmp/http.log; exit 1; }
check alice off main
check bob off main
echo 'OK core alone, including an independently registered AppAPI entry'

tar -xzf /extension.tar.gz --no-same-owner -C custom_apps
find custom_apps/onespace_beeflow/lib -type f -name '*.php' -print0 | xargs -0 php -l >/dev/null
occ app:enable --groups=pilot onespace_beeflow
test "$(occ config:app:get onespace_beeflow installed_version)" = 1.2.0
routes on
check alice on main
check alice on main dashboard
check alice documents
check bob off main
check bob denied
echo 'OK two apps, two accounts, scoped panel, all four document endpoints'

# Revocation should apply even to document requests from a previously opened tab.
layout() {
    php -r 'require "lib/base.php"; OCP\Server::get(OCP\Config\IUserConfig::class)->setValueBool("alice", "onespace", "layout", $argv[1] === "on");' "$1"
}
layout off
check alice denied
check alice off main
check alice no-host main dashboard
layout on
check alice on main
echo 'OK personal layout switch and old session'

# Check the old session and request token before fetching a new page.
occ group:removeuser pilot alice
check alice denied
check alice off main
occ group:adduser pilot alice
check alice on main
for variant in disabled admin missing collision; do
    menu "$variant"
    check alice denied
    check alice off "$variant"
    menu main
    check alice on main
done
occ app:disable app_api
check alice denied
check alice off absent
occ app:enable app_api --groups=admin
check alice denied
# The global NC35 AppAPI listener still supplies the menu to a non-member.
check alice off restricted
occ app:disable app_api
occ app:enable app_api
check alice on main
echo 'OK revoked group, disabled ExApp, missing, admin-only and colliding menus, AppAPI restrictions'

for asset in js/assistant.js css/integrations.css; do
    mv "custom_apps/onespace_beeflow/$asset" /tmp/asset
    check alice denied
    check alice off main
    mv /tmp/asset "custom_apps/onespace_beeflow/$asset"
    check alice on main
done
occ app:disable onespace
check alice denied
check alice no-host main dashboard
occ app:enable onespace
check alice on main
echo 'OK incomplete extension and disabled host'

occ app:disable onespace_beeflow
check alice denied
check alice off main
check alice off main dashboard
routes off
occ status --exit-code
echo 'OK disabling the extension removes its panel, resources and document endpoints'
CONTAINER
)"

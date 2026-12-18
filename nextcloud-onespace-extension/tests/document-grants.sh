#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Real NC35 share providers and mounts, no persistent volumes or open ports.
set -euo pipefail
cd "$(dirname "$0")/.."
docker run --rm --pull=never --network=none --cpus=1 --memory=384m --memory-swap=384m --user www-data \
    -v "$PWD/onespace_beeflow:/candidate:ro" -v "$PWD/tests/document-grants.php:/grants.php:ro" \
    -e NEXTCLOUD_UPDATE=1 -e SQLITE_DATABASE=nc -e NEXTCLOUD_ADMIN_USER=owner \
    -e NEXTCLOUD_ADMIN_PASSWORD="$(openssl rand -hex 18)" -e DOCUMENT_ISOLATED_TEST=1 \
    nextcloud:35.0.3-apache bash -euo pipefail -c '
    cp -R /candidate custom_apps/onespace_beeflow
    php occ app:enable onespace_beeflow
    php occ group:add project
    OC_PASS="$(openssl rand -hex 18)" php occ user:add reader --password-from-env --group=project
    php /grants.php seed
    php /grants.php read
    php occ group:removeuser project reader
    php /grants.php revoked
'

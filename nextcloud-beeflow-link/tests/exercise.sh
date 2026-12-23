#!/usr/bin/env bash
set -euo pipefail
[[ "$0" == /fixture/exercise.sh && -f /launcher.tar.gz && "$SQLITE_DATABASE" == nc ]]
occ() { php occ "$@"; }
occ config:system:set appstoreenabled --type=boolean --value=false
occ config:system:set overwrite.cli.url --value=http://localhost:8081
occ group:add pilot
for user in alice bob; do
  occ user:add "$user" --password-from-env
  occ user:setting "$user" settings email "$user@example.invalid"
done
occ group:adduser pilot alice
tar -xzf /launcher.tar.gz --no-same-owner -C custom_apps
find custom_apps/beeflow_link -name '*.php' -print0 | xargs -0 php -l >/dev/null
occ app:enable beeflow_link
occ config:app:set beeflow_link origin --value=http://127.0.0.1:5187/
occ config:app:set beeflow_link embed --type=boolean --value=true
if occ beeflow_link:pair >/dev/null 2>&1; then echo 'Unexpected unrestricted pairing'; exit 1; fi
occ app:disable beeflow_link
occ app:enable --groups=pilot beeflow_link
occ beeflow_link:pair >/dev/null
php /fixture/access.php
occ user:setting alice beeflow_link transport native
occ app:disable beeflow_link
occ user:setting alice beeflow_link transport classic --update-only
test "$(occ user:setting alice beeflow_link transport)" = classic
echo "Passed group access and independent classic rollback"

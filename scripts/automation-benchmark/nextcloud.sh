#!/usr/bin/env bash
# End-to-end provider check, separate from the PostgreSQL load scenario.
# No real credentials, external network, published ports or persistent user data.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ $# -eq 0 && "$(uname -s)" = Linux && -d server/node_modules/ical.js && ! -e server/.env ]] ||
    { echo "Use Linux, server dependencies installed, no server/.env, and no arguments." >&2; exit 2; }
node -e "if (Number(process.versions.node.split('.')[0]) !== 22) throw Error('Node 22 required')"
binary=$(node -p 'process.execPath')
secret() { node -p "require('node:crypto').randomBytes(24).toString('hex')"; }
export NEXTCLOUD_ADMIN_PASSWORD
NEXTCLOUD_ADMIN_PASSWORD=$(secret)
nc=$(docker run --rm -d --network none --tmpfs /var/www/html:mode=0755,size=2048m \
    -e SQLITE_DATABASE=bf_fixture -e NEXTCLOUD_ADMIN_USER=fixtureadmin \
    -e NEXTCLOUD_ADMIN_PASSWORD -e NEXTCLOUD_TRUSTED_DOMAINS="localhost 127.0.0.1" nextcloud:33-apache)
cleanup() { docker stop -t 10 "$nc" >/dev/null || true; }
trap cleanup EXIT
occ() { docker exec -u www-data "$nc" php occ "$@"; }
for ((i=0; i<180; i++)); do
    if docker exec "$nc" curl -fsS --max-time 3 http://127.0.0.1/status.php 2>/dev/null | grep -q '"installed":true'; then break; fi
    sleep 1
done
occ status
test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$nc")" = none
for role in source watch other; do
    export OC_PASS
    OC_PASS=$(secret)
    export "NC_PASS_${role^^}=$OC_PASS"
    docker exec -u www-data -e OC_PASS "$nc" php occ user:add --password-from-env "fixture$role"
done
# Exceed two list windows and leave a gap that belongs to another account.
for i in {1..51}; do
    if (( i == 12 )); then occ notification:generate fixturesource "Synthetic status for another account" >/dev/null; fi
    occ notification:generate fixturewatch "Synthetic status $i" >/dev/null
done
docker run --rm --init --network "container:$nc" --read-only --user "$(id -u):$(id -g)" \
    --cap-drop ALL --security-opt no-new-privileges=true \
    --mount "type=bind,source=$binary,target=/usr/local/bin/node,readonly" \
    --mount "type=bind,source=$PWD/server,target=/app,readonly" \
    --mount "type=bind,source=$PWD/scripts/automation-benchmark,target=/scenario,readonly" \
    --tmpfs /app/data:mode=1777 --tmpfs /components:mode=1777 --tmpfs /tmp:mode=1777 \
    -e NC_PASS_SOURCE -e NC_PASS_WATCH -e NC_PASS_OTHER -e NEXTCLOUD_ALLOW_PRIVATE_HOSTS=127.0.0.1 \
    -e HOME=/tmp -w /app --entrypoint node pgvector/pgvector:pg15 /scenario/nextcloud.cjs

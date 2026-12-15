#!/usr/bin/env bash
# Run from any directory. The API shares the disposable database's isolated
# loopback. No published ports, externally supplied service URLs or host writes.
set -euo pipefail
cd "$(dirname "$0")/../.."
replicas=1
if [[ "${1:-}" = --two-servers ]]; then replicas=2; shift; fi
case "${1:-}" in
    --smoke) people=5 ;;
    "") people=500 ;;
    *) echo "Usage: bash scripts/automation-benchmark/run.sh [--two-servers] [--smoke]" >&2; exit 2 ;;
esac
[[ $# -le 1 && "$(uname -s)" = Linux && -d server/node_modules/pg && ! -e server/.env ]] ||
    { echo "Use a Linux checkout with server dependencies installed and without server/.env." >&2; exit 2; }
node -e "if (Number(process.versions.node.split('.')[0]) !== 22) throw Error('Node 22 required')"
binary=$(node -p 'process.execPath')
image=pgvector/pgvector:pg15
export POSTGRES_PASSWORD
POSTGRES_PASSWORD=$(node -p "require('node:crypto').randomBytes(32).toString('hex')")
user="$(id -u):$(id -g)"
db=$(docker run --rm -d --network none -e POSTGRES_PASSWORD \
    -e POSTGRES_DB=bf_automation_bench -e POSTGRES_USER=bench \
    "$image" -c shared_preload_libraries=pg_stat_statements)
cleanup() { docker stop -t 10 "$db" >/dev/null || true; }
trap cleanup EXIT
for ((i=0; i<60; i++)); do
    if docker exec "$db" pg_isready -q -h 127.0.0.1 -U bench -d bf_automation_bench; then break; fi
    sleep 1
done
docker exec "$db" pg_isready -q -h 127.0.0.1 -U bench -d bf_automation_bench
docker run --rm --init --network "container:$db" --read-only --user "$user" \
    --cap-drop ALL --security-opt no-new-privileges=true \
    --mount "type=bind,source=$binary,target=/usr/local/bin/node,readonly" \
    --mount "type=bind,source=$PWD/server,target=/app,readonly" \
    --mount "type=bind,source=$PWD/scripts/automation-benchmark,target=/scenario,readonly" \
    --tmpfs /app/data:mode=1777 --tmpfs /components:mode=1777 --tmpfs /tmp:mode=1777 \
    -e HOME=/tmp -e POSTGRES_PASSWORD -w /app --entrypoint node "$image" /scenario/main.cjs "$people" "$replicas" |\
    grep --line-buffered '^{"phase"'

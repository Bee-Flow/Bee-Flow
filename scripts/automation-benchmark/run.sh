#!/usr/bin/env bash
# Run from any directory. The API shares the disposable database's isolated
# loopback. No published ports or externally supplied service URLs.
set -euo pipefail
cd "$(dirname "$0")/../.."
usage() {
    echo "Usage: bash scripts/automation-benchmark/run.sh [--two-servers] [--smoke] [--cross-replica | --mixed [--seconds 30..3600]]" >&2
    exit 2
}
replicas=1 smoke=0 mixed=0 seconds=0 cross=0
while (( $# )); do
    case "$1" in
        --two-servers) replicas=2 ;;
        --cross-replica) cross=1; replicas=2 ;;
        --smoke) smoke=1 ;;
        --mixed) mixed=1 ;;
        --seconds)
            shift
            [[ "${1:-}" =~ ^[1-9][0-9]{1,3}$ ]] && (( $1 >= 30 && $1 <= 3600 )) || usage
            seconds=$1 ;;
        *) usage ;;
    esac
    shift
done
if (( seconds && (!mixed || smoke) )); then usage; fi
if (( cross && mixed )); then usage; fi
people=500
if (( mixed )); then
    people=1000
    if (( smoke )); then seconds=8; elif (( seconds == 0 )); then seconds=60; fi
fi
if (( smoke )); then people=5; fi
[[ "$(uname -s)" = Linux && -d server/node_modules/pg && ! -e server/.env ]] ||
    { echo "Use a Linux checkout with server dependencies installed and without server/.env." >&2; exit 2; }
node -e "if (Number(process.versions.node.split('.')[0]) !== 22) throw Error('Node 22 required')"
binary=$(node -p 'process.execPath')
# Docker cannot create a nested tmpfs mountpoint on the read-only checkout.
mkdir -p server/data
image=pgvector/pgvector:pg15
export POSTGRES_PASSWORD
POSTGRES_PASSWORD=$(node -p "require('node:crypto').randomBytes(32).toString('hex')")
user="$(id -u):$(id -g)"
db=$(docker run --rm -d --network none -e POSTGRES_PASSWORD \
    -e POSTGRES_DB=bf_automation_bench -e POSTGRES_USER=bench \
    "$image" -c shared_preload_libraries=pg_stat_statements)
redis=''
cleanup() {
    if [[ -n "$redis" ]]; then docker stop -t 5 "$redis" >/dev/null || true; fi
    docker stop -t 10 "$db" >/dev/null || true
}
trap cleanup EXIT
if (( cross )); then
    redis=$(docker run --rm -d --network "container:$db" redis:7.4.11-alpine \
        redis-server --bind 127.0.0.1 --save '' --appendonly no)
    for ((i=0; i<30; i++)); do
        if docker exec "$redis" redis-cli ping 2>/dev/null | grep -q PONG; then break; fi
        sleep 1
    done
    docker exec "$redis" redis-cli ping | grep -q PONG
fi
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
    -e HOME=/tmp -e POSTGRES_PASSWORD -w /app --entrypoint node "$image" /scenario/main.cjs "$people" "$replicas" "$seconds" "$cross" |\
    grep --line-buffered '^{"phase"'

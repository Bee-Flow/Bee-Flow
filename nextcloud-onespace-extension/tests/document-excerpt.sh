#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
set -euo pipefail
cd "$(dirname "$0")/.."
docker run --rm --pull=never --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --user 33:33 --memory 256m \
  --tmpfs /tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777 \
  --mount "type=bind,src=$PWD/onespace_beeflow/lib,dst=/test/onespace_beeflow/lib,readonly" \
  --mount "type=bind,src=$PWD/tests/document-excerpt.php,dst=/test/tests/document-excerpt.php,readonly" \
  --entrypoint php nextcloud:35 -d display_errors=1 -d error_reporting=E_ALL -d memory_limit=128M \
  -d allow_url_fopen=0 /test/tests/document-excerpt.php

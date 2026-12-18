#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Local, isolated tests. No account, external requests or model inference.
set -euo pipefail
cd "$(dirname "$0")/.."
node --test tests/bee-excel*.mjs tests/bee-word.mjs tests/bee-powerpoint*.mjs tests/connector-model.mjs
python3 tests/eurooffice-release.py
for suite in bee-calendar-time bee-internal bee-office bee-fields bee-generic \
  bee-teams bee-universal bee-permissions bee-actions bee-panel cowork-recorder cowork-panel bee-documents bee-native eurooffice-browser
do
  echo "Testing $suite"
  node "tests/$suite.mjs"
done

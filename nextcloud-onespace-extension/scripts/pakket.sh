#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
set -euo pipefail
cd "$(dirname "$0")/.."
app=onespace_beeflow
npm run i18n
npm run build
mkdir -p "$app/licenses"
cp node_modules/semver/LICENSE "$app/licenses/semver.txt"
cp node_modules/@nextcloud/initial-state/LICENSE "$app/licenses/Nextcloud-GPL.txt"
python3 scripts/extension-zip.py --tree
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
tar --sort=name --mtime='@0' --owner=0 --group=0 --numeric-owner --mode='u=rwX,go=rX' -cf - \
  "$app"/{appinfo,css,img,js,lib,licenses,translations,LICENSE,README.md} | gzip -n > "$tmp/$app.tar.gz"
(cd "$tmp" && sha256sum "$app.tar.gz" > "$app.tar.gz.sha256")
mv "$tmp/$app.tar.gz" "$tmp/$app.tar.gz.sha256" .
sha256sum -c "$app.tar.gz.sha256"
python3 scripts/extension-zip.py

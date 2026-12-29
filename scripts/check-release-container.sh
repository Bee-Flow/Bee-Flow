#!/usr/bin/env bash
# Check that a built service image still meets the runtime prerequisites its reachability
# reviews rest on: the user it runs as, the binaries and packages removed for their
# advisories, and the pinned runtime versions.
#
# Usage: check-release-container.sh <service> <image@sha256:...>
# Run by the release workflows and image-scan.yml, before container-release-gate.mjs
# reads its verdict.
set -euo pipefail
service="${1:?service is required}"
image="${2:?immutable image is required}"
[[ "$image" =~ @sha256:[0-9a-f]{64}$ ]] || { echo 'An immutable container digest is required' >&2; exit 1; }
docker image inspect "$image" >/dev/null 2>&1 || docker pull "$image"
if [[ "$service" == server ]]; then
    [[ "$(docker image inspect --format '{{.Config.User}}' "$image")" == node ]]
    docker run --rm --network none --read-only --entrypoint /bin/sh "$image" -ec '
        test "$(id -u)" = 1000
        for binary in mount umount nsenter infocmp curl wget getfacl setfacl systemd-homed dockerd dpkg-source sqlite3 lslogins; do
            path="$(command -v "$binary" 2>/dev/null || true)"
            [ -z "$path" ] && continue
            # The one allowed wget: the localhost-only healthcheck stand-in (server/scripts/healthcheck-wget.js).
            if [ "$binary" = wget ] && [ "$path" = /usr/local/bin/wget ] && head -n 3 "$path" | grep -qx "// bee-flow-healthcheck-wget"; then continue; fi
            echo "Unexpected advisory entry point: $binary" >&2; exit 1
        done
        test -z "$(find /usr -xdev -type f \( -perm -4000 -o -perm -2000 \) -print)"
        test -z "$(find /usr -type f \( -path "*/Archive/Tar*" -o -path "*/Dpkg/Source*" \) -print)"
        test ! -e /usr/lib/systemd/systemd-homed
        # Verify the loaded native binding, not just its package version.
        node scripts/verify-sqlite-fts5.mjs
        # The system libssl reachability reviews depend on Node bundling OpenSSL.
        node -e '\''require("assert/strict").equal(process.config.variables.node_shared_openssl, false)'\''
        # Protect the server runtime from bundling the affected cross-spawn 7.0 line again.
        node -e '\''
            const assert = require("node:assert/strict");
            const { version } = require("cross-spawn/package.json");
            const [major, minor] = version.split(".").map(Number);
            assert.ok(major > 7 || (major === 7 && minor >= 1), `Expected cross-spawn >=7.1.0, found ${version}`);
        '\''
        node -e '\''const a=require("assert/strict");a.equal(process.version,"v22.24.0");a.equal(require("/usr/local/lib/node_modules/npm/package.json").version,"12.2.1");a.equal(require("/usr/local/lib/node_modules/npm/node_modules/brace-expansion/package.json").version,"5.0.12");a.equal(require("/usr/local/lib/node_modules/npm/node_modules/http-cache-semantics/package.json").version,"4.3.0");a.equal(require("/usr/local/lib/node_modules/npm/node_modules/undici/package.json").version,"6.29.1");const vm=require("isolated-vm");const isolate=new vm.Isolate({memoryLimit:16});a.equal(isolate.createContextSync().evalSync("6*7"),42);isolate.dispose();'\''
        # The production npm supports component installs without npm init.
        test -z "$(find /usr/local/lib/node_modules/npm -type d \( -name promzard -o -name init-package-json \) -print)"
        npm --version
        npm install --help >/dev/null
        npm ci --help >/dev/null
        docker --version | grep -Fq "version 29.10.2,"
        docker buildx version | grep -F "v0.38.0 0dbe87f36ed472fe36b6796c3f70b4210a731fc5"
        grep -Fq "github.com/docker/buildx/cmd/buildx" /usr/local/share/buildx-modules
        if grep -Eq "[[:space:]]github[.]com/docker/docker[[:space:]]" /usr/local/share/buildx-modules; then
            echo "Unexpected legacy Docker Engine dependency in Buildx" >&2
            exit 1
        fi
    '
elif [[ "$service" == classify || "$service" == guard ]]; then
    # The Python services share the server's Debian base advisories, so they
    # carry the same hardening (see their Dockerfiles), checked the same way.
    [[ "$(docker image inspect --format '{{.Config.User}}' "$image")" == app ]]
    docker run --rm --network none --read-only --tmpfs /tmp -e SERVICE="$service" --entrypoint /bin/sh "$image" -ec '
        test "$(id -u)" = 1000
        for binary in mount umount nsenter infocmp getfacl setfacl systemd-homed gcc cc dpkg-source sqlite3 lslogins transformers; do
            if command -v "$binary" >/dev/null 2>&1; then echo "Unexpected advisory entry point: $binary" >&2; exit 1; fi
        done
        test -z "$(find /usr -xdev -type f \( -perm -4000 -o -perm -2000 \) -print)"
        test -z "$(find /usr -type f \( -path "*/Archive/Tar*" -o -path "*/Dpkg/Source*" \) -print)"
        test ! -e /usr/lib/systemd/systemd-homed
        # pip is removed after the installs (its vendored packages carry advisories).
        if python -c "import pip" 2>/dev/null; then echo "Unexpected advisory entry point: pip" >&2; exit 1; fi
        test ! -e /usr/bin/lslogins
        # The libraries the service cannot start without, so a runtime
        # library lost to a purge fails here and not at a customer.
        python -c "import importlib.util, os, pathlib, torch, transformers
if os.environ[\"SERVICE\"] == \"guard\":
    import onnxruntime, gliner
else:
    import sklearn, gliclass
if importlib.util.find_spec(\"transformers.cli\") is not None:
    raise SystemExit(\"Unexpected Transformers CLI package\")
if importlib.util.find_spec(\"_sqlite3\") is not None:
    raise SystemExit(\"Unexpected SQLite extension\")
if \"libsqlite3.so\" in pathlib.Path(\"/proc/self/maps\").read_text():
    raise SystemExit(\"Model stack loaded system SQLite\")"
    '
elif [[ "$service" == office-render ]]; then
    # The document converter runs as node, carries no package manager and no Java, has the hardened profile
    # baked in, and converts a document under the settings the compose files give it.
    [[ "$(docker image inspect --format '{{.Config.User}}' "$image")" == node ]]
    docker run --rm --network none --read-only --tmpfs /tmp --cap-drop ALL --entrypoint /bin/sh "$image" -ec '
        test "$(id -u)" = 1000 && test "$(id -un)" = node
        for binary in mount umount nsenter infocmp npm npx corepack yarn java python3 pebble; do
            if command -v "$binary" >/dev/null 2>&1; then echo "Unexpected entry point: $binary" >&2; exit 1; fi
        done
        test -z "$(find /usr -xdev -type f \( -perm -4000 -o -perm -2000 \) -print)"
        test -z "$(find /usr -type f -path "*/Archive/Tar*" -print)"
        node -e '\''require("assert/strict").equal(process.version,"v22.24.0")'\''
        grep -q DisableMacrosExecution /opt/office-render/profile/user/registrymodifications.xcu
        # Ubuntu fixes for CVE-2026-136270, CVE-2026-143951 and CVE-2026-150246.
        require_version() {
            version="$(dpkg-query -W -f="\${Version}" "$1")"
            dpkg --compare-versions "$version" ge "$2"
        }
        for package in libc6 libc-bin libc-gconv-modules-extra; do
            require_version "$package" 2.43-2ubuntu2.8
        done
        require_version libdbus-1-3 1.16.2-2ubuntu4.1
        for package in login.defs passwd; do
            require_version "$package" 1:4.17.4-2ubuntu3.2
        done
        # raptor2 rebuilt with the upstream fix of CVE-2025-71436 (office-render/patches), not the build the distribution ships.
        dpkg-query -W -f="\${Version}" libraptor2-0 | grep -q "+beeflow1\$"
        node src/selfTest.mjs
    '
elif [[ "$service" == pwt-runner ]]; then
    # npm is removed after the install (its bundled packages are the base's
    # advisories); the runner must still load Playwright and its test CLI.
    [[ "$(docker image inspect --format '{{.Config.User}}' "$image")" == pwuser ]]
    docker run --rm --network none --read-only --tmpfs /tmp --entrypoint /bin/sh "$image" -ec '
        test "$(id -un)" = pwuser
        test -z "$(command -v npm || true)"
        test -z "$(command -v npx || true)"
        test ! -e /usr/lib/node_modules/npm
        node -e '\''require("assert/strict").equal(process.version,"v24.24.0")'\''
        cd /runner && node -e '\''require("playwright"); require("@playwright/test")'\''
        for package in login passwd; do
            version="$(dpkg-query -W -f="\${Version}" "$package")"
            dpkg --compare-versions "$version" ge "1:4.13+dfsg1-4ubuntu3.4"
        done
        # Only WebKit loads the system GStreamer; the image runs Chromium alone.
        ! dpkg-query -W gstreamer1.0-plugins-bad libgstreamer-plugins-bad1.0-0 >/dev/null 2>&1
        node /runner/node_modules/@playwright/test/cli.js --version
    '
elif [[ "$service" == connector ]]; then
    docker run --rm --network none --read-only --entrypoint /bin/sh "$image" -ec '
        test -z "$(command -v npm || true)"
        node -e '\''require("assert/strict").equal(process.version,"v22.24.0")'\''
        frpc --version | grep -qx 0.61.1
        # harp-start.sh runs the connector as the node user through su-exec.
        command -v su-exec >/dev/null
        id -u node >/dev/null
    '
fi

# GLIBC-SA-2026-0036 concerns conversions into CP1255 and CP1258. Check
# the actual converter lookup as well as the files, with a working UTF-8
# conversion as a positive control. A missing iconv must fail the check.
if [[ "$service" == server || "$service" == guard || "$service" == classify ]]; then
    docker run --rm --network none --read-only --cap-drop ALL --entrypoint /bin/sh "$image" -ec '
        locales="$(locale -a)"
        if printf "%s\n" "$locales" | grep -iq "^yi_US"; then echo "Unexpected yi_US locale" >&2; exit 1; fi
        test "$(printf test | iconv -f UTF-8 -t UTF-8)" = test
        for charset in CP1255 CP1258; do
            for file in /usr/lib/*/gconv/"$charset".so; do test ! -e "$file"; done
            if iconv -f UTF-8 -t "$charset" </dev/null 2>/dev/null; then
                echo "Unexpected glibc converter for $charset" >&2
                exit 1
            fi
        done
    '
fi
echo "Container runtime prerequisites verified: $service"
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then echo "verified=true" >> "$GITHUB_OUTPUT"; fi

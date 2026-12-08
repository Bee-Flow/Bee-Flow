# Bee Flow Server — four stages.
#   deps     toolchain + `npm ci --omit=dev` (isolated-vm compiles from source here)
#   dev      deps + devDependencies, root, nodemon — the target docker-compose.dev.yml builds
#   geo      the DB-IP Lite City + ASN databases (IP location of outbound calls)
#   runtime  slim, no toolchain, docker CLI, runs as `node` (uid 1000) — the published image
#
# No Chromium is baked in: browser work runs in a container the server launches
# over the mounted docker socket (services/pwtRunner.js, services/browserProvider.js)
# or against BROWSER_WS_ENDPOINT, so `playwright` stays a thin client.

# ── deps ─────────────────────────────────────────────────────────────────────
FROM node:24.22.3-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS deps

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates python3 build-essential \
    && rm -rf /var/lib/apt/lists/*

ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

COPY package*.json ./

# `npm ci` never rewrites the lockfile, so this layer is only rebuilt when
# package*.json changes; a lockfile out of sync with package.json fails loudly.
# Flaky-link tolerance: npm's defaults (2 retries, 60s max back-off) give up on one
# stalled socket (`read ETIMEDOUT`) halfway through a fresh install. Scoped to this
# RUN so the settings never reach the runtime image.
RUN --mount=type=cache,target=/root/.npm \
    NPM_CONFIG_FETCH_RETRIES=5 NPM_CONFIG_FETCH_RETRY_MINTIMEOUT=20000 \
    NPM_CONFIG_FETCH_RETRY_MAXTIMEOUT=120000 NPM_CONFIG_FETCH_TIMEOUT=600000 \
    ONNXRUNTIME_NODE_INSTALL=skip \
    npm ci --omit=dev --no-audit --no-fund

# ── dev ──────────────────────────────────────────────────────────────────────
# Root on purpose: the source and node_modules are bind-mounted from the host,
# and the fallback `npm ci` in docker-compose.dev.yml needs the toolchain above.
FROM deps AS dev

RUN --mount=type=cache,target=/root/.npm \
    npm install --no-audit --no-fund

COPY . .

# onnxruntime-node (the in-process CPU models) runs with its usage telemetry off;
# core/llm/transformersRuntime.mts sets the same switch in the process.
ENV ORT_DISABLE_TELEMETRY=1
ENV NODE_ENV=development
ENV PORT=3001
EXPOSE 3001

CMD ["node_modules/.bin/nodemon", "--ignore", "data/", "--ignore", "components/", "--ignore", "node_modules/", "index.js"]

# ── geo ──────────────────────────────────────────────────────────────────────
# The server locates every recorded outbound call on the box itself
# (core/http/geo/geoDb.js) against DB-IP Lite: CC BY 4.0, attribution
# "IP Geolocation by DB-IP" (https://db-ip.com), see NOTICE.md. A new edition
# appears monthly at a fixed URL. GEO_DB_MONTH (YYYY-MM, passed by CI and
# scripts/build-images.*) is the cache key: the same month reuses this layer,
# a new month downloads again. Empty = the build date's month.
# This month first, then the previous one (a new edition can lag the 1st).
# Checked before use: gunzip -t (CRC), a minimum size, and the MaxMind
# metadata marker with its database_type. A failed download FAILS THE BUILD,
# because an image without it records every call as "unknown location";
# GEO_DB_OPTIONAL=1 builds without it for a hotfix when download.db-ip.com is down.
FROM node:24.22.3-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS geo

ARG GEO_DB_MONTH=""
ARG GEO_DB_OPTIONAL=0

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /geo

RUN set -eu; \
    month="${GEO_DB_MONTH:-$(date -u +%Y-%m)}"; \
    prev="$(date -u -d "${month}-01 -1 month" +%Y-%m)"; \
    fetch() { \
        kind="$1"; min="$2"; \
        for m in "$month" "$prev"; do \
            out="dbip-${kind}-lite-${m}.mmdb"; \
            if curl -fsSL --retry 3 --retry-delay 5 -o "/tmp/${kind}.gz" "https://download.db-ip.com/free/${out}.gz" \
               && gunzip -t "/tmp/${kind}.gz" \
               && gunzip -c "/tmp/${kind}.gz" > "$out" \
               && [ "$(stat -c %s "$out")" -ge "$min" ] \
               && node -e 'const b=require("fs").readFileSync(process.argv[1]);const i=b.lastIndexOf(Buffer.from("abcdef4d61784d696e642e636f6d","hex"));if(i<0||b.indexOf("database_type",i)<0)process.exit(1)' "$out"; then \
                rm -f "/tmp/${kind}.gz"; echo "geo: ${out}"; return 0; \
            fi; \
            rm -f "/tmp/${kind}.gz" "$out"; \
        done; \
        return 1; \
    }; \
    ok=1; \
    fetch city 20000000 || ok=0; \
    fetch asn 1000000 || ok=0; \
    if [ "$ok" != 1 ]; then \
        if [ "$GEO_DB_OPTIONAL" = 1 ]; then \
            echo "WARNING: DB-IP Lite not available for ${month} or ${prev}; building WITHOUT the IP location database (GEO_DB_OPTIONAL=1)."; \
            rm -f ./*.mmdb; \
        else \
            echo "ERROR: could not download DB-IP Lite for ${month} or ${prev}. Retry, or build with --build-arg GEO_DB_OPTIONAL=1 for an image without it."; \
            exit 1; \
        fi; \
    fi; \
    ls -l /geo

# Buildx 0.38.0 with the corrected archive extractor, golang.org/x/net 0.62.0 (CVE-2026-78661) and
# containerd 2.4.2 (CVE-2026-95839), built with Go 1.27.2 (CVE-2026-78667/78669/97031); API/CLI stays unchanged.
FROM golang:1.27.3-alpine@sha256:d200d2dd76b03a99b52651fd1325aff7dcd35422c35c01bac56571b0507f3deb AS buildx-build
RUN apk add --no-cache git
WORKDIR /src
RUN git init -q . \
    && git remote add origin https://github.com/docker/buildx.git \
    && git fetch --depth=1 origin 0dbe87f36ed472fe36b6796c3f70b4210a731fc5 \
    && git checkout -q FETCH_HEAD \
    && go get github.com/moby/go-archive@v0.3.0 \
    && go get golang.org/x/net@v0.62.0 \
    && go get github.com/containerd/containerd/v2@v2.4.2 \
    && go mod tidy \
    && CGO_ENABLED=0 go build -mod=mod -trimpath -ldflags='-s -w -X github.com/docker/buildx/version.Version=v0.38.0 -X github.com/docker/buildx/version.Revision=0dbe87f36ed472fe36b6796c3f70b4210a731fc5' -o /out/docker-buildx ./cmd/buildx

# ── runtime ──────────────────────────────────────────────────────────────────
FROM node:24.22.3-trixie-slim@sha256:4d00acb4bcc42c454c4eb801526f7ad7f772ea3bd4fd168c5cc2e384abcbb9d4 AS runtime

# The gid that owns /var/run/docker.sock on the host. The server runs as `node`
# and still shells out to `docker build` / `docker run` (services/pwtRunner.js,
# services/guardInstaller.js, integrations/mcpRegistryClient.js), so it must be
# in the socket's group. 999 is the usual gid on Debian/Ubuntu hosts; pass
# --build-arg DOCKER_GID=$(stat -c %g /var/run/docker.sock) when it differs, or
# add the gid at run time with compose `group_add` instead of rebuilding.
ARG DOCKER_GID=999

WORKDIR /app

# Buildx is pinned separately because the distribution plugin embeds an older
# archive extractor. The CLI is pinned so a cached layer cannot keep an older
# build: 29.9.2 is built with Go 1.26.10, which fixes the net/http and
# crypto/tls advisories of 1.26.8. Health checks use Node's built-in HTTP client.
# OS_PATCH_DATE (YYYY-MM-DD) is the cache key of the OS upgrade: the pinned base digest
# and this instruction never change, so without it a cached layer would keep serving
# packages with fixed CVEs. CI passes the build date, so the layer is refreshed daily.
ARG OS_PATCH_DATE=""
RUN echo "os patch ${OS_PATCH_DATE}" \
    && apt-get update \
    && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
    && install -m 0755 -d /etc/apt/keyrings \
    && curl -fsSL https://download.docker.com/linux/debian/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg \
    && chmod a+r /etc/apt/keyrings/docker.gpg \
    && . /etc/os-release \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/debian $VERSION_CODENAME stable" > /etc/apt/sources.list.d/docker.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends docker-ce-cli=5:29.9.2-1~debian.13~trixie \
    && apt-get purge -y --auto-remove gnupg curl \
    && rm -rf /var/lib/apt/lists/*

COPY --from=buildx-build /out/docker-buildx /usr/libexec/docker/cli-plugins/docker-buildx

# The runtime uses npm for administrator-authorized component installs.
# Update its bundled dependency tree independently of the pinned Node runtime.
# npm 12.2.1 bundles http-cache-semantics 4.3.0 (CVE-2026-93748) and
# brace-expansion 5.0.12; only undici still needs the patch.
RUN npm install --global npm@12.2.1 --no-audit --no-fund \
    && npm install --prefix /tmp/npm-security-patches --ignore-scripts --no-save --no-package-lock --no-audit --no-fund undici@6.29.1 \
    && rm -rf /usr/local/lib/node_modules/npm/node_modules/undici \
    && cp -a /tmp/npm-security-patches/node_modules/. /usr/local/lib/node_modules/npm/node_modules/ \
    && rm -rf /tmp/npm-security-patches

RUN if ! getent group "$DOCKER_GID" >/dev/null; then groupadd -g "$DOCKER_GID" docker; fi \
    && usermod -aG "$(getent group "$DOCKER_GID" | cut -d: -f1)" node

ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

# The code and node_modules belong to root and are read-only for `node`: a
# process that can rewrite its own source turns one file-write bug into code
# that runs on every restart. --chmod rather than the builder's own modes: a
# local checkout can hold untracked files only their owner may read (a 0600
# key file, for one), and owned by root those would be unreadable to `node`.
COPY --from=deps --chmod=a+rX,go-w /app/node_modules ./node_modules

# The IP location databases, read-only. /app/geo and NOT /app/data: that is the
# volume mount point, and a mounted volume would hide anything baked in there.
# The opt-in monthly refresh (GEO_DB_AUTO_UPDATE=monthly) writes a newer
# edition to /app/data/geo instead; core/http/geo/geoDb.js takes the newest.
# Before the app COPY, so a code change never re-copies ~140 MB.
COPY --from=geo --chmod=a+rX,go-w /geo /app/geo

# vendor/app-runtime/ and sbom/ are gitignored and OPTIONAL: CI stages them into
# the context before the build, a plain local build has neither, and a COPY that
# names an absent folder fails — so they only ever arrive through this COPY.
COPY --chmod=a+rX,go-w . .

# The licence trust keys are part of the image: a release image verifies
# licences, module grants and module packages against /app/license/trust/*.pub
# and against no key given at run time (license/trustKeys.mts). A white-label
# build that runs its own licence server names another directory of the build
# context here (its RS256 and ML-DSA-87 public keys as SPKI PEM, `*.pub`); the
# keys land in the same fixed place, so nothing at run time can point elsewhere.
# The marker /app/license/trust/.release-image is what makes this a release
# image (license/pinnedKeys.mts `isReleaseImage`): with it, the settings that
# name a key at run time (LICENSE_PUBLIC_KEY*, LICENSE_PQ_PUBLIC_KEY*,
# MODULES_PUBLIC_KEY*) are ignored whatever NODE_ENV says. It belongs to root,
# so the server cannot remove it; a checkout and the dev stage have none.
ARG LICENSE_TRUST_DIR=license/trust
RUN if [ "$LICENSE_TRUST_DIR" != "license/trust" ]; then \
        test -d "/app/$LICENSE_TRUST_DIR" || { echo "LICENSE_TRUST_DIR=$LICENSE_TRUST_DIR is not a directory in the build context" >&2; exit 1; }; \
        rm -rf /app/license/trust.build \
        && cp -R "/app/$LICENSE_TRUST_DIR" /app/license/trust.build \
        && rm -rf /app/license/trust \
        && mv /app/license/trust.build /app/license/trust \
        && chmod -R a+rX,go-w /app/license/trust; \
    fi \
    && mkdir -p /app/license/trust \
    && echo 'release image: only the keys in this directory are trusted' > /app/license/trust/.release-image \
    && chmod 0444 /app/license/trust/.release-image

# What `node` may write, and nothing else. Every write the server does at run
# time lands in one of these (checked 2026-09-23 against every mkdir, write,
# rename, multer destination and cache directory under server/):
#   /app/data    uploads, generated media, saved recordings, icons, wallpapers,
#                module packages, the local storage fallback, the Transformers.js
#                model cache. The volume mount point; a fresh named volume
#                inherits this owner.
#   /components  the shipped components and their boot-time npm installs
#                (core/cms/componentManager.js). Bind-mounted by
#                docker-compose.yml and -from-registry; in Kubernetes it is
#                this directory.
#   /tmp, $HOME  scratch files, and the docker and npm caches (/home/node).
# Two of them hold code the server runs. /components holds the shipped,
# repo-tracked components; nothing writes component code at run time any more,
# only their npm installs land there. /app/data/modules holds signed packages that every boot
# re-verifies and extracts afresh (modules/packageLoader.js), so an edit there
# does not survive a restart.
# /app/sbom exists in every image (empty when nothing was staged) so
# compliance/lib/sbomLocator.js probes one stable path; it is only ever read.
RUN mkdir -p /app/sbom /app/data /components && chown node:node /app/data /components

# These utilities/modules have no application call sites. Removing their
# entry points and privilege bits bounds the remaining OS advisory reviews.
RUN rm -f /usr/bin/mount /usr/bin/umount /usr/bin/nsenter /usr/bin/infocmp \
    && find /usr -type f -path '*/Archive/Tar*' -delete \
    && find /usr -xdev -type f \( -perm -4000 -o -perm -2000 \) -exec chmod a-s {} +

# Compose files from releases up to 2026-09 healthcheck with
# `wget -q --spider .../api/health` and gate other services on it. The image
# has no wget, so a localhost-only Node stand-in answers that one form
# (scripts/healthcheck-wget.js; check-release-container.sh accepts only it).
RUN install -m 0755 /app/scripts/healthcheck-wget.js /usr/local/bin/wget

# onnxruntime-node (the in-process CPU models) runs with its usage telemetry off;
# core/llm/transformersRuntime.mts sets the same switch in the process.
ENV ORT_DISABLE_TELEMETRY=1
ENV NODE_ENV=production
ENV PORT=3001

# CI passes ${{ github.sha }}; a plain `docker build` leaves it empty and the
# server falls back to 'dev' (core/buildInfo.js).
ARG APP_BUILD_SHA=""
ENV APP_BUILD_SHA=$APP_BUILD_SHA

# The product version of the release (scripts/app-version.sh), read by
# server/modules/appVersion.js for the modules' min/max_app_version. Empty =
# unknown: the server warns once and skips those bounds.
ARG APP_VERSION=""
ENV APP_VERSION=$APP_VERSION

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD node -e 'fetch("http://localhost:3001/api/health",{signal:AbortSignal.timeout(8000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))'

USER node

CMD ["node", "index.js"]

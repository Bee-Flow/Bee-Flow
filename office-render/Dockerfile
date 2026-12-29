# Bee Flow document converter: Word, Excel and PowerPoint files to PDF with LibreOffice.
#
# At rest only the small Node wrapper runs (src/main.mjs, no npm dependencies). Every conversion starts one
# office process with a fresh copy of the baked profile and ends it when the PDF is written; nothing of
# LibreOffice stays resident. Built by CI only (build-push-ghcr.yml), which also fails the build when the
# compressed image grows past its budget.
#
# What makes up the image: Ubuntu 26.04 LTS with the Node binary, LibreOffice core + Writer + Calc + Impress
# headless (`-nogui`, no Java, no Base, no Math, no help, no extra languages, no GUI plugins, no Python) and
# its libraries (ICU, graphics), and four font families: Liberation (metric-compatible with Arial, Times New
# Roman and Courier New), Carlito and Caladea (with Calibri and Cambria) and DejaVu as the broad fallback.
# The base is Ubuntu 26.04 LTS, not Debian trixie: the libraries that read every document (libxml2, expat) carry
# security fixes there that trixie does not ship, and Trivy has advisory data for it (Debian testing has none, so a
# scan of it would pass blind). Node comes from the pinned Node image (one static binary that
# needs only glibc and libstdc++), so the Node version stays the one every other service runs.
FROM node:22.24.0-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298 AS node

# raptor2 parses the RDF metadata of every ODF file (META-INF/manifest.rdf), and librdf is linked into soffice
# itself, so it cannot be left out. No Ubuntu or Debian release fixes CVE-2025-71436 yet: this stage rebuilds the
# distribution's own source package with the upstream fix (patches/raptor2-CVE-2025-71436.patch) as version +beeflow1, which
# scripts/check-release-container.sh verifies on the released image.
FROM ubuntu:26.04@sha256:a8417def3fc37c2d8cf513fe69ef871d415a45a27847779fae461c5047710edd AS raptor2
ARG OS_PATCH_DATE=""
COPY patches/raptor2-CVE-2025-71436.patch /tmp/raptor2.patch
RUN set -eux; echo "os patch ${OS_PATCH_DATE}"; \
    sed -i 's/^Types: deb$/Types: deb deb-src/' /etc/apt/sources.list.d/ubuntu.sources; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get build-dep -y raptor2; \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends dpkg-dev devscripts; \
    mkdir /build; cd /build; apt-get source raptor2; cd raptor2-*/; \
    patch -p1 --fuzz=0 < /tmp/raptor2.patch; \
    grep -q 'i < language_len' src/raptor_term.c; \
    DEBFULLNAME="Bee Flow" DEBEMAIL=build@invalid dch --local +beeflow "CVE-2025-71436: bound the language-tag copy (upstream 361a803)."; \
    DEB_BUILD_OPTIONS="nocheck nodoc" dpkg-buildpackage -b -uc -us; \
    mkdir /out; cp /build/libraptor2-0_*+beeflow1_*.deb /out/

FROM ubuntu:26.04@sha256:a8417def3fc37c2d8cf513fe69ef871d415a45a27847779fae461c5047710edd

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=raptor2 /out/ /tmp/raptor2/

# OS_PATCH_DATE (YYYY-MM-DD) is the cache key of the OS upgrade: the pinned base digest and these instructions
# never change, so without it a cached layer would keep serving packages with fixed CVEs. CI passes the build
# date. One layer: install, then drop what a headless converter never reads (docs, man pages, message
# catalogues, apt lists), so none of it is ever stored. Only the node binary is copied in: no npm, npx, corepack
# or yarn, since nothing installs packages after this.
ARG OS_PATCH_DATE=""
RUN echo "os patch ${OS_PATCH_DATE}" \
    && apt-get update \
    && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends \
        libreoffice-core-nogui libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui \
        fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea fonts-dejavu-core \
    && dpkg -i /tmp/raptor2/libraptor2-0_*.deb && apt-mark hold libraptor2-0 && rm -rf /tmp/raptor2 \
    && dpkg-query -W -f='${Version}' libraptor2-0 | grep -q '+beeflow1$' \
    && userdel -r ubuntu \
    && groupadd -g 1000 node && useradd -u 1000 -g node -m -s /usr/sbin/nologin node \
    && node --version \
    && installed="$(dpkg-query -W -f='${db:Status-Abbrev} ${Package}\n' | awk '$1 == "ii" { print $2 }')" \
    && if echo "$installed" | grep -E '^(default-jre|openjdk-|libreoffice-(base$|base-nogui|base-drivers|sdbc-|report-builder|math|gtk|qt|kf|help-|l10n-|java))'; then \
         echo "a package the converter must not carry was pulled in (above)"; exit 1; \
       fi \
    && echo "python packages pulled in by dependencies (none expected):" && (echo "$installed" | grep -E '^python3' || echo "  none") \
    && fc-cache -f \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* /var/cache/apt/* /var/log/apt /var/log/dpkg.log \
        /usr/share/doc/* /usr/share/man/* /usr/share/info/* /usr/share/locale/* /usr/share/lintian \
    # Node is the only service. Drop Ubuntu's unused Pebble supervisor and its bundled Go runtime.
    && rm -f /usr/bin/pebble /usr/bin/mount /usr/bin/umount /usr/bin/nsenter /usr/bin/infocmp \
    && find /usr -type f -path '*/Archive/Tar*' -delete \
    && find /usr -xdev -type f \( -perm -4000 -o -perm -2000 \) -exec chmod a-s {} +

WORKDIR /opt/office-render

# The wrapper belongs to root and is read-only for the runtime user.
COPY --chmod=a+rX,go-w package.json ./
COPY --chmod=a+rX,go-w src ./src

# The profile template every conversion copies: initialised once here, with macros, active content, link
# updates and external references switched off (src/profile.mjs). Made as the runtime user, so it is the same
# profile a conversion would make, then left read-only.
RUN mkdir -p /opt/office-render/profile && chown node:node /opt/office-render/profile
USER node
RUN node src/profile.mjs /opt/office-render/profile && chmod -R a+rX,go-w /opt/office-render/profile

ENV NODE_ENV=production \
    OFFICE_RENDER_SOFFICE=/usr/bin/soffice \
    OFFICE_RENDER_PROFILE_TEMPLATE=/opt/office-render/profile \
    OFFICE_RENDER_WORK_DIR=/tmp

EXPOSE 8400

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e 'fetch("http://127.0.0.1:8400/health",{signal:AbortSignal.timeout(4000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))'

CMD ["node", "src/main.mjs"]

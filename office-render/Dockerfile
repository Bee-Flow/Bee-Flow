# Bee Flow document converter: Word, Excel and PowerPoint files to PDF with LibreOffice.
#
# At rest only the small Node wrapper runs (src/main.mjs, no npm dependencies). Every conversion starts one
# office process with a fresh copy of the baked profile and ends it when the PDF is written; nothing of
# LibreOffice stays resident. Built by CI only (build-push-ghcr.yml), which also fails the build when the
# compressed image grows past its budget.
#
# What makes up the image: the Node base (~75 MB compressed), LibreOffice core + Writer + Calc + Impress
# headless (`-nogui`, no Java, no Base, no Math, no help, no extra languages, no GUI plugins, no Python) and
# its libraries (ICU, graphics), and four font families: Liberation (metric-compatible with Arial, Times New
# Roman and Courier New), Carlito and Caladea (with Calibri and Cambria) and DejaVu as the broad fallback.
FROM node:22.23.5-trixie-slim@sha256:68c76cfad89921b927eae28ba21407475e29d0ce450afcdbe70c1532db042b64

# OS_PATCH_DATE (YYYY-MM-DD) is the cache key of the OS upgrade: the pinned base digest and these instructions
# never change, so without it a cached layer would keep serving packages with fixed CVEs. CI passes the build
# date. One layer: install, then drop what a headless converter never reads (docs, man pages, message
# catalogues, apt lists), so none of it is ever stored. npm, npx, corepack and yarn go too: nothing installs
# packages after this, and their bundled dependencies carry advisories of their own.
ARG OS_PATCH_DATE=""
RUN echo "os patch ${OS_PATCH_DATE}" \
    && apt-get update \
    && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends \
        libreoffice-core-nogui libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui \
        fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea fonts-dejavu-core \
    && installed="$(dpkg-query -W -f='${db:Status-Abbrev} ${Package}\n' | awk '$1 == "ii" { print $2 }')" \
    && if echo "$installed" | grep -E '^(default-jre|openjdk-|libreoffice-(base$|base-nogui|base-drivers|sdbc-|report-builder|math|gtk|qt|kf|help-|l10n-|java))'; then \
         echo "a package the converter must not carry was pulled in (above)"; exit 1; \
       fi \
    && echo "python packages pulled in by dependencies (none expected):" && (echo "$installed" | grep -E '^python3' || echo "  none") \
    && fc-cache -f \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* /var/cache/apt/* /var/log/apt /var/log/dpkg.log \
        /usr/share/doc/* /usr/share/man/* /usr/share/info/* /usr/share/locale/* /usr/share/lintian \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
        /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg \
    && rm -f /usr/bin/mount /usr/bin/umount /usr/bin/nsenter /usr/bin/infocmp \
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

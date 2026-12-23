FROM python:3.12-slim@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14

WORKDIR /app

# System deps. build-essential is for the pip installs and the model export
# below only; it is purged again before `COPY . .`. The upgrade pulls in the
# Debian security updates published after the pinned base digest (openssl,
# pcre2, ...): the release container gate fails on any fixable HIGH/CRITICAL.
# This early upgrade is cached; the dated one in the hardening step below
# (OS_PATCH_DATE) is what keeps the release image current.
RUN apt-get update && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends build-essential \
    && rm -rf /var/lib/apt/lists/*

# The base image ships pip 25.0.1 (carries CVEs); upgrade it before any install.
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --upgrade pip==26.2.2

# PyTorch CPU (lightweight — GLiNER PII NER + the fp32 PyTorch fallback path)
# Pinned like gliner in requirements.txt: the eval baselines record the torch
# version, and an unpinned install moved it underneath them. The +cpu local
# version exists only on the PyTorch index, and torch and its dependencies come
# from that index ONLY (--index-url, like classify-service), so no package on
# this line resolves from PyPI.
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install torch==2.15.0+cpu --index-url https://download.pytorch.org/whl/cpu

COPY requirements.txt .
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install -r requirements.txt

# The Hugging Face cache lives outside any home directory: the build-time
# export fills it, and the runtime user (who has no home) reads and, for a
# model that is not baked, writes it.
ENV HF_HOME=/cache/huggingface

# Runtime user: uid 1000, no home directory. The baked graphs under /opt are
# read-only to it; the cache is the only path it owns.
# Created HERE, while /cache is still empty, so the RUNs that fill the cache
# can hand it over in the same layer that writes it. A `chown -R /cache` in a
# later RUN copies every file it touches into a new layer: after `COPY . .`
# that was a second copy of the downloaded model (~1 GB) on every code change.
RUN useradd --uid 1000 --user-group --no-create-home --shell /usr/sbin/nologin app \
    && mkdir -p /cache/huggingface \
    && chown -R app:app /cache

# Pre-download the PII model and export the fp32 ONNX graph at build time.
# The service prefers the ONNX graph at /opt/gliner-onnx for ONNX-runtime CPU
# speed at FULL fp32 recall. We deliberately do NOT INT8-quantize — that
# collapsed person-name recall (BFSF-269); see scripts/export_onnx.py.
#
# GUARD_PII_MODEL is a build-arg so the baked ONNX and the runtime config
# reference the SAME model id. We also set it as an ENV so the runtime
# default matches what was baked — keep any deploy-time GUARD_PII_MODEL
# override in sync with this value, otherwise the runtime prefers the
# baked graph and the override is silently ignored (BFSF-269).
ARG GUARD_PII_MODEL=E3-JSI/gliner-multi-pii-domains-v1
ENV GUARD_PII_MODEL=${GUARD_PII_MODEL}
COPY scripts/export_onnx.py /tmp/export_onnx.py
# The export runs as root (it writes /opt) and downloads into the cache as
# root; the chown is in this RUN so the cache lands in ONE layer, owned by app.
RUN python /tmp/export_onnx.py && rm /tmp/export_onnx.py \
    && chown -R app:app /cache

# OPTIONAL: the AI-disclosure sentence encoder. EMPTY BY DEFAULT — the default
# image downloads nothing here and is byte-identical to what it was. Set the
# build arg to bake it (~470MB) and /disclosure starts answering; leave it and
# /disclosure answers "no opinion", which is what the Node side expects and
# what keeps the Art. 50 keyword rule the offline answer it has always been.
#   --build-arg GUARD_DISCLOSURE_MODEL=sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2
# ARG only, NOT ENV: an empty ENV GUARD_DISCLOSURE_MODEL would shadow the
# pydantic-settings default at runtime with "", and a build arg is already
# visible as an env var to the RUN below.
ARG GUARD_DISCLOSURE_MODEL=
COPY scripts/export_disclosure_encoder.py /tmp/export_disclosure_encoder.py
# Only the files this download added are handed over: a blanket chown -R
# would copy the GLiNER cache from the layer above into this one as well.
RUN if [ -n "$GUARD_DISCLOSURE_MODEL" ]; then \
        python /tmp/export_disclosure_encoder.py \
        && find /cache \( ! -user app -o ! -group app \) -exec chown -h app:app {} +; \
    else \
        echo "[build] GUARD_DISCLOSURE_MODEL unset — no disclosure encoder baked"; \
    fi; \
    rm /tmp/export_disclosure_encoder.py

# Nothing at runtime compiles. Left in, the toolchain put linux-libc-dev (55
# kernel-header advisories) and the full perl into the release image.
# Then the hardening server/Dockerfile does, for the Debian advisories without
# a trixie fix: remove the CLIs they are reached through and every SUID/SGID
# bit. The reviews in .github/security/container-exceptions.json rely on
# this, and scripts/check-release-container.sh asserts it on the exact
# release digest.
# pip goes too: nothing installs at runtime, and pip vendors its own msgpack,
# urllib3 and setuptools (listed in pip/_vendor/bom.cdx.json), whose advisories
# trail every pip release.
# libgomp1 (OpenMP) arrives with gcc but is a runtime library; marked manual so
# the auto-remove keeps it. The release runtime check imports torch and
# onnxruntime, so a library this purge took along fails CI, not a customer.
# OS_PATCH_DATE (YYYY-MM-DD) is the cache key of the OS upgrade: the pinned
# base digest and the instructions never change, so without it a cached layer
# keeps serving packages with fixed CVEs. CI passes the build date, so this
# layer (and only the cheap ones after it, not the model export above) is
# rebuilt once a day. The upgrade runs BEFORE the hardening, which must see
# the final packages (an upgraded util-linux would bring mount back).
# torch pulls in setuptools 78.1.0 on Python 3.12, which carries its own CVE
# plus vendored copies of wheel 0.45.1 and jaraco.context 5.3.0 that have
# theirs. 84.0.0 (the version classify-service ships) vendors the fixed ones.
# It is installed here, the last moment pip exists, so the model export above
# keeps its cache.
ARG OS_PATCH_DATE=""
RUN echo "os patch ${OS_PATCH_DATE}" && apt-get update && apt-get upgrade -y \
    && apt-mark manual libgomp1 \
    && apt-get purge -y --auto-remove build-essential \
    && rm -rf /var/lib/apt/lists/* \
    && rm -f /usr/bin/mount /usr/bin/umount /usr/bin/nsenter /usr/bin/infocmp \
    && find /usr -type f -path '*/Archive/Tar*' -delete \
    && find /usr -xdev -type f \( -perm -4000 -o -perm -2000 \) -exec chmod a-s {} + \
    && python -m pip install --no-cache-dir setuptools==84.0.0 \
    && python -m pip uninstall -y pip

# Guard has no database. Debian's liblastlog2 still needs libsqlite3.
# Drop its CLI consumer and CPython's SQLite extension after model export
# so the inference runtime cannot open SQLite files or use FTS5.
RUN rm -f /usr/bin/lslogins \
    && rm /usr/local/lib/python3.12/lib-dynload/_sqlite3*.so

# The model uses Python tokenizers and UTF-8. Drop the unused glibc
# converters affected by GLIBC-SA-2026-0036 after the final OS upgrade.
# GLiNER 0.2.30 needs Transformers <5.23. The separate serving tool fixed
# in 5.25 is unused by Guard. Remove the launcher and its full CLI package.
RUN rm -f /usr/lib/*/gconv/CP1255.so /usr/lib/*/gconv/CP1258.so \
    && rm /usr/local/bin/transformers \
    && rm -r /usr/local/lib/python3.12/site-packages/transformers/cli

COPY . .

# Image identity, surfaced in the engine fingerprint that callers key their
# scan caches on. CI passes the git sha; a local build leaves it "dev".
# Declared AFTER `COPY . .` on purpose: a per-commit value above the model
# export would invalidate that layer (and re-download the model) every build.
ARG GUARD_BUILD_ID=dev
# Doubled prefix on purpose: Settings reads every field with env_prefix
# "GUARD_", so the field guard_build_id comes from GUARD_GUARD_BUILD_ID.
ENV GUARD_GUARD_BUILD_ID=${GUARD_BUILD_ID}

USER app

# onnxruntime runs with its usage telemetry off; app/cpu.py sets the same
# switch in the process. Declared after the model layers so they stay cached.
ENV ORT_DISABLE_TELEMETRY=1
ENV PYTHONUNBUFFERED=1

EXPOSE 8100

HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8100/health')" || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8100"]

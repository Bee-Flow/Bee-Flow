---
title: Docker Compose
---

# Docker Compose

The fastest way to self-host Bee Flow on a single host. Production-ready for small/mid orgs.

## Easy install (recommended) {#easy-install}

Pulls prebuilt **public** images from `ghcr.io/bee-flow` — no registry login, no source build.

**Prerequisites:** a Linux/macOS host with Docker and the Docker Compose plugin.

1. Get the three install files (from a release bundle, or copied out of the repo):
   - `selfhost.sh`
   - `docker-compose.from-registry.yml`
   - `.env.selfhost.example`
2. Run the installer:

   ```bash
   ./selfhost.sh
   ```

   It checks Docker, generates fresh secrets into `.env`, pulls the images, starts the **core** stack,
   waits for the server to report healthy, and prints your URL and the generated `admin` password.

   :::note Writing `.env` by hand
   `BROWSER_WS_PATH` is required: the compose file refuses every command without it
   (`openssl rand -hex 24`). `selfhost.sh` adds it to an existing `.env` that lacks it, on install,
   `--upgrade`, `--stop`, `--down` and `--logs`. `INIT_ADMIN_PASSWORD` must pass the administrator
   password policy: a short, common or template value (`CHANGE_ME`) stops the server at first boot
   with a log line, and the first-run setup page stays closed while the variable is set.
   :::

3. Open **http://localhost:5176**, sign in as `admin` with the printed password, and change it.

Add optional sidecars by passing profiles:

```bash
PROFILES="core guard" ./selfhost.sh   # adds the PII guard
```

To run models on your own hardware instead of a cloud API, add the `local-llm`
profile — it starts an Ollama container alongside the stack:

```bash
PROFILES="core local-llm" ./selfhost.sh
```

Then set `OLLAMA_URL=http://ollama:11434` in `.env`, restart, and download a model
from **Admin → AI configuration → Providers** (the Local group). Full guide:
[Local models](../admin/local-models.md).

The `office` profile starts the document converter: previews of Word, Excel and PowerPoint
files beside the chat, as the file really looks (LibreOffice without a screen, turning each file
into a PDF). A new install gets it by default (`PROFILES="core office"`); an install from before
keeps the profiles it saved, so add it yourself:

```bash
PROFILES="core office" ./selfhost.sh   # plus any profiles you already run, e.g. "core guard office"
```

At rest it is one small process (about 60 MB); an office process starts for each file and is
gone when the PDF is made. It sits on a network of its own with the server, with no way out, a
read-only file system and no privileges. Without it, a preview says that this server has no
document converter and the file can still be downloaded. Its settings are under
[Office previews](env.md#office-previews-the-document-converter).

The `analytics` profile starts Umami for the product website's visitor statistics. In the
default cookieless mode visits are counted without cookies, and the session hash uses a daily
salt (`SALT_ROTATION=day`), so a visitor cannot be followed across days.

This runs in `DEPLOYMENT_MODE=self-hosted`: no billing, and paid features unlock when you activate a
server-wide licence key (see [Activate a licence](#activate-a-licence)).

### What the core profile starts

| Service | Image | Address |
|---|---|---|
| Bee Flow server (API) | `ghcr.io/bee-flow/server` | `localhost:3001` |
| Web UI (`agent-hub`) | `ghcr.io/bee-flow/agent-hub` | `localhost:5176` |
| PostgreSQL + pgvector | `pgvector/pgvector:pg15` | internal |
| Object storage (RustFS) | `rustfs/rustfs` | internal |

Health check once it's up:

```bash
curl http://127.0.0.1:3001/api/health   # {"status":"ok",...}
```

## Three databases, not one {#three-databases-not-one}

The stack uses **three** Postgres databases on the same instance:

| Database | What it stores | Env var |
|---|---|---|
| `beeflow_core` | Users, agents, conversations, KBs, audit log, settings — the bulk of state | `CORE_DATABASE_URL` |
| `beeflow_tasks` | Project / reminder / aiTasks rows for the productivity layer | `DATABASE_URL` |
| `monitoring_db` | Long-tail metrics | `MONITORING_DATABASE_URL` |

`docker/init-db.sh` (bind-mounted into the Postgres container, and materialised by `selfhost.sh` if
missing) creates the two auxiliary databases and enables the `pgvector` extension on first start.

## Activate a licence (unlock paid features) {#activate-a-licence}

Self-hosted installs run on the free **community** tier by default — **no licence key is required**, and
community is a fully usable floor (chat, knowledge bases, skills, the automation builder, multi-user, the
Nextcloud connector). You only need a licence to unlock premium features (sharing automations, voice,
meeting notes, guardrails, and more; see [Tiers](../licensing/tiers.md)).

To unlock enterprise features for the whole install, sign in as a super-admin → **Admin → Licence & features → Server licence** →
paste your **server-wide** licence key (a JWT issued by Bee Flow, or an admin-issued blob). Pricing and
keys are at [beeflow.nl](https://beeflow.nl); see [Applying a licence key](../licensing/apply.md). A
JWT is verified against Bee Flow's licence public keys, which are built into the server image: there
is nothing to set for it ([details](../licensing/apply.md#public-key)).

## Connect your Nextcloud {#connect-nextcloud}

You do **not** need to set any Nextcloud env vars on the server. Instead, choose your self-hosted
server in the Bee Flow connector (the Nextcloud ExApp):

1. Install the Bee Flow connector on your Nextcloud (App Store, or `occ app_api:app:register bee_flow …`
   — see [Getting started → Nextcloud](../getting-started/nextcloud.md)).
2. As a Nextcloud administrator, open **Bee Flow** from the top bar. A new install shows the setup
   page: the connector has no Bee Flow server until you choose one. (On an install that is already
   connected, use the [setup page](../connector/setup-picker.md#where-the-setup-page-is) or
   **Settings → Administration → AI → Bee Flow**.)
3. Choose **Self-hosted server** and enter your server's base URL
   (e.g. `https://bee-flow.your-domain.com`, or `http://<host>:5176` on a LAN).

   :::caution The API port is loopback-only by default
   The connector runs on your **Nextcloud** host, so it reaches Bee Flow across the network. Since
   the API container publishes port `3001` on `127.0.0.1` only, `http://<host>:3001` is not
   reachable from another machine. Use the frontend URL (`http://<host>:5176`, or whatever you put
   in front of it) — nginx proxies `/auth` and `/api` to the backend. If you specifically need the
   API port exposed, set `SERVER_BIND_HOST=0.0.0.0` in `.env` and restart the stack.
   :::
   :::caution Embedded sign-in needs HTTPS on Nextcloud
   Signing in to Bee Flow from inside Nextcloud uses the browser's Web Crypto API, which browsers
   only offer on secure (HTTPS) pages. On a Nextcloud served over plain HTTP the embedded sign-in
   fails; put Nextcloud behind TLS.
   :::
4. Generate a pairing code in Bee Flow (**Admin → Nextcloud → Pair a new Nextcloud**) and
   enter it on the same page. A self-hosted server links a Nextcloud by pairing code by default: it
   does not create an organisation for a Nextcloud it does not know.
5. Press **Connect**. The connector first asks your server for `/api/health`; when it does not
   answer, nothing is saved and nothing is sent. Then it connects, and the page reports the outcome.

The same route, with what the host needs and what stays yours to look after, is in
[Bee Flow on your own server next to Nextcloud](../connector/own-server.md). A Nextcloud that has
only a private address needs one server setting:
[Nextcloud is not reachable from the internet](../connector/troubleshooting.md#not-reachable).

The connector has no default server: a Nextcloud talks to your server only because an administrator
chose it, and to nothing before that. To fix the choice at install time, give the install-time value
`BEEFLOW_API_BASE_URL=<your server URL>`; it then cannot be changed from inside Nextcloud. A later
switch to another server that does not connect goes back to the previous one. If your server's
certificate comes from your own certificate authority, see `BEEFLOW_SERVER_CA_CERT` in
[Connector → Architecture](../connector/architecture.md#connector-environment-variables).

## Manual / advanced installs {#manual}

- **Build from source:** clone the repo and use `docker-compose.yml` (it builds the server, web UI,
  guard and browser images from your checkout) instead of the registry compose file.

## Reverse proxy + TLS

To expose the install on a public hostname, terminate TLS in a reverse proxy. Once a proxy is in
front, set `CLIENT_BIND_HOST=127.0.0.1` in `.env` so the UI port is published on loopback only:
Docker publishes ports ahead of ufw/firewalld, so a firewall rule alone does not close it.

Running one stack for the internet and another for data that must never be reachable from it, on
the same machine? See [Several stacks on one machine](multi-stack.md).

:::tip Easy install topology
With the [easy install](#easy-install), the `agent-hub` container already serves the SPA **and**
proxies `/api`, `/auth`, `/agents`, `/ai` to the server internally. So you only need to reverse-proxy
your domain to the **agent-hub** container (`localhost:5176`) — no per-path rules required:

```caddyfile
bee-flow.example.com {
    reverse_proxy 127.0.0.1:5176
}
```

The per-path examples below are for the manual/source topology where you serve a static frontend
separately and talk to the server on `localhost:3001` directly.
:::

### Key exchange and certificates

Two settings on the proxy decide how long recorded traffic stays closed:

- **Hybrid post-quantum key exchange.** Offer `X25519MLKEM768` and `SecP384r1MLKEM1024` first, then
  the classical groups. A browser or app that knows them uses one; anything older falls back to
  `X25519` or `P-384`. Bee Flow's own outbound connections offer the same list (`TLS_GROUPS`, see
  [Environment variables](env.md#outbound-tls-key-exchange)).
- **A P-384 or RSA-3072 certificate.** P-256 and RSA-2048 are below the level the rest of Bee
  Flow's encryption is set at. Let's Encrypt issues P-384 certificates from a P-384 chain when you
  ask for that key type.

The proxy needs a TLS library that knows the hybrid groups: OpenSSL 3.5 or newer for nginx, and
Go 1.24 or newer for Caddy (2.10+) and Traefik, which offer `X25519MLKEM768` by default. The
examples below set both. The ISO 27001 check *TLS on public endpoints* (Compliance → Evidence
connectors) warns about an endpoint without a hybrid group, and about a P-256 certificate in its
chain.

Check what your proxy negotiates, from any machine with OpenSSL 3.5 or newer:

```bash
# Offers only the hybrid group, so the handshake fails when the proxy does not support it.
openssl s_client -connect beeflow.example.com:443 -servername beeflow.example.com \
    -groups X25519MLKEM768 -brief </dev/null 2>&1 | grep -E 'group|Peer certificate|Verification'
# Expect "Negotiated TLS1.3 group: X25519MLKEM768". Repeat with -groups SecP384r1MLKEM1024.

# The certificate's key: expect "NIST CURVE: P-384", or "Public-Key: (3072 bit)" or more for RSA.
openssl s_client -connect beeflow.example.com:443 -servername beeflow.example.com </dev/null 2>/dev/null \
    | openssl x509 -noout -text | grep -E 'Public Key Algorithm|Public-Key|NIST CURVE'
```

### Caddy (simplest)

```caddyfile
{
    # A P-384 certificate from the ACME issuer (Let's Encrypt).
    key_type p384
}

beeflow.example.com {
    # Caddy 2.10+ offers X25519MLKEM768 by default: leave `curves` unset, or the default list is replaced.
    handle /api/* { reverse_proxy 127.0.0.1:3001 }
    handle /auth/* { reverse_proxy 127.0.0.1:3001 }
    handle /webhook/* { reverse_proxy 127.0.0.1:3001 }
    handle { root * /var/www/beeflow-frontend; file_server; try_files {path} /index.html }
}
```

### Nginx

```nginx
server {
    listen 443 ssl http2;
    server_name beeflow.example.com;
    # A P-384 certificate: certbot certonly --key-type ecdsa --elliptic-curve secp384r1 -d beeflow.example.com
    ssl_protocols TLSv1.2 TLSv1.3;
    # Hybrid post-quantum groups first (nginx built against OpenSSL 3.5 or newer).
    ssl_ecdh_curve X25519MLKEM768:SecP384r1MLKEM1024:X25519:secp384r1;
    ssl_certificate /etc/letsencrypt/live/.../fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/.../privkey.pem;

    root /var/www/beeflow-frontend;
    index index.html;

    location / { try_files $uri /index.html; }

    location /api/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_buffering off;          # SSE
        proxy_read_timeout 600s;
    }
    location /auth/   { proxy_pass http://127.0.0.1:3001; }
    location /webhook/{ proxy_pass http://127.0.0.1:3001; }
}
```

The `proxy_buffering off` + `proxy_read_timeout` lines are required for chat streaming to work.

### Traefik (Docker Compose labels)

```yaml
services:
  beeflow-server:
    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.beeflow.rule=Host(`beeflow.example.com`) && (PathPrefix(`/api`) || PathPrefix(`/auth`) || PathPrefix(`/webhook`))"
      - "traefik.http.routers.beeflow.tls.certresolver=letsencrypt"
      - "traefik.http.services.beeflow.loadbalancer.server.port=3001"
      - "traefik.http.services.beeflow.loadbalancer.server.scheme=http"
```

In Traefik's static configuration, ask the resolver for a P-384 key:
`--certificatesresolvers.letsencrypt.acme.keytype=EC384`. Traefik built with Go 1.24 or newer offers
`X25519MLKEM768` by default; if you set `curvePreferences` in a TLS option, put `X25519MLKEM768`
first in that list, or the hybrid group is no longer offered.

## Serving the frontend (manual topology only)

The [easy install](#easy-install) already serves the web UI from the `agent-hub` container — you do not
need to build it yourself. Build a standalone static bundle only if you want to host the frontend
elsewhere (CDN, separate static host):

```bash
# from the agent-hub/ directory of the source repo
npm install
VITE_API_URL=https://bee-flow.example.com npm run build   # outputs dist/
```

Then serve `dist/` from any static host and point it at your server URL.

## Licence and Nextcloud

- **Unlock paid features:** see [Activate a licence](#activate-a-licence) above.
- **Connect a Nextcloud:** see [Connect your Nextcloud](#connect-nextcloud) above — done from the
  Nextcloud admin UI, no server env vars required.

## Backups

Everything durable lives in Postgres. Back up daily with `pg_dump`:

```bash
# back up each database (beeflow_core holds the bulk of state)
docker exec -t beeflow-postgres \
  pg_dump -U beeflow -d beeflow_core -Fc > /backups/beeflow_core-$(date +%F).dump
```

Restore:

```bash
cat beeflow_core-YYYY-MM-DD.dump | docker exec -i beeflow-postgres \
  pg_restore -U beeflow -d beeflow_core --clean --if-exists
```

The `beeflow-data` volume holds short-lived state only — losing it is recoverable from Postgres on restart.

## Encryption at rest

What the application seals itself, under which key, and whether the server can read it.
The level is set per organisation under Admin, Security, Encryption.

- **Managed.** The server holds the organisation key, so it can read everything below
  except what is not encrypted at all. An administrator can reset a password without
  anyone losing data.
- **Zero-knowledge.** Content is sealed under keys that only the members can unwrap
  (AES-256-GCM, Argon2id, OPAQUE). A database dump on its own cannot read it. Where the
  work has to happen without a signed-in member (automations, Studio apps, meeting
  transcription, Cowork), an owner can switch on **automations allowed** for that
  content. That is escrow: the server then keeps a key for that scope and can read it.

| Where | What | Under which key | Server can read it (Zero-knowledge) |
|-------|------|-----------------|-------------------------------------|
| Chats | Messages, titles and summaries | The conversation, under the person's key | No |
| Documents | The text of documents and their versions | The person or project that owns them | Only where automations are allowed |
| Project content | Notes, files and settings of a project | The project | Only where automations are allowed |
| Studio app data | Rows, files and cached results of an app | The app | Only where automations are allowed |
| Sensitive columns | Columns marked "sensitive" in a Studio table or datatable | The app, person or organisation that owns the table | Only where automations are allowed |
| Files and attachments | Uploads, chat attachments, generated images, long extracted texts | The conversation, under the person's key | No |
| Meeting audio and transcripts | The recording, the transcript and the notes | The organisation | Only where automations are allowed |
| Automation runs | Inputs, outputs and files of every step | The automation | Only where automations are allowed |
| Cowork | Prompts, results, reviews and activity of a run | The person who started the run | Only where automations are allowed |
| Knowledge base | Chunks, search index and embeddings | Not encrypted | Yes, always |

On Managed the last column is "yes" for every row, because the server holds the key.

**Sensitive columns.** A column of type text, rich text, choice or JSON can be marked
"sensitive" in the table editor. Its values are stored sealed, with a separate blind index
so exact filters (equals, is one of, is empty) still work. Sorting, range filters, text
search and totals are not available on such a column. Switching it on or off converts the
existing rows in the background, and the editor shows the progress.

**The knowledge base is searchable, so the server can read it.** Its text, search index
and embeddings are plain, also when a source came from an encrypted meeting. The
organisation setting **Do not index encrypted sources** (default off on Managed, on on
Zero-knowledge) keeps new meeting sources out of knowledge bases. It applies to new
documents only; nothing already in a base is removed.

Other things to know:

- **Secrets the server uses itself.** OAuth tokens, stored API keys and organisation
  vault entries are encrypted with `MASTER_ENCRYPTION_KEY`.
- **Content stored before the level was switched on** stays as it was until you run
  "Encrypt existing data" on the same page.
- **The storage layer is still yours.** The sealed objects need no extra layer, but the
  rest of the bucket or local directory does: use server-side encryption on the bucket,
  or an encrypted volume under the local directory.
- **Backups** carry the same split: sealed rows and objects stay sealed in a `pg_dump`
  and a copy of the files; anything not sealed is plain. Encrypt the backup location.

## Swap Postgres for managed

Bee Flow needs Postgres 15+ with `pgvector` (the bundled image is `pgvector/pgvector:pg15`) if you
want vector KBs. Tested managed providers:

| Provider | Notes |
|----------|-------|
| Neon | ✅ — pgvector built-in. |
| Supabase | ✅ — pgvector built-in. |
| AWS RDS | ✅ — install `pgvector` extension (RDS supports it). |
| Google Cloud SQL | ✅ — install `pgvector` extension. |
| Heroku Postgres | ⚠️ — works for non-vector KBs only (no pgvector). |

The server itself is configured with three connection URLs (`CORE_DATABASE_URL`, `DATABASE_URL`,
`MONITORING_DATABASE_URL`), which the compose file builds from `DB_USER` / `DB_PASSWORD` /
`DB_NAME` and points at the bundled `postgres` service. To use a managed instance: create the
[three databases](#three-databases-not-one) there (with `pgvector` enabled), edit those three URLs
in the compose file (or an override file) to point at it, and remove the `postgres` service.

## Restart and update

```bash
# Restart the server only (the compose service is named `server`;
# the container it runs is `beeflow-server`)
docker compose -f docker-compose.from-registry.yml --profile core restart server

# View server logs (same as ./selfhost.sh --logs)
docker compose -f docker-compose.from-registry.yml logs -f server
```

To move to a new release, don't pull a single service — the stack is released and upgraded as one
unit (set `TAG`, pull, `up -d`, verify). The full procedure, including backups and rollback:
[Upgrades](upgrades.md).

## Memory sizing {#memory-sizing}

Bee Flow sets no memory limit on the server or on PostgreSQL, so a bigger machine simply uses what it has. If you run on a small host, or share it with other workloads, these are the typical figures per service:

| Service | Typical | Peak |
|---|---|---|
| Server | 1 to 2 GB | grows with large uploads and long documents |
| PostgreSQL | 0.3 to 1 GB | grows with cache and concurrent queries |
| Browser sidecar | up to 1 GB | 1 GB (its limit, `BROWSER_MEMORY_LIMIT`) |
| PII guard (`guard` profile) | about 2.5 GB | up to 4 GB on very large documents |
| Classifier (`classify` profile) | 1.7 to 2.2 GB | 3 GB (its limit, `CLASSIFY_MEM`) |
| Document converter (`office` profile) | about 60 MB at rest | 200 to 400 MB more per conversion, two at once by default; 1 GB (its limit, `OFFICE_RENDER_MEM`) |

### Recommended setup for a 16 GB host

Put the limits in a `docker-compose.override.yml` next to the compose file:

```yaml
services:
  server:
    mem_limit: 4g
    environment:
      NODE_OPTIONS: --max-old-space-size=2560
  postgres:
    mem_limit: 1536m
  guard-service:
    environment:
      GUARD_PII_HARD_MAX_CHARS: "300000"
```

and in `.env`:

```bash
GUARD_MEM=5g          # memory limit of the PII guard
MALLOC_ARENA_MAX=2    # fewer glibc memory arenas: less fragmentation in the server, guard and classifier
```

`SERVER_NODE_OPTIONS` in `.env` is an alternative to the `NODE_OPTIONS` line above. Leaving `SERVER_NODE_OPTIONS` or `MALLOC_ARENA_MAX` empty keeps the default behaviour. **On a bigger server you can leave all of this out.**

### Settings for memory use

Each of these has a generous default, and `0` means unlimited (or off).

| Variable | Default | Purpose |
|---|---|---|
| `DLP_TOKENMAP_IDLE_MS` | `7200000` (2 h) | A conversation's Privacy Shield token map is dropped from memory after this long idle. It is reloaded from the database on next use, nothing is lost. `0` = never drop. |
| `DLP_TOKENMAP_MAX_CONVERSATIONS` | `2000` | Most conversations whose token map is held in memory; the least recently used go first. `0` = unlimited. |
| `MEMORY_TELEMETRY_INTERVAL_MS` | `300000` (5 min) | How often the server logs its memory use (rss, heap, external, array buffers, in MB). `0` = off. |
| `TOOL_FILE_MAX_BYTES` | `104857600` (100 MB) | Largest file a tool reads into memory. `0` = unlimited. |
| `KB_WEB_PAGE_MAX_BYTES` | `10485760` (10 MB) | Largest web page a knowledge-base source reads. `0` = unlimited. |
| `KB_SITEMAP_MAX_BYTES` | `52428800` (50 MB) | Largest sitemap a crawl reads. `0` = unlimited. |
| `KB_CLOUD_MAX_FILES` | `2000` | Files one cloud-folder knowledge source reads. A folder with more is read up to this number and nothing is removed. `0` = unlimited. |
| `KB_CLOUD_MAX_FILE_MB` | `50` | Largest file (MB) a cloud-folder knowledge source reads. A bigger file is skipped and logged. `0` = unlimited. |
| `KB_CLOUD_CHANGE_POLL_SECONDS` | `300` | How often a cloud-folder source set to "on change" checks its folder (a cheap change check; the folder is read only when it moved). |

The download limits are also listed under [Environment variables](./env.md#download-size-limits).

## Production hardening checklist

- [ ] `SESSION_SECRET` and `MASTER_ENCRYPTION_KEY` set to fresh random values (`selfhost.sh` does this)
- [ ] First admin password (`INIT_ADMIN_PASSWORD`) changed after first login
- [ ] `BROWSER_WS_PATH` set to a random value (`selfhost.sh` does this)
- [ ] Nextcloud served over HTTPS, so the embedded sign-in works
- [ ] `DB_PASSWORD` / `RUSTFS_SECRET_KEY` set; Postgres and object storage not exposed publicly
- [ ] HTTPS in front of the stack (`COOKIE_SECURE=true` once behind TLS)
- [ ] Daily `pg_dump` running and tested-restored at least once
- [ ] At least one model provider key set (in-app, Admin → AI configuration → Providers)
- [ ] Rate limit at the reverse proxy (e.g. Caddy `request_body max_size 10MB`, Nginx `limit_req_zone`)
- [ ] Audit log shipped off-host (Loki / ELK / Splunk) — see [Reference → Telemetry](../reference/telemetry.md)

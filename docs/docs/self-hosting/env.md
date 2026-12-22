---
title: Environment variables
---

# Environment variables

Platform administrators can open **Admin → Server → Server settings**.
Use **General** for everyday choices and **Advanced** to find individual
settings by topic, purpose or variable name. The
[server settings reference](./server-settings.md) lists the defaults, allowed
ranges and which changes require a restart. A saved dashboard value wins over
the environment. Reset it to use the deployment value again.

This page covers server deployment and the most common environment variables.

The annotated example files in the repository list the variables an operator
normally sets, each with its rationale:

- [`.env.selfhost.example`](https://github.com/Bee-Flow/Bee-Flow/blob/main/.env.selfhost.example) — what `./selfhost.sh` copies to `.env` for a self-hosted server.
- [`.env.example`](https://github.com/Bee-Flow/Bee-Flow/blob/main/.env.example) — repository root; what the Compose stack and a dev checkout read.
- [`server/.env.example`](https://github.com/Bee-Flow/Bee-Flow/blob/main/server/.env.example) — the server's own template.

Search **Server settings** by variable name to find an editable setting or a
name used elsewhere. The index is built from source, Compose files and the
published examples. It includes supporting services, scripts, desktop and
mobile clients and the optional security module. It does not inspect your local environment for private keys or list which names you
set. From a checkout, run `node scripts/env-inventory.mjs --list` to locate
server references in source. Dynamically assembled names can escape a static
scan.

See [Switches that relax a safety default](#switches-that-relax-a-safety-default)
for settings to review before deployment.

:::warning No silent fallbacks for secrets
The server **refuses to boot** when a required secret is missing or too weak.
That is intentional: a silent fallback to a predictable default is how secrets
get effectively published.
:::

## Required secrets (fail-closed boot)

| Variable | Default | Purpose |
|----------|---------|---------|
| **`SESSION_SECRET`** | — (boot fails) | Signs the session cookie and derives keys for feature-scoped vaults. Must be a random value of at least 32 characters; anything shorter throws at start-up. Generate: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. Rotating invalidates existing sessions. |
| **`MASTER_ENCRYPTION_KEY`** | — (boot fails) | Keys everything encrypted at rest (OAuth tokens, stored API keys). Must be random, at least 32 characters. Generate: `openssl rand -hex 32`. Rotating breaks decryption of already-stored tokens — re-link integrations after rotation. |
| `BEEFLOW_DEFAULT_ENCRYPTION_TIER` | `managed` | The content-encryption tier a **new** organisation starts on: `managed`, `off` (also `none`) or `zk`. `managed` is on every plan and needs `MASTER_ENCRYPTION_KEY`; `zk` needs a plan or licence that includes encryption. When the tier is not available, the organisation starts on off. Organisations that already exist keep their tier; an admin changes it under Admin → Security → Encryption. |
| **`BROWSER_WS_PATH`** | — (compose refuses to start) | Private path of the headless-browser sidecar (`ws://browser:9222/<path>`). The sidecar has no other authentication, so treat it as a secret: `openssl rand -hex 24`. `selfhost.sh` generates it, also for an existing `.env`. |
| **`WEBPAGE_PREVIEW_TOKEN_SECRET`** | auto-generated in dev only | HMAC key for the short-lived (4h) preview-iframe bearer tokens. In production you **must** set it explicitly. |

## Database

| Variable | Default | Purpose |
|----------|---------|---------|
| **`CORE_DATABASE_URL`** | `postgresql://beeflow:beeflow@localhost:5432/beeflow_core` | Connection string for the primary (`beeflow_core`) database — the server's runtime pool. |
| **`DATABASE_URL`** | `postgresql://beeflow:beeflow@localhost:5432/beeflow_tasks` | Connection string for the productivity-tasks database. |
| `DB_MAX_CONNECTIONS` | `100` | Connection budget for this installation, before the 20% reserve. Use at most the value of `SHOW max_connections` on PostgreSQL. Lower it if other applications share the server. This setting does not reconfigure PostgreSQL. |
| `DB_POOL_PROCESSES` | `1` | Peak number of processes with a Bee Flow pool, including extra replicas during rollouts. Set the same positive integer on all replicas. |
| `DB_POOL_MAX` | `40` | Per-process cap for the core pool. A query holds a connection only while it runs. The deployment budget can lower this cap. |
| `CONFIG_CACHE_MAX` | `5000` | Most settings a server process keeps in memory (each for 60 seconds) in front of the `config` table. Above it the expired and then the oldest entries are dropped; a dropped entry costs one extra read. At least `100`. |
| `MONITORING_DATABASE_URL` | derived by Compose | Monitoring database. The Compose files build all three from `DB_USER` / `DB_PASSWORD` / `DB_NAME` — see [Docker Compose → Three databases](docker-compose.md#three-databases-not-one). |

The Compose stack also creates `beeflow_tasks` and `monitoring_db` on the same
Postgres instance. Bee Flow reserves at least 20% of the declared connections for
administration, dedicated configuration listeners and bursts. If the listeners
(one per process unless `CONFIG_INVALIDATION_LISTENER=0`) and one administration
slot need more, it reserves that larger number. Each process gets an equal
share of the remaining connections, rounded down. Check that the reserve also
fits your maintenance clients and PostgreSQL's reserved slots. Reduce the caps
or the declared budget to leave more room if needed.

With four processes and 100 connections the limit is 20 per process. If App Studio
uses the core pool, all 20 go there. A second pool shares that limit in proportion
to the configured caps (40 and 20 give 13 core and 7 Studio connections). This
conservative rule also covers database aliases that point to the same server.
Each enabled pool needs at least one slot. Invalid deployment counts or a budget
too small for the pools prevent startup. The server reads these settings at startup.

## HTTP listener and public URLs

| Variable | Default | Purpose |
|----------|---------|---------|
| `SERVER_PORT` | `3001` | HTTP port the server listens on (`PORT` is honoured as a fallback). |
| `SERVER_BIND_HOST` | `127.0.0.1` | Interface that publishes `SERVER_PORT`. Loopback on purpose: the API is meant to be reached through the agent-hub nginx, where the rate limits and security headers live. Set to `0.0.0.0` only when something off-machine must talk to the API port itself. |
| `CLIENT_BIND_HOST` | `0.0.0.0` | Interface that publishes `CLIENT_PORT` (the web UI) in the compose stacks. All interfaces by default so a first install is reachable from the LAN. Docker publishes a port ahead of ufw/firewalld — a rule there does not close it — so behind a reverse proxy, and for any stack that must not be reachable from outside the machine, set `127.0.0.1`. A named stack (`STACK_NAME=…`, see [several stacks on one machine](multi-stack.md)) gets that default from `selfhost.sh`. |
| `TRUST_PROXY_HOPS` | `1` | How many proxies sit in front of the server (a whole number; `0` means none). Rate limiting and login throttling key on the client IP; behind two proxies (e.g. CDN + nginx) set this to `2` or every visitor shares one bucket. A value that is not a number refuses to boot. |
| `HTTP_KEEP_ALIVE_TIMEOUT_MS` | `65000` (65 s) | How long the server keeps an idle connection open. It must be longer than the idle time-out of the proxy or load balancer in front (60 s for nginx and most cloud load balancers), or the proxy now and then reuses a connection the server has just closed and answers 502. Raise it when your proxy keeps idle connections longer than a minute. |
| `HTTP_HEADERS_TIMEOUT_MS` | `66000` (66 s) | How long a client may take to send its request headers. Always kept at least one second above `HTTP_KEEP_ALIVE_TIMEOUT_MS`. |
| `BOOT_READY_TIMEOUT_MS` | `300000` (5 min) | How long the readiness probe (`GET /api/ready`) answers `503 starting` while the schema and the boot migrations are still running. After that the server reports ready anyway and logs which step is still running, so a migration that hangs cannot keep a rollout waiting for good. The liveness answer (`/api/health`) never waits for any of this. |
| `PUBLIC_BASE_URL` | (none) | Public base URL of the API (`https://api.example.com`). Used for outgoing webhooks and callback URLs — and it is the switch that decides whether MS-Graph subscriptions get provisioned at all. |
| `SERVER_PUBLIC_HOST` / `SERVER_PROTOCOL` | `localhost:3001` / `http` | How the API is addressed externally. |
| `CLIENT_PUBLIC_HOST` / `CLIENT_PROTOCOL` | `localhost:5176` / `http` | Where the SPA lives; drives CORS and OAuth redirect URLs. |
| `CORS_ORIGIN` | `http://localhost:5176` | Comma-separated list of allowed browser origins. |
| `SANDBOX_ORIGIN` | (none) | Separate origin for rich chat visuals and MCP Apps, such as `https://sandbox.example.com`. Route it to the same frontend as Bee Flow and set the variable on the server and frontend. With `docker-compose.dev.yml`, use a separate loopback origin for the API, such as `http://127.0.0.1:3001`. When unset, self-contained visuals run in isolated `srcdoc` frames and MCP Apps that declare network access show an explanation. The sandbox proxy allows only the `https`/`wss` origins declared by each MCP App. The organisation must enable *Rich visuals in chat*. |
| `SANDBOX_FRAME_ANCESTORS` | (none) | Server-only, comma-separated list of exact trusted origins that embed Bee Flow, such as `https://cloud.example.com` for Nextcloud or OneSpace. Bee Flow also allows its own `CLIENT_PROTOCOL` + `CLIENT_PUBLIC_HOST` origin. Include every distinct trusted origin in the browser's iframe chain. Use HTTPS. Local development may use `http://localhost:8081` or `http://127.0.0.1:8081`. The list accepts up to 16 origins total, including the Bee Flow origin, and ignores paths, credentials and wildcards. The sandbox hostname must be separate from the trusted frame ancestors. |
| `PUBLIC_SITE_URL` | falls back to `PUBLIC_BASE_URL` | Public origin of the marketing site: canonical/og URLs, sitemap, and the robots.txt gate. Unset on a public site means `Disallow: /` — it will not be indexed. Leave unset on staging. |
| `INDEXNOW_KEY` | (none: off) | [IndexNow](https://www.indexnow.org) key for the live website (8 to 128 letters, digits or dashes). When set, the site serves it at `/<key>.txt` and every publish of the live site sends the addresses it added or changed (the sitemap before and after, compared) to `api.indexnow.org`, after the publish has answered. Only those public addresses are sent. Needs `PUBLIC_SITE_URL` (or `PUBLIC_BASE_URL`). |
| `INDEXNOW_MAX_URLS` | `1000` | Most addresses one publish sends to IndexNow. `0` = the protocol's own limit of 10 000. |
| `INDEXNOW_BEFORE_TIMEOUT_MS` | `2000` | How long a publish waits for the sitemap it compares against. When reading it takes longer, the publish goes ahead and nothing is sent to IndexNow for that publish. `0` = no limit. |

## Sessions and cookies

| Variable | Default | Purpose |
|----------|---------|---------|
| `SESSION_MAX_AGE_DAYS` | `30` | Session lifetime in days; fractions allowed (`0.5` = 12 hours), capped at 365. An unparseable or non-positive value falls back to 30 — never to "no expiry". |
| `SESSION_ROLLING` | `false` | The default is a **fixed 30-day window from sign-in**, not an inactivity timeout. Set to `true` if your access-control policy describes inactivity (most do). Only the exact string `true` enables it. |
| `COOKIE_SECURE` | on when `NODE_ENV=production` | Send the session cookie over HTTPS only. Set explicitly to `false` only in dev over plain HTTP. |
| `COOKIE_SAMESITE` | `lax` | `lax` / `strict` / `none`. |
| `COOKIE_NAME` | `connect.sid` | Session cookie name. |
| `COOKIE_DOMAIN` | — | Set when the SPA and API are on different subdomains (e.g. `.example.com`). |

## Deployment mode

| Variable | Default | Purpose |
|----------|---------|---------|
| `DEPLOYMENT_MODE` | `cloud` | `cloud` (Bee Flow SaaS — Stripe subscriptions, consumer accounts) or `self-hosted` (customer-run — licence keys, no billing, Community tier by default, organisation domain allow-lists). These are the only two valid values; the retired `private-cloud` is treated as `self-hosted`. |
| `STUDIO_APP_ENGINE` | `pg` | Where App Studio keeps the records of an app. `pg` (the default): a Postgres schema per app in `beeflow_core`, which any number of server replicas can share. `sqlite`: one SQLite file per app in object storage, written by **one** server process. A server on `pg` moves the apps that are still on SQLite by itself when it starts: app by app, each in its own transaction with its row counts checked before the commit, one replica at a time. While that runs `GET /api/ready` answers `starting` and a request for an app that has not moved yet gets `503` with the code `engine_migrating`. The SQLite file of a moved app stays in object storage (`studio-apps/<owner>/<app>/data.db`) as a backup until the app is deleted. An app that cannot be moved (usually a stored computed field whose expression Postgres does not accept) stays on SQLite, untouched, with the reason per field in the server log and in `studio_apps.engine_migration_error` / `engine_migration_problems`, and is tried again at the next start; the other apps move. Until then its records answer `503` with the code `engine_not_moved`; when its owner changes the named field and saves the data model, that save moves the app. To stay on SQLite, set `STUDIO_APP_ENGINE=sqlite` **before** the first start of a version that defaults to Postgres: there is no way back for an app that has moved, and an app is only served by the engine it is marked for. `node scripts/migrateStudioAppsToPg.js --all --dry-run` rehearses the move of every app without changing one and names every app and field that would not move (exit code `1` then; the JSON report goes to the temp directory, `/tmp` in the image). Fields that v2026.12.08.1 turned into plain fields during its move: `node scripts/restoreStudioComputedFields.js`. See [Upgrades](upgrades.md#app-studio-data-moves-to-postgres) and [Kubernetes](kubernetes.md#server-replicas). |
| `STUDIO_APP_DATABASE_URL` | (empty: the core database) | A Postgres database of its own for the records of App Studio apps (with `STUDIO_APP_ENGINE=pg`). Empty, or naming the same database as `CORE_DATABASE_URL`, everything stays in `beeflow_core` as before. Set, every app's schema (`app_<id>`) lives there, and the platform tables (users, organisations, apps, sessions) stay in the core database: every read and write of an app first checks against the core database who owns the app, with the same 60-second cache as before. Give that database a user of its own without rights on the platform tables (the statements are below this table); the server logs a warning at start when the user is a superuser or the core database's own. When the server first starts with it set, it moves the data of every app there: app by app, each copied in one transaction pair with its row counts checked before the commit, one replica at a time. The copy in the core database is dropped in the same transaction that marks the app as moved, after the app database has committed the new one; a move that stops half-way (a restart, a lost connection) starts that app again at the next start, without losing a row. Give **every** server replica the setting in the same restart (stop them all, or restart them together): a replica that does not have it refuses the records of every app that has moved (`503` `data_elsewhere`) until it gets it. While the move runs a request for an app that has not moved yet answers `503` with the code `engine_migrating`; an app whose move failed keeps its data in the core database, answers `503` `data_not_moved`, has the reason in `studio_apps.data_move_error` and the server log, and is tried again at the next start. `GET /api/ready` does not wait for the move; it answers `503` with the reason `app_database` while the app database does not answer. A saved app test (the Tests view, `app_run_tests`) may reach this database. Do not empty the variable again once apps have moved: the server then refuses their records (`503` `data_elsewhere`) and logs which apps are elsewhere. Once apps have moved, their records are only in this database: back it up with `beeflow_core` and restore the two together, from the same backup ([Backups](docker-compose.md#backups)); an older core backup next to a newer app database makes the next start copy the older records over the newer ones. Deleting an app whose records are here (also as part of erasing an account) is refused with `503` `app_database_unavailable` while this database does not answer, so its records cannot outlive the app. On Bee Flow's cloud, model tables need this database with every app moved; on a self-hosted server it is optional, and the admin dashboard (**Licence & features**) shows a warning when more than `STUDIO_APP_DATABASE_WARN_BYTES` of loaded data is in the core database. |
| `STUDIO_APP_DB_POOL_MAX` | `20` | Maximum Postgres connections of the app database's pool, per server process (only with `STUDIO_APP_DATABASE_URL`). The same arithmetic as `DB_POOL_MAX`: keep replicas × this below the app database's `max_connections`. |
| `STUDIO_APP_DATABASE_WARN_BYTES` | `21474836480` (20 GB) | Loaded data (raw tables and what is built from them) of the apps whose data is in the core database, above which the admin dashboard warns that loads and refreshes share that database with chat and sign-in. `0` = no warning. |
| `STUDIO_APP_DATABASE_MOVE_CHUNK_ROWS` | `2000` | Rows the move to the app database copies per batch. Read at start. |

A user and database for `STUDIO_APP_DATABASE_URL`, run once as a Postgres superuser (on the
same server as `beeflow_core` or another one); then set
`STUDIO_APP_DATABASE_URL=postgresql://beeflow_app_data:<password>@<host>:5432/beeflow_app_data`:

```sql
CREATE ROLE "beeflow_app_data" LOGIN PASSWORD '<password>' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE DATABASE "beeflow_app_data" OWNER "beeflow_app_data";
```

The user owns its database and creates the schemas of the apps there; it has no rights in
`beeflow_core`, so a query of it on a platform table is a permission error.

## Download size limits

Each limit is in bytes, has a generous default, and `0` means no limit. They keep one huge file or page from filling the server's memory; raise or remove them on a large server.

| Variable | Default | Purpose |
|----------|---------|---------|
| `TOOL_FILE_MAX_BYTES` | `104857600` (100 MB) | Largest file the Nextcloud, Nextcloud Mail and Gmail tools read into memory. A bigger file gets a clear error naming this variable. |
| `KB_WEB_PAGE_MAX_BYTES` | `10485760` (10 MB) | Largest web page a knowledge-base source reads. A bigger page is refused, never indexed in part. |
| `KB_SITEMAP_MAX_BYTES` | `52428800` (50 MB) | Largest sitemap a crawl reads (the sitemap specification's own maximum). A bigger one is skipped; the entry page is still indexed. |
| `KB_CLOUD_MAX_FILES` | `2000` | Files one cloud-folder knowledge source reads. A folder with more is read up to this number and nothing is removed. `0` = unlimited. |
| `KB_CLOUD_MAX_FILE_MB` | `50` | Largest file (MB) a cloud-folder knowledge source reads. A bigger file is skipped and logged. `0` = unlimited. |
| `KB_QUERY_LOG_READS_PER_HOUR` | `600` | Pages of a knowledge base's query log (question and answer text) one person reads per hour. Each page is recorded in the access audit. `0` = unlimited. |
| `KB_CLOUD_CHANGE_POLL_SECONDS` | `300` | How often a cloud-folder source set to "on change" checks its folder (a cheap change check; the folder is read only when it moved). |
| `NEXTCLOUD_MAIL_ATTACHMENT_MAX_MB` | `25` | All attachments of one message sent with the Nextcloud Mail tool (`nextcloud_mail_send`) together, in MB: files from Nextcloud Files and files a document step made. A bigger set is refused before anything is sent. `0` = unlimited. |
| `NEXTCLOUD_MAIL_ATTACHMENT_MAX_COUNT` | `20` | Attachments one message sent with the Nextcloud Mail tool may carry. `0` = unlimited. |
| `AUTOMATION_NC_MAIL_MAX_ACCOUNTS` | `10` | Mail accounts the Nextcloud Mail trigger (`mail.new`) reads per automation on each poll, when Nextcloud does not push the event (no connector, an older connector or Mail, or no push for 15 minutes). `0` = every account. |
| `AUTOMATION_NC_MAIL_POLL_LIMIT` | `25` | Newest messages that poll reads per mailbox (at most 100). More new mail than this between two polls starts the automation for the newest ones only. |
| `ATTACHMENT_MAX_BYTES` | `26214400` (25 MB) | Largest single attachment the Email Sender component adds, a file or a downloaded http(s) URL. Files come only from `ATTACHMENTS_DIR` (created when missing; default `beeflow-attachments` in the temp directory). |

## Documents

| Variable | Default | Purpose |
|----------|---------|---------|
| `DOCUMENT_PAGE_SIZE` | `A4` | Paper size of the Word and PDF documents the chat and automations write: `A4` (210 x 297 mm) or `Letter`. Any other value means A4. |
| `DOCUMENT_MAX_BODY_KB` | `512` | Markup of one document's body (a designed document, a page). A designed document's pictures are kept apart from its markup and do not count. `0` = unlimited. |
| `DOCUMENT_MAX_PICTURES` | `40` | Different pictures one designed document may place. `0` = unlimited. |
| `DOCUMENT_PICTURE_MAX_KB` | `4096` (4 MB) | One picture of a designed document after it is fitted for print; a larger one is made smaller in steps, and refused when it still does not fit. `0` = unlimited. |
| `DOCUMENT_PICTURE_DPI` | `300` | Print resolution a picture of a designed document is fitted to: it is kept no wider than the width it is shown at (else the page's text column) at this many pixels per inch, never enlarged. 72 to 1200. |
| `DOCUMENTS_CHAT_FILE_WINDOW` | `100` | Conversations one request of the Documents overview reads for the files of a person's own chats, newest first; the overview asks for the next older ones when the person scrolls on. `0` = all of them in one request. |
| `DOCUMENTS_CHAT_FILES_RPM` | `60` | Such requests one person may make per minute. `0` = unlimited. |

### Office previews (the document converter)

Previews of Word, Excel and PowerPoint files are PDFs made by the document converter, the
`office-render` container of the `office` profile (LibreOffice without a screen). Without it a
preview says that this server has no converter, and the file can still be downloaded. The server
never waits for a conversion: the first request starts it and answers that it is on its way. Each
PDF is stored once per file and converter version under the owner's own storage prefix
(`users/<id>/previews/`).

On the server:

| Variable | Default | Purpose |
|----------|---------|---------|
| `OFFICE_RENDER_URL` | (none) | Base URL of the converter, e.g. `http://office-render:8400`. `./selfhost.sh` sets it only when the `office` profile runs. Empty = no converter. |
| `OFFICE_RENDER_API_KEY` | `SERVICES_API_KEY` in the compose files | Sent as a bearer token to the converter; must match the converter's own `OFFICE_RENDER_API_KEY`. |
| `OFFICE_PREVIEW_CONCURRENCY` | (as the converter) | Conversions one server replica has in flight at once. Unset or `0`: as many as the converter asks for on its `/health` (`intake`: its slots plus room to convert waiting files of one kind together; 8 with the compose defaults), else `2`. A preview somebody has open goes before one made ahead of need, and people take turns. |
| `OFFICE_PREVIEW_QUEUE_MAX` | `20` | Conversions waiting on one replica; past that a preview answers "busy, try again shortly". `0` = none wait. |
| `OFFICE_PREVIEW_PER_USER_MAX` | `3` | Conversions one person has queued or running at once. `0` = no cap. |
| `OFFICE_PREVIEW_MAX_INPUT_BYTES` | `52428800` (50 MB) | Largest file sent for a preview. |
| `OFFICE_PREVIEW_TIMEOUT_MS` | `120000` (2 min) | One request to the converter, its own queue included. |
| `OFFICE_PREVIEW_TTL_DAYS` | `30` | Stored previews older than this are deleted once a day and made again on their next view. `0` = keep. |
| `OFFICE_PREVIEW_FAILED_RETRY_MS` | `120000` (2 min) | A file the converter could not convert is not sent again for this long. |

In the `office-render` container (the compose files pass these through):

| Variable | Default | Purpose |
|----------|---------|---------|
| `OFFICE_RENDER_CONCURRENCY` | (derived) | Conversions at once. Unset: one per whole CPU of the container's quota, no more than its memory limit holds at `OFFICE_RENDER_JOB_MEMORY_MB` each, at most 4, at least 1 (2 with the compose defaults). Each is one office process of about 200-420 MB for ordinary files; raise `OFFICE_RENDER_MEM` with it. |
| `OFFICE_RENDER_JOB_MEMORY_MB` | `300` | Memory one conversion is planned at when the number above is derived. |
| `OFFICE_RENDER_BATCH_MAX` | `8` | Files of one kind (Word files, or presentations, each under 5 MB; spreadsheets never) that wait together and may be converted by one office process, which ends after the last of them; starting LibreOffice is most of a small file's time. Each file still gets its own time-out, and a file that fails is converted again on its own. `1` = every file its own process. |
| `OFFICE_RENDER_QUEUE_MAX` | `8` | Conversions waiting; the next one is answered `429`. `0` = none wait. |
| `OFFICE_RENDER_TIMEOUT_MS` | `60000` | One conversion; past it the office process and everything it started is killed. |
| `OFFICE_RENDER_MAX_INPUT_BYTES` | `52428800` (50 MB) | Largest file accepted. |
| `OFFICE_RENDER_MAX_OUTPUT_BYTES` | `104857600` (100 MB) | Largest PDF handed back. |
| `OFFICE_RENDER_NICE` | `10` | CPU priority of the office process (0-19; 0 = normal), so a conversion yields to the rest of the machine. |
| `OFFICE_RENDER_API_KEY` | `SERVICES_API_KEY` in the compose files | When set, every conversion must carry it. |
| `OFFICE_RENDER_MEM` | `1g` | Compose only: the container's memory limit. |
| `OFFICE_RENDER_CPUS` | `2` | Compose only: the container's CPU limit. |
| `OFFICE_RENDER_TMP_SIZE` | `512m` | Compose only: the size of the in-memory `/tmp` the job files live in. |

### Connected drive folders

People can connect folders of their own Nextcloud or OneDrive (and shared locations their organisation administrator lists) so Documents can show them live. Nothing is copied: every listing and every opened file is fetched from the drive with that person's own account at the moment they ask. Each organisation starts with this switched off; its administrator switches it on per provider.

| Variable | Default | Purpose |
|----------|---------|---------|
| `DRIVE_CONNECTIONS_ENABLED` | on | `0`, `false`, `off` or `no` hides the feature on this server: its routes answer 404 for every organisation. |
| `DRIVE_MAX_CONNECTIONS_PER_USER` | `50` | Folders one person may connect. `0` = unlimited. |
| `DRIVE_MAX_CONNECTIONS_PER_ORG` | `5000` | Folders one organisation may have connected in all. `0` = unlimited. |
| `DRIVE_LIST_PAGE_SIZE` | `200` | Items per page of a live folder listing (at most 5000; OneDrive at most 999). `0` = no page size from Bee Flow: a Nextcloud folder level comes whole, OneDrive uses Graph's own page. |
| `DRIVE_OPEN_MAX_MB` | `100` | Largest file (MB) the file viewer opens from a connected folder; a bigger one is refused, also when the drive reported a smaller size and sends more. `0` = unlimited. |
| `DRIVE_PREVIEW_CACHE_HOURS` | `24` | Hours the document converter's PDF of an opened Word, PowerPoint or `.xls` file of a connected folder is kept under the viewer's own storage prefix (at most 720). It is deleted earlier when the folder is disconnected, its shared location is removed or the provider's "Disconnect everything" is used. `0` = deleted right after it is shown. Workbooks (`.xlsx`) are read as a grid and store nothing. |

## Inbound and integration limits

Optional; empty means the default.

| Variable | Default | Purpose |
|----------|---------|---------|
| `AUTOMATION_WEBHOOK_RPM_PER_SLUG` | `120` | Requests one automation webhook address takes per minute. `0` = unlimited. |
| `STUDIO_APP_RUN_BODY_BYTES` | `1048576` (1 MB) | Largest request an App Studio action sends when someone signs in and clicks: a server step, a background start, a browse step. The app sends a step only the variables it reads; this bounds a long list kept in a variable, a large form field or a big row. A refusal names the part that is too big. The same limit applies to the scope and mocked answers of an MCP test run and a saved test. `0` = no limit of its own (the server's 20 MB JSON limit still applies). |
| `STUDIO_APP_PUBLIC_RUN_BODY_BYTES` | `262144` (256 KB) | The same for a request of a public app page (no sign-in): a step or a data read. Never above `STUDIO_APP_RUN_BODY_BYTES`. `0` = the signed-in limit. |
| `STUDIO_APP_TESTS_MAX` | `500` | Saved tests one App Studio app may have (the Tests view, the AI builder, MCP). A new test beyond it is refused with the variable's name; an import keeps the first ones and says how many it left out. `0` = unlimited. |
| `STUDIO_MCP_RUN_TESTS_MAX` | `100` | Tests one round runs (Run all, `app_run_tests`); the rest report "not run" with the variable's name. `0` = unlimited. |
| `STUDIO_APP_GOLIVE_FAST_BUDGET_MS` | `60000` | Time budget of one round of an app's tests, in milliseconds. A test the budget cuts short reports "not run to the end" (`infra`) with the variable's name, runs once more, and never counts as passed. `STUDIO_MCP_RUN_TESTS_BUDGET_MS` is its older name and still counts when only that one is set. `0` = unlimited. |
| `STUDIO_APP_GOLIVE_BUDGET_MS` | `900000` (15 min) | Time budget of the full round of the check before publication: every test of the app, run when it is published without a report for its fingerprint, or on request. `STUDIO_MCP_RUN_TESTS_MAX` does not cut this round. A test the budget cuts short reports `infra`, the publication waits, and the round runs once more. `0` = unlimited. |
| `STUDIO_APP_RESTORE_POINT_DAYS` | `30` | Days a restore point of an App Studio data model save is kept: the values of a removed field or the rows of a removed table, copied in the same transaction as the removal, so **Restore removed field** can put them back. A restore point counts in the app's storage quota, and erasing a person's data removes their rows from it, as do deleting a record and emptying a table. `0` = kept until the app is deleted. |
| `STUDIO_APP_GOLIVE_SCAN_ROWS` | `100000` | Table size (rows, from the table statistics) above which the check before publication notes a read the draft adds (a filter or sort field, or the link a filter goes through) that no index covers. Advice only: it never blocks a publication. `0` = never. |
| `STUDIO_APP_GOLIVE_REPORT_DAYS` | `365` | Days a report of the check before publication is kept. A report for the same fingerprint is reused while it is kept; the baseline of an app that existed before the check stays recorded on the app after its report is gone. `0` = keep every report. |
| `STUDIO_APP_TEST_REVISIONS` | `50` | Revisions kept per saved test; an older one is dropped when a new one is saved. `0` = every revision. |
| `STUDIO_APP_TEST_FIXTURE_ROWS` | `20000` | Rows of test data one App Studio app may have, over every set and table (the Tests view's test data, the AI builder). A save that would go above it is refused with a sentence that names the variable. `0` = unlimited. |
| `STUDIO_APP_DATA_TEST_ROWS` | `2000` | Rows a data test (a load, a recipe or a measure test) is given, over all its tables. A save that would go above it is refused with a sentence that names the variable. `0` = unlimited. |
| `STUDIO_APP_DATA_TEST_EXPECT_ROWS` | `2000` | Rows a data test expects. `0` = unlimited. |
| `STUDIO_APP_RECONCILE_GROUPS` | `100000` | Groups read per table when a changed recipe is compared with the live table before the swap. `0` = every group. |
| `STUDIO_APP_RECONCILE_TOLERANCE_PCT` | `0` | The percentage of groups (and rows) that may differ before a changed recipe holds its new rows under the policy `block` or `warn`. `0`: any difference. |
| `STUDIO_APP_TEST_FIXTURE_PART_BYTES` | `33554432` | Bytes of test data of one table of an App Studio app, as stored (32 MiB). A save above it is refused with a sentence that names the variable. `0` = unlimited. |
| `STUDIO_APP_GOLIVE_SCREEN_CONCURRENCY` | `2` | Screens one server process draws at once in the headless browser: the screen tests of an app and the builder's screenshots share these slots. Above it a draw waits in the queue, in order, and never fails for it. `0` = unlimited. |
| `STUDIO_APP_TEST_SNAPSHOT_BYTES` | `262144` | Bytes of the text of one approved look of a screen (a screen test compared with a baseline), 256 KiB. A screen over it cannot be compared and the test says so with the variable's name; the same cap applies to a look that arrives with an import. `0` = unlimited. |
| `STUDIO_APP_TWIN_IDLE_DAYS` | `30` | Days the test copy of an App Studio app (the twin its tests write in, with its own schema) is kept without a test run; then it is dropped, schema and all, and made again at the next run. The copy counts in the organisation's storage. `0` = kept until the app is deleted. |
| `STUDIO_APP_PUBLISHED_VERSIONS` | `100` | Publications kept per App Studio app in the version history, each of which can be made the live version again. They have their own lane: the checkpoints of the editor and the AI builder never push a publication out. `0` = keep every publication. |
| `STUDIO_APP_MAX_VERSIONS` | `200` | Checkpoints kept per App Studio app in the version history (saves of the editor and the AI builder, each of which can be put back); the oldest goes when a new one is kept. Publications sit in their own lane (`STUDIO_APP_PUBLISHED_VERSIONS`), so no checkpoint pushes one out. Read on every write. `0` = keep every checkpoint. |
| `STUDIO_APP_WATCH_HOURS` | `24` | Hours an app is watched after a new version goes live (a publication or a rollback). Per action and origin the watch compares the error rate, new error codes, the 95th percentile of the duration and the trigger runs per hour with the version before it, and tells the owner once (a notice in the app and a mail that name only the app and the actions) when one clearly got worse. A window that ends without a finding closes green. `0` = no watch. A fraction is allowed (`0.1` = six minutes), so a test stack can reach the end of a watch, and the finish of a safe field change, within minutes; the watch job looks every 5 minutes. |
| `STUDIO_APP_WATCH_MIN_RUNS` | `20` | Runs an action needs on both versions before the watch compares its error rate, duration and trigger runs. A new error code counts from its first run, so a rare action is still reported. `0` = no minimum. |
| `STUDIO_APP_WATCH_PASS_LIMIT` | `500` | Open watches one pass of the watch job looks at. The ones looked at longest ago go first, so with more open watches than this each still gets its turn in a later pass. `0` = every open watch in each pass. |
| `AUTOMATION_WEBHOOK_RPM_PER_IP` | `300` | Requests one sender address may send to automation webhooks per minute. `0` = unlimited. |
| `AUTOMATION_EVENTS_RPM_PER_IP` | `600` | Provider event pushes (Nextcloud, Microsoft Graph, GitHub, Gmail) one address may send per minute. `0` = unlimited. |
| `AUTOMATION_WEBHOOK_ROTATION_OVERLAP_SECONDS` | `3600` | How long the previous secret of an automation webhook still signs after its secret is rotated. `0` = it stops at once. |
| `AUTOMATION_WEBHOOK_DELIVERY_LOG_MAX` | `100` | Deliveries kept in the log of one automation webhook (status, size, hash and time; never a body). `0` = unlimited. |
| `AUTOMATION_WEBHOOK_DELIVERY_RETENTION_DAYS` | `30` | Days a delivery stays in that log. `0` = keep. |
| `AUTOMATION_WEBHOOK_REJECT_LOG_PER_MINUTE` | `20` | Deliveries that started no run written to that log per webhook per minute; the rest are not written. `0` = unlimited. |
| `AUTOMATION_IMPORT_WINDMILL_MAX_BYTES` | `26214400` | Bytes of one Windmill export upload (25 MB), and of one answer read from a standalone Windmill. `0` = unlimited. |
| `AUTOMATION_IMPORT_WINDMILL_MAX_UNZIPPED_BYTES` | `209715200` | Bytes a Windmill export may unpack to (200 MB), counted per file before it is read; also the total of all answers read from a standalone Windmill in one import. `0` = unlimited. |
| `AUTOMATION_IMPORT_WINDMILL_MAX_FILE_BYTES` | `8388608` | Bytes one file of a Windmill export may unpack to (8 MB). `0` = unlimited. |
| `AUTOMATION_IMPORT_WINDMILL_MAX_ENTRIES` | `5000` | Files in one Windmill export. `0` = unlimited. |
| `AUTOMATION_IMPORT_WINDMILL_MAX_FLOWS` | `200` | Flows imported in one batch, and flows read one by one from a standalone Windmill. `0` = unlimited. |
| `AUTOMATION_IMPORT_WINDMILL_RPM` | `20` | Windmill import requests (preview or import) one user may send per minute. `0` = unlimited. |
| `AUTOMATION_IMPORT_WINDMILL_BRIEF_CHARS_PER_ITEM` | `6000` | Characters of source per open item in the "Complete with AI" briefing; the rest stays in the note step on the canvas. `0` = unlimited. |
| `AUTOMATION_IMPORT_WINDMILL_BRIEF_CHARS_TOTAL` | `40000` | Characters of the whole "Complete with AI" briefing. `0` = unlimited. |
| `AUTOMATION_IMPORT_WINDMILL_COMPARE_RUNS` | `5` | Windmill runs per flow that an import from a standalone Windmill replays as dry runs of the new draft ("Compare with the last N Windmill runs"; at most 100). Their reads count in the import's total read budget. `0` = the comparison is off. |
| `AUTOMATION_IMPORT_WINDMILL_COMPARE_FLOWS` | `20` | Imported flows compared in one import; the rest say they were not compared. `0` = unlimited. |
| `FEEDBACK_SNAPSHOT_RETENTION_DAYS` | `30` | Days a conversation that a member attached to a problem report or a rating is kept. The report or the rating itself stays. `0` = keep. |
| `PRIVACY_TIMING_RETENTION_DAYS` | `30` | Days the Privacy Shield timing figures (milliseconds per check, per organisation; no person, no text) are kept. At least `7`. |
| `WEBHOOK_UNTIMED_NONCE_RETENTION_DAYS` | `0` (keep) | Days the nonce of a signed webhook delivery without a timestamp is kept for replay protection. `0` keeps it for good, so that table only grows; ordinary nonces are swept after 24 hours either way. |
| `AZURE_SYNC_REMOVAL_BRAKE_PERCENT` | `25` | The brake on mass removal in the Microsoft 365 group sync: a sync that would take away more than this share (in percent) of the synced group memberships at once removes nothing, logs it and tells the organisation's admins, until an admin confirms the run. An answer from Microsoft that assigns nothing at all is always held back. `0` = only that last rule. |
| `AZURE_SYNC_REMOVAL_BRAKE_MIN` | `5` | The smallest number of removals the share rule above holds back, so a small organisation where a few people leave is not stopped. |
| `SUPPORT_THREAD_RETENTION_DAYS` | `0` (keep) | Days a ticket in the company support inbox from someone who is not a customer (the website contact form: no organisation, no signed-in account) is kept after its last message. A daily job deletes older ones with their messages, attachment details and audit rows, and logs only how many. Tickets opened in the app and the mailbox inboxes of the Support studio are never touched. `0` keeps them for good. See [Support inbox: retention](../admin/index.md#support-inbox-retention). |
| `CONVERSATION_FILE_SWEEP_INTERVAL_SECONDS` | `60` | Seconds between two passes of the job that deletes the files of deleted conversations from object storage (uploads, their extracted text, generated images, sound and built documents). A conversation delete queues its files in the database in the same step; the job deletes each one that nothing else still refers to (another conversation, a knowledge base, a notebook or web page source, a template). A failed delete stays queued and is tried again later, waiting longer after each failure; the log shows how many failed and how long the queue is, never a file name. |
| `CONVERSATION_FILE_SWEEP_BATCH` | `100` | Queued files one batch of that job handles; a pass works up to 50 batches. |
| `STUDIO_MAIL_IMPORT_MAX_FILES` | `25` | Attached files one sync of an App Studio mailbox connector imports into a table; the rest are reported and skipped. `0` = unlimited. See [Mailbox apps](../studio/mailbox-apps.md#attached-files-into-a-table). |
| `STUDIO_MAIL_IMPORT_MAX_FILE_BYTES` | `104857600` (100 MB) | Bytes of one attached file that import reads; a bigger file is not downloaded and is reported with the limit. The import reads a file in batches, so memory follows the file's distinct text, not its rows: about 3 × the file for a CSV, up to about 11 × for an `.xlsx` whose cells are mostly different text. 100 MB fits the 2,560 MB Node heap of the [memory sizing](docker-compose.md#memory-sizing) with room to spare. `0` = no cap of its own (what the mail provider delivers: Gmail 25 MB, Exchange up to 150 MB). |
| `STUDIO_MAIL_IMPORT_MAX_ROWS` | `0` (no cap of its own) | Rows of one attached file that import writes; a file with more is skipped whole, and the log says both numbers. With `0` the table's own limits apply (`STUDIO_APP_MAX_ROWS_PER_TABLE`, `STUDIO_APP_MAX_DB_BYTES`). |
| `SPREADSHEET_BULK_READ_CONCURRENCY` | `1` | Large spreadsheet imports (the mailbox file import) read at the same time per server process; the others wait their turn. `0` = no limit. The live spreadsheet mirror has its own limiter and is not affected. |
| `STUDIO_APP_IMPORT_AGAIN_RPM` | `6` | **Import again** on a skipped file and **Import the newest file now** of a mailbox import, together, per person and app per minute. |
| `STUDIO_APP_DERIVE_RUN_RPM` | `6` | Runs of a table's rules over the rows it already holds (the dry run counts too) per person and app per minute. `0` = no limit. See [Derived fields](../studio/derived-fields.md). |
| `STUDIO_APP_DERIVE_TRY_RPM` | `60` | Try-outs of rules that are not saved yet per person and app per minute (the rules editor tries them while a person edits). `0` = no limit. |
| `STUDIO_APP_DERIVE_PROPOSE_RPM` | `10` | Requests to propose rules per person and app per minute; each one asks the organisation's fast-tier AI model once. `0` = no limit. |
| `STUDIO_DERIVE_DRY_RUN_ROWS` | `100000` | Rows the dry run of a table's rules looks at, at most; its answer says how many rows the table has. `0` = no limit. |
| `STUDIO_DERIVE_FAILURE_SAMPLE` | `20` | Failures of a table's rules (row, rule, field, reason) a mailbox file import keeps per file to show in its log. `0` = none. |
| `STUDIO_MAIL_IMPORT_FILTER_SCAN` | `5000` | With a row filter on an App Studio mailbox file import: rows of the file that **Show the newest file** and **Preview the import** read to find the rows the filter keeps, so a filter that keeps few rows still shows some. `0` = the default. See [Mailbox apps](../studio/mailbox-apps.md#only-some-rows-of-a-file). |
| `STUDIO_MAIL_IMPORT_FILTER_SAMPLE` | `20` | Rows a mailbox file import's row filter failed on (row, reason) that the import keeps per file to show in its log. `0` = none. See [Mailbox apps](../studio/mailbox-apps.md#only-some-rows-of-a-file). |
| `STUDIO_DERIVE_EVALUATE_VALUES` | `50000` | Different values of a column that a proposal of derive rules or of a split formula is profiled and measured on, at most. `0` = no limit. See [Derived fields](../studio/derived-fields.md#split-formulas). |
| `STUDIO_DERIVE_SCAN_ROWS` | `500000` | Rows a proposal reads to find those different values, at most. `0` = no limit. |
| `STUDIO_DERIVE_CODE_CPU_MS` | `5000` | CPU milliseconds a code rule may use for one batch of 1,000 rows (the sandbox caps it at 10,000). A batch that runs out leaves the rule's fields empty for its rows and is counted; the import or run goes on. |
| `STUDIO_DERIVE_SLOT_WAIT_MS` | `600000` (10 minutes) | How long an import or a run waits for a free slot of the code sandbox before the code rules of its rows count as failed. A try-out and a dry run wait 5 seconds. `0` = do not wait. |
| `STUDIO_DERIVE_SYNC_SLOT_WAIT_MS` | `2000` | How long a single write (a form, an action, a connector sync) waits for a free code sandbox slot for the table's code rules. Without one the write goes on with those fields as they were and the table is marked stale; the stale pass fills them later. `0` = do not wait. |
| `STUDIO_DERIVE_SYNC_DEPTH` | `2` | How deep derive rules run on writes that rules make themselves (a link rule adding a row, a details table row). A deeper write is not derived and its table is marked stale. `0`: writes that rules make are not derived (their tables are marked stale); writes by users and API calls are always derived. |
| `STUDIO_DERIVE_STALE_INTERVAL_MS` | `60000` | How often the stale pass looks for tables whose derived fields may be behind and runs their rules over them (at least 1 second). |
| `STUDIO_DERIVE_STALE_TABLES_PER_PASS` | `5` | Tables the stale pass starts a run for, at most, per pass. |
| `STUDIO_DERIVE_STALE_RETRY_MS` | `3600000` (1 hour) | How long the stale pass waits before it tries a table again whose last run failed. |
| `STUDIO_APP_MAX_ROWS_PER_TABLE` | `1000000` | Rows one table of an App Studio app may hold (the app's own storage). Read at start. `0` = no limit. |
| `STUDIO_APP_MAX_ROWS_PER_APP` | `2000000` | Rows all tables of one App Studio app may hold together. Read at start. `0` = no limit. |
| `STUDIO_APP_MAX_DB_BYTES` | `2147483648` (2 GB); `268435456` (256 MB) with `STUDIO_APP_ENGINE=sqlite` | Size of one App Studio app's database; at the limit writes are refused, reads and deletes still work. A 7-column row of a price list takes about 330 bytes with its indexes, so 256 MB holds about 780,000 of them. On the SQLite engine the whole database is one file that is written back to object storage after changes, which is why its default stays lower. Read at start. `0` = no limit. |
| `STUDIO_APP_MAX_RESULT_ROWS` | `10000` | Rows one read of an App Studio screen returns at most: a page of records, the groups of a chart or a table. The AI tools keep their own, lower page size. Read on every request. `0` = no limit. |
| `STUDIO_APP_EXPORT_MAX_ROWS` | `100000` | Rows one export (the **Generate a file** step) writes at most; it may read past `STUDIO_APP_MAX_RESULT_ROWS` up to this number. The export also stops at 100 cells per row on average, and at the attachment size limit. Read on every request. `0` = no limit. |
| `STUDIO_APP_READ_STATEMENT_TIMEOUT_MS` | `30000` (30 seconds) | How long one statement of an App Studio read (a screen, a step, a tool) may take on the Postgres engine; a slower read stops with the code `query_timeout`. Record writes keep the database pool's own limit. `0` = no limit. |
| `STUDIO_APP_SCREEN_MAX_NODES` | `500` | Sections and components on one screen of an App Studio app. The budget holds per screen, not for the whole app. A save, an import or a template with a screen above it is refused with a sentence that names this variable. Read on every save. `0` = no limit. |
| `STUDIO_APP_SCREEN_MAX_BYTES` | `524288` (512 KB) | Size of one screen of an App Studio app as stored JSON. Refused the same way as above. Read on every save. `0` = no limit. |
| `STUDIO_APP_MAX_SCREENS` | `300` | Screens in one App Studio app. Refused the same way as above. Read on every save. `0` = no limit. |
| `STUDIO_APP_MAX_DEFINITION_BYTES` | `8388608` (8 MB) | Size of a whole App Studio app as stored JSON. The app is still stored, checked and loaded as one document, and the editor saves it whole, so keep it well below the server's 20 MB request limit: above that the editor can no longer save the app. A save above it is refused with a sentence that names this variable. Read on every save. `0` = no limit. |
| `STUDIO_APP_DATA_MODEL_MAX_VERSIONS` | `200` | Saves of an App Studio app's data model kept in its history (the **History** of the data model); the oldest goes when a new save is kept. Every save in between is there to look at and to restore. `0` = every save. |
| `STUDIO_MEASURE_STATEMENT_TIMEOUT_MS` | `15000` (15 seconds) | The same for one measure query of an App Studio report: the stop of the question budget. A question stopped here is counted in the question log of its table. `0` = no limit. |
| `STUDIO_QUESTION_TARGET_MS` | `1000` (1 second) | The target of the question budget: a measure query or a read of a model table that takes longer is counted as slow in the question log of its table, and three slow answers of the same question make the product look for an index. The question still answers. `0` = no question counts as slow (nothing is learned). |
| `STUDIO_QUESTION_LOG_FLUSH_MS` | `5000` | How long the question log gathers counts in memory before it writes them in one batch (`studio_app_question_shapes`). A question is never slowed down by its own count. |
| `STUDIO_QUESTION_LOG_BUFFER` | `1000` | Question shapes the log holds in memory between two writes; a new shape past it is not counted. `0` = no limit. |
| `STUDIO_QUESTION_LOG_MAX_SHAPES` | `1000` | Question shapes one app keeps in the log; a new shape past it is not kept. A shape names a table, columns and the kind of each condition, never a value. `0` = no limit. |
| `STUDIO_QUESTION_LOG_RETENTION_DAYS` | `90` | Days a question shape stays in the log after it was last asked, with what was left alone about it. `0` = keep. |
| `STUDIO_SPEED_LEARN_INTERVAL_MINUTES` | `60` | How often the product looks at the slow questions of model tables and decides about an index (learned, proposed or left alone, each with its reason in the Speed panel). `0` = never. |
| `STUDIO_SPEED_LEARN_MIN_MISSES` | `3` | Answers over the target a question needs before the product makes an index for it. |
| `STUDIO_SPEED_LEARN_MIN_ROWS` | `50000` | Rows a model table needs before the product makes an index for its questions; a smaller table is read whole faster. `0` = any size. |
| `STUDIO_SPEED_LEARN_MIN_DISTINCT` | `20` | Different values a column needs to get an index of its own (a status or a yes/no does not). `0` = any. |
| `STUDIO_SPEED_LEARN_MAX_PER_TABLE` | `5` | Indexes the product makes by itself on one model table; past it, a further index becomes a proposal in the Speed panel. `0` = no limit. |
| `STUDIO_SPEED_LEARN_AUTO_MAX_ROWS` | `10000000` | Rows above which an index adds so much to every refresh that it becomes a proposal instead of being made without asking. `0` = no limit. |
| `STUDIO_SPEED_LEARN_UNUSED_DAYS` | `30` | Days after which a learned index whose question is no longer asked goes at the next refresh. A pinned index never goes. `0` = never. |
| `STUDIO_SPEED_LEARN_MAX_SHAPES` | `5000` | Slow question shapes one round of learning looks at. |
| `STUDIO_SPEED_SUMMARY_MIN_ROWS` | `1000000` | Rows a model table needs before the product proposes a summary table for a slow, frequent measure question that an index does not help (a summary by the question's columns and period, shown in the Speed panel with its estimated rows and refresh cost; a person applies it). `0` = never propose one. |
| `STUDIO_SPEED_SUMMARY_MIN_SHRINK` | `10` | How many times fewer rows a proposed summary must have than its table; a summary that would keep more is not proposed. |
| `STUDIO_MEASURE_MAX_PER_APP` | `1000` | Measures in the data model of one App Studio app. A save or an import of a data model with more is refused with a sentence that names this variable. `0` = no limit. See [Measures](../studio/apps-measures.md). |
| `STUDIO_MEASURE_MAX_PER_QUERY` | `16` | Measures one read asks for at once (a chart, a stat, a saved view, the AI's lookup). A read with more is refused with the variable's name. `0` = no limit. |
| `STUDIO_MEASURE_MAX_PATH_HOPS` | `4` | Relations a measure's path follows (`customer.country.region` is two). A deeper path is refused when the data model is saved or imported. `0` = no limit. |
| `STUDIO_MEASURE_MAX_CALC_DEPTH` | `10` | Levels of a calculation on a calculation (a margin on revenue and cost is one). A deeper chain is refused when the data model is saved or imported. `0` = no limit. |
| `STUDIO_MEASURE_CACHE_SECONDS` | `300` (5 min) | How long the answer of a measure read is served from the cache. An answer is never served after a write to a table it reads, and never to a viewer who sees other rows or fields: the cache is kept per viewer scope. `0` = until a table it reads changes. |
| `STUDIO_MEASURE_CACHE_MAX_BYTES_PER_APP` | `268435456` (256 MB) | Bytes of cached measure answers one app keeps in `studio_app_measure_cache`; the oldest answers go first. An answer bigger than this is not cached. `0` = no limit. |
| `STUDIO_MEASURE_CALENDAR_MAX_YEARS` | `200` | Years an App Studio app's calendar spans (`firstYear` to `lastYear`, one row per day in its `_bf_calendar` table). A calendar that spans more is refused when the data model is saved, with a sentence that names this variable. `0` = no limit. |
| `STUDIO_MEASURE_MAX_WHERE` | `10` | Conditions in a measure's own rule (its `where`). A measure with more is refused when the data model is saved, with a sentence that names this variable. `0` = no limit. |
| `STUDIO_MEASURE_MAX_PER_FIELDS` | `4` | Fields or paths a "latest value per …" measure groups by (`agg.per`). More is refused when the data model is saved. `0` = no limit. |
| `STUDIO_MEASURE_MAX_PARAMS` | `16` | Parameters of one calculation. More is refused when the data model is saved. `0` = no limit. |
| `STUDIO_MEASURE_MAX_IN_VALUES` | `200` | Values of one "is one of" / "is not one of" condition, in a measure's rule and in the filter of a read. More is refused with the variable's name. `0` = no limit. |
| `STUDIO_MEASURE_MAX_BY` | `8` | Splits of one measure read (per month, per region …). More is refused with the variable's name. `0` = no limit. |
| `STUDIO_MEASURE_MAX_FILTERS` | `20` | Filters of one measure read. More is refused with the variable's name. `0` = no limit. |
| `STUDIO_MEASURE_MAX_SORT` | `3` | Columns one measure read sorts by. More is refused with the variable's name. `0` = no limit. |
| `STUDIO_MEASURE_MAX_ROLLING` | `1000` | Periods of a rolling variant ("the last n months"). More is refused with the variable's name. `0` = no limit. |
| `STUDIO_MEASURE_MAX_TOP_N` | `1000` | Rows a "top n" read keeps. More is refused with the variable's name. `0` = no limit. |
| `STUDIO_MEASURE_MAX_IGNORE` | `20` | Paths a share of the total ignores. More is refused with the variable's name. `0` = no limit. |
| `STUDIO_MEASURE_BUILDER_MAX_LISTED` | `40` | Measures the App Studio AI builder's view of the data model names by key and name each turn; the rest are counted. `0` = all. |
| `STUDIO_MEASURE_BUILDER_MAX_HINTED` | `20` | Measure keys the AI builder is told when it used a key that does not exist. `0` = all. |
| `STUDIO_MEASURE_BUILDER_READ_MAX_CHARS` | `200` | Characters of the line that tells the AI builder what a saved measure view reads; a longer line is cut. `0` = no limit. |
| `STUDIO_DATA_TURN_CEILING` | `8000` | Tokens (estimated at four characters per token) the request of one round of the App Studio assistant may hold while the person works in the **Data** area. The first round always runs; when a later round would go above it, the assistant is told to answer with what it found, and when it calls a tool again the turn ends with a line that says so. `0` = no ceiling. |
| `STUDIO_DATA_TURN_TOOL_CALLS` | `8` | Tool calls one turn of the assistant in the **Data** area may make before it is told to answer, the same way. `0` = no limit. |
| `STUDIO_REPORT_MAX_CONTEXT` | `40` | Filters of a screen (its filter bar and the clicks on its charts) that one measure query follows; more are refused with a sentence. `0` = no limit. |
| `STUDIO_REPORT_MAX_FILTER_VALUES` | `1000` | Values a dimension filter lists; the list says when it was cut. `0` = no limit. |
| `STUDIO_REPORT_DRILL_MAX_ROWS` | `1000` | Rows "Rows behind this number" lists for one number; the panel says how many rows there are in all. `0` = no limit. |
| `STUDIO_REPORT_MATRIX_MAX_CELLS` | `20000` | Cells (rows times columns) of one matrix on a report screen. A matrix over it is not drawn half: the screen says it is too large and asks for a narrower split or a filter. `0` = no limit. |
| `STUDIO_REPORT_EXPORT_MAX_ROWS` | `100000` | Rows of one export of a visual. An export over it is refused with a sentence, never cut. `0` = no limit. |
| `STUDIO_REPORT_EXPORT_MAX_BYTES` | `52428800` | Bytes of one export file (50 MiB). Over it the export is refused. `0` = no limit. |
| `STUDIO_REPORT_EXPORT_RPM` | `10` | Exports one person may start per minute in one app. |
| `STUDIO_REPORT_DELIVERY_MAX_RECIPIENTS` | `50` | People one report delivery (the `send_view` step) mails in one run; the rest are refused with a sentence. `0` = no limit. |
| `STUDIO_REPORT_DELIVERY_MIN_INTERVAL_MINUTES` | `60` | The shortest time between two deliveries of the same report (the `send_view` step of one screen, to the same people). A run inside that time mails nothing and says so in its result. A threshold mails once per crossing and is not held back by it. `0` = no minimum. |
| `STUDIO_REPORT_DELIVERY_ENABLED` | off | Switch for report delivery, threshold triggers and exports of a visual. Set to `1` to turn them on for the whole installation (an organisation can switch them off again in its settings). Nothing is mailed or downloaded while it is off. Matrices need no switch. A delivery rides on the schedule trigger, so `STUDIO_APP_TRIGGER_MIN_INTERVAL_SECONDS` is its shortest interval. |
| `STUDIO_MEASURE_EXPR_MAX_LENGTH` | `2000` | Characters of a measure's row expression or calculation. Longer is refused with the variable's name. A bound against a runaway parse: `0` and any larger value mean the hard ceiling of `100000`, never no limit. |
| `STUDIO_MEASURE_EXPR_MAX_DEPTH` | `32` | Levels of nesting in such an expression, counted in the parser's grammar (one bracket is about eight levels). Deeper is refused with the variable's name. The parser recurses per level, so `0` and any larger value mean the hard ceiling of `256`, never no limit. |
| `STUDIO_MEASURE_EXPR_MAX_NODES` | `400` | Parts (numbers, names, operators, calls) of such an expression. More is refused with the variable's name. `0` and any larger value mean the hard ceiling of `20000`, never no limit. |
| `STUDIO_QUERY_PREVIEW_MS` | `5000` (5 seconds) | The same for the first rows of a step in the App Studio query editor, which answer while the person waits. `0` = no limit. |
| `STUDIO_WH_STATEMENT_TIMEOUT_MS` | `120000` (2 min) | The same for one statement that loads or refreshes an App Studio table in bulk. `0` = no limit. |
| `STUDIO_WH_ENABLED` | off | `1` (or `true`, `on`, `yes`) turns on loading data at scale in App Studio: raw tables, sources that load them, and the background runs that do it. Off, a new raw table or a load is refused with a sentence that names this value, and every table already loaded stays readable. Data in a raw table is readable by the server; an organisation with zero-knowledge encryption keeps it off until an administrator of the organisation accepts that declaration on the **Sources** tab (logged in the audit list). Needs `STUDIO_APP_ENGINE=pg`. See [Loading data at scale](../studio/apps-warehouse.md). |
| `STUDIO_WH_TICK_MS` | `5000` | How often a server process looks for queued App Studio data runs (loads, and the go-live checks), in milliseconds. At least 250. |
| `STUDIO_WH_WORKERS` | `2` | Data runs (loads and previews) one server process runs at once. `0` = no limit of its own (the per-app and per-organisation caps still hold). |
| `STUDIO_APP_GOLIVE_WORKERS` | `1` | Go-live checks one server process runs at once, apart from the data runs; they never wait behind a load. `0` = no limit of its own. |
| `STUDIO_WH_JOBS_PER_APP` | `2` | Loads of one App Studio app that run at once, over all server processes; one table never has two at the same time. A run that has to wait shows why in the run list. `0` = no limit. |
| `STUDIO_WH_PREVIEW_JOBS_PER_APP` | `2` | The same for previews of a source. `0` = no limit. |
| `STUDIO_WH_JOBS_PER_ORG` | `4` | Data runs of one organisation that run at once, over all its apps. Go-live checks do not count. `0` = no limit. |
| `STUDIO_WH_MAX_RUN_MS` | `21600000` (6 hours) | How long one data run may take from its first start; a longer run fails with the code `max_run_time`. A run that stopped half-way starts again from its last saved page. `0` = no limit. |
| `STUDIO_WH_MAX_ATTEMPTS` | `5` | How often one data run is started again (after a stopped server, or a source that answered "too many requests" or "unavailable") before it fails with the code `too_many_attempts`. `0` = no limit. |
| `STUDIO_WH_RUN_RETENTION_DAYS` | `90` | Days a finished data run stays in the run list. `0` = keep them. |
| `STUDIO_WH_CHUNK_ROWS` | `5000` | Rows a load writes in one transaction. A smaller number holds locks for less time; a larger one loads faster. At least 1. |
| `STUDIO_WH_DELETE_GUARD_PERCENT` | `50` | Share of the live rows of a raw table, in percent, that one full load with `deletes: "reconcile"` may mark as deleted. A source that suddenly answers with fewer rows (an expired login, a changed filter) then fails its run with the code `delete_guard` and a sentence that names this value, and no row is marked. `0` = no guard. |
| `STUDIO_WH_REJECT_DAYS` | `14` | Days the rows a load refused (the key, the field and the cell's text) are kept to show why. `0` = keep them. |
| `STUDIO_WH_MAX_ROWS_PER_TABLE` | `50000000` | Rows one raw table may hold. A load that reaches it stops with a sentence that names this value; the rows written before stay. `0` = no limit. |
| `STUDIO_WH_MAX_DB_BYTES` | `53687091200` (50 GB) | Size of the raw tables (and what is built from them) of one App Studio app. Apart from `STUDIO_APP_MAX_DB_BYTES`, which counts the app's own tables. `0` = no limit. |
| `STUDIO_WH_MAX_DB_BYTES_PER_ORG` | `214748364800` (200 GB) | The same over all apps of one organisation. `0` = no limit. |
| `STUDIO_WH_MAX_TABLES` | `100` | Raw tables and model tables together in the data model of one App Studio app. The app's own tables keep their cap of 50. A save, and an import of an app another installation made, above it is refused with a sentence that names this value. `0` = no limit. |
| `STUDIO_WH_MAX_FIELDS_PER_RAW_TABLE` | `300` | Fields of one raw table or model table (an app table keeps its cap of 100). Refused the same way. `0` = no limit. |
| `STUDIO_WH_MAX_LOAD_SOURCES` | `20` | Sources that load raw tables in one data model; they count among the model's 50 connectors as well. Refused the same way. `0` = no limit. |
| `STUDIO_WH_MAX_DATA_MODEL_BYTES` | `4194304` (4 MB) | Size of the data model of an app that has raw tables or sources, as JSON. Refused the same way. Measured: a model at the table, field and source limits takes about 3.4 MB, the largest model of the built-in templates 17 KB (see Studio → Loading data at scale). `0` = no limit. |
| `STUDIO_WH_AI_ROWS` | `20` | Rows of a raw table or a source the App Studio builder's AI model gets in one answer. Columns that hold personal data go as a profile (their kind and counts), not their values, unless the app's owner turns their values on for that source or table on the **Sources** tab (logged in the audit list). `0` = no limit. |
| `STUDIO_WH_INSPECT_ROWS` | `200` | Rows of a source read to inspect it (column types, key and cursor proposals, personal columns) and for a trial run, and rows of a model table's steps shown in its preview. `0` = no limit (the source's first page; for a preview, what one statement of the app engine answers). |
| `STUDIO_QUERY_MAX_STEPS` | `100` | Steps in the recipe of one model table (the steps that build it from raw tables). A save, and an import of an app another installation made, above it is refused with a sentence that names this value. `0` = no limit. |
| `STUDIO_QUERY_PIVOT_MAX_COLUMNS` | `50` | Values one "turn values into columns" step of a model table turns into columns (each a new column). The query editor offers at most this many of the values it finds in the preview, and a save above it is refused. `0` = no limit. |
| `STUDIO_QUERY_MAX_TEXT` | `10000` | The longest text a formula in a recipe makes with `lpad` or `concat`: the length of `lpad` is a whole number written in the formula, at most this, and a `concat` is cut here, so columns that join each other step after step cannot grow without end. `0` = no limit. |
| `STUDIO_QUERY_COUNT_ROWS` | `100000` | Rows the query editor counts per step to say how many rows a step leaves. A step with more says "more than" this number instead of a made-up one. `0` = count every row. |
| `STUDIO_QUERY_PROFILE_ROWS` | `100000` | Rows of a step the query editor reads for the profile of its columns (filled, empty, different, smallest, largest, most frequent values). A step with more is profiled on its first rows and the screen says so. `0` = every row. |
| `STUDIO_QUERY_PROFILE_COLUMNS` | `100` | Columns of a step the profile covers; the screen says how many it left out. `0` = every column. |
| `STUDIO_QUERY_QUARANTINE_ROWS` | `200` | Rows of the quarantine (values a load of the raw data could not store) the query editor lists; the counts per column cover them all. They are kept as long as `STUDIO_WH_REJECT_DAYS` says. `0` = list every row. |
| `STUDIO_WH_REGISTER_SCAN_ROWS` | `200` | Rows of a raw table the personal-data register of the Data area reads when its owner asks it to look for personal values in the columns nobody decided about yet. The answer names the columns and their kind, never a value. `0` = every row. |
| `STUDIO_WH_ACTIVITY_HELD_DETAILS` | `20` | Model tables whose held rows the Activity list of the Data area reads in detail (rows changed, new and gone, what the new rows have in common, up to three example rows); the others only say that rows wait. `0` = every one. |
| `STUDIO_QUERY_AI_ENABLED` | off | `1` (or `true`, `on`, `yes`) turns on the assistant in the query editor: the tools that let the builder chat look at the steps of a model table (a few rows and the profile of its columns, personal columns as counts only), check a new column over the whole column and, after the owner confirms in the chat, save the steps. Off, those tools refuse and nothing of a recipe goes to the AI model provider; a column found from rows a person typed is searched by code on the server and stays available. Needs `STUDIO_WH_ENABLED`. Every answer that sends rows to the model provider is written to the audit list (the table and how many rows, never a value). |
| `STUDIO_QUERY_EXAMPLES` | `20` | Rows with a typed result one request to find a formula from examples may carry; more are ignored. `0` = as many as the request body allows. |
| `STUDIO_QUERY_SUGGEST_CANDIDATES` | `50000` | Formulas the search for a column from given results builds before it stops (the answer says it stopped early). `0` = as many as the longest formula allows. |
| `STUDIO_WH_SWAP_LOCK_TIMEOUT_MS` | `2000` (2 seconds) | How long a refresh of a model table waits for the table to be free before its new rows take the place of the old ones (screens reading it hold it for a moment). It then tries again, see the next value. `0` = wait as long as it takes. |
| `STUDIO_WH_SWAP_ATTEMPTS` | `5` | How often a refresh tries to put its new rows in place while the table is in use, waiting a little longer each time; after the last the refresh fails with the code `swap_busy` and the table keeps its previous rows. At least 1. |
| `STUDIO_WH_REFRESH_SLICE_ROWS` | `50000` | How many rows of its first table one slice of a model table's refresh reads, when the steps keep each row on its own (from, filter, derive, join); a grouping, a union or a dedupe fills in one statement. Each slice is its own transaction. `0` fills every refresh in one statement. |
| `STUDIO_WH_REFRESH_SLICE_MS` | `300000` | The most milliseconds one slice of a refresh may take; a slice that takes longer fails the refresh with the code `refresh_timeout` and the table keeps its previous rows. `0` leaves only the statement time-out of the transaction (`STUDIO_WH_STATEMENT_TIMEOUT_MS`). |
| `STUDIO_WH_PARTS_MIN_ROWS` | `100000` | A model table with at least this many rows refreshes in parts when its steps allow it: only the rows made from raw rows that changed since the last refresh (deleted ones included) are written into the live table, in one transaction, without building the table again. Steps that keep each row on its own, a join to a raw table, and one grouping, table of things or dedupe qualify; a union, two of those key steps, or a table that is not raw refresh whole. The run list of the table says which way each refresh ran and why. `0` = always whole. |
| `STUDIO_WH_PARTS_MAX_SHARE` | `50` | Share of a model table's rows, in percent, that may have changed for a refresh in parts; with more changed rows it refreshes whole. `0` = no cap. |
| `STUDIO_WH_PARTS_ANALYZE_SHARE` | `10` | A refresh in parts that writes more than this share of the table's rows, in percent, updates the database's statistics of the table afterwards. `0` = after every refresh in parts. |
| `STUDIO_WH_PARTITION_MIN_ROWS` | `5000000` | A model table of things that happened (it has a date, and is no table of things or picture in time) with at least this many rows is stored per month: one part per month of its date, so a question about a period reads only those months and a period rebuild swaps whole months in. Decided at each whole refresh. `0` = never. |
| `STUDIO_WH_PARTITION_MAX_PARTS` | `1200` | The most month parts such a table may have. A table whose rows fall in more months than this stays plain (the Speed panel says why), because the database plans slower over many thousands of parts. `0` = no cap. |
| `STUDIO_WH_PICTURE_KEEP_PERIODS` | `0` | Periods a picture in time keeps (a model table that keeps a picture of another table every day, week or month): each refresh keeps this many of the latest periods and removes older ones. `0` = keep every period. |
| `STUDIO_WH_REFRESH_WORK_MEM_MB` | `256` | Memory, in MB, one sort or grouping of a model table's refresh (whole, in parts or a period) may use before it works on disk (Postgres `work_mem`, for that transaction only). `0` = the database's own setting. |
| `STUDIO_WH_REFRESH_PARALLEL_WORKERS` | `2` | Parallel workers one statement of a model table's refresh may use (Postgres `max_parallel_workers_per_gather`, for that transaction only). How many refreshes of one app run at once is `STUDIO_WH_JOBS_PER_APP`. `0` = the database's own setting. |
| `STUDIO_WH_READ_RPM` | `120` | Reads of the **Sources** tab (sources, runs) and of the model tables (their list, the preview of their steps) per person and app per minute. `0` = no limit. |
| `STUDIO_WH_RUN_RPM` | `6` | Inspection, trial and loading of saved sources and model refresh requests per person and app per minute. Set to `0` for no limit. |
| `STUDIO_WH_DB_CHECK_RPM` | `4` | Checks of a new database account per person and app per minute. Set to `0` for no limit. |
| `STUDIO_WH_DB_CATALOG_RPM` | `18` | Requests for tables and columns on saved connections per person and app per minute. Set to `0` for no limit. |
| `STUDIO_WH_WIZARD_RPM` | `18` | Source wizard requests per person and app per minute. Each table uses three requests for inspection, trial and saving. Set to `0` for no limit. |
| `STUDIO_WH_CHANGE_RPM` | `30` | Confirmations and pauses of sources, and rebuilds of a period of a model table, per person and app per minute. `0` = no limit. |
| `STUDIO_WH_ERASE_RPM` | `10` | Requests to erase rows from a raw table (by key or by person) per person and app per minute. `0` = no limit. |
| `STUDIO_WH_DECLARATION_RPM` | `20` | Reads and acceptances of the warehouse declaration per person and organisation per minute. `0` = no limit. |
| `STUDIO_WH_VIEW_AS_RPM` | `20` | **View as** in Access and privacy (each call counts the rows of every table for a role or member) per person and app per minute. `0` = no limit. |
| `STUDIO_WH_MIN_POLL_SECONDS` | `60` | The least number of seconds between two loads of a source by its schedule, however short the schedule says. A table that is loaded by polling is never live: it is behind by the interval plus the time of the run. `0` = no floor. |
| `STUDIO_WH_GROUP_MIN_UPSTREAM_MINUTES` | `15` | Until refreshes by period exist: a table that groups its rows and refreshes right after its input loads is refused when a source it reads from loads (or takes pushed rows) more often than this many minutes, with a sentence that names this value. `0` = no gate. |
| `STUDIO_WH_DB_STATEMENT_TIMEOUT_MS` | `120000` (2 min) | How long the database of a database source may take for one read. `0` = no limit. |
| `STUDIO_WH_DB_MAX_BYTES` | `134217728` (128 MiB) | The most data one read of a database source may bring (one page). A larger answer fails the load with a sentence. `0` = no limit. |
| `STUDIO_WH_DB_PAGE_ROWS` | `5000` | Rows one page of a database source reads. At least 1. |
| `STUDIO_WH_DB_ALLOWED_HOSTS` | empty | Comma list of database servers (host names) that a database source may reach even when they are on a private network address and `DEPLOYMENT_MODE` is `cloud`. |
| `STUDIO_WH_DB_ALLOW_PRIVATE_HOSTS` | off | `1` lets a database source reach private network addresses in cloud mode too. On a self-hosted server they are always allowed. Link-local and cloud-metadata addresses are refused in every mode. |
| `STUDIO_WH_DB_BLOCKED_HOSTS` | empty | Comma list of `host:port` pairs a database source may never reach, besides Bee Flow's own database, Redis, the sidecars (the privacy guard, the classifier, the reranker, the document converter, the search service) and the object store, which are always refused, by address and port. |
| `STUDIO_WH_DB_ALLOW_OWN_SERVER` | off | `1` lets a database source read ANOTHER database on the same PostgreSQL server as Bee Flow's own databases (a business database that shares the server). The core database and the app databases themselves stay refused, as does everything else of Bee Flow's own. Anyone who may save a PostgreSQL connection can then point a source at any other database on that server, so turn it on only when they are all trusted with that server. |
| `STUDIO_WH_INBOX_RPM` | `600` | Deliveries one address of a pushed source takes per minute, over all server processes with Redis. `0` = no limit. |
| `STUDIO_WH_INBOX_IP_RPM` | `1200` | Requests one caller may send to the addresses of pushed sources per minute, before the address is looked at. `0` = no limit. |
| `STUDIO_WH_INBOX_BODY_MAX_BYTES` | `1048576` (1 MiB) | The largest body of one delivery to a pushed source. `0` = no limit. |
| `STUDIO_WH_INBOX_MAX_EVENTS` | `1000` | Rows (events) in one delivery to a pushed source. `0` = no limit. |
| `STUDIO_WH_INBOX_MAX_PENDING` | `1000000` | Events of one app that wait to be applied; a delivery past it is answered 429 `inbox_full`. `0` = no limit. |
| `STUDIO_WH_INBOX_MAX_CELL_CHARS` | `20000` | Characters kept of one text value of an event. `0` = no limit. |
| `STUDIO_WH_INBOX_PAGE_ROWS` | `5000` | Events one load of a pushed source reads at a time. At least 1. |
| `STUDIO_WH_INBOX_DAYS` | `7` | Days an event that no load applied is kept before it is dropped (the erase register lists the inbox as a copy). `0` = keep it until applied. |
| `STUDIO_APP_MIGRATION_STATEMENT_TIMEOUT_MS` | `600000` (10 min) | How long one statement may take while the server moves an App Studio app from SQLite to Postgres at start (creating an index on a large table is the slow one). An app whose move runs into it stays on SQLite and is tried again at the next start. The same limit holds for one statement of `scripts/restoreStudioComputedFields.js` (computing a restored field for every row of a large table). `0` = no limit. |
| `STUDIO_COMPUTED_CONVERT_LOCK_TIMEOUT_MS` | `15000` (15 seconds) | How long the server waits for a table when it converts the stored computed fields of an App Studio table that are still generated columns to plain columns kept by a trigger (a one-time step for tables made by an older version; it runs at start, and before the first data model change of an app that start did not reach). When a table is busy for longer, the conversion of that app's tables stops there: the tables converted before it are put back as they were and released at once, every table keeps working as it is, and the conversion is tried again at the next start or the next data model change. `0` = wait as long as it takes. |
| `STUDIO_MAIL_IMPORT_SAMPLE_ROWS` | `500` | Rows of an attached file that the App Studio mailbox connector's type detection reads when it proposes a table for the file (**Create a table from this file**). `0` = the default. See [Mailbox apps](../studio/mailbox-apps.md#see-the-file-first-and-make-a-table-from-it). |
| `STUDIO_MAIL_IMPORT_PREVIEW_ROWS` | `20` | Rows of an attached file that **Show the newest file** shows. `0` = the default. |
| `STUDIO_MAIL_SAMPLE_MESSAGES` | `10` | Messages that **Test it** on a mailbox connector reads and shows. `0` = the default. |
| `STUDIO_MAIL_IMPORT_LOG_KEEP` | `200` | Files per mailbox connector that the import log remembers (the "Imported files" list in the connector settings): the newest are kept, older ones are dropped. `0` = keep all. |
| `FIREBIRD_ALLOW_PRIVATE_HOSTS` | off | `1` allows a private or loopback Firebird host on `DEPLOYMENT_MODE=cloud`. Self-hosted allows them already. Link-local and cloud-metadata addresses are always refused. |
| `FIREBIRD_ALLOWED_HOSTS` | empty (any) | Comma-separated host names a Firebird connection may use. |
| `CMS_DOCUMENT_MAX_MB` | `25` | Largest document (PDF, `.docx`, `.xlsx`, `.pptx`) the website CMS accepts for download through an upload URL of the CMS MCP server, in MB. `0` = no limit. The admin uploader in the browser stays at 25 MB for every file. |
| `OFFICE_PACKAGE_MAX_ENTRIES` | `10000` | Files inside one office package (.docx) before a parser opens it. `0` = unlimited. |
| `OFFICE_PACKAGE_MAX_INFLATED_BYTES` | `268435456` (256 MB) | All parts of one office package together, unpacked. `0` = unlimited. |
| `OFFICE_PACKAGE_MAX_PART_BYTES` | `67108864` (64 MB) | One part of an office package, unpacked. `0` = unlimited. |
| `OFFICE_EDIT_MAX_FILE_BYTES` | `52428800` (50 MB) | Largest Office file (.xlsx, .docx, .pptx and their macro-enabled versions) that is opened to be read or changed in place. `0` = unlimited. |
| `OFFICE_EDIT_MAX_OPS` | `200` | Changes in one edit of an Office file. `0` = unlimited. |
| `OFFICE_EDIT_TIMEOUT_MS` | `30000` (30 s) | How long reading or changing one Office file may take. It runs in a document parse worker (`DOCUMENT_PARSE_MEMORY_MB` applies) and is stopped at this deadline. `0` = no deadline: the work runs on the server's main thread. |
| `OFFICE_INSPECT_MAX_CHARS` | `40000` | Characters in one page of what the AI reads about an Office file (its structure, cells or text); the rest comes in later pages. `0` = unlimited. |
| `OFFICE_INSPECT_MAX_ROWS` | `200` | Rows (cells view) or items in one such page. `0` = unlimited. |
| `OFFICE_EDIT_MAX_VERSIONS` | `20` | Changed versions of one Office file kept per conversation. `0` = unlimited. |
| `PDF_EDIT_MAX_PAGES` | `5000` | Pages a PDF may have (before and after the change) for the AI to replace, insert, delete, move or rotate its pages in a chat. `0` = unlimited. |
| `PDF_EDIT_MAX_COPIED_PAGES` | `500` | Pages one such edit copies into the PDF from other files (a rendered designed document or another PDF of the chat). `0` = unlimited. |
| `PDF_TEXT_MAX_PAGES` | `200` | Pages the AI searches for a text it changes in place in a PDF (`replace_text`) when it names no page; a longer PDF needs the page named. `0` = unlimited. |
| `OFFICE_EDIT_MAX_TARGETS` | `2000` | Objects one operation of an Office edit may change, counted after its target is expanded: shapes of a PowerPoint file ("all slides", "every title") and paragraphs of a Word file ("every heading", "all"). An Excel edit names its cells by range and is not counted. `0` = unlimited. |
| `OFFICE_EDIT_MAX_IMAGES` | `10` | Different pictures one edit may put into an Office file. `0` = unlimited. |
| `OFFICE_IMAGE_MAX_LONG_EDGE` | `2560` | Pixels on the long side of a picture put into an Office file; a larger picture is scaled down first. `0` = unlimited. |
| `OFFICE_IMAGE_MAX_BYTES` | `2097152` (2 MB) | Size of one such picture after it is re-encoded (and made smaller where needed). `0` = unlimited. |
| `SHEET_CHAT_READ_MAX_CELLS` | `2500` | Filled cells of a Bee Flow spreadsheet the chat reads in one `document_read` of a range (whole rows; it is told how to read on). Finding, replacing, counting and paging through rows run on the server over the whole tab and are not limited by this. `0` = unlimited. |
| `OFFICE_GRID_MAX_ROWS` | `200` | Rows of an Excel sheet the file panel beside the chat loads at a time; it loads more as the person scrolls. `0` = the whole sheet at once. |
| `VIEW_PAGES_MAX_PER_CALL` | `4` | Pages of a PDF (or Office file) the AI can see as pictures in one look (`view_file_pages`, only for models that see pictures). A contact sheet of up to 9 pages counts as one picture. |
| `VIEW_PAGES_MAX_PER_TURN` | `6` | Page pictures one answer of the AI may use in all. `0` = unlimited. |
| `VIEW_PAGES_LONG_EDGE` | `1024` | Long side of a page picture in pixels (slides, landscape pages, pages with little text). |
| `VIEW_PAGES_TEXT_LONG_EDGE` | `1568` | Long side of a picture of a portrait page full of text, so small print stays readable. Close-ups use it too. |
| `VIEW_PAGES_REGION_MAX_SCALE` | `6` | The most a close-up of part of a page is enlarged. |
| `VIEW_PAGES_MAX_PIXELS` | `4000000` | Pixels of one page picture; a larger one is drawn smaller. |
| `VIEW_PAGES_TIMEOUT_MS` | `30000` (30 s) | How long reading or drawing pages of one file may take. It runs in a document parse worker (`DOCUMENT_PARSE_MEMORY_MB` applies). `0` = no deadline: the work runs on the server's main thread. |
| `VIEW_PAGES_MAX_FILE_BYTES` | `52428800` (50 MB) | Largest file whose pages are drawn, or whose pictures are taken out. `0` = unlimited. |
| `FILE_IMAGES_MAX_PER_CALL` | `20` | Pictures one `extract_file_images` call takes out of a file and keeps. `0` = unlimited. |
| `DOCUMENT_REVIEW_MAX_RENDERS` | `3` | PDFs the chat may make of one document in one turn (`document_download` with format `pdf`, its review loop included). After that the AI delivers what it has and says what is still off. `0` = unlimited. |
| `DOCUMENT_FACTS_CHECK_MAX_CHARS` | `200000` | Characters of the original file and of the new document that the fact check of a rebuilt document compares (amounts, names, dates, conditions). |
| `SPREADSHEET_TOOL_MAX_RULES` | `200` | Number formats, conditional formatting rules and charts the chat's Excel tool (`create_spreadsheet`) takes per sheet, each. More is refused with a message the AI can act on. `0` = unlimited. |
| `OFFICE_FORMULA_EVAL_MAX_CELLS` | `200000` | Cells of one Excel sheet up to which Bee Flow computes formula results itself: for the file panel's grid when a formula has no stored result, and as the stored result after the AI changes a workbook (Excel computes them again when it opens the file). A larger sheet shows such formulas as their formula text. `0` = unlimited. |
| `VIEW_PAGES_RENDER_WAIT_MS` | `30000` (30 s) | How long one look at the pages of a Word, Excel or PowerPoint file waits for the converter to draw it, when it has not drawn that version yet (a version the AI made a moment ago). `0` = no waiting: a version that is not drawn yet gives no pictures. |
| `CHAT_DRAFT_FILE_TTL_HOURS` | `24` | A Word, Excel or PowerPoint file a person opens beside the chat before sending it is kept this long under their own files for the preview (deleted at once when the message is sent or the file is taken out). `0` = until sent or taken out. |
| `CHAT_DRAFT_FILE_MAX_PER_USER` | `20` | Such files one person holds at once; the oldest goes first. `0` = unlimited. |
| `CHAT_DRAFT_FILE_MAX_BYTES` | `15204352` (14.5 MB) | Largest such file, the same as a file in a chat message. |
| `CHAT_DRAFT_FILE_RPM` | `30` | Such files one person may keep per minute. `0` = unlimited. |
| `DOCUMENTS_FILE_MAX_MB` | `50` | Largest Word, Excel, PowerPoint, PDF or picture file that can be added to Documents as a file (an upload, an import, a file saved from a chat), and largest version stored of one (a change in a chat, a restore). Each version of a file counts on its own; versions follow `OFFICE_EDIT_MAX_VERSIONS`. `0` = unlimited. |
| `DOCUMENTS_FILE_MAX_PER_USER` | `10000` | Files in Documents one person may own. `0` = unlimited. |
| `DOCUMENTS_FILE_SEARCH_WINDOW` | `1000` | Under encryption the names of files in Documents are sealed, so a name search opens the names of this many of the reader's most recently changed files and matches those, and a list sorted by name opens this many of its most recently changed files to sort them (the others follow at its end). `0` = every file. |
| `OUTBOUND_HTTP_TIMEOUT_MS` | `30000` (30 s) | How long an outbound HTTP call of the server (an integration, an OAuth token exchange, a sidecar such as the guard or search service) may take when the code sets no time-out of its own. Streams and downloads count only the wait for the answer, not the body. `0` = no time-out. |
| `LEGACY_MCP_TOKEN_MAX_AGE_DAYS` | `365` | MCP access tokens that carry no expiry of their own stop working this many days after they were created. `0` = no limit. |
| `CMS_REACT_SOURCE_MAX_BYTES` | `200000` | Largest source (bytes, UTF-8) of a website React component block the server compiles on save. A bigger source is stored with a compile error and the block renders nothing. `0` = unlimited. |

## Workflow components and internal addresses

A workflow component (the n8n webhook, YouTrack, AFAS, the e-mail sender and the others) runs
as a process in the server's network and connects where its inputs tell it to. By default a
component may not reach a private, loopback, link-local or cloud-metadata address. That is
checked twice:

- before the run, an input that is an `http(s)` URL on such a host is refused:
  `Input "<name>" points at a private or internal address, which a component may not call.`
- inside the component's process, every connection it opens is checked again, so an SMTP
  host, a host name that resolves to an internal address and a name that changes its answer
  after the first check are refused as well:
  `Refusing to connect to a private or internal address (<host>)`.

| Variable | Default | Purpose |
|----------|---------|---------|
| `COMPONENT_ALLOW_PRIVATE_HOSTS` | empty (refuse) | Hosts a component may reach although they are private: a comma-separated list, each host written exactly as the component is given it (`n8n.lan,smtp.lan`; an address when the component is given an address). `1`, `true` or `*` allows every private address. |

Set it when your n8n, YouTrack or mail relay is on a private network. Two hosts need no
entry: the caller's own Nextcloud (which follows `NEXTCLOUD_ALLOW_PRIVATE_HOSTS`) and the
host of an outbound proxy set with `HTTP_PROXY` / `HTTPS_PROXY`.

:::warning Whole deployment, every user
The setting is not per organisation. With `1`, any signed-in user can make a component call
an internal address of your network. Prefer the list.
:::

The Compose files pass the variable through to the server; restart the server after a change.

## Switches that relax a safety default

Each of these turns a protection off for the whole deployment, not for one organisation or
one user. Leave them unset unless the row describes your situation.

A variable must reach the server process to count, and the Compose files pass through only
what is in the server's `environment:` list. That list has `NEXTCLOUD_ALLOW_PRIVATE_HOSTS`,
`COMPONENT_ALLOW_PRIVATE_HOSTS` and `FIREBIRD_ALLOW_PRIVATE_HOSTS`. It does not have
`KB_ALLOW_PRIVATE_HOSTS`, `N8N_ALLOW_INSECURE_TLS` or `LICENSE_ALLOW_BUNDLED_KEY`: for those,
add a line such as `- KB_ALLOW_PRIVATE_HOSTS=${KB_ALLOW_PRIVATE_HOSTS:-}` to the server service
in a Compose override file, next to the value in `.env`.

| Variable | Default | What it relaxes |
|----------|---------|-----------------|
| `NEXTCLOUD_ALLOW_PRIVATE_HOSTS` | empty (refuse) | Lets the server call a Nextcloud on a private or loopback address. A comma-separated list of hosts allows exactly those; `1` allows every private address, for every Nextcloud address anyone on the server enters. Cloud-metadata addresses stay refused. It covers every call to Nextcloud alike: chat tools, user sync, the connector's address (`localhost`, a LAN address, or a name that resolves to one) and connected folders. Without it a connected folder answers `drive_address_refused`: a person reads that their administrator must allow it, a platform admin the host to list. See [Nextcloud on a private address](#nextcloud-on-a-private-address). |
| `COMPONENT_ALLOW_PRIVATE_HOSTS` | empty (refuse) | Lets workflow components reach private addresses; see [above](#workflow-components-and-internal-addresses). |
| `KB_ALLOW_PRIVATE_HOSTS` | off | `1` lets knowledge-base web sources fetch private addresses, for an intranet wiki. Only the exact value `1` counts. Cloud-metadata addresses and non-http(s) schemes stay refused. |
| `FIREBIRD_ALLOW_PRIVATE_HOSTS` | off | `1` allows a private or loopback Firebird host on `DEPLOYMENT_MODE=cloud`; see [Inbound and integration limits](#inbound-and-integration-limits). |
| `N8N_ALLOW_INSECURE_TLS` | off | `1` stops certificate verification for `https` calls to n8n, for a self-signed or internal n8n. Only the exact value `1` counts, and it is read once at start-up. The n8n API key travels over that connection. |
| `LICENSE_ALLOW_BUNDLED_KEY` | off | `true` lets a production server verify licence keys against a development public key file; see [Connecting to the license server](../licensing/server-deploy.md). |

### Nextcloud on a private address

The server makes every Nextcloud call itself, also when Nextcloud is connected through the
Nextcloud connector (the server calls the connector's address, which Nextcloud's AppAPI fronts).
When that address is private, list its host in `.env` next to the server's `docker-compose.yml`
and restart the server:

```bash
NEXTCLOUD_ALLOW_PRIVATE_HOSTS=nextcloud.lan          # one host
NEXTCLOUD_ALLOW_PRIVATE_HOSTS=nextcloud.lan,10.0.0.5 # several
```

The host is what the server connects to, without scheme or path (a port may be written and is
ignored). The installer writes it when it asked for a private Nextcloud. A platform admin who
opens a connected folder or the folder picker while the host is missing is shown the exact host
to list; [Folders from OneDrive and Nextcloud](../admin/drive-folders.md) describes what other
people see.

## Datatable storage limits

The storage envelope of datatables, per organisation (or per account, for personal tables). Each is an integer, has a generous default, and `0` means no limit. They keep one organisation from growing the shared database without bound; raise or remove them on a large server. A person who reaches one sees which limit it is and what to do: delete what they no longer need, or ask you to raise it.

| Variable | Default | Purpose |
|----------|---------|---------|
| `DATATABLE_MAX_TABLES_PER_SCOPE` | `200` | Tables people make: in Studio → Datatables, through an automation, an app, a form's answers or a linked Nextcloud table or spreadsheet. `0` = unlimited. |
| `DATATABLE_MAX_SHEET_TABLES_PER_SCOPE` | `2000` | Spreadsheet tabs in Documents. Each tab of a spreadsheet (one started in Documents, or a workbook opened in chat) keeps its cells in a table of its own; those count here, not on the table cap above. `0` = unlimited. |
| `DATATABLE_MAX_ROWS_PER_TABLE` | `100000` | Rows in one table. `0` = unlimited. |
| `DATATABLE_MAX_ROWS_PER_SCOPE` | `500000` | Rows across all tables, spreadsheet tabs included. `0` = unlimited. |
| `DATATABLE_MAX_MB_PER_SCOPE` | `256` | On-disk storage of all tables, spreadsheet tabs included, in MB. Once reached, no new rows, tables or spreadsheet tabs are added until something is deleted. `0` = unlimited. |
| `PROJECT_DOCUMENT_FOLDERS_MAX` | `500` | Folders in the Documents tab of one project. `0` = unlimited. |

The hourly datatable sweep (switched off with `DATATABLE_RETENTION_DISABLED`) also removes a spreadsheet tab's table that no document points at any more, a day after it was made: what is left when creating a spreadsheet or tab failed half-way. Tables people make, and the tabs of a deleted (archived) spreadsheet, are never removed by it.

### Table lookups by the AI

How much an AI reads from a table per lookup: an agent's `datatable_query` (on a datatable or an App Studio table it was granted) and the `lookup_table` tool of an App Studio AI step. Each is an integer and `0` means no limit.

| Variable | Default | Purpose |
|----------|---------|---------|
| `TABLE_LOOKUP_MAX_RESULT_CHARS` | `12000` | Characters of one lookup answer. Rows that do not fit are left out, and the answer says how many. An App Studio AI step stays under its own tool-result limit (7500) whatever this is set to. `0` = no limit. |
| `TABLE_LOOKUP_MAX_CALLS_PER_STEP` | `8` | `lookup_table` calls one App Studio AI step may make. Past it the model hears that the budget is used and answers with what it found. One call can hold up to 25 lookups. `0` = unlimited. |
| `TABLE_LOOKUP_COUNT_CAP` | `1000000` | Rows one lookup counts exactly for its total. A larger match is reported as "more than" this number, and a count that takes too long is reported as unknown. `0` = no limit. |
| `TABLE_LOOKUP_PROFILE_LIVE_ROWS` | `50000` | Rows an App Studio table may hold for the AI's `describe` (fill rate, value range and common values per column) to be computed on the spot. A larger table gets it in the background and the answer says so; a reader limited by a row rule always gets it under that rule, so above this size not at all. `0` = no limit. |
| `TABLE_LOOKUP_PROFILE_REFRESH_SECONDS` | `300` | Seconds between two background refreshes of one table's cached column profile after its data changed. Until then the AI gets the older profile, marked as such. `0` = no wait. |
| `TABLE_LOOKUP_PROFILE_QUIET_SECONDS` | `30` | Seconds an App Studio table must go without writes (record writes, imports, a derive run) before its column profile is made again in the background, so the AI's next tool description already has it. Only for tables above `TABLE_LOOKUP_PROFILE_LIVE_ROWS` rows or that have a profile already; a table written without pause still gets one after `TABLE_LOOKUP_PROFILE_REFRESH_SECONDS`. `0` = not after writes (the profile is then made at the AI's next look). |

## Code in App Studio apps

Studio builds React projects with TypeScript 7 and Vite 8. The browser draws each project or React
block in a sealed frame. An action's code step runs in a separate server isolate.
See [Code in apps](../studio/apps-code.md).

The Linux server image installs a restricted compiler launcher for x86-64 and ARM64. The host
kernel and container policy must allow Landlock and seccomp. If the launcher cannot apply its
restrictions, compilation stops. Published bundles remain available. On a Linux source checkout,
`npm ci` builds the launcher with a C compiler and Linux headers. Project files cannot configure
Vite, install npm packages or run scripts on the server. Studio includes local styles, images,
fonts and lazy chunks in the same versioned artifact.

| Variable | Default | Purpose |
|----------|---------|---------|
| `STUDIO_APP_CODE_ENABLED` | `1` | `0` (or `false`, `off`, `no`) turns React blocks and code components off on this server. React blocks are not drawn anywhere (editor, running app, public page, screenshot), code components are not drawn, and the AI builder cannot write either; their source stays stored. The server also reads the per-organisation `app_code` setting, which can only turn the feature off, never on against this server switch. It does not stop the code step of an action. |
| `STUDIO_APP_CODE_COMPONENTS_ENABLED` | `1` | `0` (or `false`, `off`, `no`) turns code components off on this server. The AI builder cannot create or change them, and they are not drawn; React blocks continue to follow `STUDIO_APP_CODE_ENABLED`. The switch also covers code screens and component tests. The per-organisation `app_code_components` setting can turn code components off for one organisation, but cannot turn them on against this server switch. Custom components can be used alongside native controls on one canvas; creating an app or screen has no mode picker, and existing apps are not converted. Code components are available in signed-in web apps. |
| `STUDIO_APP_CODE_BUILD_MS` | `30000` | How long one type check of a React block, or one build of an app's code, may run, in milliseconds; past it the compiler is stopped and the builder is told which setting stopped it. `0` = no time limit. |
| `STUDIO_APP_CODE_BUILD_MEMORY_MB` | `1024` | How much memory one type check or build may use, in MB, watched while it runs; past it the compiler is stopped. `0` = no limit. |
| `STUDIO_APP_CODE_BUILD_OUTPUT_BYTES` | `33554432` | Combined size limit in bytes for the executable Studio project, its manifest and its source map. Includes lazy chunks, CSS and embedded assets. |
| `STUDIO_APP_CODE_BUILD_CONCURRENCY` | `2` | How many type checks and builds run at once on one server process; the next waits for a free place. At least 1. |
| `STUDIO_APP_CODE_BUILDS_PER_MINUTE` | `30` | How many builds of app code one person may start per minute: a build by the AI builder, a definition save that needs a new build, and the type check before a data-model save each count one. Past it the builder is told to build again later, a save keeps its earlier build, and the check answers 429. `0` = no limit. |
| `STUDIO_APP_CODE_VENDORS_OFF` | (empty) | Comma-separated package names blocked across the installation, even after approval. A platform administrator manages the fixed catalogue in **Administration → Modules → App libraries**, without selecting an organisation. New `decimal.js` 10.6.0 (business decimal arithmetic) and `date-fns` 4.4.0 releases start disabled and require a successful test and explicit approval for that exact supplied release; previously shipped permissions remain in force. Arbitrary npm packages are not accepted, and this does not enable Node.js app code on the server. Revocation blocks new builds and restores that import the package; existing published bundles remain available. Run `app_code_types` to see which packages are available. |
| `STUDIO_APP_CODE_LIBRARY_BYTES` | `2097152` | The most bytes the files of one code library of an organisation may hold together (2 MiB); a save past it is refused with a sentence naming this value. `0` = no limit. Libraries are part of the code components switch (`STUDIO_APP_CODE_COMPONENTS_ENABLED`): off, nobody can create, change or release one. |
| `STUDIO_APP_CODE_LIBRARIES_PER_ORG` | `200` | How many code libraries one organisation keeps; a new one past it is refused with a sentence naming this value. `0` = no limit. |
| `STUDIO_APP_CODE_LIBRARIES_PER_APP` | `20` | How many libraries one app pins (the releases it imports as `@org/<name>`); the rest of a longer pin is dropped when the app is saved. `0` = no limit. |
| `STUDIO_APP_CODE_BYTES` | `16777216` | The most bytes the code files of one app may hold together (16 MiB); a write past it is refused with a sentence naming this value. `0` = no limit. |
| `STUDIO_APP_CODE_ARCHIVE_BYTES` | `5242880` | The largest archive of app code (a `.tar.gz`, as `app_code_export` gives it) that `app_code_import` takes, in bytes (5 MiB); a larger one is refused with a sentence naming this value. The files in it still count against `STUDIO_APP_CODE_BYTES`. An import is all or nothing: a file the rules refuse refuses the whole archive, and a failed write puts the code back as it was. `0` = no limit. |
| `STUDIO_APP_CODE_ARCHIVE_ENTRIES` | `2000` | The most entries (files, directories, headers) an archive of app code may hold for `app_code_import`; a larger one is refused whole with a sentence naming this value. `0` = no limit. |
| `STUDIO_APP_CODE_CALL_MAX_IN_BYTES` | `262144` | The largest call one code component may send to the page that runs it (a query, an event, a variable), as JSON, in bytes (256 KiB); a larger one is refused with the error `too_large`. The server hands this and the next four values to the browser with the app. `0` = no limit. |
| `STUDIO_APP_CODE_CALL_MAX_OUT_BYTES` | `1048576` | The largest answer a code component gets back, as JSON, in bytes (1 MiB); a larger one is the error `too_large`, never a cut answer. `0` = no limit. |
| `STUDIO_APP_CODE_CALLS_PER_SECOND` | `20` | Calls per second one code component may make; past it a call is refused with the error `rate`. `0` = no limit. |
| `STUDIO_APP_CODE_CALLS_IN_FLIGHT` | `8` | Calls of one code component that may wait for an answer at once; past it a call is refused with the error `busy`. `0` = no limit. |
| `STUDIO_APP_CODE_QUERY_PAGE_ROWS` | `1000` | The rows one page of a query from a code component holds; the code asks for the next page with the cursor it got. `0` = no limit. |
| `STUDIO_APP_CODE_ERROR_REPORTS_PER_MINUTE` | `30` | How many reports of failing code components one signed-in person's browser may send per minute (each a batch of at most 20, as classes only: the component, its build and what went wrong, never a message). They are counted per server process for the watch after going live; past the limit a report is refused with 429. `0` = no limit. |
| `STUDIO_APP_CODE_RPM` | `120` | Code step runs per minute per viewer and app (per page and IP on a public page). `0` = no limit. |
| `STUDIO_APP_CODE_INPUT_KB` | `1024` | The largest inputs one code step run is handed, as JSON, in KB. `0` = no limit. |

## Building an app with several AI agents

In Studio > Apps the assistant can divide a larger build among several AI agents. The coordinator
plans the work, assigns parts, checks the whole app and reports back. Each agent acts as the person
who started the run. Changes that need the owner's approval still wait for it.

**Team** is available by default. A person starts with one assistant and can select a team for an
app independently of the model. **Guide me** and **Plan first** wait for the person to approve
the plan. **Edit app** can start agents immediately unless the server requires approval.
**Just advise** makes no changes. Advice and requests with images use one assistant.

| Variable | Default | Purpose |
|----------|---------|---------|
| `STUDIO_APP_TEAM_BUILD_ENABLED` | `1` | `0` (or `false`, `off`, `no`) hides Team for every organisation and disables the team route. The per-organisation setting `app_team_build` can turn it off for one organisation. |
| `STUDIO_APP_TEAM_PARALLEL` | `4` | How many agents of one run work at the same moment; the next starts when one is finished. `0` = no limit. |
| `STUDIO_APP_TEAM_MAX_AGENTS` | `8` | The most agents one run has (the coordinator not counted). A plan with more parts gives the last agent the rest; when the limit is below the kinds of work a plan has (a data model, code, the parts, tests), one agent does several of them one after the other, down to `1`: one agent that does everything. `0` = no limit. |
| `STUDIO_APP_TEAM_FIX_ROUNDS` | `2` | How many rounds a failed check of the whole app goes back to the agent that owns the failing part. A round that changes nothing ends the rounds whatever this says. `0` = no limit. |
| `STUDIO_APP_TEAM_MAX_TOKENS` | `3000000` | Tokens (read and written, by all agents together) one run may use. Once reached no agent starts another model round and the model calls that are in flight are ended; finished parts stay saved, unfinished parts are left as they were, and the person is told. `0` = no limit. |
| `STUDIO_APP_TEAM_MAX_COST_CENTS` | `0` | The same ceiling as an estimated cost of one run, in cents of the currency the model is priced in. `0` = no limit. |
| `STUDIO_APP_TEAM_RUNS_PER_MINUTE` | `6` | Runs one person may start per minute; past it a start is refused with 429. `0` = no limit. |
| `STUDIO_APP_TEAM_REPLANS` | `3` | How many times a person may have a waiting plan changed before starting it. Past it the coordinator keeps the plan as it is and says so. `0` = no limit. |
| `STUDIO_APP_TEAM_ALWAYS_APPROVE` | `0` | `1` makes every plan wait for the person's start, also in the work mode "Change it right away": for an installation that wants a person's OK before several agents spend tokens. Off, the work mode decides. |
| `STUDIO_APP_TEAM_AGENT_TIER` | unset | Unset or empty: the coordinator picks the model tier of each agent in its plan, `fast` for light work, `thinking` for most building, `pro` (Deep Thinking; `deep_thinking` is read as the same tier) for hard work such as complex code or a tricky data model. A tier name from the tier mapping forces every agent onto that tier, whatever the coordinator picked; `same`: the agents use the tier of the person. The coordinator keeps the tier of the person. A tier the person may not use, or one this installation has no model for, falls back to the person's tier, and the run's card says so. Usage is recorded with the model each agent really used. |

## AI steps and automation concurrency

Limits for automations that call a model. Each is an integer, has a generous default, and `0` means no limit (the exception is `LLM_RATE_LIMIT_RETRIES`, where `0` means no retry). They protect the model provider's account and the server's memory, not the user: raise or remove them on a large installation. See [Reliable AI steps](../studio/ai-steps.md) for what they do from the builder's side.

| Variable | Default | Purpose |
|----------|---------|---------|
| `LLM_PROVIDER_RPM` | `600` | Requests per minute Bee Flow sends to one model connection (one provider URL with one key). A request over the limit waits until room frees up (the allowance refills steadily) instead of failing. `0` = unlimited. |
| `LLM_PROVIDER_TPM` | `2000000` | Estimated tokens per minute for one model connection, counted from the request size plus the room for the answer and corrected afterwards from the real usage. `0` = unlimited. |
| `LLM_RATE_LIMIT_RETRIES` | `4` | How many times a request is repeated after the provider answers "too many requests" or "overloaded", waiting as long as the provider asks. `0` = no retry: the first such answer fails the step. |
| `LLM_RATE_LIMIT_MAX_WAIT_MS` | `60000` | The longest single wait, in milliseconds, for a slot or a retry. A larger wait asked by the provider is cut to this. `0` = no cap. |
| `AUTOMATION_FOREACH_MAX_CONCURRENCY` | `4` | The most items an AI step without tools, or a data extraction step, runs at once when its "Run per item" list sets a concurrency. A step asking for more is held to this number. `0` = no cap beyond the number of items. |
| `AUTOMATION_AI_ENUM_MAX_VALUES` | `500` | The longest list of allowed values that one "Allowed values from a list" setting shows to the model. A longer list is not shown to the model at all (the server log says so); the answer is still checked against the whole list. `0` = unlimited. |
| `AUTOMATION_AI_CHECK_MAX_ERRORS` | `100` | The most problems collected while checking one AI answer. `0` = unlimited. |
| `AUTOMATION_AI_REPAIR_MAX_ERRORS` | `25` | The most failing places quoted back to the model in the single repair round. `0` = unlimited. |
| `AUTOMATION_AI_IMAGES_MAX` | `10` | The most images one AI step or data extraction step shows the model in one run (see [Images to AI](../features/automations.md#images-to-ai)). The images over the limit go as the text read from them. `0` = unlimited. |
| `AUTOMATION_AI_IMAGES_MAX_MB` | `20` | The most megabytes of images one AI step or data extraction step shows the model in one run, all images together. An image that does not fit goes as the text read from it. `0` = unlimited. |
| `COWORK_REVIEW_MAX_FOLLOWUPS` | `5` | How many times one piece of Cowork work may be continued after its owner answered a review the agent asked for ("Needs you" in Cowork). Each answer starts a follow-up run in the same conversation with the same tools; past this number the owner can still close the review, but not answer it with another follow-up. `0` = unlimited. |
| `COWORK_RUN_MAX_MINUTES` | `20` | How long one Cowork run may take, in minutes (1 to 240). When the limit passes, the model call in flight is cancelled, no further step starts, and the run closes as failed with that reason; a repeating item still moves on to its next moment. The clean-up that closes runs a stopped server left behind waits ten minutes longer than this limit, and never less than thirty minutes. |
| `COWORK_EVENT_MAX_PER_HOUR` | `30` | How many runs one Cowork item may start on events (after another cowork, a webhook call, a change in a table, a new file) in an hour. Past it, an event starts nothing and the skip is logged; 0 means no limit. |
| `COWORK_SANDBOX_MAX_CHILDREN` | `4` | How many scripts of Cowork plans may run at once on one server process. Each script runs in a child process of its own (with its own memory of up to 128 MB); the next one waits for a free place, and one that waits longer than 20 seconds fails its step with a message that the server is busy. At least 1. |
| `AGENT_WIZARD_SKILL_DRAFTS` | `5` | When an agent is made or refined with AI, the most new skills of one plan that get a structured draft (steps, rules, when to use it), each one extra model call. The new skills over the limit are created as plain skills with only their instructions (the server log says so). `0` = unlimited. |
| `A2UI_WIDGETS_ONLY_TIERS` | empty | Model tiers (names separated by commas, e.g. `fast,swarm`; `*` for every tier) whose chat turns get the card tools (table, chart, key figures, list and the like) without the free-form interface tool. That tool carries a long layout grammar on every request, and a small or self-hosted model fills in a card's fixed form more reliably than it writes a layout. Empty = every tier gets both. An interface an earlier turn drew with the free-form tool stays shown, but a turn on a listed tier cannot change it. |
| `CHAT_END_TURN_AFTER_CARD` | `1` | In the chat, a model round whose tool calls were all card tools (the `show_*` widgets, `show_ui`, `show_visual`) ends the turn when every card was shown and the answer already has text: no further model round runs for a closing sentence, and the prompt tells the model to write the text first and call the card last. A round that also ran another tool, a card that failed, or a card without any text before it is followed by a model round as before. Agents are not affected. `0` = a model round follows every card. |
| `CHAT_FILE_HISTORY_CHARS` | `160000` | Only for a model that cannot call tools: how many characters of earlier attached files a chat turn carries in full, newest file first. A file beyond it is replayed as its start and end. A model that can call tools gets no earlier file content at all: the turn lists the files and the AI reads what it needs with its read-file tool. `0` = unlimited. |
| `CHAT_FILE_READ_MAX_CHARS` | `40000` | How many characters one read of an earlier chat file returns at most (a page range, the pages that match a question, or the start). A longer range stops at a whole page and the AI is told where to continue. Larger means fewer tool calls and more tokens per read. `0` = unlimited. |
| `LLM_UNKNOWN_MODEL_MAX_OUTPUT` | `64000` | The longest answer, in tokens, asked of a model whose own output limit Bee Flow does not know (no provider catalog lists it, such as most self-hosted models), when a tier is set to "model maximum" or uses its built-in default. A number an admin typed into a tier is sent as is. Known models are always held to their own limit. At least 1024. |
| `CHAT_LENGTH_CONTINUATIONS` | `3` | How many times one chat answer that stopped at the model's output length limit is continued: the AI gets its partial answer back and writes the rest, and the pieces become one answer. When the continuations are used up, the answer says it stopped at the length limit and offers Continue. An answer cut off inside a tool call (a whole document in one call) is first tried once more with the model's maximum length. `0` = no continuation (0 to 20). |
| `CHAT_MADE_DOCUMENTS_LISTED` | `20` | How many of the documents a chat made itself (a page, a deck, the Documents copy of a Word file or workbook it built) each later turn of that chat names to the AI, newest first, so a follow-up changes the same document. `0` = all. |
| `CHAT_STEP_SOURCES_MAX` | `10` | How many web pages (title and address) one search or page-read step of a chat keeps with the answer, for the Sources row under it. `0` = all the step listed. |
| `CHAT_STEP_SUMMARY_ITEMS` | `5` | How many names of what a step listed (files, messages, rows) are kept with the answer, so an opened step reads the same after a reload. The count of all of them is always kept. `0` = all names. |

## Automatic model choice (Auto)

With **Auto**, Bee Flow picks the tier of a chat or agent turn itself. Inside a conversation it keeps the tier of the previous turn: every AI provider keeps its prompt cache per model, so a change of model sends the whole conversation again at the cache-write price, and the answer starts later. Auto moves to a heavier tier when a message clearly asks for it, and to a lighter one only when the cache is cold anyway. A short "yes, do it" after a heavier turn stays on that tier. Admins see what model switches still cost under Monitoring (`GET /api/usage/prompt-cache`, `auto_tier_switches`).

On a self-hosted runtime (Ollama, vLLM, llama.cpp, ...) Auto never moves a conversation to a lighter tier, because another model there can mean an unload and a load. If the tiers Auto may pick use different local models, all of them have to fit in memory at once, or a move up waits for a model to load.

| Variable | Default | Purpose |
|----------|---------|---------|
| `AUTO_TIER_STICKY` | `1` | `1`: an Auto conversation keeps its tier as described above. `0`: every turn picks its tier from its own message, as before. |
| `AUTO_TIER_DOWNGRADE_IDLE_MS` | `300000` | How long, in milliseconds, a conversation must have been quiet before Auto may move it to a lighter tier (the prompt cache lives about five minutes). A conversation whose prompt is below the model's cache minimum may move down at once. `0` = never move down because of a pause. |
| `AUTO_TIER_ESCALATE_MIN` | `0.6` | The score (0 to 1) the topic classifier service must give a heavier or different tier before Auto changes a conversation's tier on its word. The AI classifier and the fixed rules are not scored and always count. |
| `AUTO_TIER_STAGE_SWAP_MIN_PREFIX` | `4000` | Chat-local stages (only in a conversation started on the retired Flow tier): when a stage asks for a lighter tier than the model that is loaded and the conversation's prompt is above this many tokens, the stage stays on the loaded model. A stage that asks for a heavier tier always gets it. `0` = always swap. |

## Investigate (the research chat tier)

**Investigate** (the `swarm` tier, a beta) plans an investigation, runs a few researchers at once over the sources the chat may use (web search, the person's own knowledge bases, mail and files, the files in the conversation), checks their notes for gaps, and writes an answer with sources. The researchers only read: every tool call goes through the chat's own gates. Numbers: `0` means no limit unless the line says otherwise; an empty or invalid value gives the default.

| Variable | Default | Purpose |
|----------|---------|---------|
| `RESEARCH_MAX_STEPS` | `5` | Steps (sub-questions) in the first plan. |
| `RESEARCH_PARALLEL` | `3` | Researchers at work at the same time. `0` = every step at once. |
| `RESEARCH_WORKER_ROUNDS` | `6` | Tool rounds per researcher before it has to write its notes. |
| `RESEARCH_CALLS_PER_ROUND` | `4` | Tool calls per researcher round; the calls beyond it are refused. |
| `RESEARCH_REVIEW` | `1` | `1`: one gap check after the first round, which may add follow-up steps. `0`: no gap check. |
| `RESEARCH_FOLLOWUP_STEPS` | `2` | Follow-up steps the gap check may add. |
| `RESEARCH_MAX_MINUTES` | `10` | Time for the plan, the research and the gap check. After it no new step starts and the running researchers write their notes; 60 seconds later a researcher still running is stopped. The answer is always written. |
| `RESEARCH_MAX_TOKENS` | `1500000` | Input and output tokens of the plan, the researchers and the gap check together; reaching it stops the research the same way as the time limit. |
| `RESEARCH_WORKER_OUTPUT_TOKENS` | `8000` | Output tokens per researcher call, never above the tier's own limit. `0` = the tier's limit. |
| `RESEARCH_TOOL_RESULT_CHARS` | `12000` | Characters of one tool result a researcher reads back. |
| `RESEARCH_FINDINGS_CHARS` | `6000` | Characters of notes kept per step. |
| `RESEARCH_PREVIOUS_NOTES_CHARS` | `12000` | Characters of the previous investigation's notes in the same conversation that the plan and a follow-up answer get. |
| `RESEARCH_CONCURRENT_PER_USER` | `2` | Investigate turns one person may run at the same time, per server replica. |
| `RESEARCH_CLARIFY` | `1` | `1`: when a question can be read in clearly different ways, Investigate may ask first (with the questions card). `0`: it never asks and states its assumption instead. |

Each part of a run uses the model of a chat tier, so the cheap work runs on a cheap model and only the hard part on a heavy one. Set a variable to another tier key (`fast`, `thinking`, `deep_thinking`, `writer`, `custom:<id>`, ...); empty means the default. A tier the person's groups may not use, or one without a configured model, is passed over for the next one down: deep thinking, then thinking, then the Investigate tier's own model, then fast. A tier is also passed over when its model would take the conversation further than the Investigate tier's own model: a cloud model when the Investigate model runs on your own servers (the Privacy Shield scan was skipped for it), a tier without an EU model when EU mode routes the Investigate tier to one, or a model that cannot read the images in the turn. The Investigate tier's own model is always allowed.

| Variable | Default | Used for |
|----------|---------|----------|
| `RESEARCH_TIER_PLANNER` | `fast` | The plan. |
| `RESEARCH_TIER_REVIEWER` | `fast` | The gap check. |
| `RESEARCH_TIER_LOOKUP` | `fast` | A researcher on a step that finds and copies facts (rates, dates, the text of a rule). |
| `RESEARCH_TIER_ANALYSIS` | `thinking` | A researcher on a step that has to reason over what it finds (compare, apply a rule, reconcile sources). |
| `RESEARCH_TIER_WRITER` | `thinking` | The answer to a simple or normal investigation. |
| `RESEARCH_TIER_WRITER_COMPLEX` | `deep_thinking` | The answer to a complex investigation (several sides, legal or tax reasoning across rules, a decision with trade-offs). |
| `RESEARCH_TIER_WRITER_LIGHT` | `fast` | The answer when nothing had to be looked up, or when Investigate asks its questions first. |

Every model call of a run is a usage row of type `swarm` with the run's id (`swarm_run_id`) and the tier it ran on, so the per-type `swarm` limit of a subscription counts it and Monitoring adds a run up.

## Claude (Anthropic) requests

How the server shapes requests to Claude models. The defaults suit most installations.

| Variable | Default | Purpose |
|----------|---------|---------|
| `CLAUDE_THINKING_MIN_MAX_TOKENS` | `32768` | The least room a streamed Claude answer with thinking on gets, in tokens (thinking and answer together). A smaller tier or model setting is raised to this, because the thinking counts toward the same limit and a small one cuts the answer short. The room costs nothing by itself: only the tokens the model writes are billed. Never above the model's own output limit. `0` = no raise beyond 16384, the room a call that is not streamed always gets. |
| `CLAUDE_THINKING_DISPLAY` | `summarized` | `summarized` shows the model's reasoning in the reasoning panel; `omitted` leaves it out (the model still thinks and is billed the same, the first words of the answer come a little sooner). |
| `CLAUDE_KEEP_THINKING_TURNS` | `all` | How many earlier turns of reasoning the model keeps reading: `all`, a number, or `off` to leave it to the model's default. |
| `CLAUDE_CONTEXT_EDITING_DISABLED` | unset | `1` turns off Anthropic's context editing (clearing old tool results and reasoning from long conversations on Anthropic's side). |
| `CLAUDE_CLEAR_TOOL_USES_TRIGGER` | `120000` | From how many input tokens on Anthropic clears old tool results from a request (the five most recent stay, and so do the results of knowledge search and file, document and web page reads, which answers quote from). Each clear makes the next request rebuild its cache from that point, so a later, larger step is cheaper. `0` = never clear tool results. |
| `CLAUDE_CLEAR_TOOL_USES_AT_LEAST` | `20000` | The least number of tokens one clear must remove; a smaller clear is skipped. `0` = no minimum. |

## OpenAI and Azure OpenAI

| Variable | Default | Purpose |
|----------|---------|---------|
| `OPENAI_REASONING_HEADROOM_TOKENS` | `8192` | Extra output room for a reasoning model on OpenAI and Azure OpenAI, at medium effort (low gets half, high twice, xhigh three times, max four times). The output limit of a request counts the model's reasoning as well as its answer, so a short task (a one-word classification, a one-line summary) would otherwise spend its whole limit thinking and come back empty. The answer length a feature asks for is kept; this room is added on top, never past the model's own output ceiling. You pay only for the tokens the model really uses. `0` = no extra room. |
| `OPENAI_RESPONSES_STORE` | off | Set to `1` to let OpenAI store each request and answer (`store: true` on the Responses API), which OpenAI keeps as application state for at least 30 days. Off by default: Bee Flow keeps the conversation itself and sends the history with every request (prompt caching works the same), and the model's encrypted reasoning travels back with the next tool round. On, direct chat chains its turns through OpenAI (`previous_response_id`) and uploads less per turn. Azure OpenAI never stores, whatever this says. |

## Self-hosted model runtimes

How Bee Flow talks to a connected Ollama or vLLM server (see [Local models](../admin/local-models.md)).

| Variable | Default | Purpose |
|----------|---------|---------|
| `OLLAMA_KEEP_ALIVE_DEFAULT` | `30m` | How long Ollama keeps a model loaded after a request from Bee Flow, sent as `keep_alive` on every request: a duration (`30m`, `2h`) or seconds (`-1` keeps it loaded, `0` unloads it at once). Empty: nothing is sent and the Ollama server's own default (5 minutes, or its `OLLAMA_KEEP_ALIVE`) applies. |
| `LOCAL_VLLM_CACHE_SALT` | on | Bee Flow scopes the vLLM prefix cache to the organisation. App Studio also separates conversations and agent roles. Setting `0` removes this isolation and can expose timing differences between customers. Use this compatibility setting only on an isolated, single-tenant legacy vLLM server that rejects `cache_salt`. |

## Per-user spend budgets

Requests per minute one signed-in user may make on the routes that spend money or minutes on every call. Each is an integer with a generous default, counted fleet-wide when Redis is there, and `0` means no limit. A user over the budget gets a `429` with `Retry-After`.

| Variable | Default | Purpose |
|----------|---------|---------|
| `DIRECT_CHAT_RPM` | `60` | Chat turns (each a model call). |
| `IMAGE_GEN_RPM` | `30` | Images generated from the chat. |
| `AVATAR_GEN_RPM` | `10` | Avatars generated in Settings → Account (each one also counts against the person's image limit). |
| `CHAT_BUSY_RETRIES` | `3` | How often a chat round is tried again when the AI provider answers that it is busy (overloaded, 429, 503, 529), after the wait the provider asks for. `0` = never. |
| `CHAT_CONNECTION_RETRIES` | `1` | How often a chat round is tried again when the connection to the AI provider dropped before anything came back (after two seconds). `0` = never. |
| `CHAT_BUSY_RETRY_MAX_WAIT_MS` | `20000` | The longest single wait before such a new attempt. |
| `TRANSCRIPTION_UPLOAD_RPM` | `20` | Audio uploads for transcription. Checked before the file is read. |
| `NOTEBOOK_AI_RPM` | `30` | Notebook generations (summary, quiz, ai-fill). |
| `TEMPLATE_AI_RPM` | `20` | Template uploads, each of which starts the AI pipeline (context, knowledge base, parameters). |

These are a guard against bursts, per minute. How many images one person may make per hour, 24 hours, 7 days or 30 days is not an environment variable: an admin sets it per organisation, group and member, see [Image limits](../admin/users-and-groups.md#image-limits).

`IMAGE_MAX_PER_CALL` (default `4`) is the most images the AI makes in one request ("four variants"), never more than the person's image limit leaves; `0` means no cap beyond that limit.

## Teams meeting notes

Optional; empty means the default. For the limits, `0` means unlimited (for the probe timeout: no
timeout). See [Teams meeting notes setup](../integrations/teams-meeting-notes.md) for what the
tests and organisation-wide import do.

| Variable | Default | Purpose |
|----------|---------|---------|
| `TEAMS_DIAGNOSTICS_MIN_INTERVAL_SECONDS` | `10` | Seconds between two runs of the same Teams test by one person (the app registration test, the member test and the organisation-wide import test each have their own interval). A run within the interval gets a `429`. `0` = unlimited. |
| `TEAMS_DIAGNOSTICS_PROBE_TIMEOUT_MS` | `15000` | How long one Microsoft request of a Teams test may take before the check says it could not be tested. `0` = no timeout. |
| `TEAMS_TRANSCRIPT_WAIT_MINUTES` | `30` | With the Teams transcript as the source of meeting notes: minutes after a meeting that its recording waits for the Teams transcript before Bee Flow transcribes the recording itself. `0` = do not wait. |
| `TEAMS_DIAGNOSTICS_MAX_MEMBERS` | `2000` | Members listed in an organisation's Teams member overview; the overview says when there are more. `0` = unlimited. |
| `TEAMS_APP_IMPORT_MAX_SELECTED_USERS` | `5000` | Members an organisation admin may select for organisation-wide Teams import. `0` = unlimited. |
| `TEAMS_APP_IMPORT` | `1` | `0` switches organisation-wide Teams import (application permissions) off for the whole server. Not a limit: any other value leaves it available. |
| `TEAMS_MAX_RECORDING_BYTES` | `6442450944` (6 GiB) | Largest Teams recording video Bee Flow downloads. A bigger one fails as `recording_too_large`. An unset, `0` or non-numeric value means the default; there is no unlimited setting. The extracted audio has its own fixed 500 MB cap. |
| `NEXTCLOUD_MAX_RECORDING_BYTES` | `2147483648` (2 GiB) | Largest Nextcloud (Talk) recording Bee Flow downloads for meeting notes. A video recording is kept whole so the meeting player shows the picture; only its extracted audio goes to the transcription engine, with its own fixed 500 MB cap. A bigger download fails as `recording_too_large`. `0` = unlimited. |
| `MEETING_IMPORT_MAX_CONCURRENT_PER_USER` | `3` | Manual meeting imports (Teams, Google Meet) one user runs at once on one server process; more gets a `429`. `0` = unlimited. |
| `MEETING_IMPORT_MAX_CONCURRENT_PER_ORG` | `10` | The same per organisation. `0` = unlimited. |
| `MEETING_IMPORT_AUTO_MAX_CONCURRENT` | `3` | Automatic meeting imports one queue (Teams, Google Meet) runs at once on one server process. A long meeting holds one of them while it is transcribed; the others keep importing. `0` = unlimited. |
| `WHISPER_AZURE_POLL_TIMEOUT_MS` | unset | How long Bee Flow waits for an Azure Whisper batch transcription, in milliseconds. Unset or `0`: 30 minutes for Azure's queue plus the length of the audio, six hours at most (a two-hour meeting waits up to 2.5 hours). A transcription that is not ready by then ends the import as `timeout`. The temporary copy of the recording that Azure downloads is deleted when the transcription ends, and by an hourly sweep once it is older than the longest wait plus an hour. |

## Redis

| Variable | Default | Purpose |
|----------|---------|---------|
| `REDIS_URL` | (none) | Shared Redis for session caching and live updates across servers, e.g. `redis://redis:6379`. PostgreSQL keeps sessions and run history available during a Redis outage. Local progress continues while Redis reconnects. |
| `ONESPACE_ACTIONS` | `shared` in Kubernetes, `single` elsewhere | Choose `single` for one server process, `shared` for multiple processes or `read-only` for page reading alone. Shared mode needs Redis 6.2 or newer and the same `REDIS_URL` and `SESSION_SECRET` on all workers. Without a ready Redis connection, shared mode offers read-only access. Drain active turns before changing the mode or rotating secrets. |

## Service-to-service (sidecars)

| Variable | Default | Purpose |
|----------|---------|---------|
| `SERVICES_API_KEY` | (none) | Shared secret for calls to the bundled sidecars (guard-service, classify-service). The guard-service and classify-service require it: they enforce it on every request except `/health` and refuse to start without one (`./selfhost.sh` generates it). Set `SERVICES_ALLOW_OPEN=1` on them only to run open on a trusted network. Note it has **no** `GUARD_` prefix on that side. |
| `PII_SERVICE_URL` | (none — opt-in) | Guard-service base URL, e.g. `http://guard-service:8100`. Unset means PII detection is disabled entirely. |
| `PII_SERVICE_API_KEY` | falls back to `SERVICES_API_KEY` | Sent as `X-API-Key` to the guard; must match the guard's own `SERVICES_API_KEY`. |
| `PII_MEMORY_SCAN_CACHE_SECONDS` | `28800` (8 hours) | How long the server keeps the guard's answer for one remembered note (and for each fixed part of the memory block), so a chat turn only asks the guard about notes it has not seen. Kept per piece: a hash and the found positions, never the text or the value. Dropped earlier when the guard reports another engine. `0` = keep nothing. |
| `PII_MEMORY_SCAN_CACHE_MAX` | `5000` | How many of those answers one server process keeps (least recently used goes first). `0` = no limit. |
| `GUARD_SERVICE_URL` | (none — opt-in) | Sidecar health probe for `/api/guard/health`; returns `not-configured` when unset. |
| `GUARD_MAX_BODY_BYTES` | `33554432` (32 MiB) | On the guard-service: the largest request body it reads, checked before the JSON is parsed (a `413` above it). Sized above `GUARD_PII_HARD_MAX_CHARS` with room for JSON escaping. `0` = no bound. |

## Observability

| Variable | Default | Purpose |
|----------|---------|---------|
| `LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error`. An unrecognised value falls back to `info`. Applies to the JSON logs (`LOG_FORMAT=json`, the default in production). |
| `OTEL_ENABLED` | off | Set to `true` (or set an endpoint) to start the OpenTelemetry SDK. Fully off by default — zero overhead. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_HEADERS` | (none) | Where traces and metrics go: directly to OpenObserve, or — recommended for production — to an in-cluster OTel collector so the app never holds the OpenObserve secret. |
| `OTEL_SERVICE_NAME` | `beeflow-server` | Service name in the exported telemetry. |
| `USAGE_PUSH_ENABLED` / `OPS_PUSH_ENABLED` | off | Optional pushes of per-org usage rollups and ops-metric snapshots to OpenObserve. `USAGE_HASH_SALT` is **required** when usage push is on — it pseudonymises user ids. |

Telemetry is exported off the request path (background batch export, bounded
queues, swallowed errors), so a down or slow OpenObserve never affects Bee
Flow's latency or availability. The full knob list — including export timeouts
and backfill behaviour — is in `server/.env.example`; see
[Reference → Telemetry](../reference/telemetry.md) for the current state.

## Webpage full-tier runtime (optional)

The full-tier preview for webpage projects runs each project in a throwaway Docker container. It is **off by default** and starts only when `WEBPAGE_FULL_RUNTIME_ENABLED=1` and the server can reach a Docker daemon.

The container image, `ghcr.io/bee-flow/webpage-runner`, is **built outside this repository**: this repo contains no Dockerfile for it. The server picks the image in this order:

| Variable | Default | Purpose |
|----------|---------|---------|
| `WEBPAGE_RUNNER_IMAGE` | unset | Image to run. Wins over everything else; set it to use your own build or a private mirror. |
| `WEBPAGE_RUNNER_REGISTRY_IMAGE` | `ghcr.io/bee-flow/webpage-runner:latest` | Image the server pulls when `WEBPAGE_RUNNER_IMAGE` is unset and no local `beeflow-webpage-runner:local` image exists. |

If the image can neither be found nor pulled (for example on an air-gapped host), the preview does not start: the API answers `503 full_tier_unavailable` and the server log says `webpage-runner image unavailable. Set WEBPAGE_RUNNER_IMAGE.` Pull or load the image on the host first, then set `WEBPAGE_RUNNER_IMAGE`.

## In-process CPU models

Three models run inside the server process when nothing else is configured for
their task: the `bge-reranker-base` cross-encoder (KB search and web search
reranking), the `multilingual-e5-small` embedder and `whisper-base`
(transcription). Loading one builds an ONNX session on the main thread, which
blocks the server for seconds on a small host, so the server warms them
`CPU_PIPELINES_PREWARM_DELAY_MS` (default 30000) after boot, one at a time,
and only a model that the current configuration routes to **and** that served
a request in the last `CPU_PIPELINES_PREWARM_DAYS` days (default 30). A model
that is not warmed loads on its first request, at the cost of one slow call.

| Variable | Values | Effect |
|---|---|---|
| `CPU_PIPELINES_PREWARM` | `auto` (default), `all`, `false` | `all` warms every model the configuration routes to, used or not; `false` warms none |
| `CPU_PIPELINES_PREWARM_DELAY_MS` | ms | wait after boot before the first warmup |
| `CPU_PIPELINES_PREWARM_DAYS` | days | how recent a model's last request must be |
| `LOCAL_WHISPER_PREWARM` | `false` | never warm Whisper, whatever the setting above |

An install with Azure (or any provider) embeddings, a Cohere reranker or
`cpu_reranker_enabled = false` in the admin never loads the matching CPU model
at boot; an install that never transcribes never loads Whisper.

## Web search and the shared browser

Optional; empty means the default. Web search without a search service (the
`node-search` provider, or a Serper key without `SEARCH_SERVICE_URL`) runs on the
CPU inside the server: Google's hits through Serper, the top pages read as text
(PDFs included), and per page the passages that match the query. `web_screenshot`
(a picture of one page, part of Web Search) and `browse_web` (the browsing agent)
use the shared headless browser (`BROWSER_WS_PATH` above), each with its own
number of places, so a quick screenshot never waits behind a long browse.

The pictures of search results (Google's picture of a hit, else the page's
`og:image`) are downloaded while the search runs, through the same address guard
as every fetched page, and kept as png, jpeg, gif, webp or avif (never SVG) in
the member's own storage, once per picture. The model and the browser only ever
see that own copy. Nothing is downloaded for an incognito chat, for a run without
a member, or without object storage.

| Variable | Default | Purpose |
|----------|---------|---------|
| `AGENT_SEARCH_TIMEOUT_MS` | `30000` | How long one request to the search service (`SEARCH_SERVICE_URL`) may take. `0` = no limit. |
| `WEB_SEARCH_FETCH_TIMEOUT_MS` | `8000` | The longest one page of a CPU web search may take; a slower page is answered from its search snippet. Also the time budget of an image search. |
| `WEB_SEARCH_DEADLINE_MS` | `3500` | How long after Google's answer the CPU web search waits for its pages together. It asks one page more than it needs and goes on as soon as enough are in; a page not in by the deadline is answered from its snippet. `0` = no overall deadline (only the per-page time-out). |
| `WEB_SEARCH_PAGE_BYTE_CAP` | `524288` | HTML read per page of a web search (512 KB; the main content is nearly always early). `read_url` keeps its own 1.5 MB. At most 1.5 MB. |
| `WEB_SEARCH_EMBED_TIMEOUT_MS` | `2500` | One embedding request of a web search (the query, and every read page's passages with every hit, in one call). A search does not retry a failed or slow request and does not wait for a busy CPU embedder: it then picks passages by keyword match and keeps Google's order. At least 250. |
| `WEB_SEARCH_CLEANUP_TIMEOUT_MS` | `4000` | Only with a cleanup model set for web search: how long it may take per page; a later page keeps its picked passages. At least 500. |
| `WEB_SEARCH_PDF_BYTE_CAP` | `5242880` | The largest PDF a web search reads (5 MB); a larger one keeps its snippet. `read_url` keeps its own 20 MB. |
| `WEB_SEARCH_CACHE_TTL_MS` | `600000` | How long the CPU web search keeps the answer to a query, so the same search again costs no Serper credit. `0` = no cache. |
| `WEB_SEARCH_DEFAULT_RESULTS` | `8` | Results per query of a web search while no search defaults are stored under **Admin → AI configuration → Search & retrieval**; stored defaults win. 1 to 10 (ten is one Serper credit). |
| `WEB_SEARCH_DEFAULT_PAGES` | `4` | The best pages read per query of a web search, within `WEB_SEARCH_DEADLINE_MS`, while no search defaults are stored. At most 5; `0` = none, snippets only (a search service reads at least one). A query Google answers itself (its answer box) reads no pages. |
| `WEB_SEARCH_DEFAULT_PAGE_CHARS` | `3000` | Characters of matching passages the model reads per read page while no search defaults are stored. 200 to 20000. |
| `WEB_SEARCH_MAX_QUERIES` | `4` | The queries one `agent_search` call may carry (`query` plus `queries`); they run at the same time and come back as one result, and each costs a Serper credit. `0` = no limit. |
| `WEB_SEARCH_ROUNDS_BEFORE_NUDGE` | `2` | Model rounds that look something up on the web (a search, or a page read with `read_url`) that a chat turn takes freely; from the next one each search and page result ends with a line telling the model to answer from what it has. A search or page that failed does not count. `0` = never. |
| `READ_URL_FAILED_PAGE_TTL_MS` | `180000` (3 minutes) | How long `read_url` remembers a page that did not answer (a time-out, a connection that could not be made, a read that broke off). A second ask for that page within this time is answered at once with the same failure and the advice to use another source, instead of waiting for the page again. In memory, per server process. `0` = nothing is remembered. |
| `READ_URL_FAILED_PAGE_MAX` | `500` | How many such pages are remembered; the oldest goes first. At least 1. |
| `WEB_SEARCH_IMAGES_PER_SEARCH` | `6` | Pictures downloaded with the hits of one web search ("web" mode), within `WEB_SEARCH_IMAGE_BUDGET_MS`, and kept as the member's own files (object storage). `0` = none; at most 20. |
| `WEB_SEARCH_IMAGE_BUDGET_MS` | `2500` | How long the pictures of one web search may take, from Google's answer. Once the text of the answer is ready it waits at most 300 ms more for pictures; a later picture is left out of the text the model reads and goes to the card under the answer instead (see `WEB_SEARCH_LATE_PICTURES_MS`). `0` = the page budget (`WEB_SEARCH_FETCH_TIMEOUT_MS`), as before. |
| `WEB_SEARCH_LATE_PICTURES_MS` | `6000` | How long after Google's answer the pictures that are not in with the text may take: the ones still on their way, and for a hit without a picture the og:image named in the head of its page. They never hold up the answer or reach the text the model reads; the chat adds them to the sources card, and the answer is stored with them (a fast answer waits at most until this deadline before it is saved). `0` = no budget of its own (each request ends on `OUTBOUND_HTTP_TIMEOUT_MS`). |
| `WEB_SEARCH_LATE_PICTURES` | `10` | Pictures looked for after the text per web search (page heads read and page pictures together). `0` = one for every hit. |
| `WEB_SEARCH_PAGE_HEAD_BYTES` | `65536` | The most of a page read for its picture (64 KB): reading stops at `</head>`, and the rest of the page is never downloaded. `0` = up to `</head>`, at most 512 KB. |
| `WEB_SEARCH_IMAGE_SEARCH_MAX` | `10` | Pictures of one image search (`agent_search` mode "images", Serper's image endpoint, one credit). 1 to 20. |
| `WEB_SEARCH_IMAGE_MAX_BYTES` | `4194304` | Largest picture a search keeps (4 MB); a larger one is left out. At most 25 MB. |
| `WEB_SEARCH_SITE_ICONS` | `1` | Show each web source of a chat answer with its site's icon. The server fetches the icon after the text of the search is ready (the icon a read page declares, else the site's `/favicon.ico`) and keeps it as the member's own file in object storage, like the pictures of a search; the browser loads nothing from the site. Not for a guest, an incognito chat or an install without object storage. `0` = off: sources show the letters of their site. |
| `WEB_SEARCH_SITE_ICONS_PER_SEARCH` | `12` | Sites whose icon one web search looks for, in the order of its sources. `0` = every site. |
| `WEB_SEARCH_SITE_ICONS_MS` | `3000` | How long the icons of one web search may take together, from the moment its text is ready. They never hold up the answer: they reach the chat as an update of the sources. A site that is not in by then keeps its letters. `0` = each request's own time-out (`OUTBOUND_HTTP_TIMEOUT_MS`). |
| `WEB_SEARCH_SITE_ICON_MAX_BYTES` | `204800` | Largest site icon kept (200 KB); a larger one is left out. PNG, ICO, JPEG, GIF and WebP only, recognised by their first bytes; never SVG. At most 2 MB. |
| `WEB_SEARCH_MAX_PER_HOST` | `2` | Hits of one site in one web search (Google through Serper), so one site cannot fill the sources of an answer. The same page under another spelling (www, a trailing slash, tracking parameters) counts once. `0` = unlimited. |
| `WEB_SEARCH_DEMOTED_HOSTS` | (empty) | Sites, comma separated, whose hits go below the other hits of a web search before the pages to read are picked; they are not removed. Extends the built-in list (instagram.com, facebook.com, tiktok.com, x.com, twitter.com, threads.net, pinterest.*, youtube.com/shorts). A site covers its subdomains; `name.*` covers every top-level domain; `host/path` only the addresses under that path. |
| `WEB_SEARCH_CARD_MAX_SOURCES` | `60` | Web sources and photos kept with one chat answer (all its web searches together), shown as the sources row under the answer and the panel beside the chat; a search past the cap is cut. They are stored with the answer, about 0.5 KB per source. `0` = unlimited. |
| `BROWSER_SCREENSHOT_MAX_CONCURRENT` | `3` | Screenshots taken at the same time per server process; more wait in line for up to 30 seconds. |
| `BROWSE_WEB_ASK_TWICE` | `1` | In the chat, the first `browse_web` call of a turn starts no browser: the model reads that a browser takes 30 to 120 seconds and that the search results or `read_url` are the fast route, and the browser runs when it asks again. The browser starts at once when the person's message holds a web address, or when `read_url` failed earlier in the turn (or answered that the page needs a browser). Agents are not affected. `0` = the browser starts on the first call. |
| `BROWSER_FETCH_MAX_CONCURRENT` | `4` | `browse_web` sessions at the same time per server process; more wait in line. |
| `BROWSER_FETCH_MAX_QUEUE_WAIT_MS` | `45000` | How long a `browse_web` call waits for a place before it gives up. |
| `BROWSER_AGENT_MAX_STEPS` | `12` | Steps (browser actions) of one `browse_web` call. |
| `BROWSER_AGENT_MAX_STEPS_CEILING` | `20` | The most steps a caller (App Studio) may ask for. |
| `BROWSER_AGENT_TIMEOUT_MS` | `120000` | Wall-clock limit of one `browse_web` call; it answers with what it read so far. |
| `BROWSER_AGENT_STEP_TIMEOUT_MS` | `15000` | Time-out of one browser action (a click, reading text). |
| `BROWSER_AGENT_NAV_TIMEOUT_MS` | `25000` | Time-out of opening a page. |
| `BROWSER_AGENT_MAX_PDF_BYTES` | `26214400` | Largest PDF `browse_web` reads (25 MB). |
| `BROWSER_AGENT_PDF_FETCH_TIMEOUT_MS` | `20000` | Time-out of downloading that PDF. |
| `BROWSER_AGENT_MIN_FRAME_INTERVAL_MS` | `180` | Least time between two live preview frames sent to the chat. |

## Sanctions lists

Optional; empty means the default. The server downloads the official public lists (EU, UN, Dutch
national terrorism list, OFAC SDN, UK Sanctions List) only while an organisation has the
[Sanctions lists](../integrations/sanctions-lists.md) integration switched on. A server without
internet access keeps its last copy and shows the error on the status page.

| Variable | Default | Purpose |
|----------|---------|---------|
| `SANCTIONS_REFRESH_INTERVAL_HOURS` | `24` | Hours between two refreshes of a list (a list that is still empty is retried every hour). `0` = no automatic refresh (the platform admin's **Refresh now** still works). |
| `SANCTIONS_DOWNLOAD_TIMEOUT_MS` | `120000` | How long one list download may wait for the server's answer to start. |
| `SANCTIONS_MAX_DOWNLOAD_MB` | `200` | Largest list file accepted. A larger download is refused and the stored list is kept. `0` = no limit. |
| `SANCTIONS_PARSE_MEMORY_MB` | `1024` | Memory limit of the worker thread that parses one list. A parse that needs more stops, and the stored list is kept. `0` = no limit. |

## Organisation roles

Optional; empty means the default. An organisation admin defines the organisation's own roles and gives people and groups additional roles under Admin → People → Roles.

| Variable | Default | Purpose |
|----------|---------|---------|
| `ORG_CUSTOM_ROLES_MAX` | `50` | Custom roles one organisation may define. A new one beyond it is refused with `409 custom_role_limit`; roles that already exist stay. `0` = unlimited. |
| `ORG_EXTRA_ROLES_MAX` | `20` | Additional roles one user or one group may hold in an organisation, next to their main role. `0` = unlimited. |

## Everything else

OAuth client credentials, SMTP, licensing, retention windows, rate limits,
edition/module switches and the automation kill switches are documented where
they are set, in the example files linked above, as far as those files go (see
the note at the top of this page). Model-provider keys and integration API
keys entered in the admin UI are stored encrypted in the database, not in
`.env`.

The server also reads tunables that neither this page nor the example files
list yet (time-outs, batch sizes, limits of a single route), each with a
default in the code. From a checkout, `node scripts/env-inventory.mjs --list`
prints every variable the server reads, the default where the code states one,
the files that read it, and whether one of these documents mentions it.

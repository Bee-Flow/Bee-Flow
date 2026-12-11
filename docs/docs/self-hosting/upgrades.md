---
title: Upgrades
---

# Upgrades

How to move a self-hosted Bee Flow install to a newer release, verify that the upgrade actually
landed, and get back out if you have to.

This page is written for the [Docker Compose install](docker-compose.md). If you use the hosted
SaaS at [beeflow.nl](https://beeflow.nl), upgrades are done for you and nothing here applies.

## How releases are versioned

A release covers the **whole stack**: it is the unit you upgrade to, and `latest`/`prod` always
point at it. Images are built per service, so a service that did not change in a release keeps its
existing build — the version names the release an image ships in, not a rebuild of every image.
Releases are listed on the
[GitHub Releases page](https://github.com/Bee-Flow/Bee-Flow/releases) (tags like
`prod-2026.08.19-918` — the release date plus a build number). There are **no semver image tags**.

| Registry | Tags per release |
|----------|------------------|
| `ghcr.io/bee-flow` (canonical) | `latest` and `prod` (always the current release) + an immutable `sha-<full commit>` on each image the release built |
| `docker.io/beeflowapp` ([mirror](docker-hub.md)) | `latest` (moves) + an immutable `2026.08.19-918`-style version tag |

`dev` and `dev-sha-<commit>` tags also exist on GHCR — those are continuous development builds
from every merge, not releases. Don't run them in production.

Two rules follow from how releases are cut:

- **Upgrade the whole stack at once.** The server and the web UI are released together and the API
  contract between them is not guaranteed across versions. The compose file uses a single `TAG`
  variable for both on purpose — a partial upgrade (only the server, or only the frontend) is not
  supported.
- **Pin your version.** With `TAG=latest`, an automation `docker compose pull` can move you to a new
  release at a moment you did not choose — and afterwards "the previous version" is not something
  you can name. Set `TAG` to an immutable tag and upgrade deliberately.

## Before you upgrade

1. **Read the release notes** for the release you are moving to — and for every release you are
   skipping over. Manual steps (rare) are listed there with their exact commands; they do not run
   themselves.
2. **Note what you are running now**, so rollback is a known destination rather than a guess:
   the `TAG` value in your `.env`, or — if you run `latest` — the digest:

   ```bash
   docker inspect --format '{{index .RepoDigests 0}}' ghcr.io/bee-flow/server:latest
   ```

3. **Back up the databases.** The stack uses
   [three Postgres databases](docker-compose.md#three-databases-not-one), and `beeflow_core` alone
   is not a full backup:

   ```bash
   for db in beeflow_core beeflow_tasks monitoring_db; do
     docker exec -t beeflow-postgres pg_dump -U beeflow -d "$db" -Fc \
       > "backup-${db}-$(date +%F).dump"
   done
   ```

   With `STUDIO_APP_DATABASE_URL` set, back up the app database in the same run: once the server
   has moved them, the records of App Studio apps are only there. Restore it together with
   `beeflow_core`, from the same backup ([Backups](docker-compose.md#backups)).

   Uploaded documents and meeting recordings live in object storage (the `rustfs-data` volume),
   not in Postgres — include that volume if you want a complete point-in-time copy.

4. **Check `BROWSER_WS_PATH` in `.env`.** The compose files require it (every `docker compose`
   command fails without it). `./selfhost.sh --upgrade` adds a random one when it is missing; with
   plain `docker compose`, add it yourself: `BROWSER_WS_PATH=$(openssl rand -hex 24)`.

## Upgrade a Docker Compose install

**1. Pick the version** and set it in `.env`:

```bash
# .env — GHCR (canonical):
TAG=sha-<full commit from the release notes>
# or, pulling from Docker Hub:
# REGISTRY=docker.io/beeflowapp
# TAG=2026.09.02-931
```

:::caution `sha-` tags exist per built image

Builds are per service: an image that did not change in a release is not rebuilt, and then has no
`sha-` tag at that release's commit — a pinned pull for it fails with *manifest unknown*. A normal
release builds the server and web UI together, so the pin above works for the `core` profile.
Running more profiles? Pin the [Docker Hub version tag](docker-hub.md#tags) if everything you run
is published there (`server`, `agent-hub`, `guard`); otherwise stay on `prod` and record the
digests you are running ([Before you upgrade](#before-you-upgrade), step 2) so rollback remains a
known destination.

:::

**2. Pull and recreate the whole stack**, with every profile you run:

```bash
docker compose -f docker-compose.from-registry.yml --profile core pull
docker compose -f docker-compose.from-registry.yml --profile core up -d
```

:::caution Upgrading from a build older than the non-root server image

The server used to run as root and now runs as the `node` user, so a `beeflow-data` volume created
by the older image is owned by root and the new container cannot write to it. The same goes for
whatever the old image wrote into the `components/` folder next to the compose file. Hand both over
once, before the `up`:

```bash
docker compose -f docker-compose.from-registry.yml run --rm --user root server \
    chown -R node:node /app/data /components
```

On a fresh install the data volume inherits the right owner from the image. The `components/`
folder is a bind mount, so it must be writable by uid 1000 (the `node` user). It is not when
Docker created it (a first `docker compose up` without `./selfhost.sh`), when `./selfhost.sh` ran
with `sudo` or as another user, or under rootless Docker. Run the same command then; until you do,
the server cannot install the npm dependencies of the shipped components there at boot, and those
components fail to run.

:::

Add each extra profile you use (`--profile guard`, `--profile classify`, …) to **both** commands.
If you installed with `./selfhost.sh`, re-running it does the same pull + up for your `PROFILES`
and leaves your `.env` untouched:

```bash
PROFILES="core guard" ./selfhost.sh
```

**3. Migrations run at server start.** The server brings its schema up to date every time it
starts. Each step is recorded in a `schema_migrations` table once it succeeds, so a later start
skips it; the steps are idempotent anyway, and a step whose file changed runs again. The tables
of every feature are recorded there too, one statement at a time: a statement that is new in the
release runs on your database, and one that only creates a missing table, index or column is not
sent again once it ran. Statements that change something in place (a default, a type, a check, a
function) run on every start, so nothing an older version left behind survives. The first start after
upgrading to a build that has the ledger runs everything once more and records it. You don't have
to do anything for a normal upgrade, but you should verify (next section) rather than assume.

If a table, column or index was changed by hand and you want the server to apply its full schema
again, run `docker exec beeflow-server node migrateDb.js --force` (or start once with
`BEEFLOW_DDL_LEDGER=off`). Both are safe: every step is idempotent.

## Verify the upgrade

Two unauthenticated endpoints tell you, in one call each, which build you are running and whether
the schema is in place:

```bash
curl -s http://127.0.0.1:3001/api/health          # {"status":"ok", ..., "appVersion":"<commit sha>"}
curl -s http://127.0.0.1:3001/api/health/schema   # {"ok":true,"schemaReady":true}
```

- `appVersion` / `build` is the commit the running server image was built from — compare it with
  the commit named in the release notes. (Empty means the image predates the build stamp; after an
  upgrade to a current release it should never be empty.)
- `ok` says the database answered; `schemaReady` says the core tables exist, i.e. the migration
  ladder has run. The result is cached for ~30 seconds, so give it a moment after start-up.

If `schemaReady` is `false`, or you want positive proof rather than a probe, run the migration
runner explicitly:

```bash
docker exec beeflow-server node migrateDb.js
```

This runs the **same** ladder the server runs at start, but awaited and loud: it prints a line per
component, exits `0` when everything applied, and exits `1` with the names of the failures
otherwise. It is safe to run any number of times. On a very large database, raise the watchdog
(default 10 minutes):

```bash
docker exec -e MIGRATE_TIMEOUT_MS=1200000 beeflow-server node migrateDb.js
```

A failure here is almost always environmental — Postgres permissions, connectivity, or disk. Fix
the cause and run it again; because the ladder is idempotent, a re-run picks up exactly where
things stand.

Finally: if the release notes listed manual steps (typically
`docker exec beeflow-server node migrations/<name>.js`), run them now. They are manual on purpose
— the notes say what each one does and when it is safe.

## Notes for specific releases

### App Studio data moves to Postgres

From v2026.12.08.1 the App Studio data engine defaults to Postgres (`STUDIO_APP_ENGINE=pg`, see
[Environment variables](env.md)). v2026.12.08.1 itself was pulled; the release after it carries
the same change with the fixes below. At its first start the server moves every app that still
keeps its records in a SQLite file in object storage into a Postgres schema of its own, app by
app, each in one transaction. Installs that set `STUDIO_APP_ENGINE=sqlite` keep their apps where
they are.

**The move is one-way.** A moved app is marked as being on Postgres, and a server on SQLite (an
older version, or one set to `STUDIO_APP_ENGINE=sqlite`) does not serve it. Once apps have moved,
going back to an older version means restoring the database dumps from before the upgrade (see
[Rollback](#rollback)), which loses what was written since.

**Check before you upgrade.** The move script of the new version rehearses the move of every app
and rolls each one back. Pull the new images first (only the `pull` command of step 2 of
[Upgrade a Docker Compose install](#upgrade-a-docker-compose-install):
`docker compose -f docker-compose.from-registry.yml --profile core pull`, with every profile you
run), then run it in a one-off container of the new server image:

```bash
set -o pipefail
docker compose -f docker-compose.from-registry.yml run --rm server \
    node scripts/migrateStudioAppsToPg.js --all --dry-run | tee studio-precheck.txt
```

It changes no app (it does add the tables and columns the new version needs, as a start would),
and it takes about as long as the move itself. Per app it prints the result, and for an app that
would not move, per field the reason. The command exits with `1` when an app would not move
(through `| tee` only with `set -o pipefail` on, as above; without it, read the last line,
`[migrate] … would fail`: anything above `0 would fail` means an app stays on SQLite). The same
results go to a JSON report in the container's temp directory (`/tmp/studio-pg-migration-report.json`,
or the path given with `--report`); with `run --rm` that container is removed afterwards, so keep
the printed output. On a server of the new version that is already running, the same command with
`docker exec beeflow-server` instead of the `run --rm` part leaves the report in that container, and
`docker cp beeflow-server:/tmp/studio-pg-migration-report.json .` copies it out.

**An app that does not move** stays on SQLite, untouched; the other apps move. The usual cause is
a stored computed field whose expression Postgres does not accept (a SQLite-only function, for
example). Until it moves, the app's records answer `503` with the code `engine_not_moved`; the
builder still opens the app, shows a notice in its tables that names each field and why, and the
app is on its owner's attention list. The owner opens the app's data model, changes the named
field (the expression, or another type) and saves: that save moves the app to Postgres in the same
transaction. An operator can try one app again by hand with
`node scripts/migrateStudioAppsToPg.js --app <app id>`.

**Fields an install on v2026.12.08.1 turned into plain fields.** v2026.12.08.1 did not leave such
an app behind: it moved it and turned each stored computed field Postgres refused into a plain
field of the same result type, keeping the values of the moment of the move but no longer
computing them. The SQLite file of every moved app is kept in object storage as the backup of that
moment, and the restore script reads the field's expression from it and saves the field back as a
stored computed field; Postgres then computes it for every row. Run it on the new version, a dry
run first (it is one unless `--apply` is given):

```bash
docker exec beeflow-server node scripts/restoreStudioComputedFields.js --all
docker exec beeflow-server node scripts/restoreStudioComputedFields.js --all --apply
```

It names per app and field what it restores, and leaves alone a field that is gone or that its
owner changed since (another type, or computed again). A field whose expression Postgres still
does not accept stays a plain field and is named with the reason; the app's other fields are
restored. Its owner can then change the expression and make the field computed again in the data
model. `--app <app id>` limits it to one app. The dry run does the same work as `--apply` and
only rolls it back: each app is saved in one transaction that holds the app's data model and locks
the rows of the tables it recomputes for as long as computing them takes. Run both the dry run and
`--apply` at a quiet moment.

Both scripts take `--verbose`: for every field Postgres refuses it also prints the expression as
its author wrote it and the SQL generated for Postgres (never a row value).

**Secrets from a file.** If your install fills the secrets into the environment in a wrapper that
runs before the server's own start command (it reads `/run/secrets`), a plain `docker exec` only
sees the placeholder values, and the script fails with `password authentication failed`. Run it
through the same wrapper instead, for example
`docker exec beeflow-server <your-entrypoint> node scripts/restoreStudioComputedFields.js --all`
(the repo's own images have no such wrapper, so there a plain `docker exec` works).

### Instance-wide settings need a platform admin

From the release that includes this note, the settings that apply to the whole server (AI
configuration and provider keys, integrations, appearance, the guard installer, metrics and
the like) can only be changed by a **platform admin**. Before, on a self-hosted server, an
organisation admin could change them as well. An organisation admin keeps managing their own
organisation as before.

Before you upgrade, check that you can sign in as a platform admin: the operator account
`admin` from the first setup is one. To make another account one, a platform admin opens
**Admin → People**, edits that account and turns on **Platform administrator** (or,
through the API, `PUT /auth/users/<id>` with `{"role": "admin"}`). See
[Appointing a platform admin](../admin/index.md#appointing-a-platform-admin).

## Skipping versions

Skipping releases is supported at the schema level: since the whole ladder replays on every start,
upgrading from an older release simply runs everything that install has not seen yet. Two things
still apply:

- Read the release notes of **every** release you skip — a manual step from a skipped release
  still has to be run.
- Take the [backup](#before-you-upgrade) first, as always.

## Rollback

There is no automatic downgrade. The way back is the previous image version plus, if needed, the
backup you took:

1. Set `TAG` back to the previous immutable tag (the `sha-<commit>` from the previous release
   notes, or the previous version tag on Docker Hub) and run the same `pull` + `up -d` as above.
2. Schema changes are additive, so the database usually needs no action — an older server ignores
   tables and columns it does not know. Rows written by the newer version (and its config values)
   stay behind; that is expected.
3. If the release notes for the version you are leaving say otherwise, or the database itself is
   the problem, restore the dumps you took before the upgrade:

   ```bash
   cat backup-beeflow_core-YYYY-MM-DD.dump | docker exec -i beeflow-postgres \
     pg_restore -U beeflow -d beeflow_core --clean --if-exists
   ```

   Restore all three databases from the same backup run, not a mix.

   Going back to a version before v2026.12.08.1 after App Studio apps moved to Postgres is such a
   case: the older server does not serve a moved app, so restore the dumps from before the upgrade
   ([App Studio data moves to Postgres](#app-studio-data-moves-to-postgres)).

:::danger Never "reset" with `--uninstall` or `down --volumes`

`./selfhost.sh --uninstall` and `docker compose down --volumes` delete the **data volumes** —
the Postgres data and every uploaded file in object storage. Neither is a rollback tool. To
restart the stack, the same `up -d` with your profiles as above (or re-running `./selfhost.sh`
with your `PROFILES`) is always enough.

:::

## The Nextcloud connector

The connector (the `bee_flow` ExApp) is versioned and updated separately, through Nextcloud:
**Apps → Updates** in the Nextcloud admin area, or `occ app_api:app:update bee_flow` from the CLI.
It is built to keep working against current servers — keep both sides reasonably up to date rather
than trying to match exact versions.

## The Android app

The Android app has **no auto-update** and no store channel — you install a newer APK from the
[GitHub Releases page](https://github.com/Bee-Flow/Bee-Flow/releases) yourself. An older APK
keeps working against an upgraded server; it just lacks the newest screens. See
[Android app](../getting-started/android.md).

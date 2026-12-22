// @typecheck strict
/**
 * stores/studioApp/schema.js — the studio_apps / studio_app_versions / studio_app_action_tests schema
 * and the store's memoised init (one instance: every module awaits this one).
 */

const { dep } = require('./deps');
const { makeStoreInit } = require('../lib/storeInit');
const { runDdl } = require('../lib/_ddl');

const { exec } = dep('db');
const log = dep('log');

const initDB = makeStoreInit('StudioAppStore', _initDB);

async function _initDB() {

    await exec(`
        CREATE TABLE IF NOT EXISTS studio_apps (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            organization_id TEXT,
            name TEXT NOT NULL DEFAULT 'Untitled app',
            description TEXT DEFAULT '',
            icon TEXT,
            accent_color TEXT,
            definition JSONB NOT NULL DEFAULT '{}'::jsonb,
            definition_version INTEGER NOT NULL DEFAULT 1,
            published_definition JSONB,
            builder_session JSONB,
            is_published BOOLEAN NOT NULL DEFAULT FALSE,
            shared_groups JSONB NOT NULL DEFAULT '[]'::jsonb,
            published_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_studio_apps_user ON studio_apps(user_id);
        CREATE INDEX IF NOT EXISTS idx_studio_apps_org ON studio_apps(organization_id) WHERE organization_id IS NOT NULL;
    `);

    await exec(`
        CREATE TABLE IF NOT EXISTS studio_app_versions (
            id TEXT PRIMARY KEY,
            app_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            definition JSONB NOT NULL,
            summary TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_studio_app_versions_app ON studio_app_versions(app_id);
    `);

    // Additive migrations — CREATE TABLE IF NOT EXISTS won't add columns to a
    // pre-existing table, so every column beyond the primordial shape is also
    // applied as an idempotent ALTER. Via runDdl (stores/lib/_ddl.js): a
    // failing statement lands loudly in the failures list and the rest keeps
    // running — the old catch (_) also read a timeout as "column already exists".
    await runDdl('studioAppStore', [
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS organization_id TEXT`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS description TEXT DEFAULT ''`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS icon TEXT`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS accent_color TEXT`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS definition JSONB NOT NULL DEFAULT '{}'::jsonb`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS definition_version INTEGER NOT NULL DEFAULT 1`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS published_definition JSONB`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS builder_session JSONB`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS is_published BOOLEAN NOT NULL DEFAULT FALSE`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS shared_groups JSONB NOT NULL DEFAULT '[]'::jsonb`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ`,
        // ── App Studio v2 DATA ENGINE (per-app SQLite) ──────────────────
        // The per-app data.db blob's fingerprint + size, updated on every
        // debounce-flush from studioAppDbStore. db_sha256='' / db_size=0 means
        // no database has been materialised yet.
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS db_sha256 TEXT DEFAULT ''`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS db_size BIGINT DEFAULT 0`,
        // Reserved for future multi-replica handle affinity: which replica
        // currently owns the writable handle and until when. Written by the
        // DATA ENGINE lease logic when it lands — DO NOT route on these yet.
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS db_lease_owner TEXT`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS db_lease_expires_at TIMESTAMPTZ`,
        // Optimistic version of the *data model* (studio_app_data_meta.model),
        // mirrored here so an app-list read can tell whether an app has a data
        // model without joining. Bumped by studioAppDataStore.saveDataModel.
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS data_model_version INT DEFAULT 0`,
        // Which data engine serves this app's records: 'sqlite' (blob engine)
        // or 'pg' (per-app Postgres schema). A SAFETY INTERLOCK, not a router:
        // the env-selected engine refuses apps not marked for it, so a stale
        // replica can never write to the storage the fleet has migrated away
        // from. Flipped per app by the B3 migrator, in the same transaction as
        // the data copy.
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS engine TEXT NOT NULL DEFAULT 'sqlite'`,
        // The move of an app from the sqlite engine to Postgres, which a server on
        // the pg engine does at start (boot/startupStudioEngine.mts): why the last
        // try could not move the app (NULL: never tried, or moved), and when it
        // moved. An app with an error stays on sqlite and is tried again at the
        // next start.
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS engine_migration_error TEXT`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS engine_migrated_at TIMESTAMPTZ`,
        // The same failure per field (core/dataEngine/studioPgMoveProblems.mts: table, field,
        // reason id and sentence), for the owner's data model screen and attention list, and the
        // model version it is about: a later look tries the app again once its model changed.
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS engine_migration_problems JSONB`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS engine_migration_model_version INT`,
        // Which database holds the app's data on the Postgres engine: 'core' (beeflow_core, the
        // default and every app that predates the setting) or 'app' (the database of its own that
        // STUDIO_APP_DATABASE_URL names, stores/appDataDb.mts). A SAFETY INTERLOCK like `engine`:
        // the engine serves an app only from the database its row names. Flipped per app by the
        // move at start (boot/startupAppDataDatabase.mts), after the copy committed there; why the
        // last move of an app failed is in data_move_error (NULL: never tried, or moved).
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS data_database TEXT NOT NULL DEFAULT 'core'`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS data_move_error TEXT`,
        // Studio Project membership. NULL = standalone, which is every existing
        // app and stays the default; set = the app belongs to a project, and
        // its members are an audience for it alongside shared_groups — a
        // PUBLISHED app reaches them without being published to their org or
        // group. It does not reach past is_published: see
        // canReadStudioAppAsync for why publication is not an audience rule.
        // Soft reference like the conversation and automation equivalents, so
        // deleting a project detaches its apps instead of destroying them.
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS project_id TEXT`,
        `CREATE INDEX IF NOT EXISTS idx_studio_apps_project ON studio_apps(project_id) WHERE project_id IS NOT NULL`,
        // Directory category — the value behind the filter pills on /app/apps
        // ("Sales", "Service", "Finance", …). TEXT in the column, but the
        // vocabulary is a CLOSED LIST owned by the organisation, not free text:
        // free text gives twelve chips and a spelling mistake inside a month.
        // That list (and the admin screen that edits it) lives above this
        // store, so nothing here validates the value — the column is the
        // substrate, the route trims and caps it. NULL = uncategorised, which
        // is every app that exists today.
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS category TEXT`,
        // ── Template provenance (template-upgrade feature) ──────────────
        // Which registry template the app was cloned from, at which template
        // version, and the sha256 of the canonical (key-sorted) JSON of the
        // definition AS INSTALLED. Hash equality with the current draft means
        // "never hand-edited since install" — the precondition for offering a
        // one-click upgrade to a newer template version. NULL on blank apps
        // and on apps created before this column existed (no upgrade offer).
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS template_id TEXT`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS template_version INT`,
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS template_install_hash TEXT`,
        // Nextcloud app-menu publication. Owner-controlled flag: when TRUE and
        // the app is org-published, the org's Nextcloud connector registers a
        // top-menu entry for it so the app opens on its own page inside
        // Nextcloud. Independent of is_published on purpose — unpublishing
        // hides the entry (the connector list filters on is_published) but
        // re-publishing restores it without the owner re-opting-in.
        `ALTER TABLE studio_apps ADD COLUMN IF NOT EXISTS nextcloud_menu BOOLEAN NOT NULL DEFAULT FALSE`,
        `ALTER TABLE studio_app_versions ADD COLUMN IF NOT EXISTS summary TEXT`,
    ]);

    await initActionTests();
    await initAppTests();
    await initGoLive();
    await initTestTwin();
    // Builders, revisions per screen and data model object, changes waiting for the owner.
    await runDdl('studioAppStore', [...require('./platformSchema.mts').PLATFORM_DDL]);

    // Columns whose rationale doesn't fit on one line live as their own
    // migration file under ../migrations (same convention as automationStore),
    // applied here so a plain `npm run db:migrate` — which only loads stores —
    // still brings them in. Tolerated individually like the ALTERs above.
    for (const name of ['studio-app-published-version-2026-08', 'studio-app-public-pages-2026-08']) {
        try { await dep('migration')(name).up(); } catch (e) {
            log.error(`[StudioAppStore] migration ${name} FAILED: ${/** @type {Error} */ (e).message}`);
        }
    }
    log.info('[StudioAppStore] PostgreSQL initialized');
}

/**
 * Saved action tests (app_save_test / app_run_tests over the Studio MCP; queries in
 * ./actionTests.mts). Their own table, not the definition: a published definition ships
 * whole to viewers, the canonicalizer drops unknown keys, and saving a test must not bump
 * the draft's CAS version under an open editor. created_by / updated_by are nullable:
 * account erasure detaches them (stores/user/erasureCoverage.js), the owner keeps the test.
 */
async function initActionTests() {
    await exec(`
        CREATE TABLE IF NOT EXISTS studio_app_action_tests (
            id TEXT PRIMARY KEY,
            app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
            action_id TEXT NOT NULL,
            name TEXT NOT NULL,
            spec JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_by TEXT,
            updated_by TEXT,
            last_status TEXT,
            last_run_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS uq_studio_app_action_tests_name ON studio_app_action_tests(app_id, action_id, name);
    `);
}

/**
 * The tests of an app, of every kind (queries in ./tests.mts; the kinds in
 * appStudio/appTests/kinds.mts), and one immutable row per save of a test. They replace
 * studio_app_action_tests: the first start that creates studio_app_tests copies every
 * action test over as the kind `action` (statuses renamed: pass -> passed, fail ->
 * failed), in the same statement batch, so a crash leaves both or neither. The old table
 * stays, read by nothing, so a rollback to the previous release still finds its tests.
 * created_by / updated_by / confirmed_by are nullable: account erasure detaches them.
 */
const APP_TESTS_DDL = `
        CREATE TABLE IF NOT EXISTS studio_app_tests (
            id TEXT PRIMARY KEY,
            app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
            kind TEXT NOT NULL,
            target JSONB NOT NULL DEFAULT '{}'::jsonb,
            target_key TEXT NOT NULL,
            name TEXT NOT NULL,
            spec JSONB NOT NULL DEFAULT '{}'::jsonb,
            revision INTEGER NOT NULL DEFAULT 1,
            origin TEXT NOT NULL DEFAULT 'person',
            intent TEXT,
            confirmed_by TEXT,
            confirmed_at TIMESTAMPTZ,
            touch JSONB,
            last_status TEXT,
            last_run_at TIMESTAMPTZ,
            last_run_id TEXT,
            created_by TEXT,
            updated_by TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE studio_app_tests ADD COLUMN IF NOT EXISTS last_release JSONB;
        ALTER TABLE studio_app_tests ADD COLUMN IF NOT EXISTS draft_change JSONB;
        ALTER TABLE studio_app_tests ADD COLUMN IF NOT EXISTS undone_at TIMESTAMPTZ;
        CREATE UNIQUE INDEX IF NOT EXISTS uq_studio_app_active_test_name
            ON studio_app_tests(app_id, kind, target_key, name) WHERE undone_at IS NULL;
        DROP INDEX IF EXISTS uq_studio_app_tests_name;
        CREATE TABLE IF NOT EXISTS studio_app_test_revisions (
            id TEXT PRIMARY KEY,
            test_id TEXT NOT NULL REFERENCES studio_app_tests(id) ON DELETE CASCADE,
            app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
            revision INTEGER NOT NULL,
            spec JSONB NOT NULL DEFAULT '{}'::jsonb,
            intent TEXT,
            origin TEXT NOT NULL DEFAULT 'person',
            created_by TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS uq_studio_app_test_revisions ON studio_app_test_revisions(test_id, revision);
        CREATE TABLE IF NOT EXISTS studio_app_test_runs (
            app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
            round_id TEXT NOT NULL,
            test_id TEXT NOT NULL REFERENCES studio_app_tests(id) ON DELETE CASCADE,
            status TEXT NOT NULL,
            run_id TEXT,
            head JSONB NOT NULL,
            detail JSONB NOT NULL,
            position INTEGER NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (app_id, round_id, test_id)
        );
        CREATE INDEX IF NOT EXISTS ix_studio_app_test_runs_recent ON studio_app_test_runs(app_id, created_at DESC, round_id);
        CREATE INDEX IF NOT EXISTS ix_studio_app_test_runs_test ON studio_app_test_runs(test_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS ix_studio_app_test_runs_created ON studio_app_test_runs(created_at);
`;

/** The one-time copy of the saved action tests (and a first revision for each). */
const APP_TESTS_COPY = `
        INSERT INTO studio_app_tests (id, app_id, kind, target, target_key, name, spec, revision, origin,
                                      last_status, last_run_at, created_by, updated_by, created_at, updated_at)
        SELECT id, app_id, 'action', jsonb_build_object('actionId', action_id), action_id, name, spec, 1, 'person',
               CASE last_status WHEN 'pass' THEN 'passed' WHEN 'fail' THEN 'failed' ELSE last_status END,
               last_run_at, created_by, updated_by, created_at, updated_at
          FROM studio_app_action_tests
        ON CONFLICT DO NOTHING;
        INSERT INTO studio_app_test_revisions (id, test_id, app_id, revision, spec, origin, created_by, created_at)
        SELECT 'str_' || md5(t.id || ':1'), t.id, t.app_id, 1, t.spec, 'person', t.created_by, t.created_at
          FROM studio_app_tests t
         WHERE t.kind = 'action'
        ON CONFLICT DO NOTHING;
`;

async function initAppTests() {
    const { rows } = await dep('db').run("SELECT to_regclass('studio_app_tests') IS NULL AS fresh");
    const fresh = rows[0] && rows[0].fresh === true;
    await exec(fresh ? APP_TESTS_DDL + APP_TESTS_COPY : APP_TESTS_DDL);
}

/**
 * The check before publication (queries and the reasons for each table in ./goLiveReports.mts):
 * its reports, the reasons for dropped names, and the policy, baseline and snapshot columns.
 */
async function initGoLive() {
    const { GOLIVE_DDL, GOLIVE_COLUMNS } = require('./goLiveSchema.mts');
    await exec(GOLIVE_DDL);
    await runDdl('studioAppStore', [...GOLIVE_COLUMNS]);
    // The publication that waits for its check, shared by every server process (./waitingPublications.mts).
    await exec(require('./waitingPublicationSchema.mts').WAITING_PUBLICATION_DDL);
}

/** The test twin of an app (studio_apps.twin_of) and its test data (queries in ./testFixtures.mts). */
async function initTestTwin() {
    const fixtures = require('./testFixtures.mts');
    await runDdl('studioAppStore', [...fixtures.TWIN_COLUMNS]);
    await exec(fixtures.FIXTURES_DDL);
    await exec(fixtures.TWIN_UNIQUE_DDL);
    // The baselines of the screen tests (./testBaselines.mts); they follow the tests table above.
    await exec(require('./testBaselines.mts').BASELINES_DDL);
}

module.exports = { initDB, APP_TESTS_DDL, APP_TESTS_COPY };

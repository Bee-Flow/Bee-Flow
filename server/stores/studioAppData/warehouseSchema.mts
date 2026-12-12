/**
 * The warehouse's own tables in the core database (a leaf: ./tableJobsSchema.mts runs them after
 * the job table's columns). The rows of a load live in the app's own schema; these hold who may
 * start what.
 *
 *   studio_app_wh_sources   one row per source of an app (a connector with a load block). A load
 *                           runs only for a source the app's CURRENT owner confirmed
 *                           (`confirmed_owner`) and that is not paused. After a transfer of the
 *                           app the owner differs from the one who confirmed, so the sources wait
 *                           until the new owner confirms; a Solution installs them paused.
 *                           `schedule_minutes` (the source's schedule, copied from the data
 *                           model) and `last_queued_at` are the schedule's clock. No personal data.
 *   studio_org_wh_consent   an organisation's acceptance of the warehouse declaration (data in
 *                           the warehouse is readable by the server): who accepted, when, and the
 *                           version of the declaration. A zero-knowledge organisation has the
 *                           warehouse off until a row is here.
 *   studio_app_wh_inbox     the address and secret of the inbox of a push source (appStudio/warehouse/
 *                           inbox.mts): a public id and the sha-256 of the secret, never the secret.
 *                           The events themselves wait in the app's own schema (`_bf_inbox`).
 *                           Columns `fresh_*` of studio_app_wh_sources: the state of the table's
 *                           freshness goal (appStudio/warehouse/freshness.mts).
 *   studio_app_wh_ai_values the sources and tables whose person columns the owner lets reach the
 *                           AI model as values (otherwise a profile only). No personal data.
 */

export const WAREHOUSE_CORE_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS studio_app_wh_sources (
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        source_id TEXT NOT NULL,
        confirmed_owner TEXT,
        confirmed_at TIMESTAMPTZ,
        paused BOOLEAN NOT NULL DEFAULT FALSE,
        paused_reason TEXT,
        last_queued_at TIMESTAMPTZ,
        schedule_minutes INTEGER,
        PRIMARY KEY (app_id, source_id)
    )`,
    'ALTER TABLE studio_app_wh_sources ADD COLUMN IF NOT EXISTS schedule_minutes INTEGER',
    // The freshness goal's state ('fresh' | 'late') and when it last changed; one notice per change.
    "ALTER TABLE studio_app_wh_sources ADD COLUMN IF NOT EXISTS fresh_state TEXT",
    'ALTER TABLE studio_app_wh_sources ADD COLUMN IF NOT EXISTS fresh_changed_at TIMESTAMPTZ',
    // The goal of the source's table (load.freshness.targetMinutes), copied from the data model like the schedule.
    'ALTER TABLE studio_app_wh_sources ADD COLUMN IF NOT EXISTS fresh_target_minutes INTEGER',
    // The host a database source's connection pointed at when its owner confirmed it; a load stops when the connection moved.
    'ALTER TABLE studio_app_wh_sources ADD COLUMN IF NOT EXISTS confirmed_host TEXT',
    `CREATE TABLE IF NOT EXISTS studio_app_wh_inbox (
        inbox_id TEXT PRIMARY KEY,
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        source_id TEXT NOT NULL,
        secret_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        rotated_at TIMESTAMPTZ,
        UNIQUE (app_id, source_id)
    )`,
    // The warehouse bytes of each app as last measured (appStudio/warehouse/quota.mts), summed per
    // organisation for STUDIO_WH_MAX_DB_BYTES_PER_ORG.
    `CREATE TABLE IF NOT EXISTS studio_app_wh_usage (
        app_id TEXT PRIMARY KEY REFERENCES studio_apps(id) ON DELETE CASCADE,
        org_id TEXT,
        bytes BIGINT NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS studio_org_wh_consent (
        org_id TEXT PRIMARY KEY,
        accepted_by TEXT NOT NULL,
        accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        statement_version INTEGER NOT NULL
    )`,
    // The sources and tables whose person columns the owner lets reach the AI model as values
    // (appStudio/warehouse/aiValues.mts). An entry counts only while its author owns the app.
    `CREATE TABLE IF NOT EXISTS studio_app_wh_ai_values (
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        object_id TEXT NOT NULL,
        enabled_by TEXT NOT NULL,
        enabled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (app_id, object_id)
    )`,
]);

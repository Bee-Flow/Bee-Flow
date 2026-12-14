/**
 * The tables beside an app's one definition document that let several people build it (./schema.js
 * runs them; a leaf, so the schema and the stores need not import each other):
 *
 *   studio_app_builders         the app-builder role: who, besides the owner, builds the app
 *                               (./builders.mts)
 *   studio_app_part_revisions   one revision per screen of the definition and per object of the
 *                               data model, so a save is checked per part instead of per app
 *                               (./partRevisions.mts)
 *   studio_app_pending_changes  a builder's change only the owner may make (a link to an
 *                               automation or connector, a source, a schedule, wider access),
 *                               waiting for the owner (./pendingChanges.mts)
 *   studio_app_builder_sessions a builder's own conversation with the AI builder, one per app and
 *                               builder (./builderSession.js); the owner's is on studio_apps
 *   studio_app_team_runs        the lease of the one team run an app can have at a time: several
 *                               AI agents building it under a coordinator (./teamRunLease.mts).
 *                               It names no person.
 *
 * Every row goes with its app (the foreign keys). The people columns are nullable except the
 * builder's own user_id: account erasure removes a builder row and detaches the rest
 * (stores/user/erasureCoverage.js).
 */

export const PLATFORM_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS studio_app_builders (
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        added_by TEXT,
        added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (app_id, user_id)
    )`,
    // A builder taken off the app keeps their row, marked: their open editor is told they are
    // not a builder now, instead of meeting the 404 of an app that does not exist. Adding them again clears it;
    // who removed them is in the audit log.
    `ALTER TABLE studio_app_builders ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ`,
    `CREATE INDEX IF NOT EXISTS idx_studio_app_builders_user ON studio_app_builders(user_id)`,
    `CREATE TABLE IF NOT EXISTS studio_app_part_revisions (
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        part TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        hash TEXT NOT NULL,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (app_id, part)
    )`,
    `CREATE TABLE IF NOT EXISTS studio_app_pending_changes (
        id TEXT PRIMARY KEY,
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        target TEXT NOT NULL,
        part TEXT NOT NULL,
        base_revision INTEGER,
        content JSONB,
        reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
        status TEXT NOT NULL DEFAULT 'pending',
        created_by TEXT,
        decided_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        decided_at TIMESTAMPTZ
    )`,
    `CREATE INDEX IF NOT EXISTS idx_studio_app_pending_changes_app ON studio_app_pending_changes(app_id, status)`,
    // When the builder last added to a waiting change (a later save of the same part folds into it).
    `ALTER TABLE studio_app_pending_changes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ`,
    `CREATE TABLE IF NOT EXISTS studio_app_builder_sessions (
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        snapshot JSONB,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (app_id, user_id)
    )`,
    `CREATE TABLE IF NOT EXISTS studio_app_team_runs (
        app_id TEXT PRIMARY KEY REFERENCES studio_apps(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL,
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
]);

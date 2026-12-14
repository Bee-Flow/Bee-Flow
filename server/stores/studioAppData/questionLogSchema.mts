/**
 * The tables of the question log and of the speed decisions (stores/studioAppData/questionLog.mts
 * uses them; its initDB, in storeModules.js, creates them at boot). A leaf, so a test can create
 * them on its own Postgres.
 *
 * studio_app_question_shapes: one row per app and question shape (appStudio/warehouse/questionShape.mts):
 * how often it was asked, how often a cached answer served it, how often it took longer than the
 * question budget's target and how often it was stopped, the last durations in milliseconds (at
 * most QUESTION_DURATIONS_KEPT, newest last) and when it was first and last asked. A shape holds
 * table and column keys and the kind of each condition: no value, no viewer.
 *
 * A measure shape also counts how often a summary table answered it in place of its table
 * (`from_summary`, the last one in `summary_id`) and how often a summary could have but was behind
 * its table (`behind`): core/dataEngine/measures/summaryChoice.mts.
 *
 * studio_app_speed_decisions: one row per app, model table and shape: what the product decided
 * about it (an index learned, a proposal, left alone and why, removed or dismissed by a person,
 * pinned into the data model), the index it means and, for a learned index, the typical time
 * before and after. `decided_by` is product, assistant or person: never who.
 *
 * Both go with their app (the foreign key), and carry the app's organisation.
 */

/** Durations a shape keeps (the newest), for its typical and slow times. */
export const QUESTION_DURATIONS_KEPT = 100;

export const QUESTION_LOG_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS studio_app_question_shapes (
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        org_id TEXT,
        shape_hash TEXT NOT NULL,
        table_id TEXT NOT NULL,
        shape JSONB NOT NULL,
        asked BIGINT NOT NULL DEFAULT 0,
        cached BIGINT NOT NULL DEFAULT 0,
        slow BIGINT NOT NULL DEFAULT 0,
        stopped BIGINT NOT NULL DEFAULT 0,
        durations INTEGER[] NOT NULL DEFAULT '{}',
        first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (app_id, shape_hash)
    )`,
    'CREATE INDEX IF NOT EXISTS idx_studio_app_question_shapes_table ON studio_app_question_shapes (app_id, table_id)',
    'CREATE INDEX IF NOT EXISTS idx_studio_app_question_shapes_seen ON studio_app_question_shapes (last_seen)',
    `ALTER TABLE studio_app_question_shapes ADD COLUMN IF NOT EXISTS from_summary BIGINT NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS behind BIGINT NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS summary_id TEXT`,
    `CREATE TABLE IF NOT EXISTS studio_app_speed_decisions (
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        org_id TEXT,
        table_id TEXT NOT NULL,
        shape_hash TEXT NOT NULL,
        decision TEXT NOT NULL,
        reason TEXT NOT NULL,
        detail JSONB,
        index_def JSONB,
        decided_by TEXT NOT NULL DEFAULT 'product',
        p50_before INTEGER,
        p50_after INTEGER,
        built_at TIMESTAMPTZ,
        decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (app_id, table_id, shape_hash)
    )`,
]);

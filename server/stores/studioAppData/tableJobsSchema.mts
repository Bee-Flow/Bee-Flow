/**
 * The table of the long jobs over ONE app table (stores/studioAppData/tableJobs.mts uses it;
 * ./schema.js runs it). A leaf, so the schema and the store need not import each other.
 *
 * One row per job. `kind` says which job it is ('derive': the table's derive rules over the rows
 * it already holds). At most one job per app table runs at a time: the partial unique index is
 * what refuses the second one, whichever server process asks.
 *
 * Next to it, studio_app_derive_stale: one row per app table whose derived values may be behind
 * what its rows hold, until a derive job over the table finishes.
 */

export const TABLE_JOBS_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS studio_app_table_jobs (
        id BIGSERIAL PRIMARY KEY,
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        table_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        rows INTEGER NOT NULL DEFAULT 0,
        done INTEGER NOT NULL DEFAULT 0,
        changed INTEGER NOT NULL DEFAULT 0,
        errors INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        ended_at TIMESTAMPTZ,
        heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_studio_app_table_jobs_running
        ON studio_app_table_jobs(app_id, table_id) WHERE status = 'running'`,
    `CREATE INDEX IF NOT EXISTS idx_studio_app_table_jobs_table
        ON studio_app_table_jobs(app_id, table_id, kind, id DESC)`,
    // The rules a derive job ran (a hash of them): a table whose rules changed after its last
    // finished run still has rows to fill.
    'ALTER TABLE studio_app_table_jobs ADD COLUMN IF NOT EXISTS rules_hash TEXT',
    // Tables whose stored derived values may be behind (a write whose code rule found no sandbox
    // slot, a set-based update): a background pass runs the table's rules over them.
    `CREATE TABLE IF NOT EXISTS studio_app_derive_stale (
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        table_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        marked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (app_id, table_id)
    )`,
    // The newest write that marked the table (marked_at stays the first, for the order): a job
    // clears the mark only when it started after this one.
    'ALTER TABLE studio_app_derive_stale ADD COLUMN IF NOT EXISTS last_marked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
    // Not before this time: the stale pass leaves a mark that waits (a job that failed not long ago,
    // a job still running, a start that failed) out of its list, so newer marks get their turn.
    'ALTER TABLE studio_app_derive_stale ADD COLUMN IF NOT EXISTS next_try_at TIMESTAMPTZ',
]);

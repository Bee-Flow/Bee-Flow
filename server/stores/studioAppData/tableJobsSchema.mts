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

import { WAREHOUSE_CORE_DDL } from './warehouseSchema.mts';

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
    ...queueDdl(),
]);

/**
 * The same table as the QUEUE of the data jobs (stores/studioAppData/dataJobQueue.mts) and their
 * run log. A queued job waits (`status` 'queued', `not_before`) until the worker
 * (jobs/studioAppDataJobs.mts) claims it: `claim_token` is that claim, `attempt` counts them.
 *
 *   lane         'write' (load runs and the other jobs that write a table), 'preview' (a trial
 *                that writes nothing), 'golive' (the checks before an app goes live: one at a
 *                time per app, outside the warehouse switch and its per-app and per-org caps)
 *   run_group    the jobs of one run over several tables (a later refresh), or null
 *   source_id    the source a load job reads (a connector id of the data model)
 *   trigger      who asked: 'manual', 'schedule', 'retry'
 *   org_id       the app's organisation when queued, for the per-organisation cap
 *   rows_in … truncated   what a load run read, inserted, updated, deleted, rejected; truncated:
 *                it stopped before the end of the source (a cap)
 *   error_code   a fixed code next to `error` (the sentence); never a value of a row
 *   lag_seconds  how far the table was behind its source when the run ended
 *   payload      the job's own settings (a preview's limit, a period to rebuild); never a value of a row
 *   refresh_mode a refresh: whole, in parts or a period, and why (codes, counts, a sentence)
 *
 * A golive job of the go-live checks that was written before this lane existed (kind 'golive',
 * table_id '_app') is moved onto it here. The unique index of ONE running job per table now
 * holds for the write lane only; the golive lane has one running job per app.
 */
function queueDdl(): string[] {
    const add = (col: string) => `ALTER TABLE studio_app_table_jobs ADD COLUMN IF NOT EXISTS ${col}`;
    return [
        add(`lane TEXT NOT NULL DEFAULT 'write'`),
        add('run_group TEXT'),
        add('source_id TEXT'),
        add('trigger TEXT'),
        add('org_id TEXT'),
        add('attempt INTEGER NOT NULL DEFAULT 0'),
        add('claim_token TEXT'),
        add('not_before TIMESTAMPTZ'),
        add('queued_at TIMESTAMPTZ'),
        add('rows_in BIGINT NOT NULL DEFAULT 0'),
        add('inserted BIGINT NOT NULL DEFAULT 0'),
        add('updated BIGINT NOT NULL DEFAULT 0'),
        add('deleted BIGINT NOT NULL DEFAULT 0'),
        add('rejected BIGINT NOT NULL DEFAULT 0'),
        add('truncated BOOLEAN NOT NULL DEFAULT FALSE'),
        add('error_code TEXT'),
        add('lag_seconds INTEGER'),
        add('payload JSONB'),
        // A refresh: which way it ran (whole, in parts, a period) and why, as codes and counts.
        add('refresh_mode JSONB'),
        `UPDATE studio_app_table_jobs SET lane = 'golive' WHERE kind = 'golive' AND lane <> 'golive'`,
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_studio_app_table_jobs_running_write
            ON studio_app_table_jobs(app_id, table_id) WHERE status = 'running' AND lane = 'write'`,
        'DROP INDEX IF EXISTS idx_studio_app_table_jobs_running',
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_studio_app_table_jobs_running_golive
            ON studio_app_table_jobs(app_id) WHERE status = 'running' AND lane = 'golive'`,
        `CREATE INDEX IF NOT EXISTS idx_studio_app_table_jobs_queued
            ON studio_app_table_jobs(lane, not_before, id) WHERE status = 'queued'`,
        `CREATE INDEX IF NOT EXISTS idx_studio_app_table_jobs_source
            ON studio_app_table_jobs(app_id, source_id, id DESC) WHERE source_id IS NOT NULL`,
        // The warehouse's own core tables (who confirmed an app's sources, an organisation's
        // acceptance of the warehouse declaration): ./warehouseSchema.mts.
        ...WAREHOUSE_CORE_DDL,
    ];
}

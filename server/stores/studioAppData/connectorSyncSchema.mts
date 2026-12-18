/**
 * The table of connector → table sync state (stores/studioAppData/connectorSync.js uses it;
 * ./schema.js runs it). A leaf, so the schema and the store need not import each other.
 *
 * Deliberately NOT part of the data model JSONB: writing last_run_at/watermark there on every
 * refresh would churn model_version under an editor that has the model open, and make every
 * background sync a potential save conflict.
 */

/** The table and its due index, as first made. */
export const CONNECTOR_SYNC_DDL = `
        CREATE TABLE IF NOT EXISTS studio_app_connector_sync (
            app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
            connector_id TEXT NOT NULL,
            owner_user_id TEXT NOT NULL,
            table_key TEXT,
            status TEXT NOT NULL DEFAULT 'idle',
            last_run_at TIMESTAMPTZ,
            next_run_at TIMESTAMPTZ,
            started_at TIMESTAMPTZ,
            watermark TEXT,
            rows_written INTEGER NOT NULL DEFAULT 0,
            last_error TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (app_id, connector_id)
        );
        CREATE INDEX IF NOT EXISTS idx_studio_app_connector_sync_due
            ON studio_app_connector_sync(next_run_at) WHERE next_run_at IS NOT NULL;
    `;

/** The columns added since, each on its own (runDdl reports a failure and goes on). */
export const CONNECTOR_SYNC_COLUMNS: readonly string[] = Object.freeze([
    // Drives the exponential back-off in connectorSync. Without a streak counter, a failing
    // connector reschedules at its normal cadence forever — which for a 2-minute mailbox means
    // hammering a provider that is already throttling us.
    `ALTER TABLE studio_app_connector_sync ADD COLUMN IF NOT EXISTS consecutive_errors INTEGER NOT NULL DEFAULT 0`,
    // Whose claim a running sync is: only the holder of the current token keeps it alive (connectorSync.js touchSync).
    `ALTER TABLE studio_app_connector_sync ADD COLUMN IF NOT EXISTS claim_token TEXT`,
    // A sync whose last run left rows for the next one, and the code of its last error.
    `ALTER TABLE studio_app_connector_sync ADD COLUMN IF NOT EXISTS truncated BOOLEAN NOT NULL DEFAULT FALSE`,
    `ALTER TABLE studio_app_connector_sync ADD COLUMN IF NOT EXISTS last_error_code TEXT`,
    // The next group of mailbox threads and the start of history catch-up, independent of the date watermark.
    `ALTER TABLE studio_app_connector_sync ADD COLUMN IF NOT EXISTS thread_progress JSONB`,
]);

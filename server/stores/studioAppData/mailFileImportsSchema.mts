/**
 * The columns the mailbox file import added to its log after the log's first version, and the
 * table of its row ledger (stores/studioAppData/mailFileImports.mts uses both; ./schema.js runs
 * them). A leaf, so the schema and the store need not import each other.
 */

/** The columns and the ledger table the import added after the log's first version (schema.js runs them). */
export const MAIL_IMPORT_DDL: readonly string[] = Object.freeze([
    ...['message_id TEXT', 'attachment_id TEXT', 'thread_key TEXT', 'file_size BIGINT', 'file_format TEXT',
        'rows_total INTEGER', 'rows_new INTEGER', 'rows_updated INTEGER', 'rows_unchanged INTEGER', 'rows_removed INTEGER',
        'rows_folded INTEGER', 'rows_empty_key INTEGER', 'rows_derive_errors INTEGER', 'problem_limit BIGINT', 'retried_at TIMESTAMPTZ', 'updated_at TIMESTAMPTZ',
        'derive_error_sample TEXT', 'rows_filtered INTEGER', 'rows_filter_errors INTEGER', 'filter_error_sample TEXT']
        .map((col) => `ALTER TABLE studio_app_mail_file_imports ADD COLUMN IF NOT EXISTS ${col}`),
    `CREATE TABLE IF NOT EXISTS studio_app_mail_import_rows (
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        connector_id TEXT NOT NULL,
        table_id TEXT NOT NULL,
        record_id TEXT NOT NULL,
        attempt TEXT,
        file_ref TEXT,
        PRIMARY KEY (app_id, connector_id, record_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_studio_app_mail_import_rows_attempt
        ON studio_app_mail_import_rows(app_id, connector_id, file_ref) WHERE attempt IS NOT NULL`,
]);

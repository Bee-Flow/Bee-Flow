/**
 * The history of an app's data model (stores/studioAppData/dataModelVersions.mts uses it;
 * ./schema.js runs it). A leaf, so the schema and the store need not import each other.
 *
 * One row per save of the model: the model as saved, its version, a one-line summary, who saved
 * it, and the version it was put back from when the save was a restore. The rows go with their
 * app (the foreign key); account erasure clears who saved it (stores/user/erasureCoverage.js).
 */

export const DATA_MODEL_HISTORY_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS studio_app_data_model_versions (
        id TEXT PRIMARY KEY,
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        model JSONB NOT NULL,
        summary TEXT,
        restored_from INTEGER,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS idx_studio_app_data_model_versions_app ON studio_app_data_model_versions(app_id, version DESC)`,
]);

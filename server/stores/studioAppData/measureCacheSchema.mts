/**
 * The table of cached measure answers (stores/studioAppData/measureCache.mts uses it; its initDB,
 * in storeModules.js, creates it at boot). A leaf, so the schema and the store need not import
 * each other.
 *
 * One row per app, query and viewer scope: the answer as JSON, its size, and the data versions
 * of the tables it read. A viewer scope is a hash of the role and the access predicates the
 * query ran under (appStudio/measureRead.mts), so two viewers share a row only when they read
 * exactly the same rows. The rows go with their app (the foreign key).
 */

export const MEASURE_CACHE_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS studio_app_measure_cache (
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        query_hash TEXT NOT NULL,
        viewer_scope_key TEXT NOT NULL,
        version_key TEXT NOT NULL,
        result JSONB NOT NULL,
        bytes INTEGER NOT NULL,
        computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (app_id, query_hash, viewer_scope_key)
    )`,
    'CREATE INDEX IF NOT EXISTS idx_studio_app_measure_cache_age ON studio_app_measure_cache (app_id, computed_at)',
]);

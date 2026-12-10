/**
 * The table of the cached column profiles of app tables (stores/studioAppData/tableProfiles.mts
 * uses it; ./schema.js runs it). A leaf, so the schema and the store need not import each other.
 *
 * One row per app table: the profile (core/dataEngine/tableLookupProfile.mts) as JSON, read as the
 * app's owner, and what it was computed from: the table's data version and a signature of its
 * fields. The rows go with their app (the foreign key).
 */

export const TABLE_PROFILES_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS studio_app_table_profiles (
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        table_id TEXT NOT NULL,
        data_version INTEGER NOT NULL DEFAULT 0,
        model_sig TEXT NOT NULL DEFAULT '',
        profile JSONB NOT NULL,
        computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (app_id, table_id)
    )`,
]);

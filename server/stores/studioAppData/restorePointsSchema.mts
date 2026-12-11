/**
 * The core tables of the restore points and the change route of the data model (./schema.js runs
 * them; stores/studioAppData/restorePointStore.mts and fieldChangeStore.mts query them). A leaf.
 *
 * studio_app_restore_points: one row per removal a data model save made. The values themselves
 * stay in the app's own schema (`_bf_removed_<tableId>`, appStudio/goLive/restorePointRows.mts);
 * this row holds what a restore needs to put them back: the table, the removed field descriptors
 * (or the whole table descriptor), how many rows had a value, and until when it is kept
 * (STUDIO_APP_RESTORE_POINT_DAYS; NULL: until the app is gone). No row value is ever stored here.
 *
 * studio_app_field_changes: the change route of one field the live version reads (a new field
 * kept current from the old one by a derive rule, filled, switched to in the draft, published,
 * and the old field removed after a green watch). `step` says how far it is; `change` holds what
 * changes (type, required, unique), never a row value; `switched_version` the draft version the
 * switch wrote.
 */

export const RESTORE_POINTS_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS studio_app_restore_points (
        id TEXT PRIMARY KEY,
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        table_id TEXT NOT NULL,
        table_key TEXT NOT NULL,
        kind TEXT NOT NULL,
        fields JSONB NOT NULL DEFAULT '[]'::jsonb,
        table_def JSONB,
        rows INTEGER NOT NULL DEFAULT 0,
        model_version INTEGER,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ,
        restored_at TIMESTAMPTZ
    )`,
    `CREATE INDEX IF NOT EXISTS idx_studio_app_restore_points_app ON studio_app_restore_points(app_id, table_id, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_studio_app_restore_points_expiry ON studio_app_restore_points(expires_at) WHERE restored_at IS NULL`,
    `CREATE TABLE IF NOT EXISTS studio_app_field_changes (
        id TEXT PRIMARY KEY,
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        table_id TEXT NOT NULL,
        from_field_id TEXT NOT NULL,
        to_field_id TEXT NOT NULL,
        rule_id TEXT NOT NULL,
        change JSONB NOT NULL DEFAULT '{}'::jsonb,
        step TEXT NOT NULL DEFAULT 'filling',
        job_id TEXT,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        switched_at TIMESTAMPTZ,
        switched_version INTEGER,
        done_at TIMESTAMPTZ
    )`,
    // The draft version the switch wrote (0: it changed no draft): the finish knows which publication holds it.
    `ALTER TABLE studio_app_field_changes ADD COLUMN IF NOT EXISTS switched_version INTEGER`,
    `CREATE INDEX IF NOT EXISTS idx_studio_app_field_changes_app ON studio_app_field_changes(app_id, table_id, created_at DESC)`,
]);

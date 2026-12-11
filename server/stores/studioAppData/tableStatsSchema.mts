/**
 * The table of per-table data versions and row counts of an app (./rowCounts.js reads and writes
 * it; ./schema.js runs it). A leaf, so tests that build the schema by hand can create it too.
 *
 * One row per app table, keyed by the table KEY (what every caller has at hand). Not on the model
 * row: a write, a sync or an import bumps these all the time, and a lock on the model row made a
 * model save wait for every one of them.
 *
 * `data_version` 0 means never bumped; `row_count` NULL means never counted (a table only bumped,
 * or no longer in the model since the last recount). Both read as "not in the map".
 */

export const TABLE_STATS_DDL = `
    CREATE TABLE IF NOT EXISTS studio_app_table_stats (
        app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
        table_key TEXT NOT NULL,
        data_version BIGINT NOT NULL DEFAULT 0,
        row_count BIGINT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (app_id, table_key)
    )
`;

/**
 * The one-time move of the JSONB maps `data_versions` and `row_counts` on studio_app_data_meta
 * into studio_app_table_stats. One statement, so the copy and the emptying of the maps commit
 * together; a row the table already holds wins. Once the maps are empty the statement finds
 * nothing to move, so it is safe on every start. The columns stay: an older release reads them as
 * empty maps (no cached version, no count until its next recount).
 */
export const TABLE_STATS_MOVE = `
    WITH old AS (
        SELECT app_id, data_versions, row_counts FROM studio_app_data_meta
         WHERE data_versions <> '{}'::jsonb OR row_counts <> '{}'::jsonb
         FOR UPDATE
    ), keyed AS (
        SELECT o.app_id, k.key,
               o.data_versions ->> k.key AS v,
               o.row_counts ->> k.key AS n
          FROM old o
          CROSS JOIN LATERAL (
              SELECT jsonb_object_keys(o.data_versions) AS key
              UNION SELECT jsonb_object_keys(o.row_counts)
          ) k
    ), copied AS (
        INSERT INTO studio_app_table_stats (app_id, table_key, data_version, row_count)
        SELECT app_id, key,
               CASE WHEN v ~ '^[0-9]{1,15}$' THEN v::bigint ELSE 0 END,
               CASE WHEN n IS NULL THEN NULL WHEN n ~ '^[0-9]{1,15}$' THEN n::bigint ELSE 0 END
          FROM keyed
        ON CONFLICT (app_id, table_key) DO NOTHING
        RETURNING 1
    )
    UPDATE studio_app_data_meta m
       SET data_versions = '{}'::jsonb, row_counts = '{}'::jsonb
      FROM old
     WHERE m.app_id = old.app_id
`;

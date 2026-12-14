// @typecheck
/**
 * Per-table data versions (cache-invalidation tokens) and row counts of an
 * app, one row per table in studio_app_table_stats, and the authoritative
 * recount against the per-app engine.
 *
 * NOT ON THE MODEL ROW. These change on every write, sync and import; a
 * read-modify-write of a map on studio_app_data_meta held that row's lock for
 * each of them, so a model save waited for a running load. Each bump here is
 * one statement on the table's own row and never touches the model row: a
 * save and a load do not wait for each other.
 *
 * OWNER-SCOPED, as before: a call for an app the owner has no data model row
 * for (not owned, or no model saved yet) changes nothing and answers null
 * (getRowCounts: {}).
 */

const { getOne, getAll, withTransaction } = require('../../db');
const queryCompiler = require('../../appStudio/queryCompiler');
const { deps } = require('./cycleDeps');
const { initDB } = require('./schema');

/** The owner's model row exists: the scope every statement here carries ($1 app, $ownerParam owner). */
const OWNED = (ownerParam) => `EXISTS (SELECT 1 FROM studio_app_data_meta m WHERE m.app_id = $1 AND m.owner_user_id = ${ownerParam})`;

/** @param {unknown} v */
const whole = (v) => Math.max(0, parseInt(String(v), 10) || 0);

/**
 * Bump a table's data version (a monotonically-increasing cache-invalidation
 * token). Owner-scoped. Returns the new value, or null when the app isn't
 * owned / has no meta row yet.
 */
async function bumpDataVersion(appId, tableKey, ownerId) {
    await initDB();
    const r = await getOne(
        `INSERT INTO studio_app_table_stats (app_id, table_key, data_version)
         SELECT $1, $2, 1 WHERE ${OWNED('$3')}
         ON CONFLICT (app_id, table_key) DO UPDATE
            SET data_version = studio_app_table_stats.data_version + 1, updated_at = NOW()
         RETURNING data_version`,
        [appId, tableKey, ownerId],
    );
    return r ? whole(r.data_version) : null;
}

/**
 * Set a data version to a given value (owner-scoped): the version of a table that another one was
 * built from (appStudio/warehouse/summaryFreshness.mts keeps it under a key no table can have).
 * Returns the value, or null when the app isn't owned.
 * @param {string | number} version
 */
async function setDataVersion(appId, tableKey, version, ownerId) {
    await initDB();
    const r = await getOne(
        `INSERT INTO studio_app_table_stats (app_id, table_key, data_version)
         SELECT $1, $2, $3 WHERE ${OWNED('$4')}
         ON CONFLICT (app_id, table_key) DO UPDATE SET data_version = EXCLUDED.data_version, updated_at = NOW()
         RETURNING data_version`,
        [appId, tableKey, whole(version), ownerId],
    );
    return r ? whole(r.data_version) : null;
}

/** Row counts of the app's tables, by table key (owner-scoped). {} when no meta row. */
async function getRowCounts(appId, ownerId) {
    await initDB();
    const rows = await getAll(
        `SELECT s.table_key, s.row_count FROM studio_app_table_stats s
          WHERE s.app_id = $1 AND s.row_count IS NOT NULL AND ${OWNED('$2')}`,
        [appId, ownerId],
    );
    /** @type {Record<string, number>} */
    const out = {};
    for (const r of rows || []) out[r.table_key] = whole(r.row_count);
    return out;
}

/**
 * Set one table's row count (owner-scoped). Returns the full map, or null.
 * @param {string | number} count
 */
async function setRowCount(appId, tableKey, count, ownerId) {
    await initDB();
    const r = await getOne(
        `INSERT INTO studio_app_table_stats (app_id, table_key, row_count)
         SELECT $1, $2, $3 WHERE ${OWNED('$4')}
         ON CONFLICT (app_id, table_key) DO UPDATE SET row_count = EXCLUDED.row_count, updated_at = NOW()
         RETURNING table_key`,
        [appId, tableKey, whole(count), ownerId],
    );
    return r ? getRowCounts(appId, ownerId) : null;
}

/**
 * Delta-bump one table's cached row count (+1 create, -1 delete), clamped ≥ 0.
 * Returns the full map, or null when not owned.
 * @param {string | number} delta
 */
async function bumpRowCount(appId, tableKey, delta, ownerId) {
    await initDB();
    const d = parseInt(String(delta), 10) || 0;
    const r = await getOne(
        `INSERT INTO studio_app_table_stats (app_id, table_key, row_count)
         SELECT $1, $2, GREATEST(0, $3::bigint) WHERE ${OWNED('$4')}
         ON CONFLICT (app_id, table_key) DO UPDATE
            SET row_count = GREATEST(0, COALESCE(studio_app_table_stats.row_count, 0) + $3::bigint), updated_at = NOW()
         RETURNING table_key`,
        [appId, tableKey, d, ownerId],
    );
    return r ? getRowCounts(appId, ownerId) : null;
}

/**
 * Authoritative recount: COUNT(*) every given model table in the per-app
 * database (owner-scoped) and write those counts; a table that is not given
 * (dropped) has no count from now on. Its row stays, so its data version keeps
 * counting up if a table of that key comes back (a cached read of the old
 * table never matches). Called best-effort after a successful saveDataModel;
 * a table whose physical relation is missing counts as 0. Returns the counts
 * of the given tables, or null when the app isn't owned.
 */
async function recountRows(appId, ownerId, tables) {
    await initDB();
    /** @type {Record<string, number>} */
    const fresh = {};
    for (const t of (Array.isArray(tables) ? tables : [])) {
        if (!t || typeof t.key !== 'string' || !t.key) continue;
        try {
            const { sql, params } = queryCompiler.compileAggregate(
                // The recount is the owner's: every row, whatever a table's row rules or column rights.
                t, { aggregates: [{ fn: 'count', as: 'n' }] }, queryCompiler.OWNER_ACCESS
            );
            const { rows } = await deps.studioAppDbStore.query(ownerId, appId, sql, params);
            fresh[t.key] = rows && rows[0] ? whole(rows[0].n) : 0;
        } catch (_) {
            fresh[t.key] = 0; // physical table missing/mid-migration — authoritative 0
        }
    }
    const keys = Object.keys(fresh);
    return withTransaction(async (/** @type {{ query: (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }> }} */ client) => {
        const owned = await client.query(`SELECT 1 AS ok WHERE ${OWNED('$2')}`, [appId, ownerId]);
        if (!owned.rows.length) return null;
        await client.query(
            `UPDATE studio_app_table_stats SET row_count = NULL, updated_at = NOW()
              WHERE app_id = $1 AND row_count IS NOT NULL AND NOT (table_key = ANY($2::text[]))`,
            [appId, keys],
        );
        if (keys.length) {
            await client.query(
                `INSERT INTO studio_app_table_stats (app_id, table_key, row_count)
                 SELECT $1, k, n FROM unnest($2::text[], $3::bigint[]) AS u(k, n)
                 ON CONFLICT (app_id, table_key) DO UPDATE SET row_count = EXCLUDED.row_count, updated_at = NOW()`,
                [appId, keys, keys.map((k) => fresh[k])],
            );
        }
        return fresh;
    });
}

module.exports = { bumpDataVersion, setDataVersion, getRowCounts, setRowCount, bumpRowCount, recountRows };

// @typecheck strict
/**
 * An in-memory stand-in for the statements stores/studioAppData/rowCounts.js (and getDataModel)
 * issue against studio_app_table_stats, for the store tests that replace Postgres with a table
 * map. The statements are few and fixed, so each is answered by what it means rather than parsed.
 *
 * `tables` must hold `studio_app_data_meta` (the owner scope) and `studio_app_table_stats`.
 * `answer(sql, params)` returns a result for a statement of the stats table, or undefined.
 */

/**
 * @param {Record<string, Array<Record<string, any>>>} tables
 */
function makeTableStatsFake(tables) {
    const owned = (/** @type {unknown} */ appId, /** @type {unknown} */ ownerId) =>
        tables.studio_app_data_meta.some((r) => r.app_id === appId && r.owner_user_id === ownerId);
    const statOf = (/** @type {unknown} */ appId, /** @type {unknown} */ key) => {
        let row = tables.studio_app_table_stats.find((r) => r.app_id === appId && r.table_key === key);
        if (!row) {
            row = { app_id: appId, table_key: key, data_version: 0, row_count: null };
            tables.studio_app_table_stats.push(row);
        }
        return row;
    };
    const mapOf = (/** @type {unknown} */ appId, /** @type {'data_version' | 'row_count'} */ col) => {
        /** @type {Record<string, number>} */
        const out = {};
        for (const r of tables.studio_app_table_stats) {
            if (r.app_id !== appId || r[col] === null || (col === 'data_version' && Number(r[col]) === 0)) continue;
            out[r.table_key] = Number(r[col]);
        }
        return out;
    };
    const result = (/** @type {Array<Record<string, unknown>>} */ rows) => ({ rows, rowCount: rows.length });
    const one = (/** @type {boolean} */ ok, /** @type {Record<string, unknown>} */ row) => result(ok ? [row] : []);

    /** @type {Array<[(s: string) => boolean, (p: any[]) => { rows: Array<Record<string, unknown>>, rowCount: number }]>} */
    const handlers = [
        // The one-time move of the old JSONB maps.
        [(s) => s.startsWith('WITH old AS'), () => result([])],
        // getDataModel: the model row with the maps put back together.
        [(s) => s.includes('jsonb_object_agg') && s.includes('FROM studio_app_data_meta m'), (p) => {
            const meta = tables.studio_app_data_meta.find((r) => r.app_id === p[0] && r.owner_user_id === p[1]);
            return result(meta ? [{ ...meta, data_versions: mapOf(p[0], 'data_version'), row_counts: mapOf(p[0], 'row_count') }] : []);
        }],
        [(s) => s.startsWith('SELECT 1 AS ok'), (p) => one(owned(p[0], p[1]), { ok: 1 })],
        [(s) => s.includes('RETURNING data_version'), (p) => { // bumpDataVersion
            if (!owned(p[0], p[2])) return result([]);
            const row = statOf(p[0], p[1]);
            row.data_version = Number(row.data_version) + 1;
            return one(true, { data_version: row.data_version });
        }],
        [(s) => s.includes('SELECT s.table_key, s.row_count'), (p) => { // getRowCounts
            const counts = owned(p[0], p[1]) ? mapOf(p[0], 'row_count') : {};
            return result(Object.entries(counts).map(([table_key, row_count]) => ({ table_key, row_count })));
        }],
        [(s) => s.includes('SELECT $1, $2, $3 WHERE'), (p) => { // setRowCount
            if (!owned(p[0], p[3])) return result([]);
            statOf(p[0], p[1]).row_count = p[2];
            return one(true, { table_key: p[1] });
        }],
        [(s) => s.includes('GREATEST(0, COALESCE'), (p) => { // bumpRowCount
            if (!owned(p[0], p[3])) return result([]);
            const row = statOf(p[0], p[1]);
            row.row_count = Math.max(0, Number(row.row_count || 0) + Number(p[2]));
            return one(true, { table_key: p[1] });
        }],
        [(s) => s.includes('SET row_count = NULL'), (p) => { // recountRows: tables no longer in the model
            for (const r of tables.studio_app_table_stats) if (r.app_id === p[0] && !p[1].includes(r.table_key)) r.row_count = null;
            return result([]);
        }],
        [(s) => s.includes('unnest($2::text[], $3::bigint[])'), (p) => { // recountRows: the fresh counts
            p[1].forEach((/** @type {string} */ k, /** @type {number} */ i) => { statOf(p[0], k).row_count = p[2][i]; });
            return { rows: [], rowCount: p[1].length };
        }],
    ];

    /**
     * @param {string} sql
     * @param {any[]} [params]
     */
    function answer(sql, params = []) {
        const s = String(sql).trim();
        if (!s.includes('studio_app_table_stats') && !s.startsWith('SELECT 1 AS ok')) return undefined;
        for (const [matches, handle] of handlers) if (matches(s)) return handle(params);
        throw new Error(`table stats fake: unsupported statement: ${s.slice(0, 120)}`);
    }
    return { answer };
}

module.exports = { makeTableStatsFake };

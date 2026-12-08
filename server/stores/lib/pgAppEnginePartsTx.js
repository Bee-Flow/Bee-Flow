// @typecheck
/**
 * Transaction-scoped sub-factories of the Postgres app-data engine
 * (pgAppEngine.js composes them). `makeTx` owns the ownership/interlock check and
 * the app-scoped transaction; `makeStatements` and `makeMigration` run on top of
 * it. Moved verbatim out of createPgAppEngine: same SQL, same scoping.
 *
 * @typedef {import('./pgAppEngineHelpers').EngineError} EngineError
 */

'use strict';
const log = require('../../telemetry/log');
const {
    MAX_RESULT_ROWS, MAX_BATCH_STATEMENTS, OWNERSHIP_TTL_MS,
    quoteIdent, validateSql, toDollarParams, normalizeParams, normalizeRows, mapPgError, computedTriggerSite,
} = require('./pgAppEngineHelpers');
const { bestEffort } = require('../../utils/bestEffort');
const { runTransaction } = require('../../utils/txRollback');

/**
 * A mapped engine error keeps the plan index of the migration statement that
 * failed (or the op index of the probe that failed) and its SQLSTATE (the
 * store maps both to a fixed reason). An error from the row trigger that
 * assigns a table's stored computed fields also keeps the function and the line
 * of the assignment that failed (`computedTrigger`), which is how the field is
 * named: on the mapped error and on an error that passes through unmapped.
 * @param {Error & { migrationStatementIndex?: number, migrationOpIndex?: number, sqlState?: string, computedTrigger?: { fn: string, line: number } }} mapped
 * @param {{ migrationStatementIndex?: unknown, migrationOpIndex?: unknown, code?: unknown }} original
 */
function keepStatementIndex(mapped, original) {
    if (!mapped || !original) return mapped;
    const site = computedTriggerSite(original);
    if (site) mapped.computedTrigger = site;
    if (mapped === original) return mapped;
    const hasStatement = Number.isInteger(original.migrationStatementIndex);
    const hasOp = Number.isInteger(original.migrationOpIndex);
    if (hasStatement) mapped.migrationStatementIndex = /** @type {number} */ (original.migrationStatementIndex);
    if (hasOp) mapped.migrationOpIndex = /** @type {number} */ (original.migrationOpIndex);
    if ((hasStatement || hasOp) && typeof original.code === 'string') mapped.sqlState = original.code;
    return mapped;
}

/** Ownership/interlock check + the app-scoped transaction wrapper. */
function makeTx({ getClient, entityLabel, schemaFor, assertAccessFn, ownershipCache, engineMigratingFn }) {
    function schemaIdent(appId) {
        return quoteIdent(schemaFor(appId));
    }

    /**
     * Verify (on the transaction's client) that `ownerId` owns `appId` and that
     * the app is marked for THIS engine. Row facts are cached 60 s; the
     * decisions are made per call, so a wrong owner is refused even on a cache
     * hit. Runs BEFORE search_path is narrowed, so studio_apps resolves.
     */
    async function assertOwnership(client, ownerId, appId) {
        if (assertAccessFn) return assertAccessFn(client, ownerId, appId);
        const cached = ownershipCache.get(appId);
        let row = (cached && (Date.now() - cached.ts) < OWNERSHIP_TTL_MS) ? cached : null;
        if (!row) {
            const res = await client.query('SELECT user_id, engine FROM studio_apps WHERE id = $1', [appId]);
            if (!res.rows || res.rows.length === 0) {
                /** @type {EngineError} */
                const e = new Error(`${entityLabel} app not found`);
                e.status = 404;
                throw e;
            }
            row = { ownerId: res.rows[0].user_id, engine: res.rows[0].engine, ts: Date.now() };
            // Only an app that IS on this engine is remembered. An app that is not may be moved
            // here any moment, by this replica or by another one whose commit this process never
            // hears of, and must then be served at once, not a cache lifetime later.
            if (row.engine === 'pg') ownershipCache.set(appId, row);
        }
        if (row.ownerId !== ownerId) {
            throw new Error(`${entityLabel} handle owned by another user — refusing to share`);
        }
        if (row.engine !== 'pg') {
            // While the server is still moving apps to Postgres at start, an app that has not
            // moved yet is a matter of waiting, and the caller is told so: `safe` and `expose`
            // let the routes pass this sentence on as it is (it names nothing of the app).
            if (typeof engineMigratingFn === 'function' && engineMigratingFn()) {
                /** @type {EngineError & { safe?: boolean, expose?: boolean }} */
                const moving = new Error('The data of this app is being moved to a new database. Try again in a few minutes.');
                moving.code = 'engine_migrating';
                moving.status = 503;
                moving.safe = true;
                moving.expose = true;
                throw moving;
            }
            // The move has ended and this app is still not on Postgres: its move failed (the
            // reason, per field, is on its row and in its data model screen). Said as a sentence
            // that names nothing of the app, so the routes pass it on.
            /** @type {EngineError & { safe?: boolean, expose?: boolean }} */
            const e = new Error('The data of this app could not be moved to the new database yet. The owner can open the data model to see why.');
            e.code = 'engine_not_moved';
            e.status = 503;
            e.safe = true;
            e.expose = true;
            throw e;
        }
    }

    /**
     * One app-scoped transaction: BEGIN [READ ONLY] → ownership/interlock →
     * SET LOCAL search_path = "app_<id>", pg_temp → fn(client) → COMMIT.
     * ROLLBACK on any error (mapped through mapPgError), client ALWAYS
     * released. READ ONLY makes Postgres itself enforce the sqlite engine's
     * "query() never mutates" rule — no fragile SQL sniffing.
     */
    async function withAppTx(ownerId, appId, { readOnly = false } = {}, fn) {
        const tx = await getClient();
        try {
            return await runTransaction(tx, async (client) => {
                await assertOwnership(client, ownerId, appId);
                await client.query(`SET LOCAL search_path = ${schemaIdent(appId)}, pg_temp`);
                return fn(client);
            }, { begin: readOnly ? 'BEGIN READ ONLY' : 'BEGIN' });
        } catch (err) {
            throw keepStatementIndex(mapPgError(err), err);
        }
    }

    return { schemaIdent, assertOwnership, withAppTx };
}

/** query / exec / batch: the statement runners. */
function makeStatements({ withAppTx }) {
    // ── Facade contract ─────────────────────────────────────────────

    /**
     * Read-only SELECT → { rows, columns, truncated } (rows capped at 10k).
     * @param {string} sql
     */
    async function query(ownerId, appId, sql, params = []) {
        validateSql(sql);
        const safeParams = normalizeParams(params);
        const converted = toDollarParams(sql, safeParams.length);
        return withAppTx(ownerId, appId, { readOnly: true }, async (client) => {
            const result = await client.query(converted, safeParams);
            const rows = normalizeRows(result);
            let truncated = false;
            if (rows.length > MAX_RESULT_ROWS) {
                rows.length = MAX_RESULT_ROWS;
                truncated = true;
            }
            return {
                rows,
                columns: result.fields?.map(f => f.name) || [],
                truncated,
            };
        });
    }

    /**
     * Single write/DDL statement → { changes }. With empty params and a
     * multi-statement string (compiler-joined DDL), runs it raw over the
     * simple protocol → { changes: 0, multi: true } — mirroring the sqlite
     * engine's db.exec path.
     * @param {string} sql
     */
    async function exec(ownerId, appId, sql, params = []) {
        validateSql(sql);
        const safeParams = normalizeParams(params);
        return withAppTx(ownerId, appId, {}, async (client) => {
            if (safeParams.length === 0 && /;\s*\S/.test(sql.trim())) {
                await client.query(sql); // simple protocol, several statements
                return { changes: 0, multi: true };
            }
            const converted = toDollarParams(sql, safeParams.length);
            const result = await client.query(converted, safeParams);
            return { changes: typeof result.rowCount === 'number' ? result.rowCount : 0 };
        });
    }

    /**
     * Run statements [{ sql, params? }] in ONE transaction. Per-statement
     * result: { rows } for row-returning statements, else { changes }.
     * `result.command === 'SELECT'` decides — a /^select/i sniff would misfile
     * the percentile CTE (`WITH … SELECT`) and any future RETURNING.
     */
    async function batch(ownerId, appId, statements) {
        if (!Array.isArray(statements) || statements.length === 0) {
            throw new Error('batch() requires a non-empty statements array');
        }
        if (statements.length > MAX_BATCH_STATEMENTS) {
            throw new Error(`batch() supports at most ${MAX_BATCH_STATEMENTS} statements per call`);
        }
        return withAppTx(ownerId, appId, {}, async (client) => {
            const results = [];
            for (let i = 0; i < statements.length; i++) {
                const s = statements[i];
                validateSql(s?.sql);
                const safeParams = normalizeParams(s?.params);
                const converted = toDollarParams(s.sql, safeParams.length);
                const result = await client.query(converted, safeParams);
                if (result.command === 'SELECT') {
                    const rows = normalizeRows(result);
                    results.push({ rows: rows.slice(0, MAX_RESULT_ROWS) });
                } else {
                    const changes = typeof result.rowCount === 'number' ? result.rowCount : 0;
                    // A statement that MUST change a row (a transaction step's update/delete):
                    // none changed rolls the whole batch back (studioAppDbStore.js, batch contract).
                    if (s.expectChanges === true && changes === 0) {
                        throw Object.assign(new Error(`batch statement ${i} changed no rows`), { code: 'batch_no_rows', statementIndex: i });
                    }
                    results.push({ changes });
                }
            }
            return results;
        });
    }

    return { query, exec, batch };
}

/**
 * The refusal of a plan whose refusing probes counted unconvertible values: the
 * same error the SQLite engine throws (core/dataEngine/dataModel/tolerantDdl.js;
 * stores may not reach up into core, so it is spelled here too).
 * @param {Array<{ refuse: boolean, bad: number }>} probed
 */
function throwIfRefused(probed) {
    if (!probed.some((p) => p.refuse && p.bad > 0)) return;
    /** @type {Error & { code?: string, probed?: unknown[] }} */
    const err = new Error('A field type conversion found values that cannot be converted');
    err.code = 'migration_precondition';
    err.probed = probed;
    throw err;
}

/**
 * The COUNT probes of a planned migration (planMigration's), run on the
 * migration's own client right before the statement each names. A refusing
 * probe first locks its table against writers until COMMIT, so its count stays
 * exact.
 * @param {{ query: (sql: string) => Promise<any> }} c
 * @param {Array<{ sql: string, at: number, opIndex: number, refuse?: boolean, tableKey?: string }>} probes
 */
function probeRunner(c, probes) {
    const probeList = Array.isArray(probes) ? probes : [];
    /** @type {Array<{ opIndex: number, refuse: boolean, n: number, bad: number }>} */
    const probed = [];
    const locked = new Set();
    /** @param {number} at */
    const runProbes = async (at) => {
        for (const pr of probeList) {
            if (pr.at !== at) continue;
            validateSql(pr.sql);
            if (pr.refuse && pr.tableKey && !locked.has(pr.tableKey)) {
                locked.add(pr.tableKey);
                await c.query(`LOCK TABLE ${quoteIdent(pr.tableKey)} IN SHARE ROW EXCLUSIVE MODE`);
            }
            let r;
            try {
                r = await c.query(pr.sql);
            } catch (e) {
                // A failing probe belongs to its op: the caller reports it as that op's failure.
                if (e && typeof e === 'object') e.migrationOpIndex = pr.opIndex;
                throw e;
            }
            const row = r.rows?.[0] || {};
            probed.push({ opIndex: pr.opIndex, refuse: pr.refuse === true, n: Number(row.n) || 0, bad: Number(row.bad) || 0 });
        }
    };
    return { probed, runProbes };
}

/** applyMigration / getSchemaStamp: DDL replay and the schema stamp. */
function makeMigration({ logPrefix, schemaIdent, assertOwnership, withAppTx }) {
    /**
     * Apply a migration plan. Tolerant replay is NATIVE here: each statement
     * runs under a SAVEPOINT, and the two "already applied" SQLSTATEs —
     * 42701 (duplicate column) and 42P07 (duplicate table/index) — roll back
     * to the savepoint and are recorded as skipped; anything else aborts the
     * whole transaction. With { targetVersion } the same transaction stamps
     * the per-schema `_meta.schema_stamp` (the PRAGMA user_version analog), so
     * schema change + stamp are atomic exactly like the sqlite override.
     *
     * With { client } the statements run on the CALLER's transaction (no
     * BEGIN/COMMIT here — the B3 migrator owns the boundary; note SET LOCAL
     * search_path then lives until the caller's COMMIT). Without it, the
     * engine opens its own transaction. With { beforePlan } the caller's step runs first, in
     * that transaction and on the schema (core/dataEngine/storedComputedConvert.mts).
     * @param {string} ownerId
     * @param {string} appId
     * @param {string[]} orderedDDL
     * @param {{ targetVersion?: number | null, client?: import('pg').PoolClient | null, probes?: Array<{ sql: string, at: number, opIndex: number, refuse?: boolean, tableKey?: string }>, beforePlan?: ((client: { query: (sql: string, params?: unknown[]) => Promise<any> }) => Promise<unknown>) | null }} [opts]
     */
    async function applyMigration(ownerId, appId, orderedDDL, { targetVersion = null, client = null, probes = [], beforePlan = null } = {}) {
        if (!Array.isArray(orderedDDL)) {
            throw new Error('applyMigration requires an array of DDL strings');
        }
        if (orderedDDL.length > 500) {
            throw new Error('applyMigration supports at most 500 statements per call');
        }
        const stampVersion = (Number.isInteger(targetVersion) && targetVersion >= 0) ? targetVersion : null;
        if (orderedDDL.length === 0 && stampVersion === null) return { applied: 0, skipped: [] };

        const work = async (c) => {
            // The plan's CREATE TABLEs assume the app schema exists; first
            // migration is where it comes to exist. Without this, search_path
            // would fall through to pg_temp and CREATE TABLE would land in a
            // TEMPORARY schema — a silent data-loss trap.
            await c.query(`CREATE SCHEMA IF NOT EXISTS ${schemaIdent(appId)}`);
            if (beforePlan) await beforePlan(c);
            /** @type {{ sql: string; reason: string; }[]} */
            const skipped = [];
            let applied = 0;
            const { probed, runProbes } = probeRunner(c, probes);
            for (const [i, ddl] of orderedDDL.entries()) {
                if (typeof ddl !== 'string' || !ddl.trim()) {
                    throw new Error('DDL statement must be a non-empty string');
                }
                validateSql(ddl);
                await runProbes(i);
                await c.query('SAVEPOINT sp_migrate');
                try {
                    await c.query(ddl); // may be multi-statement (CREATE TABLE + its indexes)
                    applied++;
                    await c.query('RELEASE SAVEPOINT sp_migrate');
                } catch (e) {
                    if (e && (e.code === '42701' || e.code === '42P07')) {
                        await c.query('ROLLBACK TO SAVEPOINT sp_migrate');
                        const reason = e.code === '42701' ? 'column already added' : 'table or index already created';
                        skipped.push({ sql: ddl, reason });
                        log.warn(`[${logPrefix}] tolerant DDL skipped (${reason}): ${String(ddl).replace(/\s+/g, ' ').slice(0, 200)}`);
                        continue;
                    }
                    if (e && typeof e === 'object') e.migrationStatementIndex = i;
                    throw e;
                }
            }
            await runProbes(orderedDDL.length);
            throwIfRefused(probed);
            if (stampVersion !== null) {
                await c.query('CREATE TABLE IF NOT EXISTS "_meta" (key TEXT PRIMARY KEY, value TEXT)');
                // GREATEST, not EXCLUDED.value: two replicas can apply plans in
                // either order, and a slow one finishing second would stamp
                // the tenant BACKWARDS — the stamp then reads as drift against a
                // model_version that is actually correct, and the repair path
                // built on it re-runs a migration that already landed. The
                // regex guard keeps a hand-edited / non-numeric value from
                // aborting the whole transaction on a cast.
                await c.query(
                    `INSERT INTO "_meta" (key, value) VALUES ('schema_stamp', $1)
                     ON CONFLICT (key) DO UPDATE SET value = GREATEST(
                         CASE WHEN "_meta".value ~ '^[0-9]+$' THEN "_meta".value::bigint ELSE 0 END,
                         EXCLUDED.value::bigint
                     )::text`,
                    [String(stampVersion)],
                );
            }
            return { applied, skipped, probed };
        };

        if (client) {
            // Caller owns the transaction boundary — verify + scope on THEIR
            // client, run, and let them commit/rollback.
            //
            // AND HAND THE SEARCH PATH BACK. SET LOCAL lives until the
            // caller's COMMIT, so without the restore below every statement
            // the caller runs AFTER this — saveDataModel's own write to
            // studio_app_data_meta, for one — looks for a public table on a
            // path that no longer contains public. That made saving a data
            // model on the Postgres engine fail outright: installing a
            // template, adding a table, adding a column. The migrator
            // already restores the path by hand before it touches
            // studio_apps; this is the same discipline, moved into the
            // function that narrows it.
            await assertOwnership(client, ownerId, appId);
            await client.query(`SET LOCAL search_path = ${schemaIdent(appId)}, pg_temp`);
            try {
                return await work(client);
            } catch (err) {
                throw keepStatementIndex(mapPgError(err), err);
            } finally {
                // DEFAULT = the session's configured path, for the rest of
                // this transaction. A failure here is swallowed: if the
                // transaction is already aborted the caller's error is the
                // one that matters.
                try { await client.query('SET LOCAL search_path = DEFAULT'); } catch (err) { bestEffort('stores/lib/pgAppEnginePartsTx:applyMigration', err); /* aborted tx */ }
            }
        }
        return withAppTx(ownerId, appId, {}, work);
    }

    /**
     * The engine-agnostic schema stamp (PRAGMA user_version analog): the value
     * of `_meta.schema_stamp`, 0 when the schema / table / row doesn't exist.
     */
    async function getSchemaStamp(ownerId, appId) {
        return withAppTx(ownerId, appId, { readOnly: true }, async (client) => {
            // to_regclass is search_path-aware and returns NULL (no error, no
            // aborted tx) when _meta doesn't exist yet.
            const reg = await client.query(`SELECT to_regclass('_meta') AS t`);
            if (!reg.rows?.[0]?.t) return 0;
            const res = await client.query(`SELECT value FROM "_meta" WHERE key = 'schema_stamp'`);
            const n = parseInt(res.rows?.[0]?.value, 10);
            return Number.isFinite(n) ? n : 0;
        });
    }

    return { applyMigration, getSchemaStamp };
}

module.exports = { makeTx, makeStatements, makeMigration };

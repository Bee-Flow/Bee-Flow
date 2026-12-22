// @typecheck
/**
 * Transaction-scoped sub-factories of the Postgres app-data engine (pgAppEngine.js composes
 * them). `makeTx` owns the ownership/interlock check and the app-scoped transaction;
 * `makeStatements` runs on top of it, as does `makeMigration` (pgAppEnginePartsMigration.js).
 *
 * @typedef {import('./pgAppEngineHelpers').EngineError} EngineError
 */

'use strict';
const {
    MAX_BATCH_STATEMENTS, OWNERSHIP_TTL_MS,
    quoteIdent, validateSql, toDollarParams, normalizeParams, normalizeRows, mapPgError, computedTriggerSite,
} = require('./pgAppEngineHelpers');
const { DEFAULT_STATEMENT_ROW_CAP, isAppTxKind, statementTimeoutMs } = require('./appEngineLimits.mts');
const { attachmentIds, enqueueAttachments } = require('./retentionAttachmentOutbox.mts');
const { bestEffort } = require('../../utils/bestEffort');
const { captureAfter, enforcePg } = require('./appRuleTransactions.mts');
const { runTransaction } = require('../../utils/txRollback');

/**
 * The kind of one app transaction (appEngineLimits.mts, AppTxKind): the one the caller names, else
 * `read` for a read-only transaction and `write` for any other.
 * @param {unknown} kind
 * @param {boolean} readOnly
 * @returns {import('./appEngineLimits.mts').AppTxKind}
 */
function txKindOf(kind, readOnly) {
    if (isAppTxKind(kind)) return kind;
    return readOnly ? 'read' : 'write';
}

/**
 * The transaction-local settings of one app transaction, in one statement: the statement time-out
 * of its kind and the app's data zone. `set_config(…, true)` lasts until COMMIT or ROLLBACK, so the
 * pooled connection goes back with the session's own values. Nothing is sent when neither applies.
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<unknown> }} client
 * @param {number | null} timeoutMs
 * @param {string | null} zone
 */
async function applyTxSettings(client, timeoutMs, zone) {
    /** @type {string[]} */
    const sets = [];
    /** @type {string[]} */
    const params = [];
    if (timeoutMs !== null) {
        params.push(String(Math.floor(timeoutMs)));
        sets.push(`set_config('statement_timeout', $${params.length}, true)`);
    }
    if (zone) {
        params.push(zone);
        sets.push(`set_config('TimeZone', $${params.length}, true)`);
    }
    if (sets.length) await client.query(`SELECT ${sets.join(', ')}`, params);
}

/**
 * A mapped engine error keeps the plan index of the failed migration statement (or probe op)
 * and its SQLSTATE (the store maps both to a fixed reason). An error from a stored-computed row trigger also keeps
 * the function and line that failed (`computedTrigger`), mapped or not: that names the field.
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

/**
 * The refusal of an app this engine does not serve, or null when it does: an app not on the
 * Postgres engine (studio_apps.engine), or one whose row says its data is in the other database
 * than the one this engine serves (studio_apps.data_database, stores/appDataDb.mts). While the
 * server is still moving apps at start, waiting is the answer. The sentences name nothing of the
 * app, so routes pass them on as they are (`safe`, `expose`).
 * @param {{ engine: string, location: string }} row
 * @param {string | null} want the database this engine serves, null when it does not ask
 * @param {boolean} moving is this server still moving apps at start?
 * @returns {(EngineError & { safe?: boolean, expose?: boolean }) | null}
 */
function servingRefusal(row, want, moving) {
    const elsewhere = want !== null && row.location !== want;
    if (row.engine === 'pg' && !elsewhere) return null;
    /** @type {[string, string]} */
    let said;
    if (moving) said = ['engine_migrating', 'The data of this app is being moved to a new database. Try again in a few minutes.'];
    else if (row.engine !== 'pg') said = ['engine_not_moved', 'The data of this app could not be moved to the new database yet. The owner can open the data model to see why.'];
    else if (row.location === 'app') said = ['data_elsewhere', 'The data of this app is in the separate app database, and this server is not set up to reach it. An administrator sets STUDIO_APP_DATABASE_URL again.'];
    else said = ['data_not_moved', 'The data of this app could not be moved to the new database yet. An administrator finds the reason in the server log.'];
    /** @type {EngineError & { safe?: boolean, expose?: boolean }} */
    const e = new Error(said[1]);
    e.code = said[0];
    e.status = 503;
    e.safe = true;
    e.expose = true;
    return e;
}

/**
 * The facts of one app row: on the transaction's own client, or through `ownershipQuery` (the core
 * database) when app data has a database of its own. With `withLocation` the row also says where
 * the app's data is. 404 when there is no such app.
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<any> }} client
 * @param {string} appId
 * @param {{ ownershipQuery?: (sql: string, params?: unknown[]) => Promise<any>, withLocation: boolean, entityLabel: string }} how
 */
async function readAppRow(client, appId, { ownershipQuery, withLocation, entityLabel }) {
    const sql = withLocation
        ? 'SELECT user_id, engine, data_database FROM studio_apps WHERE id = $1'
        : 'SELECT user_id, engine FROM studio_apps WHERE id = $1';
    const res = typeof ownershipQuery === 'function' ? await ownershipQuery(sql, [appId]) : await client.query(sql, [appId]);
    if (!res.rows || res.rows.length === 0) {
        /** @type {EngineError} */
        const e = new Error(`${entityLabel} app not found`);
        e.status = 404;
        throw e;
    }
    const r = res.rows[0];
    return { ownerId: r.user_id, engine: r.engine, location: r.data_database || 'core', ts: Date.now() };
}

/** Ownership/interlock check + the app-scoped transaction wrapper. */
function makeTx({ getClient, entityLabel, schemaFor, assertAccessFn, ownershipCache, engineMigratingFn, timeZoneFn, zoneCache, ownershipQuery, dataLocationFn, businessRules = false }) {
    function schemaIdent(appId) {
        return quoteIdent(schemaFor(appId));
    }

    /**
     * The app's data zone (stores/lib/appTimeZone.mts), cached like the ownership facts. Read
     * outside the transaction, so a failed lookup cannot abort it: it falls back to the session's
     * zone, the behaviour of an app without one. Without `timeZoneFn` (the automation datatables)
     * there is no zone.
     * @param {string} appId
     * @returns {Promise<string | null>}
     */
    async function zoneFor(appId) {
        if (typeof timeZoneFn !== 'function') return null;
        const cached = zoneCache.get(appId);
        if (cached && (Date.now() - cached.ts) < OWNERSHIP_TTL_MS) return cached.zone;
        let zone = null;
        try {
            const found = await timeZoneFn(appId);
            zone = typeof found === 'string' && found ? found : null;
        } catch (err) {
            bestEffort('stores/lib/pgAppEnginePartsTx:zoneFor', err);
            return null;
        }
        zoneCache.set(appId, { zone, ts: Date.now() });
        return zone;
    }

    /**
     * Verify (on the transaction's client) that `ownerId` owns `appId` and that
     * the app is marked for THIS engine. Row facts are cached 60 s; the
     * decisions are made per call, so a wrong owner is refused even on a cache
     * hit. Runs BEFORE search_path is narrowed, so studio_apps resolves. With app data in a
     * database of its own, the row is read from the core database (`ownershipQuery`), with the
     * same cache, and the app must be in the database this engine serves.
     *
     * `fresh` skips the cache: a migration may create the app's schema, and must not do that from
     * a row read before the app moved to the other database.
     * @param {{ query: (sql: string, params?: unknown[]) => Promise<any> }} client
     * @param {string} ownerId
     * @param {string} appId
     * @param {{ fresh?: boolean }} [opts]
     */
    async function assertOwnership(client, ownerId, appId, { fresh = false } = {}) {
        if (assertAccessFn) return assertAccessFn(client, ownerId, appId);
        const want = dataLocationFn ? dataLocationFn() : null;
        const cached = fresh ? null : ownershipCache.get(appId);
        let row = (cached && (Date.now() - cached.ts) < OWNERSHIP_TTL_MS) ? cached : null;
        if (!row) {
            row = await readAppRow(client, appId, { ownershipQuery, withLocation: want !== null, entityLabel });
            // Only an app this engine serves is remembered. An app it does not serve may be moved
            // here any moment, by this replica or by another one whose commit this process never
            // hears of, and must then be served at once, not a cache lifetime later.
            if (!servingRefusal(row, want, false)) ownershipCache.set(appId, row);
        }
        if (row.ownerId !== ownerId) {
            throw new Error(`${entityLabel} handle owned by another user — refusing to share`);
        }
        const refusal = servingRefusal(row, want, typeof engineMigratingFn === 'function' && engineMigratingFn());
        if (refusal) throw refusal;
    }

    /**
     * One app-scoped transaction: BEGIN [READ ONLY] → ownership/interlock →
     * the settings of its kind and the app's zone → SET LOCAL search_path =
     * "app_<id>", pg_temp → fn(client) → COMMIT.
     * ROLLBACK on any error (mapped through mapPgError), client ALWAYS
     * released. READ ONLY makes Postgres itself enforce the sqlite engine's
     * "query() never mutates" rule — no fragile SQL sniffing.
     *
     * `kind` (appEngineLimits.mts) picks the statement time-out: read, measure,
     * preview, load, or write (the pool's own). Without one, a read-only
     * transaction is a read and any other a write. The zone is the app's data
     * zone (appTimeZone.mts), the same for reading and writing, so a day is the
     * app's local day whether a chart groups by it or a write stores it.
     * @param {string} ownerId
     * @param {string} appId
     * @param {{ readOnly?: boolean, kind?: unknown, fresh?: boolean }} opts `fresh`: see assertOwnership
     * @param {(client: any, captures?: import('./appRuleTransactions.mts').Captures<Promise<void>>) => Promise<any>} fn
     */
    async function withAppTx(ownerId, appId, { readOnly = false, kind = undefined, fresh = false } = {}, fn) {
        const zone = await zoneFor(appId);
        const timeoutMs = statementTimeoutMs(txKindOf(kind, readOnly));
        const tx = await getClient();
        try {
            return await runTransaction(tx, async (client) => {
                await assertOwnership(client, ownerId, appId, { fresh });
                await applyTxSettings(client, timeoutMs, zone);
                await client.query(`SET LOCAL search_path = ${schemaIdent(appId)}, pg_temp`);
                if (businessRules && !readOnly && !fresh) return enforcePg(client, appId, captures => fn(client, captures));
                return fn(client);
            }, { begin: readOnly ? 'BEGIN READ ONLY' : 'BEGIN' });
        } catch (err) {
            throw keepStatementIndex(mapPgError(err), err);
        }
    }

    return { schemaIdent, assertOwnership, withAppTx };
}

/** Validate the entire receipt before committing either the delete or its outbox. */
async function deletionReceipt(client, result, cap, fileFields) {
    if (result.command !== 'DELETE' || !result.fields?.length || result.rows.length !== result.rowCount) {
        throw new Error('Expected DELETE RETURNING');
    }
    if (result.rows.length > cap) throw new Error('Deletion receipt exceeds the row cap');
    const rows = normalizeRows(result);
    if (!fileFields) return { changes: result.rowCount, rows };
    for (const { sql, params } of enqueueAttachments(attachmentIds(fileFields, rows))) {
        await client.query(toDollarParams(sql, params.length), params);
    }
    return { changes: result.rowCount };
}

/**
 * query / exec / batch: the statement runners. `rowCap` is the most rows one statement hands back,
 * asked per statement (the engine's config, pgAppEngine.js; DEFAULT_STATEMENT_ROW_CAP without one).
 * @param {{ withAppTx: ReturnType<typeof makeTx>['withAppTx'], rowCap?: () => number }} deps
 */
function makeStatements({ withAppTx, rowCap = () => DEFAULT_STATEMENT_ROW_CAP }) {
    // ── Facade contract ─────────────────────────────────────────────
    // Each runner takes an optional last argument `{ kind }`: the transaction
    // kind (appEngineLimits.mts) when it is not the default read or write.

    /**
     * Read-only SELECT → { rows, columns, truncated } (rows capped at rowCap()).
     * @param {string} sql
     * @param {{ kind?: unknown }} [opts]
     */
    async function query(ownerId, appId, sql, params = [], opts = {}) {
        validateSql(sql);
        const safeParams = normalizeParams(params);
        const converted = toDollarParams(sql, safeParams.length);
        return withAppTx(ownerId, appId, { readOnly: true, kind: opts.kind }, async (client) => {
            const result = await client.query(converted, safeParams);
            const rows = normalizeRows(result);
            let truncated = false;
            const cap = rowCap();
            if (rows.length > cap) {
                rows.length = cap;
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
     * @param {{ kind?: unknown }} [opts]
     */
    async function exec(ownerId, appId, sql, params = [], opts = {}) {
        validateSql(sql);
        const safeParams = normalizeParams(params);
        return withAppTx(ownerId, appId, { kind: opts.kind }, async (client) => {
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
     * @param {{ kind?: unknown }} [opts]
     */
    async function batch(ownerId, appId, statements, opts = {}) {
        if (!Array.isArray(statements) || statements.length === 0) {
            throw new Error('batch() requires a non-empty statements array');
        }
        if (statements.length > MAX_BATCH_STATEMENTS) {
            throw new Error(`batch() supports at most ${MAX_BATCH_STATEMENTS} statements per call`);
        }
        return withAppTx(ownerId, appId, { kind: opts.kind }, async (client, captures) => {
            const results = [];
            const cap = rowCap();
            for (let i = 0; i < statements.length; i++) {
                const s = statements[i];
                validateSql(s?.sql);
                const safeParams = normalizeParams(s?.params);
                const converted = toDollarParams(s.sql, safeParams.length);
                const result = await client.query(converted, safeParams);
                if (s.returnDeleted === true) {
                    results.push(await deletionReceipt(client, result, cap, s.retentionFileFields));
                } else if (result.command === 'SELECT') {
                    const snapshot = { rows: normalizeRows(result).slice(0, cap) };
                    captureAfter(captures, s.captureAfter, async () => {
                        snapshot.rows = normalizeRows(await client.query(converted, safeParams)).slice(0, cap);
                    });
                    results.push(snapshot);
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

    /**
     * Run `fn` in ONE app transaction with a statement runner that answers every statement's
     * rows (a RETURNING included) and its row count: `fn` decides what comes next from what a
     * statement answered, and a throw in `fn` rolls everything back. For the writers that
     * need that (the warehouse's bulk write guard); every statement is checked as in `exec`.
     * @template T
     * @param {string} ownerId
     * @param {string} appId
     * @param {{ kind?: unknown }} opts
     * @param {(run: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[], changes: number }>) => Promise<T>} fn
     * @returns {Promise<T>}
     */
    async function transaction(ownerId, appId, opts, fn) {
        return withAppTx(ownerId, appId, { kind: opts?.kind }, async (client) => fn(async (sql, params = []) => {
            validateSql(sql);
            const safeParams = normalizeParams(params);
            const result = await client.query(toDollarParams(sql, safeParams.length), safeParams);
            return { rows: Array.isArray(result.rows) ? normalizeRows(result) : [], changes: typeof result.rowCount === 'number' ? result.rowCount : 0 };
        }));
    }

    return { query, exec, batch, transaction };
}

module.exports = { makeTx, makeStatements, keepStatementIndex };

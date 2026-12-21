// @typecheck strict
/**
 * The migration part of the Postgres app-data engine (pgAppEngine.js composes it): a plan's DDL
 * replayed tolerantly in one app-scoped transaction, its COUNT probes, and the schema stamp. It runs
 * on the transaction of `makeTx` (pgAppEnginePartsTx.js), or on the caller's.
 */

'use strict';
const { migrationStamp } = require('./appEngineLimits.mts');
const { beforePgPlan, installPg } = require('./appRuleTransactions.mts');
const log = require('../../telemetry/log');
const { quoteIdent, validateSql, mapPgError } = require('./pgAppEngineHelpers');
const { keepStatementIndex } = require('./pgAppEnginePartsTx');
const { bestEffort } = require('../../utils/bestEffort');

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

/**
 * @typedef {{ query: (sql: string, params?: unknown[]) => Promise<any> }} QueryClient
 * @typedef {{
 *   logPrefix: string,
 *   schemaIdent: (appId: string) => string,
 *   assertOwnership: (client: any, ownerId: string, appId: string, opts?: { fresh?: boolean }) => Promise<unknown>,
 *   withAppTx: (ownerId: string, appId: string, opts: { readOnly?: boolean, kind?: unknown, fresh?: boolean }, fn: (client: any) => Promise<any>) => Promise<any>,
 * }} MigrationCtx
 */

/**
 * applyMigration / getSchemaStamp: DDL replay and the schema stamp.
 * @param {MigrationCtx} ctx
 */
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
     * engine opens its own transaction. { beforePlan } runs first, in it (storedComputedConvert.mts).
     * @param {string} ownerId
     * @param {string} appId
     * @param {string[]} orderedDDL
     * @param {{ rulePolicy?: import('./businessRules/policy.mts').Policy, targetVersion?: number | null, client?: import('pg').PoolClient | null, probes?: Array<{ sql: string, at: number, opIndex: number, refuse?: boolean, tableKey?: string }>, beforePlan?: ((client: { query: (sql: string, params?: unknown[]) => Promise<any> }) => Promise<unknown>) | null }} [opts]
     */
    async function applyMigration(ownerId, appId, orderedDDL, { rulePolicy, targetVersion = null, client = null, probes = [], beforePlan = null } = {}) {
        const stampVersion = migrationStamp(orderedDDL, targetVersion);
        if (orderedDDL.length === 0 && stampVersion === null && !rulePolicy) return { applied: 0, skipped: [] };

        const work = async (/** @type {QueryClient} */ c) => {
            const before = rulePolicy && await beforePgPlan(c, appId, rulePolicy);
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
            if (rulePolicy) await installPg(c, rulePolicy, false, before);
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
            // Fresh, not cached: this may create the schema (see work), so it reads where the
            // app's data is now, not where it was a cache lifetime ago.
            await assertOwnership(client, ownerId, appId, { fresh: true });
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
                try { await client.query('SET LOCAL search_path = DEFAULT'); } catch (err) { bestEffort('stores/lib/pgAppEnginePartsMigration:applyMigration', err); /* aborted tx */ }
            }
        }
        return withAppTx(ownerId, appId, { fresh: true }, work);
    }

    /**
     * The engine-agnostic schema stamp (PRAGMA user_version analog): the value
     * of `_meta.schema_stamp`, 0 when the schema / table / row doesn't exist.
     * @param {string} ownerId
     * @param {string} appId
     * @returns {Promise<number>}
     */
    async function getSchemaStamp(ownerId, appId) {
        return withAppTx(ownerId, appId, { readOnly: true }, async (/** @type {QueryClient} */ client) => {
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

module.exports = { makeMigration };

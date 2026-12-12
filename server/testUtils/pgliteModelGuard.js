// @typecheck strict
/**
 * saveDataModel on PGlite with the real per-app engine and the real migration guard (row counts,
 * restore points: appStudio/goLive/migrationGuard.mts): for the tests of what a save does to the
 * rows of an app. One PGlite session; `init` makes the core tables the save and the restore points
 * use and one app per call of `app`.
 *
 *   const kit = pgliteModelGuard();
 *   before(kit.init); after(kit.close);
 *   await kit.app('a1', 'owner', model);           // the app, its schema and its model (version 1)
 *   await kit.save('a1', 'owner', next, { expectedVersion: 1 });
 *   await kit.inSchema('a1', 'SELECT * FROM orders');
 */

'use strict';

const { newPglite } = require('./pgliteTemplate');
const { pgliteQuery } = require('./pglitePool');

/** @param {{ applyMigration?: Function }} [over] */
function pgliteModelGuard(over = {}) {
    const pg = newPglite();
    const query = pgliteQuery(pg);
    const client = { query, release() {} };
    const { createPgAppEngine } = require('../stores/lib/pgAppEngine');
    const engine = createPgAppEngine({
        runQuery: query, getClient: async () => client,
        logPrefix: 'StudioAppDB', entityLabel: 'Studio App DB', schemaFor: (/** @type {string} */ appId) => `app_${appId}`,
    });
    const { makeDataModelSaver } = require('../stores/studioAppDataStore'); // installs the store's collaborators
    const { guardMigration } = require('../appStudio/goLive/migrationGuard.mts');
    const saverWith = (/** @type {Record<string, unknown>} */ io = {}) => makeDataModelSaver({
        getClient: async () => client, applyMigration: engine.applyMigration, isPg: () => true, recountRows: async () => {},
        managedParts: { assertManagedWrite: async () => ({ managed: false }) },
        // The saver hands the guard its input as a plain record; the guard reads it as GuardInput.
        guardMigration: /** @type {never} */ (guardMigration), ...over, ...io,
    }).saveDataModel;
    const engineFlag = require('../utils/engineFlag');
    const init = async () => {
        engineFlag._setForTests('pg');
        await pg.exec(`
            CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, engine TEXT NOT NULL DEFAULT 'pg', name TEXT,
                organization_id TEXT, project_id TEXT, data_model_version INTEGER DEFAULT 0, updated_at TIMESTAMPTZ DEFAULT NOW(), twin_of TEXT);
            CREATE TABLE studio_app_data_meta (app_id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, model JSONB NOT NULL,
                model_version INTEGER NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ DEFAULT NOW());
            CREATE TABLE studio_app_connector_sync (app_id TEXT, connector_id TEXT, table_key TEXT, status TEXT, started_at TIMESTAMPTZ);
        `);
        const ddl = [...require('../stores/studioAppData/tableJobsSchema.mts').TABLE_JOBS_DDL, ...require('../stores/studioAppData/restorePointsSchema.mts').RESTORE_POINTS_DDL];
        for (const sql of ddl) await pg.exec(sql);
    };
    /**
     * @param {string} appId @param {string} ownerId @param {Record<string, unknown>} model
     */
    const app = async (appId, ownerId, model) => {
        const dataModel = require('../appStudio/dataModel');
        await query('INSERT INTO studio_apps (id, user_id) VALUES ($1, $2)', [appId, ownerId]);
        await engine.applyMigration(ownerId, appId, dataModel.migrationPlan({ tables: [] }, model, { dialect: 'pg' }));
        await query('INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version) VALUES ($1, $2, $3::jsonb, 1)', [appId, ownerId, JSON.stringify(model)]);
    };
    /** @param {string} appId @param {string} sql @param {unknown[]} [params] */
    const inSchema = async (appId, sql, params) => {
        await query('BEGIN');
        try {
            await query(`SET LOCAL search_path = "app_${appId}", pg_temp`);
            return (await query(sql, params)).rows;
        } finally {
            await query('COMMIT');
        }
    };
    /**
     * `fn` with a statement runner in the app's schema, the engine's shape (`?` placeholders, a list
     * sent as JSON text, `changes`), in one transaction.
     * @template T @param {string} appId @param {(run: (sql: string, params?: unknown[]) => Promise<{ rows: any[], changes: number }>) => Promise<T>} fn
     */
    const runIn = async (appId, fn) => {
        await query('BEGIN');
        try {
            await query(`SET LOCAL search_path = "app_${appId}", pg_temp`);
            const out = await fn(async (sql, params = []) => {
                let i = 0;
                const r = await query(sql.replace(/\?/g, () => `$${++i}`), params.map((p) => (Array.isArray(p) ? JSON.stringify(p) : p)));
                return { rows: r.rows, changes: r.rowCount ?? 0 };
            });
            await query('COMMIT');
            return out;
        } catch (e) {
            await query('ROLLBACK');
            throw e;
        }
    };
    const close = async () => {
        engineFlag._setForTests(null);
        await pg.close();
    };
    return { pg, query, client, engine, init, app, inSchema, runIn, close, save: saverWith(), saverWith };
}

module.exports = { pgliteModelGuard };

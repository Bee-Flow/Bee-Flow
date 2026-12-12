'use strict';

/**
 * A warehouse app on the real Postgres app engine (PGlite): a raw table made by the data model's
 * own migration, the bulk write guard's dependencies with an in-memory row count and data
 * version (what bookkeeping.mts keeps), a paged source, and the dependencies of a load run.
 *
 *   const wh = useWarehouseApp(test);
 *   test('…', async () => {
 *       await wh.open();
 *       const answer = await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(wh.pagedSource(10, 100)));
 *       assert.equal((await wh.rows()).length, 1000);
 *   });
 */

const { usePgAppEngine } = require('../../testUtils/pgAppEngine.testkit');

const OWNER = 'owner-wh';
const RAW = {
    id: 'tbl_raw001', key: 'contacts_raw', name: 'Contacts (raw)', layer: 'raw', subjectFields: ['email'],
    access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [
        { id: 'fld_extid1', key: 'ext_id', name: 'External id', type: 'text' },
        { id: 'fld_email1', key: 'email', name: 'E-mail', type: 'text' },
        { id: 'fld_amount', key: 'amount', name: 'Amount', type: 'number' },
    ],
};
const SOURCE = { id: 'src_contacts', name: 'Contacts', kind: 'rest', load: { target: RAW.id, strategy: 'full', key: ['ext_id'] } };
const MODEL = { modelVersion: 2, tables: [RAW], connectors: [SOURCE] };

/** Source row number `n` (its amount moves with `bump`, so a second load can change rows). */
const sourceRow = (n, bump = 0) => ({ ext_id: `k${String(n).padStart(5, '0')}`, email: `p${n}@example.test`, amount: n + bump });

/** Run `fn` with the env values set, then put back what was there (an unset name is unset again). */
async function withEnv(values, fn) {
    const saved = Object.keys(values).map((name) => [name, process.env[name]]);
    Object.assign(process.env, values);
    try {
        return await fn();
    } finally {
        for (const [name] of saved) Reflect.deleteProperty(process.env, name);
        for (const [name, was] of saved) if (was !== undefined) process.env[name] = was;
    }
}

/**
 * The model tables' dependencies over `wh`, with the data model in memory: a save goes through the
 * data model's canonical form, the access lock of new tables and its validation; audits and queued
 * refreshes are kept in `world`. `refresh(tableId)` runs a refresh job on the app engine, `tableOf(id)`
 * reads a table of the saved model, and `refreshDeps()` are the refresh's own dependencies.
 */
function modelWorld(wh, prefix = 'm') {
    const { validateDataModel, canonicalizeDataModel } = require('../dataModel');
    const { lockNewModelAccess } = require('./modelAccess.mts');
    const { runRefreshJob } = require('./refreshRun.mts');
    const world = { model: null, audits: [], queued: [] };
    const modelDeps = {
        getModel: async () => world.model,
        saveModel: async (_app, next) => {
            const { model } = canonicalizeDataModel(lockNewModelAccess(world.model, next));
            const { errors } = validateDataModel(model);
            if (errors.length) return { ok: false, errors };
            world.model = model;
            return { ok: true };
        },
        availability: async () => ({ ok: true, tier: 'managed', consent: null }),
        appEngine: async () => 'pg', serverEngine: () => 'pg',
        queue: { enqueue: async (j) => { world.queued.push(j); return { jobId: String(world.queued.length), existing: false }; }, listRuns: async () => [] },
        rowCounts: async () => ({}),
        read: (app, sql, params) => wh.transaction(app, (run) => run(sql, params).then((r) => r.rows)),
        dropHeld: async () => true,
        audit: async (event, _target, userId, details) => { world.audits.push({ event, userId, details }); },
    };
    const refreshDeps = () => ({
        getApp: async () => wh.app, getModel: async () => world.model,
        transaction: (app, fn) => wh.transaction(app, fn),
        setCount: async () => {}, bumpVersion: async () => {}, wait: async () => {},
        enqueue: async () => ({ jobId: 'x', existing: false }),
    });
    let seq = 0;
    const refresh = (tableId) => runRefreshJob({ ...wh.job(`${prefix}${seq++}`), kind: 'refresh', tableId, sourceId: null, trigger: 'manual' }, wh.ctx(), refreshDeps());
    const tableOf = (id) => world.model.tables.find((t) => t.id === id);
    return { world, modelDeps, refreshDeps, refresh, tableOf };
}

function useWarehouseApp(test, o = {}) {
    const pgApp = usePgAppEngine(test);
    // This kit has the app engine and no core tables: the erase of what an app's tests keep
    // (goLive/testErase.mts, tested in appTests/testData.pg.test.js) finds nothing here.
    require('../goLive/testErase.mts').setTestErasePorts({
        store: () => ({ listFixtures: async () => [] }),
        db: () => ({ withTransaction: async () => 0 }),
        dropTwin: async () => false,
        dropBaselines: async () => 0,
    });
    let seq = 0;
    const h = {
        model: o.model || MODEL, raw: RAW, source: SOURCE, owner: OWNER,
        app: null, counts: new Map(), versions: 0, beats: [],
        /** A fresh app with the model's tables; the counts start at zero. */
        async open() {
            const { migrationPlan } = require('../dataModel');
            const id = `wh${++seq}`;
            await pgApp.rawQuery(`INSERT INTO studio_apps (id, user_id, engine) VALUES ($1, $2, 'pg')`, [id, OWNER]);
            await pgApp.engine.applyMigration(OWNER, id, migrationPlan({ tables: [] }, h.model, { dialect: 'pg' }));
            h.app = { id, userId: OWNER, organizationId: 'org-wh' };
            h.counts = new Map();
            h.versions = 0;
            h.beats = [];
            h.live = [];
            return h.app;
        },
        transaction: (app, fn) => pgApp.engine.transaction(app.userId, app.id, { kind: 'load' }, fn),
        /**
         * The guard's dependencies; `crashAt` makes the n-th chunk transaction fail before its
         * commit (a kill): from then on the run's own transactions fail too (`loadDeps`), so what
         * the dead process would have done after it never reaches the database.
         */
        guard(o = {}) {
            let calls = 0;
            const g = {
                killed: false,
                transaction: (ownerId, appId, opts, fn) => pgApp.engine.transaction(ownerId, appId, opts, async (run) => {
                    const out = await fn(run);
                    if (o.crashAt && ++calls === o.crashAt) { g.killed = true; throw new Error('killed'); }
                    return out;
                }),
                rowCount: async (_app, key) => h.counts.get(key) || 0,
                bumpCount: async (_app, key, delta) => { h.counts.set(key, (h.counts.get(key) || 0) + delta); },
                bumpVersion: async () => { h.versions++; },
                assertBytes: async () => {},
            };
            return g;
        },
        /** A source of `pages` pages of `size` rows; the page token is the page number. */
        pagedSource(pages, size, bump = 0) {
            return async (page) => {
                const n = page === null ? 0 : Number(page);
                const rows = Array.from({ length: size }, (_x, i) => sourceRow(n * size + i, bump));
                return { rows, next: n + 1 < pages ? String(n + 1) : null };
            };
        },
        /** The ids of the jobs the queue still has queued or running (the seen keys a load keeps). */
        live: [],
        loadDeps(reader, guard = h.guard()) {
            const transaction = (app, fn) => (guard.killed ? Promise.reject(new Error('killed')) : h.transaction(app, fn));
            return {
                getApp: async () => h.app, getModel: async () => h.model, guard: () => guard, reader: () => reader, transaction,
                liveRuns: async () => new Set(h.live),
            };
        },
        /** The tables of the app's schema, as the database lists them. */
        async schemaTables() {
            const rows = await h.query(`SELECT relname FROM pg_catalog.pg_class WHERE relkind = 'r'
                AND relnamespace = (SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = current_schema()) ORDER BY relname`);
            return rows.map((r) => String(r.relname));
        },
        job(jobId, over = {}) {
            return {
                jobId, appId: h.app.id, orgId: h.app.organizationId, tableId: RAW.id, kind: 'load', lane: 'write', sourceId: SOURCE.id,
                trigger: 'manual', attempt: 1, claimToken: 't', payload: null,
                counts: { rowsIn: 0, inserted: 0, updated: 0, deleted: 0, rejected: 0 }, ...over,
            };
        },
        ctx(stopping = () => false) {
            return { beat: async (c) => { h.beats.push({ ...c }); return true; }, stopping };
        },
        async rows(sql = `SELECT "_bf_key", email, amount, "_bf_run" FROM "${RAW.key}" ORDER BY "_bf_key"`) {
            return (await pgApp.engine.query(OWNER, h.app.id, sql)).rows;
        },
        query: (sql) => pgApp.engine.query(OWNER, h.app.id, sql).then((r) => r.rows),
    };
    return h;
}

module.exports = { useWarehouseApp, modelWorld, sourceRow, withEnv, RAW, SOURCE, OWNER };

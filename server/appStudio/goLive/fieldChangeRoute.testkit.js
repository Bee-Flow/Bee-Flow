/**
 * The change route of a field on PGlite (testUtils/pgliteModelGuard.js: the real per-app engine, the
 * real model save with its guard, the real derive rule and backfill job), with the ports of
 * ./fieldChangeRoute.mts wired to it. The live version, its watch and the draft are plain state the
 * test moves on.
 *
 *   const w = fieldChangeWorld({ appId: 'fc1', tables: [ORDERS], live: LIVE });
 *   before(() => w.init(`INSERT INTO orders ...`)); after(w.close);
 *   await route.startFieldChange(w.app, { ... }, w.deps);
 *   await w.write('orders', { amount: '1' }, 'r000001');   // a write as the live version makes it
 */

'use strict';

const { pgliteModelGuard } = require('../../testUtils/pgliteModelGuard');
const { useEngineAsAppStore } = require('../../testUtils/linkedEngines.testkit');
const backfill = require('../derive/deriveBackfill.mts');
const { makeTableJobStore } = require('../../stores/studioAppData/tableJobs.mts');
const { busyTables } = require('../../stores/studioAppData/tableBusy.mts');
const changes = require('../../stores/studioAppData/fieldChangeStore.mts');
const { writeRecord } = require('../actionExecutor/records');

/**
 * @param {{ appId: string, owner?: string, tables: object[], live: object, batch?: (next: Function) => Function }} opts
 *   `batch` wraps the job's batch (the 100,000-row test writes as the live version between pages).
 */
function fieldChangeWorld({ appId, owner = 'owner-fc', tables, live, batch }) {
    const kit = pgliteModelGuard();
    const app = { id: appId, userId: owner, organizationId: 'org-fc' };
    const viewer = { id: owner, role: 'owner' };
    const st = { draft: structuredClone(live), live: { isPublished: true, publishedDefinition: live, publishedVersion: 1 }, watch: null, watchHours: 24 };
    const jobs = makeTableJobStore({ query: (sql, params) => kit.query(sql, params) });
    const meta = async () => {
        const { rows } = await kit.query('SELECT model, model_version FROM studio_app_data_meta WHERE app_id = $1', [appId]);
        return rows[0] ? { model: rows[0].model, modelVersion: rows[0].model_version } : null;
    };
    const tableNow = async (key) => (await meta()).model.tables.find((t) => t.key === key);
    const engineBatch = (o, a, statements) => kit.engine.batch(o, a, statements);
    const backfillDeps = {
        jobs, dialect: () => 'pg', bumpVersion: async () => {},
        batch: batch ? batch(engineBatch) : engineBatch,
    };
    const deps = {
        db: () => kit.client, changes,
        getModel: meta,
        save: (a, model, opts) => kit.save(a.id, a.userId, model, opts),
        getDraft: async () => st.draft,
        rewriteDraft: async (_app, fn) => { st.draft = fn(st.draft); return { version: 2 }; },
        live: async () => st.live,
        latestWatch: async () => st.watch,
        busy: async (a, model, key) => (await busyTables(kit.client, a.id, model, [key])).length > 0,
        dryRun: (ctx, rules, stored) => backfill.dryRunBackfill(ctx, { rules, stored, sample: 0 }, backfillDeps),
        startFill: (ctx) => backfill.startBackfill(ctx, backfillDeps),
        job: (a, table) => backfill.backfillStatus({ app: a, table }, { jobs }),
        pending: (a, table) => backfill.backfillPending({ app: a, table }, { jobs }),
        watchHours: () => st.watchHours,
        keepDays: () => 30,
        codeTexts: async () => ({}),
        tests: async () => [],
    };
    let restore = null;
    return {
        kit, app, st, deps, backfillDeps, meta, tableNow,
        /** The app with its tables, `seed` statements in its schema, and the engine as the app store. */
        init: async (...seed) => {
            await kit.init();
            await kit.app(appId, owner, { modelVersion: 1, tables });
            for (const sql of seed) await kit.inSchema(appId, sql);
            restore = useEngineAsAppStore({
                dialect: 'pg',
                run: async (sql, params) => (await kit.engine.exec(owner, appId, sql, params)).changes,
                all: async (sql, params) => (await kit.engine.query(owner, appId, sql, params)).rows,
                batch: (statements) => kit.engine.batch(owner, appId, statements),
            });
        },
        close: async () => { restore?.(); await kit.close(); },
        /** A write of a record of table `key` through the record path (its derive rules fire). */
        write: async (key, values, recordId) => {
            const { model } = await meta();
            return writeRecord(app, model, model.tables.find((t) => t.key === key), values, { viewer, ...(recordId ? { recordId } : {}) });
        },
        /** The draft goes live (the route switched it), and a green watch of that version follows. */
        publish: (version) => {
            st.live = { isPublished: true, publishedDefinition: st.draft, publishedVersion: version };
            st.watch = { status: 'green', version, startedAt: new Date(Date.now() + 1000).toISOString() };
        },
    };
}

module.exports = { fieldChangeWorld };

'use strict';

/**
 * The warehouse routes (routes/studioWarehouse.mts, routes/studioWarehouseOrg.mts) and what they do (warehouseService.mts), on the
 * real queue and source states over PGlite: owner only with the uniform 404, a load queued by hand
 * only when a claim could take it, an installed Solution whose sources wait paused, the tables of
 * a warehouse that was turned off still listed, and a zero-knowledge organisation's declaration
 * accepted by its administrator and written to the audit list.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/warehouseService.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');
const h = require('../../testUtils/routeHarness');
const { TABLE_JOBS_DDL } = require('../../stores/studioAppData/tableJobs.mts');
const { makeDataJobQueue } = require('../../stores/studioAppData/dataJobQueue.mts');
const { makeSourceStates } = require('./sourceState.mts');
const { installSources } = require('./dataModelPart.mts');
const { warehouseAvailability, DECLARATION_VERSION } = require('./warehouseSwitch.mts');
const { warehouseRouter } = require('../../routes/studioWarehouse.mts');
const { warehouseOrgRouter } = require('../../routes/studioWarehouseOrg.mts');

const { pg, close } = usePglitePool();
const run = (sql, params) => pg.query(sql, params);
const queue = makeDataJobQueue({ query: run });
const states = makeSourceStates(run);

const OWNER = { id: 'owner-1', organizationId: 'org-1', role: 'user' };
const OTHER = { id: 'someone-else', organizationId: 'org-1', role: 'user' };
const app = { id: 'app-1', userId: OWNER.id, organizationId: 'org-1' };
const MODEL = {
    tables: [{ id: 'tbl_raw001', key: 'orders_raw', name: 'Orders (raw)', layer: 'raw', subjectFields: ['email'], fields: [{ id: 'fld_mail01', key: 'email', name: 'E-mail', type: 'text' }, { id: 'fld_stat01', key: 'status', name: 'Status', type: 'text' }] }],
    connectors: [{ id: 'conn_orders', name: 'Orders', kind: 'rest', load: { target: 'tbl_raw001', strategy: 'full', key: ['id'], schedule: { everyMinutes: 60 } } }],
};
const world = { on: true, tier: 'managed', consent: null, engine: 'pg', audits: [] };

const serviceDeps = {
    getModel: async () => MODEL,
    availability: (orgId) => warehouseAvailability(orgId, {
        switchState: async () => (world.on ? { on: true } : { on: false, off: 'installation' }),
        tier: async () => world.tier,
        consent: async () => world.consent,
    }),
    appEngine: async () => world.engine,
    serverEngine: () => 'pg',
    queue, states,
    rowCounts: async () => ({ orders_raw: 1200 }),
    transaction: async () => { throw new Error('not in this test'); },
    afterErase: async () => {},
    audit: async (event, target, userId, details) => { world.audits.push({ event, target: target.id, userId, details }); },
    accept: async (orgId, userId) => { world.consent = { orgId, acceptedBy: userId, acceptedAt: '2026-12-10T00:00:00.000Z', statementVersion: DECLARATION_VERSION }; return world.consent; },
};
const service = require('./warehouseService.mts');
const pass = (_req, _res, next) => next();
const appRouter = warehouseRouter({ gates: [], deps: { getApp: async (id) => (id === app.id ? app : null), service, serviceDeps } });
const orgRouter = warehouseOrgRouter({ service, serviceDeps, gates: { requireAuth: pass, requireOrgAdmin: pass }, limiter: pass });
const api = h.serve('/api/studio-apps', appRouter, { user: OWNER });
const orgApi = h.serve('/api/studio-warehouse', orgRouter, { user: OWNER });

before(async () => {
    await pg.exec('CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT, organization_id TEXT)');
    await pg.query("INSERT INTO studio_apps VALUES ('app-1', 'owner-1', 'org-1')");
    for (const sql of TABLE_JOBS_DDL) await pg.exec(sql);
});
after(async () => { await api.close(); await orgApi.close(); await close(); });
beforeEach(async () => {
    await pg.exec('DELETE FROM studio_app_table_jobs; DELETE FROM studio_app_wh_sources');
    Object.assign(world, { on: true, tier: 'managed', consent: null, engine: 'pg', audits: [] });
});

const runNow = (user = OWNER) => api.call('POST', '/api/studio-apps/app-1/warehouse/sources/conn_orders/run', { body: {}, user });
const overview = async () => (await api.call('GET', '/api/studio-apps/app-1/warehouse')).body;

test('someone other than the owner gets the app\'s 404 on every route, and nothing is queued', async () => {
    for (const [method, tail, body] of [['GET', 'warehouse'], ['GET', 'warehouse/runs'], ['POST', 'warehouse/sources/confirm', {}],
        ['POST', 'warehouse/sources/conn_orders/run', {}], ['POST', 'warehouse/sources/conn_orders/pause', { paused: true }],
        ['POST', 'warehouse/tables/tbl_raw001/erase', { keys: ['k'] }]]) {
        const r = await api.call(method, `/api/studio-apps/app-1/${tail}`, { body, user: OTHER });
        assert.deepEqual([r.status, r.body.error], [404, 'App not found'], `${method} ${tail}`);
    }
    assert.deepEqual(await queue.listRuns('app-1'), []);
});

test('a load asked for by hand is queued only when a claim could take it, and says why not', async () => {
    assert.deepEqual([(await runNow()).status, (await runNow()).body.code], [409, 'source_unconfirmed']);
    const confirmed = await api.call('POST', '/api/studio-apps/app-1/warehouse/sources/confirm', { body: {} });
    assert.deepEqual(confirmed.body, { confirmed: ['conn_orders'] });
    world.on = false;
    const off = (await runNow()).body;
    assert.deepEqual([off.code, off.details?.problem?.key], ['warehouse_off', 'studio_warehouse.problem.warehouse_off'], 'a refused load says why as a sentence');
    world.on = true;
    world.engine = 'sqlite';
    assert.equal((await runNow()).body.code, 'engine_pg_required');
    world.engine = 'pg';
    const queued = await runNow();
    assert.equal(queued.status, 202);
    assert.deepEqual((await runNow()).body, { jobId: queued.body.jobId, existing: true });
    assert.deepEqual(world.audits.map((a) => a.event), ['studio_wh_source_confirmed', 'studio_wh_load_queued']);
    const runs = (await api.call('GET', '/api/studio-apps/app-1/warehouse/runs?sourceId=conn_orders')).body.runs;
    assert.deepEqual(runs.map((r) => [r.jobId, r.status, r.trigger]), [[queued.body.jobId, 'queued', 'manual']]);
    const paused = await api.call('POST', '/api/studio-apps/app-1/warehouse/sources/conn_orders/pause', { body: { paused: true } });
    assert.deepEqual(paused.body, { paused: true, cancelled: 1 }, 'pausing cancels the waiting run');
    const [cancelled] = (await api.call('GET', '/api/studio-apps/app-1/warehouse/runs?sourceId=conn_orders')).body.runs;
    assert.deepEqual([cancelled.status, cancelled.problem?.reason], ['cancelled', 'cancelled'], 'a cancelled run says it was cancelled, not that it waits');
    const stillPaused = (await runNow()).body;
    assert.deepEqual([stillPaused.code, stillPaused.details?.problem?.key], ['source_paused', 'studio_warehouse.problem.paused']);
});

test('a paused source is resumed by its owner: it loads again, still confirmed, and both are audited', async () => {
    await api.call('POST', '/api/studio-apps/app-1/warehouse/sources/confirm', { body: {} });
    const pause = (paused) => api.call('POST', '/api/studio-apps/app-1/warehouse/sources/conn_orders/pause', { body: { paused } });
    await pause(true);
    assert.deepEqual(pick((await overview()).sources[0]), [true, 'owner', true, 'paused']);
    const resumed = await pause(false);
    assert.deepEqual([resumed.status, resumed.body], [200, { paused: false, cancelled: 0 }]);
    assert.deepEqual(pick((await overview()).sources[0]), [false, null, true, null], 'resumed, and still confirmed by the owner');
    assert.equal((await runNow()).status, 202);
    assert.deepEqual(world.audits.map((a) => [a.event, a.details]).slice(1, 3), [
        ['studio_wh_source_paused', { sourceIds: ['conn_orders'], reason: 'owner' }],
        ['studio_wh_source_resumed', { sourceIds: ['conn_orders'] }],
    ]);
});

test('a failed run in the run log says what went wrong as a sentence, beside its code and text', async () => {
    await api.call('POST', '/api/studio-apps/app-1/warehouse/sources/confirm', { body: {} });
    const { jobId } = (await runNow()).body;
    await pg.query("UPDATE studio_app_table_jobs SET status = 'failed', error_code = 'connector_failed', error = 'connector fetch failed (404)' WHERE id = $1", [Number(jobId)]);
    const [run] = (await api.call('GET', '/api/studio-apps/app-1/warehouse/runs?sourceId=conn_orders')).body.runs;
    assert.deepEqual([run.errorCode, run.error, run.problem.key], ['connector_failed', 'connector fetch failed (404)', 'studio_warehouse.problem.address_not_found']);
    assert.match(run.problem.text, /does not exist/);
    assert.equal((await overview()).sources[0].lastRun.problem.key, 'studio_warehouse.problem.address_not_found', 'the last run in the overview too');
});

const pick = (s) => [s.paused, s.pausedReason, s.confirmed, s.block];

test('an installed Solution starts with its sources paused; the owner\'s confirmation lets them load', async () => {
    const installed = await installSources('app-1', [{ sourceId: 'conn_orders' }], OWNER.id, { states, audit: serviceDeps.audit, orgOf: async () => 'org-1' });
    assert.equal(installed.added, 1);
    assert.deepEqual(world.audits, [{ event: 'studio_wh_source_paused', target: 'app-1', userId: OWNER.id, details: { sourceIds: ['conn_orders'], reason: 'installed' } }], 'the pause on install is audited');
    let source = (await overview()).sources[0];
    assert.deepEqual([source.paused, source.pausedReason, source.confirmed, source.block], [true, 'installed', false, 'unconfirmed']);
    assert.equal((await runNow()).status, 409);
    await api.call('POST', '/api/studio-apps/app-1/warehouse/sources/confirm', { body: { sourceIds: ['conn_orders'] } });
    source = (await overview()).sources[0];
    assert.deepEqual([source.paused, source.confirmed, source.block], [false, true, null]);
    const row = (await pg.query('SELECT schedule_minutes FROM studio_app_wh_sources')).rows[0];
    assert.equal(row.schedule_minutes, 60, 'the confirmation gives the schedule\'s clock the source\'s schedule');
    assert.equal((await runNow()).status, 202);
});

test('settings show the first dependent rollup and the same minimum as validation', async () => {
    const group = { layer: 'model', key: 'orders_count', name: 'Monthly orders', recipe: {
        refresh: 'after_upstream', steps: [{ from: 'orders_raw' }, { group: { by: ['status'] } }],
    } };
    const getModel = async () => ({ ...MODEL, tables: [...MODEL.tables, group] });
    const view = await service.warehouseOverview(app, { ...serviceDeps, getModel });
    const limit = require('../dataModel/groupGate.mts').groupSchedules(await getModel()).get('conn_orders');
    assert.deepEqual(view.sources[0].groupSchedule, limit);
    assert.equal((await overview()).sources[0].groupSchedule, undefined);
});

test('with the warehouse turned off its tables stay listed with their rows', async () => {
    world.on = false;
    const view = await overview();
    assert.deepEqual(view.available.code, 'warehouse_off');
    assert.deepEqual(view.tables, [{
        id: 'tbl_raw001', key: 'orders_raw', name: 'Orders (raw)', rows: 1200, subjectFields: ['email'],
        fields: [{ key: 'email', name: 'E-mail', type: 'text' }, { key: 'status', name: 'Status', type: 'text' }], personalByName: { email: 'email' },
    }], 'a column whose name says it is personal comes with its kind, for the Settings form; every column with its name');
});

test('an erase asks keys or a subject, never both', async () => {
    const both = await api.call('POST', '/api/studio-apps/app-1/warehouse/tables/tbl_raw001/erase', { body: { keys: ['a'], subject: 'b' } });
    assert.equal(both.status, 400);
    const none = await api.call('POST', '/api/studio-apps/app-1/warehouse/tables/tbl_raw001/erase', { body: {} });
    assert.equal(none.status, 400);
});

test('a zero-knowledge organisation: the warehouse is off until its administrator accepts the declaration, which is audited', async () => {
    world.tier = 'zk';
    const before = (await orgApi.call('GET', '/api/studio-warehouse/orgs/org-1/declaration')).body;
    assert.deepEqual([before.required, before.accepted, before.available, before.code], [true, false, false, 'warehouse_consent_required']);
    assert.match(before.text, /not covered by the zero-knowledge encryption/);
    await api.call('POST', '/api/studio-apps/app-1/warehouse/sources/confirm', { body: {} });
    assert.equal((await runNow()).body.code, 'warehouse_consent_required');
    world.consent = { orgId: 'org-1', acceptedBy: OWNER.id, acceptedAt: '2026-12-01T00:00:00.000Z', statementVersion: DECLARATION_VERSION - 1 };
    const older = (await orgApi.call('GET', '/api/studio-warehouse/orgs/org-1/declaration')).body;
    assert.deepEqual([older.version, older.accepted, older.available], [2, false, false], 'an acceptance of the earlier wording asks again');
    const accepted = (await orgApi.call('POST', '/api/studio-warehouse/orgs/org-1/declaration', { body: {} })).body;
    assert.deepEqual([accepted.accepted, accepted.available], [true, true]);
    assert.deepEqual(world.audits.at(-1), { event: 'studio_wh_declaration_accepted', target: 'org-1', userId: OWNER.id, details: { statementVersion: DECLARATION_VERSION, tier: 'zk' } });
    assert.equal((await runNow()).status, 202);
});

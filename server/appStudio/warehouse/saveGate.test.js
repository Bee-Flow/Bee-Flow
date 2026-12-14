'use strict';

/**
 * What a data model save that touches the warehouse must pass (saveGate.mts), and the worker that
 * runs the data jobs (jobs/studioAppDataJobs.mts): its slots per lane, and a stop that waits for
 * the running jobs to put themselves back in the queue.
 *
 * Run: cd server && node --test appStudio/warehouse/saveGate.test.js
 */

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { warehouseSaveRefusal, addsWarehouseWork, warehouseAfterSave } = require('./saveGate.mts');
const worker = require('../../jobs/studioAppDataJobs.mts');

const RAW = { id: 'tbl_raw001', key: 'orders_raw', layer: 'raw', fields: [] };
const PLAIN = { id: 'tbl_app001', key: 'orders', fields: [] };
const SOURCE = { id: 'conn_orders', kind: 'rest', load: { target: RAW.id, strategy: 'full', key: ['id'] } };
const client = { query: async () => ({ rows: [{ organization_id: 'org-1' }] }) };

function gate(world) {
    return {
        availability: async () => (world.on ? { ok: true, tier: 'managed', consent: null } : { ok: false, code: 'warehouse_off', message: 'off', tier: 'managed', consent: null }),
        appEngine: async () => world.engine,
        serverEngine: () => 'pg',
    };
}
const ask = (previous, next, world) => warehouseSaveRefusal({ appId: 'app-1', previous, next, client }, gate(world));

test('a new raw table or a changed load needs the warehouse on and the app on Postgres', async () => {
    const before = { tables: [PLAIN] };
    const after = { tables: [PLAIN, RAW], connectors: [SOURCE] };
    assert.equal(addsWarehouseWork(before, after), true);
    assert.equal((await ask(before, after, { on: false, engine: 'pg' })).code, 'warehouse_off');
    assert.equal((await ask(before, after, { on: true, engine: 'sqlite' })).code, 'engine_pg_required');
    assert.equal(await ask(before, after, { on: true, engine: 'pg' }), null);
    const changedLoad = { ...after, connectors: [{ ...SOURCE, load: { ...SOURCE.load, strategy: 'append' } }] };
    assert.equal((await ask(after, changedLoad, { on: false, engine: 'pg' })).code, 'warehouse_off');
});

test('subject fields added to or changed on an ordinary table are warehouse work too; removing them is not', async () => {
    const marked = { ...PLAIN, fields: [{ id: 'f1', key: 'email', type: 'text' }, { id: 'f2', key: 'phone', type: 'text' }], subjectFields: ['email'] };
    const plain = { ...marked, subjectFields: undefined };
    assert.equal(addsWarehouseWork({ tables: [plain] }, { tables: [marked] }), true);
    assert.equal((await ask({ tables: [plain] }, { tables: [marked] }, { on: false, engine: 'pg' })).code, 'warehouse_off');
    assert.equal((await ask({ tables: [marked] }, { tables: [{ ...marked, subjectFields: ['email', 'phone'] }] }, { on: false, engine: 'pg' })).code, 'warehouse_off');
    assert.equal(await ask({ tables: [marked] }, { tables: [{ ...marked, name: 'Renamed' }] }, { on: false, engine: 'pg' }), null);
    assert.equal(await ask({ tables: [marked] }, { tables: [plain] }, { on: false, engine: 'pg' }), null);
});

test('with the warehouse off, a save that leaves the warehouse words as they were passes (the app stays editable)', async () => {
    const model = { tables: [PLAIN, RAW], connectors: [SOURCE] };
    const renamed = { tables: [{ ...PLAIN, name: 'Renamed' }, RAW], connectors: [SOURCE] };
    assert.equal(await ask(model, renamed, { on: false, engine: 'pg' }), null);
});

test('after a save the sources\' schedules go onto their rows in the save\'s transaction; a model without sources writes nothing', async () => {
    const asked = [];
    const tx = { query: async (sql, params) => { asked.push([sql.replace(/\s+/g, ' ').trim().slice(0, 40), params]); return { rows: [] }; } };
    await warehouseAfterSave({ appId: 'app-1', previous: { tables: [PLAIN] }, next: { tables: [PLAIN] }, client: tx });
    assert.deepEqual(asked, []);
    await warehouseAfterSave({ appId: 'app-1', previous: { tables: [PLAIN] }, next: { tables: [PLAIN, RAW], connectors: [{ ...SOURCE, load: { ...SOURCE.load, schedule: { everyMinutes: 30 } } }] }, client: tx });
    assert.deepEqual(asked, [['UPDATE studio_app_wh_sources s SET sched', ['app-1', JSON.stringify([{ id: 'conn_orders', m: 30, f: null }])]]]);
});

test('a save that changes where a source reads or with which connection takes its confirmation away; a mapping change keeps it', async () => {
    const asked = [];
    const tx = { query: async (sql, params) => { asked.push([sql.replace(/\s+/g, ' ').trim().slice(0, 40), params]); return { rows: [] }; } };
    const rest = { ...SOURCE, url: 'https://api.example.test/orders', auth: { type: 'bearer', credentialProvider: 'example_crm' } };
    const model = (s) => ({ tables: [RAW], connectors: [s] });
    const resets = () => asked.filter(([sql]) => sql.startsWith('UPDATE studio_app_wh_sources SET confir')).map(([, p]) => p[1]);
    await warehouseAfterSave({ appId: 'app-1', previous: model(rest), next: model({ ...rest, load: { ...rest.load, strategy: 'append' } }), client: tx });
    assert.deepEqual(resets(), []);
    await warehouseAfterSave({ appId: 'app-1', previous: model(rest), next: model({ ...rest, url: 'https://elsewhere.example.test/x' }), client: tx });
    await warehouseAfterSave({ appId: 'app-1', previous: model(rest), next: model({ ...rest, auth: { ...rest.auth, credentialProvider: 'other' } }), client: tx });
    assert.deepEqual(resets(), [['conn_orders'], ['conn_orders']]);
});

test('a model read back with its keys in another order (as JSONB gives it) is no change: no warehouse work, no confirmation taken away', async () => {
    const { rekey, jsonb } = require('../../testUtils/jsonKeyOrder.testkit');
    const asked = [];
    const tx = { query: async (sql, params) => { asked.push([sql.replace(/\s+/g, ' ').trim().slice(0, 40), params]); return { rows: [] }; } };
    const db = { id: 'conn_db', kind: 'database', database: { engine: 'postgres', connection: '11111111-2222-3333-4444-555555555555', relation: 'orders', columns: ['id'], server: 'db.example.test' }, load: { target: RAW.id, strategy: 'incremental', key: ['id'], cursor: { field: 'changed', kind: 'timestamp' } } };
    const modelTable = { id: 'tbl_mod001', key: 'orders_m', layer: 'model', recipe: { steps: [{ from: RAW.id }], refresh: 'after_load' }, fields: [] };
    const model = { tables: [RAW, modelTable], connectors: [{ ...SOURCE, url: 'https://api.example.test/o', auth: { type: 'bearer', credentialProvider: 'example_crm' }, params: { page: 1, limit: 50 } }, db] };
    const stored = rekey(model, jsonb);
    assert.equal(addsWarehouseWork(stored, model), false);
    await warehouseAfterSave({ appId: 'app-1', previous: stored, next: model, client: tx });
    const resets = asked.filter(([sql]) => sql.startsWith('UPDATE studio_app_wh_sources SET confir'));
    assert.deepEqual(resets, [], 'no confirmation is taken away');
});

test('a table keeps its layer', async () => {
    const r = await ask({ tables: [PLAIN] }, { tables: [{ ...PLAIN, layer: 'raw' }] }, { on: true, engine: 'pg' });
    assert.deepEqual([r.status, r.code], [409, 'layer_change']);
});

afterEach(() => worker._reset());

test('the worker claims only into its free slots: the data lanes and the go-live lane apart', async () => {
    const env = { w: process.env.STUDIO_WH_WORKERS, g: process.env.STUDIO_APP_GOLIVE_WORKERS };
    process.env.STUDIO_WH_WORKERS = '2';
    process.env.STUDIO_APP_GOLIVE_WORKERS = '1';
    try {
        const asked = [];
        let release;
        const held = new Promise((r) => { release = r; });
        const pass = {
            sweep: async () => {},
            claim: async (slots) => { asked.push(slots); return asked.length === 1 ? [{ jobId: '1', lane: 'write' }, { jobId: '2', lane: 'golive' }] : []; },
            run: () => held,
        };
        worker.launchAll(pass, await worker.claimAndLaunch(pass));
        assert.deepEqual(worker._running().sort(), ['1', '2']);
        await worker.claimAndLaunch(pass);
        assert.deepEqual(asked, [{ data: 2, golive: 1 }, { data: 1, golive: 0 }]);
        const stopped = worker.stop();
        assert.deepEqual(await worker.claimAndLaunch(pass), [], 'a stopping worker claims nothing');
        release();
        await stopped;
        assert.deepEqual(worker._running(), [], 'stop waits for the running jobs');
    } finally {
        for (const [k, v] of [['STUDIO_WH_WORKERS', env.w], ['STUDIO_APP_GOLIVE_WORKERS', env.g]]) {
            if (v === undefined) delete process.env[k]; else process.env[k] = v;
        }
    }
});

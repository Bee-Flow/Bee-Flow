'use strict';

/**
 * Removing a source from its panel, over the real route (routes/studioWarehouse.mts), the real data
 * model save on PGlite and the real check of a published app's save (appStudio/goLive/modelGate.mts
 * installed as the store's gate), under `warn`:
 *
 *   - a source added after the last publication goes without a reason (its raw table never was live);
 *   - a source whose raw table was live is refused without a reason, with a sentence that asks for it
 *     in the dialog, and nothing is removed;
 *   - with the reason it goes, and the check records that reason for the table.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/removeSource.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const h = require('../../testUtils/routeHarness');
const { pgliteModelGuard } = require('../../testUtils/pgliteModelGuard');
const { checkModelSave } = require('../goLive/modelGate.mts');
const { setModelSaveGate } = require('../../stores/studioAppData/modelSaveGate');
const { warehouseRouter } = require('../../routes/studioWarehouse.mts');
const { toolWorld, pglitePersist } = require('./warehouseTools.testkit.js');

const OWNER = 'owner-rm';
const rawOf = (n) => ({
    id: `tbl_rm00${n}`, key: `orders${n}_raw`, name: `Orders ${n}`, layer: 'raw',
    access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [{ id: `fld_rm${n}key`, key: 'ext_id', name: 'Key', type: 'text' }, { id: `fld_rm${n}amt`, key: 'amount', name: 'Amount', type: 'number' }],
});
const sourceOf = (n) => ({ id: `conn_rm00${n}`, name: `Orders ${n}`, kind: 'rest', url: 'https://api.example.test/orders', load: { target: `tbl_rm00${n}`, strategy: 'full', key: ['ext_id'] } });
const LIVE_TABLE = rawOf(1);
const NEW_TABLE = rawOf(2);
const MODEL = { modelVersion: 2, tables: [LIVE_TABLE, NEW_TABLE], connectors: [sourceOf(1), sourceOf(2)] };
// The live publication knew the first source's table only: the second was added after it.
const PUBLISHED_MODEL = { modelVersion: 2, tables: [LIVE_TABLE], connectors: [sourceOf(1)] };

const kit = pgliteModelGuard();
const app = { id: 'rm1', userId: OWNER, organizationId: null };
const recorded = [];

async function saved() {
    const { rows } = await kit.query('SELECT model, model_version FROM studio_app_data_meta WHERE app_id = $1', [app.id]);
    return { model: rows[0].model, version: rows[0].model_version };
}

/** The wizard's tools with the save going to PGlite, as persistDataModel words a refusal. */
const world = toolWorld();
world.deps.persist = pglitePersist(kit, app.id, OWNER);
const wizardDeps = {
    tools: world.deps,
    getSaved: saved,
    aiValues: { optedInIds: async () => new Set(), setOptIn: async () => {} },
    live: async () => ({ published: true, model: PUBLISHED_MODEL }),
};

const router = warehouseRouter({ gates: [], deps: { getApp: async (id) => (id === app.id ? app : null), service: require('./warehouseService.mts'), wizardDeps } });
const api = h.serve('/api/studio-apps', router, { user: { id: OWNER, role: 'user' } });

before(async () => {
    await kit.init();
    await kit.app(app.id, OWNER, MODEL);
    const published = { isPublished: true, publishedDefinition: { screens: [] } };
    setModelSaveGate((input) => checkModelSave(input, {
        getApp: async () => ({ ...app, ...published }),
        appState: async () => ({ policy: 'warn', baselineAt: '2026-01-01T00:00:00Z', preexisting: false }),
        orgMinimum: async () => null,
        listRemovedNames: async () => [],
        recordRemovedNames: async (_id, names) => { recorded.push(...names); return names.length; },
        secondAcks: async () => [],
        audit: async () => {},
        publishedModel: async () => PUBLISHED_MODEL,
    }));
});
after(async () => { setModelSaveGate(null); api.close(); await kit.close(); });

const remove = (n, body = {}) => api.call('POST', `/api/studio-apps/${app.id}/warehouse/sources/conn_rm00${n}/remove`, { body });
const tableKeys = async () => (await saved()).model.tables.map((t) => t.key);

test('a source added after the last publication is removed without a reason, its raw table with it', async () => {
    const r = await remove(2);
    assert.deepEqual([r.status, r.body.removed, r.body.tableId], [200, true, NEW_TABLE.id], JSON.stringify(r.body));
    assert.deepEqual(await tableKeys(), [LIVE_TABLE.key]);
    assert.deepEqual((await saved()).model.connectors.map((c) => c.id), ['conn_rm001']);
    assert.deepEqual(recorded, [], 'no reason was asked or recorded');
});

test('a source whose table was live is refused without a reason, with a sentence that asks for it in the dialog', async () => {
    const r = await remove(1);
    assert.deepEqual([r.status, r.body.code], [422, 'reason_required']);
    const { problem, table } = r.body.details;
    assert.deepEqual([problem.key, problem.values], ['studio_warehouse.problem.reason_required', { table: 'Orders 1' }]);
    assert.match(problem.text, /removal dialog why it goes/);
    assert.deepEqual(table, { key: LIVE_TABLE.key, name: 'Orders 1' });
    assert.deepEqual(await tableKeys(), [LIVE_TABLE.key], 'nothing was removed');
});

test('the builder cannot give the reason a person gives: a reason in its arguments is ignored and the removal refused', async () => {
    const { inBuilderCall } = require('../goLive/saveScope.mts');
    const { removeSourceTool } = require('./sourceTools.mts');
    const s = await saved();
    const draft = { appId: app.id, userId: OWNER, dataModel: s.model, dataModelVersion: s.version };
    const { value } = await inBuilderCall(() => removeSourceTool(draft, { sourceId: 'conn_rm001', reason: 'made up by the model' }, world.deps));
    assert.ok(value.error, JSON.stringify(value));
    assert.deepEqual(await tableKeys(), [LIVE_TABLE.key], 'nothing was removed');
    assert.deepEqual(recorded, [], 'no reason was recorded');
});

test('with the reason the live source goes, and the check records the reason for its table', async () => {
    const r = await remove(1, { reason: 'The orders now come from the new shop.' });
    assert.deepEqual([r.status, r.body.removed], [200, true], JSON.stringify(r.body));
    assert.deepEqual(await tableKeys(), []);
    assert.deepEqual(recorded, [{ kind: 'table', name: LIVE_TABLE.key, reason: 'The orders now come from the new shop.' }]);
});

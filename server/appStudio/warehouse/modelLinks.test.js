/**
 * A link between two model tables on the real Postgres app engine (PGlite): the check before it is
 * saved counts the rows that match and the ones that do not, and shows unmatched values only for a
 * column that holds no person's value; the save turns the column into a link the validator accepts,
 * indexed for it; a measure split by a field across the link keeps every row, the unmatched ones
 * under the Unknown member; and the routes answer the owner alone (modelLinks.mts,
 * dataModel/modelLinkValidate.mts, core/dataEngine/measures/measurePaths.mts).
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/modelLinks.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const h = require('../../testUtils/routeHarness');
const { useWarehouseApp, RAW, SOURCE } = require('./warehouseApp.testkit');
const { runLoadJob } = require('./loadRun.mts');
const { runRefreshJob } = require('./refreshRun.mts');
const { checkLink, saveLink } = require('./modelLinks.mts');
const { warehouseRouter } = require('../../routes/studioWarehouse.mts');
const { validateDataModel, canonicalizeDataModel } = require('../dataModel');

const ACCESS = { default: 'role', roles: { viewer: { read: 'all' } }, rowFilters: {} };
const PEOPLE = {
    id: 'tbl_mod010', key: 'people', name: 'People', layer: 'model', access: ACCESS, keys: [['ext_id']],
    recipe: { steps: [{ from: RAW.id }, { filter: { filters: [{ field: 'amount', op: 'gte', value: 2 }] } }], refresh: 'manual' },
    fields: [{ id: 'fp_extid', key: 'ext_id', name: 'Person no.', type: 'text' }, { id: 'fp_email', key: 'email', name: 'E-mail', type: 'text' }],
};
const CONTACTS = {
    id: 'tbl_mod011', key: 'contacts', name: 'Contacts', layer: 'model', access: ACCESS,
    recipe: { steps: [{ from: RAW.id }], refresh: 'manual' },
    fields: [{ id: 'fc_extid', key: 'ext_id', name: 'Person no.', type: 'text' }, { id: 'fc_email', key: 'email', name: 'E-mail', type: 'text' }, { id: 'fc_amount', key: 'amount', name: 'Amount', type: 'number' }],
};
const MEASURE = { id: 'msr_aaaa01', key: 'total', name: 'Total', table: 'contacts', agg: { fn: 'sum', field: 'amount' } };
const world = { model: { modelVersion: 2, roles: [{ key: 'viewer', name: 'Viewer' }], tables: [RAW, PEOPLE, CONTACTS], connectors: [SOURCE], measures: [MEASURE] }, audits: [] };
const wh = useWarehouseApp(test, { model: world.model });

const modelDeps = {
    getModel: async () => world.model,
    saveModel: async (_app, next) => {
        const { model } = canonicalizeDataModel(next);
        const { errors } = validateDataModel({ ...model, connectors: [] });
        if (errors.length) return { ok: false, errors };
        world.model = model;
        return { ok: true };
    },
    availability: async () => ({ ok: true, tier: 'managed', consent: null }),
    appEngine: async () => 'pg', serverEngine: () => 'pg',
    rowCounts: async () => ({}),
    read: (app, sql, params) => wh.transaction(app, (run) => run(sql, params).then((r) => r.rows)),
    audit: async (event, _target, userId, details) => { world.audits.push({ event, userId, details }); },
};
const refreshDeps = {
    getApp: async () => wh.app, getModel: async () => world.model,
    transaction: (app, fn) => wh.transaction(app, fn),
    setCount: async () => {}, bumpVersion: async () => {}, wait: async () => {}, enqueue: async () => ({ jobId: 'x', existing: false }),
};
const refresh = (id, tableId) => runRefreshJob({ ...wh.job(id), kind: 'refresh', tableId, sourceId: null }, wh.ctx(), refreshDeps);
const LINK = { field: 'ext_id', toTable: PEOPLE.id, toField: 'ext_id' };

test('(setup) five contacts, three of them people', async () => {
    await wh.open();
    await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(wh.pagedSource(1, 5)));
    for (const [id, t] of [['50', PEOPLE.id], ['51', CONTACTS.id]]) assert.equal((await refresh(id, t)).status, 'done');
});

test('the check counts matched and unmatched rows, and shows unmatched keys of a column without a person\'s value', async () => {
    const check = await checkLink(wh.app, CONTACTS.id, LINK, modelDeps);
    assert.deepEqual(
        [check.rows, check.matched, check.unmatched, check.empty, check.targetRows, check.duplicateKeys, check.oneToOne, check.personal, check.tidy],
        [5, 3, 2, 0, 3, 0, true, false, null],
    );
    assert.deepEqual(check.sample, [{ value: 'k00000', rows: 1 }, { value: 'k00001', rows: 1 }]);
});

test('on a column that holds a person\'s value the check gives counts alone', async () => {
    const check = await checkLink(wh.app, CONTACTS.id, { field: 'email', toTable: PEOPLE.id, toField: 'email' }, modelDeps);
    assert.equal(check.personal, true);
    assert.equal(check.sample, null);
    assert.deepEqual([check.matched, check.unmatched], [3, 2]);
});

test('the save makes the column a link the data model accepts, indexed for it, and a split across it keeps the unmatched rows under Unknown', async () => {
    const saved = await saveLink(wh.app, CONTACTS.id, LINK, 'owner-wh', modelDeps);
    assert.deepEqual(saved, { tableId: CONTACTS.id, field: 'ext_id', linked: true });
    const field = world.model.tables.find((t) => t.id === CONTACTS.id).fields.find((f) => f.key === 'ext_id');
    assert.deepEqual([field.type, field.relation, field.indexed, field.indexReason], ['relation', { table: PEOPLE.id, on: 'ext_id', fk: false }, true, 'link']);
    assert.deepEqual(world.audits.at(-1), { event: 'studio_wh_model_link', userId: 'owner-wh', details: { tableId: CONTACTS.id, field: 'ext_id', toTable: PEOPLE.id, removed: false } });
    // A refresh still fills the table with the link column in it.
    assert.equal((await refresh('52', CONTACTS.id)).status, 'done');

    const { compileMeasureQuery } = await import('../../core/dataEngine/measures/measureCompiler.mts');
    const q = compileMeasureQuery(world.model, { kind: 'measures', measures: ['total'], by: [{ path: 'ext_id.email' }] }, { role: 'viewer', viewer: { id: 'u1' } });
    const rows = await wh.transaction(wh.app, (run) => run(q.sql, q.params).then((r) => r.rows));
    const got = Object.fromEntries(rows.map((r) => [r.ext_id_email, Number(r.total)]));
    assert.deepEqual(got, { 'p2@example.test': 2, 'p3@example.test': 3, 'p4@example.test': 4, '(unknown)': 1 });

    const removed = await saveLink(wh.app, CONTACTS.id, { field: 'ext_id', remove: true }, 'owner-wh', modelDeps);
    assert.equal(removed.linked, false);
    const plain = world.model.tables.find((t) => t.id === CONTACTS.id).fields.find((f) => f.key === 'ext_id');
    assert.deepEqual([plain.type, plain.relation, plain.indexed], ['text', undefined, undefined]);
});

test('the link routes answer the owner, and the app\'s 404 to a person of another organisation', async () => {
    const OWNER = { id: wh.app.userId, organizationId: 'org-wh', role: 'user' };
    const STRANGER = { id: 'stranger', organizationId: 'org-other', role: 'user' };
    const router = warehouseRouter({ gates: [], deps: { getApp: async (id) => (id === wh.app.id ? wh.app : null), modelDeps } });
    const api = h.serve('/api/studio-apps', router, { user: OWNER });
    try {
        const base = `/api/studio-apps/${wh.app.id}/warehouse/models/${CONTACTS.id}`;
        const mine = await api.call('POST', `${base}/link-check`, { body: LINK });
        assert.equal(mine.status, 200, mine.text);
        assert.equal(mine.body.matched, 3);
        for (const [path, body] of [['link-check', LINK], ['link', LINK]]) {
            const theirs = await api.call('POST', `${base}/${path}`, { body, user: STRANGER });
            assert.equal(theirs.status, 404, path);
            assert.equal(JSON.stringify(theirs.body).includes('k0000'), false);
        }
    } finally {
        api.close();
    }
});

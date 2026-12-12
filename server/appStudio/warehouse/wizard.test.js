'use strict';

/**
 * The owner's wizard routes (wizard.mts through routes/studioWarehouse.mts): the inspection and the
 * trial answer no value of a person column, the gate refuses with its code, anyone but the owner
 * gets the app's 404, and the AI values switch names only a source or raw table and is audited.
 */

const { test, after } = require('node:test');
const assert = require('node:assert/strict');

const h = require('../../testUtils/routeHarness');
const { warehouseRouter } = require('../../routes/studioWarehouse.mts');
const { toolWorld, OWNER, SOURCE_ID, RAW_ID, DB_CONNECTION } = require('./warehouseTools.testkit.js');

const app = { id: 'app_wt', userId: OWNER, organizationId: null };
const world = toolWorld();
const switches = new Map();
const wizardDeps = {
    tools: world.deps,
    getSaved: async () => ({ model: world.draft.dataModel, version: 3 }),
    aiValues: {
        optedInIds: async () => new Set([...switches.keys(), 'tbl_gone']),
        setOptIn: async (_a, id, _o, on) => { if (on) switches.set(id, true); else switches.delete(id); },
    },
    live: async () => ({ published: false, model: null }),
};
const router = warehouseRouter({ gates: [], deps: { getApp: async (id) => (id === app.id ? app : null), service: require('./warehouseService.mts'), wizardDeps } });
const api = h.serve('/api/studio-apps', router, { user: { id: OWNER, role: 'user' } });
after(() => api.close());

const base = '/api/studio-apps/app_wt/warehouse';

test('the wizard\'s inspection and trial show person columns as a profile, never their values', async () => {
    for (const tail of ['inspect', 'trial']) {
        const r = await api.call('POST', `${base}/sources/${SOURCE_ID}/${tail}`, { body: {} });
        assert.equal(r.status, 200, tail);
        const text = JSON.stringify(r.body);
        for (const row of world.rows) {
            assert.ok(!text.includes(row.email), `${tail}: no e-mail address`);
            assert.ok(!text.includes(row.remark), `${tail}: no remark that names a person`);
        }
        assert.ok(r.body.personalColumns.some((c) => c.key === 'email'), `${tail}: the e-mail column as a profile`);
    }
    const unknown = await api.call('POST', `${base}/sources/conn_nope/inspect`, { body: {} });
    assert.deepEqual([unknown.status, unknown.body.code], [404, 'source_not_found']);
});

test('a source not saved yet: inspected and tried with the builder tool\'s arguments, saved as a draft by the owner\'s click', async () => {
    const source = {
        name: 'Orders', kind: 'rest', connection: { url: 'https://api.example.test/orders', credentialProvider: 'example_crm' },
        table: { key: 'orders_raw', fields: [{ key: 'ext_id', type: 'text' }, { key: 'email', type: 'text' }, { key: 'amount', type: 'number' }, { key: 'remark', type: 'text' }] },
        load: { strategy: 'full', key: ['ext_id'] },
    };
    const plan = (step, s = source) => api.call('POST', `${base}/sources/plan`, { body: { step, source: s } });
    const looked = await plan('inspect', { kind: 'rest', connection: source.connection });
    assert.equal(looked.status, 200);
    assert.ok(looked.body.keyCandidates.some((k) => k[0] === 'ext_id'), 'ext_id is a key candidate');
    assert.ok(!JSON.stringify(looked.body).includes(world.rows[0].email), 'no e-mail address in the inspection');
    const tried = await plan('trial');
    assert.deepEqual([tried.status, tried.body.trial.rows, tried.body.trial.missingKey], [200, 30, []]);
    assert.ok(!JSON.stringify(tried.body).includes(world.rows[0].remark), 'no remark that names a person in the trial');
    const before = world.calls.persist.length;
    const saved = await plan('save');
    assert.deepEqual([saved.status, saved.body.saved, saved.body.table.key], [200, true, 'orders_raw']);
    assert.equal(world.calls.persist.length, before + 1, 'saved once');
    const noConn = await plan('trial', { ...source, table: { ...source.table, key: 'orders2_raw' }, connection: { url: 'https://api.example.test/x', credentialProvider: 'unknown_crm' } });
    assert.deepEqual([noConn.status, noConn.body.code, noConn.body.details?.problem?.key], [422, 'connection_required', 'studio_warehouse.problem.connection']);
});

test('an incremental source as the wizard sends it (sourceWizardModel.ts sourceArgs) is tried and saved', async () => {
    // The literal the wizard's model test pins: the cursor is { field, kind }, never a bare name.
    const source = {
        name: 'Changes', kind: 'rest', connection: { url: 'https://api.example.test/changes', credentialProvider: 'example_crm' },
        table: { key: 'changes_raw', name: 'Changes', fields: [{ key: 'ext_id', type: 'text' }, { key: 'amount', type: 'number' }] },
        load: { strategy: 'incremental', key: ['ext_id'], cursor: { field: 'amount', kind: 'number' } },
    };
    for (const step of ['trial', 'save']) {
        const r = await api.call('POST', `${base}/sources/plan`, { body: { step, source } });
        assert.equal(r.status, 200, `${step}: ${JSON.stringify(r.body)}`);
    }
    const bare = await api.call('POST', `${base}/sources/plan`, { body: { step: 'trial', source: { ...source, load: { ...source.load, cursor: 'amount' } } } });
    assert.deepEqual([bare.status, bare.body.details?.problem?.key], [422, 'studio_warehouse.problem.settings_invalid'], 'a bare cursor name is refused, as a sentence');
});

test('a read the source refuses says what went wrong as a sentence the screen translates, with the source\'s text beside it', async () => {
    const reader = world.deps.reader;
    world.deps.reader = () => async () => { throw Object.assign(new Error('connector fetch failed (404)'), { status: 502, code: 'connector_failed' }); };
    try {
        const r = await api.call('POST', `${base}/sources/${SOURCE_ID}/inspect`, { body: {} });
        assert.deepEqual([r.status, r.body.code, r.body.details.problem.key], [422, 'source_read_failed', 'studio_warehouse.problem.address_not_found']);
        assert.match(r.body.details.problem.text, /does not exist/);
        assert.match(r.body.error, /connector fetch failed \(404\)/, 'the technical text stays available');
    } finally {
        world.deps.reader = reader;
    }
});

test('the owner changes a source by hand in its panel: name, schedule, column types and formats, personal columns', async () => {
    const before = world.calls.persist.length;
    const r = await api.call('POST', `${base}/sources/${SOURCE_ID}/settings`, { body: {
        name: 'Contacts by hand', everyMinutes: 60, fields: [{ key: 'remark', type: 'date' }],
        formats: { remark: { date: 'dmy' } }, subjectFields: ['email', 'remark'],
    } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(world.calls.persist.length, before + 1, 'one save');
    const next = world.calls.persist.at(-1).next;
    const source = next.connectors.find((c) => c.id === SOURCE_ID);
    const table = next.tables.find((t) => t.id === RAW_ID);
    assert.equal(source.name, 'Contacts by hand');
    assert.deepEqual(source.load, { target: RAW_ID, strategy: 'full', key: ['ext_id'], schedule: { everyMinutes: 60 }, formats: { remark: { date: 'dmy' } } });
    assert.deepEqual(table.fields.map((f) => [f.id, f.key, f.type]), [['fld_extid1', 'ext_id', 'text'], ['fld_email1', 'email', 'text'], ['fld_amount', 'amount', 'number'], ['fld_remark', 'remark', 'date']], 'the columns keep their ids');
    assert.deepEqual(table.subjectFields, ['email', 'remark']);
    const manual = await api.call('POST', `${base}/sources/${SOURCE_ID}/settings`, { body: { everyMinutes: null } });
    assert.equal(manual.status, 200);
    assert.equal(world.calls.persist.at(-1).next.connectors.find((c) => c.id === SOURCE_ID).load.schedule, undefined, 'null: only when the owner loads it');
    const unknown = await api.call('POST', `${base}/sources/${SOURCE_ID}/settings`, { body: { fields: [{ key: 'nothere', type: 'text' }] } });
    assert.equal(unknown.status, 422);
    const other = await api.call('POST', `${base}/sources/${SOURCE_ID}/settings`, { body: { name: 'x' }, user: { id: 'someone-else', role: 'user' } });
    assert.equal(other.status, 404);
});

test('the panel removes a source: refused while a relation reads its table, else gone and audited', async () => {
    const reader = structuredClone(world.draft.dataModel);
    reader.tables.push({ id: 'tbl_app001', key: 'orders', name: 'Orders', fields: [{ id: 'fld_rel001', key: 'contact', name: 'Contact', type: 'relation', relation: { table: RAW_ID } }] });
    const saved = wizardDeps.getSaved;
    wizardDeps.getSaved = async () => ({ model: reader, version: 3 });
    try {
        const refused = await api.call('POST', `${base}/sources/${SOURCE_ID}/remove`, { body: {} });
        assert.deepEqual([refused.status, refused.body.code], [409, 'source_in_use']);
        assert.match(refused.body.error ?? refused.body.message ?? '', /orders\.contact/);
        const { problem } = refused.body.details ?? {};
        assert.deepEqual([problem?.key, problem?.values], ['studio_warehouse.problem.source_in_use', { n: 1 }], 'the refusal as a sentence: how many parts still read the table');
    } finally {
        wizardDeps.getSaved = saved;
    }
    const removed = await api.call('POST', `${base}/sources/${SOURCE_ID}/remove`, { body: {} });
    assert.deepEqual([removed.status, removed.body.removed, removed.body.tableId], [200, true, RAW_ID]);
    assert.equal(world.calls.audit.at(-1)[0], 'studio_wh_source_removed');
    const other = await api.call('POST', `${base}/sources/${SOURCE_ID}/remove`, { body: {}, user: { id: 'someone-else', role: 'user' } });
    assert.equal(other.status, 404);
});

test('the saved connections come by name; with the warehouse off every read answers the gate\'s 409', async () => {
    const r = await api.call('GET', `${base}/connections`);
    assert.deepEqual(r.body.connections, [{ provider: 'example_crm', status: 'active' }]);
    const off = toolWorld({ available: false }).deps.availability;
    const on = world.deps.availability;
    world.deps.availability = off;
    try {
        for (const [m, tail] of [['GET', 'connections'], ['POST', `sources/${SOURCE_ID}/inspect`], ['POST', `sources/${SOURCE_ID}/trial`]]) {
            const res = await api.call(m, `${base}/${tail}`, { body: m === 'POST' ? {} : undefined });
            assert.deepEqual([res.status, res.body.code, res.body.details?.problem?.key], [409, 'warehouse_off', 'studio_warehouse.problem.warehouse_off'], tail);
        }
    } finally {
        world.deps.availability = on;
    }
});

test('someone other than the owner gets the app\'s 404 on the wizard\'s routes', async () => {
    const other = { id: 'someone-else', role: 'user' };
    for (const [m, tail, body] of [['GET', 'connections'], ['POST', `sources/${SOURCE_ID}/inspect`, {}], ['POST', `sources/${SOURCE_ID}/trial`, {}],
        ['GET', 'ai-values'], ['POST', 'ai-values', { objectId: RAW_ID, enabled: true }]]) {
        const r = await api.call(m, `${base}/${tail}`, { body, user: other });
        assert.equal(r.status, 404, tail);
    }
    assert.equal(switches.size, 0);
});

test('the AI values switch names a source or raw table of the app, is audited, and lists only what still exists', async () => {
    const bad = await api.call('POST', `${base}/ai-values`, { body: { objectId: 'tbl_other', enabled: true } });
    assert.deepEqual([bad.status, bad.body.code], [404, 'object_not_found']);
    const on = await api.call('POST', `${base}/ai-values`, { body: { objectId: RAW_ID, enabled: true } });
    assert.deepEqual(on.body, { objectId: RAW_ID, enabled: true });
    assert.deepEqual((await api.call('GET', `${base}/ai-values`)).body, { objectIds: [RAW_ID] });
    const last = world.calls.audit.at(-1);
    assert.deepEqual([last[0], last[1].id, last[3]], ['studio_wh_ai_values', 'app_wt', { objectId: RAW_ID, enabled: true }]);
    await api.call('POST', `${base}/ai-values`, { body: { objectId: RAW_ID, enabled: false } });
    assert.deepEqual((await api.call('GET', `${base}/ai-values`)).body, { objectIds: [] });
});

test('a database source is planned from a table or view and its columns: tried, saved as a draft, never with a query or a connection that is not the owner\'s', async () => {
    const database = { engine: 'postgres', connection: DB_CONNECTION, schema: 'public', relation: 'orders', columns: ['ext_id', 'email', 'amount', 'remark'] };
    const source = {
        name: 'Orders database', kind: 'database', connection: database,
        table: { key: 'orders_db_raw', fields: [{ key: 'ext_id', type: 'text' }, { key: 'email', type: 'text' }, { key: 'amount', type: 'number' }, { key: 'remark', type: 'text' }] },
        load: { strategy: 'full', key: ['ext_id'], freshness: { targetMinutes: 5 } },
    };
    const plan = (step, s = source) => api.call('POST', `${base}/sources/plan`, { body: { step, source: s } });
    const looked = await plan('inspect', { kind: 'database', connection: database });
    assert.equal(looked.status, 200, JSON.stringify(looked.body));
    assert.ok(!JSON.stringify(looked.body).includes(world.rows[0].email), 'the e-mail column is a profile');
    assert.equal((await plan('trial')).status, 200);
    const before = world.calls.persist.length;
    const saved = await plan('save');
    assert.deepEqual([saved.status, saved.body.saved, saved.body.source.kind], [200, true, 'database']);
    const stored = world.calls.persist.at(-1).next.connectors.find((c) => c.kind === 'database');
    assert.deepEqual(stored.database, database, 'the connection is named by its id, with no credential');
    assert.equal(stored.load.freshness.targetMinutes, 5);
    assert.equal(world.calls.persist.length, before + 1);
    // A host the client sends is not taken: the store's save writes it from the saved connection (databasePin.mts).
    const pinned = await plan('save', { ...source, name: 'Orders pinned', connection: { ...database, server: 'elsewhere.example.test' } });
    assert.equal(pinned.status, 200, JSON.stringify(pinned.body).slice(0, 300));
    assert.equal(world.calls.persist.at(-1).next.connectors.find((c) => c.name === 'Orders pinned').database.server, undefined);
    // A query of a person is no word of a source.
    const sql = await plan('save', { ...source, connection: { ...database, sql: 'SELECT * FROM users' } });
    assert.equal(sql.status, 422);
    assert.match(sql.body.error, /connection has keys a database source does not take: sql/);
    // A connection that is not among the owner's.
    const foreign = await plan('save', { ...source, connection: { ...database, connection: '99999999-2222-3333-4444-555555555555' } });
    assert.deepEqual([foreign.status, foreign.body.code], [422, 'connection_required']);
    // An address, an account or a password typed into the connection is refused too.
    const secret = await plan('save', { ...source, connection: { ...database, password: 'p', host: 'h' } });
    assert.equal(secret.status, 422);
    assert.ok(!JSON.stringify(secret.body).includes('"p"'));
});

test('a push source is saved with its version and no address; strategy and kind go together', async () => {
    const push = {
        name: 'Pushed', kind: 'push', connection: {},
        table: { key: 'pushed_raw', fields: [{ key: 'ext_id', type: 'text' }, { key: 'amount', type: 'number' }] },
        load: { strategy: 'push', key: ['ext_id'], version: { field: 'amount', kind: 'number' } },
    };
    const save = (s) => api.call('POST', `${base}/sources/plan`, { body: { step: 'save', source: s } });
    const ok = await save(push);
    assert.deepEqual([ok.status, ok.body.saved, ok.body.source.kind], [200, true, 'push']);
    const noVersion = await save({ ...push, load: { strategy: 'push', key: ['ext_id'] } });
    assert.equal(noVersion.status, 422);
    assert.match(noVersion.body.error, /version is required/);
    const wrongKind = await save({ ...push, load: { ...push.load, strategy: 'full' } });
    assert.equal(wrongKind.status, 422);
    const withUrl = await save({ ...push, connection: { url: 'https://example.test' } });
    assert.equal(withUrl.status, 422);
});

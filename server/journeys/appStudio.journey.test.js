'use strict';

/**
 * Journey: an App Studio app with table data can be shared as an empty copy.
 *
 * The maker saves a model with two related tables in the per-app Postgres
 * schema, adds three records, lists them and runs an aggregate. A maker in
 * another organisation imports the exported design with empty tables and
 * is refused access to the original app.
 *
 * Run: cd server && npm run test:journeys
 */

// The per-app engine: the Postgres one (stores/studioAppDbStore.js), so the
// app's tables live in the same PGlite as everything else and nothing is
// written to disk.
process.env.STUDIO_APP_ENGINE = 'pg';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openWorld } = require('./journeyWorld.testkit');

const PW = 'Juniper-anchor-4470!';

const MODEL = {
    modelVersion: 1,
    roles: [{ key: 'manager' }, { key: 'member' }],
    roleMapping: { default: 'member', byGroup: {} },
    tables: [{
        id: 'tbl_orders', key: 'orders', name: 'Orders',
        fields: [
            { id: 'fld_customer', key: 'customer', type: 'text' },
            { id: 'fld_amount', key: 'amount', type: 'number', subtype: 'integer' },
            { id: 'fld_account', key: 'account', type: 'relation', relation: { table: 'tbl_accounts' } },
        ],
        access: {
            default: 'none',
            roles: {
                manager: { read: 'all', create: true, update: 'all', delete: 'all' },
                member: { read: 'own', create: true, update: 'own', delete: 'none' },
            },
            rowFilters: {},
        },
    }, {
        id: 'tbl_accounts', key: 'accounts', name: 'Accounts',
        fields: [{ id: 'fld_firstorder', key: 'first_order', type: 'relation', relation: { table: 'tbl_orders' } }],
    }],
};

/** @type {Awaited<ReturnType<typeof openWorld>>} */
let world;

before(async () => {
    world = await openWorld({ mounts: ['auth', 'studioApps', 'datatables'] });
    await world.seedOrg({ id: 'org-app-a', name: 'Apps org A' });
    await world.seedOrg({ id: 'org-app-b', name: 'Apps org B' });
    await world.seedUser({ id: 'app-maker', password: PW, organizationId: 'org-app-a', orgRole: 'org_admin' });
    await world.seedUser({ id: 'app-outsider', password: PW, organizationId: 'org-app-b', orgRole: 'org_admin' });
}, { timeout: 120_000 });

after(() => world?.close());

test('create an app with records and import its design into another organisation', { timeout: 60_000 }, async () => {
    const maker = await world.login('app-maker', PW);
    const outsider = await world.login('app-outsider', PW);

    const created = await maker.call('POST', '/api/studio-apps', { body: { name: 'Order desk' } });
    assert.ok(created.status === 200 || created.status === 201, created.text);
    const id = created.body.id || created.body.app?.id;
    assert.ok(id, created.text);

    const schema = await maker.call('PUT', `/api/studio-apps/${id}/schema`, { body: { model: MODEL } });
    assert.equal(schema.status, 200, schema.text);

    for (const [customer, amount] of [['Acme', 120], ['Globex', 80], ['Acme', 30]]) {
        const res = await maker.call('POST', `/api/studio-apps/${id}/data/tables/tbl_orders/records`, { body: { values: { customer, amount } } });
        assert.ok(res.status === 200 || res.status === 201, res.text);
    }

    const records = await maker.call('GET', `/api/studio-apps/${id}/data/tables/tbl_orders/records`);
    assert.equal(records.status, 200, records.text);
    const rows = records.body.records || records.body.rows || [];
    assert.equal(rows.length, 3, records.text);

    const total = await maker.call('POST', `/api/studio-apps/${id}/data/query`, {
        body: { tableId: 'tbl_orders', aggregate: { aggregates: [{ fn: 'sum', field: 'amount', as: 'total' }] } },
    });
    assert.equal(total.status, 200, total.text);
    assert.equal(Number(total.body.rows[0].total), 230, total.text);

    const exported = await maker.call('GET', `/api/studio-apps/${id}/export`);
    assert.equal(exported.status, 200, exported.text);
    assert.equal(exported.body.envelope.format, 'beeflow.app');
    assert.equal(exported.body.envelope.content, undefined);
    assert.doesNotMatch(exported.text, /Acme|Globex/);

    // A test the file carries (the app parts of an archive) lands in the copy.
    exported.body.envelope.template.tests = [{
        kind: 'action', target: { actionId: 'act_missing' }, name: 'travels with the file',
        spec: { expect: [{ path: 'vars.who', op: 'is', value: 'x' }] },
        intent: 'It travels.', origin: 'person', revision: 1, revisions: [],
    }];
    const imported = await outsider.call('POST', '/api/studio-apps/import', { body: { envelope: exported.body.envelope } });
    assert.equal(imported.status, 201, imported.text);
    assert.equal(imported.body.report.installed.tests, 1, imported.text);
    const copiedTests = await outsider.call('GET', `/api/studio-apps/${imported.body.app.id}/tests`);
    assert.equal(copiedTests.status, 200, copiedTests.text);
    assert.match(copiedTests.text, /travels with the file/);
    const copy = imported.body.app;
    assert.notEqual(copy.id, id);
    assert.equal(copy.name, 'Order desk');
    assert.equal(copy.organizationId, 'org-app-b');
    assert.equal(copy.isPublished, false);
    assert.equal(imported.body.report.installed.rows, 0);

    const copySchema = await outsider.call('GET', `/api/studio-apps/${copy.id}/schema`);
    assert.equal(copySchema.status, 200, copySchema.text);
    assert.deepEqual(copySchema.body.model.tables[0].fields.map((field) => field.key), ['customer', 'amount', 'account']);
    assert.equal(copySchema.body.model.tables[0].fields[2].relation.table, 'tbl_accounts');
    assert.equal(copySchema.body.model.tables[1].fields[0].relation.table, 'tbl_orders');
    const copyRows = await outsider.call('GET', `/api/studio-apps/${copy.id}/data/tables/tbl_orders/records`);
    assert.equal(copyRows.status, 200, copyRows.text);
    assert.deepEqual(copyRows.body.records ?? copyRows.body.rows, []);

    for (const [method, url, body] of [
        ['GET', `/api/studio-apps/${id}`, undefined],
        ['GET', `/api/studio-apps/${id}/export`, undefined],
        ['GET', `/api/studio-apps/${id}/data/tables/tbl_orders/records`, undefined],
        ['POST', `/api/studio-apps/${id}/data/query`, { tableId: 'tbl_orders', aggregate: { aggregates: [{ fn: 'sum', field: 'amount', as: 'total' }] } }],
        ['POST', `/api/studio-apps/${id}/data/tables/tbl_orders/records`, { values: { customer: 'Intruder', amount: 1 } }],
    ]) {
        const res = await outsider.call(/** @type {string} */ (method), /** @type {string} */ (url), { body });
        assert.ok(res.status === 403 || res.status === 404, `${method} ${url} as another organisation: ${res.status} ${res.text.slice(0, 200)}`);
    }
    const after = await maker.call('GET', `/api/studio-apps/${id}/data/tables/tbl_orders/records`);
    assert.equal((after.body.records || after.body.rows || []).length, 3, 'the refused write left no record');
});

test('export linked tables as local schemas while preserving legacy relations', async () => {
    const maker = await world.login('app-maker', PW);
    // The two Studio tables the app links: the maker's own, so the save may link them.
    const own = async (/** @type {string} */ name, /** @type {string} */ key, /** @type {string} */ field) => {
        const res = await maker.call('POST', '/api/datatables', {
            body: { name, key, description: `${name} of the invoice desk`, fields: [{ key: field, name: field, type: 'text' }] },
        });
        assert.equal(res.status, 200, res.text);
        return /** @type {string} */ (res.body.datatable.id);
    };
    const invoicesDt = await own('Invoices', 'invoices', 'client');
    const clientsDt = await own('Clients', 'clients', 'label');
    const created = await maker.call('POST', '/api/studio-apps', { body: { name: 'Invoice desk' } });
    const id = created.body.app.id;
    const tables = [{
        id: 'tbl_invoices', key: 'invoices', name: 'Invoices',
        // A legacy relation: it names the linked Studio table, not the model table.
        fields: [{ id: 'fld_client', key: 'client', type: 'relation', relation: { table: clientsDt } }],
        source: { kind: 'datatable', datatableId: invoicesDt, mode: 'read' },
    }, {
        id: 'tbl_clients', key: 'clients', name: 'Clients',
        fields: [{ id: 'fld_label', key: 'label', type: 'text' }],
        source: { kind: 'datatable', datatableId: clientsDt, mode: 'read' },
    }];
    const schema = await maker.call('PUT', `/api/studio-apps/${id}/schema`, { body: { model: { tables } } });
    assert.equal(schema.status, 200, schema.text);

    const exported = await maker.call('GET', `/api/studio-apps/${id}/export`);
    assert.equal(exported.status, 200, exported.text);
    const localTables = exported.body.envelope.template.dataModel.tables;
    assert.ok(localTables.every((table) => table.source === undefined));
    assert.equal(localTables[0].fields[0].relation.table, 'tbl_clients');
    assert.ok(!exported.text.includes(invoicesDt) && !exported.text.includes(clientsDt), 'no linked Studio table id in the file');
});

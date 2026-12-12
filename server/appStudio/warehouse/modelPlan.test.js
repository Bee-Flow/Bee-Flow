/**
 * "Make this a model" (modelPlan.mts, the routes in routes/studioWarehouseSplit.mts) on the real
 * Postgres app engine (PGlite): a flat export of order lines (the order, its date, the customer and
 * the product on every line) gets a plan found from its rows: Customer by its number and Product by
 * its code, with their columns, the order lines as the events, what one row is and the main date on
 * the calendar; counts and names only, never a value of a row. Making the plan splits both off,
 * links the lines to them and keeps every line, the ones without a customer under Unknown.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/modelPlan.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const h = require('../../testUtils/routeHarness');
const { useWarehouseApp, modelWorld } = require('./warehouseApp.testkit');
const { warehouseSplitRouter } = require('../../routes/studioWarehouseSplit.mts');
const { decidesSql, chooseThings } = require('./modelPlan.mts');

const OWNER = { id: 'owner-wh', organizationId: 'org-wh', role: 'user' };
const STRANGER = { id: 'stranger', organizationId: 'org-other', role: 'user' };
const ACCESS = { default: 'role', roles: { viewer: { read: 'all' } }, rowFilters: {} };
const COLS = [
    ['order_no', 'Order no.', 'text'], ['line_no', 'Line', 'number'], ['order_date', 'Order date', 'date'],
    ['customer_no', 'Customer no.', 'text'], ['customer_name', 'Customer name', 'text'], ['region', 'Region', 'text'], ['email', 'E-mail', 'text'],
    ['product_code', 'Product code', 'text'], ['product_name', 'Product name', 'text'], ['product_group', 'Product group', 'text'],
    ['quantity', 'Quantity', 'number'], ['amount', 'Amount', 'number'],
];
const RAW = {
    id: 'tbl_raw070', key: 'sales_raw', name: 'Sales (raw)', layer: 'raw', subjectFields: ['email'], access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: COLS.map(([key, name, type], i) => ({ id: `fld_sr${String(i).padStart(3, '0')}`, key, name, type })),
};
const SALES = {
    id: 'tbl_mod070', key: 'sales', name: 'Sales export', layer: 'model', access: ACCESS,
    recipe: { steps: [{ from: RAW.id }], refresh: 'after_upstream' },
    fields: RAW.fields.map((f) => ({ ...f, id: f.id.replace('fld_sr', 'fld_sm') })),
};
const MEASURE = { id: 'msr_plan01', key: 'lines', name: 'Lines', table: 'sales', agg: { fn: 'count' } };
const MODEL = { modelVersion: 2, roles: [{ key: 'viewer', name: 'Viewer' }], tables: [RAW, SALES], connectors: [], measures: [MEASURE], calendar: { timeZone: 'Europe/Amsterdam' } };
const wh = useWarehouseApp(test, { model: MODEL });
const { world, modelDeps, refresh, tableOf } = modelWorld(wh, 'p');

/**
 * 60 orders of two lines: 40 customers (customer 5 moved from its region to West in a later order),
 * 10 products in two groups; the last two orders have no customer.
 */
function salesRows() {
    const regions = ['North', 'South', 'East'];
    const rows = [];
    for (let o = 1; o <= 60; o += 1) {
        const c = (o % 40) + 1;
        const day = new Date(Date.UTC(2026, 0, 1 + o)).toISOString().slice(0, 10);
        const noCustomer = o >= 59;
        for (let l = 1; l <= 2; l += 1) {
            const p = ((o * 3 + l) % 10) + 1;
            const q = ((o + l) % 4) + 1;
            rows.push([
                `O${o}`, l, day,
                noCustomer ? '' : `C${c}`, noCustomer ? null : `Customer ${c}`, noCustomer ? null : (c === 5 && o > 40 ? 'West' : regions[c % 3]), noCustomer ? null : `c${c}@example.test`,
                `P${p}`, `Product ${p}`, p % 2 ? 'Light' : 'Seat', q, q * p * 10,
            ]);
        }
    }
    return rows;
}

let api;
const call = (method, tail, body, user = OWNER) => api.call(method, `/api/studio-apps/${wh.app.id}/warehouse/${tail}`, { body, user });

test('(setup) a flat export of 120 order lines, and the routes', async () => {
    await wh.open();
    world.model = structuredClone(MODEL);
    const names = COLS.map(([key]) => key);
    await wh.transaction(wh.app, async (run) => {
        for (const [i, r] of salesRows().entries()) {
            await run(`INSERT INTO "sales_raw" (id, created_at, updated_at, _bf_key, _bf_hash, _bf_run, ${names.join(', ')}) VALUES (?, NOW(), NOW(), ?, 'h', 1, ${names.map(() => '?').join(', ')})`, [`rw_${i}`, `k${i}`, ...r]);
        }
    });
    const deps = { getApp: async (id) => (id === wh.app.id ? wh.app : null), modelDeps };
    api = h.serve('/api/studio-apps', warehouseSplitRouter({ gates: [], deps }), { user: OWNER });
    assert.equal((await refresh(SALES.id)).status, 'done');
});
test.after(() => (api ? api.close() : undefined));

let plan;
test('the plan finds Customer by its number and Product by its code, and leaves the order lines as the events', async () => {
    const res = await call('POST', `models/${SALES.id}/shape`, {});
    assert.equal(res.status, 200, JSON.stringify(res.body));
    plan = res.body;
    assert.deepEqual(plan.errors, []);
    assert.deepEqual([plan.rows, plan.capped], [120, false]);
    assert.deepEqual(plan.grain, { fields: ['order_no', 'line_no'] }, 'an order number and a line are unique together');
    const things = Object.fromEntries(plan.things.map((t) => [t.key, t]));
    assert.deepEqual(Object.keys(things).sort(), ['customer_no', 'product_code']);
    assert.deepEqual(things.customer_no.columns, ['customer_name', 'region', 'email']);
    assert.deepEqual(things.product_code.columns, ['product_name', 'product_group']);
    assert.deepEqual([things.customer_no.name, things.product_code.name], ['Customer', 'Product']);
    assert.deepEqual([things.customer_no.values, things.customer_no.newRows, things.customer_no.unknownRows, things.customer_no.disagree], [40, 41, 4, 1], 'customer 5 has two regions; four lines have no customer');
    assert.deepEqual(things.customer_no.disagreeColumns, [{ key: 'region', disagree: 1 }]);
    assert.deepEqual([things.product_code.values, things.product_code.disagree], [10, 0]);
    assert.deepEqual([things.customer_no.rule, things.customer_no.order], ['newest', 'order_date']);
    assert.deepEqual(plan.date, { field: 'order_date', days: 60, calendar: true });
    assert.deepEqual(plan.facts, ['order_no', 'line_no', 'order_date', 'customer_no', 'product_code', 'quantity', 'amount']);
    const notThings = Object.fromEntries(plan.notThings.map((x) => [x.column, x.within]));
    assert.equal(notThings.product_group, 'Product', 'a group with two values and no columns of its own stays in Product');
    assert.equal(notThings.customer_name, 'Customer');
});

test('the plan holds counts and names only: no value of a row, the personal e-mail included', async () => {
    const text = JSON.stringify(plan);
    for (const value of ['example.test', 'Customer 1', 'Product 3', 'North', 'West', 'O12', 'C17']) assert.equal(text.includes(value), false, value);
});

test('the statement that finds what decides what quotes every name, also a hostile one', () => {
    const hostile = 'x"; DROP TABLE "sales_raw"; --';
    const q = decidesSql({ src: { sql: 'SELECT 1', params: ['v'] }, cap: 10 }, [{ key: hostile, name: hostile, type: 'text' }, { key: 'b', name: 'b', type: 'text' }], [0]);
    assert.ok(q.sql.includes('"x""; DROP TABLE ""sales_raw""; --"'));
    assert.ok(!q.sql.includes('x"; DROP'));
    assert.deepEqual(q.params, ['v']);
});

test('two keys that decide each other are one thing, keyed by the one named as a number', () => {
    const cols = [{ key: 'name', name: 'Name', type: 'text' }, { key: 'cust_no', name: 'Customer no.', type: 'text' }, { key: 'city', name: 'City', type: 'text' }];
    const st = { n: 100, rows: 100, values: [20, 20, 5], empty: [0, 0, 0], days: [0, 0, 0] };
    const found = [{ k: 0, decides: new Set([1, 2]), keys: 20 }, { k: 1, decides: new Set([0, 2]), keys: 20 }, { k: 2, decides: new Set(), keys: 5 }];
    const out = chooseThings(cols, st, found, { grain: [], date: null });
    assert.deepEqual(out.things, [{ k: 1, columns: [0, 2] }]);
    assert.deepEqual(out.notThings, [{ k: 0, within: 1 }, { k: 2, within: 1 }]);
});

test('hostile or unknown names are refused and nothing is made', async () => {
    const before = world.model.tables.length;
    const hostile = await call('POST', `models/${SALES.id}/make-model`, { things: [{ key: 'x"; DROP TABLE "sales_raw"; --', name: 'Bad', columns: ['region'], rule: 'common' }] });
    assert.equal(hostile.status, 422, JSON.stringify(hostile.body));
    const unknownColumn = await call('POST', `models/${SALES.id}/make-model`, { things: [{ key: 'customer_no', name: 'Bad', columns: ['nope"'], rule: 'common' }] });
    assert.equal(unknownColumn.status, 422);
    const extra = await call('POST', `models/${SALES.id}/make-model`, { things: [{ key: 'customer_no', name: 'Bad', columns: [], rule: 'common', sql: 'x' }] });
    assert.equal(extra.status, 400);
    assert.equal(world.model.tables.length, before);
    assert.equal(Number((await wh.query('SELECT count(*) AS n FROM "sales_raw"'))[0].n), 120);
});

test('anyone but the owner gets the app\'s 404, and nothing is read or made', async () => {
    const before = world.model.tables.length;
    for (const [tail, body] of [
        [`models/${SALES.id}/shape`, {}],
        [`models/${SALES.id}/make-model`, { things: [{ key: 'customer_no', name: 'Mine', columns: [], rule: 'common' }] }],
    ]) {
        const res = await call('POST', tail, body, STRANGER);
        assert.equal(res.status, 404, tail);
        assert.equal(JSON.stringify(res.body).includes('customer'), false);
    }
    assert.equal(world.model.tables.length, before);
});

test('making the plan: Customer and Product split off and linked, every line kept, the ones without a customer under Unknown', async () => {
    const things = plan.things.map(({ key, name, columns, rule, order, unknown }) => ({ key, name, columns, rule, ...(order ? { order } : {}), unknown }));
    const made = await call('POST', `models/${SALES.id}/make-model`, { things, grain: plan.grain.fields, grainLabel: 'an order line' });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.things.length, 2);
    const ids = Object.fromEntries(made.body.things.map((t) => [t.key, t.tableId]));
    const sales = tableOf(SALES.id);
    assert.deepEqual(sales.fields.map((f) => f.key), ['order_no', 'line_no', 'order_date', 'customer_no', 'product_code', 'quantity', 'amount']);
    const link = (k) => sales.fields.find((f) => f.key === k);
    assert.deepEqual([link('customer_no').type, link('customer_no').relation], ['relation', { table: ids.customer_no, on: 'customer_no', fk: false }]);
    assert.deepEqual(link('product_code').relation, { table: ids.product_code, on: 'product_code', fk: false });
    assert.deepEqual(sales.checks, [{ kind: 'grain', fields: ['order_no', 'line_no'], label: 'an order line', severity: 'block' }]);
    assert.deepEqual(tableOf(ids.customer_no).fields.map((f) => f.key), ['customer_no', 'customer_name', 'region', 'email']);
    assert.deepEqual(world.audits.map((a) => a.event).slice(-5), ['studio_wh_model_created', 'studio_wh_model_link', 'studio_wh_model_created', 'studio_wh_model_link', 'studio_wh_model_recipe']);

    for (const id of [ids.customer_no, ids.product_code, SALES.id]) assert.equal((await refresh(id)).status, 'done', id);
    assert.equal(Number((await wh.query('SELECT count(*) AS n FROM "sales"'))[0].n), 120, 'every line is kept');
    const customers = await wh.query(`SELECT customer_no, region FROM "${tableOf(ids.customer_no).key}" ORDER BY customer_no NULLS LAST`);
    assert.equal(customers.length, 41, '40 customers and the Unknown row');
    assert.equal(customers.find((c) => c.customer_no === 'C5').region, 'West', 'the newest region counts');
    assert.equal(customers.at(-1).customer_no, null);

    // A new table starts with the owner alone; the owner lets the viewer read it.
    for (const id of [ids.customer_no, ids.product_code]) tableOf(id).access = ACCESS;
    const { compileMeasureQuery } = await import('../../core/dataEngine/measures/measureCompiler.mts');
    const q = compileMeasureQuery(world.model, { kind: 'measures', measures: ['lines'], by: [{ path: 'customer_no.region' }] }, { role: 'viewer', viewer: { id: 'u1' } });
    const rows = await wh.transaction(wh.app, (run) => run(q.sql, q.params).then((r) => r.rows));
    const got = Object.fromEntries(rows.map((r) => [r.customer_no_region, Number(r.lines)]));
    assert.equal(Object.values(got).reduce((a, b) => a + b, 0), 120, 'the total keeps every line');
    assert.equal(got['(unknown)'], 4);
});

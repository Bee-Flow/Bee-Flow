/**
 * The steps beyond from, filter and derive (join, group, union, dedupe), a model table on a model
 * table, and the zone a date is grouped in: their SQL run on real Postgres (PGlite) over raw tables in
 * an app's schema, the golden SQL of a month grouped in the app's zone (Europe/Amsterdam), the guard
 * of a join whose "1" side is not unique, hostile names refused, circles refused, and the roots of a
 * chain of model tables.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test core/dataEngine/queryCompilerRecipe.steps.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { createHmac } = require('node:crypto');
const { planRecipe, compileRecipe, recipeCycle, recipeRoots } = require('./queryCompilerRecipe.mts');
const { hmacPads } = require('./recipeSteps/group.mts');
const { useWarehouseApp, RAW } = require('../../appStudio/warehouse/warehouseApp.testkit');

const ORDERS = {
    id: 'tbl_raw002', key: 'orders_raw', name: 'Orders (raw)', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [{ id: 'fo1', key: 'order_no', type: 'text' }, { id: 'fo2', key: 'customer', type: 'text' }, { id: 'fo3', key: 'total', type: 'number' }, { id: 'fo4', key: 'at', type: 'datetime' }],
};
const CUSTOMERS = {
    id: 'tbl_raw003', key: 'customers_raw', name: 'Customers (raw)', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [{ id: 'fc1', key: 'cust_no', type: 'text' }, { id: 'fc2', key: 'region', type: 'text' }],
};
const model = (...more) => ({ modelVersion: 2, tables: [RAW, ORDERS, CUSTOMERS, ...more] });
const mt = (id, key, steps, fields) => ({ id, key, name: key, layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} }, recipe: { steps }, fields });
const OWNER = () => ({ where: '1=1', params: [] });

const wh = useWarehouseApp(test, { model: model() });
// The secret of the ids of a group's rows, as the warehouse gives each model table its own (rawRows.mts groupRowIdKey).
const KEY = 'ab'.repeat(32);
const read = async (m, t, suffix = '', key = KEY) => {
    const out = compileRecipe(m, t, { access: OWNER, rowIdKey: () => key });
    return wh.transaction(wh.app, async (run) => {
        await run("SET LOCAL TIME ZONE 'Europe/Amsterdam'");
        for (const g of out.guards) {
            const n = Number((await run(g.sql, g.params)).rows[0].n);
            if (n > 0) return { refused: g.code };
        }
        return (await run(`${out.sql}${suffix}`, out.params)).rows;
    });
};
let seq = 0;
const raw = (key, cols, rows) => wh.transaction(wh.app, async (run) => {
    for (const r of rows) {
        const i = seq++;
        await run(`INSERT INTO "${key}" (id, created_at, updated_at, _bf_key, _bf_hash, _bf_run, ${cols.join(', ')}) VALUES (?, NOW(), NOW(), ?, 'h', 1, ${cols.map(() => '?').join(', ')})`, [`rw_${key}_${i}`, `k${i}`, ...r]);
    }
});

test('(setup) orders and customers in raw tables', async () => {
    await wh.open();
    await raw('orders_raw', ['order_no', 'customer', 'total', 'at'], [
        ['o1', 'c1', 10, '2026-01-31T23:30:00Z'], ['o2', 'c1', 5, '2026-01-15T10:00:00Z'], ['o3', 'c2', 7, '2026-02-10T10:00:00Z'], ['o4', 'c9', 1, '2026-03-01T00:00:00Z'],
    ]);
    await raw('customers_raw', ['cust_no', 'region'], [['c1', 'North'], ['c2', 'South']]);
});

test('a join brings the region of each order\'s customer; the rows stay the orders, an order without a customer too', async () => {
    const t = mt('tbl_mod010', 'orders_region', [{ from: ORDERS.id }, { join: { table: CUSTOMERS.id, on: [['customer', 'cust_no']], cardinality: 'n:1', fields: ['region'] } }],
        [{ key: 'order_no', type: 'text' }, { key: 'region', type: 'text' }]);
    const m = model(t);
    assert.deepEqual(planRecipe(m, t).errors, []);
    const rows = await read(m, t, ' ORDER BY "order_no"');
    assert.deepEqual(rows.map((r) => [r.order_no, r.region]), [['o1', 'North'], ['o2', 'North'], ['o3', 'South'], ['o4', null]]);
    assert.ok(rows.every((r) => r.id.startsWith('rw_orders_raw_')), 'the ids are the orders\'');
    assert.equal(planRecipe(m, t).shape.rowPreserving, true);
    // A second customer c1: the "1" side is no longer unique, and the refresh refuses before it fills.
    await raw('customers_raw', ['cust_no', 'region'], [['c1', 'West']].map((r) => r));
    assert.deepEqual(await read(m, t), { refused: 'join_not_unique' });
    await wh.transaction(wh.app, (run) => run('DELETE FROM "customers_raw" WHERE "region" = \'West\''));
});

test('golden: revenue per month in the app\'s zone (Europe/Amsterdam): 31 January 23:30 UTC is in February; only the columns it uses are read', async () => {
    const t = mt('tbl_mod011', 'revenue_month', [
        { from: ORDERS.id },
        { derive: { month: 'month(at)', year: 'year(at)' } },
        { group: { by: ['year', 'month'], aggregates: { revenue: 'sum(total)', orders: 'count()' } } },
    ], [{ key: 'year', type: 'number' }, { key: 'month', type: 'number' }, { key: 'revenue', type: 'number' }, { key: 'orders', type: 'number' }]);
    const m = model(t);
    const out = compileRecipe(m, t, { access: OWNER, rowIdKey: () => KEY });
    assert.equal(out.sql, 'WITH "s0" AS (SELECT "id", "created_at", "updated_at", CAST(NULL AS text) AS "created_by", "total", "at" FROM "orders_raw" WHERE "_bf_deleted_at" IS NULL AND (1=1)), '
        + '"s1" AS (SELECT "s0".*, CAST(EXTRACT(MONTH FROM CAST("at" AS timestamptz)) AS integer) AS "month", CAST(EXTRACT(YEAR FROM CAST("at" AS timestamptz)) AS integer) AS "year" FROM "s0"), '
        + '"s2" AS (SELECT (\'gr_\' || left(encode(sha256(decode(?, \'hex\') || sha256(decode(?, \'hex\') || convert_to(CAST(json_build_array("year", "month") AS text), \'UTF8\'))), \'hex\'), 32)) AS "id", NOW() AS "created_at", NOW() AS "updated_at", CAST(NULL AS text) AS "created_by", "year", "month", sum("total") AS "revenue", count(*) AS "orders" FROM "s1" GROUP BY "year", "month") '
        + 'SELECT "id", "created_at", "updated_at", "created_by", CAST("year" AS NUMERIC) AS "year", CAST("month" AS NUMERIC) AS "month", CAST("revenue" AS NUMERIC) AS "revenue", CAST("orders" AS NUMERIC) AS "orders" FROM "s2"');
    assert.deepEqual(out.params.slice(-2), [hmacPads(KEY).outer, hmacPads(KEY).inner], 'the pads of the key are bound values, never part of the text');
    const rows = await read(m, t, ' ORDER BY "month"');
    assert.deepEqual(rows.map((r) => [Number(r.month), Number(r.revenue), Number(r.orders)]), [[1, 5, 1], [2, 17, 2], [3, 1, 1]]);
    const again = await read(m, t, ' ORDER BY "month"');
    assert.deepEqual(again.map((r) => r.id), rows.map((r) => r.id), 'a group keeps its id from one refresh to the next');
    const plan = planRecipe(m, t);
    assert.deepEqual(plan.output.map((c) => c.agg ?? null), [null, null, 'sum', 'count']);
    assert.equal(plan.shape.rowPreserving, false);
});

test('the id of a group is HMAC-SHA256 of its values with the table\'s secret: the same at every refresh, another with another secret, never the plain digest', async () => {
    const t = mt('tbl_mod014', 'per_customer', [{ from: ORDERS.id }, { group: { by: ['customer'], aggregates: { n: 'count()' } } }], [{ key: 'customer', type: 'text' }, { key: 'n', type: 'number' }]);
    const rows = await read(model(t), t, ' ORDER BY "customer"');
    const values = await wh.transaction(wh.app, (run) => run('SELECT DISTINCT customer, CAST(json_build_array(customer) AS text) AS j, \'gr_\' || md5(CAST(json_build_array(customer) AS text)) AS plain FROM "orders_raw" ORDER BY customer').then((r) => r.rows));
    assert.deepEqual(rows.map((r) => r.customer), values.map((v) => v.customer));
    rows.forEach((r, i) => {
        assert.equal(r.id, `gr_${createHmac('sha256', Buffer.from(KEY, 'hex')).update(values[i].j).digest('hex').slice(0, 32)}`);
        assert.notEqual(r.id, values[i].plain, 'not the digest of the values alone');
    });
    assert.deepEqual((await read(model(t), t, ' ORDER BY "customer"')).map((r) => r.id), rows.map((r) => r.id), 'a group keeps its id');
    const other = await read(model(t), t, ' ORDER BY "customer"', 'cd'.repeat(32));
    assert.ok(other.every((r, i) => r.id !== rows[i].id), 'another secret, other ids');
    assert.throws(() => compileRecipe(model(t), t, { access: OWNER }), /rowIdKey/, 'a group never compiles without its secret');
});

test('a union stacks two tables of one shape with distinct ids; a dedupe keeps the newest row per key', async () => {
    const u = mt('tbl_mod012', 'all_orders', [{ from: ORDERS.id }, { union: { table: ORDERS.id } }], [{ key: 'order_no', type: 'text' }]);
    const rows = await read(model(u), u);
    assert.equal(rows.length, 8);
    assert.equal(new Set(rows.map((r) => r.id)).size, 8);
    const d = mt('tbl_mod013', 'last_order', [{ from: ORDERS.id }, { dedupe: { by: ['customer'], latest: 'at' } }], [{ key: 'customer', type: 'text' }, { key: 'order_no', type: 'text' }]);
    const last = await read(model(d), d, ' ORDER BY "customer"');
    assert.deepEqual(last.map((r) => [r.customer, r.order_no]), [['c1', 'o1'], ['c2', 'o3'], ['c9', 'o4']]);
    assert.equal(planRecipe(model(d), d).shape.rowPreserving, true);
});

test('a model table on a model table reads its rows and keeps the ids through the chain; a circle is refused', async () => {
    const a = mt('tbl_mod020', 'big_orders', [{ from: ORDERS.id }, { filter: { filters: [{ field: 'total', op: 'gte', value: 5 }] } }], [{ key: 'order_no', type: 'text' }, { key: 'customer', type: 'text' }]);
    const b = mt('tbl_mod021', 'big_c1', [{ from: a.id }, { filter: { filters: [{ field: 'customer', op: 'eq', value: 'c1' }] } }], [{ key: 'order_no', type: 'text' }]);
    const m = model(a, b);
    assert.deepEqual(planRecipe(m, b).errors, []);
    await wh.transaction(wh.app, async (run) => {
        const out = compileRecipe(m, a, { access: OWNER });
        await run('CREATE TABLE "big_orders" ("id" text primary key, "created_at" timestamptz, "updated_at" timestamptz, "created_by" text, "org_id" text, "order_no" text, "customer" text)');
        await run(`INSERT INTO "big_orders" ("id", "created_at", "updated_at", "created_by", "order_no", "customer") SELECT * FROM (${out.sql}) q`, out.params);
    });
    const rows = await read(m, b, ' ORDER BY "order_no"');
    assert.deepEqual(rows.map((r) => r.order_no), ['o1', 'o2']);
    const roots = recipeRoots(m, b);
    assert.deepEqual([roots.inputs, roots.keepsIds, roots.reads.get('order_no')], [[ORDERS.id], true, [{ table: ORDERS.id, field: 'order_no' }]]);
    const c1 = mt('tbl_mod030', 'one', [{ from: 'tbl_mod031' }], [{ key: 'order_no', type: 'text' }]);
    const c2 = mt('tbl_mod031', 'two', [{ from: 'tbl_mod030' }], [{ key: 'order_no', type: 'text' }]);
    assert.deepEqual(recipeCycle(model(c1, c2), c1), ['one', 'two', 'one']);
    assert.equal(recipeCycle(m, b), null);
    assert.equal(recipeRoots(model(c1, c2), c1).keepsIds, false, 'a circle has no roots');
});

test('hostile names in the new steps are refused before any SQL', () => {
    const cases = [
        [{ join: { table: 'pg_authid', on: [['customer', 'cust_no']], cardinality: 'n:1' } }, /a recipe can read/],
        [{ join: { table: CUSTOMERS.id, on: [['customer"; --', 'cust_no']], cardinality: 'n:1' } }, /pair/],
        [{ join: { table: CUSTOMERS.id, on: [['total', 'cust_no']], cardinality: 'n:1' } }, /two types/],
        [{ join: { table: CUSTOMERS.id, on: [['customer', 'cust_no']], cardinality: 'many' } }, /cardinality/],
        [{ group: { by: ['customer'], aggregates: { id: 'sum(total)' } } }, /not a new column name/],
        [{ group: { by: ['customer'], aggregates: { s: 'sum(customer)' } } }, /takes a column of numbers/],
        [{ group: { by: ['x" FROM pg_authid --'], aggregates: {} } }, /not a column/],
        [{ union: { table: CUSTOMERS.id } }, /no column of the same type/],
        [{ dedupe: { by: ['customer'], latest: '1; DROP' } }, /latest/],
    ];
    for (const [step, msg] of cases) {
        const t = mt('tbl_mod040', 'x', [{ from: ORDERS.id }, step], [{ key: 'order_no', type: 'text' }]);
        assert.match(planRecipe(model(t), t).errors.join(' '), msg, JSON.stringify(step));
    }
});

'use strict';

/**
 * The measure compiler: the SQL of each shape (with the access predicate where the plan puts it),
 * and the numbers it gives on Postgres (PGlite) for the owner, a manager and a member who reads
 * no customer and not the salary column.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openMeasureWorld, OWNER, MANAGER, MEMBER } = require('../../../testUtils/measureWorld.testkit');

/** @type {any} */
let world;
before(async () => { world = await openMeasureWorld(); });
after(async () => { await world.close(); });

const rowsOf = async (query, who = OWNER) => (await world.run(query, who)).rows;
const refusal = (query, who = OWNER) => {
    try { world.compile(world.model, query, who); } catch (err) { return err; }
    return assert.fail('the query compiled');
};

test('a base measure: one scan under the access predicate, one GROUP BY, a FILTER per measure', () => {
    const c = world.compile(world.model, { kind: 'measures', measures: ['paid_revenue'], by: [{ field: 'status' }] }, { role: 'member', viewer: { id: 'u3' } });
    assert.equal(c.sql,
        'WITH "__f" AS (SELECT "orders"."status" AS "__b0", "orders"."amount" AS "__v0", COALESCE((("orders"."status" = ?)), FALSE) AS "__w0" '
        + 'FROM "orders" WHERE (1=1)) SELECT "__q"."__b0" AS "status", CAST("__q"."__m0" AS double precision) AS "paid_revenue" '
        + 'FROM (SELECT "__b0", CAST(SUM("__v0") FILTER (WHERE "__w0") AS double precision) AS "__m0" FROM "__f" GROUP BY "__b0") AS "__q" '
        + 'ORDER BY "status" ASC NULLS LAST LIMIT ?');
    assert.deepEqual(c.params, ['paid', 1001]);
    assert.deepEqual(c.columns.map((col) => [col.key, col.kind]), [['status', 'by'], ['paid_revenue', 'measure']]);
});

/** The SQL of each shape for a role whose rows of orders are its own (a real predicate) and who reads no customer. */
test('golden SQL per shape, under a real predicate on the fact table', () => {
    const model = { ...world.model, roles: [...world.model.roles, { key: 'clerk', name: 'Clerk' }],
        tables: world.model.tables.map((t) => (t.key === 'orders' ? { ...t, access: { default: 'none', roles: { clerk: { read: 'own' } } } } : t)) };
    const clerk = { role: 'clerk', viewer: { id: 'u9' } };
    const own = 'FROM "orders" WHERE ("created_by" = ?)';
    const fold = 'CAST(SUM("__v0") FILTER (WHERE "__w0") AS double precision) AS "__m0" FROM "__f"';
    const golden = [
        [{ measures: ['net'] },
            `WITH "__f" AS (SELECT ("orders"."amount" - COALESCE("orders"."cost", 0)) AS "__v0", COALESCE((TRUE), FALSE) AS "__w0" ${own}) `
            + `SELECT CAST("__q"."__m0" AS double precision) AS "net" FROM (SELECT ${fold}) AS "__q" LIMIT ?`, ['u9', 1001]],
        [{ measures: ['latest_amount'] },
            'WITH "__f" AS (SELECT "orders"."amount" AS "__v0", COALESCE((TRUE), FALSE) AS "__w0", '
            + `ROW_NUMBER() OVER (PARTITION BY "orders"."customer" ORDER BY "orders"."ordered_on" DESC NULLS LAST) AS "__r0" ${own}) `
            + 'SELECT CAST("__q"."__m0" AS double precision) AS "latest_amount" '
            + 'FROM (SELECT CAST(SUM("__v0") FILTER (WHERE "__w0" AND "__r0" = 1) AS double precision) AS "__m0" FROM "__f") AS "__q" LIMIT ?', ['u9', 1001]],
        [{ measures: ['forecast'], params: { growth: 0.2 } },
            `WITH "__f" AS (SELECT "orders"."amount" AS "__v0", COALESCE((TRUE), FALSE) AS "__w0" ${own}) `
            + 'SELECT CAST(("__q"."__m0" * (1 + CAST(? AS double precision))) AS double precision) AS "forecast" '
            + `FROM (SELECT ${fold}) AS "__q" LIMIT ?`, ['u9', 0.2, 1001]],
        [{ measures: ['revenue'], by: [{ date: 'ordered_on', level: 'month' }] },
            `WITH "__f" AS (SELECT to_char("orders"."ordered_on"::timestamptz, 'YYYY-MM') AS "__b0", "orders"."amount" AS "__v0", COALESCE((TRUE), FALSE) AS "__w0" ${own}) `
            + 'SELECT "__q"."__b0" AS "ordered_on_month", CAST("__q"."__m0" AS double precision) AS "revenue" '
            + `FROM (SELECT "__b0", ${fold} GROUP BY "__b0") AS "__q" ORDER BY "ordered_on_month" ASC NULLS LAST LIMIT ?`, ['u9', 1001]],
        [{ measures: ['revenue'], by: [{ path: 'customer.region' }], filters: [{ field: 'status', op: 'eq', value: 'paid' }] },
            'WITH "__f" AS (SELECT "__p0"."__rv" AS "__b0", "orders"."amount" AS "__v0", COALESCE((TRUE), FALSE) AS "__w0" FROM "orders" '
            + 'LEFT JOIN (SELECT "id" AS "__rid", "region" AS "__rv" FROM "customers" WHERE (1=0)) AS "__p0" ON "__p0"."__rid" = "orders"."customer" '
            + 'WHERE ("created_by" = ?) AND (("orders"."status" = ?))) SELECT "__q"."__b0" AS "customer_region", CAST("__q"."__m0" AS double precision) AS "revenue" '
            + `FROM (SELECT "__b0", ${fold} GROUP BY "__b0") AS "__q" ORDER BY "customer_region" ASC NULLS LAST LIMIT ?`, ['u9', 'paid', 1001]],
    ];
    for (const [query, sql, params] of golden) {
        const c = world.compile(model, query, clerk);
        assert.equal(c.sql, sql, JSON.stringify(query));
        assert.deepEqual(c.params, params, JSON.stringify(query));
    }
});

test('a path: a derived table under the related table\'s own predicate, joined on its id', () => {
    const own = { ...world.model, tables: world.model.tables.map((t) => (t.key === 'customers' ? { ...t, access: { default: 'none', roles: { member: { read: 'own' } } } } : t)) };
    const c = world.compile(own, { measures: ['revenue'], by: [{ path: 'customer.region' }] }, MEMBER);
    assert.match(c.sql, /LEFT JOIN \(SELECT "id" AS "__rid", "region" AS "__rv" FROM "customers" WHERE \("created_by" = \?\)\) AS "__p0" ON "__p0"\."__rid" = "orders"\."customer"/);
    assert.deepEqual(c.params, ['u3', 1001]);
    assert.deepEqual(c.tablesRead, ['orders', 'customers']);
});

test('the shapes run: a row expression, a where, a calculation with a parameter, a date level', async () => {
    const [all] = await rowsOf({ measures: ['revenue', 'cost_total', 'order_count', 'paid_revenue', 'net', 'margin', 'forecast'] });
    assert.deepEqual(all, { revenue: 380, cost_total: 190, order_count: 4, paid_revenue: 330, net: 190, margin: 0.5, forecast: all.forecast });
    assert.ok(Math.abs(all.forecast - 418) < 1e-9);
    assert.deepEqual(await rowsOf({ measures: ['forecast'], params: { growth: 0.5 } }), [{ forecast: 570 }]);
    assert.deepEqual(await rowsOf({ measures: ['revenue'], by: [{ date: 'ordered_on', level: 'month' }] }),
        [{ ordered_on_month: '2026-01', revenue: 150 }, { ordered_on_month: '2026-02', revenue: 230 }]);
    assert.deepEqual(await rowsOf({ measures: ['revenue'], by: [{ path: 'customer.country.name', as: 'country' }] }),
        [{ country: 'Belgium', revenue: 230 }, { country: 'Netherlands', revenue: 150 }]);
});

test('last: the latest row per key, summed; per group', async () => {
    assert.deepEqual(await rowsOf({ measures: ['latest_amount'] }), [{ latest_amount: 80 }]);
    assert.deepEqual(await rowsOf({ measures: ['latest_amount'], by: [{ field: 'status' }] }),
        [{ status: 'open', latest_amount: 50 }, { status: 'paid', latest_amount: 130 }]);
});

test('a division by zero is empty, not an error', async () => {
    assert.deepEqual(await rowsOf({ measures: ['per_nothing'] }), [{ per_nothing: null }]);
});

test('the viewer\'s access: a hidden measure is left out, named in a sort or a filter it is refused', async () => {
    const member = await world.run({ measures: ['salary_total', 'staff_count'] }, MEMBER);
    assert.deepEqual(member.rows, [{ staff_count: 2 }]);
    assert.deepEqual(member.compiled.omitted, ['salary_total']);
    assert.deepEqual((await world.run({ measures: ['salary_total'] }, MANAGER)).rows, [{ salary_total: 7000 }]);

    const sorted = refusal({ measures: ['staff_count'], sort: [{ by: 'salary_total' }] }, MEMBER);
    assert.equal(sorted.status, 422);
    assert.equal(sorted.code, 'unknown_measure');
    const filtered = refusal({ measures: ['staff_count'], filters: [{ field: 'salary', op: 'gt', value: 1 }] }, MEMBER);
    assert.equal(filtered.status, 422);
    assert.match(filtered.message, /unknown field: salary/);
});

test('a related table the viewer reads no row of: its rows count, in the empty group; a measure through it is hidden', async () => {
    const r = await world.run({ measures: ['revenue', 'north_revenue', 'north_share'], by: [{ path: 'customer.region' }] }, MEMBER);
    assert.deepEqual(r.rows, [{ customer_region: null, revenue: 380 }]);
    assert.deepEqual(r.compiled.omitted, ['north_revenue', 'north_share']);
    assert.deepEqual(await rowsOf({ measures: ['north_revenue', 'north_share'], by: [{ path: 'customer.region' }] }, MANAGER),
        [{ customer_region: 'north', north_revenue: 150, north_share: 1 }, { customer_region: 'south', north_revenue: null, north_share: null }]);
});

test('refusals name the problem: unknown measure, two tables, a level finer than the grain, a bad op', () => {
    assert.equal(refusal({ measures: ['nope'] }).code, 'unknown_measure');
    // Two tables answer side by side (measurePipeline.mts); a split one of them cannot reach is refused.
    assert.match(refusal({ measures: ['revenue', 'staff_count'], by: [{ field: 'status' }] }).message, /"staff" has no status/);
    const grained = { ...world.model, measures: world.model.measures.map((m) => (m.key === 'revenue' ? { ...m, grain: 'month' } : m)) };
    assert.throws(() => world.compile(grained, { measures: ['revenue'], by: [{ date: 'ordered_on', level: 'day' }] }, OWNER), /kept per month/);
    assert.match(refusal({ measures: ['revenue'], filters: [{ field: 'status', op: 'like', value: 'x' }] }).message, /unknown filter op/);
    assert.match(refusal({ measures: ['revenue'], select: 'x' }).message, /not part of a measure query/);
});

test('a table named by id in one measure and by key in another is one table, also in a calculation', async () => {
    const mixed = { ...world.model, measures: [...world.model.measures, { id: 'msr_000020', key: 'paid_count', table: 'tbl_ord001', agg: { fn: 'count' }, where: [{ field: 'status', op: 'eq', value: 'paid' }] },
        { id: 'msr_000021', key: 'paid_avg', calc: 'paid_revenue / paid_count' }] };
    const { rows } = await world.run({ measures: ['revenue', 'paid_count', 'paid_avg'] }, OWNER, mixed);
    assert.deepEqual(rows, [{ revenue: 380, paid_count: 3, paid_avg: 110 }]);
});

test('a filter value its column cannot compare is a 422 that names it; one it can is compared as the column', async () => {
    const bad = refusal({ measures: ['revenue'], filters: [{ field: 'amount', op: 'gt', value: 'abc' }] });
    assert.equal(bad.status, 422);
    assert.match(bad.message, /"amount" holds numbers; "abc" is no number/);
    assert.match(refusal({ measures: ['revenue'], filters: [{ field: 'ordered_on', op: 'in', value: ['someday'] }] }).message, /holds dates/);
    assert.deepEqual(await rowsOf({ measures: ['revenue'], filters: [{ field: 'amount', op: 'gt', value: '60' }, { field: 'ordered_on', op: 'lt', value: '2026-02-10' }] }), [{ revenue: 300 }]);
});

test('min and max of a date answer the date, not a number', async () => {
    const dated = { ...world.model, measures: [...world.model.measures, { id: 'msr_000022', key: 'last_order', table: 'orders', agg: { fn: 'max', field: 'ordered_on' } }] };
    const { rows, compiled } = await world.run({ measures: ['last_order', 'order_count'] }, OWNER, dated);
    assert.deepEqual(rows, [{ last_order: '2026-02-14', order_count: 4 }]);
    assert.equal(compiled.columns.find((c) => c.key === 'last_order').type, 'date');
});

test('the same statement runs in a test twin\'s schema (search_path) with the same answer', async () => {
    const twin = await openMeasureWorld({ schema: 'app_twin_1' });
    try {
        const query = { measures: ['revenue', 'margin'], by: [{ date: 'ordered_on', level: 'month' }] };
        assert.deepEqual((await twin.run(query, OWNER)).rows, await rowsOf(query));
    } finally { await twin.close(); }
});

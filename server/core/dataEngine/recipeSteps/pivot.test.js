/**
 * Values turned into columns (`pivot`, pivot.mts) on real Postgres (PGlite): one row per `by` value
 * with a column per listed value, worked out with sum, count, min, max or first; a value the step does
 * not list is left out; the SQL is one statement with a FILTER per new column, every name quoted and
 * every value bound; hostile names and values are refused before any SQL; the lineage of a new column
 * reads the value and the column it was split by; a table with the step is refreshed whole.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test core/dataEngine/recipeSteps/pivot.test.js
 */

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const { useWarehouseApp } = require('../../../appStudio/warehouse/warehouseApp.testkit');
const { planRecipe, compileRecipe } = require('../queryCompilerRecipe.mts');
const { incrementalPlan } = require('../recipeIncremental.mts');

/** The raw sales: a region and a quarter as text, a year and an amount as numbers. */
const SALES = {
    id: 'tbl_raw031', key: 'sales_raw', name: 'Sales (raw)', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [['region', 'text'], ['quarter', 'text'], ['year', 'number'], ['amount', 'number']].map(([key, type], i) => ({ id: `fs${i + 1}`, key, type })),
};
const model = (...more) => ({ modelVersion: 2, tables: [SALES, ...more] });
const QUARTERS = [{ value: 'Q1', name: 'q1' }, { value: 'Q2', name: 'q2' }];
const pivot = (over = {}) => ({ pivot: { by: ['region'], column: 'quarter', value: 'amount', fn: 'sum', columns: QUARTERS, ...over } });
const table = (steps, made = ['q1', 'q2'], type = 'number') => ({
    id: 'tbl_mod061', key: 'sales_by_quarter', name: 'Sales by quarter', layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: SALES.id }, ...steps] },
    fields: [{ key: 'region', type: 'text' }, ...made.map((key) => ({ key, type }))],
});
const OWNER = () => ({ where: '1=1', params: [] });

const wh = useWarehouseApp(test, { model: model() });
const read = async (t) => {
    assert.deepEqual(planRecipe(model(t), t).errors, []);
    const out = compileRecipe(model(t), t, { access: OWNER, rowIdKey: () => 'ab'.repeat(32) });
    return wh.transaction(wh.app, async (run) => (await run(`${out.sql} ORDER BY "region"`, out.params)).rows);
};
const num = (v) => (v === null ? null : Number(v));

test('(setup) sales of two regions over three quarters', async () => {
    await wh.open();
    await wh.transaction(wh.app, async (run) => {
        const rows = [['north', 'Q1', 2026, 10], ['north', 'Q1', 2026, 5], ['north', 'Q2', 2026, 20], ['north', 'Q3', 2026, 99], ['south', 'Q2', 2025, 7]];
        for (const [i, r] of rows.entries()) {
            await run('INSERT INTO "sales_raw" (id, created_at, updated_at, _bf_key, _bf_hash, _bf_run, region, quarter, year, amount) VALUES (?, NOW(), NOW(), ?, \'h\', 1, ?, ?, ?, ?)', [`rw_${i}`, `k${i}`, ...r]);
        }
    });
});

test('one row per region with a column per listed quarter; a quarter it does not list is left out', async () => {
    const rows = await read(table([pivot()]));
    assert.deepEqual(rows.map((r) => [r.region, num(r.q1), num(r.q2)]), [['north', 15, 20], ['south', null, 7]]);
    assert.ok(!('q3' in rows[0]), 'Q3 is not listed, so it makes no column');
    assert.ok(rows.every((r) => r.id.startsWith('gr_')), 'a row gets the keyed id of its group');
});

test('count, min, max and first', async () => {
    const pick = async (fn) => (await read(table([pivot({ fn })]))).map((r) => [num(r.q1), num(r.q2)]);
    assert.deepEqual(await pick('count'), [[2, 1], [0, 1]]);
    assert.deepEqual(await pick('min'), [[5, 20], [null, 7]]);
    assert.deepEqual(await pick('max'), [[10, 20], [null, 7]]);
    assert.deepEqual(await pick('first'), [[10, 20], [null, 7]], 'the first value by the row\'s id');
});

test('a number column split into columns: its values are bound as numbers', async () => {
    const t = table([pivot({ column: 'year', columns: [{ value: 2025, name: 'y2025' }, { value: 2026, name: 'y2026' }] })], ['y2025', 'y2026']);
    assert.deepEqual((await read(t)).map((r) => [r.region, num(r.y2025), num(r.y2026)]), [['north', null, 134], ['south', 7, null]]);
});

test('the SQL: one statement, a FILTER per new column, every name quoted and every value bound', () => {
    const hostileValue = "Q1'); DROP TABLE \"sales_raw\"; --";
    const t = table([pivot({ columns: [{ value: hostileValue, name: 'q1' }, { value: 'Q2', name: 'q2' }] })]);
    const out = compileRecipe(model(t), t, { access: OWNER, rowIdKey: () => 'ab'.repeat(32) });
    assert.match(out.sql, /sum\("amount"\) FILTER \(WHERE "quarter" = CAST\(\? AS text\)\) AS "q1"/);
    assert.match(out.sql, /GROUP BY "region"/);
    assert.ok(!out.sql.includes('DROP TABLE'), 'a value never reaches the SQL as text');
    assert.ok(out.params.includes(hostileValue));
});

test('lineage: the new columns read the value and the column they were split by; the rows are new', () => {
    const t = table([pivot()]);
    const plan = planRecipe(model(t), t);
    const q1 = plan.output.find((c) => c.key === 'q1');
    assert.equal(q1.how, 'aggregate');
    assert.deepEqual(q1.reads.map((r) => r.field).sort(), ['amount', 'quarter']);
    assert.equal(plan.output.find((c) => c.key === 'region').how, 'group_key');
    assert.equal(plan.shape.rowPreserving, false);
    const count = planRecipe(model(table([pivot({ fn: 'count' })])), table([pivot({ fn: 'count' })])).output.find((c) => c.key === 'q1');
    assert.equal(count.agg, undefined, 'a count per value is not a plain count: the column says the value');
});

test('hostile names and wrong shapes are refused before any SQL', () => {
    const hostile = 'amount"; DROP TABLE "sales_raw"; --';
    for (const over of [
        { by: [hostile] },
        { column: hostile },
        { value: hostile },
        { columns: [{ value: 'Q1', name: hostile }] },
        { columns: [{ value: 'Q1', name: 'region' }] },
        { columns: [{ value: 'Q1', name: 'id' }] },
        { columns: [{ value: 'Q1', name: 'q1' }, { value: 'Q2', name: 'q1' }] },
        { columns: [{ value: 'Q1', name: 'q1' }, { value: 'Q1', name: 'q2' }] },
        { columns: [{ value: { sql: 'x' }, name: 'q1' }] },
        { columns: [{ value: 'Q1', name: 'q1', extra: 1 }] },
        { columns: [] },
        { column: 'year', columns: [{ value: '2026', name: 'y' }] },
        { fn: 'median' },
        { fn: 'sum', value: 'region', by: ['year'] },
        { value: 'quarter' },
        { by: ['quarter'] },
        { extra: true },
    ]) {
        const t = table([pivot(over)]);
        assert.ok(planRecipe(model(t), t).errors.length > 0, JSON.stringify(over));
    }
});

test('the values a pivot lists are capped by STUDIO_QUERY_PIVOT_MAX_COLUMNS', () => {
    const before = process.env.STUDIO_QUERY_PIVOT_MAX_COLUMNS;
    process.env.STUDIO_QUERY_PIVOT_MAX_COLUMNS = '1';
    try {
        const t = table([pivot()]);
        assert.match(planRecipe(model(t), t).errors.join(' '), /1 to 1 values/);
    } finally {
        if (before === undefined) delete process.env.STUDIO_QUERY_PIVOT_MAX_COLUMNS; else process.env.STUDIO_QUERY_PIVOT_MAX_COLUMNS = before;
    }
});

test('a recipe with a pivot is refreshed whole', () => {
    const t = table([pivot()]);
    assert.deepEqual(incrementalPlan(model(t), t), { ok: false, reason: 'unknown_step', step: 1 });
});

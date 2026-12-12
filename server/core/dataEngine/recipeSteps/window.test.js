/**
 * Steps over rows (`window`, window.mts) on real Postgres (PGlite): a running total, a rank, the
 * previous value and a share of the total, per partition and in an order, each one window function
 * in the recipe's one statement; hostile names are refused before any SQL; a model table with such a
 * step (or a picture in time) is refreshed whole, never in parts (recipeIncremental.mts).
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test core/dataEngine/recipeSteps/window.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { planRecipe, compileRecipe } = require('../queryCompilerRecipe.mts');
const { incrementalPlan } = require('../recipeIncremental.mts');
const { useWarehouseApp } = require('../../../appStudio/warehouse/warehouseApp.testkit');

const SALES = {
    id: 'tbl_raw030', key: 'sales_raw', name: 'Sales (raw)', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [
        { id: 'fs1', key: 'customer', type: 'text' }, { id: 'fs2', key: 'region', type: 'text' },
        { id: 'fs3', key: 'day', type: 'date' }, { id: 'fs4', key: 'amount', type: 'number' },
    ],
};
const model = (...more) => ({ modelVersion: 2, tables: [SALES, ...more] });
const table = (steps, extra = []) => ({
    id: 'tbl_mod060', key: 'sales', name: 'Sales', layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: SALES.id }, ...steps] },
    fields: [['customer', 'text'], ['region', 'text'], ['day', 'date'], ['amount', 'number'], ...extra].map(([key, type]) => ({ key, type })),
});
const OWNER = () => ({ where: '1=1', params: [] });

const wh = useWarehouseApp(test, { model: model() });
const read = async (t) => {
    assert.deepEqual(planRecipe(model(t), t).errors, []);
    const out = compileRecipe(model(t), t, { access: OWNER, rowIdKey: () => 'ab'.repeat(32) });
    return wh.transaction(wh.app, async (run) => (await run(`${out.sql} ORDER BY "customer", "day", "id"`, out.params)).rows);
};

test('(setup) sales of two customers in two regions', async () => {
    await wh.open();
    await wh.transaction(wh.app, async (run) => {
        const rows = [
            ['a', 'north', '2026-01-01', 10], ['a', 'north', '2026-01-02', 20], ['a', 'north', '2026-01-03', 30],
            ['b', 'south', '2026-01-01', 5], ['b', 'south', '2026-01-02', 5], ['c', 'south', '2026-01-01', 40],
        ];
        for (const [i, r] of rows.entries()) {
            await run('INSERT INTO "sales_raw" (id, created_at, updated_at, _bf_key, _bf_hash, _bf_run, customer, region, day, amount) VALUES (?, NOW(), NOW(), ?, \'h\', 1, ?, ?, CAST(? AS date), ?)',
                [`rw_${i}`, `k${i}`, ...r]);
        }
    });
});

test('a running total per customer by day: the rows before and the row itself', async () => {
    const rows = await read(table([{ window: { fn: 'running_total', name: 'so_far', column: 'amount', partition: ['customer'], order: [{ column: 'day' }] } }], [['so_far', 'number']]));
    assert.deepEqual(rows.map((r) => [r.customer, Number(r.so_far)]), [['a', 10], ['a', 30], ['a', 60], ['b', 5], ['b', 10], ['c', 40]]);
});

test('a rank within the region, highest amount first: ties share their place', async () => {
    const rows = await read(table([{ window: { fn: 'rank', name: 'place', partition: ['region'], order: [{ column: 'amount', desc: true }] } }], [['place', 'number']]));
    assert.deepEqual(rows.map((r) => [r.customer, Number(r.amount), r.place]), [['a', 10, 3], ['a', 20, 2], ['a', 30, 1], ['b', 5, 2], ['b', 5, 2], ['c', 40, 1]]);
});

test('the previous value per customer by day (empty for the first) and the share of the total', async () => {
    const prev = await read(table([{ window: { fn: 'previous', name: 'before', column: 'amount', partition: ['customer'], order: [{ column: 'day' }] } }], [['before', 'number']]));
    assert.deepEqual(prev.map((r) => (r.before === null ? null : Number(r.before))), [null, 10, 20, null, 5, null]);
    const share = await read(table([{ window: { fn: 'share', name: 'part', column: 'amount', partition: ['customer'] } }], [['part', 'number']]));
    assert.deepEqual(share.map((r) => Math.round(r.part * 1000) / 1000), [0.167, 0.333, 0.5, 0.5, 0.5, 1]);
    const all = await read(table([{ window: { fn: 'share', name: 'part', column: 'amount' } }], [['part', 'number']]));
    assert.equal(Math.round(all.reduce((s, r) => s + r.part, 0) * 1000) / 1000, 1, 'without a partition: a share of everything');
});

test('the SQL: one window function in the recipe\'s statement, every name quoted, ties broken by the id', () => {
    const t = table([{ window: { fn: 'running_total', name: 'so_far', column: 'amount', partition: ['customer'], order: [{ column: 'day', desc: true }] } }], [['so_far', 'number']]);
    const out = compileRecipe(model(t), t, { access: OWNER, rowIdKey: () => 'ab'.repeat(32) });
    assert.match(out.sql, /SUM\("amount"\) OVER \(PARTITION BY "customer" ORDER BY "day" DESC NULLS LAST, "id" ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW\) AS "so_far"/);
    const plan = planRecipe(model(t), t);
    const col = plan.output.find((c) => c.key === 'so_far');
    assert.equal(col.how, 'derived');
    assert.deepEqual(col.reads.map((r) => r.field).sort(), ['amount', 'customer', 'day']);
});

test('hostile names and wrong shapes are refused before any SQL', () => {
    const hostile = 'amount"; DROP TABLE "sales_raw"; --';
    for (const body of [
        { fn: 'running_total', name: 'x', column: hostile, order: [{ column: 'day' }] },
        { fn: 'running_total', name: hostile, column: 'amount', order: [{ column: 'day' }] },
        { fn: 'rank', name: 'x', partition: [hostile], order: [{ column: 'day' }] },
        { fn: 'rank', name: 'x', order: [{ column: hostile }] },
        { fn: 'rank', name: 'x', order: [] },
        { fn: 'rank', name: 'x', column: 'amount', order: [{ column: 'day' }] },
        { fn: 'running_total', name: 'x', column: 'customer', order: [{ column: 'day' }] },
        { fn: 'share', name: 'x', column: 'amount', order: [{ column: 'day' }] },
        { fn: 'previous', name: 'amount', column: 'amount', order: [{ column: 'day' }] },
        { fn: 'median', name: 'x', column: 'amount', order: [{ column: 'day' }] },
        { fn: 'previous', name: 'x', column: 'amount', order: [{ column: 'day', extra: 1 }] },
    ]) {
        const t = table([{ window: body }]);
        assert.ok(planRecipe(model(t), t).errors.length > 0, JSON.stringify(body));
    }
});

test('a recipe with a step over rows, or a picture in time, is refreshed whole', () => {
    const win = table([{ window: { fn: 'rank', name: 'place', order: [{ column: 'amount' }] } }], [['place', 'number']]);
    assert.deepEqual(incrementalPlan(model(win), win), { ok: false, reason: 'unknown_step', step: 1 });
    const pic = { ...table([{ picture: { every: 'month' } }], [['period', 'date'], ['picture_of', 'text']]) };
    assert.deepEqual(incrementalPlan(model(pic), pic), { ok: false, reason: 'unknown_step', step: 1 });
    // The same recipe without the step qualifies: it is the step that makes it whole.
    assert.equal(incrementalPlan(model(table([])), table([])).ok, true);
});

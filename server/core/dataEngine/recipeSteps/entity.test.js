/**
 * The table of things (`entity`, entity.mts) on real Postgres (PGlite): one row per key with the
 * rule for rows that disagree (newest, first, most common), the Unknown row for rows without a key
 * (also when every row has one), ids derived from the key with the table's secret that stay when a
 * description changes, and hostile names and values that never reach the SQL text.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test core/dataEngine/recipeSteps/entity.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { createHmac } = require('node:crypto');
const { planRecipe, compileRecipe } = require('../queryCompilerRecipe.mts');
const { useWarehouseApp } = require('../../../appStudio/warehouse/warehouseApp.testkit');

const LINES = {
    id: 'tbl_raw020', key: 'lines_raw', name: 'Lines (raw)', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [
        { id: 'fl1', key: 'order_no', type: 'text' }, { id: 'fl2', key: 'code', type: 'text' }, { id: 'fl3', key: 'title', type: 'text' },
        { id: 'fl4', key: 'grp', type: 'text' }, { id: 'fl5', key: 'at', type: 'datetime' }, { id: 'fl6', key: 'qty', type: 'number' },
    ],
};
const model = (...more) => ({ modelVersion: 2, tables: [LINES, ...more] });
const things = (entity, steps = []) => ({
    id: 'tbl_mod050', key: 'things', name: 'Things', layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: LINES.id }, ...steps, { entity }] },
    fields: [{ key: 'code', type: 'text' }, ...entity.columns.map((key) => ({ key, type: key === 'qty' ? 'number' : 'text' }))],
});
const OWNER = () => ({ where: '1=1', params: [] });
const KEY = 'cd'.repeat(32);

const wh = useWarehouseApp(test, { model: model() });
const read = async (t, key = KEY) => {
    const out = compileRecipe(model(t), t, { access: OWNER, rowIdKey: () => key });
    return wh.transaction(wh.app, async (run) => (await run(`${out.sql} ORDER BY "code" NULLS LAST`, out.params)).rows);
};
let seq = 0;
const insert = (rows) => wh.transaction(wh.app, async (run) => {
    for (const r of rows) {
        const i = seq++;
        await run('INSERT INTO "lines_raw" (id, created_at, updated_at, _bf_key, _bf_hash, _bf_run, order_no, code, title, grp, at, qty) VALUES (?, ?, NOW(), ?, \'h\', 1, ?, ?, ?, ?, ?, ?)',
            [`rw_${String(i).padStart(4, '0')}`, `2026-01-01T00:00:${String(i).padStart(2, '0')}Z`, `k${i}`, ...r]);
    }
});
const idOf = (values) => `en_${createHmac('sha256', Buffer.from(KEY, 'hex')).update(JSON.stringify(values).replace(/,/g, ', ')).digest('hex').slice(0, 32)}`;

test('(setup) order lines that repeat their product, some without a product code', async () => {
    await wh.open();
    await insert([
        ['o1', 'P1', 'Lamp', 'Light', '2026-01-01T10:00:00Z', 1],
        ['o2', 'P1', 'Lamp v2', 'Light', '2026-02-01T10:00:00Z', 2],
        ['o3', 'P1', 'Lamp', 'Light', '2026-01-15T10:00:00Z', 3],
        ['o4', 'P2', 'Chair', 'Seat', '2026-01-03T10:00:00Z', 4],
        ['o5', '', 'Ghost', 'X', '2026-01-04T10:00:00Z', 5],
        ['o6', null, null, null, '2026-01-05T10:00:00Z', 6],
        ['o7', '   ', 'Blank', 'Y', '2026-01-06T10:00:00Z', 7],
    ]);
});

test('newest: one row per code, the newest line decides; the rows without a code are one Unknown row with its text', async () => {
    const t = things({ key: ['code'], columns: ['title', 'grp'], rule: 'newest', order: 'at', unknown: 'Unknown product' });
    assert.deepEqual(planRecipe(model(t), t).errors, []);
    const rows = await read(t);
    assert.deepEqual(rows.map((r) => [r.code, r.title, r.grp]), [['P1', 'Lamp v2', 'Light'], ['P2', 'Chair', 'Seat'], [null, 'Unknown product', 'Unknown product']]);
    assert.deepEqual(rows.map((r) => r.id), [idOf(['P1']), idOf(['P2']), idOf([null])], 'the id is the keyed digest of the key alone');
    const plan = planRecipe(model(t), t);
    assert.equal(plan.shape.rowPreserving, false);
    assert.deepEqual(plan.output.map((c) => c.how), ['group_key', 'pass', 'pass']);
    assert.deepEqual(plan.shape.rowReads.map((r) => r.field).sort(), ['at', 'code']);
});

test('first and most common: other rules give other winners, the same ids', async () => {
    const first = await read(things({ key: ['code'], columns: ['title'], rule: 'first', order: 'at' }));
    assert.deepEqual(first.map((r) => [r.code, r.title]), [['P1', 'Lamp'], ['P2', 'Chair'], [null, null]]);
    const loaded = await read(things({ key: ['code'], columns: ['title'], rule: 'first' }));
    assert.deepEqual(loaded.map((r) => r.title), ['Lamp', 'Chair', null], 'without an order: the first loaded row');
    const common = await read(things({ key: ['code'], columns: ['title', 'qty'], rule: 'common' }));
    assert.deepEqual(common.map((r) => [r.code, r.title]), [['P1', 'Lamp'], ['P2', 'Chair'], [null, null]]);
    assert.deepEqual(common.map((r) => r.id), first.map((r) => r.id));
});

test('the Unknown row is there also when every row has a key; the ids stay when a description changes at the source', async () => {
    const t = things({ key: ['code'], columns: ['title'], rule: 'newest', order: 'at' }, [{ filter: { filters: [{ field: 'code', op: 'isNotNull' }] } }]);
    const before = await read(t);
    assert.equal(before.at(-1).code, null, 'the fixed Unknown row');
    assert.equal(before.at(-1).id, idOf([null]));
    await wh.transaction(wh.app, (run) => run('UPDATE "lines_raw" SET "title" = \'Lamp v3\' WHERE "order_no" = \'o2\''));
    const after = await read(t);
    assert.equal(after[0].title, 'Lamp v3');
    assert.deepEqual(after.map((r) => r.id), before.map((r) => r.id), 'the same thing keeps its id');
    const other = await read(t, 'ef'.repeat(32));
    assert.ok(other.every((r, i) => r.id !== before[i].id), 'another table (another secret) gives other ids');
});

test('hostile names are refused before any SQL; the Unknown text is a bound value', () => {
    const hostile = 'code"; DROP TABLE "lines_raw"; --';
    for (const entity of [
        { key: [hostile], columns: [], rule: 'common' },
        { key: ['code'], columns: [hostile], rule: 'common' },
        { key: ['code'], columns: [], rule: 'newest', order: hostile },
        { key: ['code'], columns: [], rule: 'newest' },
        { key: ['code'], columns: ['code'], rule: 'common' },
        { key: ['code'], columns: [], rule: 'sometimes' },
        { key: ['code'], columns: [], rule: 'common', extra: 1 },
    ]) {
        const t = { ...things({ ...entity, columns: [] }), recipe: { steps: [{ from: LINES.id }, { entity }] } };
        assert.ok(planRecipe(model(t), t).errors.length > 0, JSON.stringify(entity));
    }
    const label = "x'); DROP TABLE \"lines_raw\"; --";
    const t = things({ key: ['code'], columns: ['title'], rule: 'common', unknown: label });
    const out = compileRecipe(model(t), t, { access: OWNER, rowIdKey: () => KEY });
    assert.ok(!out.sql.includes('DROP TABLE'), 'the text never reaches the statement');
    assert.ok(out.params.includes(label));
    assert.throws(() => compileRecipe(model(t), t, { access: OWNER }), /rowIdKey/, 'never without the table\'s secret');
});

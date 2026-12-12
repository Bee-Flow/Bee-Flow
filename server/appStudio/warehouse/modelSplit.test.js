/**
 * What one row of a model table is, and "Split into its own table" (modelSplit.mts, the routes in
 * routes/studioWarehouseSplit.mts), with the rows on the real Postgres app engine (PGlite): the grain
 * check holds a refresh whose rows repeat it, the preview counts what a split makes (repeats, keys
 * whose rows disagree, rows without a key) and names no key of a personal column, the split is one
 * save that a refresh fills, and the ids of the things stay through refreshes and a changed
 * description. Anyone but the owner gets the app's 404.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/modelSplit.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const h = require('../../testUtils/routeHarness');
const { useWarehouseApp, modelWorld } = require('./warehouseApp.testkit');
const { warehouseRouter } = require('../../routes/studioWarehouse.mts');
const { warehouseSplitRouter } = require('../../routes/studioWarehouseSplit.mts');
const { rejectHeld } = require('./refreshRun.mts');
const { splitPreviewSql } = require('./modelSplit.mts');
const { checksErrors } = require('./modelChecks.mts');

const OWNER = { id: 'owner-wh', organizationId: 'org-wh', role: 'user' };
const OTHER = { id: 'someone-else', organizationId: 'org-wh', role: 'user' };
const ACCESS = { default: 'role', roles: {}, rowFilters: {} };
const RAW_LINES = {
    id: 'tbl_raw030', key: 'lines_raw', name: 'Lines (raw)', layer: 'raw', subjectFields: ['buyer'], access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [
        { id: 'fld_aaa1', key: 'order_no', type: 'text' }, { id: 'fld_aaa2', key: 'code', type: 'text' }, { id: 'fld_aaa3', key: 'title', type: 'text' },
        { id: 'fld_aaa4', key: 'grp', type: 'text' }, { id: 'fld_aaa5', key: 'buyer', type: 'text' }, { id: 'fld_aaa6', key: 'at', type: 'datetime' },
    ],
};
const LINES = {
    id: 'tbl_mod060', key: 'lines', name: 'Lines', layer: 'model', access: ACCESS,
    recipe: { steps: [{ from: RAW_LINES.id }], refresh: 'after_upstream' },
    fields: RAW_LINES.fields.map((f) => ({ ...f, id: f.id.replace('fld_aaa', 'fld_bbb') })),
};
const MODEL = { modelVersion: 2, tables: [RAW_LINES, LINES], connectors: [] };
const wh = useWarehouseApp(test, { model: MODEL });
const { world, modelDeps, refreshDeps, refresh, tableOf } = modelWorld(wh, 'r');

let api;
const call = (method, tail, body, user = OWNER) => api.call(method, `/api/studio-apps/${wh.app.id}/warehouse/${tail}`, { body, user });

test('(setup) order lines that repeat their product, a few without a product code, and the routes', async () => {
    await wh.open();
    world.model = structuredClone(MODEL);
    await wh.transaction(wh.app, async (run) => {
        const rows = [
            ['o1', 'P1', 'Lamp', 'Light', 'a@example.test', '2026-01-01T10:00:00Z'],
            ['o2', 'P1', 'Lamp v2', 'Light', 'a@example.test', '2026-02-01T10:00:00Z'],
            ['o3', 'P1', 'Lamp', 'Light', 'b@example.test', '2026-01-15T10:00:00Z'],
            ['o4', 'P2', 'Chair', 'Seat', 'c@example.test', '2026-01-03T10:00:00Z'],
            ['o5', 'P3', 'Desk', 'Table', 'a@example.test', '2026-01-03T10:00:00Z'],
            ['o6', 'P3', 'Desk', 'Office', 'b@example.test', '2026-01-04T10:00:00Z'],
            ['o7', '', 'Ghost', 'X', 'd@example.test', '2026-01-04T10:00:00Z'],
            ['o8', null, null, null, 'e@example.test', '2026-01-05T10:00:00Z'],
        ];
        for (const [i, r] of rows.entries()) {
            await run('INSERT INTO "lines_raw" (id, created_at, updated_at, _bf_key, _bf_hash, _bf_run, order_no, code, title, grp, buyer, at) VALUES (?, NOW(), NOW(), ?, \'h\', 1, ?, ?, ?, ?, ?, ?)', [`rw_${i}`, `k${i}`, ...r]);
        }
    });
    const deps = { getApp: async (id) => (id === wh.app.id ? wh.app : null), service: require('./warehouseService.mts'), modelDeps };
    const router = require('express').Router().use(warehouseRouter({ gates: [], deps }), warehouseSplitRouter({ gates: [], deps }));
    api = h.serve('/api/studio-apps', router, { user: OWNER });
    assert.equal((await refresh(LINES.id)).status, 'done');
});
test.after(() => (api ? api.close() : undefined));

test('what one row is: shown on the table, checked against the live rows, and a refresh whose rows repeat it is held', async () => {
    const byOrder = await call('POST', `models/${LINES.id}/grain`, { fields: ['order_no'], label: 'an order line' });
    assert.equal(byOrder.status, 200, JSON.stringify(byOrder.body));
    assert.deepEqual([byOrder.body.grain, byOrder.body.repeats], [{ fields: ['order_no'], label: 'an order line', severity: 'block' }, 0]);
    assert.deepEqual((await call('GET', 'models')).body.tables.find((t) => t.id === LINES.id).grain.fields, ['order_no']);
    assert.equal((await refresh(LINES.id)).status, 'done');

    const byCode = await call('POST', `models/${LINES.id}/grain`, { fields: ['code'] });
    assert.equal(byCode.body.repeats, 5, 'P1 three times and P3 twice repeat it');
    const held = await refresh(LINES.id);
    assert.deepEqual([held.status, held.errorCode], ['failed', 'check_held']);
    assert.match(held.error, /one row per its grain \(check 1\): 5 row\(s\)/);
    assert.doesNotMatch(held.error, /P1|Lamp/, 'counts, never a value');

    assert.equal((await call('POST', `models/${LINES.id}/grain`, { fields: ['nope'] })).status, 422);
    const cleared = await call('POST', `models/${LINES.id}/grain`, { fields: [] });
    assert.deepEqual([cleared.body.grain, tableOf(LINES.id).checks], [null, undefined]);
    assert.equal(await rejectHeld(wh.app, LINES.id, refreshDeps()), true);
    const twice = checksErrors(world.model, { ...tableOf(LINES.id), checks: [{ kind: 'grain', fields: ['code'], severity: 'block' }, { kind: 'grain', fields: ['order_no'], severity: 'warn' }] }, 't');
    assert.match(twice.join(' '), /twice what one row is/);
});

test('the preview counts the new rows, the repeats that collapse, the keys whose rows disagree and the rows without a key', async () => {
    const p = await call('POST', `models/${LINES.id}/split/preview`, { key: ['code'], columns: ['title', 'grp'], rule: 'newest', order: 'at' });
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.deepEqual(p.body.errors, []);
    assert.deepEqual([p.body.rows, p.body.newRows, p.body.collapsed, p.body.unknownRows, p.body.disagree], [8, 4, 3, 2, 2]);
    assert.deepEqual(p.body.columns, [{ key: 'title', disagree: 1 }, { key: 'grp', disagree: 1 }]);
    assert.deepEqual([p.body.examples, p.body.examplesHidden, p.body.rule, p.body.capped], [[['P1'], ['P3']], false, 'newest', false]);

    // A key of a personal column: the counts, and no key named.
    const personal = await call('POST', `models/${LINES.id}/split/preview`, { key: ['buyer'], columns: ['code'], rule: 'common' });
    assert.equal(personal.status, 200, JSON.stringify(personal.body));
    assert.deepEqual([personal.body.newRows, personal.body.disagree, personal.body.examples, personal.body.examplesHidden], [6, 2, null, true]);
    assert.doesNotMatch(JSON.stringify(personal.body), /example\.test/);

    const wrong = await call('POST', `models/${LINES.id}/split/preview`, { key: ['code'], columns: ['title'], rule: 'newest' });
    assert.match(wrong.body.errors.join(' '), /order/);
    assert.equal((await call('POST', 'models/tbl_nope/split/preview', { key: ['code'], columns: [], rule: 'common' })).status, 404);
});

test('the counting statement binds every value and quotes every name, also a hostile one', () => {
    const hostile = 'x"; DROP TABLE "lines_raw"; --';
    const q = splitPreviewSql({ sql: 'SELECT 1', params: ['v'] }, { key: [hostile], columns: [hostile], rule: 'common' }, () => 'text', { cap: 10, examples: true });
    assert.ok(q.sql.includes('"x""; DROP TABLE ""lines_raw""; --"'), 'quoted with its quotes doubled');
    assert.ok(!q.sql.includes('x"; DROP'));
    assert.deepEqual(q.params, ['v']);
});

test('split: a table of products in one save, the original without the moved columns; refreshes keep each product\'s id', async () => {
    const made = await call('POST', `models/${LINES.id}/split`, { name: 'Products', key: ['code'], columns: ['title', 'grp'], rule: 'newest', order: 'at', unknown: 'Unknown product', dropColumns: true });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const products = tableOf(made.body.tableId);
    assert.deepEqual(products.recipe.steps, [{ from: RAW_LINES.id }, { entity: { key: ['code'], columns: ['title', 'grp'], rule: 'newest', order: 'at', unknown: 'Unknown product' } }]);
    assert.deepEqual([products.keys, products.checks, products.access], [[['code']], [{ kind: 'grain', fields: ['code'], severity: 'block' }], ACCESS]);
    assert.deepEqual(products.fields.map((f) => f.key), ['code', 'title', 'grp']);
    const lines = tableOf(LINES.id);
    assert.deepEqual(lines.fields.map((f) => f.key), ['order_no', 'code', 'buyer', 'at'], 'the original keeps the product code');
    assert.deepEqual(lines.recipe.steps.at(-1), { keep: ['order_no', 'code', 'buyer', 'at'] });
    assert.deepEqual(world.queued.slice(-2).map((j) => [j.tableId, j.trigger]), [[products.id, 'created'], [LINES.id, 'recipe']]);
    assert.deepEqual(world.audits.slice(-2).map((a) => a.event), ['studio_wh_model_created', 'studio_wh_model_recipe']);

    const rowsOf = () => wh.query('SELECT id, code, title, grp FROM "products" ORDER BY code NULLS LAST');
    assert.equal((await refresh(products.id)).status, 'done');
    const first = await rowsOf();
    assert.deepEqual(first.map((r) => [r.code, r.title, r.grp]), [['P1', 'Lamp v2', 'Light'], ['P2', 'Chair', 'Seat'], ['P3', 'Desk', 'Office'], [null, 'Unknown product', 'Unknown product']]);
    assert.ok(first.every((r) => r.id.startsWith('en_')));
    assert.equal((await refresh(products.id)).status, 'done');
    assert.deepEqual((await rowsOf()).map((r) => r.id), first.map((r) => r.id), 'the same ids after a second refresh and swap');
    await wh.transaction(wh.app, (run) => run('UPDATE "lines_raw" SET "title" = \'Lamp v3\' WHERE "order_no" = \'o2\''));
    assert.equal((await refresh(products.id)).status, 'done');
    const changed = await rowsOf();
    assert.equal(changed[0].title, 'Lamp v3');
    assert.deepEqual(changed.map((r) => r.id), first.map((r) => r.id), 'a changed description keeps the id');
    assert.equal((await refresh(LINES.id)).status, 'done', 'the original refreshes without the moved columns');
    assert.equal(Number((await wh.query('SELECT count(*) AS n FROM "lines"'))[0].n), 8, 'no line is lost');
});

test('anyone but the owner gets the app\'s 404, and nothing is made', async () => {
    const before = world.model.tables.length;
    for (const [tail, body] of [
        [`models/${LINES.id}/grain`, { fields: ['order_no'] }],
        [`models/${LINES.id}/split/preview`, { key: ['code'], columns: [], rule: 'common' }],
        [`models/${LINES.id}/split`, { name: 'Mine', key: ['code'], columns: [], rule: 'common' }],
    ]) assert.equal((await call('POST', tail, body, OTHER)).status, 404, tail);
    assert.equal(world.model.tables.length, before);
});

test('a customer number is a key whose examples a preview shows; an e-mail column is not', () => {
    const { personalColumnsOf } = require('./personalKeys.mts');
    const raw = { layer: 'raw', fields: [{ key: 'customer_no', type: 'text' }, { key: 'klant_nr', type: 'text' }, { key: 'email', type: 'text' }] };
    assert.deepEqual(personalColumnsOf(raw), { email: 'email' });
});

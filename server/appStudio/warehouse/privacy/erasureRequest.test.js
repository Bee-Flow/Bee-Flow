/**
 * An erasure request (erasureRequest.mts) on the real Postgres app engine (PGlite): a raw table, a
 * model table whose rows are its rows (it keeps their ids), a model table that groups them, one with
 * the previous e-mail address beside each row (a window), and a picture in time of the copy and of
 * the grouped table, each with a past period.
 *
 *   preview  counts the person's raw rows and what the erase would take of each model table (their
 *            rows, or every row of the grouped and the window one, which the erase empties; a picture
 *            of the grouped table is emptied with its past periods lost), changing nothing
 *   erase    the person leaves the raw table AND every model table at once: the picture of the copy
 *            loses the person's rows of every period and keeps everyone else's; the grouped and the
 *            window table are queued for their refresh, and filled again they no longer hold them
 *   privacy  no audit entry, and no line the log writes, holds the value looked for
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/privacy/erasureRequest.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { useWarehouseApp, RAW, SOURCE, OWNER } = require('../warehouseApp.testkit');
const { runLoadJob } = require('../loadRun.mts');
const { runRefreshJob } = require('../refreshRun.mts');
const { previewErasure, eraseErasure } = require('./erasureRequest.mts');

const LOCKED = { default: 'role', roles: {}, rowFilters: {} };
const COPY = {
    id: 'tbl_cpy001', key: 'contacts_copy', name: 'Contacts copy', layer: 'model', access: LOCKED,
    recipe: { steps: [{ from: RAW.id }] },
    fields: [{ id: 'fld_cp0001', key: 'email', type: 'text' }, { id: 'fld_cp0002', key: 'amount', type: 'number' }],
};
const GROUPED = {
    id: 'tbl_grp001', key: 'per_amount', name: 'Per amount', layer: 'model', access: LOCKED,
    recipe: { steps: [{ from: RAW.id }, { group: { by: ['amount'], aggregates: { n: 'count()' } } }] },
    fields: [{ id: 'fld_gp0001', key: 'amount', type: 'number' }, { id: 'fld_gp0002', key: 'n', type: 'number' }],
};
const field = (id, key, type) => ({ id, key, type });
const picture = (id, key, from, fields) => ({ id, key, name: key, layer: 'model', access: LOCKED, recipe: { steps: [{ from }, { picture: { every: 'month' } }] },
    fields: [...fields, field(`${id}_pe`, 'period', 'date'), field(`${id}_po`, 'picture_of', 'text')] });
const PICTURE = picture('tbl_pic001', 'copy_per_month', COPY.id, COPY.fields);
const GROUPED_PICTURE = picture('tbl_pic002', 'per_amount_per_month', GROUPED.id, GROUPED.fields);
const WINDOWED = {
    id: 'tbl_win001', key: 'contacts_before', name: 'Contacts with the one before', layer: 'model', access: LOCKED,
    recipe: { steps: [{ from: RAW.id }, { window: { fn: 'previous', name: 'before', column: 'email', order: [{ column: 'ext_id' }] } }] },
    fields: [field('fld_wn0001', 'email', 'text'), field('fld_wn0002', 'before', 'text')],
};
const APP_TABLE = { id: 'tbl_app001', key: 'visits', name: 'Visits', subjectFields: ['visitor'], fields: [{ id: 'fld_ap0001', key: 'visitor', name: 'Visitor', type: 'text' }] };
const MODEL = { modelVersion: 2, roles: [{ key: 'staff' }], tables: [RAW, COPY, GROUPED, PICTURE, GROUPED_PICTURE, WINDOWED, APP_TABLE], connectors: [SOURCE] };
const wh = useWarehouseApp(test, { model: MODEL });
// Every amount once, and p3's amount twice: the grouped table has a row of two.
const ROWS = [1, 2, 3, 4].map((n) => ({ ext_id: `k${n}`, email: `p${n}@example.test`, amount: n })).concat([{ ext_id: 'k5', email: 'p5@example.test', amount: 3 }]);
const VALUE = 'P3@Example.test';

const audits = [];
const queued = [];
// The same app where nobody marked `email`: the register shows it as personal by its name alone.
const withRaw = (over) => ({ ...MODEL, tables: MODEL.tables.map((t) => (t.id === RAW.id ? { ...t, subjectFields: [], ...over } : t)) });
const NAMED = withRaw({});
const deps = (model = MODEL) => ({
    getModel: async () => model, transaction: wh.transaction,
    afterErase: async () => {},
    audit: async (event, _target, _user, details) => { audits.push({ event, details }); },
    queue: { enqueue: async (j) => { queued.push(j); return { jobId: `j${queued.length}`, existing: false }; } },
});
const refreshDeps = {
    getApp: async () => wh.app, getModel: async () => MODEL, transaction: (app, fn) => wh.transaction(app, fn),
    setCount: async () => {}, bumpVersion: async () => {}, wait: async () => {},
};
const refresh = async (table, n) => assert.equal((await runRefreshJob({ ...wh.job(`r${n}`), kind: 'refresh', tableId: table.id }, wh.ctx(), refreshDeps)).status, 'done');

test('(setup) loaded and refreshed', async () => {
    await wh.open();
    assert.equal((await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(async () => ({ rows: ROWS, next: null })))).status, 'done');
    await refresh(COPY, 1);
    await refresh(GROUPED, 2);
    assert.equal((await wh.query('SELECT * FROM "per_amount"')).length, 4);
    for (const [t, n] of [[PICTURE, 5], [GROUPED_PICTURE, 6], [WINDOWED, 7]]) await refresh(t, n);
    // A past period of each picture, as an earlier refresh took it.
    for (const t of [PICTURE, GROUPED_PICTURE]) {
        const cols = t.fields.map((f) => `"${f.key}"`).filter((c) => c !== '"period"').join(', ');
        await wh.transaction(wh.app, (run) => run(`INSERT INTO "${t.key}" (id, created_at, updated_at, period, ${cols}) SELECT picture_of || '@2025-01-01', created_at, updated_at, DATE '2025-01-01', ${cols} FROM "${t.key}"`));
    }
    assert.equal((await wh.query('SELECT * FROM "copy_per_month"')).length, 10);
});

test('the preview counts the person\'s rows and what each model table would lose, and changes nothing', async () => {
    const preview = await previewErasure(wh.app, VALUE, OWNER, deps());
    assert.equal(preview.rows, 1);
    const raw = preview.tables.find((t) => t.tableId === RAW.id);
    assert.equal(raw.rows, 1);
    const copy = raw.models.find((m) => m.tableId === COPY.id);
    const grouped = raw.models.find((m) => m.tableId === GROUPED.id);
    assert.deepEqual([copy.rows, copy.emptied], [1, false]);
    assert.deepEqual([grouped.rows, grouped.emptied, grouped.lost], [4, true, false], 'a grouped table is emptied and filled again');
    const model = (t) => raw.models.find((m) => m.tableId === t.id);
    assert.deepEqual([model(PICTURE).rows, model(PICTURE).emptied, model(PICTURE).lost], [2, false, false], 'a picture of the copy loses the person\'s rows of both periods');
    assert.deepEqual([model(GROUPED_PICTURE).rows, model(GROUPED_PICTURE).emptied, model(GROUPED_PICTURE).lost], [8, true, true], 'a picture of the grouped table is emptied, its past period lost');
    assert.deepEqual([model(WINDOWED).rows, model(WINDOWED).emptied], [5, true], 'a table whose rows read their neighbours is emptied');
    assert.deepEqual(preview.outside.appTables.map((t) => t.tableId), [APP_TABLE.id], 'the app\'s own table with personal data is named as not reached');
    assert.equal((await wh.rows()).length, 5, 'nothing erased by a preview');
    const none = await previewErasure(wh.app, 'nobody@example.test', OWNER, deps());
    assert.deepEqual([none.rows, none.tables[0].models.find((m) => m.tableId === COPY.id).rows], [0, 0]);
});

test('a column personal by its name alone is searched too; one decided "not personal" is not', async () => {
    const named = await previewErasure(wh.app, VALUE, OWNER, deps(NAMED));
    assert.equal(named.tables.find((t) => t.tableId === RAW.id).rows, 1, 'e-mail is found without a mark');
    assert.deepEqual(named.tables.find((t) => t.tableId === RAW.id).columns, ['E-mail'], 'the preview names the columns it searched');
    const decided = await previewErasure(wh.app, VALUE, OWNER, deps(withRaw({ notPersonal: ['email'] })));
    assert.equal(decided.rows, 0);
    assert.deepEqual(decided.outside.unsearchable.map((t) => t.tableId), [RAW.id], 'a table with no personal column left is named as not searched');
});

test('the erase takes the person out of the raw table and every model table that reads it, found by a column personal by its name; a refill leaves them out', async () => {
    const log = require('../../../telemetry/log');
    const lines = [];
    const saved = {};
    for (const level of ['info', 'warn', 'error', 'debug']) { saved[level] = log[level]; log[level] = (...a) => { lines.push(JSON.stringify(a)); }; }
    let receipt;
    try {
        receipt = await eraseErasure(wh.app, VALUE, OWNER, deps(NAMED));
    } finally {
        for (const level of Object.keys(saved)) log[level] = saved[level];
    }
    assert.equal(receipt.rows, 1);
    assert.deepEqual(receipt.tables.map((t) => [t.tableId, t.rows, t.columns]), [[RAW.id, 1, ['E-mail']]], 'the receipt names the columns searched');
    assert.ok(receipt.receiptId && receipt.at);
    assert.deepEqual(receipt.models.map((m) => [m.tableId, m.refilled]).sort(), [[COPY.id, true], [GROUPED.id, true], [PICTURE.id, true], [GROUPED_PICTURE.id, false], [WINDOWED.id, true]].sort());
    assert.deepEqual((await wh.rows()).map((r) => r._bf_key), ['k1', 'k2', 'k4', 'k5']);
    const copy = await wh.query('SELECT email FROM "contacts_copy" ORDER BY email');
    assert.deepEqual(copy.map((r) => r.email), ['p1@example.test', 'p2@example.test', 'p4@example.test', 'p5@example.test']);
    assert.equal((await wh.query('SELECT * FROM "per_amount"')).length, 0, 'emptied until its refresh');
    const pictured = await wh.query('SELECT email, period::text AS period FROM "copy_per_month" ORDER BY email, period');
    assert.equal(pictured.length, 8, 'the other people\'s past periods stay');
    assert.ok(pictured.every((r) => r.email !== 'p3@example.test'), 'the person is in no period');
    assert.equal((await wh.query('SELECT * FROM "per_amount_per_month"')).length, 0);
    assert.equal((await wh.query('SELECT * FROM "contacts_before"')).length, 0, 'no neighbour keeps the person\'s address');
    await refresh(WINDOWED, 8);
    const before = await wh.query('SELECT email, before FROM "contacts_before" ORDER BY email');
    assert.equal(before.length, 4);
    assert.ok(before.every((r) => r.before !== 'p3@example.test'), JSON.stringify(before));
    assert.ok(queued.some((j) => j.tableId === GROUPED.id && j.trigger === 'erase'), 'the grouped table is queued to be filled again');
    await refresh(GROUPED, 3);
    const groups = await wh.query('SELECT amount, n FROM "per_amount" ORDER BY amount');
    assert.deepEqual(groups.map((g) => [Number(g.amount), Number(g.n)]), [[1, 1], [2, 1], [3, 1], [4, 1]], 'the refill counts the person no more');
    await refresh(COPY, 4);
    assert.equal((await wh.query('SELECT * FROM "contacts_copy"')).length, 4, 'nor brings the copy back');
    // Privacy: the value looked for is in no audit entry, and in no log line.
    const text = JSON.stringify(audits) + lines.join('\n');
    assert.ok(!text.toLowerCase().includes('p3@example.test'), text.slice(0, 500));
    assert.ok(audits.some((a) => a.event === 'studio_wh_erasure_request' && a.details.receiptId === receipt.receiptId));
    assert.ok(audits.some((a) => a.event === 'studio_wh_erasure_preview'));
});

test('an empty value is refused before anything is read', async () => {
    await assert.rejects(previewErasure(wh.app, '  ', OWNER, deps()), (e) => e.status === 400 && e.code === 'subject_required');
    await assert.rejects(eraseErasure(wh.app, '', OWNER, deps()), (e) => e.status === 400);
});

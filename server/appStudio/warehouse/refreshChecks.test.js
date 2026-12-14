/**
 * What a refresh asks of the rows it built, on the real Postgres app engine (PGlite): a failing
 * `block` check keeps the old rows until the owner lets the new ones through or not, a failing `warn`
 * check swaps and says so, a join guard stops a refresh with its sentence, a chain of model tables
 * refreshes hop by hop after a load, a table is filled in slices, and freshness reads the last refresh.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/refreshChecks.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { useWarehouseApp, RAW, SOURCE } = require('./warehouseApp.testkit');
const { runLoadJob } = require('./loadRun.mts');
const { runRefreshJob, queueAfterLoad, approveHeld, rejectHeld, hasHeld } = require('./refreshRun.mts');
const { freshnessOf, failedText } = require('./modelChecks.mts');

const MODEL_TABLE = {
    id: 'tbl_mod001', key: 'contacts', name: 'Contacts', layer: 'model',
    access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: RAW.id }], refresh: 'after_upstream' },
    fields: [{ id: 'fm_email', key: 'email', type: 'text' }, { id: 'fm_amount', key: 'amount', type: 'number' }],
};
const SECOND = {
    id: 'tbl_mod002', key: 'big_contacts', name: 'Big contacts', layer: 'model',
    access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: MODEL_TABLE.id }, { filter: { filters: [{ field: 'amount', op: 'gte', value: 2 }] } }], refresh: 'after_upstream' },
    fields: [{ id: 'fs_email', key: 'email', type: 'text' }, { id: 'fs_amount', key: 'amount', type: 'number' }],
};
const THIRD = {
    id: 'tbl_mod003', key: 'contact_totals', name: 'Totals', layer: 'model',
    access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: SECOND.id }, { derive: { bucket: "'all'" } }, { group: { by: ['bucket'], aggregates: { total: 'sum(amount)', n: 'count()' } } }], refresh: 'after_upstream' },
    fields: [{ id: 'ft_bucket', key: 'bucket', type: 'text' }, { id: 'ft_total', key: 'total', type: 'number', number: { scale: 2 } }, { id: 'ft_n', key: 'n', type: 'number' }],
};
const MODEL = { modelVersion: 2, tables: [RAW, MODEL_TABLE, SECOND, THIRD], connectors: [SOURCE] };
const wh = useWarehouseApp(test, { model: MODEL });

function refreshDeps(model = MODEL, queued = []) {
    return {
        getApp: async () => wh.app, getModel: async () => model,
        transaction: (app, fn) => wh.transaction(app, fn),
        setCount: async (_app, key, n) => { wh.counts.set(key, n); },
        bumpVersion: async () => { wh.versions++; },
        wait: async () => {},
        enqueue: async (j) => { queued.push(j); return { jobId: String(queued.length), existing: false }; },
    };
}
let seq = 100;
const refreshJob = (tableId = MODEL_TABLE.id, trigger = 'manual') => ({ ...wh.job(String(seq++)), kind: 'refresh', tableId, sourceId: null, trigger });
const withTable = (over) => ({ ...MODEL, tables: [RAW, { ...MODEL_TABLE, ...over }, SECOND, THIRD] });
const rowsOf = (key) => wh.query(`SELECT email, amount FROM "${key}" ORDER BY email`);

async function loaded(rows, bump = 0, id = '1') {
    if (id === '1') await wh.open();
    await runLoadJob(wh.job(id), wh.ctx(), wh.loadDeps(wh.pagedSource(1, rows, bump)));
}

test('a failing block check keeps the old rows; the owner lets the held rows through, or turns them down', async () => {
    await loaded(3);
    assert.equal((await runRefreshJob(refreshJob(), wh.ctx(), refreshDeps())).status, 'done');
    const before = await rowsOf('contacts');
    await loaded(5, 0, '2');
    const checked = withTable({ checks: [{ kind: 'row_count', max: 4, severity: 'block', name: 'At most four' }, { kind: 'not_null', field: 'email', severity: 'block' }] });
    const held = await runRefreshJob(refreshJob(), wh.ctx(), refreshDeps(checked));
    assert.equal(held.status, 'failed');
    assert.equal(held.errorCode, 'check_held');
    assert.match(held.error, /^1 check\(s\) failed: "At most four": the number of rows is outside its range\. The table keeps its previous rows until its owner/);
    assert.doesNotMatch(held.error, /@example/, 'a result holds counts, never a value');
    assert.deepEqual(await rowsOf('contacts'), before, 'the old rows stay');
    assert.equal(await hasHeld(wh.app, MODEL_TABLE.id, refreshDeps()), true);

    // Turned down: the held rows go, the live table keeps its rows.
    assert.equal(await rejectHeld(wh.app, MODEL_TABLE.id, refreshDeps()), true);
    assert.equal(await hasHeld(wh.app, MODEL_TABLE.id, refreshDeps()), false);
    assert.equal(await rejectHeld(wh.app, MODEL_TABLE.id, refreshDeps()), false);

    // Held again and let through: the approved job only swaps.
    assert.equal((await runRefreshJob(refreshJob(), wh.ctx(), refreshDeps(checked))).errorCode, 'check_held');
    const queued = [];
    const { jobId } = await approveHeld(wh.app, MODEL_TABLE.id, { enqueue: async (j) => { queued.push(j); return { jobId: 'j1', existing: false }; } });
    assert.equal(jobId, 'j1');
    assert.deepEqual([queued[0].kind, queued[0].trigger, queued[0].tableId], ['refresh', 'approved', MODEL_TABLE.id]);
    const followers = [];
    const through = await runRefreshJob(refreshJob(MODEL_TABLE.id, 'approved'), wh.ctx(), refreshDeps(checked, followers));
    assert.equal(through.status, 'done', JSON.stringify(through));
    assert.equal((await rowsOf('contacts')).length, 5);
    assert.deepEqual([through.rowsIn, through.inserted, through.deleted], [5, 2, 0], 'the run says what the swap changed: rows added and gone');
    assert.deepEqual(followers.map((j) => j.tableId), [SECOND.id], 'the tables that follow it refresh after it');
    const again = await runRefreshJob(refreshJob(MODEL_TABLE.id, 'approved'), wh.ctx(), refreshDeps(checked));
    assert.equal(again.errorCode, 'held_gone');
});

test('a failing warn check swaps the new rows in and the run says which check failed', async () => {
    await loaded(4);
    const warnOnly = withTable({ checks: [{ kind: 'expression', expr: 'amount < 2', severity: 'warn' }, { kind: 'unique', fields: ['email'], severity: 'block' }, { kind: 'allowed_values', field: 'email', values: ['p0@example.test'], severity: 'warn', name: 'Known' }] });
    const answer = await runRefreshJob(refreshJob(), wh.ctx(), refreshDeps(warnOnly));
    assert.equal(answer.status, 'done');
    assert.equal(answer.errorCode, 'check_warned');
    assert.equal(answer.error, '2 check(s) failed: expression (check 1): 2 row(s); "Known": 3 row(s). The new rows took the table\'s place.');
    assert.equal((await rowsOf('contacts')).length, 4);
});

test('a relationship check counts the rows whose value the other table lacks', async () => {
    await loaded(3);
    assert.equal((await runRefreshJob(refreshJob(), wh.ctx(), refreshDeps())).status, 'done');
    const rel = { ...MODEL, tables: [RAW, MODEL_TABLE, { ...SECOND, recipe: { steps: [{ from: RAW.id }] }, checks: [{ kind: 'relationship', field: 'email', table: MODEL_TABLE.id, toField: 'email', severity: 'block' }] }, THIRD] };
    await loaded(4, 0, '2');
    const answer = await runRefreshJob(refreshJob(SECOND.id), wh.ctx(), refreshDeps(rel));
    assert.equal(answer.errorCode, 'check_held');
    assert.match(answer.error, /relationship \(check 1\): 1 row\(s\)/);
});

test('a chain of model tables refreshes hop by hop after a load, and a scale rounds the stored number', async () => {
    await loaded(4);
    const queue = [];
    assert.equal(await queueAfterLoad(wh.app, MODEL, RAW.id, { enqueue: async (j) => { queue.push(j); return { jobId: 'q', existing: false }; } }), 1, 'only the table that reads the raw table straight');
    const done = [];
    while (queue.length) {
        const j = queue.shift();
        done.push(j.tableId);
        const answer = await runRefreshJob(refreshJob(j.tableId, j.trigger), wh.ctx(), refreshDeps(MODEL, queue));
        assert.equal(answer.status, 'done', JSON.stringify(answer));
    }
    assert.deepEqual(done, [MODEL_TABLE.id, SECOND.id, THIRD.id]);
    assert.deepEqual(await wh.query('SELECT CAST(total AS text) AS total, CAST(n AS int) AS n FROM "contact_totals"'), [{ total: '5.00', n: 2 }]);
});

test('a large table fills in slices of the first table\'s ids, with the same rows as one statement', async () => {
    await loaded(7);
    process.env.STUDIO_WH_REFRESH_SLICE_ROWS = '3';
    let beats = 0;
    try {
        const ctx = { ...wh.ctx(), beat: async () => { beats++; return true; } };
        const answer = await runRefreshJob(refreshJob(), ctx, refreshDeps());
        assert.equal(answer.status, 'done');
        assert.equal(answer.rowsIn, 7);
        assert.ok(beats >= 3, 'one beat per slice');
    } finally { delete process.env.STUDIO_WH_REFRESH_SLICE_ROWS; }
    const sliced = await rowsOf('contacts');
    process.env.STUDIO_WH_REFRESH_SLICE_ROWS = '0';
    try { assert.equal((await runRefreshJob(refreshJob(), wh.ctx(), refreshDeps())).status, 'done'); } finally { delete process.env.STUDIO_WH_REFRESH_SLICE_ROWS; }
    assert.deepEqual(await rowsOf('contacts'), sliced);
});

test('a join on keys that repeat stops the refresh with its sentence and keeps the old rows', async () => {
    await loaded(3);
    assert.equal((await runRefreshJob(refreshJob(), wh.ctx(), refreshDeps())).status, 'done');
    const joined = withTable({ recipe: { steps: [{ from: RAW.id }, { join: { table: RAW.id, on: [['amount', 'amount']], cardinality: 'n:1', fields: [] } }] } });
    await wh.transaction(wh.app, (run) => run('UPDATE "contacts_raw" SET amount = 1'));
    const answer = await runRefreshJob(refreshJob(), wh.ctx(), refreshDeps(joined));
    assert.equal(answer.errorCode, 'join_not_unique', JSON.stringify(answer));
    assert.match(answer.error, /Join on keys that are unique there\. The table keeps its previous rows\./);
    assert.equal((await rowsOf('contacts')).length, 3);
});

test('freshness reads the end of the last refresh', () => {
    const t = { freshness: { warnAfterMinutes: 60, errorAfterMinutes: 120 } };
    const now = Date.parse('2026-12-11T12:00:00Z');
    assert.equal(freshnessOf({}, null, now), 'unknown');
    assert.equal(freshnessOf(t, null, now), 'late');
    assert.equal(freshnessOf(t, '2026-12-11T11:30:00Z', now), 'fresh');
    assert.equal(freshnessOf(t, '2026-12-11T10:30:00Z', now), 'behind');
    assert.equal(freshnessOf(t, '2026-12-11T09:00:00Z', now), 'late');
    // On the clock of the sources: a fresh refresh of a source that is 3 hours behind is behind and late with it.
    assert.equal(freshnessOf(t, '2026-12-11T11:55:00Z', now, 30 * 60), 'fresh');
    assert.equal(freshnessOf(t, '2026-12-11T11:55:00Z', now, 90 * 60), 'behind');
    assert.equal(freshnessOf(t, '2026-12-11T11:55:00Z', now, 3 * 3600), 'late');
    assert.equal(failedText([{ index: 0, kind: 'not_null', name: null, severity: 'warn', failing: 3 }]), '1 check(s) failed: not null (check 1): 3 row(s).');
});

test('an installed app fills its model tables once its source has loaded, a manual one too; after that a manual one waits', async () => {
    const manual = { ...MODEL_TABLE, recipe: { steps: [{ from: RAW.id }], refresh: 'manual' } };
    const installed = withTable(manual);
    const runs = [];
    const queue = {
        enqueue: async (j) => { runs.unshift({ tableId: j.tableId, status: 'queued', trigger: j.trigger }); return { jobId: 'q', existing: false }; },
        listRuns: async () => runs,
    };
    await loaded(3);
    assert.equal(await queueAfterLoad(wh.app, installed, RAW.id, queue), 1, 'never filled: queued after the first load');
    const answer = await runRefreshJob(refreshJob(MODEL_TABLE.id, 'upstream'), wh.ctx(), refreshDeps(installed));
    assert.equal(answer.status, 'done');
    assert.equal((await rowsOf('contacts')).length, 3);
    runs[0].status = 'done';
    assert.equal(await queueAfterLoad(wh.app, installed, RAW.id, queue), 0, 'filled once: a manual table now refreshes by hand');
});

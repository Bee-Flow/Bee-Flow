/**
 * The refresh of a model table on the real Postgres app engine (PGlite): rebuilt next to the live
 * table and swapped in; the old table stays whenever the refresh does not finish (a repeated key, a
 * hold of the hook before the swap, a lock it never gets, a table that changed); an erase reaches
 * the model table and the table a refresh fills; every table left in the schema is in the erase
 * register; and a load that changed rows queues the model tables that follow it.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/refreshRun.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { useWarehouseApp, RAW, SOURCE } = require('./warehouseApp.testkit');
const { runLoadJob } = require('./loadRun.mts');
const { runRefreshJob, queueAfterLoad, queueAfterErase } = require('./refreshRun.mts');
const { registerBeforeSwap, _unregisterBeforeSwap } = require('./shadowSwap.mts');
const { eraseKeysIn, phaseGateFindings } = require('./erase.mts');
const { ensureHiddenTables } = require('./hiddenTables.mts');
const { groupRowIdKey } = require('./rawRows.mts');
const { createHash, createHmac } = require('node:crypto');

const MODEL_TABLE = {
    id: 'tbl_mod001', key: 'contacts', name: 'Contacts', layer: 'model',
    access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: RAW.id }], refresh: 'after_upstream' },
    fields: [{ id: 'fm_email', key: 'email', type: 'text' }, { id: 'fm_amount', key: 'amount', type: 'number' }],
};
const MODEL = { modelVersion: 2, tables: [RAW, MODEL_TABLE], connectors: [SOURCE] };
const wh = useWarehouseApp(test, { model: MODEL });

function refreshDeps(model = MODEL, over = {}) {
    return {
        getApp: async () => wh.app, getModel: async () => model,
        transaction: (app, fn) => wh.transaction(app, fn),
        setCount: async (_app, key, n) => { wh.counts.set(key, n); },
        bumpVersion: async () => { wh.versions++; },
        wait: async () => {},
        ...over,
    };
}
const refreshJob = (id = '50', tableId = MODEL_TABLE.id) => ({ ...wh.job(id), kind: 'refresh', tableId, sourceId: null });

async function loaded(rows = 5) {
    await wh.open();
    await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(wh.pagedSource(1, rows)));
}
const modelRows = () => wh.query('SELECT id, email, amount FROM "contacts" ORDER BY email');

test('a refresh fills the model table from its recipe and swaps it in; the ids are the raw rows\'', async () => {
    await loaded(5);
    assert.deepEqual(await modelRows(), []);
    const answer = await runRefreshJob(refreshJob(), wh.ctx(), refreshDeps());
    assert.equal(answer.status, 'done', JSON.stringify(answer));
    assert.equal(answer.rowsIn, 5);
    const rows = await modelRows();
    assert.equal(rows.length, 5);
    const raw = await wh.query('SELECT id FROM "contacts_raw" ORDER BY email');
    assert.deepEqual(rows.map((r) => r.id), raw.map((r) => r.id));
    assert.equal(wh.counts.get('contacts'), 5);
    assert.ok(!(await wh.schemaTables()).includes('_bf_next_tbl_mod001'), 'the next table became the live one');
    // A second refresh swaps again (the constraint and index names moved with the first).
    await runLoadJob(wh.job('2'), wh.ctx(), wh.loadDeps(wh.pagedSource(1, 7, 10)));
    assert.equal((await runRefreshJob(refreshJob('51'), wh.ctx(), refreshDeps())).status, 'done');
    assert.equal((await modelRows()).length, 7);
    assert.deepEqual(phaseGateFindings(await wh.schemaTables(), MODEL), [], 'every table of the schema is in the erase register');
});

test('a repeated key, a hold before the swap and a changed table leave the old rows in place', async () => {
    await loaded(3);
    assert.equal((await runRefreshJob(refreshJob(), wh.ctx(), refreshDeps())).status, 'done');
    await runLoadJob(wh.job('2'), wh.ctx(), wh.loadDeps(wh.pagedSource(1, 6, 1)));
    const before = await modelRows();

    const keyed = { ...MODEL, tables: [RAW, { ...MODEL_TABLE, keys: [['amount']], recipe: { steps: [{ from: RAW.id }, { derive: { one: '1' } }] }, fields: [...MODEL_TABLE.fields, { id: 'fm_one', key: 'one', type: 'number' }] }] };
    const dup = { ...keyed, tables: [RAW, { ...keyed.tables[1], keys: [['one']] }] };
    const answer = await runRefreshJob(refreshJob('60'), wh.ctx(), refreshDeps(dup));
    assert.equal(answer.errorCode, 'keys_not_unique');
    assert.deepEqual(await modelRows(), before);

    registerBeforeSwap({ name: 'test-hold', owner: 'test', check: async (c) => ({ hold: true, reason: `held at ${c.rows} rows` }) });
    try {
        const held = await runRefreshJob(refreshJob('61'), wh.ctx(), refreshDeps());
        assert.deepEqual([held.status, held.errorCode, held.error], ['failed', 'swap_held', 'held at 6 rows']);
        assert.deepEqual(await modelRows(), before, 'the hook held the swap: the old table stays');
    } finally { _unregisterBeforeSwap('test-hold'); }

    const changed = await runRefreshJob(refreshJob('62'), wh.ctx(), refreshDeps(keyed));
    assert.equal(changed.errorCode, 'model_changed', 'the live table has no column "one" yet');
    assert.deepEqual(await modelRows(), before);
    assert.ok(!(await wh.schemaTables()).some((n) => n.startsWith('_bf_next_')), 'a failed refresh drops its next table');

    const ok = await runRefreshJob(refreshJob('63'), wh.ctx(), refreshDeps());
    assert.equal(ok.status, 'done');
    assert.equal((await modelRows()).length, 6);
});

test('the swap waits for a reader\'s lock and tries again; when it never gets it, the old rows stay', async () => {
    await loaded(2);
    let busy = 2;
    const lockErr = () => Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' });
    let swaps = 0;
    const flaky = refreshDeps(MODEL, {
        transaction: (app, fn) => wh.transaction(app, async (run) => {
            const wrapped = async (sql, params) => {
                if (/^ALTER TABLE "contacts" RENAME TO/.test(sql)) { swaps++; if (busy-- > 0) throw lockErr(); }
                return run(sql, params);
            };
            return fn(wrapped);
        }),
    });
    assert.equal((await runRefreshJob(refreshJob('70'), wh.ctx(), flaky)).status, 'done');
    assert.equal(swaps, 3, 'two refused swaps, then one that went through');
    assert.equal((await modelRows()).length, 2);

    process.env.STUDIO_WH_SWAP_ATTEMPTS = '2';
    busy = 99;
    try {
        await runLoadJob(wh.job('3'), wh.ctx(), wh.loadDeps(wh.pagedSource(1, 4, 3)));
        const answer = await runRefreshJob(refreshJob('71'), wh.ctx(), flaky);
        assert.equal(answer.errorCode, 'swap_busy');
        assert.equal((await modelRows()).length, 2, 'the old table stays');
    } finally { delete process.env.STUDIO_WH_SWAP_ATTEMPTS; }
});

test('erasing a key reaches the model table and the table a refresh is filling', async () => {
    await loaded(4);
    assert.equal((await runRefreshJob(refreshJob(), wh.ctx(), refreshDeps())).status, 'done');
    // A next table as a refresh leaves it mid-way (filled, not swapped yet).
    await wh.transaction(wh.app, async (run) => {
        await run('CREATE TABLE "_bf_next_tbl_mod001" AS SELECT * FROM "contacts"');
    });
    const out = await wh.transaction(wh.app, async (run) => {
        await ensureHiddenTables(run);
        return eraseKeysIn(run, { id: RAW.id, key: RAW.key, model: MODEL }, ['k00001']);
    });
    assert.equal(out.rows, 1);
    assert.equal(out.other, 2, 'one row in the model table, one in the next table');
    assert.ok(!(await modelRows()).some((r) => r.email === 'p1@example.test'));
    assert.deepEqual(await wh.query('SELECT count(*)::int AS n FROM "_bf_next_tbl_mod001" WHERE email = \'p1@example.test\''), [{ n: 0 }]);
    assert.deepEqual(phaseGateFindings(await wh.schemaTables(), MODEL), []);
});

test('erasing a person by value reaches the model table through the lineage of its subject column', async () => {
    await loaded(3);
    assert.equal((await runRefreshJob(refreshJob(), wh.ctx(), refreshDeps())).status, 'done');
    // A row of the person that its raw row no longer names (the value is all there is to find it by).
    await wh.transaction(wh.app, (run) => run('INSERT INTO "contacts" (id, email, amount) VALUES (\'rw_orphan\', \'P9@example.test \', 9)'));
    const out = await wh.transaction(wh.app, async (run) => {
        await ensureHiddenTables(run);
        return eraseKeysIn(run, { id: RAW.id, key: RAW.key, model: MODEL }, [], { value: 'p9@example.test', fields: ['email'] });
    });
    assert.equal(out.other, 1);
    assert.deepEqual((await modelRows()).map((r) => r.email), ['p0@example.test', 'p1@example.test', 'p2@example.test']);
});

test('a refresh that filled before an erase committed drops the erased rows before its swap', async () => {
    await loaded(3);
    let erased = false;
    const deps = refreshDeps(MODEL, {
        transaction: (app, fn) => wh.transaction(app, async (run) => {
            // The erase commits between the fill and the swap.
            if (!erased && (await run('SELECT to_regclass(\'"_bf_next_tbl_mod001"\') IS NOT NULL AS p')).rows[0].p) {
                erased = true;
                await run('DELETE FROM "contacts_raw" WHERE "_bf_key" = \'k00002\'');
            }
            return fn(run);
        }),
    });
    assert.equal((await runRefreshJob(refreshJob(), wh.ctx(), deps)).status, 'done');
    assert.deepEqual((await modelRows()).map((r) => r.email), ['p0@example.test', 'p1@example.test']);
});

test('a model table carries no trigger through its swaps and makes no restore point', async () => {
    await loaded(3);
    for (const id of ['80', '81']) assert.equal((await runRefreshJob(refreshJob(id), wh.ctx(), refreshDeps())).status, 'done');
    const triggers = await wh.query('SELECT count(*)::int AS n FROM pg_catalog.pg_trigger WHERE tgrelid = to_regclass(\'"contacts"\') AND NOT tgisinternal');
    assert.deepEqual(triggers, [{ n: 0 }], 'no restore-point trigger is made on a model table, and none comes along with a swap');
    const { createRestorePoints } = require('../goLive/restorePoints.mts');
    const fewer = { ...MODEL, tables: [RAW, { ...MODEL_TABLE, fields: MODEL_TABLE.fields.slice(0, 1) }] };
    const untouched = { query: async () => { throw new Error('a model table keeps no restore point'); } };
    assert.deepEqual(await createRestorePoints({ client: untouched, appId: wh.app.id, current: MODEL, next: fewer, modelVersion: 3, actorId: null }), []);
    assert.deepEqual(await createRestorePoints({ client: untouched, appId: wh.app.id, current: MODEL, next: { ...MODEL, tables: [RAW] }, modelVersion: 3, actorId: null }), []);
});

test('a load that changed rows queues the model tables that follow its raw table', async () => {
    const queued = [];
    const queue = { enqueue: async (j) => { queued.push(j); return { jobId: '1', existing: false }; } };
    const manual = { ...MODEL_TABLE, id: 'tbl_mod002', key: 'contacts_manual', recipe: { steps: [{ from: RAW.id }] } };
    const n = await queueAfterLoad({ id: 'a1', organizationId: 'o1' }, { ...MODEL, tables: [...MODEL.tables, manual] }, RAW.id, queue);
    assert.equal(n, 1);
    assert.deepEqual(queued.map((j) => [j.tableId, j.kind, j.lane, j.trigger]), [[MODEL_TABLE.id, 'refresh', 'write', 'upstream']]);
    assert.equal(await queueAfterLoad({ id: 'a1' }, MODEL, 'tbl_other', queue), 0);
});

test('a refresh that swapped rows in announces the model table to the dataReady triggers, once, with the rows it holds', async () => {
    await loaded(3);
    const heard = [];
    const answer = await runRefreshJob(refreshJob(), wh.ctx(), refreshDeps(MODEL, { ready: async (e) => { heard.push(e); } }));
    assert.equal(answer.status, 'done');
    assert.deepEqual(heard, [{ appId: wh.app.id, tableId: MODEL_TABLE.id, changed: 3 }]);
});

test('a grouped model table keeps the ids of its groups from one refresh to the next; another table gets other ids, keyed with its own secret', async () => {
    await loaded(4);
    const grouped = (id, key) => ({
        id, key, name: key, layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} },
        recipe: { steps: [{ from: RAW.id }, { group: { by: ['email'], aggregates: { n: 'count()' } } }], refresh: 'manual' },
        fields: [{ id: `${id}_e`, key: 'email', type: 'text' }, { id: `${id}_n`, key: 'n', type: 'number' }],
    });
    const first = grouped('tbl_grp001', 'per_mail');
    const second = grouped('tbl_grp002', 'per_mail_again');
    const model = { ...MODEL, tables: [...MODEL.tables, first, second] };
    const idsOf = (name) => wh.query(`SELECT id, email, CAST(json_build_array(email) AS text) AS j FROM "${name}" ORDER BY email`);
    for (const t of [first, second]) assert.equal((await runRefreshJob(refreshJob('81', t.id), wh.ctx(), refreshDeps(model))).status, 'done');
    const before = await idsOf('per_mail');
    assert.equal(before.length, 4);
    for (const r of before) {
        assert.equal(r.id, `gr_${createHmac('sha256', Buffer.from(groupRowIdKey(first.id), 'hex')).update(r.j).digest('hex').slice(0, 32)}`, 'keyed with the table\'s own secret');
        assert.notEqual(r.id, `gr_${createHash('md5').update(r.j).digest('hex')}`);
    }
    assert.equal((await runRefreshJob(refreshJob('82', first.id), wh.ctx(), refreshDeps(model))).status, 'done');
    assert.deepEqual((await idsOf('per_mail')).map((r) => r.id), before.map((r) => r.id), 'a refresh keeps them');
    const other = await idsOf('per_mail_again');
    assert.deepEqual(other.map((r) => r.email), before.map((r) => r.email));
    assert.ok(other.every((r, i) => r.id !== before[i].id), 'the same group in another table has another id');
});

const PER_AMOUNT = {
    id: 'tbl_grp003', key: 'per_amount', name: 'Per amount', layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: RAW.id }, { group: { by: ['amount'], aggregates: { n: 'count()' } } }], refresh: 'manual' },
    fields: [{ id: 'fpa_amount', key: 'amount', type: 'number' }, { id: 'fpa_n', key: 'n', type: 'number' }],
};

test('an erase that commits while a grouped table refreshes sends the refresh round again: the rows it filled never take the table\'s place', async () => {
    await loaded(3);
    const model = { ...MODEL, tables: [...MODEL.tables, PER_AMOUNT] };
    let erased = false;
    const deps = refreshDeps(model, {
        transaction: (app, fn) => wh.transaction(app, async (run) => {
            // The erase commits after the fill, before the swap: the fill could not see it.
            if (!erased && (await run('SELECT to_regclass(\'"_bf_next_tbl_grp003"\') IS NOT NULL AS p')).rows[0].p) {
                erased = true;
                await ensureHiddenTables(run);
                await eraseKeysIn(run, { id: RAW.id, key: RAW.key }, ['k00002']);
                await run('INSERT INTO "_bf_next_tbl_grp003" (id, amount, n) VALUES (\'gr_left_behind\', 99, 1)');
            }
            return fn(run);
        }),
    });
    const answer = await runRefreshJob(refreshJob('90', PER_AMOUNT.id), wh.ctx(), deps);
    assert.deepEqual([answer.requeue, answer.errorCode], [true, 'erased_meanwhile'], JSON.stringify(answer));
    assert.deepEqual(await wh.query('SELECT to_regclass(\'"_bf_next_tbl_grp003"\') IS NOT NULL AS p'), [{ p: false }], 'the rows it filled are gone');
    assert.deepEqual(await wh.query('SELECT to_regclass(\'"per_amount"\') IS NOT NULL AS p'), [{ p: false }], 'nothing was swapped in');
    const again = await runRefreshJob(refreshJob('91', PER_AMOUNT.id), wh.ctx(), refreshDeps(model));
    assert.equal(again.status, 'done');
    assert.deepEqual((await wh.query('SELECT SUM(n)::int AS n FROM "per_amount"')), [{ n: 2 }], 'filled again without the erased row');
});

test('after an erase every model table that reads the raw table is refreshed, a manual one too, and the chain above follows', async () => {
    const queued = [];
    const queue = { enqueue: async (j) => { queued.push(j); return { jobId: String(queued.length), existing: false }; } };
    const above = { ...MODEL_TABLE, id: 'tbl_grp004', key: 'per_amount_again', recipe: { steps: [{ from: PER_AMOUNT.id }], refresh: 'manual' }, fields: PER_AMOUNT.fields.map((f) => ({ ...f, id: `${f.id}2` })) };
    const model = { ...MODEL, tables: [...MODEL.tables, PER_AMOUNT, above] };
    assert.equal(await queueAfterErase({ id: wh.app.id, organizationId: 'o1' }, model, RAW.id, queue), 2);
    assert.deepEqual(queued.map((j) => [j.tableId, j.kind, j.lane, j.trigger]), [[MODEL_TABLE.id, 'refresh', 'write', 'erase'], [PER_AMOUNT.id, 'refresh', 'write', 'erase']]);
    await loaded(3);
    queued.length = 0;
    const answer = await runRefreshJob({ ...refreshJob('92', PER_AMOUNT.id), trigger: 'erase' }, wh.ctx(), refreshDeps(model, { enqueue: queue.enqueue }));
    assert.equal(answer.status, 'done');
    assert.deepEqual(queued.map((j) => [j.tableId, j.trigger]), [[above.id, 'erase']], 'the manual table on top is filled again too');
    queued.length = 0;
    await runRefreshJob(refreshJob('93', PER_AMOUNT.id), wh.ctx(), refreshDeps(model, { enqueue: queue.enqueue, listRuns: async () => [{ tableId: above.id, status: 'done' }] }));
    assert.deepEqual(queued, [], 'a refresh of its own does not refresh a manual table');
});

test('a refresh that changed nothing tells nobody; one that changed a row says one row changed', async () => {
    await loaded(3);
    const heard = [];
    const deps = refreshDeps(MODEL, { ready: async (e) => { heard.push(e.changed); } });
    assert.equal((await runRefreshJob(refreshJob('60'), wh.ctx(), deps)).status, 'done');
    assert.equal((await runRefreshJob(refreshJob('61'), wh.ctx(), deps)).status, 'done');
    assert.deepEqual(heard, [3], 'the same rows again: no data-ready run');
    await wh.transaction(wh.app, (run) => run('UPDATE "contacts_raw" SET "amount" = "amount" + 1 WHERE "id" = (SELECT "id" FROM "contacts_raw" ORDER BY "email" LIMIT 1)'));
    assert.equal((await runRefreshJob(refreshJob('62'), wh.ctx(), deps)).status, 'done');
    assert.deepEqual(heard, [3, 1], 'one row held another amount');
});

test('a summary table records the data version of the table it was built from; another model table records nothing', async () => {
    await loaded(4);
    const summary = {
        id: 'tbl_sum005', key: 'contacts_by_email', name: 'Contacts · E-mail', layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} },
        recipe: { steps: [{ from: MODEL_TABLE.id }, { group: { by: ['email'], aggregates: { rows: 'count()', sum_amount: 'sum(amount)' } } }], refresh: 'after_upstream', summary: true },
        fields: [{ id: 'fsm_email', key: 'email', type: 'text' }, { id: 'fsm_rows', key: 'rows', type: 'number' }, { id: 'fsm_sum', key: 'sum_amount', type: 'number' }],
    };
    const model = { ...MODEL, tables: [...MODEL.tables, summary] };
    const recorded = [];
    const freshness = { versions: async () => ({ contacts: 7 }), setVersion: async (_app, key, v) => { recorded.push([key, v]); } };
    const queued = [];
    const enqueue = async (j) => { queued.push(j.tableId); return { jobId: 'q', existing: false }; };
    const first = await runRefreshJob(refreshJob('70'), wh.ctx(), refreshDeps(model, { freshness, enqueue }));
    assert.equal(first.status, 'done', JSON.stringify(first));
    assert.deepEqual(recorded, [], 'the table it summarises is no summary');
    assert.deepEqual(queued, [summary.id], 'the summary refreshes after it');
    const made = await runRefreshJob(refreshJob('71', summary.id), wh.ctx(), refreshDeps(model, { freshness, enqueue }));
    assert.equal(made.status, 'done', JSON.stringify(made));
    assert.deepEqual(recorded, [['_bf_from:contacts_by_email', 7]]);
    assert.deepEqual(await wh.query('SELECT SUM("rows")::int AS n FROM "contacts_by_email"'), [{ n: 4 }]);
});

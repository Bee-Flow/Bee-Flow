/**
 * History, pictures in time and a table in between on the real Postgres app engine (PGlite):
 *
 *   history   switched on through the owner's service (validated like every save); a refresh writes a
 *             new period only for a thing whose tracked value changed, never for an unchanged refresh,
 *             in a whole refresh and in one in parts; with a change date the first refresh backfills it;
 *             a measure reads a changing value "as it was then" by the fact row's date; an erase reaches
 *             it whatever the setting says now, switching it off removes it (the save's migration), and
 *             a history table no model table owns fails the phase gate
 *   picture   a new model table that keeps a picture of a table every month: a rerun within the
 *             period replaces that period's rows, older periods stay, retention keeps the latest N;
 *             a sum over it takes the last period of each group (semi-additive)
 *   bridge    a measure across a table in between counts each fact row once per segment, and never
 *             twice in a total
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/modelTime.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { modelWorld, useWarehouseApp, withEnv } = require('./warehouseApp.testkit');
const { runRefreshJob } = require('./refreshRun.mts');
const { setHistory, makePicture, setBridge } = require('./modelTime.mts');
const { phaseGateFindings, eraseSubjectIn } = require('./erase.mts');
const { ensureHiddenTables } = require('./hiddenTables.mts');
const { migrationPlan } = require('../dataModel');
const { compileMeasureQuery } = require('../../core/dataEngine/measures/measureCompiler.mts');

const ACCESS = { default: 'owner', roles: {}, rowFilters: {} };
const MODEL_ACCESS = { default: 'role', roles: {}, rowFilters: {} };
const raw = (id, key, fields) => ({ id, key, name: key, layer: 'raw', access: ACCESS, fields: fields.map(([k, type]) => ({ id: `fr_${id}_${k}`, key: k, name: k, type })) });
const fieldsOf = (list) => list.map(([k, type, relation]) => ({ id: `fm_${k}`, key: k, name: k, type, ...(relation ? { relation } : {}) }));

const CUSTOMERS_RAW = raw('tbl_cus090', 'customers_raw', [['code', 'text'], ['region', 'text'], ['since', 'date']]);
const ORDERS_RAW = raw('tbl_ord090', 'orders_raw', [['customer', 'text'], ['day', 'date'], ['amount', 'number']]);
const STOCK_RAW = raw('tbl_stk090', 'stock_raw', [['sku', 'text'], ['qty', 'number']]);
const SEGMENTS_RAW = raw('tbl_seg090', 'segments_raw', [['code', 'text'], ['segment', 'text']]);

const CUSTOMERS = {
    id: 'tbl_cus091', key: 'customers', name: 'Customers', layer: 'model', access: MODEL_ACCESS,
    recipe: { steps: [{ from: CUSTOMERS_RAW.id }, { entity: { key: ['code'], columns: ['region', 'since'], rule: 'newest', order: 'since' } }], refresh: 'manual' },
    fields: fieldsOf([['code', 'text'], ['region', 'text'], ['since', 'date']]),
};
const ORDERS = {
    id: 'tbl_ord091', key: 'orders', name: 'Orders', layer: 'model', access: MODEL_ACCESS,
    recipe: { steps: [{ from: ORDERS_RAW.id }], refresh: 'manual' },
    fields: fieldsOf([['customer', 'relation', { table: CUSTOMERS.id, on: 'code', fk: false }], ['day', 'date'], ['amount', 'number']]),
};
const STOCK = {
    id: 'tbl_stk091', key: 'stock', name: 'Stock', layer: 'model', access: MODEL_ACCESS,
    recipe: { steps: [{ from: STOCK_RAW.id }], refresh: 'manual' },
    fields: fieldsOf([['sku', 'text'], ['qty', 'number']]),
};
const SEGMENTS = {
    id: 'tbl_seg091', key: 'customer_segment', name: 'Customer segments', layer: 'model', access: MODEL_ACCESS,
    recipe: { steps: [{ from: SEGMENTS_RAW.id }], refresh: 'manual' },
    fields: fieldsOf([['code', 'relation', { table: CUSTOMERS.id, on: 'code', fk: false }], ['segment', 'text']]),
};
const MEASURES = [
    { id: 'msr_rev001', key: 'revenue', name: 'Revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'day' },
    { id: 'msr_rev002', key: 'revenue_then', name: 'Revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'day', asOf: 'then' },
    { id: 'msr_ord003', key: 'order_count', table: 'orders', agg: { fn: 'count' } },
];
const BASE = { modelVersion: 2, tables: [CUSTOMERS_RAW, ORDERS_RAW, STOCK_RAW, SEGMENTS_RAW, CUSTOMERS, ORDERS, STOCK, SEGMENTS], measures: MEASURES };
const wh = useWarehouseApp(test, { model: BASE });
const OWNER = { role: 'owner', viewer: { id: 'owner-wh' } };

/** The data model kept in memory and saved through its validation (warehouseApp.testkit.js modelWorld); refreshes with growing job numbers. */
function world() {
    const mw = modelWorld(wh);
    const w = mw.world;
    w.model = JSON.parse(JSON.stringify(BASE));
    w.deps = mw.modelDeps;
    let jobNo = 100;
    w.heard = [];
    w.refresh = (tableId) => runRefreshJob({ ...wh.job(String(jobNo += 10)), kind: 'refresh', tableId, sourceId: null, trigger: 'manual' }, wh.ctx(), {
        getApp: async () => wh.app, getModel: async () => w.model,
        transaction: (app, fn) => wh.transaction(app, fn),
        setCount: async () => {}, bumpVersion: async () => {}, wait: async () => {},
        enqueue: async () => ({ jobId: 'x', existing: false }), ready: async (e) => { w.heard.push(e); },
    });
    /** The run number a raw row written now carries: below the next refresh's job number. */
    w.runNo = () => jobNo + 1;
    w.measure = (query) => {
        const c = compileMeasureQuery(w.model, query, OWNER);
        return wh.transaction(wh.app, async (run) => (await run(c.sql, c.params)).rows);
    };
    return w;
}

let seq = 0;
async function writeRaw(table, key, values, runNo) {
    const cols = Object.keys(values);
    await wh.transaction(wh.app, (run) => run(`INSERT INTO "${table.key}" (id, created_at, updated_at, "_bf_key", "_bf_hash", "_bf_run", ${cols.map((c) => `"${c}"`).join(', ')})
        VALUES (?, NOW(), NOW(), ?, ?, ?, ${cols.map(() => '?').join(', ')})
        ON CONFLICT ("_bf_key") DO UPDATE SET "_bf_hash" = EXCLUDED."_bf_hash", "_bf_run" = EXCLUDED."_bf_run", updated_at = NOW(), ${cols.map((c) => `"${c}" = EXCLUDED."${c}"`).join(', ')}`,
    [`rw_${table.key}_${key}`, key, `h${seq++}`, runNo, ...cols.map((c) => values[c])]));
}
/** The history of the customers (the Unknown row of the table of things, without a code, left out). */
const history = () => wh.query(`SELECT code, region, "_bf_valid_from" IS NULL AS open_start, "_bf_valid_to" IS NULL AS open_end, "_bf_current" AS cur FROM "_bf_hist_${CUSTOMERS.id}" WHERE code IS NOT NULL ORDER BY code, "_bf_current", "_bf_valid_from" NULLS FIRST`);
const done = (answer) => assert.equal(answer.status, 'done', JSON.stringify(answer));

test('history: a period per change, none for an unchanged refresh, also when the refresh goes in parts', async () => {
    await wh.open();
    const w = world();
    await writeRaw(CUSTOMERS_RAW, 'c1', { code: 'c1', region: 'north', since: '2026-01-01' }, 1);
    await writeRaw(CUSTOMERS_RAW, 'c2', { code: 'c2', region: 'south', since: '2026-01-01' }, 1);
    done(await w.refresh(CUSTOMERS.id));

    await assert.rejects(setHistory(wh.app, CUSTOMERS.id, { columns: ['code'] }, 'u1', w.deps), /identifies the thing/);
    await assert.rejects(setHistory(wh.app, ORDERS.id, { columns: ['amount'] }, 'u1', w.deps), /only a table of things/);
    const on = await setHistory(wh.app, CUSTOMERS.id, { columns: ['region'] }, 'u1', w.deps);
    assert.ok(on.jobId, 'a refresh is queued');
    assert.deepEqual(w.audits.at(-1), { event: 'studio_wh_model_time', userId: 'u1', details: { tableId: CUSTOMERS.id, kind: 'history', columns: 1, on: true } });

    done(await w.refresh(CUSTOMERS.id));
    assert.deepEqual(await history(), [
        { code: 'c1', region: 'north', open_start: true, open_end: true, cur: true },
        { code: 'c2', region: 'south', open_start: true, open_end: true, cur: true },
    ], 'history starts at the refresh after it is switched on');
    done(await w.refresh(CUSTOMERS.id));
    assert.equal((await history()).length, 2, 'an unchanged refresh writes no period');

    // An untracked column changes: the current row follows, no new period.
    await writeRaw(CUSTOMERS_RAW, 'c2', { code: 'c2', region: 'south', since: '2026-01-05' }, w.runNo());
    done(await w.refresh(CUSTOMERS.id));
    assert.equal((await history()).length, 2);
    assert.deepEqual(await wh.query(`SELECT since::text AS since FROM "_bf_hist_${CUSTOMERS.id}" WHERE code = 'c2'`), [{ since: '2026-01-05' }]);

    await withEnv({ STUDIO_WH_PARTS_MIN_ROWS: '1', STUDIO_WH_PARTS_MAX_SHARE: '0' }, async () => {
        await writeRaw(CUSTOMERS_RAW, 'c1', { code: 'c1', region: 'east', since: '2026-01-01' }, w.runNo());
        const parts = await w.refresh(CUSTOMERS.id);
        done(parts);
        assert.equal(parts.refreshMode.mode, 'parts', parts.refreshMode.text);
    });
    assert.deepEqual(await history(), [
        { code: 'c1', region: 'north', open_start: true, open_end: false, cur: false },
        { code: 'c1', region: 'east', open_start: false, open_end: true, cur: true },
        { code: 'c2', region: 'south', open_start: true, open_end: true, cur: true },
    ]);
    const [closed] = await wh.query(`SELECT "_bf_valid_to" AS t FROM "_bf_hist_${CUSTOMERS.id}" WHERE code = 'c1' AND NOT "_bf_current"`);
    const [opened] = await wh.query(`SELECT "_bf_valid_from" AS f FROM "_bf_hist_${CUSTOMERS.id}" WHERE code = 'c1' AND "_bf_current"`);
    assert.equal(String(closed.t), String(opened.f), 'the new period starts where the old one ended');

    // A whole refresh after a change writes one more period, and the erase register knows the table.
    await writeRaw(CUSTOMERS_RAW, 'c1', { code: 'c1', region: 'west', since: '2026-01-01' }, w.runNo());
    done(await w.refresh(CUSTOMERS.id));
    assert.equal((await history()).filter((r) => r.code === 'c1').length, 3);
    assert.deepEqual(phaseGateFindings(await wh.schemaTables(), w.model), []);

    // An erase reaches the history whatever the setting says now (a table left by an earlier switch).
    const settingOff = { ...w.model, tables: w.model.tables.map((t) => (t.id === CUSTOMERS.id ? { ...t, history: undefined } : t)) };
    await wh.transaction(wh.app, async (run) => {
        await ensureHiddenTables(run);
        await eraseSubjectIn(run, { id: CUSTOMERS_RAW.id, key: CUSTOMERS_RAW.key, subjectFields: ['code'], model: settingOff }, 'c1', [], { value: 'c1', fields: ['code'] });
    });
    assert.deepEqual((await history()).filter((r) => r.code === 'c1'), [], 'the erased thing has no period left');

    // Switching history off removes the history table, through the migration of the save.
    const before = w.model;
    const off = await setHistory(wh.app, CUSTOMERS.id, { columns: [] }, 'u1', w.deps);
    assert.equal(off.jobId, null);
    assert.equal(w.model.tables.find((t) => t.id === CUSTOMERS.id).history, undefined);
    for (const sql of migrationPlan(before, w.model, { dialect: 'pg' })) await wh.transaction(wh.app, (run) => run(sql));
    assert.equal((await wh.schemaTables()).includes(`_bf_hist_${CUSTOMERS.id}`), false, 'no history is kept any more');
    assert.deepEqual(phaseGateFindings(['_bf_hist_tbl_gone01', `_bf_hist_${CUSTOMERS.id}`], w.model), ['_bf_hist_tbl_gone01'], 'a history table of no model table has no erase path');
});

test('history with a change date: the first refresh backfills it, and a measure reads a region as it was then', async () => {
    await wh.open();
    const w = world();
    await writeRaw(CUSTOMERS_RAW, 'c1a', { code: 'c1', region: 'north', since: '2025-06-01' }, 1);
    await writeRaw(CUSTOMERS_RAW, 'c1b', { code: 'c1', region: 'south', since: '2026-02-01' }, 1);
    await writeRaw(CUSTOMERS_RAW, 'c2a', { code: 'c2', region: 'west', since: '2025-01-01' }, 1);
    await writeRaw(ORDERS_RAW, 'o1', { customer: 'c1', day: '2026-01-15', amount: 100 }, 1);
    await writeRaw(ORDERS_RAW, 'o2', { customer: 'c1', day: '2026-03-01', amount: 50 }, 1);
    await writeRaw(ORDERS_RAW, 'o3', { customer: 'c2', day: '2026-03-02', amount: 7 }, 1);
    await setHistory(wh.app, CUSTOMERS.id, { columns: ['region'], changedOn: 'since' }, 'u1', w.deps);
    done(await w.refresh(CUSTOMERS.id));
    done(await w.refresh(ORDERS.id));

    const rows = await wh.query(`SELECT code, region, CAST("_bf_valid_from" AS date)::text AS f, CAST("_bf_valid_to" AS date)::text AS t, "_bf_current" AS cur FROM "_bf_hist_${CUSTOMERS.id}" WHERE code IS NOT NULL ORDER BY code, "_bf_valid_from" NULLS FIRST`);
    assert.deepEqual(rows, [
        { code: 'c1', region: 'north', f: null, t: '2026-02-01', cur: false },
        { code: 'c1', region: 'south', f: '2026-02-01', t: null, cur: true },
        { code: 'c2', region: 'west', f: null, t: null, cur: true },
    ]);

    const now = await w.measure({ measures: ['revenue'], by: [{ path: 'customer.region', as: 'region' }] });
    assert.deepEqual(now, [{ region: 'south', revenue: 150 }, { region: 'west', revenue: 7 }]);
    const then = await w.measure({ measures: ['revenue_then'], by: [{ path: 'customer.region', as: 'region' }] });
    assert.deepEqual(then, [{ region: 'north', revenue_then: 100 }, { region: 'south', revenue_then: 50 }, { region: 'west', revenue_then: 7 }]);
    assert.throws(() => compileMeasureQuery(w.model, { measures: ['revenue', 'revenue_then'] }, OWNER), /separate queries/);
});

test('a picture every month: a rerun replaces this period, older periods stay, retention keeps the latest; a sum takes the last period', async () => {
    await wh.open();
    const w = world();
    await writeRaw(STOCK_RAW, 'a', { sku: 'a', qty: 10 }, 1);
    await writeRaw(STOCK_RAW, 'b', { sku: 'b', qty: 5 }, 1);
    done(await w.refresh(STOCK.id));
    const made = await makePicture(wh.app, { from: STOCK.id, every: 'month' }, 'u1', w.deps);
    const pic = w.model.tables.find((t) => t.id === made.tableId);
    assert.deepEqual(pic.recipe.steps, [{ from: STOCK.id }, { picture: { every: 'month' } }]);
    assert.deepEqual(pic.checks[0], { kind: 'grain', fields: ['picture_of', 'period'], severity: 'block' });
    done(await w.refresh(made.tableId));
    const count = async () => (await wh.query(`SELECT count(*)::int AS n FROM "${pic.key}"`))[0].n;
    assert.equal(await count(), 2);
    // A data-ready trigger hears the rows of this period that changed, never the older periods.
    const heard = () => w.heard.filter((e) => e.tableId === made.tableId).map((e) => e.changed);

    // A rerun within the period gives the same picture, with the values of now.
    await writeRaw(STOCK_RAW, 'a', { sku: 'a', qty: 12 }, w.runNo());
    done(await w.refresh(STOCK.id));
    done(await w.refresh(made.tableId));
    assert.equal(await count(), 2, 'a rerun replaces the period');
    assert.deepEqual((await wh.query(`SELECT sku, qty FROM "${pic.key}" ORDER BY sku`)).map((r) => [r.sku, Number(r.qty)]), [['a', 12], ['b', 5]]);

    // Pictures of three months before stay as they were taken.
    for (const [month, qty] of [['2025-01-01', 1], ['2025-02-01', 2], ['2025-03-01', 3]]) {
        await wh.transaction(wh.app, (run) => run(`INSERT INTO "${pic.key}" (id, created_at, updated_at, sku, qty, period, picture_of) VALUES (?, NOW(), NOW(), 'a', ?, CAST(? AS date), 'x')`, [`old@${month}`, qty, month]));
    }
    done(await w.refresh(made.tableId));
    assert.equal(await count(), 5);
    assert.deepEqual(heard(), [2, 1], 'a rerun of the period with the same rows changes nothing');

    // A sum over the picture takes the last period: per month each month's picture, in total the latest.
    w.model = { ...w.model, measures: [...w.model.measures, { id: 'msr_stk004', key: 'stock_qty', table: pic.key, agg: { fn: 'sum', field: 'qty' }, dateField: 'period' }] };
    assert.deepEqual(await w.measure({ measures: ['stock_qty'] }), [{ stock_qty: 17 }]);
    const perMonth = await w.measure({ measures: ['stock_qty'], by: [{ date: 'period', level: 'month' }] });
    assert.deepEqual(perMonth.slice(0, 3).map((r) => r.stock_qty), [1, 2, 3]);
    assert.equal(perMonth.at(-1).stock_qty, 17);
    const perYear = await w.measure({ measures: ['stock_qty'], by: [{ date: 'period', level: 'year' }] });
    assert.equal(perYear[0].stock_qty, 3, 'a year of pictures is its last month');

    // This period's picture moved back in time: the next refresh takes a new period, and only its rows changed.
    await wh.transaction(wh.app, (run) => run(`UPDATE "${pic.key}" SET period = DATE '2024-12-01', id = picture_of || '@2024-12-01' WHERE picture_of <> 'x'`));
    done(await w.refresh(made.tableId));
    assert.equal(await count(), 7);
    assert.deepEqual(heard(), [2, 1, 2], 'a new period changes its own rows');

    await withEnv({ STUDIO_WH_PICTURE_KEEP_PERIODS: '2' }, async () => { done(await w.refresh(made.tableId)); });
    const periods = await wh.query(`SELECT DISTINCT period::text AS p FROM "${pic.key}" ORDER BY 1`);
    assert.equal(periods.length, 2, 'the latest two periods are kept');
    assert.equal(periods[0].p, '2025-03-01');
    assert.deepEqual(phaseGateFindings(await wh.schemaTables(), w.model), []);
});

test('a table in between: each order counts once in every segment of its customer, and never twice in a total', async () => {
    await wh.open();
    const w = world();
    await writeRaw(CUSTOMERS_RAW, 'c1', { code: 'c1', region: 'north', since: '2026-01-01' }, 1);
    await writeRaw(CUSTOMERS_RAW, 'c2', { code: 'c2', region: 'south', since: '2026-01-01' }, 1);
    await writeRaw(ORDERS_RAW, 'o1', { customer: 'c1', day: '2026-01-15', amount: 100 }, 1);
    await writeRaw(ORDERS_RAW, 'o2', { customer: 'c1', day: '2026-01-16', amount: 50 }, 1);
    await writeRaw(ORDERS_RAW, 'o3', { customer: 'c2', day: '2026-01-17', amount: 200 }, 1);
    await writeRaw(SEGMENTS_RAW, 's1', { code: 'c1', segment: 'retail' }, 1);
    await writeRaw(SEGMENTS_RAW, 's2', { code: 'c1', segment: 'online' }, 1);
    await writeRaw(SEGMENTS_RAW, 's3', { code: 'c2', segment: 'online' }, 1);
    await writeRaw(SEGMENTS_RAW, 's4', { code: 'c2', segment: 'online' }, 1);
    for (const t of [CUSTOMERS, ORDERS, SEGMENTS]) done(await w.refresh(t.id));

    const path = 'customer.customer_segment.segment';
    assert.throws(() => compileMeasureQuery(w.model, { measures: ['revenue'], by: [{ path }] }, OWNER), /unknown field|no single relation/, 'not a table in between yet');
    await assert.rejects(setBridge(wh.app, ORDERS.id, { bridge: true }, 'u1', w.deps), /exactly two/);
    // A table in between links to two tables: the segment becomes a link to a table of segments.
    const segTable = { id: 'tbl_seg092', key: 'segments', name: 'Segments', layer: 'model', access: MODEL_ACCESS,
        recipe: { steps: [{ from: SEGMENTS_RAW.id }, { entity: { key: ['segment'], columns: [], rule: 'common' } }], refresh: 'manual' }, fields: fieldsOf([['segment', 'text']]) };
    w.model = { ...w.model, tables: [...w.model.tables.map((t) => (t.id === SEGMENTS.id
        ? { ...t, fields: t.fields.map((f) => (f.key === 'segment' ? { ...f, type: 'relation', relation: { table: segTable.id, on: 'segment', fk: false } } : f)) } : t)), segTable] };
    await wh.transaction(wh.app, (run) => run('CREATE TABLE "segments" (id TEXT PRIMARY KEY, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ, created_by TEXT, org_id TEXT, segment TEXT)'));
    done(await w.refresh(segTable.id));
    await setBridge(wh.app, SEGMENTS.id, { bridge: true }, 'u1', w.deps);
    assert.equal(w.model.tables.find((t) => t.id === SEGMENTS.id).bridge, true);

    const bySegment = await w.measure({ measures: ['revenue', 'order_count'], by: [{ path: `${path}.segment`, as: 'segment' }] });
    assert.deepEqual(bySegment, [{ segment: 'online', revenue: 350, order_count: 3 }, { segment: 'retail', revenue: 150, order_count: 2 }],
        'an order of a customer in two segments counts in each; a pair listed twice counts once');
    const total = await w.measure({ measures: ['revenue', 'order_count'], filters: [{ path: `${path}.segment`, op: 'in', value: ['online', 'retail'] }] });
    assert.deepEqual(total, [{ revenue: 350, order_count: 3 }], 'the total never counts an order twice');
});

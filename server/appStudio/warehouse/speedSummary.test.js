'use strict';

/**
 * Summary proposals (speedSummary.mts, from the learning job speedLearn.mts): a slow, frequent measure
 * question that reads most of a large model table gets a costed proposal (a summary by its splits and
 * its date per period, its estimated rows, refresh cost and answer time); a small table, a question a
 * summary already answers, one the same proposal covers, a split by a link, a summary that would not
 * shrink the table and a pipeline question get none.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/speedSummary.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { decideSummary, summaryDefFor, estimateRows } = require('./speedSummary.mts');
const { learnOnce } = require('./speedLearn.mts');

const SUMMARY_LIMITS = { minRows: 1_000_000, minShrink: 10 };
const LIMITS = { minMisses: 3, minRows: 50_000, minDistinct: 20, maxPerTable: 5, autoMaxRows: 10_000_000, unusedDays: 30, summary: SUMMARY_LIMITS };
const ROWS = 5_000_000;

const LINES = { id: 'tbl_lines1', key: 'lines', name: 'Lines', layer: 'model', recipe: { steps: [{ from: 'tbl_raw001' }] },
    fields: [
        { id: 'fld_reg1', key: 'region', name: 'Region', type: 'text' },
        { id: 'fld_sta1', key: 'status', name: 'Status', type: 'text' },
        { id: 'fld_ord1', key: 'ordered_on', name: 'Ordered on', type: 'date' },
        { id: 'fld_amt1', key: 'amount', name: 'Amount', type: 'number' },
        { id: 'fld_cus1', key: 'customer', name: 'Customer', type: 'relation', relation: { table: 'tbl_cust01' } },
    ] };
const MODEL = { modelVersion: 2, tables: [LINES], measures: [{ id: 'msr_rev1', key: 'revenue', table: 'lines', agg: { fn: 'sum', field: 'amount' }, dateField: 'ordered_on' }] };
const STATS = new Map([
    ['region', { distinct: 12, nullShare: 0 }],
    ['status', { distinct: 4, nullShare: 0.1 }],
    ['ordered_on', { distinct: 1800, nullShare: 0, low: '2021-01-01', high: '2025-12-31' }],
    ['customer', { distinct: 40000, nullShare: 0 }],
]);

const shapeRow = (s, counts = {}) => ({
    shapeHash: 'h1', appId: 'app-1', orgId: null, tableId: LINES.id, asked: 60, cached: 0, slow: 40, stopped: 0, timed: 60, p50Ms: 3200, p95Ms: 6100,
    firstSeen: null, lastSeen: null, ...counts,
    shape: { v: 1, kind: 'measure', table: LINES.id, filters: [], group: [], sort: [], join: [], ...s },
});
const decide = (shape, o = {}) => decideSummary({ shape, rows: ROWS, stats: STATS, model: MODEL, table: LINES, proposed: [], limits: SUMMARY_LIMITS, ...o });

const BY_MONTH_REGION = shapeRow({ group: ['ordered_on', 'region'], grain: 'month' });

test('a slow, frequent question on a large table gets a costed summary proposal', () => {
    const v = decide(BY_MONTH_REGION);
    assert.deepEqual([v.decision, v.reason], ['proposed', 'summary']);
    assert.deepEqual(v.detail.summary, { by: ['region'], date: { field: 'ordered_on', level: 'month' } });
    // 12 regions × 61 months (the first and last month of the histogram included).
    assert.equal(v.detail.estRows, 732);
    assert.equal(v.detail.rows, ROWS);
    assert.equal(v.detail.refreshSeconds, 3);
    assert.equal(v.detail.estMs, 50, 'the estimate never goes below the floor');
    assert.deepEqual([v.detail.asked, v.detail.slow, v.detail.p50Ms], [60, 40, 3200]);
});

test('a range filter on the date keeps it per day; a null share counts one value more', () => {
    const def = summaryDefFor(shapeRow({ group: ['status'], filters: [{ col: 'ordered_on', op: 'range' }] }).shape, LINES);
    assert.deepEqual(def, { by: ['status'], date: { field: 'ordered_on', level: 'day' } });
    assert.equal(estimateRows(def, STATS, ROWS), 5 * 1826);
});

test('no proposal for a small table, a pipeline question, a question that is not a measure or a picture in time', () => {
    assert.equal(decide(BY_MONTH_REGION, { rows: 200_000 }), null);
    assert.equal(decide(shapeRow({ group: ['region'], pipeline: true })), null);
    assert.equal(decide(shapeRow({ kind: 'rows', group: ['region'] })), null);
    assert.equal(decide(BY_MONTH_REGION, { limits: { minRows: Infinity, minShrink: 10 } }), null, 'STUDIO_SPEED_SUMMARY_MIN_ROWS=0 proposes none');
    assert.equal(decide(BY_MONTH_REGION, { table: { ...LINES, recipe: { steps: [{ from: 'tbl_raw001' }, { picture: { every: 'month' } }] } } }), null, 'a picture in time does not add up');
});

test('left, with its reason: answered already, proposed already, a link, too little shrink, no statistics', () => {
    const summary = { id: 'tbl_sum001', key: 'lines_by_month', name: 'Lines · month × Region', layer: 'model',
        recipe: { summary: true, refresh: 'after_upstream', steps: [{ from: LINES.id }, { derive: { ordered_on_day: "date_trunc('day', ordered_on)" } }, { group: { by: ['region', 'ordered_on_day'], aggregates: { rows: 'count()' } } }] },
        fields: [{ id: 'fld_x1', key: 'region', type: 'text' }, { id: 'fld_x2', key: 'ordered_on_day', type: 'date' }, { id: 'fld_x3', key: 'rows', type: 'number' }] };
    const withSummary = { ...MODEL, tables: [LINES, summary] };
    assert.equal(decide(BY_MONTH_REGION, { model: withSummary }).reason, 'summary_exists', 'a day summary answers months');

    const proposed = [{ summary: { by: ['region'], date: { field: 'ordered_on', level: 'month' } } }];
    assert.equal(decide(BY_MONTH_REGION, { proposed }).reason, 'summary_pending');
    assert.equal(decide(shapeRow({ group: ['region'], join: ['customer'] })).reason, 'summary_link');
    assert.equal(decide(shapeRow({ group: ['ordered_on', 'region'], filters: [{ col: 'status', op: 'eq' }], grain: 'day' }), { stats: new Map([...STATS, ['ordered_on', { distinct: 1800, nullShare: 0, low: '2000-01-01', high: '2025-12-31' }]]), rows: 1_100_000 }).reason, 'summary_no_shrink');
    assert.equal(decide(shapeRow({ group: ['country'] }), { table: { ...LINES, fields: [...LINES.fields, { id: 'fld_cty1', key: 'country', type: 'text' }] } }).reason, 'no_statistics');
});

test('the learning job writes the proposal for a question an index does not help, and not for a small table', async () => {
    const run = async (rows) => {
        const put = [];
        const store = {
            slowShapes: async () => [BY_MONTH_REGION], decisionsByKind: async () => [], decisionsOf: async () => [],
            shapesOf: async () => [BY_MONTH_REGION], putDecision: async (d) => { put.push(d); },
            resetDurations: async () => {}, dropDecision: async () => {},
        };
        const statsRows = [...STATS].map(([attname, st]) => ({ attname, n_distinct: st.distinct, null_frac: st.nullShare, bounds: st.low ? `{${st.low},${st.high}}` : null }));
        const deps = {
            store, getApp: async () => ({ id: 'app-1', userId: 'u1', organizationId: null }), getModel: async () => MODEL,
            rowCounts: async () => ({ lines: rows }),
            read: async (_app, sql) => (sql.includes('pg_stats') ? statsRows : []),
        };
        await learnOnce(deps, LIMITS);
        return put;
    };
    const large = await run(ROWS);
    assert.equal(large.length, 1);
    assert.deepEqual([large[0].decision, large[0].reason, large[0].index, large[0].decidedBy], ['proposed', 'summary', null, 'product']);
    assert.deepEqual(large[0].detail.summary, { by: ['region'], date: { field: 'ordered_on', level: 'month' } });

    const small = await run(200_000);
    assert.equal(small.length, 1);
    assert.notEqual(small[0].reason, 'summary', 'a small table keeps the index verdict');
});

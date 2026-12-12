'use strict';

/**
 * What the check before publication and a test round say of the data side: a changed recipe or measure
 * that reads a table above STUDIO_APP_GOLIVE_SCAN_ROWS rows is a line with that count (a warning, not a
 * stop); one without a test of its own is another; the coverage row per recipe and measure and the tests
 * of what changed (they run in the fast round) are in the impact; the checks of a model table are lines
 * of their own that no verdict reads.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { dataAdviceLines, dataCoverageRows, changedDataTargets } = require('./scanWarning.mts');
const { computeImpact } = require('./impact.mts');
const { tableCheckLines } = require('./tableChecks.mts');

const RAW = { id: 'tbl_raw001', key: 'sales_raw', name: 'Sales (raw)', layer: 'raw', fields: [{ id: 'fld_a0e001', key: 'region', type: 'text' }, { id: 'fld_a0e002', key: 'amount', type: 'number' }] };
const ORDERS = { id: 'tbl_ord001', key: 'orders', name: 'Orders', fields: [{ id: 'fld_c0e001', key: 'amount', type: 'number' }] };
const recipe = (min) => ({ steps: [{ from: 'tbl_raw001' }, { filter: { match: 'all', filters: [{ field: 'amount', op: 'gt', value: min }] } }], refresh: 'manual' });
const MODEL_TABLE = (min) => ({ id: 'tbl_mod001', key: 'sales', name: 'Sales', layer: 'model', recipe: recipe(min), fields: [{ id: 'fld_b0e001', key: 'region', type: 'text' }, { id: 'fld_b0e002', key: 'amount', type: 'number' }] });
const MEASURE = (field) => ({ id: 'msr_000001', key: 'revenue', name: 'Revenue', table: 'orders', agg: { fn: 'sum', field } });
const model = (min, field = 'amount') => ({ modelVersion: 2, tables: [RAW, MODEL_TABLE(min), ORDERS], measures: [MEASURE(field)] });
const ROWS = { sales_raw: 250000, orders: 10 };
const SALES_TEST = { kind: 'recipe', target: { table: 'sales' } };

test('a changed recipe over a big table is a warning with the row count, and so is a changed recipe without a test', () => {
    const lines = dataAdviceLines(model(0), model(1), ROWS, [], 100000);
    assert.deepEqual(lines.map((l) => l.code).sort(), ['scan_warning_recipe', 'untested_recipe']);
    const scan = lines.find((l) => l.code === 'scan_warning_recipe');
    assert.match(scan.text, /250,000 rows/);
    assert.equal(scan.need, 'info', 'a line that needs nothing: a warning, never a stop');
    assert.deepEqual(dataAdviceLines(model(0), model(1), ROWS, [SALES_TEST], 100000).map((l) => l.code), ['scan_warning_recipe']);
    assert.deepEqual(dataAdviceLines(model(0), model(1), ROWS, [SALES_TEST], 0), [], '0 = never');
    assert.deepEqual(dataAdviceLines(model(1), model(1), ROWS, [], 100000), [], 'an unchanged recipe says nothing');
});

test('a changed measure without a test is a line; a measure over a small table needs no scan line', () => {
    const changed = { ...model(1), measures: [{ ...MEASURE('amount'), where: [{ field: 'amount', op: 'gt', value: 1 }] }] };
    const lines = dataAdviceLines(model(1), changed, ROWS, [], 100000);
    assert.deepEqual(lines.map((l) => l.code), ['untested_measure']);
    assert.match(lines[0].text, /Revenue/);
});

test('the impact says which recipes and measures a test is about, and runs the tests of what changed in the fast round', () => {
    const tests = [
        { id: 't1', name: 'recipe test', kind: 'recipe', target: { table: 'sales' } },
        { id: 't2', name: 'measure test', kind: 'measure', target: { measure: 'revenue' } },
        { id: 't3', name: 'other measure', kind: 'measure', target: { measure: 'nothing' } },
    ];
    const impact = computeImpact({ publishedDef: {}, publishedModel: model(0), def: {}, model: model(1), tests });
    assert.deepEqual(dataCoverageRows(model(0), model(1), tests).map((row) => [row.kind, row.key, row.changed, row.tested]), [['recipe', 'sales', true, true], ['measure', 'revenue', false, true]]);
    assert.deepEqual(impact.dataCoverage.map((row) => row.key), ['sales', 'revenue']);
    assert.deepEqual(impact.affected.tests.map((x) => x.id), ['t1'], 'only the test of what changed');
    assert.deepEqual([...changedDataTargets(model(0), model(1)).recipe], ['sales']);
});

test('a recipe test that also wrote the changed table is listed once', () => {
    const tests = [{ id: 't1', name: 'recipe test', kind: 'recipe', target: { table: 'sales' }, touch: { writes: ['tbl_mod001', 'sales'] } }];
    const impact = computeImpact({ publishedDef: {}, publishedModel: model(0), def: {}, model: model(1), tests });
    assert.deepEqual(impact.affected.tests.map((x) => x.id), ['t1']);
});

test('the checks of a model table are a line of their own: how the last refresh ended, counts only', async () => {
    const withChecks = { ...model(1), tables: [RAW, { ...MODEL_TABLE(1), checks: [{ kind: 'row_count', min: 1, severity: 'block' }] }, ORDERS] };
    const run = (over) => ({ tableId: 'tbl_mod001', status: 'failed', errorCode: 'check_held', error: '1 check(s) failed: the number of rows is outside its range.', endedAt: '2026-12-11T10:00:00Z', ...over });
    const app = { id: 'app1', userId: 'u1' };
    const waiting = async () => new Set(['_bf_next_tbl_mod001']);
    const held = await tableCheckLines(app, withChecks, async () => [run({})], waiting);
    assert.deepEqual(held.map((l) => [l.name, l.status, l.checks]), [['sales', 'held', 1]]);
    assert.match(held[0].text, /outside its range/);
    assert.equal((await tableCheckLines(app, withChecks, async () => [run({ status: 'done', errorCode: 'check_warned' })], waiting))[0].status, 'warned');
    assert.equal((await tableCheckLines(app, withChecks, async () => [run({ status: 'done', errorCode: null, error: null })], waiting))[0].status, 'ok');
    assert.equal((await tableCheckLines(app, withChecks, async () => [], waiting))[0].status, 'never_run');
    assert.deepEqual(await tableCheckLines(app, model(1), async () => [], waiting), [], 'no checks, no line');
    assert.deepEqual(await tableCheckLines(app, withChecks, async () => { throw new Error('no queue'); }, waiting), [], 'without a queue, no line');
});

test('held rows the owner turned down are no longer held: the line is the refresh that swapped before, as in the model panel', async () => {
    const withChecks = { ...model(1), tables: [RAW, { ...MODEL_TABLE(1), checks: [{ kind: 'row_count', min: 1, severity: 'block' }] }, ORDERS] };
    const app = { id: 'app1', userId: 'u1' };
    const runs = async () => [
        { tableId: 'tbl_mod001', status: 'failed', errorCode: 'check_held', error: '1 check(s) failed.', endedAt: '2026-12-11T10:00:00Z' },
        { tableId: 'tbl_mod001', status: 'done', errorCode: null, error: null, endedAt: '2026-12-10T10:00:00Z' },
    ];
    const gone = await tableCheckLines(app, withChecks, runs, async () => new Set());
    assert.deepEqual(gone.map((l) => [l.status, l.text, l.at]), [['ok', null, '2026-12-10T10:00:00Z']]);
    const waiting = await tableCheckLines(app, withChecks, runs, async () => new Set(['_bf_next_tbl_mod001']));
    assert.equal(waiting[0].status, 'held');
});

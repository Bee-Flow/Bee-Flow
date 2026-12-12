'use strict';

/**
 * The variants earlier versions saved as datasets are read as switches of their measure, and
 * nothing stored changes: the datasets stay, so a chart that points at one keeps its number. A
 * dataset that is no switch (a quarter to date, a filter, another date) stays a view of its own;
 * a measure saved with switches of its own keeps its own list.
 */

const { test, before } = require('node:test');
const assert = require('node:assert/strict');

/** @type {any} */
let fold;
before(async () => { fold = await import('./measureVariantFold.mts'); });

const model = (extra = {}) => ({
    tables: [],
    measures: [
        { id: 'msr_000301', key: 'revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'ordered_on', ...extra },
        { id: 'msr_000302', key: 'paid', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'ordered_on', versionOf: 'revenue' },
    ],
});
const saved = (id, entry, more = {}) => ({ id, name: `View ${id}`, descriptor: { kind: 'measures', measures: [entry], by: [{ date: 'ordered_on', level: 'month' }], ...more } });

const DATASETS = [
    saved('ds_py', { measure: 'revenue', variant: { compare: 'previousYear' } }),
    saved('ds_ytd', { measure: 'revenue', variant: { accumulate: 'ytd' } }),
    saved('ds_pct', { measure: 'revenue', variant: { compare: 'previousYear', as: 'changePct' } }),
    saved('ds_qtd', { measure: 'revenue', variant: { accumulate: 'qtd' } }),
    saved('ds_filtered', { measure: 'revenue', variant: { accumulate: 'mtd' } }, { filters: [{ field: 'status', op: 'eq', value: 'paid' }] }),
    { id: 'ds_other_date', name: 'Other date', descriptor: { kind: 'measures', measures: [{ measure: 'revenue', variant: { accumulate: 'mtd' } }], by: [{ date: 'shipped_on', level: 'month' }] } },
    saved('ds_version', { measure: 'paid', variant: { compare: 'previousYear' } }),
    saved('ds_unknown', { measure: 'gone', variant: { compare: 'previousYear' } }),
    { id: 'ds_table', name: 'Plain', descriptor: { tableId: 'tbl_1' } },
];

test('old variant datasets that are a switch are read as the measure\'s switches; the rest stay views', () => {
    const before = JSON.stringify(DATASETS);
    const out = fold.legacyVariantFold(model(), DATASETS);
    assert.deepEqual(Object.keys(out), ['revenue']);
    assert.deepEqual(out.revenue.variants, ['lastYear', 'yearToDate', 'changeLastYearPct']);
    assert.deepEqual(out.revenue.datasets.map((d) => [d.id, d.time]), [['ds_py', 'lastYear'], ['ds_ytd', 'yearToDate'], ['ds_pct', 'changeLastYearPct']]);
    assert.equal(JSON.stringify(DATASETS), before, 'nothing stored is changed: every chart keeps its dataset');
});

test('a measure saved with switches of its own keeps them; the fold only names the matching datasets', () => {
    const out = fold.legacyVariantFold(model({ variants: ['monthToDate'] }), DATASETS);
    assert.deepEqual(out.revenue.variants, ['monthToDate']);
    assert.equal(out.revenue.datasets.length, 3);
    const off = fold.legacyVariantFold(model({ variants: [] }), DATASETS);
    assert.deepEqual(off.revenue.variants, [], 'switched off by hand stays off');
});

test('a measure without a date of its own folds a dataset over any date', () => {
    const m = model();
    delete m.measures[0].dateField;
    assert.deepEqual(fold.legacyVariantFold(m, DATASETS).revenue.variants, ['lastYear', 'monthToDate', 'yearToDate', 'changeLastYearPct']);
});

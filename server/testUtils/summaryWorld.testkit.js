// @typecheck
'use strict';

/**
 * A fact model table with two summary tables of it, on Postgres (PGlite), for the tests that answer
 * a measure from a summary (core/dataEngine/measures/summaryChoice.test.js, appStudio/measureRead):
 *
 *   sales (model table: region, status, note, sold_on, amount, customer)
 *   sales_by_day     per day, region, status and customer
 *   sales_by_month   per month and region
 *
 * Roles: "manager" reads every sale, "rep" only the sales it made (a row rule). The summaries are
 * filled from their own recipes, as their refresh fills them.
 *
 *   const { world, model } = await openSummaryWorld();     // world as openMeasureWorld gives it
 */

const { openMeasureWorld } = require('./measureWorld.testkit');

const READ_ALL = { read: 'all', create: true, update: 'all', delete: 'all' };

const CUSTOMERS = { id: 'tbl_cus001', key: 'customers', name: 'Customers',
    fields: [{ id: 'fld_cusnm', key: 'name', name: 'Name', type: 'text' }, { id: 'fld_cusrg', key: 'region', name: 'Region', type: 'text' }],
    access: { default: 'none', roles: { manager: READ_ALL } } };
const SALES = { id: 'tbl_sal001', key: 'sales', name: 'Sales', layer: 'model',
    recipe: { steps: [{ from: 'tbl_cus001' }] },
    fields: [
        { id: 'fld_salrg', key: 'region', name: 'Region', type: 'text' },
        { id: 'fld_salst', key: 'status', name: 'Status', type: 'text' },
        { id: 'fld_salnt', key: 'note', name: 'Note', type: 'text' },
        { id: 'fld_salon', key: 'sold_on', name: 'Sold on', type: 'date' },
        { id: 'fld_salam', key: 'amount', name: 'Amount', type: 'number' },
        { id: 'fld_salcu', key: 'customer', name: 'Customer', type: 'text' },
    ],
    access: { default: 'none', roles: { manager: READ_ALL, rep: { read: 'own' } } } };

const AGGS = { rows: 'count()', sum_amount: 'sum(amount)', count_amount: 'count(amount)', min_amount: 'min(amount)', max_amount: 'max(amount)' };
const aggFields = (p) => [
    { id: `${p}_rows`, key: 'rows', type: 'number' }, { id: `${p}_sum`, key: 'sum_amount', type: 'number' },
    { id: `${p}_cnt`, key: 'count_amount', type: 'number' }, { id: `${p}_min`, key: 'min_amount', type: 'number' },
    { id: `${p}_max`, key: 'max_amount', type: 'number' },
];
const LOCKED = { default: 'none', roles: {} };

/** Per day, region, status and customer. */
const BY_DAY = { id: 'tbl_sday01', key: 'sales_by_day', name: 'Sales · day', layer: 'model', access: LOCKED,
    recipe: { refresh: 'after_upstream', summary: true, steps: [
        { from: 'tbl_sal001' },
        { derive: { sold_on_day: "date_trunc('day', sold_on)" } },
        { group: { by: ['region', 'status', 'customer', 'sold_on_day'], aggregates: AGGS } },
    ] },
    fields: [
        { id: 'fdy_rg', key: 'region', type: 'text' }, { id: 'fdy_st', key: 'status', type: 'text' },
        { id: 'fdy_cu', key: 'customer', type: 'text' },
        { id: 'fdy_on', key: 'sold_on_day', type: 'date' }, ...aggFields('fdy'),
    ] };
/** Per month and region. */
const BY_MONTH = { id: 'tbl_smon01', key: 'sales_by_month', name: 'Sales · month × Region', layer: 'model', access: LOCKED,
    recipe: { refresh: 'after_upstream', summary: true, steps: [
        { from: 'tbl_sal001' },
        { derive: { sold_on_month: "date_trunc('month', sold_on)" } },
        { group: { by: ['region', 'sold_on_month'], aggregates: AGGS } },
    ] },
    fields: [{ id: 'fmo_rg', key: 'region', type: 'text' }, { id: 'fmo_on', key: 'sold_on_month', type: 'date' }, ...aggFields('fmo')] };

const MEASURES = [
    { id: 'msr_s01', key: 'total', table: 'sales', agg: { fn: 'sum', field: 'amount' }, dateField: 'sold_on' },
    { id: 'msr_s02', key: 'n', table: 'sales', agg: { fn: 'count' } },
    { id: 'msr_s03', key: 'n_amount', table: 'sales', agg: { fn: 'count', field: 'amount' } },
    { id: 'msr_s04', key: 'avg_amount', table: 'sales', agg: { fn: 'avg', field: 'amount' } },
    { id: 'msr_s05', key: 'low', table: 'sales', agg: { fn: 'min', field: 'amount' } },
    { id: 'msr_s06', key: 'high', table: 'sales', agg: { fn: 'max', field: 'amount' } },
    { id: 'msr_s07', key: 'paid_total', table: 'sales', agg: { fn: 'sum', field: 'amount' }, where: [{ field: 'status', op: 'eq', value: 'paid' }] },
    { id: 'msr_s08', key: 'paid_share', calc: 'paid_total / total' },
    { id: 'msr_s09', key: 'buyers', table: 'sales', agg: { fn: 'countDistinct', field: 'customer' } },
    { id: 'msr_s10', key: 'distinct_amounts', table: 'sales', agg: { fn: 'countDistinct', field: 'amount' } },
    { id: 'msr_s11', key: 'doubled', table: 'sales', agg: { fn: 'sum', expr: 'amount * 2' } },
    { id: 'msr_s12', key: 'avg_of_open', table: 'sales', agg: { fn: 'avg', field: 'amount' }, where: [{ field: 'status', op: 'eq', value: 'open' }] },
];

function modelWith(summaries) {
    return JSON.parse(JSON.stringify({
        modelVersion: 2,
        roles: [{ key: 'manager', name: 'Manager' }, { key: 'rep', name: 'Rep' }],
        tables: [CUSTOMERS, SALES, ...summaries],
        measures: MEASURES,
    }));
}

const day = (m, d) => `2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const SALE_ROWS = [];
{
    const regions = ['north', 'south', 'west'];
    const statuses = ['paid', 'open'];
    let i = 0;
    for (let m = 1; m <= 7; m += 1) {
        for (let d = 1; d <= 28; d += 4) {
            i += 1;
            SALE_ROWS.push({
                id: `sal_${i}`, region: regions[i % 3], status: statuses[i % 2], note: `n${i % 5}`, sold_on: day(m, d),
                amount: i % 7 === 0 ? null : (i * 37) % 101 + 0.25, customer: i % 4 === 0 ? null : `cus_${i % 3}`,
            });
        }
    }
}
const ROWS = {
    customers: [{ id: 'cus_0', name: 'Alpha', region: 'north' }, { id: 'cus_1', name: 'Bravo', region: 'south' }, { id: 'cus_2', name: 'Charlie', region: 'north' }],
    sales: SALE_ROWS,
};

/** Fill a summary from its recipe, as its refresh does. */
async function fill(world, table) {
    const { compileRecipe } = await import('../core/dataEngine/queryCompilerRecipe.mts');
    const compiled = compileRecipe(world.model, table, { access: () => ({ where: '1=1', params: [] }), rowIdKey: () => 'k'.repeat(64) });
    const cols = ['id', 'created_at', 'updated_at', 'created_by', ...compiled.fields.map((f) => f.key)];
    const list = cols.map((c) => `"${c}"`).join(', ');
    await world.engine.query(`INSERT INTO "${table.key}" (${list}, "org_id") SELECT ${list}, 'o1' FROM (${compiled.sql}) AS "q"`, compiled.params);
}

/** The world with both summaries filled. */
async function openSummaryWorld() {
    const model = modelWith([BY_DAY, BY_MONTH]);
    const world = await openMeasureWorld({ model, rows: /** @type {typeof import('./measureWorld.testkit').ROWS} */ (/** @type {unknown} */ (ROWS)) });
    await fill(world, model.tables[2]);
    await fill(world, model.tables[3]);
    return { world, model };
}

module.exports = { openSummaryWorld, modelWith, SALES, BY_DAY, BY_MONTH, AGGS, REP: Object.freeze({ role: 'rep', viewer: { id: 'u4' } }) };

'use strict';

/**
 * A measure query answered from a summary table gives the same rows as the fact table, on Postgres
 * (PGlite): totals, counts, averages, lowest and highest, with filters, splits, a calculation and a day
 * summary rolled up to months, quarters and years. A distinct count, a column the summary lacks, a
 * date condition the period cuts, a row rule, a pipeline query and a summary that is behind all
 * fall back to the fact table.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { OWNER, MANAGER } = require('../../../testUtils/measureWorld.testkit');
const { openSummaryWorld, modelWith, SALES, BY_MONTH, AGGS, REP } = require('../../../testUtils/summaryWorld.testkit');
const { chooseSummary, answeredFromOf } = require('./summaryChoice.mts');
const { summarySpecOf, summaryShapeErrors, coversLevel } = require('./summaryTables.mts');

let world;
let model;

before(async () => { ({ world, model } = await openSummaryWorld()); });
after(async () => { await world?.close(); });

const FRESH = { fresh: () => true };

/** The rows in a fixed order, numbers rounded past float noise. */
function normal(rows) {
    const round = (v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : (typeof v === 'string' && v !== '' && !Number.isNaN(Number(v)) && /\./.test(v) ? Math.round(Number(v) * 1e6) / 1e6 : v));
    const clean = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, round(v)])));
    return clean.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

/** The query on the fact table and through the choice step: the same rows, and which summary answered. */
async function both(query, who = OWNER, m = model) {
    const choice = chooseSummary(m, query, who, FRESH);
    const base = await world.run(query, who, m);
    if (!choice.summary || choice.fallback) return { choice, base: normal(base.rows) };
    const viaSummary = await world.run(choice.query, who, choice.model);
    assert.match(viaSummary.compiled.sql, new RegExp(`"${choice.summary.table.key}"`), 'the summary is read');
    assert.doesNotMatch(viaSummary.compiled.sql, /"sales"/, 'the fact table is not read');
    assert.deepEqual(normal(viaSummary.rows), normal(base.rows));
    return { choice, base: normal(base.rows) };
}

describe('summary tables: the shape', () => {
    it('reads the spec of a summary table and refuses another shape', () => {
        const spec = summarySpecOf(model, model.tables[2]);
        assert.deepEqual(spec.dims, ['region', 'status', 'customer']);
        assert.deepEqual(spec.date, { field: 'sold_on', col: 'sold_on_day', level: 'day' });
        assert.equal(spec.aggs.length, 5);
        assert.equal(summarySpecOf(model, SALES), null);
        const odd = { ...BY_MONTH, recipe: { ...BY_MONTH.recipe, steps: [{ from: 'tbl_sal001' }, { filter: 'amount > 1' }, { group: { by: ['region'], aggregates: AGGS } }] } };
        assert.equal(summarySpecOf(model, odd), null);
        assert.match(summaryShapeErrors(model, odd)[0], /is a summary/);
        assert.deepEqual(summaryShapeErrors(model, BY_MONTH), []);
    });

    it('rolls a day up to every period, a month to quarters and years, a week to weeks only', () => {
        assert.ok(['day', 'week', 'month', 'quarter', 'year'].every((l) => coversLevel('day', l)));
        assert.ok(coversLevel('month', 'year') && !coversLevel('month', 'week') && !coversLevel('week', 'month'));
    });
});

describe('summary tables: answering from a summary', () => {
    it('answers a total per region from the smallest summary that covers it', async () => {
        const { choice, base } = await both({ measures: ['total'], by: [{ field: 'region' }] });
        assert.equal(choice.summary.table.id, 'tbl_smon01');
        assert.equal(base.length, 3);
        assert.deepEqual(answeredFromOf(choice.summary), { tableId: 'tbl_smon01', name: 'Sales · month × Region', level: 'month', by: [{ key: 'region', name: 'Region' }] });
    });

    it('gives the same totals, counts, averages, lowest and highest per month', async () => {
        const { choice } = await both({ measures: ['total', 'n', 'n_amount', 'avg_amount', 'low', 'high'], by: [{ date: 'sold_on', level: 'month' }] });
        assert.equal(choice.summary.table.id, 'tbl_smon01');
    });

    for (const level of ['quarter', 'year']) {
        it(`rolls the month summary up to a ${level}`, async () => {
            const { choice } = await both({ measures: ['total', 'avg_amount', 'n'], by: [{ date: 'sold_on', level }, { field: 'region' }] });
            assert.equal(choice.summary.table.id, 'tbl_smon01');
        });
    }

    it('answers a week from the day summary (a month does not add up to weeks)', async () => {
        const { choice } = await both({ measures: ['total', 'n'], by: [{ date: 'sold_on', level: 'week' }] });
        assert.equal(choice.summary.table.id, 'tbl_sday01');
    });

    it('rolls the day summary up to months when only it covers the filter', async () => {
        const { choice } = await both({ measures: ['total', 'low', 'high', 'avg_amount'], by: [{ date: 'sold_on', level: 'month' }], filters: [{ field: 'status', op: 'eq', value: 'paid' }] });
        assert.equal(choice.summary.table.id, 'tbl_sday01');
    });

    it('keeps filters on splits and on whole periods, and any day condition on a day summary', async () => {
        const months = await both({ measures: ['total', 'n'], by: [{ field: 'region' }], filters: [{ field: 'sold_on', op: 'gte', value: '2026-02-01' }, { field: 'sold_on', op: 'lt', value: '2026-05-01' }, { field: 'region', op: 'in', value: ['north', 'west'] }] });
        assert.equal(months.choice.summary.table.id, 'tbl_smon01');
        const days = await both({ measures: ['total', 'n'], by: [{ field: 'region' }], filters: [{ field: 'sold_on', op: 'gte', value: '2026-02-10' }, { field: 'sold_on', op: 'lte', value: '2026-04-17' }] });
        assert.equal(days.choice.summary.table.id, 'tbl_sday01');
    });

    it('answers a measure with a where and a calculation over it', async () => {
        const { choice } = await both({ measures: ['paid_total', 'paid_share', 'avg_of_open'], by: [{ field: 'customer', as: 'who' }] });
        assert.equal(choice.summary.table.id, 'tbl_sday01');
    });

    it('answers a distinct count of a split column', async () => {
        const { choice } = await both({ measures: ['buyers'], by: [{ field: 'region' }] });
        assert.equal(choice.summary.table.id, 'tbl_sday01');
    });

    it('answers a manager who reads every row the same as the owner', async () => {
        const { choice } = await both({ measures: ['total', 'n'], by: [{ field: 'status' }] }, MANAGER);
        assert.equal(choice.summary.table.id, 'tbl_sday01');
    });
});

describe('summary tables: falling back to the fact table', () => {
    const fallback = (query, who = OWNER, m = model, o = FRESH) => chooseSummary(m, query, who, o).fallback;

    it('never answers a distinct count of a column that is not a split', async () => {
        assert.equal(fallback({ measures: ['distinct_amounts'], by: [{ field: 'region' }] }), 'distinct');
    });

    it('falls back for a column no summary keeps, and for a row expression', () => {
        assert.equal(fallback({ measures: ['total'], by: [{ field: 'note' }] }), 'columns');
        assert.equal(fallback({ measures: ['total'], filters: [{ field: 'note', op: 'eq', value: 'n1' }] }), 'columns');
        assert.equal(fallback({ measures: ['doubled'], by: [{ field: 'region' }] }), 'measure');
    });

    it('falls back for a date condition that cuts a period of the summary', () => {
        const monthOnly = modelWith([BY_MONTH]);
        assert.equal(fallback({ measures: ['total'], filters: [{ field: 'sold_on', op: 'lt', value: '2026-02-10' }] }, OWNER, monthOnly), 'columns');
        assert.equal(fallback({ measures: ['total'], filters: [{ field: 'sold_on', op: 'lte', value: '2026-02-01' }] }, OWNER, monthOnly), 'columns');
        assert.equal(fallback({ measures: ['total'], by: [{ date: 'sold_on', level: 'week' }] }, OWNER, monthOnly), 'columns');
        assert.equal(fallback({ measures: ['total'], filters: [{ field: 'sold_on', op: 'gte', value: '2026-02-01' }] }, OWNER, monthOnly), undefined);
    });

    it('falls back for a viewer under a row rule, and for a query the pipeline compiles', () => {
        assert.equal(fallback({ measures: ['total'], by: [{ field: 'region' }] }, REP), 'access');
        assert.equal(fallback({ measures: ['total'], by: [{ field: 'region' }], topN: { n: 1, measure: 'total' } }), 'pipeline');
    });

    it('never answers from a summary that is behind its fact table', async () => {
        const stale = chooseSummary(model, { measures: ['total'], by: [{ field: 'region' }] }, OWNER, { fresh: () => false });
        assert.equal(stale.fallback, 'stale');
        assert.equal(stale.summary.table.id, 'tbl_smon01');
        // The month summary is behind, the day summary is fresh: the day summary answers.
        const one = chooseSummary(model, { measures: ['total'], by: [{ field: 'region' }] }, OWNER, { fresh: (s) => s.table.id === 'tbl_sday01' });
        assert.equal(one.summary.table.id, 'tbl_sday01');
        assert.equal(one.fallback, undefined);
    });

    it('a table without summaries answers from itself', () => {
        assert.equal(fallback({ measures: ['total'] }, OWNER, modelWith([])), 'none');
    });

    it('a value as it was then, a path through a link and a picture in time read the table itself', () => {
        const then = { ...model, measures: [...model.measures, { id: 'msr_s13', key: 'total_then', table: 'sales', agg: { fn: 'sum', field: 'amount' }, dateField: 'sold_on', asOf: 'then' }] };
        assert.equal(fallback({ measures: ['total_then'], by: [{ field: 'region' }] }, OWNER, then), 'measure');
        assert.equal(fallback({ measures: ['total'], by: [{ path: 'region.name' }] }), 'columns');
        assert.equal(fallback({ measures: ['total'], filters: [{ path: 'customer.customer_segment.segment.name', op: 'eq', value: 'x' }] }), 'columns');
        const picture = modelWith([BY_MONTH]);
        const sales = picture.tables.find((t) => t.id === SALES.id);
        sales.recipe = { steps: [{ from: 'tbl_cus001' }, { picture: { every: 'month' } }] };
        assert.equal(summarySpecOf(picture, picture.tables.find((t) => t.id === BY_MONTH.id)), null);
        assert.match(summaryShapeErrors(picture, BY_MONTH)[0], /picture in time/);
        assert.equal(fallback({ measures: ['total'], by: [{ field: 'region' }] }, OWNER, picture), 'none');
    });
});

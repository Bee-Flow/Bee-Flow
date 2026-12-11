'use strict';

/**
 * What the AI builder reads about an app's measures (measureBuilderLines.mts): its data block names
 * every measure by key and name and every saved dataset that reads one, so "the won revenue per
 * month" is bound by its key instead of a key guessed from its name.
 *
 * Run: cd server && node --test appStudio/measureBuilderLines.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderDataBlock } = require('./builderPrompt');
const { datasetEntry } = require('./datasetParams.mts');
const { measureDataLines, measureReadSummary, knownMeasuresHint } = require('./measureBuilderLines.mts');

const DEALS = { id: 'tbl_deals1', key: 'deals', name: 'Deals', fields: [{ key: 'amount', type: 'number' }, { key: 'closed_on', type: 'date' }] };
const WON = { id: 'msr_000001', key: 'won_revenue', name: 'Won revenue', table: 'tbl_deals1', agg: { fn: 'sum', field: 'amount' }, dateField: 'closed_on' };
const OPEN = { id: 'msr_000002', key: 'open_pipeline', name: 'Open pipeline', table: 'deals', agg: { fn: 'sum', field: 'amount' } };

test('the data block names every measure by key and name, its rule, and whether a calendar is set', () => {
    const block = renderDataBlock({ tables: [DEALS], measures: [WON, OPEN], calendar: { timeZone: 'Europe/Amsterdam', fiscalYearStartMonth: 4 } }, [], {});
    assert.match(block, /measures \(bind by key: \{kind:"measures",measures:\["<key>"\]\}\): won_revenue "Won revenue" \(deals: sum amount, date closed_on\), open_pipeline "Open pipeline" \(deals: sum amount\)/);
    assert.match(block, /calendar: set fiscalYearStartMonth=4/);
    assert.match(renderDataBlock({ tables: [DEALS], measures: [WON] }, [], {}), /calendar: none \(a variant that compares periods needs app_set_calendar first\)/);
    // A model without measures keeps the block it always had.
    assert.doesNotMatch(renderDataBlock({ tables: [DEALS] }, [], {}), /measures|calendar/);
    assert.deepEqual(measureDataLines(null), []);
});

test('a saved dataset that reads measures (a variant) is listed with what it reads', () => {
    const descriptor = { kind: 'measures', measures: [{ measure: 'won_revenue', variant: { compare: 'previousPeriod', as: 'changePct' } }], by: [{ date: 'closed_on', level: 'month' }] };
    const entry = datasetEntry({ id: 'ds_growth', name: 'Growth on last month', descriptor });
    assert.deepEqual(entry.measureRead, { measures: descriptor.measures, by: descriptor.by });
    // A dataset that reads a table keeps the entry it always had.
    assert.deepEqual(datasetEntry({ id: 'ds_plain', name: 'Plain', descriptor: { groupBy: [], aggregates: [] } }), { id: 'ds_plain', name: 'Plain' });
    const block = renderDataBlock({ tables: [DEALS], measures: [WON] }, [entry], {});
    assert.match(block, /datasets: ds_growth "Growth on last month" reads=won_revenue\{previousPeriod,changePct\} by closed_on\/month/);
    assert.equal(measureReadSummary({ measures: ['a', { measure: 'b', share: 'total' }] }), 'a+b{share total}');
});

test('how much the builder reads about measures is a setting; 0 lists them all', (t) => {
    t.after(() => { delete process.env.STUDIO_MEASURE_BUILDER_MAX_LISTED; delete process.env.STUDIO_MEASURE_BUILDER_READ_MAX_CHARS; delete process.env.STUDIO_MEASURE_BUILDER_MAX_HINTED; });
    const many = { tables: [DEALS], measures: Array.from({ length: 3 }, (_, i) => ({ ...OPEN, id: `msr_00000${i}`, key: `m${i}` })) };
    process.env.STUDIO_MEASURE_BUILDER_MAX_LISTED = '1';
    assert.match(measureDataLines(many)[0], /m0 "Open pipeline" \(deals: sum amount\), and 2 more$/);
    process.env.STUDIO_MEASURE_BUILDER_MAX_LISTED = '0';
    assert.match(measureDataLines(many)[0], /m2 "Open pipeline" \(deals: sum amount\)$/);
    process.env.STUDIO_MEASURE_BUILDER_READ_MAX_CHARS = '5';
    assert.equal(measureReadSummary({ measures: ['abcdefgh'] }), 'abcde…');
    process.env.STUDIO_MEASURE_BUILDER_MAX_HINTED = '1';
    assert.match(knownMeasuresHint(many), /m0 "Open pipeline", and 2 more\.$/);
});

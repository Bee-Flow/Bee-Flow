'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { measuresInputType } = require('./measureEnvTypes.mts');
const { reactBlockEnvTypes } = require('./envTypes.mts');
const { measureModel } = require('../../testUtils/measureWorld.testkit');

test('a measures input is its rows: a column per group and an optional number per known measure', () => {
    assert.equal(measuresInputType({ kind: 'measures', measures: ['revenue', 'margin', 'gone'], by: [{ date: 'ordered_on', level: 'month' }, { path: 'customer.region', as: 'region' }] }, measureModel()),
        'Array<{ ordered_on_month: string | number | null; region: string | number | null; revenue?: number | null; margin?: number | null }> | null');
    assert.equal(measuresInputType({ kind: 'measures', measures: ['gone'] }, measureModel()), 'BfJson');
});

test('one measure without groups is its value, as the runtime hands it; pick is any JSON', () => {
    const model = measureModel();
    model.measures.push({ id: 'msr_000030', key: 'last_order', table: 'orders', agg: { fn: 'max', field: 'ordered_on' } });
    assert.equal(measuresInputType({ kind: 'measures', measures: ['revenue'] }, model), 'number | null');
    assert.equal(measuresInputType({ kind: 'measures', measures: ['last_order'] }, model), 'string | null');
    assert.equal(measuresInputType({ kind: 'measures', measures: ['revenue'], pick: { column: 'revenue' } }, model), 'BfJson');
});

test('the block\'s declarations type a measures input', () => {
    const text = reactBlockEnvTypes({ inputs: { total: { kind: 'measures', measures: ['revenue'] } }, events: {}, dataModel: measureModel() });
    assert.match(text, /total: number \| null;/);
});

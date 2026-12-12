'use strict';

/**
 * A measure answer names its split columns by their fields (measureColumnNames.mts), so a table
 * on a measure reads "Closed" and "Customer › Region" instead of closed_on_month.
 *
 * Run: cd server && node --test appStudio/measureColumnNames.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { namedSplitColumns } = require('./measureColumnNames.mts');

const MODEL = {
    tables: [
        { id: 'tbl_cus001', key: 'customers', name: 'Customers', fields: [{ key: 'region', name: 'Region', type: 'text' }] },
        { id: 'tbl_deal01', key: 'deals', name: 'Deals', fields: [{ key: 'amount', name: 'Amount', type: 'number' }, { key: 'closed_on', name: 'Closed', type: 'date' }, { key: 'customer', name: 'Customer', type: 'relation', relation: { table: 'tbl_cus001' } }] },
    ],
    measures: [{ id: 'msr_000001', key: 'won', name: 'Won revenue', table: 'deals', agg: { fn: 'sum', field: 'amount' } }],
};

test('the split columns get the names of their fields; the measure column keeps its own; the key stays', () => {
    const query = { measures: ['won'], by: [{ date: 'closed_on', level: 'month' }, { path: 'customer.region' }] };
    const columns = [
        { key: 'closed_on_month', kind: 'by', level: 'month' },
        { key: 'customer_region', kind: 'by' },
        { key: 'won', kind: 'measure', name: 'Won revenue' },
    ];
    assert.deepEqual(namedSplitColumns(MODEL, query, columns), [
        { key: 'closed_on_month', kind: 'by', level: 'month', name: 'Closed' },
        { key: 'customer_region', kind: 'by', name: 'Customer › Region' },
        { key: 'won', kind: 'measure', name: 'Won revenue' },
    ]);
    // Without a split, or for a measure the model does not know, the columns are handed back as they are.
    assert.equal(namedSplitColumns(MODEL, { measures: ['won'] }, columns), columns);
    assert.equal(namedSplitColumns(MODEL, { measures: ['nope'], by: query.by }, columns), columns);
});

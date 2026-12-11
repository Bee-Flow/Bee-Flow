'use strict';

/**
 * An AI step reads no measure over a table its owner did not list for it: not through a
 * measure's own paths or calculation, and not through the `by` or `filters` of its query.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { measureModel } = require('../../../testUtils/measureWorld.testkit');

const load = async () => ({
    ...(await import('./measureScope.mts')),
    ...(await import('../../../appStudio/tableLookupTarget.mts')),
});
const tableOf = (model, key) => model.tables.find((t) => t.key === key);

test('the measures within the listed tables: a path or a calculation into another table leaves a measure out', async () => {
    const { measuresWithin } = await load();
    const model = measureModel();
    const orders = tableOf(model, 'orders');
    const only = measuresWithin(model, orders, new Set(['tbl_ord001']));
    assert.ok(only.includes('revenue') && only.includes('margin') && only.includes('latest_amount'));
    assert.ok(!only.includes('north_revenue') && !only.includes('north_share'), 'customer.region reads customers');
    assert.ok(!only.includes('staff_count'), 'a measure over another table');
    const withCustomers = measuresWithin(model, orders, new Set(['tbl_ord001', 'tbl_cus001']));
    assert.ok(withCustomers.includes('north_revenue') && withCustomers.includes('north_share'));
});

test('a step\'s read refuses a measure it was not offered and a split or filter through an unlisted table', async () => {
    const { stepMeasures, queryOutside } = await load();
    const model = measureModel();
    const orders = tableOf(model, 'orders');
    assert.match(queryOutside(model, orders, { by: [{ path: 'customer.region' }] }, new Set(['tbl_ord001'])), /reads the table "customers", which this step does not list/);
    assert.equal(queryOutside(model, orders, { by: [{ path: 'customer.region' }], filters: [{ field: 'status', op: 'eq', value: 'paid' }] }, new Set(['tbl_ord001', 'tbl_cus001'])), null);

    const app = { id: 'app-1', userId: 'u1' };
    const who = { viewer: { id: 'u2' }, role: 'manager' };
    const { measures } = stepMeasures({ app, model, table: orders, who, listed: [orders] });
    assert.ok(!measures.keys.includes('north_revenue'));
    await assert.rejects(measures.read({ measures: ['north_revenue'] }), (e) => e.status === 422 && e.code === 'unknown_measure');
    await assert.rejects(measures.read({ measures: ['salary_total'] }), (e) => e.status === 422 && /unknown measure: salary_total/.test(e.message));
    await assert.rejects(measures.read({ measures: ['revenue'], filters: [{ path: 'customer.country.name', op: 'eq', value: 'x' }] }), /which this step does not list/);
    assert.deepEqual(stepMeasures({ app, model, table: tableOf(model, 'countries'), who, listed: [] }), {}, 'a table without measures offers none');
});

/**
 * An assistant's grant of one app table reaches the tables behind its relations and its
 * details table only when those are granted too, and then only as their own grant reads them.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/tools/appGrantScope.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const { resolveGrantedTarget } = require('./datatableToolDefs');

const ALL = { where: '1=1', params: [] };
const CUSTOMERS = { id: 'tbl_customers', key: 'customers', fields: [{ key: 'name', type: 'text' }, { key: 'email', type: 'text' }] };
const SPECS = { id: 'tbl_specs', key: 'specs', fields: [{ key: 'order', type: 'relation' }, { key: 'color', type: 'text' }, { key: 'size', type: 'text' }] };

const deps = {
    appTableTargetForAsker: async () => ({
        table: { id: 'app-1/tbl_orders', name: 'Orders' },
        orgId: 'org-1',
        target: {
            table: { id: 'tbl_orders', name: 'Orders' },
            tableMeta: { id: 'tbl_orders', fields: [{ key: 'item', type: 'text' }, { key: 'customer', type: 'relation' }] },
            accessFilter: ALL, columns: ['item', 'customer', 'details.color', 'details.size'],
            related: { customer: { tableMeta: CUSTOMERS, accessFilter: ALL, name: 'Customers' } },
            details: { tableMeta: SPECS, accessFilter: ALL, prefix: 'details', link: 'order' },
            query: async () => ({ rows: [] }),
        },
    }),
};
const ASKER = { userId: 'u-1' };
const ORDERS = { scope: 'all', columns: '*' };

test('a related or details table that is not granted is not reached', async () => {
    const { target } = await resolveGrantedTarget('app-1/tbl_orders', ORDERS, ASKER, deps, { 'app-1/tbl_orders': ORDERS });
    assert.strictEqual(target.related, undefined, 'relation cells stay ids and dotted filters are refused');
    assert.strictEqual(target.details, null);
    assert.deepStrictEqual(target.columns, ['item', 'customer']);
});

test('a granted related or details table is read as its own grant reads it', async () => {
    const grants = {
        'app-1/tbl_orders': ORDERS,
        'app-1/tbl_customers': { scope: 'own', columns: ['name'] },
        'app-1/tbl_specs': { scope: 'all', columns: ['color'] },
    };
    const { target } = await resolveGrantedTarget('app-1/tbl_orders', ORDERS, ASKER, deps, grants);
    const customer = target.related.customer;
    assert.deepStrictEqual(customer.tableMeta.fields.map((f) => f.key), ['name'], 'email is not granted');
    assert.deepStrictEqual(customer.accessFilter, { where: '(1=1) AND "created_by" = ?', params: ['u-1'] });
    assert.deepStrictEqual(target.details.tableMeta.fields.map((f) => f.key), ['order', 'color'], 'the link stays');
    assert.deepStrictEqual(target.columns, ['item', 'customer', 'details.color']);
});

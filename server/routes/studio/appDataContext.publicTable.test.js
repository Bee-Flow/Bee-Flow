'use strict';
/**
 * The table list the editor reads (publicTable): a raw table says so, so the inspector never
 * offers it to a code component; any other table carries no layer.
 *
 * Run: cd server && node --test routes/studio/appDataContext.publicTable.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { publicTable } = require('./appDataContext');

test('a raw table is listed as raw; a model or app table carries no layer', () => {
    const fields = [{ key: 'name', type: 'text' }];
    assert.equal(publicTable({ id: 'tbl_raw', key: 'raw_orders', layer: 'raw', fields }, 'owner').layer, 'raw');
    assert.equal('layer' in publicTable({ id: 'tbl_orders', key: 'orders', fields }, 'owner'), false);
    assert.equal('layer' in publicTable({ id: 'tbl_sales', key: 'sales', layer: 'model', fields }, 'owner'), false);
});

test('the editor can offer a readable app table to a lookup without disclosing warehouse membership to viewers', () => {
    const table = { id: 'tbl_orders', key: 'orders', fields: [] };
    assert.equal(publicTable(table, 'owner').aiLookupEligible, true);
    for (const layer of ['model', 'raw']) assert.equal(publicTable({ ...table, layer }, 'owner').aiLookupEligible, undefined);
    assert.equal(publicTable(table, 'staff').aiLookupEligible, undefined);
});

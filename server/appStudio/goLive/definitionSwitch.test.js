'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { switchDefinition, switchFormula } = require('./definitionSwitch.mts');
const { fieldRefsOf } = require('./fieldRefs.mts');

const SPEC = { tableId: 'tbl_o', tableKey: 'orders', from: { id: 'fld_a', key: 'amount' }, to: { key: 'amount_new' } };
const MODEL = { tables: [{ id: 'tbl_o', key: 'orders', fields: [{ id: 'fld_a', key: 'amount' }, { id: 'fld_n', key: 'amount_new' }, { id: 'fld_s', key: 'status' }] }] };

test('a formula reads the new field; strings, other tables and other fields stay', () => {
    assert.equal(switchFormula('item.amount * 2 + item.status', SPEC, true), 'item.amount_new * 2 + item.status');
    assert.equal(switchFormula('"item.amount"', SPEC, true), '"item.amount"');
    assert.equal(switchFormula('item.amount', SPEC, false), 'item.amount', 'outside the table item. is another table');
    assert.equal(switchFormula('sum(records.orders.*.amount) + records.lines.*.amount', SPEC, false), 'sum(records.orders.*.amount_new) + records.lines.*.amount');
    assert.equal(switchFormula('records.tbl_o[0].amount', SPEC, false), 'records.tbl_o[0].amount_new');
    assert.equal(switchFormula('((', SPEC, true), '((', 'a formula that does not parse is left alone');
});

test('the draft reads and writes the new field everywhere the check finds the old one', () => {
    const def = {
        screens: [{ id: 's1', sections: [{ id: 'sec', children: [{
            id: 'list', type: 'table',
            props: { data: { kind: 'records', tableId: 'tbl_o', filter: [{ field: 'amount', op: 'gt', value: 1 }], sort: [{ field: 'status' }] },
                columns: [{ field: 'amount' }], label: { kind: 'formula', expr: 'item.amount' } },
        }] }] }],
        actions: { save: { steps: [{ type: 'update_record', tableId: 'tbl_o', values: { amount: { kind: 'formula', expr: 'records.tbl_o.*.amount' } } }] } },
    };
    const before = fieldRefsOf(def, MODEL).filter((r) => r.field === 'amount').length;
    const { definition, changed } = switchDefinition(def, SPEC, MODEL);
    assert.ok(changed >= before, `${changed} places changed, the check found ${before}`);
    assert.deepEqual(fieldRefsOf(definition, MODEL).filter((r) => r.field === 'amount'), [], 'no read of the old field is left');
    assert.ok(fieldRefsOf(definition, MODEL).some((r) => r.field === 'amount_new'));
    assert.equal(def.actions.save.steps[0].values.amount.expr, 'records.tbl_o.*.amount', 'the input is not changed');
});

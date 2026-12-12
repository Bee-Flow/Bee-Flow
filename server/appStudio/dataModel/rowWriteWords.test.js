/**
 * What a person reads when a row they typed is refused (./rowWriteWords.mts): the field by the name
 * they gave it, what it takes, and a key with values for their language.
 *
 * Run: cd server && node --test appStudio/dataModel/rowWriteWords.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { typedValueRefusal, wordedWriteError } = require('./rowWriteWords.mts');

const DEALS = { fields: [
    { key: 'title', name: 'Title', type: 'text' },
    { key: 'amount', name: 'Amount', type: 'number', subtype: 'integer' },
    { key: 'rate', name: 'Rate', type: 'number' },
    { key: 'company', name: 'Company', type: 'relation' },
] };

test('decimals in a whole-number field, and a text in a number field, are refused by the field name', () => {
    const whole = typedValueRefusal(DEALS, { amount: 9999.5 });
    assert.equal(whole.status, 422);
    assert.equal(whole.message, '“Amount” takes whole numbers only, without decimals.');
    assert.deepEqual(whole.details.msg, { key: 'studio_apps_tables.write.whole_only', values: { field: 'Amount' } });
    assert.deepEqual(whole.details.fieldErrors, { amount: whole.message });
    assert.equal(typedValueRefusal(DEALS, { rate: 'twelve' }).details.msg.key, 'studio_apps_tables.write.not_number');
});

test('values that fit pass: decimals in a plain number field, a number written as text, an empty value', () => {
    assert.equal(typedValueRefusal(DEALS, { rate: 12.5, amount: '12', title: 'x' }), null);
    assert.equal(typedValueRefusal(DEALS, { amount: null, rate: '' }), null);
    assert.equal(typedValueRefusal(DEALS, null), null);
});

test('the engine\'s refusals of a write name the field instead of the column key; anything else passes as it came', () => {
    const required = wordedWriteError({ status: 422, code: 'required_value', column: 'title', message: '"title" is required' }, DEALS, {});
    assert.equal(required.message, '“Title” needs a value: every row must have one.');
    assert.equal(required.details.field, 'title');
    // A related row that does not exist: the one relation field the write holds is meant.
    const related = wordedWriteError({ status: 409, code: 'relation_violation', message: 'points at a related record that does not exist' }, DEALS, { company: 'Globex' });
    assert.equal(related.message, '“Company” points at a row that does not exist.');
    // A value the database refused without naming its column: the one written value that cannot be what its field holds.
    const withDate = { fields: [...DEALS.fields, { key: 'closed', name: 'Closed', type: 'date' }] };
    const badDate = wordedWriteError({ status: 422, code: 'invalid_value', message: 'A value does not fit its column type' }, withDate, { title: 'x', closed: '31-31-2026', rate: 2 });
    assert.equal(badDate.message, 'A value of “Closed” does not fit what the field takes.');
    assert.equal(badDate.details.field, 'closed');
    // Without a field to name, a plain sentence.
    assert.equal(wordedWriteError({ status: 422, code: 'invalid_value', message: 'A value does not fit its column type' }, DEALS, {}).message,
        'A value does not fit what its field takes.');
    const other = new Error('boom');
    assert.equal(wordedWriteError(other, DEALS, {}), other);
});

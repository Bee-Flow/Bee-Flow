/**
 * A derived value meets the target field's own validation rules (min/max, minLength/maxLength,
 * pattern, enforced options) in the caster, the one place every rule output passes. A value that
 * breaks one does not fit: the target stays empty and the miss is counted, so a backfill never
 * stores a value the field refuses and an import never fails the file on it.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/derive/deriveCast.validation.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { casterFor, noFitReason, NO_FIT } = require('./deriveCast.mts');
const { compileDerive } = require('./deriveCompile.mts');

test('text: a value longer than maxLength, or not matching the pattern, does not fit', () => {
    const cast = casterFor({ key: 'code', type: 'text', validation: { maxLength: 10 } });
    assert.equal(cast('ABCDEFGHIJ'), 'ABCDEFGHIJ');
    assert.equal(cast('ABCDEFGHIJKLMN'), NO_FIT);
    const patterned = casterFor({ key: 'code', type: 'text', validation: { pattern: '^[A-Z]{2}\\d+$' } });
    assert.equal(patterned('AB12'), 'AB12');
    assert.equal(patterned('ab-12'), NO_FIT);
});

test('number: a value outside min/max does not fit', () => {
    const cast = casterFor({ key: 'speeds', type: 'number', validation: { min: 1, max: 30 } });
    assert.equal(cast(12), 12);
    assert.equal(cast(99), NO_FIT);
    assert.equal(cast(0), NO_FIT);
});

test('a field without validation casts as before, and the reason names the field\'s rules', () => {
    assert.equal(casterFor({ key: 'code', type: 'text' })('ABCDEFGHIJKLMN'), 'ABCDEFGHIJKLMN');
    assert.match(noFitReason({ key: 'code', type: 'text', validation: { maxLength: 10 } }), /rules/);
    assert.equal(noFitReason({ key: 'code', type: 'text' }), 'the result does not fit the field');
});

test('a rule whose result breaks the target\'s validation leaves it empty and counts the miss', async () => {
    const table = { id: 'tbl_val00001', key: 'rows', fields: [{ key: 'description', type: 'text' }, { key: 'code', type: 'text', validation: { maxLength: 10 } }] };
    const rule = { id: 'dr_code0001', kind: 'regex', target: 'code', from: 'description', patterns: ['(\\S+)'] };
    const out = await compileDerive(table, { rules: [rule] }).run([{ description: 'SHORT' }, { description: 'MUCH-TOO-LONG-1' }]);
    assert.deepEqual(out.rows.map((r) => r.code), ['SHORT', null]);
    assert.equal(out.errors, 1);
});

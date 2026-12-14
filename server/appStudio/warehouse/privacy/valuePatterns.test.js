'use strict';

// The pattern check of the register's scan: e-mail addresses, IBANs (check digit included) and phone
// numbers are recognised without the guard; numbers, codes and free text are not.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { patternKind } = require('./valuePatterns.mts');

const many = (fn, n = 6) => Array.from({ length: n }, (_, i) => fn(i));

test('a column of e-mail addresses, IBANs or phone numbers is recognised', () => {
    assert.equal(patternKind(many((i) => `person${i}@example.test`)), 'email');
    assert.equal(patternKind(['NL91 ABNA 0417 1643 00', 'NL91ABNA0417164300', 'DE89370400440532013000']), 'financial');
    assert.equal(patternKind(['+31 6 12345678', '06-12345678', '(020) 123 4567', '0031 20 1234567']), 'phone');
});

test('half the filled values is enough; empty cells do not count', () => {
    assert.equal(patternKind(['a@example.test', 'b@example.test', 'n/a', 'unknown', '', null]), 'email');
    assert.equal(patternKind(['a@example.test', 'x', 'y', 'z']), null);
});

test('numbers, codes, dates and free text are not personal by pattern', () => {
    assert.equal(patternKind(many((i) => `K${1000 + i}`)), null);
    assert.equal(patternKind(many((i) => 123456789 + i)), null, 'a plain number does not start like a phone number');
    assert.equal(patternKind(['2026-01-02', '2026-02-03']), null);
    assert.equal(patternKind(['NL91 ABNA 0417 1643 01']), null, 'a wrong check digit is no IBAN');
    assert.equal(patternKind(['a@b', '@example.test', 'two@at@example.test']), null);
    assert.equal(patternKind(['Call me back at the office']), null);
    assert.equal(patternKind([]), null);
});

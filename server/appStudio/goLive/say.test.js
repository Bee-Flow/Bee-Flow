'use strict';

/**
 * Sentences as a key with values (goLive/say.mts): the English comes from the dictionary itself,
 * nested sentences and lists first.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/say.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { englishOf, msg, say } = require('./say.mts');

test('a key without values carries none', () => {
    assert.deepEqual(msg('studio_golive.role_everyone'), { key: 'studio_golive.role_everyone' });
    assert.deepEqual(msg('studio_golive.role_everyone', {}), { key: 'studio_golive.role_everyone' });
});

test('the English of a sentence fills nested sentences and lists from the dictionary', () => {
    const m = msg('studio_golive.rollback_missing_many', {
        fields: [msg('studio_golive.rollback_quoted', { name: 'Orders › Note' }), msg('studio_golive.rollback_quoted', { name: 'Orders › Total' })],
    });
    assert.equal(englishOf(m), 'This version reads fields the data model no longer has: “Orders › Note”, “Orders › Total”.');
});

test('an unknown key reads as itself; an unknown placeholder stays', () => {
    assert.equal(englishOf(msg('studio_golive.not_a_key')), 'studio_golive.not_a_key');
    assert.equal(englishOf(msg('studio_golive.rollback_quoted', { other: 'x' })), '“{name}”');
});

test('say gives the English and the message together', () => {
    const out = say('studio_golive.rollback_kept_until', { date: '2027-01-09' });
    assert.deepEqual(out, { text: 'That is possible until 2027-01-09.', msg: { key: 'studio_golive.rollback_kept_until', values: { date: '2027-01-09' } } });
});

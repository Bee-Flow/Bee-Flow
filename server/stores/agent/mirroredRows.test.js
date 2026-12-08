// @typecheck strict
'use strict';

/**
 * When the stored rows of a conversation still read from its blob count as the same conversation (./mirroredRows.mts).
 * The read itself, against Postgres, is in ./cardsAfterReload.pg.test.js.
 *
 * Run: cd server && node --test stores/agent/mirroredRows.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { rowsMirrorBlob } = require('./mirroredRows.mts');

const user = (/** @type {unknown} */ content) => ({ role: 'user', content });
const answer = (/** @type {unknown} */ content) => ({ role: 'assistant', content });

test('the same roles and texts in the same order mirror; extra fields such as an id do not matter', () => {
    assert.equal(rowsMirrorBlob([{ ...user('Hi'), id: 'm1' }, { ...answer('Hello'), id: 'm2' }], [user('Hi'), answer('Hello')]), true);
});

test('a different length, role or text does not mirror', () => {
    assert.equal(rowsMirrorBlob([user('Hi')], [user('Hi'), answer('Hello')]), false);
    assert.equal(rowsMirrorBlob([user('Hi'), user('Hello')], [user('Hi'), answer('Hello')]), false);
    assert.equal(rowsMirrorBlob([user('Hi'), answer('Hello')], [user('Hi'), answer('Hello there')]), false);
});

test('content that is not text on either side is compared by role only', () => {
    assert.equal(rowsMirrorBlob([user([{ type: 'text', text: 'Hi' }])], [user('Hi')]), true);
});

test('no rows and an empty blob mirror trivially; the reader skips an empty blob before asking', () => {
    assert.equal(rowsMirrorBlob([], []), true);
});

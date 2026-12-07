// @typecheck
/**
 * A shared project thread runs one AI turn at a time. The second sender gets
 * `turn_busy` with the name of the colleague who is asking Bee (./sharedThreadLock.js),
 * so the chat can say who it is instead of showing an interrupted answer. Only a
 * colleague in the reader's own organisation is named.
 *
 * Run: cd server && node --test routes/ai/directChat/sharedThreadLock.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { holderNameOf } = require('./sharedThreadLock');

/** @type {Record<string, any>} */
const USERS = {
    u2: { id: 'u2', organizationId: 'org1', firstName: 'Anna', lastName: 'Visser' },
    u3: { id: 'u3', organizationId: 'org2', firstName: 'Piet', lastName: 'Jansen' },
};
const getUser = async (/** @type {string} */ id) => USERS[id] || null;

test('the colleague holding the thread is named', async () => {
    assert.equal(await holderNameOf('u2', 'org1', getUser), 'Anna Visser');
});

test('a holder outside the reader\'s organisation, an unknown one, or none stays unnamed', async () => {
    assert.equal(await holderNameOf('u3', 'org1', getUser), null);
    assert.equal(await holderNameOf('u9', 'org1', getUser), null);
    assert.equal(await holderNameOf(null, 'org1', getUser), null);
});

test('a failing lookup leaves the name out instead of failing the busy notice', async () => {
    assert.equal(await holderNameOf('u2', 'org1', async () => { throw new Error('db down'); }), null);
});

// @typecheck
/**
 * The shared copy of the Privacy Shield review questions (./dlpDecisionStore.mts), on PGlite: one answer per question,
 * only by its owner, never after it expired, a heartbeat moves the expiry, and expired rows are cleared.
 *
 * Run: cd server && node --test stores/dlpDecisionStore.pg.test.js
 */

'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert');

const { usePglitePool } = require('../testUtils/pglitePool');

const { close } = usePglitePool();
const store = require('./dlpDecisionStore.mts');

after(async () => { await close(); });

const inMs = (/** @type {number} */ ms) => new Date(Date.now() + ms);

test('an answer is stored once, by the owner, and read back by the waiting process', async () => {
    await store.createPending('d1', 'u1', inMs(60_000));
    assert.deepStrictEqual(await store.readPending('d1').then((r) => r && r.decision), null);
    assert.strictEqual(await store.answerPending('d1', 'u2', { choice: 'allow' }), false, 'not someone else\'s');
    assert.strictEqual(await store.answerPending('d1', 'u1', { choice: 'redact', manualAdditions: [{ offset: 1, length: 2 }] }), true);
    assert.strictEqual(await store.answerPending('d1', 'u1', { choice: 'allow' }), false, 'one answer only');
    assert.deepStrictEqual((await store.readPending('d1'))?.decision, { choice: 'redact', manualAdditions: [{ offset: 1, length: 2 }] });
    await store.deletePending('d1');
    assert.strictEqual(await store.readPending('d1'), null);
});

test('an expired question takes no answer; a heartbeat moves the expiry; expired rows are cleared on the next question', async () => {
    await store.createPending('d2', 'u1', inMs(-1000));
    assert.strictEqual(await store.answerPending('d2', 'u1', { choice: 'block' }), false);
    await store.createPending('d3', null, inMs(1000));
    assert.strictEqual(await store.touchPending('d3', 'anyone', inMs(120_000)), true, 'a question without an owner takes any signed-in answer');
    assert.ok(((await store.readPending('d3'))?.expiresAt ?? 0) > Date.now() + 60_000);
    await store.createPending('d4', 'u1', inMs(60_000));
    assert.strictEqual(await store.readPending('d2'), null, 'the expired one is gone');
});

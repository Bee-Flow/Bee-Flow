/**
 * Images a model streams are uploaded while the turn goes on. The turn's end waits a short while for the uploads, so
 * the stored answer names them; an upload that finishes later is recorded as a file of the conversation when it does.
 *
 * Run: cd server && node --test usecases/ai/directChat/streamedImageUploads.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { settleImageUploads } = require('./streamedImageUploads.mts');

/** An upload that finishes when the test says so. */
function pending() {
    /** @type {(key: string | null) => void} */
    let finish = () => {};
    const promise = new Promise((resolve) => { finish = resolve; });
    return { promise, finish };
}

test('uploads that finish within the wait are carried by the stored answer: nothing is recorded apart', async () => {
    /** @type {Array<[string, string]>} */
    const recorded = [];
    const fast = Promise.resolve('users/u1/images/img_1.png');
    await settleImageUploads([fast, Promise.resolve(null)], 'c1', { waitMs: 50, record: async (c, k) => { recorded.push([c, k]); } });
    assert.deepStrictEqual(recorded, []);
});

test('an upload that finishes after the wait is recorded for the conversation when it does', async () => {
    /** @type {Array<[string, string]>} */
    const recorded = [];
    const slow = pending();
    const started = Date.now();
    await settleImageUploads([Promise.resolve('users/u1/images/img_1.png'), slow.promise], 'c1', { waitMs: 20, record: async (c, k) => { recorded.push([c, k]); } });
    assert.ok(Date.now() - started < 1000, 'the turn does not wait for the slow upload');
    assert.deepStrictEqual(recorded, []);
    slow.finish('users/u1/images/img_2.png');
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepStrictEqual(recorded, [['c1', 'users/u1/images/img_2.png']]);
});

test('no uploads, or no conversation: nothing to wait for', async () => {
    await settleImageUploads(undefined, 'c1', { waitMs: 10_000, record: async () => { throw new Error('not called'); } });
    await settleImageUploads([Promise.resolve('users/u1/images/a.png')], null, { waitMs: 10_000, record: async () => { throw new Error('not called'); } });
});

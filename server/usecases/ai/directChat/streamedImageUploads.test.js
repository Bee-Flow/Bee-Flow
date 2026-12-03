/**
 * Images a model streams are uploaded while the turn goes on. The turn's end does not wait for them: each upload is
 * recorded as a file of the conversation when it finishes.
 *
 * Run: cd server && node --test usecases/ai/directChat/streamedImageUploads.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { recordImageUploads } = require('./streamedImageUploads.mts');

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('every upload is recorded for the conversation when it finishes; a failed one is not; nothing waits', async () => {
    /** @type {Array<[string, string]>} */
    const recorded = [];
    /** @type {(key: string | null) => void} */
    let finish = () => {};
    const slow = new Promise((resolve) => { finish = resolve; });
    recordImageUploads([Promise.resolve('users/u1/images/img_1.png'), Promise.resolve(null), slow], 'c1', async (c, k) => { recorded.push([c, k]); });
    await tick();
    assert.deepStrictEqual(recorded, [['c1', 'users/u1/images/img_1.png']]);
    finish('users/u1/images/img_2.png');
    await tick();
    assert.deepStrictEqual(recorded, [['c1', 'users/u1/images/img_1.png'], ['c1', 'users/u1/images/img_2.png']]);
});

test('no uploads, or no conversation: nothing is recorded', async () => {
    const record = async () => { throw new Error('not called'); };
    recordImageUploads(undefined, 'c1', record);
    recordImageUploads([Promise.resolve('users/u1/images/a.png')], null, record);
    await tick();
});

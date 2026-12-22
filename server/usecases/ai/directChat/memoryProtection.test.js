'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../../../testUtils/configRows').useConfigRows();
const userStore = require('../../../stores/userStore');
const pii = require('../../../core/privacy/piiDetection');
const { protectMemoryContext } = require('./memoryProtection');

test.after(config.restore);
test.beforeEach(t => {
    config.reset();
    t.mock.method(userStore, 'getUser', async () => null);
});

const memoryContext = 'Keep contact@example.invalid on file';
const empty = { memoryContext: '', memorySwap: null };
const run = (shield = null) => protectMemoryContext({
    userId: 'u', memoryContext, resolveShield: async () => shield,
});

test('skip policy and detector work when there is no memory or account context', async () => {
    let calls = 0;
    assert.deepEqual(await protectMemoryContext({
        userId: 'u', memoryContext: '', resolveShield: async () => { calls++; return null; },
    }), empty);
    assert.equal(calls, 0);
    assert.deepEqual(config.reads, []);
});

test('disabled and explicitly empty policies do not ask the detector', async t => {
    const detect = t.mock.method(pii, 'detectPii', async () => null);
    assert.deepEqual(await run(), { memoryContext, memorySwap: null });
    config.rows.ai = { piiDetectionEnabled: true };
    assert.deepEqual(await run({ enabled: true, explicitPiiCategories: true, piiDetectionCategories: [] }),
        { memoryContext, memorySwap: null });
    assert.equal(detect.mock.callCount(), 0);
});

test('apply the platform policy when the organisation has no policy', async t => {
    config.rows.ai = { piiDetectionEnabled: true, piiDetectionCategories: ['Email'] };
    const detect = t.mock.method(pii, 'detectPii', async () => ({
        hasPii: true, entities: [{ text: 'contact@example.invalid', category: 'Email', offset: 5, length: 23 }],
    }));
    const result = await run();
    assert.deepEqual(detect.mock.calls[0].arguments[1], ['Email']);
    assert.equal(result.memoryContext, "Keep [User's email address] on file");
    assert.equal(result.memorySwap.labelled, result.memoryContext);
});

test('a failed policy read omits optional memory, including the deferred token swap', async () => {
    config.failOn('ai');
    assert.deepEqual(await run(), empty);
    assert.deepEqual(await protectMemoryContext({
        userId: 'u', memoryContext, resolveShield: async () => { throw new Error('test'); },
    }), empty);
});

test('a degraded detector obeys the resolved policy without loading the platform settings again', async t => {
    t.mock.method(pii, 'detectPii', async () => ({ degraded: true, hasPii: false, entities: [] }));
    assert.deepEqual(await run({ enabled: true }), empty);
    assert.deepEqual(await run({ enabled: true, piiFailureMode: 'fail_open' }), { memoryContext, memorySwap: null });
    assert.deepEqual(config.reads, []);
});

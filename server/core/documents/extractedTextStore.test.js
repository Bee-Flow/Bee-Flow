// @typecheck
/**
 * The tiered sidecar names no storage key and promises nothing; the cached
 * loader fetches a stored text once per key.
 *
 * Run: node --test core/documents/extractedTextStore.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const storageStore = require('../../stores/storageStore');
const store = require('./extractedTextStore');

test('a long text keeps head and tail with a neutral marker and its key on the side', async () => {
    const orig = { isAvailable: storageStore.isAvailable, buildKey: storageStore.buildKey, uploadFile: storageStore.uploadFile, uploadSealedFile: storageStore.uploadSealedFile };
    Object.assign(storageStore, {
        isAvailable: () => true,
        buildKey: (/** @type {string} */ u, /** @type {string} */ f, /** @type {string} */ n) => `users/${u}/${f}/${n}`,
        uploadFile: async () => undefined,
        uploadSealedFile: async () => ({ key: '' }),
    });
    try {
        const out = await store.persistExtractedText('a'.repeat(20_000), 'u1', 'plan.pdf');
        assert.ok(out.extractionKey?.startsWith('users/u1/extractions/'));
        assert.ok(out.extractedText.includes(`${store.MIDDLE_MARKER_OPEN}plan.pdf left out here]`));
        assert.ok(!out.extractedText.includes('storageKey'));
        assert.ok(!out.extractedText.includes('on demand'));
    } finally {
        Object.assign(storageStore, orig);
    }
});

test('the cached loader fetches a key once', async () => {
    store.clearExtractedTextCache();
    let calls = 0;
    const load = async () => { calls++; return 'FULL'; };
    assert.equal(await store.loadExtractedTextCached('k', { load }), 'FULL');
    assert.equal(await store.loadExtractedTextCached('k', { load }), 'FULL');
    assert.equal(calls, 1);
    // An expired entry is fetched again.
    assert.equal(await store.loadExtractedTextCached('k', { load, now: Date.now() + 60 * 60 * 1000 }), 'FULL');
    assert.equal(calls, 2);
});

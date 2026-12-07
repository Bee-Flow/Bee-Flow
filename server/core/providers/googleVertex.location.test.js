// @typecheck strict
/**
 * Vertex location: without a configured one, chat and music go to the EU
 * multi-region (`eu`), where current Gemini models run with EU data
 * residency. europe-west4 serves no current Gemini model, and music used to
 * fall back to us-central1.
 *
 * Run: node --test core/providers/googleVertex.location.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');

delete process.env.GOOGLE_CLOUD_LOCATION;

const GoogleVertexProvider = require('./googleVertex');

test('createClient defaults to the eu multi-region; a configured location wins', () => {
    const v = new GoogleVertexProvider();
    const ai = /** @type {any} */ (v.createClient('', { project: 'p' }));
    assert.strictEqual(ai.location, 'eu');
    const pinned = /** @type {any} */ (v.createClient('', { project: 'p', location: 'europe-west4' }));
    assert.strictEqual(pinned.location, 'europe-west4');
});

test('music uses the same default location, not us-central1', async () => {
    const v = new GoogleVertexProvider();
    /** @type {any} */
    let seen = null;
    /** @type {any} */ (v)._createMusicClient = (/** @type {unknown} */ _G, /** @type {any} */ cfg) => {
        seen = cfg;
        return { live: { music: { connect: async () => { throw new Error('stop here'); } } } };
    };
    await assert.rejects(v.generateMusic('', 'lofi', /** @type {any} */ ({ project: 'p' })));
    assert.strictEqual(seen.location, 'eu');
});

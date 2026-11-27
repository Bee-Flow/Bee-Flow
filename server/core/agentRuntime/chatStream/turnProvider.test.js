// @typecheck
/**
 * An agent turn whose model no provider serves (./turnProvider.mts): the member
 * reads the same reason as in a plain chat.
 *
 * Run: cd server && node --test core/agentRuntime/chatStream/turnProvider.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const { resolveTurnProvider, PROVIDER_UNAVAILABLE_TEXT } = require('./turnProvider.mts');

test('a model no provider serves: the provider_unavailable 400 with the plain-chat sentence, naming the model', async () => {
    let thrown = null;
    try {
        await resolveTurnProvider('model-x', {
            getProviderForModel: async () => { throw new Error('Model "model-x" not found in any configured provider.'); },
        });
    } catch (e) { thrown = e; }
    assert.ok(thrown, 'the turn stops');
    const err = /** @type {any} */ (thrown);
    assert.strictEqual(err.status, 400);
    assert.strictEqual(err.code, 'provider_unavailable');
    assert.strictEqual(err.message, PROVIDER_UNAVAILABLE_TEXT);
    assert.strictEqual(PROVIDER_UNAVAILABLE_TEXT, 'No AI provider is available for this model. Ask an administrator to check the model configuration.');
    assert.deepStrictEqual(err.details, { modelId: 'model-x' });
});

test('a model a provider serves: its config', async () => {
    const config = await resolveTurnProvider('model-y', {
        getProviderForModel: async () => ({ providerName: 'p', url: 'http://p.invalid' }),
    });
    assert.deepStrictEqual(config, { providerName: 'p', url: 'http://p.invalid' });
});

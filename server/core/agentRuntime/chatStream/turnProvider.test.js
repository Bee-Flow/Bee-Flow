// @typecheck
/**
 * An agent turn whose model no provider serves (./turnProvider.mts): the member
 * reads the same reason as in a plain chat, and the organisation's health page
 * records the problem.
 *
 * Run: cd server && node --test core/agentRuntime/chatStream/turnProvider.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const { resolveTurnProvider, PROVIDER_UNAVAILABLE_TEXT } = require('./turnProvider.mts');
const { sseErrorPayload } = require('../../http/sseError.mts');

test('a model no provider serves: the provider_unavailable 400 with the plain-chat sentence, and a health problem', async () => {
    /** @type {{ code: string, opts: any }[]} */
    const problems = [];
    let thrown = null;
    try {
        await resolveTurnProvider({ modelId: 'model-x', orgId: 'org-1' }, {
            getProviderForModel: async () => { throw new Error('Model "model-x" not found in any configured provider.'); },
            problem: (code, opts) => { problems.push({ code, opts }); },
        });
    } catch (e) { thrown = e; }
    assert.ok(thrown, 'the turn stops');
    assert.strictEqual(/** @type {any} */ (thrown).status, 400);
    assert.strictEqual(/** @type {any} */ (thrown).code, 'provider_unavailable');
    assert.strictEqual(PROVIDER_UNAVAILABLE_TEXT, 'No AI provider is available for this model. Ask an administrator to check the model configuration.');
    assert.deepStrictEqual(problems.map((p) => [p.code, p.opts.orgId]), [['chat.provider_config_failed', 'org-1']]);

    // What the stream's error event carries: that sentence and a reference, not "An unexpected error occurred".
    const payload = sseErrorPayload(thrown, { tag: '[test]', correlationId: 'ref-1' });
    assert.deepStrictEqual(payload, { error: PROVIDER_UNAVAILABLE_TEXT, errorType: 'permanent', correlationId: 'ref-1', code: 'provider_unavailable' });
});

test('a model a provider serves: its config, no problem recorded', async () => {
    let recorded = false;
    const config = await resolveTurnProvider({ modelId: 'model-y', orgId: null }, {
        getProviderForModel: async () => ({ providerName: 'p', url: 'http://p.invalid' }),
        problem: () => { recorded = true; },
    });
    assert.deepStrictEqual(config, { providerName: 'p', url: 'http://p.invalid' });
    assert.strictEqual(recorded, false);
});

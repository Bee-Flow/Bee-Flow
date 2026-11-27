// @typecheck
/**
 * An agent turn whose model no configured provider serves, through the real
 * streaming turn (agentTurn.testkit.js): the turn stops before any model call
 * with the plain-chat reason (`provider_unavailable`), the organisation's
 * health page records the problem, and the stream's error event carries that
 * sentence and a reference instead of "An unexpected error occurred".
 *
 * Synthetic data. Run: node --test core/agentRuntime/chatStream.providerUnavailable.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const { installAgentTurnHarness, turnState, resetTurnState } = require('./agentTurn.testkit');
const { sseErrorPayload } = require('../http/sseError.mts');

const S = { ...turnState() };
/** @type {{ code: string, opts: any }[]} */
const problems = [];
let providerCalled = false;

const kit = installAgentTurnHarness(S, {
    stubs: {
        '../aiAgent': {
            getProviderForModel: async () => { throw new Error('Model "claude-x" not found in any configured provider.'); },
        },
        '../../services/orgHealth': { problem: (code, opts) => { problems.push({ code, opts }); } },
    },
});
test.after(() => kit.restore());

test('no provider for the model: the plain-chat reason with a reference, and a health problem', async () => {
    resetTurnState(S, { drive: () => { providerCalled = true; } });
    const { error } = await kit.runTurn();
    assert.ok(error, 'the turn stops');
    const err = /** @type {any} */ (error);
    assert.strictEqual(err.status, 400);
    assert.strictEqual(err.code, 'provider_unavailable');
    assert.strictEqual(providerCalled, false, 'no model call was made');
    assert.deepStrictEqual(problems.map((p) => p.code), ['chat.provider_config_failed']);

    const payload = sseErrorPayload(error, { tag: '[test]', correlationId: 'ref-9' });
    assert.strictEqual(payload.error, 'No AI provider is available for this model. Ask an administrator to check the model configuration.');
    assert.strictEqual(payload.code, 'provider_unavailable');
    assert.strictEqual(payload.correlationId, 'ref-9');
});

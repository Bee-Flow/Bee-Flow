/**
 * The output cap on OpenAI and Azure requests: a floor of 16 (the Responses
 * API minimum) and reasoning headroom on top of the caller's answer budget, so
 * small utility calls on a reasoning model do not end `incomplete` with no text.
 *
 * Run: node --require ./testUtils/registerFeatures.js --test core/providers/openai.outputBudget.test.js
 */

const { test, afterEach } = require('node:test');
const assert = require('node:assert');

const OpenAIProvider = require('./openai');
const AzureProvider = require('./azure');
const { outputTokenCap, reasoningHeadroom, OPENAI_MIN_OUTPUT_TOKENS } = require('./openaiOutputBudget.mts');

const MSGS = [{ role: 'user', content: 'hi' }];

function capture(provider) {
    const captured = {};
    provider.createClient = () => ({
        responses: {
            create: async (params) => {
                captured.responses = params;
                return { id: 'r', output: [], output_text: 'ok', usage: {} };
            },
        },
        chat: {
            completions: {
                create: async (params) => {
                    captured.completions = params;
                    return { choices: [{ message: { content: 'ok' } }], usage: {} };
                },
            },
        },
    });
    return captured;
}

afterEach(() => { delete process.env.OPENAI_REASONING_HEADROOM_TOKENS; });

// The budgets real callers send: the auto-tier fallback (8), Cowork
// auto-resolve (16), builder narration (24), meeting summaries (50), llmClient
// one-liners (64) and layer summaries (80).
for (const budget of [8, 16, 24, 50, 64, 80]) {
    test(`a ${budget}-token call on a gpt-6 model gets room to reason before it answers`, async () => {
        const provider = new OpenAIProvider();
        const captured = capture(provider);
        await provider.chat('k', null, 'gpt-6-astra', MSGS, { maxTokens: budget, reasoningEffort: 'none' });
        const cap = captured.responses.max_output_tokens;
        assert.strictEqual(captured.responses.reasoning.effort, 'low', 'gpt-6-astra cannot switch reasoning off');
        assert.ok(cap >= OPENAI_MIN_OUTPUT_TOKENS, 'never below the API minimum');
        assert.strictEqual(cap, Math.max(16, budget) + reasoningHeadroom('low'));
    });
}

test('the floor of 16 holds even where the model does not reason', async () => {
    const provider = new OpenAIProvider();
    const captured = capture(provider);
    await provider.chat('k', null, 'gpt-4.1', MSGS, { maxTokens: 8 });
    assert.strictEqual(captured.responses.max_output_tokens, 16);
    assert.strictEqual(captured.responses.reasoning, undefined);
});

test("'none' on a model that accepts it adds no headroom", async () => {
    const provider = new OpenAIProvider();
    const captured = capture(provider);
    await provider.chat('k', null, 'gpt-6-luna', MSGS, { maxTokens: 50, reasoningEffort: 'none' });
    assert.strictEqual(captured.responses.reasoning.effort, 'none', 'Luna accepts none (OpenAI models page)');
    assert.strictEqual(captured.responses.max_output_tokens, 50);
});

test('the default effort counts: no effort asked still reasons at the model default', async () => {
    const provider = new OpenAIProvider();
    const captured = capture(provider);
    await provider.chat('k', null, 'gpt-5.6-terra', MSGS, { maxTokens: 4096 });
    assert.strictEqual(captured.responses.reasoning.effort, 'medium');
    assert.strictEqual(captured.responses.max_output_tokens, 4096 + reasoningHeadroom('medium'));
});

test('Chat Completions gets the same cap, including the default effort it does not send', async () => {
    const provider = new OpenAIProvider();
    const captured = capture(provider);
    await provider.chat('k', null, 'gpt-5.4', MSGS, { maxTokens: 64, useChatCompletions: true });
    assert.strictEqual(captured.completions.max_completion_tokens, 64 + reasoningHeadroom('medium'));

    await provider.chat('k', null, 'gpt-4o', MSGS, { maxTokens: 64, useChatCompletions: true });
    assert.strictEqual(captured.completions.max_completion_tokens, 64, 'a non-reasoning model gets no headroom');
});

test('Azure looks the effort and ceiling up on the mapped model', async () => {
    const provider = new AzureProvider();
    provider._loadDeployments = async () => [];
    provider._modelFor = (d) => (d === 'prod-chat' ? 'gpt-6.1-sol' : d);
    const captured = capture(provider);
    await provider.chat('k', 'https://x.openai.azure.com', 'prod-chat', MSGS, { maxTokens: 24, reasoningEffort: 'high' });
    assert.strictEqual(captured.responses.model, 'prod-chat');
    assert.strictEqual(captured.responses.max_output_tokens, 24 + reasoningHeadroom('high'));
});

test('the cap never passes the model ceiling, and no maxTokens sends no cap', async () => {
    assert.strictEqual(outputTokenCap({ maxTokens: 126_000, effort: 'max', modelMaxOutput: 128_000 }), 128_000);
    assert.strictEqual(outputTokenCap({ maxTokens: 200_000, effort: 'low', modelMaxOutput: 128_000 }), 200_000,
        'what the caller asked for is never cut, only the headroom is');

    const provider = new OpenAIProvider();
    const captured = capture(provider);
    await provider.chat('k', null, 'gpt-6-astra', MSGS, {});
    assert.strictEqual(captured.responses.max_output_tokens, undefined);
});

test('OPENAI_REASONING_HEADROOM_TOKENS scales the headroom; 0 switches it off', () => {
    process.env.OPENAI_REASONING_HEADROOM_TOKENS = '1000';
    assert.strictEqual(reasoningHeadroom('medium'), 1000);
    assert.strictEqual(reasoningHeadroom('high'), 2000);
    assert.strictEqual(reasoningHeadroom('low'), 500);
    process.env.OPENAI_REASONING_HEADROOM_TOKENS = '0';
    assert.strictEqual(outputTokenCap({ maxTokens: 8, effort: 'high', modelMaxOutput: 128_000 }), 16);
});

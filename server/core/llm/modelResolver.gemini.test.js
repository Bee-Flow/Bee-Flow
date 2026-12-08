// @typecheck strict
/**
 * Gemini in the tier system: reasoning detection, the fast-tier effort and
 * the tier-default temperature all answer from the Gemini catalogue
 * (core/providers/geminiModels.mts).
 *
 * Run: node --require ./testUtils/registerFeatures.js --test core/llm/modelResolver.gemini.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { useConfigRows } = require('../../testUtils/configRows');

const config = useConfigRows();

const { getTierConfig, isReasoningModel } = require('./modelResolver');

test.after(config.restore);
test.beforeEach(config.reset);

test('Gemini 4 counts as a reasoning model; Gemini 2.0 does not', () => {
    assert.strictEqual(isReasoningModel('gemini-4-neon'), true);
    assert.strictEqual(isReasoningModel('gemini-3.8-flash'), true);
    assert.strictEqual(isReasoningModel('gemini-2.5-flash'), true);
    assert.strictEqual(isReasoningModel('gemini-2.0-flash'), false);
});

test("the fast tier asks for 'minimal' where the model has it, else 'low'", async () => {
    config.rows['chat_model_tiers'] = { fast: { modelId: 'gemini-3.6-flash' } };
    assert.strictEqual((await getTierConfig('fast')).reasoningEffort, 'minimal');
    config.rows['chat_model_tiers'] = { fast: { modelId: 'gemini-3.8-flash' } };
    assert.strictEqual((await getTierConfig('fast')).reasoningEffort, 'low');
    config.rows['chat_model_tiers'] = { fast: { modelId: 'gemini-2.5-flash' } };
    assert.strictEqual((await getTierConfig('fast')).reasoningEffort, 'low');
});

test('Gemini 3+ does not get the tier-default temperature; an admin-set one stays', async () => {
    config.rows['chat_model_tiers'] = {
        fast: { modelId: 'gemini-3-flash-preview' },
        standard: { modelId: 'gemini-4-carbon', temperature: 0.3 },
        thinking: { modelId: 'gemini-2.5-pro' },
    };
    assert.strictEqual((await getTierConfig('fast')).temperature, undefined);
    assert.strictEqual((await getTierConfig('standard')).temperature, 0.3);
    assert.strictEqual(typeof (await getTierConfig('thinking')).temperature, 'number', '2.5 keeps the tier default');
});

/**
 * core/llm/outputBudget.mts: the output-token cap every caller sends.
 *
 * What this pins:
 *   - the model's ceiling comes from the provider catalogs (Claude, OpenAI,
 *     Scaleway, IONOS, the Gemini families) and is null for an unknown model;
 *   - a request above the ceiling is clamped, 0 / empty means "model maximum";
 *   - an unknown model keeps an admin's number, but a default or "maximum" is
 *     bounded by LLM_UNKNOWN_MODEL_MAX_OUTPUT;
 *   - the Claude generation guess gives Haiku 5.x 128K and Opus 4.5 64K.
 *
 * Run: cd server && node --test core/llm/outputBudget.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { modelMaxOutput, resolveMaxOutputTokens, outputBudget, raisedOutputBudget, MODEL_MAX_OUTPUT, builderRoundBudget, raiseAfterTruncation } = require('./outputBudget.mts');

test('modelMaxOutput reads the provider catalogs', () => {
    assert.strictEqual(modelMaxOutput('claude-haiku-4-5'), 64_000);
    assert.strictEqual(modelMaxOutput('claude-opus-5'), 128_000);
    assert.strictEqual(modelMaxOutput('gpt-4o-mini'), 16_384);
    assert.strictEqual(modelMaxOutput('gpt-6-astra'), 128_000);
    assert.strictEqual(modelMaxOutput('gemini-2.5-pro'), 65_536);
    assert.strictEqual(modelMaxOutput('gemini-2.0-flash'), 8192);
    assert.strictEqual(modelMaxOutput('qwen3:8b'), null);
    assert.strictEqual(modelMaxOutput(''), null);
});

test('the Claude guess knows the 5.x Haiku and the 4.5 Opus ceilings', () => {
    assert.strictEqual(modelMaxOutput('claude-haiku-5-5'), 128_000);
    assert.strictEqual(modelMaxOutput('claude-opus-4-5'), 64_000);
    assert.strictEqual(modelMaxOutput('claude-sonnet-5-5'), 128_000);
});

test('resolveMaxOutputTokens clamps to the ceiling and reads 0 as the maximum', () => {
    assert.strictEqual(resolveMaxOutputTokens('claude-haiku-4-5', 131072), 64_000);
    assert.strictEqual(resolveMaxOutputTokens('claude-haiku-4-5', 4096), 4096);
    assert.strictEqual(resolveMaxOutputTokens('claude-opus-5', MODEL_MAX_OUTPUT), 128_000);
    assert.strictEqual(resolveMaxOutputTokens('claude-opus-5', undefined), 128_000);
});

test('an unknown model keeps an admin number but bounds defaults and "maximum"', () => {
    const saved = process.env.LLM_UNKNOWN_MODEL_MAX_OUTPUT;
    try {
        delete process.env.LLM_UNKNOWN_MODEL_MAX_OUTPUT;
        assert.strictEqual(resolveMaxOutputTokens('mistral-large-latest', 100_000), 100_000);
        assert.strictEqual(resolveMaxOutputTokens('mistral-large-latest', 128_000, { fromDefault: true }), 64_000);
        assert.strictEqual(resolveMaxOutputTokens('mistral-large-latest', 0), 64_000);
        process.env.LLM_UNKNOWN_MODEL_MAX_OUTPUT = '32768';
        assert.strictEqual(resolveMaxOutputTokens('mistral-large-latest', 0), 32_768);
    } finally {
        if (saved === undefined) delete process.env.LLM_UNKNOWN_MODEL_MAX_OUTPUT;
        else process.env.LLM_UNKNOWN_MODEL_MAX_OUTPUT = saved;
    }
});

test('outputBudget raises to the floor within the ceiling', () => {
    assert.strictEqual(outputBudget('claude-opus-5', 8192, { floor: 32768 }), 32768);
    assert.strictEqual(outputBudget('gemini-2.0-flash', 4096, { floor: 32768 }), 8192);
    assert.strictEqual(outputBudget('claude-opus-5', 0, { floor: 32768 }), 128_000);
});

test('raisedOutputBudget doubles up to the ceiling', () => {
    assert.strictEqual(raisedOutputBudget('claude-haiku-4-5', 8192), 16384);
    assert.strictEqual(raisedOutputBudget('claude-haiku-4-5', 40_000), 64_000);
    assert.strictEqual(raisedOutputBudget('claude-haiku-4-5', 64_000), 64_000);
});

test('a builder round starts at the tier cap, at least 8192, and a local runtime at 8192', () => {
    assert.strictEqual(builderRoundBudget('claude-sonnet-5', 32768), 32768);
    assert.strictEqual(builderRoundBudget('claude-sonnet-5', 4096), 8192);
    assert.strictEqual(builderRoundBudget('claude-sonnet-5', undefined), 8192);
    assert.strictEqual(builderRoundBudget('claude-sonnet-5', 0), 128_000, '0 is the model maximum');
    assert.strictEqual(builderRoundBudget('qwen3:8b', 32768, { local: true }), 8192);
});

test('a cut-off builder round raises the cap once, within the model ceiling', () => {
    const state = { roundMaxTokens: 8192, truncationRaises: 0 };
    assert.strictEqual(raiseAfterTruncation(state, 'claude-haiku-4-5'), true);
    assert.strictEqual(state.roundMaxTokens, 16384);
    assert.strictEqual(raiseAfterTruncation(state, 'claude-haiku-4-5'), false, 'one raise per turn');
    const full = { roundMaxTokens: 64_000, truncationRaises: 0 };
    assert.strictEqual(raiseAfterTruncation(full, 'claude-haiku-4-5'), false, 'no room above the ceiling');
});

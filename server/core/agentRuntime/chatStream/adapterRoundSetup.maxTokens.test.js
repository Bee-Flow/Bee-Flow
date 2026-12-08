/**
 * The output cap a chat round sends (buildAdapterOptions → generationOptions):
 *   - the tier's value, held to the ceiling of the model the round really uses;
 *   - 0 means the model's maximum;
 *   - a turn with attachments gets at least 32768, within the model's ceiling;
 *   - a raised cap for a re-run round (`_maxTokensOverride`) wins.
 *
 * Run: cd server && node --test core/agentRuntime/chatStream/adapterRoundSetup.maxTokens.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { buildAdapterOptions } = require('./adapterRoundSetup');
const { TIER_DEFAULTS } = require('../../llm/modelResolver');

const deps = { tierDefaults: () => TIER_DEFAULTS };

function optionsFor({ model = 'claude-haiku-4-5', tier = 'tier:fast', tierSettings = {}, messageMetadata = {} } = {}) {
    return buildAdapterOptions({
        agent: { model: tier }, userId: 'u1', messageMetadata, modelToUse: model, conversation: { id: 'c1' },
        tools: [], tierSettings, effectiveSystemPrompt: 'sys',
    }, /** @type {Parameters<typeof buildAdapterOptions>[1]} */ (/** @type {unknown} */ (deps)));
}

test('a tier value above the round model ceiling is clamped', () => {
    assert.strictEqual(optionsFor({ tierSettings: { maxTokens: 131072 } }).maxTokens, 64_000);
});

test('0 is the model maximum', () => {
    assert.strictEqual(optionsFor({ model: 'claude-opus-5', tierSettings: { maxTokens: 0 } }).maxTokens, 128_000);
});

test('an attachment turn gets at least 32768 within the model ceiling', () => {
    const attachments = [{ name: 'a.pdf' }];
    assert.strictEqual(optionsFor({ tierSettings: { maxTokens: 4096 }, messageMetadata: { attachments } }).maxTokens, 32768);
    assert.strictEqual(optionsFor({ model: 'gpt-4o-mini', tierSettings: { maxTokens: 4096 }, messageMetadata: { attachments } }).maxTokens, 16_384);
    assert.strictEqual(optionsFor({ tierSettings: { maxTokens: 4096 } }).maxTokens, 4096, 'no attachment, no bump');
});

test('a raised cap for a re-run round wins over the tier value', () => {
    assert.strictEqual(optionsFor({ tierSettings: { maxTokens: 4096 }, messageMetadata: { _maxTokensOverride: 16384 } }).maxTokens, 16384);
});

test('a model outside any tier uses the fast default', () => {
    assert.strictEqual(optionsFor({ tier: 'claude-haiku-4-5', model: 'claude-haiku-4-5' }).maxTokens, TIER_DEFAULTS.fast.maxTokens);
});

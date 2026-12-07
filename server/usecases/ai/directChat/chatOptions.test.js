/**
 * The output cap of a direct chat turn (buildChatOptions):
 *   - the tier as stored, held to the model's own ceiling (a 400 otherwise);
 *   - 0 on the tier is the model's maximum (it used to fall back to the default);
 *   - a tier without a value gets the tier's default;
 *   - the webpage builder's floor stays within the model's ceiling.
 *
 * Run: cd server && node --test usecases/ai/directChat/chatOptions.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { buildChatOptions } = require('./chatOptions');
const { TIER_DEFAULTS } = require('../../../core/llm/modelResolver');

function turnFor({ modelId = 'claude-haiku-4-5', tier = {}, tools = [] } = {}) {
    return /** @type {Parameters<typeof buildChatOptions>[0]} */ (/** @type {unknown} */ ({
        tiers: { fast: tier }, resolvedTier: 'fast', modelId, directChatTools: tools,
        clientAbort: new AbortController(), lastResponseId: null, persistedAttachments: [],
    }));
}

test('a stored cap above the model ceiling is clamped', () => {
    const turn = turnFor({ tier: { maxTokens: 131072 } });
    buildChatOptions(turn);
    assert.strictEqual(turn.chatOptions.maxTokens, 64_000);
});

test('0 on the tier is the model maximum', () => {
    const turn = turnFor({ modelId: 'claude-opus-5', tier: { maxTokens: 0 } });
    buildChatOptions(turn);
    assert.strictEqual(turn.chatOptions.maxTokens, 128_000);
});

test('a tier without a value gets its default', () => {
    const turn = turnFor({ tier: {} });
    buildChatOptions(turn);
    assert.strictEqual(turn.chatOptions.maxTokens, TIER_DEFAULTS.fast.maxTokens);
});

test('the webpage builder floor applies within the model ceiling', () => {
    const tools = [{ function: { name: 'webpage_file_write' } }];
    const turn = turnFor({ modelId: 'gemini-2.0-flash', tier: { maxTokens: 2048 }, tools });
    buildChatOptions(turn);
    assert.strictEqual(turn.chatOptions.maxTokens, 8192);
});

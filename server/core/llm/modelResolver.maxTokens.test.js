/**
 * The output cap a tier hands its callers (getTierConfig):
 *   - the built-in defaults leave room for structured answers (fast is no
 *     longer 4096) and never exceed 64000;
 *   - 0 stored on a tier means "the model's maximum", resolved per model;
 *   - a stored value above the model's ceiling is clamped to it (a provider
 *     400 otherwise), for standard and custom tiers alike.
 *
 * Run: cd server && node --test core/llm/modelResolver.maxTokens.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const configStore = require('../../stores/configStore');
const { getTierConfig, TIER_DEFAULTS } = require('./modelResolver');

function stubConfig(t, cache) {
    t.mock.method(configStore, 'getConfig', async (key) => (Object.hasOwn(cache, key) ? cache[key] : null));
}

test('the built-in defaults give every tier room for a structured answer', () => {
    assert.ok(TIER_DEFAULTS.fast.maxTokens >= 16384, 'fast');
    assert.ok(TIER_DEFAULTS.standard.maxTokens >= 32768, 'standard');
    assert.ok(TIER_DEFAULTS.thinking.maxTokens >= 64000, 'thinking');
    assert.ok(TIER_DEFAULTS.writer.maxTokens >= 64000, 'writer');
    for (const [name, d] of Object.entries(TIER_DEFAULTS)) assert.ok(d.maxTokens <= 64000, `${name} stays within what unknown models were already sent`);
});

test('0 on a tier is the model maximum', async (t) => {
    stubConfig(t, { chat_model_tiers: { writer: { modelId: 'claude-opus-5', maxTokens: 0 } } });
    const cfg = await getTierConfig('writer');
    assert.strictEqual(cfg.maxTokens, 128_000);
});

test('a stored value above the model ceiling is clamped', async (t) => {
    stubConfig(t, { chat_model_tiers: { fast: { modelId: 'claude-haiku-4-5', maxTokens: 131072 } } });
    const cfg = await getTierConfig('fast');
    assert.strictEqual(cfg.maxTokens, 64_000);
});

test('the default is clamped to a smaller model ceiling', async (t) => {
    stubConfig(t, { chat_model_tiers: { writer: { modelId: 'gpt-4o-mini' } } });
    const cfg = await getTierConfig('writer');
    assert.strictEqual(cfg.maxTokens, 16_384);
});

test('a custom tier with 0 gets the model maximum', async (t) => {
    stubConfig(t, { custom_chat_model_tiers: [{ id: 'custom:long', modelId: 'claude-haiku-4-5', maxTokens: 0 }] });
    const cfg = await getTierConfig('custom:long');
    assert.strictEqual(cfg.maxTokens, 64_000);
});

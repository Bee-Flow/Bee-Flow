/**
 * core/llm/tierOutputBudget.mts: a call on a tier gets the cap the admin set,
 * not the built-in default; at least `floor`; within the model's ceiling; and
 * the default when the tier cannot be read.
 *
 * Run: cd server && node --test core/llm/tierOutputBudget.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { tierOutputBudget } = require('./tierOutputBudget.mts');

const TIER_DEFAULTS = { fast: { maxTokens: 16384, temperature: 0.2 }, thinking: { maxTokens: 64000, temperature: 0.7 } };

test('the admin value wins over the default, with its temperature', async () => {
    const resolver = { TIER_DEFAULTS, getTierConfig: async () => ({ maxTokens: 40000, temperature: 0.3 }) };
    assert.deepStrictEqual(await tierOutputBudget({ tierName: 'thinking', modelId: 'model-x', resolver }), { maxTokens: 40000, temperature: 0.3 });
});

test('a small cap is raised to the floor, and the result held to the model ceiling', async () => {
    const small = { TIER_DEFAULTS, getTierConfig: async () => ({ maxTokens: 2048 }) };
    assert.strictEqual((await tierOutputBudget({ tierName: 'fast', modelId: 'claude-haiku-4-5', floor: 8192, resolver: small })).maxTokens, 8192);
    const huge = { TIER_DEFAULTS, getTierConfig: async () => ({ maxTokens: 200_000 }) };
    assert.strictEqual((await tierOutputBudget({ tierName: 'fast', modelId: 'claude-haiku-4-5', resolver: huge })).maxTokens, 64_000);
});

test('the identity reaches the tier lookup', async () => {
    /** @type {unknown[]} */
    const seen = [];
    const resolver = { TIER_DEFAULTS, getTierConfig: async (/** @type {string} */ name, /** @type {unknown} */ who) => { seen.push(name, who); return {}; } };
    await tierOutputBudget({ tierName: 'thinking', modelId: 'm', userOrgId: 'o1', userId: 'u1', resolver });
    assert.deepStrictEqual(seen, ['thinking', { userOrgId: 'o1', userId: 'u1' }]);
});

test('an unreadable tier gets its built-in default', async () => {
    const broken = { TIER_DEFAULTS, getTierConfig: async () => { throw new Error('db down'); } };
    assert.deepStrictEqual(await tierOutputBudget({ tierName: 'thinking', modelId: 'model-x', resolver: broken }), { maxTokens: 64000, temperature: 0.7 });
    const none = { TIER_DEFAULTS };
    assert.strictEqual((await tierOutputBudget({ tierName: 'unknown-tier', modelId: 'model-x', resolver: none })).maxTokens, 16384, 'the fast default');
});

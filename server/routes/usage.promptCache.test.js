// @typecheck strict
/**
 * /api/usage/prompt-cache carries the cost of model switches inside `auto`
 * conversations next to the hit rate (stores/usage/turnTier.mts): how many
 * conversations switched, how often, and the cache writes paid on those turns.
 * It is the before-and-after measure of the sticky tier policy
 * (core/llm/tierStickiness.mts).
 *
 * The real router and stores on the recording database of testUtils/routeHarness.
 *
 * Run: cd server && node --test routes/usage.promptCache.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const h = require('../testUtils/routeHarness');

/** @type {string[]} */
const seen = [];
const { api } = h.routeUnderTest(test, '/api/usage', () => require('./usage'), {
    answer: (/** @type {string} */ sql) => {
        if (/LAG\(model\)[\s\S]*model_tier/.test(sql)) {
            seen.push(sql);
            return { rows: [{ auto_conversations: '12', switching_conversations: '5', switches: '9', hit_rate_with_switches: '0.2100', hit_rate_without_switches: '0.8800', switch_cache_write_tokens: '180000', switch_cache_write_cost: 0.81 }] };
        }
        // The organisation the operator names with ?orgId exists.
        if (/FROM organizations/.test(sql)) return { rows: [{ id: 'org1', name: 'Example Org' }] };
        return undefined;
    },
    user: { id: 'admin', organizationId: 'org1', role: 'admin' },
});

test('the prompt-cache report includes the auto tier switches of the week', async () => {
    const res = await api.call('GET', '/api/usage/prompt-cache?orgId=org1');
    assert.strictEqual(res.status, 200, res.text);
    assert.deepStrictEqual(res.body.auto_tier_switches, {
        auto_conversations: 12, switching_conversations: 5, switches: 9,
        hit_rate_with_switches: 0.21, hit_rate_without_switches: 0.88,
        switch_cache_write_tokens: 180000, switch_cache_write_cost: 0.81,
    });
    assert.strictEqual(seen.length, 1);
});

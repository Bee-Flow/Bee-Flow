// @typecheck strict
/**
 * The chat tier on a usage row, and the two reads of it (stores/usage/turnTier.mts):
 * the last turn of a conversation for the sticky `auto` policy, and the report
 * of what model switches inside `auto` conversations cost. On PGlite.
 *
 * Run: cd server && node --test stores/usage/turnTier.pg.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const { createLogUsage } = require('./logUsage');
const { initDB } = require('./schema');
const { getLastTurnTier, getAutoTierSwitchStats } = require('./turnTier.mts');

const RATED = {
    cost: 0, currency: 'USD', price_input: 1, price_output: 2, price_cache_read: 0.1, price_cache_write: 2,
    source: 'test-card', catalog_version: 'v1', cost_basis: 'list', at: 'now', tier: null, inference_geo: null,
    long_context: false, valid_from: null, rates: {}, multiplier: 1, notes: [],
};
const { logUsage } = createLogUsage({
    rateUsage: () => RATED,
    resolveBilledModel: () => null,
    loadCurrency: () => ({ getUsdToCurrencyRate: async () => 1 }),
    loadPaygDrain: () => ({ drainOne: async () => {} }),
});

const at = (/** @type {number} */ min) => new Date(Date.UTC(2026, 11, 7, 10, min)).toISOString();

before(async () => { await initDB(); });
after(async () => { await close(); });

test('a turn row keeps its tier and how it was chosen; other calls carry none', async () => {
    await logUsage({ source: 'tt-turn', conversation_id: 'c-row', user_id: 'u1', model: 'm', model_tier: 'custom:Ab12', tier_source: 'auto' });
    await logUsage({ source: 'tt-side', conversation_id: 'c-row', user_id: 'u1', model: 'm', model_tier: 'not a key!', tier_source: /** @type {any} */ ('guess') });
    const rows = (await pg.query(`SELECT source, model_tier, tier_source FROM ai_usage_log WHERE conversation_id = 'c-row' ORDER BY id`)).rows;
    assert.deepEqual(rows.map((r) => [r.source, r.model_tier, r.tier_source]), [['tt-turn', 'custom:Ab12', 'auto'], ['tt-side', null, null]]);
});

test('the last turn of a conversation: only turn rows, only the caller\'s own', async () => {
    await logUsage({ timestamp: at(1), conversation_id: 'c-last', user_id: 'u1', model: 'big', model_tier: 'thinking', tier_source: 'auto', prompt_tokens: 100, cached_tokens: 900, cache_creation_tokens: 50 });
    await logUsage({ timestamp: at(2), conversation_id: 'c-last', user_id: 'u1', model: 'small', source: 'title' });
    const last = await getLastTurnTier({ conversationId: 'c-last', userId: 'u1' });
    assert.deepEqual(last, { tier: 'thinking', model: 'big', at: Date.parse(at(1)), prefixTokens: 1050 });
    assert.equal(await getLastTurnTier({ conversationId: 'c-last', userId: 'someone-else' }), null);
    assert.equal(await getLastTurnTier({ conversationId: 'c-none', userId: 'u1' }), null);
});

test('the last turn ignores the rows of an Investigate run\'s planner, researchers and gap check', async () => {
    await logUsage({ timestamp: at(5), conversation_id: 'c-res', user_id: 'u1', model: 'deep', model_tier: 'pro', tier_source: 'explicit' });
    await logUsage({ timestamp: at(6), conversation_id: 'c-res', user_id: 'u1', model: 'small', model_tier: 'fast', source: 'research', agent_type: 'swarm' });
    assert.equal((await getLastTurnTier({ conversationId: 'c-res', userId: 'u1' }))?.tier, 'pro');
});

test('a prompt that already counts its cached part is not counted twice', async () => {
    await logUsage({ timestamp: at(3), conversation_id: 'c-oai', user_id: 'u1', model: 'gpt', model_tier: 'fast', tier_source: 'auto', prompt_tokens: 1000, cached_tokens: 800, prompt_includes_cache: true });
    assert.equal((await getLastTurnTier({ conversationId: 'c-oai', userId: 'u1' }))?.prefixTokens, 1000);
});

test('the switch report: switching auto conversations, their hit rate and the writes on the switch turns', async () => {
    const row = (/** @type {Record<string, unknown>} */ r) => logUsage({ user_id: 'u2', organization_id: 'org-sw', tier_source: 'auto', ...r });
    // Switches twice: fast -> deep -> fast. The second and third turn write the prefix again.
    await row({ timestamp: at(10), conversation_id: 's1', model: 'haiku', model_tier: 'fast', prompt_tokens: 100, cache_creation_tokens: 1000 });
    await row({ timestamp: at(11), conversation_id: 's1', model: 'opus', model_tier: 'deep_thinking', prompt_tokens: 100, cache_creation_tokens: 2000 });
    await row({ timestamp: at(12), conversation_id: 's1', model: 'haiku', model_tier: 'fast', prompt_tokens: 100, cache_creation_tokens: 3000 });
    await row({ timestamp: at(12), conversation_id: 's1', model: 'haiku', source: 'title' });
    // Stays on one model: reads its cache.
    await row({ timestamp: at(10), conversation_id: 's2', model: 'opus', model_tier: 'thinking', prompt_tokens: 100, cache_creation_tokens: 900 });
    await row({ timestamp: at(11), conversation_id: 's2', model: 'opus', model_tier: 'thinking', prompt_tokens: 100, cached_tokens: 900 });
    // An Investigate run's own calls in between, on other models: not turns, so no switches.
    await row({ timestamp: at(11), conversation_id: 's2', model: 'haiku', model_tier: 'fast', source: 'research', agent_type: 'swarm' });
    // Picked by the person: not an auto conversation.
    await row({ timestamp: at(10), conversation_id: 's3', model: 'a', model_tier: 'fast', tier_source: 'explicit' });
    await row({ timestamp: at(11), conversation_id: 's3', model: 'b', model_tier: 'thinking', tier_source: 'explicit' });

    const stats = await getAutoTierSwitchStats({ organizationId: 'org-sw' });
    assert.equal(stats.auto_conversations, 2);
    assert.equal(stats.switching_conversations, 1);
    assert.equal(stats.switches, 2);
    assert.equal(stats.switch_cache_write_tokens, 5000);
    assert.ok(Math.abs(stats.switch_cache_write_cost - 5000 * 2 / 1e6) < 1e-12);
    assert.equal(stats.hit_rate_with_switches, 0);
    assert.equal(stats.hit_rate_without_switches, Number((900 / 2000).toFixed(4)));
});

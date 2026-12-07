// @typecheck strict
/**
 * The usage rows of an agent turn's rounds carry the turn's tier
 * (messageMetadata.turnTier, set by ./turnSetup), on both stream paths: the
 * next `auto` turn of the conversation starts from it
 * (core/llm/tierStickiness.mts). A turn without a tier writes no tier fields.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/agentRuntime/chatStream/usageTier.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { logAdapterUsage } = require('./adapterRoundSetup');
const { logRawUsage } = require('./rawSseParts');

/** @param {Record<string, unknown>[]} rows */
const depsInto = (rows) => /** @type {any} */ ({ usageStore: { logUsage: async (/** @type {Record<string, unknown>} */ r) => { rows.push(r); } } });

/** @param {Record<string, unknown>} messageMetadata */
const turnOf = (messageMetadata) => /** @type {any} */ ({
    agent: { name: 'A', organization_id: 'org' }, agentId: 'a1', userId: 'u1', modelToUse: 'm',
    messageMetadata, conversation: { id: 'c1' }, _streamCallStart: Date.now(),
    _adapterStreamUsage: { prompt_tokens: 1 }, usage: { prompt_tokens: 1 }, finishReason: 'stop',
});

test('both stream paths write the turn tier and how it was chosen', async () => {
    /** @type {Record<string, unknown>[]} */
    const rows = [];
    const meta = { turnTier: { tierKey: 'thinking', source: 'auto' } };
    await logAdapterUsage(turnOf(meta), depsInto(rows));
    await logRawUsage(turnOf(meta), depsInto(rows));
    assert.deepEqual(rows.map((r) => [r.model_tier, r.tier_source, r.conversation_id]), [['thinking', 'auto', 'c1'], ['thinking', 'auto', 'c1']]);
});

test('a turn without a tier writes no tier fields', async () => {
    /** @type {Record<string, unknown>[]} */
    const rows = [];
    await logAdapterUsage(turnOf({ turnTier: { tierKey: null, source: 'auto' } }), depsInto(rows));
    await logRawUsage(turnOf({}), depsInto(rows));
    assert.ok(rows.every((r) => !('model_tier' in r) && !('tier_source' in r)));
});

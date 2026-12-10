// @typecheck strict
/**
 * The usage row of a direct chat turn carries the tier it ran on and whether
 * `auto` chose it: the next `auto` turn of the conversation starts from that
 * row (core/llm/tierStickiness.mts), and the switch report counts on it.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/turnUsage.test.js
 */

'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeSwaps } = require('../../../testUtils/swaps');

const usageStore = require('../../../stores/usageStore');
const { logTurnUsage } = require('./turnUsage');

/** @type {Record<string, unknown>[]} */
const rows = [];
const { swap, restore } = makeSwaps();
swap(usageStore, 'logUsage', async (/** @type {Record<string, unknown>} */ entry) => { rows.push(entry); });
after(restore);

/** @param {Record<string, unknown>} over */
const turnOf = (over) => /** @type {any} */ ({ userId: 'u1', modelId: 'm', streamUsage: {}, streamStartTime: Date.now(), convId: 'c1', ...over });

test('an auto turn records its resolved tier as auto; a picked tier as explicit', async () => {
    rows.length = 0;
    await logTurnUsage(turnOf({ modelTier: 'auto', resolvedTier: 'thinking' }));
    await logTurnUsage(turnOf({ modelTier: 'writer', resolvedTier: 'writer' }));
    assert.deepEqual(rows.map((r) => [r.model_tier, r.tier_source, r.conversation_id]), [['thinking', 'auto', 'c1'], ['writer', 'explicit', 'c1']]);
});

test('an Investigate turn records the run and the tier that wrote the answer; another turn no run', async () => {
    rows.length = 0;
    await logTurnUsage(turnOf({ modelTier: 'swarm', resolvedTier: 'swarm', research: { runId: 'run-1', writer: { tier: 'deep_thinking', modelId: 'm-deep' } } }));
    await logTurnUsage(turnOf({ modelTier: 'swarm', resolvedTier: 'swarm', research: { runId: 'run-2', writer: null } }));
    await logTurnUsage(turnOf({ modelTier: 'fast', resolvedTier: 'fast' }));
    assert.deepEqual(rows.map((r) => [r.swarm_run_id, r.model_tier]), [['run-1', 'deep_thinking'], ['run-2', 'swarm'], [null, 'fast']]);
});

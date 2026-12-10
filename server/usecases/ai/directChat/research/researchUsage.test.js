/**
 * The usage rows of an Investigate run (./researchUsage.mts): one per call, with the tier actually used.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/research/researchUsage.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { logResearchCall } = require('./researchUsage.mts');
const { fakeTurn, startRun } = require('../../../../testUtils/researchTurn.testkit');

test('a row per call with the role, the step, the run, the tier used and its own duration; the run\'s counters', async () => {
    const turn = fakeTurn({ convId: 'conv-u' });
    const run = startRun(turn);
    const rows = [];
    const store = { logUsage: async (row) => { rows.push(row); } };
    await logResearchCall(turn, run, { role: 'researcher', stepId: 's2', modelId: 'm-thinking', tier: 'thinking', usage: { prompt_tokens: 40, completion_tokens: 2 }, stopReason: 'end_turn', startedAt: Date.now() - 50 }, store);
    await logResearchCall(turn, run, { role: 'planner', stepId: null, modelId: 'm-fast', tier: 'fast', usage: null, startedAt: Date.now() }, store);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].agent_id, 'research:researcher:s2');
    assert.equal(rows[0].agent_type, 'swarm');
    assert.equal(rows[0].source, 'research');
    assert.equal(rows[0].model_tier, 'thinking');
    assert.equal(rows[0].swarm_run_id, run.runId);
    assert.equal(rows[0].conversation_id, 'conv-u');
    assert.equal(rows[0].stop_reason, 'end_turn');
    assert.ok(rows[0].duration_ms >= 50);
    assert.equal(rows[1].agent_id, 'research:planner:run');
    assert.equal(rows[1].model_tier, 'fast');
    assert.deepEqual(run.usage, { calls: 2, inputTokens: 40, outputTokens: 2 });
    assert.equal(run.tokensUsed, 42);
    run.release();
});

test('a failing store never fails the run', async () => {
    const turn = fakeTurn();
    const run = startRun(turn);
    await logResearchCall(turn, run, { role: 'reviewer', stepId: null, modelId: 'm', tier: 'fast', usage: { prompt_tokens: 1, completion_tokens: 1 }, startedAt: Date.now() }, { logUsage: async () => { throw new Error('db down'); } });
    assert.equal(run.usage.calls, 1);
    run.release();
});

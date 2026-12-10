/**
 * The gap check of an Investigate run (./researchReview.mts) and when the run skips it (./researchPhase.mts).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/research/researchReview.test.js
 */

'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { readReview, reviewResearch } = require('./researchReview.mts');
const { fakeTurn, startRun, roleModel, captureUsage } = require('../../../../testUtils/researchTurn.testkit');

const usage = captureUsage();
after(usage.restore);

const TOOLS = { available: ['web', 'internal'], bySource: { web: [], internal: [], files: [] }, summary: '' };
const PLAN = { mode: 'research', title: 'T', context: '', language: 'Dutch', complexity: 'normal', clarify: null,
    steps: [{ id: 's1', round: 1, question: 'Q1?', lookFor: 'x', sources: ['web'], depth: 'lookup' }] };
const RESULTS = [{ stepId: 's1', status: 'done', findings: 'notes', error: null, toolCount: 1, durationMs: 1 }];

test('complete gives no follow-ups, whatever else came back', () => {
    const r = readReview({ complete: true, followUps: [{ question: 'More?' }], conflicts: [] }, { followUpSteps: 2 }, TOOLS);
    assert.deepEqual(r, { complete: true, followUps: [], conflicts: [] });
});

test('follow-ups are capped, get round 2 and ids f1..; conflicts are capped too', () => {
    const r = readReview({
        complete: false,
        followUps: [{ question: 'A?', sources: ['web'], depth: 'analysis' }, { question: '' }, { question: 'B?' }, { question: 'C?' }],
        conflicts: Array.from({ length: 8 }, (_, i) => `conflict ${i} ${'x'.repeat(400)}`),
    }, { followUpSteps: 2 }, TOOLS);
    assert.equal(r.complete, false);
    assert.deepEqual(r.followUps.map((s) => [s.id, s.round, s.question]), [['f1', 2, 'A?'], ['f2', 2, 'B?']]);
    assert.equal(r.followUps[0].depth, 'analysis');
    assert.equal(r.conflicts.length, 6);
    assert.ok(r.conflicts.every((c) => c.length <= 300));
    assert.equal(readReview({ complete: false, followUps: [{ question: 'A?' }] }, { followUpSteps: 2 }, TOOLS, 3).followUps[0].id, 'f3');
});

test('not complete without a usable follow-up counts as complete; garbage is complete', () => {
    assert.equal(readReview({ complete: false, followUps: [{ question: '' }] }, { followUpSteps: 2 }, TOOLS).complete, true);
    assert.deepEqual(readReview('nonsense', { followUpSteps: 2 }, TOOLS), { complete: true, followUps: [], conflicts: [] });
});

test('reviewResearch: the reviewer tier\'s model and one usage row; a failure means complete', async () => {
    const turn = fakeTurn();
    const run = startRun(turn, {}, { fast: roleModel('fast', 'm-fast', null) });
    const calls = [];
    const r = await reviewResearch(turn, run, { plan: PLAN, results: RESULTS, tools: TOOLS }, {
        chatForcedTool: async (modelId, messages, toolDef, opts) => {
            calls.push({ modelId, name: toolDef.function.name, maxTokens: opts.maxTokens, system: messages[0].content });
            return { structured: { complete: false, followUps: [{ question: 'Gap?' }], conflicts: ['A says 9%, B says 21%'] }, usage: { prompt_tokens: 3, completion_tokens: 2 } };
        },
    });
    assert.equal(calls[0].modelId, 'm-fast');
    assert.equal(calls[0].name, 'submit_review');
    assert.equal(calls[0].maxTokens, 4000);
    assert.match(calls[0].system, /<step id="s1" status="done" question="Q1\?">\nnotes\n<\/step>/);
    assert.deepEqual(r.followUps.map((s) => s.id), ['f1']);
    assert.deepEqual(run.snapshot.models.reviewer, { tier: 'fast', modelId: 'm-fast' });
    assert.equal(usage.rows.at(-1).agent_id, 'research:reviewer:run');
    const failed = await reviewResearch(turn, run, { plan: PLAN, results: RESULTS, tools: TOOLS }, { chatForcedTool: async () => { throw new Error('boom'); } });
    assert.deepEqual(failed, { complete: true, followUps: [], conflicts: [] });
    run.release();
});

test('a client stop during the check rethrows', async () => {
    const turn = fakeTurn();
    const run = startRun(turn, {}, { fast: roleModel('fast', 'm-fast', null) });
    turn.clientAbort.abort();
    await assert.rejects(reviewResearch(turn, run, { plan: PLAN, results: RESULTS, tools: TOOLS }, { chatForcedTool: async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); } }), { name: 'AbortError' });
    run.release();
});

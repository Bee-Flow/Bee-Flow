/**
 * The plan of an Investigate run (./researchPlan.mts): what the planner sees, and how its answer is read back.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/research/researchPlan.test.js
 */

'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const plan = require('./researchPlan.mts');
const { planToolDef } = require('./researchPrompts.mts');
const { writerTierFor } = require('./researchWriter.mts');
const { fakeTurn, startRun, roleModel, limits, captureUsage } = require('../../../../testUtils/researchTurn.testkit');

const usage = captureUsage();
after(usage.restore);

const ALL = { available: ['web', 'internal', 'files'] };
const L = { maxSteps: 3 };
const FORM = { fields: [{ type: 'choice', label: 'Which year?', options: ['2025', '2026'] }] };

test('readPlan clamps the steps, maps the sources and fills the defaults', () => {
    const steps = [
        { question: 'A?', lookFor: 'x', sources: ['web', 'nonsense', 'web'], depth: 'analysis' },
        { question: '', lookFor: 'dropped' },
        { question: 'B?', sources: [] },
        { question: 'C?' },
        { question: 'D? beyond the cap' },
    ];
    const p = plan.readPlan({ mode: 'research', title: 'T', complexity: 'weird', steps }, L, ALL, 'fallback');
    assert.equal(p.mode, 'research');
    assert.equal(p.complexity, 'normal', 'an unknown complexity is normal');
    assert.deepEqual(p.steps.map((s) => s.id), ['s1', 's2', 's3']);
    assert.deepEqual(p.steps[0].sources, ['web']);
    assert.equal(p.steps[0].depth, 'analysis');
    assert.deepEqual(p.steps[1].sources, ['web', 'internal', 'files'], 'no usable source: all of them');
    assert.equal(p.steps[1].depth, 'lookup', 'a missing depth is lookup');
    assert.equal(p.steps[1].lookFor, plan.FALLBACK_LOOK_FOR);
    assert.ok(p.steps.every((s) => s.round === 1));
});

test('readPlan: an invalid clarify is research; clarify is research when not allowed; nothing usable is the fallback', () => {
    const bad = plan.readPlan({ mode: 'clarify', clarify: { fields: [] }, steps: [{ question: 'Q?' }] }, L, ALL, 'fb');
    assert.equal(bad.mode, 'research');
    assert.equal(bad.clarify, null);
    const good = plan.readPlan({ mode: 'clarify', clarify: FORM, complexity: 'complex' }, L, ALL, 'fb');
    assert.equal(good.mode, 'clarify');
    assert.equal(good.clarify.fields[0].label, 'Which year?');
    assert.equal(good.complexity, 'complex');
    const refused = plan.readPlan({ mode: 'clarify', clarify: FORM }, L, ALL, 'fb', { clarifyAllowed: false });
    assert.equal(refused.mode, 'research');
    assert.deepEqual(refused.steps.map((s) => s.question), ['fb']);
    const none = plan.readPlan(null, L, ALL, 'The newest message');
    assert.equal(none.reason, 'planner_fallback');
    assert.equal(none.steps[0].question, 'The newest message');
});

test('no sources at all is answer mode with reason no_sources', () => {
    const p = plan.readPlan({ mode: 'research', steps: [{ question: 'Q?' }] }, L, { available: [] }, 'fb');
    assert.equal(p.mode, 'answer');
    assert.equal(p.reason, 'no_sources');
    assert.deepEqual(p.steps, []);
});

test('clarifyAllowed: not with form answers, not after a clarify, not with the switch off (the enum then lacks clarify)', () => {
    const on = { clarify: true };
    assert.equal(plan.clarifyAllowed({ formAnswers: null, resolvedHistory: [] }, on), true);
    assert.equal(plan.clarifyAllowed({ formAnswers: { f1: 'x' }, resolvedHistory: [] }, on), false);
    assert.equal(plan.clarifyAllowed({ formAnswers: null, resolvedHistory: [{ role: 'assistant', swarm: { version: 2, mode: 'clarify' } }] }, on), false);
    assert.equal(plan.clarifyAllowed({ formAnswers: null, resolvedHistory: [] }, { clarify: false }), false);
    const def = planToolDef({ maxSteps: 3, clarifyAllowed: false, sources: ['web'] });
    assert.deepEqual(def.function.parameters.properties.mode.enum, ['research', 'answer']);
    assert.equal(def.function.parameters.properties.clarify, undefined);
    assert.ok(planToolDef({ maxSteps: 3, clarifyAllowed: true, sources: ['web'] }).function.parameters.properties.clarify);
});

test('previousNotes reads only a v2 snapshot, the latest one, capped', () => {
    const history = [
        { role: 'assistant', swarm: { version: 2, steps: [{ question: 'Old?', findings: 'old notes' }] } },
        { role: 'user', content: 'x' },
        { role: 'assistant', swarm: { state: 'done', workers: [{ content: 'v1 notes' }] } },
        { role: 'assistant', swarm: { version: 2, steps: [{ question: 'New?', findings: 'new notes '.repeat(20) }, { question: 'Empty?', findings: '' }] } },
    ];
    const notes = plan.previousNotes({ resolvedHistory: history }, 0);
    assert.ok(notes.startsWith('Question: New?\nnew notes'));
    assert.ok(!notes.includes('Empty?'));
    assert.ok(!notes.includes('v1 notes'));
    const capped = plan.previousNotes({ resolvedHistory: history }, 30);
    assert.ok(capped.endsWith('\n[shortened]'));
    assert.equal(plan.previousNotes({ resolvedHistory: [{ role: 'assistant', swarm: { version: 1 } }] }, 100), '');
});

test('plannerMessages: the history tail (12 messages, a character cap), the newest message as it is, tokenised', () => {
    const { _mergeIntoTokenMap } = require('../../../../core/dlp/dlpTokenMaps');
    _mergeIntoTokenMap('conv-plan-test', { '[email_1]': 'jan@example.com' });
    const older = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `turn ${i}` }));
    const newest = { role: 'user', content: [{ type: 'text', text: 'Mail jan@example.com the VAT rate' }, { type: 'image_url', image_url: { url: 'data:x' } }] };
    const turn = fakeTurn({ convId: 'conv-plan-test', messages: [{ role: 'system', content: 'sys' }, ...older, { role: 'tool', content: 'skip' }, newest] });
    const run = startRun(turn);
    const msgs = plan.plannerMessages(turn, run, { summary: 'web: agent_search', available: ['web'] }, true);
    assert.equal(msgs[0].role, 'system');
    assert.match(msgs[0].content, /submit_research_plan/);
    const tail = msgs.slice(1);
    assert.equal(tail.length, 12);
    assert.ok(!tail.some((m) => m.role === 'tool'));
    const last = tail.at(-1);
    assert.ok(Array.isArray(last.content), 'the newest message keeps its parts');
    assert.equal(last.content[0].text, 'Mail [email_1] the VAT rate');
    run.release();

    const long = Array.from({ length: 6 }, () => ({ role: 'assistant', content: 'x'.repeat(10_000) }));
    const capped = plan.conversationTail([...long, { role: 'user', content: 'q' }]);
    assert.ok(capped.length < 7, 'the character cap drops the oldest');
    assert.equal(capped.at(-1).content, 'q');
});

test('planResearch: the planner tier\'s model, one usage row, the fallback on a failure', async () => {
    const turn = fakeTurn();
    const run = startRun(turn, {}, { fast: roleModel('fast', 'm-fast', null) });
    const seen = [];
    const p = await plan.planResearch(turn, run, ALL, {
        chatForcedTool: async (modelId, messages, toolDef, opts) => {
            seen.push({ modelId, tool: toolDef.function.name, maxTokens: opts.maxTokens });
            return { structured: { mode: 'research', title: 'VAT', complexity: 'simple', steps: [{ question: 'Rate?', depth: 'lookup' }] }, usage: { prompt_tokens: 10, completion_tokens: 5 } };
        },
    });
    assert.deepEqual(seen, [{ modelId: 'm-fast', tool: 'submit_research_plan', maxTokens: 6000 }]);
    assert.equal(p.complexity, 'simple');
    assert.deepEqual(run.snapshot.models.planner, { tier: 'fast', modelId: 'm-fast' });
    assert.equal(run.usage.calls, 1);
    assert.equal(usage.rows.length, 1);
    assert.equal(usage.rows[0].agent_id, 'research:planner:run');
    assert.equal(usage.rows[0].model_tier, 'fast');
    assert.equal(usage.rows[0].swarm_run_id, run.runId);
    const failed = await plan.planResearch(turn, run, ALL, { chatForcedTool: async () => { throw new Error('boom'); } });
    assert.equal(failed.reason, 'planner_fallback');
    run.release();
});

test('planResearch: a hard stop during the planner call falls back (the run then fails visibly); a client stop rethrows', async () => {
    const turn = fakeTurn();
    const run = startRun(turn, {}, { fast: roleModel('fast', 'm-fast', null) });
    const aborted = () => { const e = new Error('aborted'); e.name = 'AbortError'; return e; };
    run.hardStop.abort(new Error('research_hard_stop'));
    const p = await plan.planResearch(turn, run, ALL, { chatForcedTool: async () => { throw aborted(); } });
    assert.equal(p.reason, 'planner_fallback');
    turn.clientAbort.abort();
    await assert.rejects(plan.planResearch(turn, run, ALL, { chatForcedTool: async () => { throw aborted(); } }), { name: 'AbortError' });
    run.release();
});

test('the writer\'s tier per mode and complexity; the researcher\'s per depth', () => {
    const tiers = limits().tiers;
    assert.equal(writerTierFor({ mode: 'research', complexity: 'simple' }, tiers), 'thinking');
    assert.equal(writerTierFor({ mode: 'research', complexity: 'normal' }, tiers), 'thinking');
    assert.equal(writerTierFor({ mode: 'research', complexity: 'complex' }, tiers), 'deep_thinking');
    assert.equal(writerTierFor({ mode: 'answer', complexity: 'complex' }, tiers), 'fast');
    assert.equal(writerTierFor({ mode: 'clarify', complexity: 'normal' }, tiers), 'fast');
    assert.equal(tiers.lookup, 'fast');
    assert.equal(tiers.analysis, 'thinking');
});

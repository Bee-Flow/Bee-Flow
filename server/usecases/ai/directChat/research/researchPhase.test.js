/**
 * The research phase of an Investigate turn (./researchPhase.mts), with fakes for the models and the tools: the
 * events in order, a run with no notes, the soft stop and a client stop.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/research/researchPhase.test.js
 */

'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { runResearchPhase, finishResearch, isResearchTurn } = require('./researchPhase.mts');
const { fakeTurn, startRun, roleModel, fakeAdapter, captureUsage, eventNames } = require('../../../../testUtils/researchTurn.testkit');

const usage = captureUsage();
after(usage.restore);

const PLAN = { mode: 'research', reason: 'facts', title: 'VAT', language: 'Dutch', complexity: 'normal', context: '',
    steps: [{ question: 'Rate?', lookFor: 'x', sources: ['web'], depth: 'lookup' }, { question: 'Exceptions?', lookFor: 'x', sources: ['web'], depth: 'analysis' }] };

/** Planner and reviewer answers by tool name; researchers answer with `notes(step question)`. */
function world({ plan = PLAN, review = { complete: true, followUps: [], conflicts: [] }, notes = (q) => `Notes on ${q} https://a.nl/${q.length}`, limits = {} } = {}) {
    const turn = fakeTurn();
    const researcher = fakeAdapter((_i, c) => ({ content: notes(String(c.messages[0].content.split('\n').find((l) => l.startsWith('Your step:')) || c.messages[0].content).slice(0, 40)) }));
    const run = startRun(turn, { parallel: 1, ...limits }, {
        fast: roleModel('fast', 'm-fast', researcher),
        thinking: roleModel('thinking', 'm-thinking', researcher),
    });
    const forced = [];
    const deps = {
        getUserAuth: async () => ({}),
        makeToolContext: () => ({ send: () => {} }),
        execute: async (c) => ({ role: 'tool', tool_call_id: c.id, content: 'r' }),
        chatForcedTool: async (modelId, _m, toolDef) => {
            forced.push(toolDef.function.name);
            return { structured: toolDef.function.name === 'submit_research_plan' ? plan : review, usage: { prompt_tokens: 1, completion_tokens: 1 } };
        },
    };
    return { turn, run, deps, researcher, forced };
}

const phases = (turn, name) => turn.events.filter((e) => e.event === name).map((e) => `${e.data.phaseId}${e.data.status ? `:${e.data.status}` : ''}`);

test('a research turn: the events in order, the writer on its tier, then the close', async () => {
    const w = world({ review: { complete: false, followUps: [{ question: 'Gap?', sources: ['web'] }], conflicts: ['A vs B'] } });
    assert.equal(isResearchTurn(w.turn), true);
    assert.equal(await runResearchPhase(w.turn, w.deps), 'continue');
    w.turn.fullContent = 'Answer ([a](https://a.nl/4))';
    finishResearch(w.turn);
    const names = eventNames(w.turn).filter((n) => n !== 'swarm_worker_tool' && n !== 'swarm_sources');
    assert.deepEqual(names, [
        'swarm_started',
        'swarm_phase_started', 'swarm_plan', 'swarm_phase_completed',
        'swarm_phase_started', 'swarm_worker_started', 'swarm_worker_completed', 'swarm_worker_started', 'swarm_worker_completed', 'swarm_phase_completed',
        'swarm_phase_started', 'swarm_review', 'swarm_plan', 'swarm_worker_started', 'swarm_worker_completed', 'swarm_phase_completed',
        'model_selected', 'swarm_phase_started',
        'swarm_phase_completed', 'swarm_completed',
    ]);
    assert.deepEqual(phases(w.turn, 'swarm_phase_started'), ['plan', 'research', 'review', 'write']);
    assert.deepEqual(phases(w.turn, 'swarm_phase_completed'), ['plan:done', 'research:done', 'review:done', 'write:done']);
    assert.deepEqual(w.forced, ['submit_research_plan', 'submit_review']);
    const started = w.turn.events[0].data;
    assert.equal(started.version, 2);
    assert.deepEqual(started.models, { planner: { tier: 'fast', modelId: 'm-fast' }, reviewer: null, writer: null });
    const write = w.turn.events.find((e) => e.event === 'swarm_phase_started' && e.data.phaseId === 'write').data;
    assert.equal(write.tier, 'thinking');
    assert.equal(w.turn.modelId, 'm-thinking');
    assert.match(w.turn.volatileMessage.content, /INVESTIGATION RESULTS[\s\S]*<conflicts>\n- A vs B/);
    assert.deepEqual(w.run.snapshot.steps.map((s) => [s.id, s.round, s.status, s.tier]), [['s1', 1, 'done', 'fast'], ['s2', 1, 'done', 'thinking'], ['f1', 2, 'done', 'fast']]);
    const done = w.turn.events.at(-1).data;
    assert.equal(done.state, 'done');
    assert.equal(done.snapshot.models.writer.modelId, 'm-thinking');
    w.run.release();
});

test('no step brings back notes: swarm_completed failed, the research_failed error, the response ends', async () => {
    const w = world({ notes: () => '' });
    assert.equal(await runResearchPhase(w.turn, w.deps), 'ended');
    const names = eventNames(w.turn);
    assert.deepEqual(names.slice(-2), ['swarm_completed', 'error']);
    assert.equal(w.turn.events.at(-2).data.state, 'failed');
    assert.equal(w.turn.events.at(-2).data.error, 'no_findings');
    assert.equal(w.turn.events.at(-1).data.code, 'research_failed');
    assert.equal(w.turn.events.at(-1).data.errorType, 'transient');
    assert.ok(phases(w.turn, 'swarm_phase_completed').includes('research:failed'));
    assert.equal(w.turn.res.writableEnded, true);
    w.run.release();
});

test('a soft time stop: limitsHit time, no gap check, the writer still runs', async () => {
    const w = world();
    let calls = 0;
    const base = w.researcher.chat;
    w.researcher.chat = async (...a) => { calls++; w.run.deadlineAt = Date.now() - 1; return base(...a); };
    assert.equal(await runResearchPhase(w.turn, w.deps), 'continue');
    assert.deepEqual(w.run.snapshot.limitsHit, ['time']);
    assert.deepEqual(w.forced, ['submit_research_plan'], 'no gap check');
    assert.ok(phases(w.turn, 'swarm_phase_completed').includes('review:skipped'));
    assert.equal(w.run.snapshot.steps[1].status, 'stopped', 'the second step never started');
    assert.equal(calls, 1);
    assert.match(w.turn.volatileMessage.content, /stopped early \(the time limit/);
    w.run.release();
});

test('a client stop propagates an AbortError and sends no swarm_completed', async () => {
    const w = world();
    w.researcher.chat = async () => { w.turn.clientGone = true; w.turn.clientAbort.abort(); throw Object.assign(new Error('aborted'), { name: 'AbortError' }); };
    await assert.rejects(runResearchPhase(w.turn, w.deps), { name: 'AbortError' });
    assert.ok(!eventNames(w.turn).includes('swarm_completed'));
    w.run.release();
});

test('answer mode skips research and review and writes on the light tier', async () => {
    const w = world({ plan: { mode: 'answer', reason: 'follow-up', title: '', complexity: 'complex', steps: [] } });
    assert.equal(await runResearchPhase(w.turn, w.deps), 'continue');
    assert.deepEqual(phases(w.turn, 'swarm_phase_completed'), ['plan:done', 'research:skipped', 'review:skipped']);
    assert.deepEqual(phases(w.turn, 'swarm_phase_started'), ['plan', 'write']);
    assert.equal(w.run.writer.tier, 'fast');
    assert.match(w.turn.volatileMessage.content, /NO NEW RESEARCH/);
    w.run.release();
});

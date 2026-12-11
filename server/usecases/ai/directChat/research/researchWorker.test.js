/**
 * One researcher of an Investigate run (./researchWorker.mts): a non-streaming tool loop on the step's model over a
 * read-only tool subset, through direct chat's own tool executor.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/research/researchWorker.test.js
 */

'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { runStep, truncateToolResult } = require('./researchWorker.mts');
const { researchToolSet } = require('./researchTools.mts');
const { setPlan } = require('./researchSnapshot.mts');
const { fakeTurn, startRun, roleModel, fakeAdapter, captureUsage } = require('../../../../testUtils/researchTurn.testkit');

const usage = captureUsage();
after(usage.restore);

const STEP = { id: 's1', round: 1, question: 'What is the VAT rate?', lookFor: 'the rate', sources: ['web'], depth: 'lookup' };
const PLAN = { mode: 'research', reason: '', title: 'VAT', context: '', language: 'Dutch', complexity: 'normal', clarify: null, steps: [STEP] };
const call = (id, name, args = {}) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });

/** A turn, its run with the lookup model, and deps whose tool context records what it is sent. */
function world({ replies, limits = {}, execute } = {}) {
    const turn = fakeTurn({ convId: 'conv-w', collectedToolHistory: [], toolCallRounds: 0 });
    const adapter = fakeAdapter(replies);
    const run = startRun(turn, { toolResultChars: 0, ...limits }, { fast: roleModel('fast', 'm-fast', adapter) });
    setPlan(run, PLAN);
    const sent = [];
    const contexts = [];
    const deps = {
        getUserAuth: async () => ({ userId: 'u1' }),
        makeToolContext: ({ userAuth, streamed }) => ({ userAuth, streamed, convId: turn.convId, send: (event, data) => sent.push({ event, data }) }),
        execute: execute ? async (c, ctx) => { contexts.push(ctx); return execute(c, ctx); } : undefined,
    };
    return { turn, run, adapter, deps, sent, contexts, tools: researchToolSet(turn) };
}

test('a tool round, then the notes; one usage row per call; the chat\'s own events stay out of the turn', async () => {
    const w = world({
        replies: [{ toolCalls: [call('c1', 'agent_search', { queries: ['btw tarief'] })], usage: { prompt_tokens: 100, completion_tokens: 10 } }, { content: 'The rate is 21%.', usage: { prompt_tokens: 150, completion_tokens: 20 } }],
        execute: async (c, ctx) => {
            ctx.send('tool_start', { name: 'agent_search' });
            ctx.send('web_results', { search: { sources: [] } });
            ctx.send('tool_end', { name: 'agent_search' });
            return { role: 'tool', tool_call_id: c.id, content: 'Found https://www.belastingdienst.nl/btw' };
        },
    });
    const r = await runStep(w.turn, w.run, { plan: PLAN, step: STEP, tools: w.tools }, w.deps);
    assert.equal(r.status, 'done');
    assert.equal(r.findings, 'The rate is 21%.');
    assert.equal(r.toolCount, 1);
    assert.deepEqual(w.sent.map((e) => e.event), ['web_results'], 'tool_start and tool_end are not forwarded');
    assert.equal(w.contexts[0].streamed, false);
    assert.deepEqual([...w.contexts[0].getOfferedToolNames()].sort(), ['agent_search', 'read_url']);
    assert.ok(w.run.seenUrls.size > 0);
    const rows = usage.rows.filter((row) => row.swarm_run_id === w.run.runId);
    assert.equal(rows.length, 2);
    for (const row of rows) {
        assert.equal(row.agent_id, 'research:researcher:s1');
        assert.equal(row.agent_type, 'swarm');
        assert.equal(row.conversation_id, 'conv-w');
        assert.equal(row.model_tier, 'fast');
        assert.equal(typeof row.duration_ms, 'number');
    }
    assert.equal(w.run.usage.calls, 2);
    const tools = w.turn.events.filter((e) => e.event === 'swarm_worker_tool').map((e) => e.data.status);
    assert.deepEqual(tools, ['start', 'done']);
    assert.deepEqual(w.turn.collectedToolHistory, [], 'the turn\'s tool history is untouched');
    assert.equal(w.turn.toolCallRounds, 0);
    w.run.release();
});

test('at the round cap a closing round without tools; empty notes get one more, then the step failed as empty', async () => {
    const w = world({
        limits: { workerRounds: 1 },
        replies: [{ toolCalls: [call('c1', 'agent_search', { query: 'x' })] }, { content: '' }, { content: '  ' }],
        execute: async (c) => ({ role: 'tool', tool_call_id: c.id, content: 'nothing' }),
    });
    const r = await runStep(w.turn, w.run, { plan: PLAN, step: STEP, tools: w.tools }, w.deps);
    assert.equal(w.adapter.calls.length, 3);
    assert.equal(w.adapter.calls[1].opts.toolChoice, 'none');
    assert.equal(w.adapter.calls[2].opts.toolChoice, 'none');
    assert.match(w.adapter.calls[2].messages.at(-1).content, /notes/i);
    assert.equal(w.adapter.calls[2].messages.filter((m) => m.role === 'assistant' && !m.tool_calls).length, 0, 'no empty answer replayed');
    assert.equal(r.status, 'failed');
    assert.equal(r.error, 'empty');
    w.run.release();
});

test('calls beyond the per-round cap get a refusal; tool results are cut', async () => {
    const w = world({
        limits: { callsPerRound: 1, toolResultChars: 20 },
        replies: [{ toolCalls: [call('c1', 'agent_search', { query: 'a' }), call('c2', 'agent_search', { query: 'b' })] }, { content: 'notes' }],
        execute: async (c) => ({ role: 'tool', tool_call_id: c.id, content: 'x'.repeat(100) }),
    });
    await runStep(w.turn, w.run, { plan: PLAN, step: STEP, tools: w.tools }, w.deps);
    const toolMessages = w.adapter.calls[1].messages.filter((m) => m.role === 'tool');
    assert.equal(toolMessages[0].content, truncateToolResult('x'.repeat(100), 20));
    assert.ok(toolMessages[0].content.endsWith('[shortened]'));
    assert.match(toolMessages[1].content, /1/);
    assert.equal(w.contexts.length, 1, 'the refused call never reached the executor');
    w.run.release();
});

test('a tool outside the step is refused by direct chat\'s offered-tool gate', async () => {
    const w = world({ replies: [{ toolCalls: [call('c1', 'kb_search', { query: 'secret' })] }, { content: 'notes' }] });
    const r = await runStep(w.turn, w.run, { plan: PLAN, step: STEP, tools: w.tools }, w.deps);
    const refusal = w.adapter.calls[1].messages.find((m) => m.role === 'tool');
    assert.match(refusal.content, /not available and was not called/);
    assert.equal(r.status, 'done');
    assert.equal(w.turn.events.filter((e) => e.event === 'swarm_worker_tool').at(-1).data.status, 'error');
    w.run.release();
});

test('a client stop: no further model calls, an AbortError', async () => {
    let w;
    w = world({
        replies: (i) => { if (i === 0) { w.turn.clientGone = true; w.turn.clientAbort.abort(); } return { toolCalls: [call(`c${i}`, 'agent_search', { query: 'x' })] }; },
        execute: async (c) => ({ role: 'tool', tool_call_id: c.id, content: 'r' }),
    });
    await assert.rejects(runStep(w.turn, w.run, { plan: PLAN, step: STEP, tools: w.tools }, w.deps), { name: 'AbortError' });
    assert.equal(w.adapter.calls.length, 1);
    assert.ok(!w.turn.events.some((e) => e.event === 'swarm_worker_completed'));
    w.run.release();
});

test('the hard stop marks the step stopped', async () => {
    let w;
    w = world({
        replies: () => { w.run.hardStop.abort(new Error('research_hard_stop')); return Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); },
    });
    const r = await runStep(w.turn, w.run, { plan: PLAN, step: STEP, tools: w.tools }, w.deps);
    assert.equal(r.status, 'stopped');
    assert.equal(r.error, 'stopped');
    assert.equal(w.turn.events.find((e) => e.event === 'swarm_worker_completed').data.status, 'stopped');
    w.run.release();
});

test('a step whose set-up throws fails on its own; it does not reject the round', async () => {
    const w = world({ replies: [] });
    w.deps.makeToolContext = () => { throw new Error('no context'); };
    const r = await runStep(w.turn, w.run, { plan: PLAN, step: STEP, tools: w.tools }, w.deps);
    assert.equal(r.status, 'failed');
    assert.equal(r.error, 'model_error');
    assert.equal(w.run.snapshot.steps[0].status, 'failed');
    w.run.release();
});

test('a model error fails the step with model_error', async () => {
    const w = world({ replies: [new Error('provider down')] });
    const r = await runStep(w.turn, w.run, { plan: PLAN, step: STEP, tools: w.tools }, w.deps);
    assert.equal(r.status, 'failed');
    assert.equal(r.error, 'model_error');
    w.run.release();
});

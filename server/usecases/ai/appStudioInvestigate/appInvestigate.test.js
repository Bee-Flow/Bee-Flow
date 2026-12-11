/**
 * Investigate in an App Studio AI step (./appInvestigate.mts), with fakes for the models, the tools and the ledger:
 * the gate (never a quiet plain call), the step's own tools for the researchers, no questions, the role models of
 * the app's owner, every call guarded and logged against the app, the result shape, the per-app slot and the job.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/appStudioInvestigate/appInvestigate.test.js
 */

'use strict';

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { runAppInvestigation, jobLimitMs } = require('./appInvestigate.mts');
const { jobFor, clearJobs } = require('./investigateJobs.mts');
const { acquireAppResearchSlot, runningForApp } = require('../directChat/research/researchGate.mts');
const { guardedAiCall } = require('../../../appStudio/aiCallGuard.mts');
const { fakeAdapter, limits } = require('../../../testUtils/researchTurn.testkit');

const OWNER = 'owner-1';
const APP = { id: 'app-inv', userId: OWNER, organizationId: 'org-1', name: 'Desk' };
const TIERS = { swarm: { modelId: 'm-swarm' }, fast: { modelId: 'm-fast' }, thinking: { modelId: 'm-thinking' }, pro: { modelId: 'm-deep' } };
const PLAN = { mode: 'research', reason: 'facts', title: 'Customer', language: 'English', complexity: 'normal', context: '',
    steps: [{ question: 'Which orders are open?', lookFor: 'x', sources: ['internal'], depth: 'lookup' }] };

afterEach(() => clearJobs());

const lookupTool = (calls) => ({
    def: { type: 'function', function: { name: 'lookup_table', description: 'Look up rows', parameters: { type: 'object', properties: {} } } },
    execute: async (args) => { calls.push(args); return { rows: [{ id: 1 }] }; },
    readOnly: true,
});

/** A world of fakes; `over` replaces any dep. */
function world({ plan = PLAN, refused = [], notes = 'Notes: two orders are open https://crm.example/orders/1', tools, ctx = {}, over = {} } = {}) {
    const seen = { refusals: [], usage: [], guarded: [], forced: [], toolCalls: [], answers: [], prepared: [] };
    let first = true;
    const adapter = fakeAdapter((_i, call) => {
        if (call.opts.tools && first) {
            first = false;
            return { content: '', toolCalls: [{ id: 'c1', type: 'function', function: { name: 'lookup_table', arguments: '{"words":"open"}' } }] };
        }
        return { content: notes, usage: { prompt_tokens: 3, completion_tokens: 2 } };
    });
    const deps = {
        hasBeta: async () => true,
        tierRefusal: async ({ tier, userId }) => { seen.refusals.push([tier, userId]); return refused.includes(tier) ? { code: 'tier_not_allowed' } : null; },
        subscriptionRefusal: async () => null,
        tierMap: async () => TIERS,
        provider: async () => ({ config: { providerType: 'test' }, adapter, apiKey: 'k', apiUrl: '' }),
        tierOptions: () => ({ maxTokens: 4000 }),
        text: async (_u, key) => `text:${key}`,
        describeError: (e) => ({ ok: false, error: String(e && e.message), code: 'step_failed', retryable: false }),
        limits: () => limits({ parallel: 1, review: true, maxMinutes: 10 }),
        logUsage: (app, model, usage, _t0, source) => { seen.usage.push({ app: app.id, model: model.modelId, tier: model.tierName, source, extra: model.usageExtra }); },
        guard: (call, info, d) => { seen.guarded.push([info.kind, info.model, d.timeoutMs]); return call(undefined); },
        modelDeps: {
            turnTierRefusal: async ({ tier, userId }) => { seen.refusals.push([tier, userId]); return refused.includes(tier) ? { code: 'tier_not_allowed' } : null; },
            resolveModelProvider: async () => ({ config: { providerType: 'test' }, adapter, apiKey: 'k', apiUrl: '' }),
        },
        chatForcedTool: async (_m, _msgs, tool) => {
            seen.forced.push(tool);
            return { structured: tool.function.name === 'submit_research_plan' ? plan : { complete: true, followUps: [], conflicts: [] }, usage: { prompt_tokens: 1, completion_tokens: 1 } };
        },
        ...over,
    };
    const stepTools = tools ?? [lookupTool(seen.toolCalls)];
    const io = {
        prompt: 'Summarise the open orders of this customer',
        prepare: async (model) => {
            seen.prepared.push(model);
            return { system: 'You are an assistant embedded in a no-code app.', user: 'Summarise the open orders', tools: stepTools, toolLines: 'You can call lookup_table on the Orders table.', hasFiles: false };
        },
        answer: async (input, model, extra) => {
            seen.answers.push({ input, model, extra });
            return { ok: true, result: { text: 'Two orders are open ([crm](https://crm.example/orders/1)).', citations: [], ...extra.resultExtra } };
        },
    };
    const request = { app: APP, step: { kind: 'ai_generate', modelTier: 'swarm' }, ctx: { viewerId: 'viewer-1', actionId: 'act1', ...ctx }, io };
    return { deps, request, seen, adapter };
}

test('the gate: the beta, the tier, the model, a public page and ai_extract each fail the step with their reason', async () => {
    const cases = [
        [{ over: { hasBeta: async () => false } }, 'research_not_enabled', 'text:app_not_enabled'],
        [{ refused: ['swarm'] }, 'research_tier_not_allowed', 'text:app_tier_not_allowed'],
        [{ over: { tierMap: async () => ({ fast: { modelId: 'm-fast' } }) } }, 'research_no_model', 'text:app_no_model'],
        [{ ctx: { investigate: 'refuse' } }, 'research_public', 'text:app_public'],
        [{ over: { subscriptionRefusal: async () => 'Your limit is reached.' } }, 'research_limit', 'Your limit is reached.'],
    ];
    for (const [opts, code, error] of cases) {
        const w = world(opts);
        const result = await runAppInvestigation(w.request, w.deps);
        assert.deepEqual([result.ok, result.code, result.error], [false, code, error], code);
        assert.equal(w.seen.prepared.length, 0, `${code}: nothing is read`);
        assert.equal(w.adapter.calls.length, 0, `${code}: no model is called`);
    }
    const extract = world();
    const refusal = await runAppInvestigation({ ...extract.request, io: null }, extract.deps);
    assert.deepEqual([refusal.ok, refusal.code], [false, 'research_extract']);
});

test('the gate asks about the OWNER, not the viewer who clicked', async () => {
    const w = world({ over: { hasBeta: async (userId) => userId === OWNER } });
    const result = await runAppInvestigation(w.request, w.deps);
    assert.equal(result.ok, true);
    assert.deepEqual(w.seen.refusals[0], ['swarm', OWNER]);
    assert.ok(w.seen.refusals.every(([, userId]) => userId === OWNER), 'every role tier is checked for the owner');
});

test('a run: the step\'s own tools, no questions, models per role, every call guarded and on the app\'s ledger, the step\'s result shape', async () => {
    const w = world();
    const result = await runAppInvestigation(w.request, w.deps);

    // The result is the step's own answer, with the sources beside the text.
    assert.equal(result.ok, true);
    assert.equal(result.result.text, 'Two orders are open ([crm](https://crm.example/orders/1)).');
    assert.deepEqual(result.result.sources.map((s) => s.url), ['https://crm.example/orders/1']);

    // The planner may not ask questions; it and the gap check ran on forced tools.
    const planTool = w.seen.forced.find((t) => t.function.name === 'submit_research_plan');
    assert.equal(planTool.function.parameters.properties.clarify, undefined);
    assert.deepEqual(w.seen.forced.map((t) => t.function.name), ['submit_research_plan', 'submit_review']);

    // The researcher saw only the step's tools, called them, and got the tool lines in its brief.
    const researcherCalls = w.adapter.calls.filter((c) => c.opts.tools);
    assert.ok(researcherCalls.length >= 1);
    assert.deepEqual(researcherCalls[0].opts.tools.map((t) => t.function.name), ['lookup_table']);
    assert.match(researcherCalls[0].messages[0].content, /About the tools of this app[\s\S]*lookup_table on the Orders table/);
    assert.deepEqual(w.seen.toolCalls, [{ words: 'open' }]);
    assert.equal(researcherCalls[0].model, 'm-fast', 'a lookup step runs on the fast tier');

    // The writer: the thinking tier for a normal plan, with the results on the system text and no tools.
    const [answer] = w.seen.answers;
    assert.equal(answer.model.modelId, 'm-thinking');
    assert.equal(answer.model.tierName, 'thinking');
    assert.equal(answer.model.callTimeoutMs, limits().callTimeoutMs);
    assert.deepEqual(answer.model.usageExtra.model_tier, 'thinking');
    assert.match(answer.extra.systemAppend, /^INVESTIGATION RESULTS[\s\S]*Follow the task's own instructions/);
    assert.deepEqual(answer.extra.tools, []);

    // The material was read for the Investigate tier's model, documents as text.
    assert.deepEqual([w.seen.prepared[0].modelId, w.seen.prepared[0].supportsNativeDocuments], ['m-swarm', false]);

    // Every model call of the run: guarded with the run's own ceiling, and one ledger row on the app.
    const calls = w.seen.forced.length + w.adapter.calls.length;
    assert.equal(w.seen.guarded.length, calls);
    assert.ok(w.seen.guarded.every(([kind, , ms]) => kind === 'investigate' && ms === limits().callTimeoutMs));
    assert.equal(w.seen.usage.length, calls);
    assert.ok(w.seen.usage.every((u) => u.app === APP.id && u.source === 'studio_app_ai' && u.extra.swarm_run_id === answer.model.usageExtra.swarm_run_id));
    assert.deepEqual([...new Set(w.seen.usage.map((u) => u.extra.model_tier))].sort(), ['fast']);
    assert.equal(runningForApp(APP.id), 0, 'the app slot is free again');
});

test('the writer follows the owner\'s groups down the ladder: thinking refused, the Investigate model writes', async () => {
    const w = world({ refused: ['thinking'] });
    const result = await runAppInvestigation(w.request, w.deps);
    assert.equal(result.ok, true);
    assert.equal(w.seen.answers[0].model.modelId, 'm-swarm');
    assert.ok(w.seen.refusals.some(([tier, userId]) => tier === 'thinking' && userId === OWNER));
});

test('nothing to look up: no researcher, the light writer, the no-research note', async () => {
    const w = world({ plan: { ...PLAN, mode: 'answer', steps: [] } });
    const result = await runAppInvestigation(w.request, w.deps);
    assert.equal(result.ok, true);
    assert.equal(w.adapter.calls.length, 0);
    assert.equal(w.seen.answers[0].model.modelId, 'm-fast');
    assert.match(w.seen.answers[0].extra.systemAppend, /^INVESTIGATE: NO NEW RESEARCH/);
    assert.deepEqual(w.seen.answers[0].extra.resultExtra.sources, []);
});

test('a step without tools does not search: nothing looked up, said as such', async () => {
    const w = world({ tools: [] });
    const result = await runAppInvestigation(w.request, w.deps);
    assert.equal(result.ok, true);
    assert.equal(w.seen.forced.length, 0, 'no planner call without sources');
    assert.match(w.seen.answers[0].extra.systemAppend, /^INVESTIGATE: NOTHING TO SEARCH WITH/);
});

test('no step brings back notes: the step fails with research_failed', async () => {
    const w = world({ notes: '' });
    const result = await runAppInvestigation(w.request, w.deps);
    assert.deepEqual([result.ok, result.code, result.error, result.retryable], [false, 'research_failed', 'text:app_failed', true]);
    assert.equal(w.seen.answers.length, 0);
});

test('the app\'s own cap: a full app fails at once with research_busy, never the owner\'s chat slots', async () => {
    const max = limits().concurrentPerApp;
    const held = [];
    for (let i = 0; i < max; i++) held.push(acquireAppResearchSlot(APP.id, max));
    try {
        const w = world();
        const result = await runAppInvestigation(w.request, w.deps);
        assert.deepEqual([result.ok, result.code, result.error, result.retryable], [false, 'research_busy', 'text:app_busy', true]);
        assert.equal(w.seen.prepared.length, 0);
    } finally {
        for (const release of held) release();
    }
});

test('the browser\'s step (defer): a job id at once, then the result through the job', async () => {
    const w = world({ ctx: { investigate: 'defer', jobActionId: 'root' } });
    const answer = await runAppInvestigation(w.request, w.deps);
    assert.equal(answer.ok, true);
    assert.equal(answer.pending.kind, 'investigate');
    assert.equal(typeof answer.pending.deadlineAt, 'number');
    assert.equal(answer.pending.waitMs, jobLimitMs(w.deps.limits()));
    assert.equal(jobFor(answer.pending.jobId, { appId: APP.id, actionId: 'act1', viewerId: 'viewer-1' }), null, 'keyed by the clicked action');
    const job = jobFor(answer.pending.jobId, { appId: APP.id, actionId: 'root', viewerId: 'viewer-1' });
    assert.ok(job);
    const outcome = await job.done;
    assert.equal(outcome.result.text, 'Two orders are open ([crm](https://crm.example/orders/1)).');
    assert.equal(job.state, 'done');
});

test('a run longer than the per-call guard of an app step completes: its calls get the run\'s own ceiling', async () => {
    const saved = process.env.STUDIO_AI_CALL_TIMEOUT_MS;
    process.env.STUDIO_AI_CALL_TIMEOUT_MS = '20';
    try {
        const slow = (ms, value) => new Promise((resolve) => setTimeout(() => resolve(value), ms));
        const w = world();
        w.deps.limits = () => limits({ parallel: 1, review: false, callTimeoutMs: 5_000 });
        w.deps.guard = (call, info, d) => guardedAiCall((signal) => slow(60, null).then(() => call(signal)), info, { ...d, log: { info: () => {} } });
        const result = await runAppInvestigation(w.request, w.deps);
        assert.equal(result.ok, true, JSON.stringify(result));
        assert.equal(w.seen.answers.length, 1);
    } finally {
        if (saved === undefined) delete process.env.STUDIO_AI_CALL_TIMEOUT_MS;
        else process.env.STUDIO_AI_CALL_TIMEOUT_MS = saved;
    }
});

test('an aborted job ends: its limit passes, every model call is cut, the step fails with research_timeout', async () => {
    const pending = [];
    const timers = { now: () => 0, setTimer: (fn, ms) => { const h = { fn, ms }; pending.push(h); return h; }, clearTimer: () => {} };
    const w = world({ ctx: { investigate: 'defer' } });
    const hanging = fakeAdapter((_i, call) => new Promise((_resolve, reject) => {
        call.opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
    }));
    w.deps.timers = timers;
    w.deps.modelDeps.resolveModelProvider = async () => ({ config: { providerType: 'test' }, adapter: hanging, apiKey: 'k', apiUrl: '' });
    w.deps.provider = w.deps.modelDeps.resolveModelProvider;
    const answer = await runAppInvestigation(w.request, w.deps);
    const job = jobFor(answer.pending.jobId, { appId: APP.id, actionId: 'act1', viewerId: 'viewer-1' }, timers);
    // Let the run reach its researcher, then fire the job's limit.
    for (let i = 0; i < 50 && hanging.calls.length === 0; i++) await new Promise((r) => setImmediate(r));
    assert.equal(hanging.calls.length, 1);
    const limit = pending.find((h) => h.ms === jobLimitMs(w.deps.limits()));
    assert.ok(limit, 'the job has its limit timer');
    limit.fn();
    const outcome = await job.done;
    assert.deepEqual([outcome.ok, outcome.code, outcome.error], [false, 'research_timeout', 'text:app_too_long']);
    assert.equal(hanging.calls[0].opts.signal.aborted, true);
    for (let i = 0; i < 50 && runningForApp(APP.id) > 0; i++) await new Promise((r) => setImmediate(r));
    assert.equal(runningForApp(APP.id), 0, 'the slot is released once the run stopped');
});

test('the job limit: the run\'s clock, its grace, the writer and reading the material; 0 when unlimited', () => {
    assert.equal(jobLimitMs({ maxMinutes: 10, hardStopGraceMs: 60_000, callTimeoutMs: 600_000 }), 600_000 + 60_000 + 1_200_000 + 120_000);
    assert.equal(jobLimitMs({ maxMinutes: 0, hardStopGraceMs: 60_000, callTimeoutMs: 600_000 }), 0);
    assert.equal(jobLimitMs({ maxMinutes: 10, hardStopGraceMs: 60_000, callTimeoutMs: 0 }), 0);
});

test("the run gets the limits of the app owner's organisation (researchLimitsFor)", async () => {
    const asked = [];
    const w = world({ over: { limits: async (orgId) => { asked.push(orgId); return limits({ parallel: 1, review: false, concurrentPerApp: 1 }); } } });
    const result = await runAppInvestigation(w.request, w.deps);
    assert.equal(result.ok, true);
    assert.deepEqual(asked, [APP.organizationId]);
    assert.deepEqual(w.seen.forced.map((t) => t.function.name), ['submit_research_plan'], 'the organisation switched the gap check off');
});

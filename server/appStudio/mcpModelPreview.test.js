'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { backgroundRunHarness } = require('../testUtils/backgroundRunHarness.testkit');
const { defaultDeps, runAction } = require('./mcpRunAction.mts');
const { _settled } = require('./backgroundRun.mts');
const runtime = require('./aiRuntime');
const { s, store, APP, pg } = backgroundRunHarness({ before, after, beforeEach });

const literal = (value) => ({ kind: 'static', value });
const expr = (value) => ({ kind: 'formula', expr: value });
const model = { kind: 'ai_generate', prompt: 'private prompt', sourceReport: true };
const config = (maxModelSteps = 2) => ({ allowLiveModels: true, maxModelSteps });
const start = { testJob: 'start', dryRun: true, expectVersion: 7, modelPreview: config() };
const rows = Array.from({ length: 5 }, (_, i) => ({ id: 'secret-' + i, text: 'z'.repeat(2200) }));
const plan = { ...model, sourceBatches: true, promptContext: literal(rows), resultVar: 'plan' };
const loop = { kind: 'loop', source: expr('vars.plan.rowBatches'), steps: [{ ...model, promptContext: expr('item.rows') }] };

function preview(steps, overrides = {}) {
    const actionId = 'act_preview';
    const action = { kind: 'sequence', background: true, steps };
    const app = { ...APP, definition: { actions: { [actionId]: action } }, definitionVersion: 7 };
    const audit = [];
    const charges = [];
    const defaults = defaultDeps();
    const deps = {
        ...defaults, now: () => s.clock, getApp: async () => app, canWrite: () => true,
        getDataModel: async () => ({ model: { tables: [] } }),
        actionRuns: () => store, takeFreeBudget: () => true,
        takeBudget: () => { charges.push('admission'); return true; },
        previewBudgets: (kind) => [{ name: 'test', daily: false, limiter: { take: async () => { charges.push(kind); return { ok: true }; } } }],
        audit: async (entry) => audit.push(entry), ...overrides,
    };
    const call = (args, uid = APP.userId) => runAction({ appId: app.id, actionId, ...args }, uid, deps);
    async function finish(job) {
        assert.equal(job.status, 'running', JSON.stringify(job));
        assert.equal(job.mode, 'modelPreview');
        assert.equal(job.free, false);
        await _settled(job.jobId);
        return call({ testJob: 'status', jobId: job.jobId });
    }
    return { app, call, finish, audit, charges };
}

function fakeModel(t, run) {
    t.mock.method(runtime, 'resolveOwnerModel', async () => ({ modelId: 'sample', tierName: 'standard' }));
    t.mock.method(runtime, 'runTextWithTools', run);
}

test('live data and model costs require owner, version, explicit dry run and a bounded opt-in together', async () => {
    const { call, charges } = preview([model]);
    for (const fields of [
        { dryRun: false }, { dryRun: undefined }, { expectVersion: 8 }, { expectVersion: null },
        { testJob: undefined }, { modelPreview: true }, { modelPreview: { allowLiveModels: false, maxModelSteps: 2 } },
        { modelPreview: config(0) }, { modelPreview: config(1.5) }, { modelPreview: config(51) }, { modelPreview: config('2') },
        { given: {} }, { mock: {} }, { modelPreview: { ...config(), unknown: true } },
    ]) assert.ok((await call({ ...start, ...fields })).error, JSON.stringify(fields));
    assert.match((await call(start, 'builder')).error, /owner/);
    assert.deepEqual(charges, []);
    const exhausted = preview([model], { takeBudget: () => false });
    assert.match((await exhausted.call(start)).error, /Too many/);
    const persisted = await pg.query('SELECT id FROM studio_app_action_runs');
    assert.equal(persisted.rows.length, 0);
});

test('the executor and planner run past the inline deadline without applying writes, sending, or retaining payloads', async (t) => {
    const submitted = [];
    fakeModel(t, async (_app, _model, args) => {
        submitted.push(args.user);
        s.clock += 165_000;
        return { text: 'private model response' };
    });
    const run = preview([plan, loop, { kind: 'create_record', tableId: 'secret-table', values: {} },
        { kind: 'send_email', mode: 'draft' }, { kind: 'transaction', steps: [{ kind: 'delete_record' }] },
        { kind: 'run_automation' }, { kind: 'request_approval' }]);
    const done = await run.finish(await run.call(start));
    assert.equal(done.status, 'success', JSON.stringify(done));
    assert.equal(done.summary.durationMs, 330_000);
    assert.equal(done.summary.skipped, 5);
    assert.equal(done.summary.writeSteps, 0);
    assert.deepEqual(run.charges, ['admission', 'ai_generate', 'ai_generate', 'ai_generate']);
    assert.equal(run.audit[0].modelPreview, true);
    assert.equal(submitted.length, 2);
    assert.ok(submitted[1].includes('secret-4'), 'the tail reached the provider boundary');
    const coverage = done.summary.coverage;
    assert.equal(coverage.batchesVerified, 2);
    assert.equal(coverage.batchesUnverified, 0);
    assert.equal(coverage.rowsIncluded, rows.length);
    assert.equal(coverage.incomplete, false);
    assert.equal(coverage.modelAttempts, 2);
    assert.deepEqual(done.progress.coverage, coverage);
    const raw = await pg.query('SELECT * FROM studio_app_action_runs WHERE id = $1', [done.jobId]);
    assert.doesNotMatch(JSON.stringify([raw.rows, done, run.audit]), /private|secret-|zzz|row_[a-f0-9]{20}/);
});

test('the step ceiling includes retries and leaves unfinished groups visible after an early stop', async (t) => {
    let calls = 0;
    fakeModel(t, async () => { calls++; return { text: 'ok' }; });
    const run = preview([plan, loop]);
    const done = await run.finish(await run.call({ ...start, modelPreview: config(1) }));
    assert.equal(done.code, 'model_step_limit', JSON.stringify(done));
    assert.equal(calls, 1);
    assert.equal(done.summary.coverage.batchesVerified, 1);
    assert.equal(done.summary.coverage.batchesUnverified, 1);
    assert.equal(done.summary.coverage.incomplete, true);
    const retry = preview([{ ...model, retry: { times: 1, delayMs: 0 } }], {
        executeStep: async () => ({ ok: false, retryable: true, code: 'ai_no_output', error: 'private provider error' }),
    });
    const failed = await retry.finish(await retry.call({ ...start, modelPreview: config(1) }));
    assert.equal(failed.code, 'model_step_limit', JSON.stringify(failed));
    assert.equal(failed.summary.coverage.modelFailures, 1);
    assert.doesNotMatch(JSON.stringify(failed), /private/);
});

test('the preview strips extraction writes and refuses network tools and unmapped external steps at dispatch', async () => {
    const executed = [];
    const deps = { executeStep: async (_app, _model, step, ctx) => {
        executed.push({ step, ctx });
        return { ok: true, result: { sourceReport: { read: 999, modelCalled: true } } };
    } };
    const run = preview([{ kind: 'ai_extract', writeTo: { tableId: 't' } }], deps);
    const result = await run.finish(await run.call(start));
    assert.equal(executed.length, 1);
    assert.equal(executed[0].step.writeTo, undefined);
    assert.equal(executed[0].ctx.dryRun, true);
    assert.equal(executed[0].ctx.modelPreview, true);
    assert.equal(result.summary.coverage.filesRead, 0, 'a model field is not a trusted receipt');
    assert.equal(result.summary.coverage.missingReports, 1);
    for (const step of [{ ...model, webSearch: true }, { ...model, knowledgeBaseIds: ['kb'] }, { kind: 'http_request' }]) {
        const denied = preview([step], deps);
        const done = await denied.finish(await denied.call(start));
        assert.equal(done.code, 'preview_step_refused', JSON.stringify(done));
    }
    assert.equal(executed.length, 1);
});

test('a pending mailbox link stays unresolved and is counted as unreadable', async (t) => {
    fakeModel(t, () => assert.fail('no readable document'));
    const mailbox = t.mock.method(require('./mailboxAttachments'), 'materializeAttachment', () => assert.fail('no mailbox access'));
    const attachments = literal([{ kind: 'mailbox_attachment', attachmentId: 'private-id', name: 'private.pdf' }]);
    const run = preview([{ ...model, attachments }]);
    const done = await run.finish(await run.call(start));
    assert.equal(done.status, 'success', JSON.stringify(done));
    assert.equal(mailbox.mock.callCount(), 0);
    assert.equal(done.summary.coverage.filesUnreadable, 1);
    assert.equal(done.summary.coverage.modelSkipped, 1);
    assert.equal(done.summary.coverage.incomplete, true);
    assert.doesNotMatch(JSON.stringify(done), /private/);
});

test('polling, cancellation, progress and the preview lock survive a reconnect and cannot cross owners or actions', async (t) => {
    const gate = Promise.withResolvers();
    const entered = Promise.withResolvers();
    let calls = 0;
    fakeModel(t, async () => { calls++; entered.resolve(); await gate.promise; return { text: 'private' }; });
    const run = preview([plan, loop]);
    const job = await run.call(start);
    try {
        await Promise.race([entered.promise, _settled(job.jobId)]);
        const request = { testJob: 'status', jobId: job.jobId };
        const progress = await run.call(request);
        assert.equal(progress.status, 'running', JSON.stringify(progress));
        assert.equal(progress.progress.coverage.batchesUnverified, 2);
        assert.equal(progress.progress.coverage.inFlight, 1);
        assert.match((await run.call(request, 'builder')).error, /owner/);
        assert.match((await run.call({ ...request, actionId: 'other' })).error, /not found/);
        assert.match((await run.call(start)).error, /another/i);
        assert.equal((await run.call({ ...request, testJob: 'cancel' })).status, 'cancelling');
    } finally { gate.resolve(); }
    const done = await run.finish(job);
    assert.equal(done.status, 'cancelled');
    assert.equal(calls, 1);
    assert.equal(done.summary.coverage.batchesUnverified, 1);
});

test('a changed draft or a spent step budget blocks the next real model execution', async () => {
    let calls = 0;
    let reads = 0;
    const read = { kind: 'set_variable', name: 'items', value: { kind: 'records', tableId: 'data' } };
    const run = preview([model, read, model], { readData: async () => { reads++; return []; }, executeStep: async () => {
        calls++;
        run.app.definitionVersion++;
        return { ok: true };
    } });
    const done = await run.finish(await run.call(start));
    assert.equal(done.code, 'preview_stale');
    assert.equal(calls, 1);
    assert.equal(reads, 0);
    const denied = preview([model], {
        previewBudgets: () => [{ daily: true, name: 'limited', limiter: { take: async () => ({ ok: false }) } }],
        executeStep: async () => assert.fail('quota must be checked before dispatch'),
    });
    const failed = await denied.finish(await denied.call(start));
    assert.equal(failed.summary.issues[0].code, 'rate_limited');
    assert.equal(failed.summary.coverage.modelAttempts, 0);
});

test('called actions inside loops cannot send mail, enable external tools or obtain a fresh model allowance', async () => {
    const executed = [];
    const nested = [{ kind: 'loop', source: literal([1, 2]), steps: [{ kind: 'call_action', actionId: 'act_inner' }] }];
    const run = preview(nested, { executeStep: async (_app, _model, step) => {
        executed.push(step.kind);
        return { ok: true, result: 1 };
    } });
    const child = { kind: 'sequence', steps: [{ kind: 'send_email', mode: 'draft' }, model] };
    run.app.definition.actions.act_inner = child;
    const restricted = await run.finish(await run.call({ ...start, modelPreview: config(1) }));
    assert.equal(restricted.code, 'model_step_limit', JSON.stringify(restricted));
    assert.deepEqual(executed, ['ai_generate']);
    child.steps = [{ kind: 'http_request' }, model];
    const external = await run.finish(await run.call(start));
    assert.equal(external.code, 'preview_step_refused');
    assert.deepEqual(executed, ['ai_generate']);
});

test('a stale preview keeps progress and no later model step runs on the old worker', async (t) => {
    let calls = 0;
    fakeModel(t, async () => {
        calls++;
        await pg.query("UPDATE studio_app_action_runs SET last_activity_at = NOW() - interval '1 hour'");
        assert.equal(await store.markStaleInterrupted(90_000), 1);
        return { text: 'private answer' };
    });
    const run = preview([plan, loop]);
    const done = await run.finish(await run.call(start));
    assert.equal(done.status, 'interrupted', JSON.stringify(done));
    assert.equal(calls, 1);
    assert.equal(done.progress.coverage.batchesUnverified, 2);
    assert.equal(done.progress.coverage.incomplete, true);
    assert.doesNotMatch(JSON.stringify(done), /private|secret-/);
});

test('identical file groups need separate complete receipts and partial receipts never count as verified', () => {
    const coverage = require('./mcpPreviewCoverage.mts').previewCoverage(3);
    const group = { sourceIds: ['doc_1', 'doc_2'] };
    coverage.record(plan, { ok: true, result: { fileBatches: [group, group], omitted: [{ sourceId: 'row_1' }] } });
    const observe = (partial) => {
        coverage.totals.modelAttempts++;
        const sourceReport = { modelCalled: true, partial, documents: [{ sourceId: 'doc_2' }, { sourceId: 'doc_1' }] };
        coverage.record(model, { ok: true, result: { sourceReport } });
    };
    observe(true);
    observe(false);
    assert.equal(coverage.snapshot().batchesUnverified, 1);
    observe(false);
    assert.equal(coverage.snapshot().batchesVerified, 2);
    assert.equal(coverage.snapshot().incomplete, true);
    assert.equal(coverage.snapshot().plannedOmissions, 1);
    assert.doesNotMatch(JSON.stringify(coverage.snapshot()), /doc_1|row_1/);
});

test('page receipts cover exactly the planned ranges on the planned PDF revision, never the whole file', () => {
    const { previewCoverage } = require('./mcpPreviewCoverage.mts');
    const pdf = { sourceId: 'doc_1', fingerprint: 'private-hash', totalPages: 3 };
    const first = { start: 1, end: 2 };
    const last = { start: 3, end: 3 };
    const coverage = previewCoverage(5);
    coverage.record(plan, { ok: true, result: { ...pdf, pageBatches: [first, last] } });
    const observe = (target, range, pageNumbers, extra = {}) => {
        target.totals.modelAttempts++;
        const documents = [{ ...pdf, status: 'read', range, pageNumbers, ...extra }];
        target.record(model, { ok: true, result: { sourceReport: { modelCalled: true, partial: false, documents } } });
    };
    observe(coverage, last, [3]);
    assert.equal(coverage.snapshot().batchesUnverified, 1);
    assert.equal(coverage.snapshot().incomplete, true);
    observe(coverage, first, [1, 2]);
    assert.equal(coverage.snapshot().incomplete, false);
    assert.doesNotMatch(JSON.stringify(coverage.snapshot()), /private-hash|doc_1/);

    const other = previewCoverage(4);
    other.record(plan, { ok: true, result: { ...pdf, pageBatches: [first, last], fileBatches: [{ sourceIds: ['doc_1'] }] } });
    observe(other, last, [3], { fingerprint: 'changed' });
    observe(other, first, [1, 3]);
    observe(other, last, [3]);
    observe(other, last, [3]);
    assert.equal(other.snapshot().batchesUnverified, 2);
    assert.equal(other.snapshot().unplannedRanges, 3);
    assert.equal(other.snapshot().incomplete, true);
});

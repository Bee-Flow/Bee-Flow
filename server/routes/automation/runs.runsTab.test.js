/**
 * The Runs tab's endpoints (handoff 5), on a real Express app:
 *   - GET /:id/runs passes q / startedBy / tests to the store, decorates the
 *     rows, and carries the segment counts on the first page only;
 *   - the org log refuses a startedBy filter;
 *   - POST /:id/runs/:runId/retry runs any FINISHED run again (409 otherwise)
 *     with the same input and entry trigger, and answers the new run's id.
 *
 * No module mocking: functions are swapped ON the module objects for the
 * duration of the file and put back after (access.routes.test.js does the same).
 *
 * Run: cd server && node --test routes/automation/runs.runsTab.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert');

const { serve } = require('../../testUtils/routeHarness');
const { makeSwaps } = require('../../testUtils/swaps');
const automationStore = require('../../stores/automationStore');
const userStore = require('../../stores/userStore');
const permissions = require('../../auth/permissions');
const runner = require('../../core/automationRunner');

const A1 = {
    id: 'a1', userId: 'owner', organizationId: 'org1', title: 'Invoices', version: 5, liveVersion: 3,
    liveDefinition: { trigger: { id: 't', kind: 'manual' }, triggers: [{ id: 't2', kind: 'webhook' }], steps: [] },
    definition: { trigger: { id: 't', kind: 'manual' }, triggers: [{ id: 't2', kind: 'webhook' }], steps: [{ id: 's1', type: 'integration_action' }, { id: 's2', type: 'notification' }] },
};
const RUNS = {
    done: { id: 'done', automationId: 'a1', userId: 'owner', status: 'success', triggerKind: 'webhook', triggerPayload: { a: 1 }, rootStepId: 't2', isTest: false, mode: 'live' },
    waiting: { id: 'waiting', automationId: 'a1', userId: 'owner', status: 'success', triggerKind: 'form', mode: 'live' },
    preview: { id: 'preview', automationId: 'a1', userId: 'owner', status: 'error', triggerKind: 'dry_run', mode: 'dry_run', isTest: true },
};
const seen = { listFilters: [], facetFilters: [], executed: [] };
const { swap, restore } = makeSwaps();

let api;

before(() => {
    swap(automationStore, 'getAutomation', async (id) => (id === 'a1' ? JSON.parse(JSON.stringify(A1)) : null));
    swap(automationStore, 'listSharesForAutomation', async () => []);
    swap(automationStore, 'listRunsForAutomation', async (_id, filters) => {
        seen.listFilters.push(filters);
        return {
            runs: [{ id: 'r1', automationId: 'a1', version: 3, status: 'error', triggerKind: 'manual', startedByUserId: 'owner', outcome: { code: 'stopped_at', params: { step: 'Read', stepId: 's1' }, text: 'Stopped at "Read": no access' } }],
            nextCursor: 'next',
        };
    });
    swap(automationStore, 'getRunFacetsForAutomation', async (_id, filters) => {
        seen.facetFilters.push(filters);
        return { status: { success: 3, error: 1, awaiting_approval: 1, running: 1 } };
    });
    swap(automationStore, 'getJourneyStepStatuses', async () => new Map([['r1', [{ stepId: 's1', status: 'error', attempts: 1 }]]]));
    swap(automationStore, 'getVersionDefinitions', async () => new Map());
    swap(automationStore, 'getPendingApprovalIdsForRuns', async () => new Map());
    swap(automationStore, 'getRun', async (id) => (RUNS[id] ? { ...RUNS[id] } : null));
    swap(automationStore, 'getLatestRunInChain', async (id) => (id === 'waiting' ? { id: 'waiting-leg', status: 'awaiting_form' } : null));
    swap(automationStore, 'getRunSteps', async () => []);
    swap(userStore, 'getUser', async (id) => ({ id, organizationId: 'org1', groups: [] }));
    swap(userStore, 'getUserAvatarsByIds', async (ids) => ids.map(id => ({ id, displayName: id === 'owner' ? 'Olga' : id })));
    swap(permissions, 'resolveFreshAccountPermissions', require('../../testUtils/automationAuthor.testkit').resolveFreshAccountPermissions);
    swap(permissions, 'hasPermissionInOrg', async () => false);
    swap(runner, 'executeAutomation', async (a, opts) => {
        seen.executed.push(opts);
        const created = { id: 'new-run' };
        if (opts.onRunCreated) await opts.onRunCreated(created);
        return { id: 'new-run', status: 'success' };
    });

    api = serve('/', [require('./runs'), require('./webhooksAndRunOps')]);
});

after(async () => {
    restore();
    await api.close();
});

const call = (method, path, { as = 'owner', body } = {}) => api.call(method, path, { body, user: { id: as } });

test('GET /:id/runs: filters reach the store, rows are decorated, counts ride on the first page', async () => {
    seen.listFilters.length = 0;
    seen.facetFilters.length = 0;
    const res = await call('GET', '/a1/runs?status=error&q=invoice&startedBy=me&tests=exclude&since=2026-09-21T00:00:00.000Z');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(seen.listFilters[0], {
        status: ['error'], sinceTs: '2026-09-21T00:00:00.000Z', q: 'invoice', startedBy: 'owner', tests: 'exclude',
        cursor: undefined, limit: undefined, viewerUserId: 'owner',
    });
    // The counts ignore the status being chosen, and nothing else.
    assert.deepStrictEqual(seen.facetFilters[0], { sinceTs: '2026-09-21T00:00:00.000Z', q: 'invoice', startedBy: 'owner', tests: 'exclude', viewerUserId: 'owner' });
    assert.deepStrictEqual(res.body.facets, {
        all: 6, failed: 1, waiting: 1, running: 1,
        byStatus: { success: 3, error: 1, awaiting_approval: 1, running: 1 },
    });
    const row = res.body.runs[0];
    assert.deepStrictEqual(row.startedBy, { id: 'owner', name: 'Olga' });
    assert.strictEqual(row.howStarted, 'manual');
    assert.strictEqual(row.isTest, false);
    assert.strictEqual(row.version, 3);
    assert.strictEqual(row.stepsTotal, 2, 'the automation\'s definition stands in for a missing snapshot');
    assert.deepStrictEqual(row.stepStatuses, ['error', 'pending']);
    assert.strictEqual(row.outcome.code, 'stopped_at');

    const page2 = await call('GET', '/a1/runs?cursor=next');
    assert.strictEqual(page2.body.facets, undefined, 'a later page carries no counts');
});

test('GET /:id/runs: a bad tests value or an over-long q is a 400', async () => {
    assert.strictEqual((await call('GET', '/a1/runs?tests=maybe')).status, 400);
    assert.strictEqual((await call('GET', `/a1/runs?q=${'x'.repeat(101)}`)).status, 400);
});

test('GET /_runs/org: startedBy is refused (the org log carries no identity)', async () => {
    const undo = swap(permissions, 'hasPermissionInOrg', async () => true);
    try {
        const res = await call('GET', '/_runs/org?startedBy=someone');
        assert.strictEqual(res.status, 400);
        assert.strictEqual(res.body.code, 'filter_not_available');
    } finally {
        undo();
    }
});

test('retry: a finished run runs again with the same input and entry trigger, and answers the new id', async () => {
    seen.executed.length = 0;
    const res = await call('POST', '/a1/runs/done/retry');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.runId, 'new-run');
    const opts = seen.executed[0];
    assert.strictEqual(opts.triggerKind, 'webhook');
    assert.deepStrictEqual(opts.triggerPayload, { a: 1 });
    assert.strictEqual(opts.rootStepId, 't2');
    assert.strictEqual(opts.parentRunId, 'done');
    assert.strictEqual(opts.mode, 'live');
    assert.strictEqual(opts.startedByUserId, 'owner');
});

test('retry: a preview is run again as a preview', async () => {
    seen.executed.length = 0;
    const res = await call('POST', '/a1/runs/preview/retry');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(seen.executed[0].mode, 'dry_run');
    assert.strictEqual(seen.executed[0].isTest, true);
});

async function retryWith(fields) {
    const id = 'recorded';
    RUNS[id] = { ...RUNS.done, ...fields, id };
    seen.executed.length = 0;
    try {
        return await call('POST', `/a1/runs/${id}/retry`);
    } finally { delete RUNS[id]; }
}

test('retry: never turn a step run or a controlled scenario into a full run', async () => {
    for (const fields of [
        { triggerKind: 'manual_step' },
        { profile: { v: 1, kind: 'test', origin: 'builder_step' } },
        { profile: { v: 1, kind: 'test', stopAfterStepId: 's1' } },
        { profile: { v: 1, kind: 'dry', pauses: 'harness' } },
    ]) {
        const res = await retryWith(fields);
        assert.strictEqual(res.status, 409);
        assert.strictEqual(res.body.code, 'run_requires_context');
        assert.equal(seen.executed.length, 0);
    }
});

test('retry: preserve interactive simulation, historical preview signals and real test runs', async () => {
    for (const fields of [
        { triggerKind: 'dry_run' },
        { profile: { v: 1, kind: 'dry', pauses: 'real' } },
        { profile: { v: 1, kind: 'test', effects: 'simulated' } },
        { mode: 'dry_run', profile: { v: 1, kind: 'production' } },
    ]) {
        assert.equal((await retryWith(fields)).status, 200);
        const opts = seen.executed[0];
        assert.equal(opts.mode, 'dry_run');
        assert.equal(opts.isTest, true);
        if (fields.profile?.pauses === 'real') assert.equal(opts.pausesRequested, true);
    }
    assert.equal((await retryWith({ profile: { v: 1, kind: 'test' }, triggerPayload: false })).status, 200);
    assert.equal(seen.executed[0].mode, 'live');
    assert.equal(seen.executed[0].isTest, true);
    assert.equal(seen.executed[0].triggerPayload, false);
});

test('retry: a journey still waiting on someone is refused with 409 run_not_finished', async () => {
    seen.executed.length = 0;
    const res = await call('POST', '/a1/runs/waiting/retry');
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.body.code, 'run_not_finished');
    assert.deepStrictEqual(res.body.details, { status: 'awaiting_form' });
    assert.strictEqual(seen.executed.length, 0);
});

test('retry: created replies as soon as the new row exists', async () => {
    const res = await call('POST', '/a1/runs/done/retry', { body: { respond: 'created' } });
    assert.strictEqual(res.status, 202);
    assert.ok(res.body.accepted && res.body.pending);
    assert.strictEqual(res.body.runId, 'new-run');
});

test('retry: an explicit start refusal cannot appear as a successful submission', async t => {
    const { HttpError } = require('../../core/http/errors');
    t.mock.method(runner, 'executeAutomation', async () => { throw new HttpError(403, 'owner_inactive', 'Inactive'); });
    const res = await call('POST', '/a1/runs/done/retry');
    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.body.code, 'owner_inactive');
    assert.ok(!res.body.accepted);
});

test('version retry compares both copies on recorded input and rechecks the exact review before a live dispatch', async t => {
    const source = { ...RUNS.done, id: 'failed', triggerKind: 'manual', rootStepId: 't', status: 'error', version: 2 };
    const previous = {
        trigger: { id: 't', type: 'trigger', kind: 'manual' },
        steps: [{ id: 'send', label: 'Alert', type: 'notification' }], edges: [{ from: 't', to: 'send' }],
        runPolicy: { connections: 'owner', concurrency: 'serial' },
    };
    const settings = { concurrency: 'parallel', maxConcurrentRuns: 2 };
    const cache = { id: 'keep', type: 'http_request', method: 'GET', cacheInto: { datatableId: 'orders' } };
    const current = { ...A1, definition: { ...A1.definition, runPolicy: settings },
        liveDefinition: { ...A1.liveDefinition, steps: [cache], edges: [{ from: 't', to: 'keep' }] } };
    t.mock.method(automationStore, 'getAutomation', async () => current);
    t.mock.method(automationStore, 'getVersionDefinition', async (_id, version) => version === 2 ? previous : null);
    t.mock.method(automationStore, 'getRunsInChain', async () => [source]);
    t.mock.method(automationStore, 'getRunStepsForChain', async () => []);
    const runs = new Map([[source.id, source]]);
    t.mock.method(automationStore, 'getRun', async id => runs.get(id) || null);
    const executed = [];
    t.mock.method(runner, 'executeAutomation', async (a, opts) => {
        executed.push({ a, opts });
        const run = { id: 'new-' + executed.length, automationId: a.id, userId: a.userId, version: a.version, status: 'success',
            parentRunId: opts.parentRunId, startedByUserId: opts.startedByUserId, mode: opts.mode, rootStepId: opts.rootStepId };
        runs.set(run.id, run);
        await opts.onRunCreated(run);
        return run;
    });
    let enabled = true;
    const checks = t.mock.method(require('./activate'), 'checkBeforeLive', async () => ({ ok: enabled }));
    const retry = body => call('POST', '/a1/runs/failed/retry', { body });
    assert.equal((await retry({ versionMode: 'original' })).status, 409);
    assert.equal(executed.length, 0);
    for (const patch of [{ isTest: true }, { connectionsMode: 'caller' }, { version: 3 }, { version: 1 }, { rootStepId: 'old-trigger' }, { status: 'success' }]) {
        runs.set(source.id, { ...source, ...patch });
        assert.equal((await retry({ versionMode: 'compare' })).status, patch.connectionsMode ? 403 : 409, JSON.stringify(patch));
        assert.equal(executed.length, 0);
    }
    runs.set(source.id, source);
    const res = await retry({ versionMode: 'compare' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { review, original, current: live } = res.body;
    assert.deepEqual([original.version, live.version], [2, 3]);
    assert.deepEqual(original.actions.map(action => action.stepId), ['send']);
    assert.deepEqual(live.actions.map(action => [action.stepId, action.effect]), [['keep', 'writes']]);
    assert.deepEqual(executed.map(({ a, opts }) => [a.version, opts.mode, opts.triggerPayload, opts.harness.recordedReads.recordedOnly]),
        [[2, 'dry_run', { a: 1 }, true], [3, 'dry_run', { a: 1 }, true]]);
    const request = { versionMode: 'original', review, confirmSideEffects: true };
    assert.equal((await retry({ ...request, confirmSideEffects: false })).status, 409);
    assert.equal((await retry({ ...request, review: { ...review, original: 'wrong' } })).status, 409);
    settings.maxConcurrentRuns = 1;
    assert.equal((await retry(request)).status, 409);
    settings.maxConcurrentRuns = 2;
    runs.get(review.current).status = 'running';
    assert.equal((await retry(request)).status, 409);
    runs.get(review.current).status = 'success';
    enabled = false;
    assert.equal((await retry(request)).status, 409);
    assert.equal(executed.length, 2);
    enabled = true;
    for (const [versionMode, version] of [['original', 2], ['current', 3]]) {
        const response = await retry({ ...request, versionMode });
        assert.equal(response.status, 200, JSON.stringify(response.body));
        const { a, opts } = executed.at(-1);
        assert.equal(a.version, version);
        assert.deepEqual(a.definition.runPolicy, settings);
        assert.equal(opts.mode, 'live');
        assert.equal(opts.parentRunId, 'failed');
        assert.deepEqual(opts.triggerPayload, source.triggerPayload);
        assert.equal(opts.harness, undefined);
    }
    assert.equal(checks.mock.callCount(), 3);
    assert.equal(A1.liveVersion, 3);
});

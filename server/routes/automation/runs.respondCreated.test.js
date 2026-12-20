'use strict';

/**
 * The run-starting endpoints answer within a cap, and a 202 always names the
 * run (run-watch F1): POST /:id/run, /:id/dry-run and /:id/steps/:stepId/run.
 *
 *   respond: 'created'   202 { accepted, pending, runId } as soon as the run exists
 *   (default)            200 { run, steps } when it ends within the cap
 *   a runner that ends without a run (and never named one) is a 500, not a 202
 *
 * Route handlers invoked directly (same technique as runs.triggerStepId.test.js).
 * Run: node --test routes/automation/runs.respondCreated.test.js
 */
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { randomUUID } = require('node:crypto');
const { runStartId } = require('../../shared/automation/runStartId.mts');
const { makeSwaps } = require('../../testUtils/swaps');
const automationStore = require('../../stores/automationStore');
const runner = require('../../core/automationRunner');

const DEF = { trigger: { id: 'trg', kind: 'manual' }, steps: [{ id: 's1', type: 'set', fields: {} }], edges: [{ from: 'trg', to: 's1' }] };
const AUTOMATION = { id: 'a1', userId: 'user1', definition: DEF, liveVersion: 1, liveDefinition: DEF };
let behaviour = 'fast';
let held = null;

async function whileRunnerIsHeld(check) {
    held = Promise.withResolvers();
    const previousCap = process.env.AUTOMATION_RUN_RESPONSE_CAP_MS;
    // A request for 'created' must return before the runner completes, even
    // with no response cap. A watchdog only prevents a broken test hanging.
    process.env.AUTOMATION_RUN_RESPONSE_CAP_MS = '0';
    let watchdog;
    try {
        await Promise.race([check(), new Promise((_, reject) => {
            watchdog = setTimeout(() => reject(new Error('No reply while runner held')), 10000);
        })]);
    } finally {
        clearTimeout(watchdog);
        held.resolve();
        held = null;
        if (previousCap == null) delete process.env.AUTOMATION_RUN_RESPONSE_CAP_MS;
        else process.env.AUTOMATION_RUN_RESPONSE_CAP_MS = previousCap;
    }
}
const calls = [];
const records = new Map();

// A runner that names the run at once and then takes its time (or returns nothing).
async function fakeRun(kind, onRunCreated) {
    const id = `${kind}-${calls.length}`;
    if (behaviour === 'null') return null;
    onRunCreated?.({ id });
    if (held) await held.promise;
    return { id, status: 'success' };
}

// No module mocking: functions are swapped ON the module objects for the
// duration of the file and put back after (runs.runsTab.test.js does the same).
const { swap, restore } = makeSwaps();
before(() => {
    swap(automationStore, 'getAutomation', async (id) => (id === 'a1' ? { ...AUTOMATION } : null));
    swap(automationStore, 'getRun', async id => records.get(id));
    swap(automationStore, 'getRunSteps', async (id) => [{ stepId: 's1', status: 'success', runId: id }]);
    swap(runner, 'executeAutomation', async (a, opts) => { calls.push(opts); return fakeRun(opts.mode === 'dry_run' ? 'dry' : 'run', opts.onRunCreated); });
    swap(runner, 'runPartial', async (a, stepId, opts) => { calls.push(opts); return fakeRun('step', opts.onRunCreated); });
});

const { runRoute: runRouteOf, makeRes } = require('../../testUtils/routeHandlers');
const router = require('./runs');
const runRoute = (method, routePath) => runRouteOf(router, method, routePath);
after(() => { restore(); setImmediate(() => process.exit(process.exitCode || 0)); });

const ROUTES = [
    ['/:id/run', runRoute('post', '/:id/run'), {}],
    ['/:id/dry-run', runRoute('post', '/:id/dry-run'), {}],
    ['/:id/steps/:stepId/run', runRoute('post', '/:id/steps/:stepId/run'), { stepId: 's1' }],
];
const req = (params, body) => ({ params: { id: 'a1', ...params }, query: {}, session: { user: { id: 'user1' } }, body });

test('respond "created": every run route answers 202 with the run id, before the run ends', async () => whileRunnerIsHeld(async () => {
    for (const [name, handler, params] of ROUTES) {
        const startRequestId = randomUUID();
        const res = await handler(req(params, { respond: 'created', startRequestId }), makeRes());
        assert.strictEqual(calls.at(-1).startRequestId, startRequestId);
        assert.strictEqual(res.statusCode, 202, `${name}: ${JSON.stringify(res.body)}`);
        assert.strictEqual(res.body.pending, true, name);
        assert.match(String(res.body.runId), /^(run|dry|step)-\d+$/, `${name} named its run`);
        assert.strictEqual(typeof calls.at(-1).onRunCreated, 'function', `${name} handed the runner onRunCreated`);
    }
}));

test('an imported draft gets credit only when the background dry run has finished', async (t) => {
    const marked = [];
    t.mock.method(automationStore, 'markImportDryRunOk', async (id, version) => marked.push([id, version]));
    t.mock.method(runner, 'executeAutomation', async (_, { onRunCreated }) => {
        onRunCreated({ id: 'preview' });
        await held.promise;
        return { id: 'preview', mode: 'dry_run', status: 'success', version: 3 };
    });
    await whileRunnerIsHeld(async () => {
        const res = await ROUTES[1][1](req({}, { respond: 'created', pauses: 'real' }), makeRes());
        assert.strictEqual(res.statusCode, 202);
        assert.deepStrictEqual(marked, []);
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepStrictEqual(marked, [['a1', 3]]);
});

test('without respond the answer is the finished run and its steps, as before', async () => {
    behaviour = 'fast';
    for (const [name, handler, params] of ROUTES) {
        const res = await handler(req(params, {}), makeRes());
        assert.strictEqual(res.statusCode, 200, `${name}: ${JSON.stringify(res.body)}`);
        assert.strictEqual(res.body.run.status, 'success', name);
        assert.ok(Array.isArray(res.body.steps), name);
    }
});

test('past the response cap the answer is 202 with the run id, never a bare 202', async () => whileRunnerIsHeld(async () => {
    process.env.AUTOMATION_RUN_RESPONSE_CAP_MS = '20';
    for (const [name, handler, params] of ROUTES) {
        const res = await handler(req(params, {}), makeRes());
        assert.strictEqual(res.statusCode, 202, `${name}: ${JSON.stringify(res.body)}`);
        assert.ok(res.body.runId, `${name}: a 202 always names the run`);
    }
}));

test('a runner that ends without a run and never named one is an error, not "still running"', async () => {
    behaviour = 'null';
    for (const [name, handler, params] of ROUTES) {
        const res = await handler(req(params, {}), makeRes());
        assert.strictEqual(res.statusCode, 500, `${name}: ${JSON.stringify(res.body)}`);
        assert.notStrictEqual(res.body?.pending, true, name);
    }
});

test('respond accepts only "created" or "finished"', async () => {
    const [, handler] = ROUTES[0];
    const res = await handler(req({}, { respond: 'later' }), makeRes());
    assert.strictEqual(res.statusCode, 400);
});

test('a start receipt returns just this caller’s exact run, never another starter, tenant or owner', async () => {
    const lookup = runRoute('get', '/:id/run-start');
    const startRequestId = randomUUID();
    const id = runStartId('a1', 'user1', startRequestId);
    const find = (key = startRequestId) => lookup({ ...req({}, {}), query: { startRequestId: key } }, makeRes());
    assert.strictEqual((await find('not-a-uuid')).statusCode, 400);
    assert.strictEqual((await find()).body.runId, null);
    const row = { id, automationId: 'a1', userId: 'user1', startedByUserId: 'user1', triggerPayload: { message: 'private' } };
    records.set(id, row);
    assert.deepStrictEqual((await find()).body, { startRequestId, runId: id });
    assert.strictEqual((await find(randomUUID())).body.runId, null);
    for (const mismatch of [{ startedByUserId: 'other' }, { automationId: 'foreign' }, { userId: 'previous' }, { id: 'wrong' }]) {
        records.set(id, { ...row, ...mismatch });
        assert.strictEqual((await find()).body.runId, null);
    }
    records.delete(id);
});

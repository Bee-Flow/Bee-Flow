/**
 * App Studio — the status route of a server step that runs as a job (an Investigate AI step).
 *
 * /step answers with `pending.jobId` (studioAppsRun.test.js); the browser polls GET …/step/jobs/:jobId:
 * running, then the step answer. Only the person whose click started it, under the same app and action,
 * reads it; anyone else gets the 404 of an unknown job. The route runs behind a real express app with the
 * real job registry; the app gate is a double here (the tenant isolation matrix runs the real one).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioAppStepJobs.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const h = require('../testUtils/routeHarness');
const investigateJobs = require('../usecases/ai/appStudioInvestigate/investigateJobs.mts');
const { mountStepJobRoutes, stepAnswer } = require('./studioAppStepJobs.mts');

const VIEWER = { id: 'viewer-1', organizationId: 'org-1', role: 'user' };
const APP = { id: 'app-1', userId: 'owner-1', definition: {}, publishedDefinition: {} };
const pass = (_req, _res, next) => next();

const router = express.Router();
mountStepJobRoutes(router, { requireAuth: pass, jobStatusLimiter: pass }, {
    loadApp: async (req, res) => (req.params.id === APP.id ? APP : (res.status(404).json({ error: 'App not found' }), null)),
    mayRun: async (req, res) => (req.params.actionId === 'locked' ? (res.status(403).json({ error: 'Not allowed' }), false) : true),
});
const api = h.serve('/api/studio-apps', router, { user: VIEWER });
test.after(() => { investigateJobs.clearJobs(); return api.close(); });

/** A followed job of `viewerId` on the app's action whose work resolves when the test says so (once it has started). */
async function heldJob(actionId, viewerId = VIEWER.id) {
    let finish = () => {};
    const job = investigateJobs.startJob({
        appId: APP.id, actionId, viewerId, limitMs: 0, followed: true,
        work: () => new Promise((resolve) => { finish = resolve; }),
        cutShort: () => ({ ok: false, error: 'cut' }),
        failed: () => ({ ok: false, error: 'failed' }),
    });
    await new Promise((resolve) => setImmediate(resolve));
    return { job, finish: (outcome) => finish(outcome) };
}

const poll = (appId, actionId, jobId, opts) => api.call('GET', `/api/studio-apps/${appId}/actions/${actionId}/step/jobs/${jobId}`, opts);

test('polling answers running, then the step answer once the job is done', async () => {
    const { job, finish } = await heldJob('seq');
    const first = await poll(APP.id, 'seq', job.id);
    assert.deepStrictEqual([first.status, first.body], [200, { status: 'running', deadlineAt: null }]);
    finish({ ok: true, result: { text: 'the answer', sources: [] }, notes: ['n'] });
    await job.done;
    const done = await poll(APP.id, 'seq', job.id);
    assert.deepStrictEqual(done.body, { status: 'done', ok: true, result: { text: 'the answer', sources: [] }, notes: ['n'] });
});

test('a job that failed answers the step failure, with its code and retry hint', async () => {
    const { job, finish } = await heldJob('seq');
    finish({ ok: false, error: 'This app is already investigating.', code: 'research_busy', retryable: true });
    await job.done;
    const done = await poll(APP.id, 'seq', job.id);
    assert.deepStrictEqual(done.body, { status: 'done', ok: false, error: 'This app is already investigating.', code: 'research_busy', result: null, retryable: true });
});

test('another person, another action, an unknown job or an app the caller cannot see: 404; a refused action keeps its refusal', async () => {
    const { job, finish } = await heldJob('seq');
    const other = await poll(APP.id, 'seq', job.id, { user: { ...VIEWER, id: 'viewer-2' } });
    assert.deepStrictEqual([other.status, other.body.error], [404, 'Job not found']);
    assert.strictEqual((await poll(APP.id, 'act1', job.id)).status, 404);
    assert.strictEqual((await poll(APP.id, 'seq', 'no-such-job')).status, 404);
    const foreign = await poll('app-2', 'seq', job.id);
    assert.deepStrictEqual([foreign.status, foreign.body.error], [404, 'App not found']);
    assert.strictEqual((await poll(APP.id, 'locked', job.id)).status, 403);
    finish({ ok: true, result: null });
    await job.done;
});

test('stepAnswer: the /step answer shape for a result and for a failure', () => {
    assert.deepStrictEqual(stepAnswer({ ok: true, result: { id: 'r1' } }), { ok: true, result: { id: 'r1' } });
    assert.deepStrictEqual(stepAnswer(null), { ok: false, error: 'Step failed', result: null });
});

'use strict';

/**
 * Journey: a member builds an automation and runs it.
 *
 * Create (a draft with a manual trigger and one `set` step) → dry run (the
 * working copy runs, nothing is live) → activate → run → read the run's steps
 * back, the computed field included. A member of another organisation does not
 * see the automation or its run.
 *
 * Run: cd server && npm run test:journeys
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openWorld } = require('./journeyWorld.testkit');

const PW = 'Copper-harbour-2290!';

const DEFINITION = {
    trigger: { id: 'trg', kind: 'manual' },
    steps: [
        { id: 'greet', type: 'set', fields: { greeting: { kind: 'template', value: 'Hello {{trigger.output.name}}' } } },
    ],
    edges: [{ from: 'trg', to: 'greet' }],
};

/** @type {Awaited<ReturnType<typeof openWorld>>} */
let world;

before(async () => {
    world = await openWorld({ mounts: ['auth', 'automation'] });
    await world.seedOrg({ id: 'org-auto-a', name: 'Automation org A' });
    await world.seedOrg({ id: 'org-auto-b', name: 'Automation org B' });
    await world.seedUser({ id: 'auto-maker', password: PW, organizationId: 'org-auto-a', orgRole: 'member' });
    await world.seedUser({ id: 'auto-outsider', password: PW, organizationId: 'org-auto-b', orgRole: 'member' });
}, { timeout: 120_000 });

after(() => world?.close());

async function grantAuthor(id) {
    await world.pg.query(`
        INSERT INTO groups (id, name, "organizationId", permissions)
        VALUES ('automation-authors', 'Authors', 'org-auto-a', '["use_automations"]')
        ON CONFLICT (id) DO NOTHING`);
    await world.pg.query(`UPDATE users SET groups='["automation-authors"]' WHERE id=$1`, [id]);
}

test('create → dry run → activate → run → read the run steps; another organisation sees none of it', { timeout: 60_000 }, async () => {
    const maker = await world.login('auto-maker', PW);

    const draft = { title: 'Greeter', definition: DEFINITION, triggerType: 'manual' };
    const denied = await maker.call('POST', '/api/automation', { body: draft });
    assert.equal(denied.status, 403, denied.text);
    assert.equal(denied.body.code, 'automation_author_required');

    // An ordinary member can become an author without signing in again.
    // Exercise the real permission path, including withdrawal on this session.
    await grantAuthor('auto-maker');
    const created = await maker.call('POST', '/api/automation', { body: draft });
    assert.equal(created.status, 200, created.text);
    const id = created.body.automation.id;

    const dry = await maker.call('POST', `/api/automation/${id}/dry-run`, { body: { triggerPayload: { name: 'Ada' } } });
    assert.equal(dry.status, 200, dry.text);
    assert.equal(dry.body.run.status, 'success', dry.text.slice(0, 600));
    const dryGreet = dry.body.steps.find((/** @type {{ stepId: string }} */ s) => s.stepId === 'greet');
    assert.equal(dryGreet?.output?.greeting, 'Hello Ada', JSON.stringify(dry.body.steps));

    const activated = await maker.call('POST', `/api/automation/${id}/activate`, { body: {} });
    assert.equal(activated.status, 200, activated.text);

    const run = await maker.call('POST', `/api/automation/${id}/run`, { body: { triggerPayload: { name: 'Grace' } } });
    assert.equal(run.status, 200, run.text);
    assert.equal(run.body.run.status, 'success', run.text.slice(0, 600));
    const runId = run.body.run.id;

    const steps = await maker.call('GET', `/api/automation/runs/${runId}/steps`);
    assert.equal(steps.status, 200, steps.text);
    const list = Array.isArray(steps.body) ? steps.body : steps.body.steps;
    const greet = list.find((/** @type {{ stepId: string }} */ s) => s.stepId === 'greet');
    assert.equal(greet?.output?.greeting, 'Hello Grace', JSON.stringify(list));

    const runs = await maker.call('GET', `/api/automation/${id}/runs`);
    assert.equal(runs.status, 200, runs.text);
    const runRows = Array.isArray(runs.body) ? runs.body : runs.body.runs;
    assert.ok(runRows.some((/** @type {{ id: string }} */ r) => r.id === runId), 'the live run is in the run list');

    await world.pg.exec(`UPDATE users SET groups='[]' WHERE id='auto-maker'`);
    const revoked = await maker.call('POST', `/api/automation/${id}/dry-run`, { body: {} });
    assert.equal(revoked.status, 403, revoked.text);
    assert.equal(revoked.body.code, 'automation_author_required');

    const outsider = await world.login('auto-outsider', PW);
    for (const url of [`/api/automation/${id}`, `/api/automation/runs/${runId}/steps`, `/api/automation/runs/${runId}`]) {
        const res = await outsider.call('GET', url);
        assert.ok(res.status === 403 || res.status === 404, `${url} as another organisation: ${res.status} ${res.text.slice(0, 200)}`);
    }
    const foreignRun = await outsider.call('POST', `/api/automation/${id}/run`, { body: {} });
    assert.ok(foreignRun.status === 403 || foreignRun.status === 404, `run as another organisation: ${foreignRun.status}`);
});

test('reviewing two production versions preserves the saved input and runs only the confirmed version', { timeout: 60_000 }, async () => {
    await world.seedUser({ id: 'auto-reviewer', password: PW, organizationId: 'org-auto-a', orgRole: 'member' });
    await grantAuthor('auto-reviewer');
    const maker = await world.login('auto-reviewer', PW);
    const post = (url, body = {}) => maker.call('POST', '/api/automation' + url, { body });
    const broken = { ...DEFINITION, steps: [{ id: 'greet', type: 'stop_error', message: 'Planned failure' }] };
    const draft = await post('', { title: 'Review', definition: broken });
    assert.equal(draft.status, 200, draft.text);
    const path = '/' + draft.body.automation.id;
    assert.equal((await post(path + '/activate')).status, 200);
    const failed = await post(path + '/run', { triggerPayload: { name: 'Sample' } });
    assert.equal(failed.body.run.status, 'error');
    const retry = body => post(path + '/runs/' + failed.body.run.id + '/retry', body);
    const url = '/api/automation' + path;
    const current = (await maker.call('GET', url)).body.automation;
    const saved = await maker.call('PUT', url, { body: { definition: DEFINITION, expectedRevision: current.draftRevision } });
    assert.equal(saved.status, 200, saved.text);
    const { version, draftRevision } = saved.body.automation;
    assert.equal((await retry({ versionMode: 'compare' })).body.code, 'retry_same_version');
    const publish = await post(path + '/publish', { version, expectedRevision: draftRevision });
    assert.equal(publish.status, 200, publish.text);
    const compare = await retry({ versionMode: 'compare' });
    assert.equal(compare.status, 200, compare.text);
    const { review, original, current: live } = compare.body;
    assert.equal(original.version, failed.body.run.version);
    assert.equal(live.version, version);
    assert.ok(live.version > original.version);

    async function preview(id) {
        const deadline = Date.now() + 15_000;
        while (Date.now() < deadline) {
            const result = await maker.call('GET', '/api/automation/runs/' + id);
            assert.equal(result.status, 200, result.text);
            const { run } = result.body;
            assert.equal(run.mode, 'dry_run');
            if (!['running', 'queued'].includes(run.status)) return run.status;
            await new Promise(resolve => setTimeout(resolve, 25));
        }
        assert.fail('Version comparison did not finish in time');
    }
    assert.equal(await preview(review.original), 'error');
    assert.equal(await preview(review.current), 'success');
    assert.equal((await retry({ versionMode: 'original', review })).status, 409);
    for (const versionMode of ['original', 'current']) {
        const result = await retry({ versionMode, review, confirmSideEffects: true, respond: 'finished' });
        assert.equal(result.status, 200, result.text);
        const { run, steps } = result.body;
        assert.equal(run.version, compare.body[versionMode].version);
        assert.equal(run.mode, 'live');
        assert.equal(run.triggerPayload.name, 'Sample');
        assert.equal(run.status, versionMode === 'original' ? 'error' : 'success');
        if (versionMode === 'current') assert.equal(steps[0].output.greeting, 'Hello Sample');
    }
});

test('restart from a second approval using a value produced after the first approval', { timeout: 60_000 }, async () => {
    await grantAuthor('auto-maker');
    const author = await world.login('auto-maker', PW);
    async function call(method, path, body = undefined) {
        const response = await author.call(method, '/api/automation' + path, { body });
        assert.equal(response.status, 200, response.text.slice(0, 360));
        return response.body;
    }
    const approve = async run => {
        assert.equal(run.status, 'awaiting_approval');
        return (await call('POST', '/runs/' + run.id + '/approve-step', { decision: 'approve', respond: 'finished' })).run;
    };
    const gate = id => ({ id, type: 'approval', prompt: 'Continue?' });
    const definition = {
        trigger: DEFINITION.trigger,
        steps: [
            gate('start'), ...DEFINITION.steps, gate('finish'),
            { id: 'output', type: 'set', fields: { value: { kind: 'ref', path: 'steps.greet.output.greeting' } } },
        ],
        edges: [{ from: 'trg', to: 'start' }, { from: 'start', to: 'greet' },
            { from: 'greet', to: 'finish' }, { from: 'finish', to: 'output' }],
    };
    const { automation } = await call('POST', '', { title: 'Two approvals', definition });
    const path = '/' + automation.id;
    const { run } = await call('POST', path + '/run', { test: true, triggerPayload: { name: 'Sample' } });
    assert.equal((await approve(await approve(run))).status, 'success');
    const step = path + '/steps/finish';
    const { rerunPlan } = await call('GET', step + '/rerun-plan?mode=from&seedRunId=' + run.id);
    assert.deepEqual(rerunPlan.missingUpstream, []);
    const retry = await call('POST', step + '/run', {
        seedRunId: run.id, mode: 'from', confirmSideEffects: true, planToken: rerunPlan.planToken,
    });
    const result = await approve(retry.run);
    assert.equal(result.status, 'success', result.error);
    const { steps } = await call('GET', '/runs/' + result.id + '/steps');
    assert.deepEqual(steps.map(s => s.stepId), ['finish', 'output']);
    assert.equal(steps[1].output.value, 'Hello Sample');
});

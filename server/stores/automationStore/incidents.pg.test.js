'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const real = process.env.REQUIRE_POSTGRES === '1';
const local = real ? null : require('../../testUtils/pglitePool').usePglitePool();
const { pool, initDB } = require('./core');
const { createRun, updateRun } = require('./runs');
const { incidentOptions, setIncidentHandler, claimIncidents, finalizeExpiredIncidents } = require('./incidents');
const { reapExpiredApprovals } = require('./automations');
const { continueOnExpiredBranches } = require('../../core/automationRunner/approvalExpiry.mts');
const { dispatchIncident } = require('../../core/automationRunner/scheduler/incidents');

before(initDB);
after(() => local ? local.close() : pool.end());

async function pair(t, configure = true) {
    const source = randomUUID(), target = randomUUID(), owner = randomUUID(), org = randomUUID();
    const flow = { trigger: { kind: 'manual', id: 'start' }, steps: [] };
    await pool.query(`INSERT INTO automations(id, user_id, organization_id, title, version, definition_json,
            is_active, is_draft, needs_first_run_confirm, live_version, live_definition_json)
        SELECT id, $2, $3, 'Handler', 1, $4, TRUE, FALSE, FALSE, 1, $4 FROM unnest($1::text[]) ids(id)`,
    [[source, target], owner, org, flow]);
    t.after(() => pool.query('DELETE FROM automations WHERE id IN ($1, $2)', [source, target]));
    if (configure) assert.equal(await setIncidentHandler(source, owner, target), true);
    return { source, target, owner, org };
}

async function finish({ owner, source }, overrides = {}, status = 'error', errorClass = 'untrusted') {
    const run = await createRun({ userId: owner, automationId: source, triggerKind: 'manual', version: 1,
        triggerPayload: { note: 'private' }, ...overrides });
    await updateRun(run.id, { status, error: 'private', errorClass, finishedAt: new Date().toISOString() });
    return run;
}

function request(job) {
    return { userId: job.owner, automationId: job.targetId, triggerKind: 'incident', mode: 'live',
        version: 1, eventLease: { ...job.lease, marker: null } };
}

test('only an active manual live automation of the same owner and organisation can receive incidents', async t => {
    const { source, target, owner, org } = await pair(t, false);
    assert.deepEqual((await incidentOptions(source, owner)).handlers, [{ id: target, title: 'Handler' }]);
    assert.equal(await setIncidentHandler(source, owner, source), false);
    assert.equal(await setIncidentHandler(source, randomUUID(), target), false);
    assert.equal(await setIncidentHandler(source, owner, target), true);
    const change = (column, value) => pool.query(`UPDATE automations SET ${column} = $1 WHERE id = $2`, [value, target]);
    await change('organization_id', randomUUID());
    assert.equal(await setIncidentHandler(source, owner, target), false);
    assert.deepEqual(await incidentOptions(source, owner), { handlers: [], unavailable: true, targetId: null });
    await change('organization_id', org);
    await change('user_id', randomUUID());
    assert.equal(await setIncidentHandler(source, owner, target), false);
    await change('user_id', owner);
    for (const [key, value, reset] of [
        ['is_active', false, true], ['needs_first_run_confirm', true, false],
        ['definition_json', { runPolicy: { connections: 'caller' } }, {}],
        ['live_definition_json', { trigger: { kind: 'webhook' } }, { trigger: { kind: 'manual' } }],
    ]) {
        await change(key, value);
        assert.equal(await setIncidentHandler(source, owner, target), false);
        await change(key, reset);
    }
    await setIncidentHandler(source, owner, null);
    assert.equal((await incidentOptions(source, owner)).targetId, null);
});

test('HTTP incidents keep the approved failure category without response details', async t => {
    const link = await pair(t);
    const execution = require('../../core/automationRunner/execution');
    const { HttpStatusError } = require('../../core/automationRunner/httpStatus.mts');
    const categories = [new HttpStatusError(503).errorClass, 'http_pagination', 'http_settings', 'http_unreachable'];
    const payloads = [];
    t.mock.method(execution, 'executeAutomation', async (a, opts) => {
        payloads.push(opts.triggerPayload);
        return createRun({ ...request({ owner: a.userId, targetId: a.id, lease: opts.eventLease }), triggerPayload: opts.triggerPayload });
    });
    for (const category of categories) {
        const run = await finish(link, {}, 'error', category);
        const [job] = await claimIncidents(1);
        assert.ok(await dispatchIncident(job));
        assert.deepEqual(payloads.shift(), { automationId: link.source, runId: run.id, rootRunId: run.id, category });
    }
});

test('only a new unhandled production error is claimed, including one after a pause', async t => {
    const link = await pair(t, false);
    const early = await finish(link);
    await pool.query("UPDATE automation_runs SET finished_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [early.id]);
    await setIncidentHandler(link.source, link.owner, link.target);
    await finish(link, {}, 'cancelled');
    await finish(link, { mode: 'dry_run' });
    await finish(link, { isTest: true });
    await finish(link, { runProfile: { kind: 'test' } });
    await finish(link, { parentRunId: early.id });
    const nested = await finish(link, { triggerKind: 'incident' });
    await finish(link, { parentRunId: nested.id, rootRunId: nested.id });
    const head = await finish(link, {}, 'success');
    assert.deepEqual(await claimIncidents(4), []);
    const leg = await finish(link, { parentRunId: head.id, rootRunId: head.id });
    const [job] = await claimIncidents(4);
    assert.equal(job.rootRunId, head.id);
    assert.equal(job.lease.id, leg.id);
    const execution = require('../../core/automationRunner/execution');
    t.mock.method(execution, 'executeAutomation', async (a, opts) => {
        assert.equal(a.id, link.target);
        assert.equal(opts.triggerKind, 'incident');
        assert.deepEqual(opts.triggerPayload, {
            automationId: link.source, runId: leg.id, rootRunId: head.id, category: 'AutomationError',
        });
        return createRun({ ...request(job), triggerPayload: opts.triggerPayload });
    });
    assert.ok(await dispatchIncident(job));
    await finish(link, { parentRunId: head.id, rootRunId: head.id });
    assert.deepEqual(await claimIncidents(4), []);
});

test('revocation and owner changes invalidate a pending dispatch before any steps start', async t => {
    const link = await pair(t);
    await finish(link);
    const [job] = await claimIncidents(1);
    await pool.query('UPDATE automations SET user_id = $1 WHERE id = $2', [randomUUID(), link.source]);
    assert.equal(await createRun(request(job)), null);
    await pool.query('UPDATE automations SET user_id = $1 WHERE id = $2', [link.owner, link.source]);
    await setIncidentHandler(link.source, link.owner, null);
    assert.equal(await createRun(request(job)), null);
});

test('two replicas and a delayed worker admit exactly one incident run', { skip: !real }, async t => {
    const link = await pair(t);
    await finish(link);
    const claims = (await Promise.all([claimIncidents(1), claimIncidents(1)])).flat();
    assert.equal(claims.length, 1);
    await pool.query("UPDATE automation_incident_routes SET available_at = NOW() - INTERVAL '1 second' WHERE source_id = $1", [link.source]);
    const [job] = await claimIncidents(1);
    const all = await Promise.all([claims[0], job, job].map(entry => createRun(request(entry))));
    assert.deepEqual(all.map(Boolean).sort(), [false, false, true]);
    assert.equal(all[0], null);
    assert.deepEqual(await claimIncidents(1), []);
});

async function expireApproval(link) {
    const run = await createRun({ userId: link.owner, automationId: link.source, triggerKind: 'manual', version: 1 });
    await pool.query(`UPDATE automation_runs SET status = 'awaiting_approval', awaiting_step_id = 'review',
        awaiting_step_expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [run.id]);
    const expired = (await reapExpiredApprovals()).filter(r => r.id === run.id);
    assert.equal(expired.length, 1);
    return expired;
}

test('a concurrent poll cannot notify about an approval while its expired branch starts', async t => {
    const link = await pair(t);
    const expired = await expireApproval(link);
    const [{ id }] = expired;
    let during, child;
    const closed = await continueOnExpiredBranches(expired, {
        getRun: async () => ({ id }),
        automationToResume: async () => ({ definition: { edges: [{ from: 'review', label: 'on_expired', to: 'late' }] } }),
        resumeFromStep: async () => {
            during = await claimIncidents(1);
            child = await createRun({ userId: link.owner, automationId: link.source, triggerKind: 'manual', version: 1,
                parentRunId: id, rootRunId: id });
            return child;
        },
        updateRun: async () => { throw new Error('Parent update unavailable'); },
        closeAwaitingStepRow: async () => {},
        expireApprovalsOf: async () => {},
        log: { warn() {}, error() {} },
    });
    assert.deepEqual(during, []);
    assert.deepEqual(closed, []);
    await pool.query(`UPDATE automation_runs SET incident_deferred_until = NOW() - INTERVAL '1 second' WHERE id = $1`, [id]);
    assert.deepEqual(await claimIncidents(1), []);
    await updateRun(child.id, { status: 'error', finishedAt: new Date().toISOString() });
    const [job] = await claimIncidents(1);
    assert.equal(job.rootRunId, id);
    assert.equal(job.lease.id, child.id);
    assert.ok(await createRun(request(job)));
    assert.deepEqual(await claimIncidents(1), []);
});

test('a terminal approval expiry can be reported immediately, or after a lost reaper lease', async t => {
    const link = await pair(t);
    for (const crashed of [false, true]) {
        const [{ id }] = await expireApproval(link);
        assert.deepEqual(await claimIncidents(1), []);
        if (crashed) {
            await pool.query(`UPDATE automation_runs SET incident_deferred_until = NOW() - INTERVAL '1 second' WHERE id = $1`, [id]);
        } else {
            await finalizeExpiredIncidents([id]);
        }
        const [job] = await claimIncidents(1);
        assert.equal(job.lease.id, id);
        assert.ok(await createRun(request(job)));
    }
});

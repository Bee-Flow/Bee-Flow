/**
 * The automation routes answer each role as automation/access.js says
 * (handoff 5, sharing and roles): crud, runs, versions and run operations,
 * mounted on a real Express app.
 *
 * No module mocking: the routes call their store and the user lookups
 * through the module objects at request time, so this file swaps a few
 * functions ON those objects for the duration of the run (and puts them
 * back), the way a store's init seam would.
 *
 * The cast, all in org1 unless said otherwise:
 *   owner     owns a1
 *   ed        user share, edit
 *   vic       group share (g-fin), view
 *   ron       user share, run
 *   adm       org admin with manage_automations
 *   stranger  same organisation, no share
 *   outsider  another organisation, with a share row (grants nothing)
 *
 * Run: cd server && node --test routes/automation/access.routes.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert');

const automationStore = require('../../stores/automationStore');
const userStore = require('../../stores/userStore');
const permissions = require('../../auth/permissions');
const { serve } = require('../../testUtils/routeHarness');
const { makeSwaps } = require('../../testUtils/swaps');

const USERS = {
    owner: { id: 'owner', organizationId: 'org1', groups: [] },
    ed: { id: 'ed', organizationId: 'org1', groups: [] },
    vic: { id: 'vic', organizationId: 'org1', groups: ['g-fin'] },
    ron: { id: 'ron', organizationId: 'org1', groups: [] },
    adm: { id: 'adm', orgRole: 'org_admin', organizationId: 'org1', groups: [] },
    stranger: { id: 'stranger', organizationId: 'org1', groups: [] },
    outsider: { id: 'outsider', organizationId: 'org2', groups: [] },
};
const A1 = {
    id: 'a1', userId: 'owner', organizationId: 'org1', title: 'Invoices', kind: 'automation',
    definition: { trigger: { kind: 'manual', id: 't' }, steps: [{ id: 's1', type: 'note' }] },
    liveDefinition: { trigger: { kind: 'manual', id: 't' }, steps: [{ id: 'live', type: 'note' }] },
    builderSession: { turns: 2 }, version: 3, liveVersion: 2, isActive: true, updatedAt: '2026-09-01T00:00:00.000Z',
};
const SHARES = [
    { principalType: 'user', principalId: 'ed', role: 'edit' },
    { principalType: 'group', principalId: 'g-fin', role: 'view' },
    { principalType: 'user', principalId: 'ron', role: 'run' },
    { principalType: 'user', principalId: 'outsider', role: 'edit' },
];
const RUNS = {
    'run-ron': { id: 'run-ron', automationId: 'a1', userId: 'owner', startedByUserId: 'ron', status: 'success' },
    'run-owner': { id: 'run-owner', automationId: 'a1', userId: 'owner', startedByUserId: 'owner', status: 'success' },
    'run-ron-test': { id: 'run-ron-test', automationId: 'a1', userId: 'owner', startedByUserId: 'ron', status: 'success', mode: 'live', triggerKind: 'manual', isTest: true },
};

const seen = { runFilters: [], sharedArgs: [], executed: [] };
const { swap, restore } = makeSwaps();

let api;

before(() => {
    swap(automationStore, 'getAutomation', async (id) => (id === 'a1' ? JSON.parse(JSON.stringify(A1)) : null));
    swap(automationStore, 'updateAutomation', async (id, patch, userId, options) => {
        assert.match(options.expectedRevision, /^[a-f0-9]{64}$/);
        assert.equal(id, A1.id);
        return { ...A1, ...patch };
    });
    swap(automationStore, 'listSharesForAutomation', async (id) => (id === 'a1' ? SHARES : []));
    swap(automationStore, 'getAutomationsForUser', async (userId) => (userId === 'owner' ? [JSON.parse(JSON.stringify(A1))] : []));
    swap(automationStore, 'listAutomationsSharedWithUser', async (userId, opts) => {
        seen.sharedArgs.push([userId, opts]);
        return userId === 'vic'
            ? [{ ...JSON.parse(JSON.stringify(A1)), myRole: 'view', owner: { userId: 'owner', name: 'Olga' } }]
            : [];
    });
    swap(automationStore, 'listRunsForAutomation', async (id, filters) => { seen.runFilters.push(filters); return { runs: [], nextCursor: null }; });
    swap(automationStore, 'getRun', async (id) => (RUNS[id] ? { ...RUNS[id] } : null));
    swap(automationStore, 'getLatestRunInChain', async () => null);
    swap(automationStore, 'listVersions', async () => []);
    swap(automationStore, 'getWebhooksForAutomation', async () => []);
    swap(userStore, 'getUser', async (id) => USERS[id] || null);
    // Both users manage something. Only one holds the grant in this organisation.
    swap(permissions, 'hasPermission', async (id) => id === 'adm' || id === 'stranger');
    swap(permissions, 'resolveFreshAccountPermissions', require('../../testUtils/automationAuthor.testkit').resolveFreshAccountPermissions);
    swap(permissions, 'hasPermissionInOrg', async (id, perm, org) =>
        perm === 'manage_automations' && org === (id === 'adm' ? 'org1' : 'org2'));
    swap(automationStore, 'getRunSteps', async () => []);
    swap(automationStore, 'getRunsInChain', async id => [RUNS[id]]);
    swap(automationStore, 'getRunStepsForChain', async id => [{ runId: id, stepId: 's1', status: 'success' }]);
    swap(automationStore, 'getVersionDefinition', async () => A1.definition);
    // The runner itself is not what this file is about: record what was started.
    swap(require('../../core/automationRunner'), 'executeAutomation', async (a, opts) => {
        seen.executed.push({ id: a.id, opts });
        return { id: `run-x${seen.executed.length}`, status: 'success' };
    });

    api = serve('/', [require('./crud'), require('./runs'), require('./versions'), require('./webhooksAndRunOps')]);
});

after(async () => {
    restore();
    await api.close();
});

// The session carries the id alone: the routes look the rest up (org, groups).
const call = (method, path, { as, body }) => api.call(method, path, { body, user: { id: as } });

// Only the REFUSALS go through the heavier handlers: an allowed PUT or
// DELETE would reach validation, subscriptions and the knowledge-base index,
// which are not what this file is about. Every refusal must happen before
// any of that.
const DENIALS = [
    // [method, path, body, who is refused]
    ['GET', '/a1', undefined, ['stranger', 'outsider']],
    ['GET', '/a1/versions', undefined, ['ron', 'stranger', 'outsider']],
    ['GET', '/a1/webhooks', undefined, ['vic', 'ron', 'stranger']],
    ['GET', '/a1/export', undefined, ['ron', 'stranger']],
    ['PUT', '/a1', { title: 'Renamed' }, ['vic', 'ron', 'stranger', 'outsider']],
    ['DELETE', '/a1', undefined, ['ed', 'vic', 'ron', 'stranger']],
    ['POST', '/a1/activate', undefined, ['vic', 'ron', 'stranger']],
    ['POST', '/a1/publish', undefined, ['vic', 'ron', 'stranger']],
    ['POST', '/a1/deactivate', undefined, ['vic', 'ron', 'stranger']],
    ['POST', '/a1/steps/s1/run', undefined, ['vic', 'ron', 'stranger']],
    ['POST', '/a1/run', undefined, ['stranger', 'outsider']],
    // The working copy (Test button, dry run, one step) is an editor's tool;
    // `run` starts the live version only.
    ['POST', '/a1/run', { test: true }, ['vic', 'ron', 'stranger', 'outsider']],
    ['POST', '/a1/dry-run', undefined, ['vic', 'ron', 'stranger']],
    ['GET', '/a1/runs', undefined, ['stranger', 'outsider']],
    ['POST', '/a1/versions/v1/restore', undefined, ['vic', 'ron', 'stranger']],
    ['POST', '/a1/webhook', undefined, ['vic', 'ron']],
    ['POST', '/a1/form', undefined, ['vic', 'ron']],
    ['GET', '/a1/forms', undefined, ['ron', 'stranger']],
    ['POST', '/a1/diagnose-trigger', undefined, ['vic', 'ron']],
];

test('every route refuses the roles below its need with 403, before doing anything', async () => {
    for (const [method, path, body, refused] of DENIALS) {
        for (const who of refused) {
            const res = await call(method, path, { as: who, body });
            assert.strictEqual(res.status, 403, `${method} ${path} as ${who}: ${JSON.stringify(res.body)}`);
            assert.strictEqual(res.body.code, 'automation_forbidden', `${method} ${path} as ${who}`);
        }
    }
});

test('GET /:id: every role that may see it, with myRole; run-only gets the triggers alone', async () => {
    const expect = { owner: 'owner', adm: 'owner', ed: 'edit', vic: 'view', ron: 'run' };
    for (const [who, role] of Object.entries(expect)) {
        const res = await call('GET', '/a1', { as: who });
        assert.strictEqual(res.status, 200, who);
        assert.strictEqual(res.body.automation.myRole, role, who);
        assert.strictEqual(res.body.automation.accessVia, who === 'owner' ? 'owner' : who === 'adm' ? 'admin' : 'share');
    }
    const own = await call('GET', '/a1', { as: 'owner' });
    assert.deepStrictEqual(own.body.automation.builderSession, { turns: 2 });
    const editor = await call('GET', '/a1', { as: 'ed' });
    assert.strictEqual(editor.body.automation.builderSession, null, "the owner's builder chat stays theirs");
    assert.ok(editor.body.summary !== undefined);
    const runner = await call('GET', '/a1', { as: 'ron' });
    assert.deepStrictEqual(runner.body.automation.definition, { trigger: { kind: 'manual', id: 't' } });
    assert.strictEqual(runner.body.automation.definitionRedacted, true);
    assert.strictEqual(runner.body.summary, null);
});

test('canStart: the automation, its run list and a single run all say who may start a run', async () => {
    const expect = { owner: true, adm: true, ed: true, ron: true, vic: false };
    for (const [who, may] of Object.entries(expect)) {
        const one = await call('GET', '/a1', { as: who });
        assert.strictEqual(one.body.automation.canStart, may, `GET /a1 as ${who}`);
        const runs = await call('GET', '/a1/runs', { as: who });
        assert.strictEqual(runs.body.canStart, may, `GET /a1/runs as ${who}`);
        assert.ok(runs.body.runs.every(r => r.canStart === may), `run rows as ${who}`);
    }
    assert.strictEqual((await call('GET', '/runs/run-owner', { as: 'vic' })).body.run.canStart, false);
    assert.strictEqual((await call('GET', '/runs/run-owner', { as: 'ed' })).body.run.canStart, true);
    assert.strictEqual((await call('GET', '/runs/run-ron', { as: 'ron' })).body.run.canStart, true);
    const list = await call('GET', '/', { as: 'vic' });
    assert.strictEqual(list.body.automations[0].canStart, false, 'the shared list says so too');
});

test('the editor receives a draft revision, stale saves fail before writing, and other readers see no token', async () => {
    const revision = async as => (await call('GET', '/a1', { as })).body.automation.draftRevision;
    const token = await revision('owner');
    assert.match(token, /^[a-f0-9]{64}$/);
    assert.equal(await revision('ed'), token);
    assert.equal(await revision('vic'), undefined);
    assert.equal(await revision('ron'), undefined);
    const rename = expectedRevision => call('PUT', '/a1', { as: 'ed', body: { title: 'Edited title', expectedRevision } });
    const good = await rename(token);
    assert.equal(good.status, 200);
    assert.notEqual(good.body.automation.draftRevision, token);
    assert.equal((await rename(undefined)).status, 200);
    const stale = await rename('0'.repeat(64));
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'automation_changed');
    assert.equal((await rename('invalid')).status, 400);
});

test('working-copy actions require the revision reviewed, after checking access', async () => {
    const expectedRevision = '0'.repeat(64);
    seen.executed.length = 0;
    for (const path of ['run', 'steps/s1/run', 'dry-run', 'activate', 'publish']) {
        const body = path === 'run' ? { test: true, expectedRevision } : { expectedRevision };
        const req = as => call('POST', `/a1/${path}`, { as, body });
        assert.equal((await req('vic')).status, 403, path);
        const stale = await req('ed');
        assert.equal(stale.status, 409, path + ' ' + JSON.stringify(stale.body));
        assert.equal(stale.body.code, 'automation_changed', path);
    }
    assert.equal(seen.executed.length, 0);
    const good = (await call('GET', '/a1', { as: 'ed' })).body.automation.draftRevision;
    assert.equal((await call('POST', '/a1/run', { as: 'ed', body: { expectedRevision: good, test: true } })).status, 200);
    assert.equal(seen.executed.length, 1);
});

test('PUT /:id: an editor may not move the automation into a folder', async () => {
    const res = await call('PUT', '/a1', { as: 'ed', body: { folderId: 'f1' } });
    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.body.need, 'owner');
});

test('GET /:id/runs: view reads every run, run-only only the runs they started', async () => {
    seen.runFilters.length = 0;
    const viewer = await call('GET', '/a1/runs', { as: 'vic' });
    assert.strictEqual(viewer.status, 200);
    assert.strictEqual(viewer.body.onlyMine, false);
    const runner = await call('GET', '/a1/runs?status=error', { as: 'ron' });
    assert.strictEqual(runner.status, 200);
    assert.strictEqual(runner.body.onlyMine, true);
    assert.strictEqual(seen.runFilters[0].startedByUserId, undefined);
    assert.strictEqual(seen.runFilters[1].startedByUserId, 'ron');
    assert.deepStrictEqual(seen.runFilters[1].status, ['error']);
});

test('GET /runs/:id: a run-only caller reads their own run and nobody else\'s', async () => {
    assert.strictEqual((await call('GET', '/runs/run-ron', { as: 'ron' })).status, 200);
    const other = await call('GET', '/runs/run-owner', { as: 'ron' });
    assert.strictEqual(other.status, 403);
    assert.strictEqual(other.body.need, 'view');
    assert.strictEqual((await call('GET', '/runs/run-owner', { as: 'vic' })).status, 200);
    assert.strictEqual((await call('GET', '/runs/run-owner', { as: 'stranger' })).status, 403);
    assert.strictEqual((await call('GET', '/runs/run-owner', { as: 'owner' })).status, 200);
});

test('run operations: cancel and approve need edit, or (cancel) your own run', async () => {
    const approve = await call('POST', '/runs/run-ron/approve', { as: 'ron', body: {} });
    assert.strictEqual(approve.status, 403);
    const cancelOther = await call('POST', '/runs/run-owner/cancel', { as: 'ron', body: {} });
    assert.strictEqual(cancelOther.status, 403);
    // Their own finished run passes the role check and meets the state check.
    const cancelOwn = await call('POST', '/runs/run-ron/cancel', { as: 'ron', body: {} });
    assert.strictEqual(cancelOwn.status, 409);
});

test('a run-only share starts the LIVE version; the working copy needs edit', async () => {
    seen.executed.length = 0;
    const live = await call('POST', '/a1/run', { as: 'ron', body: {} });
    assert.strictEqual(live.status, 200, JSON.stringify(live.body));
    assert.strictEqual(seen.executed[0].opts.isTest, false);
    assert.strictEqual(seen.executed[0].opts.startedByUserId, 'ron');

    const refused = await call('POST', '/a1/run', { as: 'ron', body: { test: true } });
    assert.strictEqual(refused.status, 403);
    assert.strictEqual(refused.body.need, 'edit');
    const dry = await call('POST', '/a1/dry-run', { as: 'ron', body: {} });
    assert.strictEqual(dry.body.need, 'edit');

    const tested = await call('POST', '/a1/run', { as: 'ed', body: { test: true } });
    assert.strictEqual(tested.status, 200, JSON.stringify(tested.body));
    assert.strictEqual(seen.executed[1].opts.isTest, true);
    const previewed = await call('POST', '/a1/dry-run', { as: 'ed', body: {} });
    assert.strictEqual(previewed.status, 200, JSON.stringify(previewed.body));
    assert.strictEqual(seen.executed[2].opts.mode, 'dry_run');
    assert.strictEqual(seen.executed.length, 3, 'no refusal started a run');
});

test('retry: a run-only share runs their own live run again, not a test run', async () => {
    seen.executed.length = 0;
    const testRetry = await call('POST', '/a1/runs/run-ron-test/retry', { as: 'ron', body: {} });
    assert.strictEqual(testRetry.status, 403);
    assert.strictEqual(testRetry.body.need, 'edit');
    assert.strictEqual(seen.executed.length, 0);
    const liveRetry = await call('POST', '/a1/runs/run-ron/retry', { as: 'ron', body: {} });
    assert.strictEqual(liveRetry.status, 200, JSON.stringify(liveRetry.body));
    assert.strictEqual(seen.executed[0].opts.isTest, false);
    const editorRetry = await call('POST', '/a1/runs/run-ron-test/retry', { as: 'ed', body: {} });
    assert.strictEqual(editorRetry.status, 200, JSON.stringify(editorRetry.body));
    assert.strictEqual(seen.executed[1].opts.isTest, true);
});

test('GET /: the caller\'s own automations and the ones shared with them, each with myRole', async () => {
    const own = await call('GET', '/', { as: 'owner' });
    assert.deepStrictEqual(own.body.automations.map(a => [a.id, a.myRole]), [['a1', 'owner']]);
    const vic = await call('GET', '/', { as: 'vic' });
    assert.strictEqual(vic.status, 200);
    assert.deepStrictEqual(vic.body.automations.map(a => [a.id, a.myRole, a.accessVia]), [['a1', 'view', 'share']]);
    assert.deepStrictEqual(vic.body.automations[0].owner, { userId: 'owner', name: 'Olga' });
    assert.strictEqual(vic.body.automations[0].builderSession, null);
    const [userId, opts] = seen.sharedArgs.find(([u]) => u === 'vic');
    assert.strictEqual(userId, 'vic');
    assert.deepStrictEqual(opts, { orgId: 'org1', groupIds: ['g-fin'] });
});

test('a viewer may not start a run on any path; an editor and a run share may', async () => {
    seen.executed.length = 0;
    const refusals = [
        ['POST', '/a1/run', {}],
        ['POST', '/a1/runs/run-owner/retry', {}],
        ['POST', '/a1/agent-invoke', { args: {} }],
    ];
    for (const [method, path, body] of refusals) {
        const res = await call(method, path, { as: 'vic', body });
        assert.strictEqual(res.status, 403, `${method} ${path} as vic: ${JSON.stringify(res.body)}`);
        assert.strictEqual(res.body.code, 'automation_run_forbidden', `${method} ${path} as vic`);
    }
    assert.strictEqual(seen.executed.length, 0, 'no refusal started a run');

    const editorLive = await call('POST', '/a1/run', { as: 'ed', body: {} });
    assert.strictEqual(editorLive.status, 200, JSON.stringify(editorLive.body));
    const editorRetry = await call('POST', '/a1/runs/run-owner/retry', { as: 'ed', body: {} });
    assert.strictEqual(editorRetry.status, 200, JSON.stringify(editorRetry.body));
    // Past the role gate: the next refusal is the trigger kind, not the role.
    const editorInvoke = await call('POST', '/a1/agent-invoke', { as: 'ed', body: { args: {} } });
    assert.strictEqual(editorInvoke.body.code, 'not_agent_callable', JSON.stringify(editorInvoke.body));
    const runnerInvoke = await call('POST', '/a1/agent-invoke', { as: 'ron', body: { args: {} } });
    assert.strictEqual(runnerInvoke.body.code, 'not_agent_callable', JSON.stringify(runnerInvoke.body));
    assert.strictEqual(seen.executed.length, 2);
    assert.deepStrictEqual(seen.executed.map(e => e.opts.startedByUserId), ['ed', 'ed']);
});

test('a viewer still READS what the run gate guards: the automation and its runs', async () => {
    assert.strictEqual((await call('GET', '/a1', { as: 'vic' })).status, 200);
    assert.strictEqual((await call('GET', '/a1/runs', { as: 'vic' })).status, 200);
});

test('diagnosing a trigger takes no fields: one sent is refused by name before the automation is read', async () => {
    const res = await call('POST', '/a1/diagnose-trigger', { as: 'owner', body: { provider: 'gmail' } });
    assert.strictEqual(res.status, 400, JSON.stringify(res.body));
    assert.match(res.body.error, /Diagnosing a trigger does not take "provider"/);
});

test('Nextcloud diagnosis uses the owner’s app password identity, never an unrelated OAuth token', async t => {
    const appEvent = { provider: 'nextcloud', event: 'notification.new' };
    const definition = { trigger: { kind: 'app_event', appEvent } };
    t.mock.method(automationStore, 'getAutomation', async () => ({ ...A1, definition }));
    t.mock.method(automationStore, 'getSubscriptionsForAutomation', async () => [{ id: 's1', mode: 'poll', provider: appEvent.provider, eventType: appEvent.event }]);
    t.mock.method(require('../../core/entitlements/entitlements'), 'hasCapability', async () => true);
    t.mock.method(require('../../core/integrations/integrationTools'), 'resolveRuntimeAppGate', async () => ({
        isAppOn: id => id === 'nextcloud-notifications', effectiveIntegrations: new Set(['nextcloud-notifications']),
    }));
    const { nextcloudAppIdentity } = require('../../core/integrations/nextcloudAppIdentity.mts');
    const load = t.mock.method(require('../../automation/triggerBus'), 'loadSession', async id =>
        nextcloudAppIdentity(id, { ...USERS.owner, appPassword: { encrypted: 'fixture' } }));
    const diagnose = () => call('POST', '/a1/diagnose-trigger', { as: 'ed' });
    const { body } = await diagnose();
    assert.strictEqual(body.ok, true, JSON.stringify(body));
    assert.deepStrictEqual(body.checks.find(c => c.name === 'auth_mode').detail, { source: 'app-password' });
    load.mock.mockImplementation(async () => ({ accessToken: 'fixture', oauthProvider: 'google', _source: 'vault' }));
    t.mock.method(userStore, 'getAppPassword', async () => null);
    assert.strictEqual((await diagnose()).body.ok, false);
});

test('run controls distinguish reading, stopping an own run and promoting a first run', async () => {
    for (const [as, id, canAct, canConfirm, canOpenEditor] of [
        ['vic', 'run-owner', false, false, true],
        ['ed', 'run-owner', true, true, true],
        ['ron', 'run-ron', true, false, false],
    ]) {
        const { run } = (await call('GET', '/runs/' + id, { as })).body;
        assert.deepStrictEqual([run.canAct, run.canConfirm, run.canOpenEditor, run.canEdit], [canAct, canConfirm, canOpenEditor, as === 'ed']);
    }
});

test('a run share sees their own results without the definition through history', async () => {
    const own = await call('GET', '/runs/run-ron/steps', { as: 'ron' });
    assert.strictEqual(own.status, 200);
    assert.strictEqual(own.body.steps.length, 1);
    assert.strictEqual(own.body.definition, null);
    const viewer = await call('GET', '/runs/run-ron/steps', { as: 'vic' });
    assert.deepStrictEqual(viewer.body.definition, A1.definition);
});

test('a value preview checks edit access and the reviewed draft before reading the source', async t => {
    const source = t.mock.method(automationStore, 'getRun', async () => null);
    const body = { expectedRevision: '0'.repeat(64), valuesFromRunId: 'run-owner' };
    for (const as of ['vic', 'ron']) {
        assert.equal((await call('POST', '/a1/dry-run', { as, body })).status, 403);
    }
    const stale = await call('POST', '/a1/dry-run', { as: 'ed', body });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'automation_changed');
    assert.equal(source.mock.callCount(), 0);
});

test('history never substitutes another draft for a missing snapshot', async t => {
    t.mock.method(automationStore, 'getVersionDefinition', async () => null);
    const inspect = async () => (await call('GET', '/runs/run-ron/steps', { as: 'vic' })).body.definition;
    assert.equal(await inspect(), null);
    t.mock.method(automationStore, 'getRun', async () => ({ ...RUNS['run-ron'], version: A1.version - 1 }));
    assert.equal(await inspect(), null);
    t.mock.method(automationStore, 'getRun', async () => ({ ...RUNS['run-ron'], version: A1.version }));
    assert.deepEqual(await inspect(), A1.definition);
});

test('a live retry cannot start a draft that has no published version for a run-only user', async t => {
    t.mock.method(automationStore, 'getAutomation', async () => ({ ...A1, liveVersion: null }));
    seen.executed.length = 0;
    const res = await call('POST', '/a1/runs/run-ron/retry', { as: 'ron', body: {} });
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.body.code, 'not_published');
    assert.strictEqual(seen.executed.length, 0);
});

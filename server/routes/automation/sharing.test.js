/**
 * routes/automation/sharing.js — GET/PUT /:id/shares and POST
 * /:id/transfer-owner, over a real Express app with every dependency
 * injected through makeSharingRouter (no module mocking).
 *
 * Proven:
 *   - GET: view and up read the list (names, member counts, runsAs = owner);
 *     run-only and strangers get 403;
 *   - PUT: owner or org admin only (an editor gets 403); every principal is
 *     checked against the automation's organisation; duplicates and the owner
 *     are refused by name;
 *   - licence: adding or widening a share goes through the automation_sharing
 *     gate (403 feature_locked without it); removing or lowering one does not;
 *   - transfer: owner only; the target must already be an editor or an org
 *     admin; the answer names the new owner, runs follow them, and an active
 *     app-event automation is re-subscribed under the new owner.
 *
 * Run: cd server && node --test routes/automation/sharing.test.js
 */

'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { makeSharingRouter } = require('./sharing');
const { serve } = require('../../testUtils/routeHarness');

const USERS = {
    owner: { id: 'owner', displayName: 'Olga', organizationId: 'org1', groups: [] },
    ed: { id: 'ed', username: 'ed', organizationId: 'org1', groups: [] },
    vic: { id: 'vic', displayName: 'Vic', organizationId: 'org1', groups: ['g-fin'] },
    ron: { id: 'ron', displayName: 'Ron', organizationId: 'org1', groups: [] },
    adm: { id: 'adm', orgRole: 'org_admin', displayName: 'Ada', organizationId: 'org1', groups: [] },
    newbie: { id: 'newbie', displayName: 'New', organizationId: 'org1', groups: [] },
    disabled: { id: 'disabled', status: 'suspended', organizationId: 'org1', groups: [] },
    outsider: { id: 'outsider', displayName: 'Out', organizationId: 'org2', groups: [] },
};
const GROUPS = { 'g-fin': { id: 'g-fin', name: 'Finance', organizationId: 'org1' } };

let automations;
let shares;
let calls;
let licensed;

function fakeStore() {
    return {
        async getAutomation(id) { return automations[id] ? { ...automations[id] } : null; },
        async listSharesForAutomation(id) { return (shares[id] || []).map(s => ({ ...s })); },
        async replaceSharesForAutomation(id, list, by) {
            calls.replace.push({ id, list, by });
            shares[id] = list.map(s => ({ ...s }));
            return shares[id];
        },
        async countGroupMembers(orgId, ids) { return new Map(ids.filter(i => GROUPS[i]).map(i => [i, 7])); },
        async transferAutomationOwner(id, { fromUserId, toUserId }) {
            const a = automations[id];
            if (!a || a.userId !== fromUserId) return null;
            a.userId = toUserId;
            shares[id] = [...(shares[id] || []).filter(s => !(s.principalType === 'user' && s.principalId === toUserId)),
                { principalType: 'user', principalId: fromUserId, role: 'edit' }];
            return { ...a };
        },
        async deleteSubscriptionsForAutomation(id) { calls.subs.push(['delete', id]); },
    };
}

let api;

before(() => {
    api = serve('/', makeSharingRouter({
        store: fakeStore(),
        getUser: async (id) => USERS[id] || null,
        directoryNames: async (orgId, ids) => ids.map(id => USERS[id])
            .filter(u => u && u.organizationId === orgId && !u.status)
            .map(u => ({ id: u.id, name: u.displayName || u.username || u.id })),
        hasPermissionInOrg: async (id, perm) => perm === 'manage_automations' && ['adm', 'newbie'].includes(id),
        listDependencies: async (orgId, query) => {
            calls.directory = { orgId, ...query };
            return { rows: [{ id: 'owner' }], more: false };
        },
        inspectHandover: async (def, ctx) => {
            (calls.checks ??= []).push({ def, ctx });
            return { checks: [], callerConnections: false };
        },
        assertManagedWrite: async ({ projectId }) => {
            if (projectId === 'managed') throw new (require('../../core/http/errors').HttpError)(409, 'managed_part', 'Managed');
        },
        sharingGate: (req, res, next) => {
            calls.gate++;
            if (licensed) return next();
            return res.status(403).json({ error: 'feature_locked', feature: 'automation_sharing', required: 'enterprise' });
        },
        sharingAvailable: async () => licensed,
        listMembers: async (orgId, query) => Object.values(USERS)
            .filter(u => !u.status && u.organizationId === orgId && (!query || u.displayName?.includes(query))),
        listGroups: async (orgId, ids) => Object.values(GROUPS).filter(g => g.organizationId === orgId && (!ids || ids.includes(g.id))),
        subscriptions: {
            hasAppEventTrigger: (def) => def?.trigger?.kind === 'app_event',
            revokeRemoteSubscriptions: async (id, userId) => { calls.subs.push(['revoke', id, userId]); },
            syncAppEventSubscription: async (id, userId) => { calls.subs.push(['sync', id, userId]); },
        },
    }));
});

after(() => api.close());

beforeEach(() => {
    automations = {
        a1: { id: 'a1', userId: 'owner', organizationId: 'org1', isActive: false, liveVersion: null, definition: { trigger: { kind: 'manual' } } },
        a2: {
            id: 'a2', userId: 'owner', organizationId: 'org1', isActive: true, liveVersion: 2,
            definition: { trigger: { kind: 'app_event', appEvent: { provider: 'gmail', event: 'mail.new' } } },
            liveDefinition: { trigger: { kind: 'app_event', appEvent: { provider: 'gmail', event: 'mail.new' } } },
        },
    };
    shares = {
        a1: [
            { principalType: 'user', principalId: 'ed', role: 'edit' },
            { principalType: 'group', principalId: 'g-fin', role: 'view' },
            { principalType: 'user', principalId: 'ron', role: 'run' },
        ],
        a2: [{ principalType: 'user', principalId: 'ed', role: 'edit' }],
    };
    calls = { replace: [], gate: 0, subs: [] };
    licensed = true;
});

const call = (method, path, { as = 'owner', body } = {}) => api.call(method, path, { body, user: { id: as, organizationId: 'org1' } });

test('dependency review requires current administration rights as well as manage_automations', async () => {
    const path = '/_ownership/dependencies?ownerId=owner&page=2';
    for (const as of ['newbie', 'ed', 'owner', 'outsider']) {
        assert.equal((await call('GET', path, { as })).status, 403);
    }
    assert.equal(calls.directory, undefined);
    const response = await call('GET', path, { as: 'adm' });
    assert.equal(response.status, 200);
    assert.deepEqual(calls.directory, { orgId: 'org1', ownerId: 'owner', page: 2 });
    assert.equal((await call('GET', path + '&orgId=other', { as: 'adm' })).status, 400);
});

const check = (id = 'a1', who = 'ed', as = 'owner') =>
    call('GET', `/_ownership/preflight?automationId=${id}&userId=${who}`, { as });

test('preflight cannot reveal a connection to a reader or check an ineligible target', async () => {
    for (const as of ['ed', 'vic', 'outsider']) assert.equal((await check('a1', 'ed', as)).status, 403);
    for (const target of ['disabled', 'outsider', 'newbie', 'owner', 'vic']) assert.equal((await check('a1', target)).status, 400);
    automations.a1.projectId = 'managed';
    assert.equal((await check()).status, 409);
    assert.equal((await call('POST', '/a1/transfer-owner', { body: { userId: 'ed' } })).status, 409);
    assert.equal(calls.checks, undefined);
    assert.equal(automations.a1.userId, 'owner');
});

test('preflight inspects the active copy and outstanding draft as the recipient, without changing either', async () => {
    automations.a2.pendingChanges = 1;
    automations.a2.definition = { trigger: { kind: 'manual' } };
    const res = await check('a2', 'ed', 'adm');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.reports.map(r => r.live), [true, false]);
    assert.deepEqual(calls.checks.map(c => c.def.trigger.kind), ['app_event', 'manual']);
    assert.deepEqual(calls.checks[0].ctx, { owner: 'ed', previousOwner: 'owner', orgId: 'org1', groups: [] });
    assert.equal(automations.a2.userId, 'owner');
    assert.deepEqual(calls.subs, []);
    automations.a2.version = 3;
    const stale = await call('POST', '/a2/transfer-owner', { body: { userId: 'ed', expectedRevision: res.body.revision } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'automation_changed');
    assert.equal(automations.a2.userId, 'owner');
});

test('an unchanged draft transfers after a read-only check', async () => {
    const res = await check();
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.reports, [{ live: false, checks: [], callerConnections: false }]);
    const moved = await call('POST', '/a1/transfer-owner', { body: { userId: 'ed', expectedRevision: res.body.revision } });
    assert.equal(moved.status, 200);
    assert.equal(automations.a1.userId, 'ed');
});

test('GET /:id/shares: the owner, the list with names and counts, who steps run as', async () => {
    const res = await call('GET', '/a1/shares');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body.owner, { userId: 'owner', name: 'Olga' });
    assert.deepStrictEqual(res.body.runsAs, { userId: 'owner', name: 'Olga' });
    assert.deepStrictEqual(res.body.shares, [
        { principalType: 'user', principalId: 'ed', role: 'edit', name: 'ed' },
        { principalType: 'group', principalId: 'g-fin', role: 'view', name: 'Finance', memberCount: 7 },
        { principalType: 'user', principalId: 'ron', role: 'run', name: 'Ron' },
    ]);
    assert.strictEqual(res.body.myRole, 'owner');
    assert.strictEqual(res.body.canManage, true);
    assert.strictEqual(res.body.sharingAvailable, true);
});

test('GET /:id/shares: view and edit read it without managing it; run-only and strangers are refused', async () => {
    const viewer = await call('GET', '/a1/shares', { as: 'vic' });
    assert.strictEqual(viewer.status, 200);
    assert.strictEqual(viewer.body.myRole, 'view');
    assert.strictEqual(viewer.body.canManage, false);
    assert.strictEqual((await call('GET', '/a1/shares', { as: 'ed' })).body.canManage, false);
    const runner = await call('GET', '/a1/shares', { as: 'ron' });
    assert.strictEqual(runner.status, 403);
    assert.deepStrictEqual(runner.body, { error: 'Forbidden', code: 'automation_forbidden', need: 'view' });
    assert.strictEqual((await call('GET', '/a1/shares', { as: 'newbie' })).status, 403);
    assert.strictEqual((await call('GET', '/nope/shares')).status, 404);
});

test('PUT /:id/shares: owner and org admin may; an editor may not', async () => {
    const list = [{ principalType: 'user', principalId: 'ed', role: 'view' }];
    const byEditor = await call('PUT', '/a1/shares', { as: 'ed', body: { shares: list } });
    assert.strictEqual(byEditor.status, 403);
    assert.strictEqual(calls.replace.length, 0);
    const byAdmin = await call('PUT', '/a1/shares', { as: 'adm', body: { shares: list } });
    assert.strictEqual(byAdmin.status, 200);
    assert.strictEqual(byAdmin.body.canManage, true);
    assert.deepStrictEqual(calls.replace[0].list, list);
    assert.strictEqual(calls.replace[0].by, 'adm');
});

test('PUT /:id/shares: principals are checked against the organisation, and refused by name', async () => {
    const cases = [
        [[{ principalType: 'user', principalId: 'outsider', role: 'run' }], 'share_user_unknown'],
        [[{ principalType: 'user', principalId: 'ghost', role: 'run' }], 'share_user_unknown'],
        [[{ principalType: 'group', principalId: 'g-elsewhere', role: 'run' }], 'share_group_unknown'],
        [[{ principalType: 'user', principalId: 'owner', role: 'edit' }], 'share_with_owner'],
        [[{ principalType: 'user', principalId: 'ed', role: 'run' }, { principalType: 'user', principalId: 'ed', role: 'edit' }], 'duplicate_share'],
    ];
    for (const [list, code] of cases) {
        const res = await call('PUT', '/a1/shares', { body: { shares: list } });
        assert.strictEqual(res.status, 400, code);
        assert.strictEqual(res.body.code, code);
    }
    const badRole = await call('PUT', '/a1/shares', { body: { shares: [{ principalType: 'user', principalId: 'ed', role: 'admin' }] } });
    assert.strictEqual(badRole.status, 400);
    assert.strictEqual(badRole.body.code, 'invalid_request');
    assert.strictEqual(calls.replace.length, 0);
});

test('licence: adding or widening goes through the automation_sharing gate', async () => {
    licensed = false;
    const add = await call('PUT', '/a1/shares', { body: { shares: [...shares.a1, { principalType: 'user', principalId: 'newbie', role: 'run' }] } });
    assert.strictEqual(add.status, 403);
    assert.strictEqual(add.body.error, 'feature_locked');
    const widen = await call('PUT', '/a1/shares', { body: { shares: shares.a1.map(s => (s.principalId === 'ron' ? { ...s, role: 'edit' } : s)) } });
    assert.strictEqual(widen.status, 403);
    assert.strictEqual(calls.gate, 2);
    assert.strictEqual(calls.replace.length, 0);
});

test('licence: changing view to run grants start rights, and run to view grants history', async () => {
    licensed = false;
    for (const [id, role] of [['g-fin', 'run'], ['ron', 'view']]) {
        const changed = shares.a1.map(s => s.principalId === id ? { ...s, role } : s);
        const result = await call('PUT', '/a1/shares', { body: { shares: changed } });
        assert.strictEqual(result.status, 403);
    }
    assert.strictEqual(calls.replace.length, 0);
});

test('licence: removing or lowering a share is never gated', async () => {
    licensed = false;
    const lower = await call('PUT', '/a1/shares', { body: { shares: [
        { principalType: 'user', principalId: 'ed', role: 'view' },
        { principalType: 'group', principalId: 'g-fin', role: 'view' },
    ] } });
    assert.strictEqual(lower.status, 200, JSON.stringify(lower.body));
    assert.strictEqual(lower.body.sharingAvailable, false);
    const clear = await call('PUT', '/a1/shares', { body: { shares: [] } });
    assert.strictEqual(clear.status, 200);
    assert.deepStrictEqual(clear.body.shares, []);
    assert.strictEqual(calls.gate, 0);
});

test('transfer: owner only, to an editor or an org admin', async () => {
    assert.strictEqual((await call('POST', '/a1/transfer-owner', { as: 'ed', body: { userId: 'ed' } })).status, 403);
    const notEditor = await call('POST', '/a1/transfer-owner', { body: { userId: 'vic' } });
    assert.strictEqual(notEditor.status, 400);
    assert.strictEqual(notEditor.body.code, 'transfer_target_not_editor');
    const outsider = await call('POST', '/a1/transfer-owner', { body: { userId: 'outsider' } });
    assert.strictEqual(outsider.body.code, 'transfer_target_unknown');
    const self = await call('POST', '/a1/transfer-owner', { body: { userId: 'owner' } });
    assert.strictEqual(self.body.code, 'already_owner');

    const ok = await call('POST', '/a1/transfer-owner', { body: { userId: 'ed' } });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
    assert.deepStrictEqual(ok.body.owner, { userId: 'ed', name: 'ed' });
    assert.deepStrictEqual(ok.body.runsAs, ok.body.owner);
    assert.strictEqual(ok.body.automation.userId, 'ed');
    assert.strictEqual(ok.body.automation.myRole, 'edit', 'the old owner keeps edit');
    assert.deepStrictEqual(ok.body.warnings, []);
    assert.deepStrictEqual(calls.subs, [], 'a paused automation has nothing to re-subscribe');

    const toAdmin = await call('POST', '/a1/transfer-owner', { as: 'ed', body: { userId: 'adm' } });
    assert.strictEqual(toAdmin.status, 200);
    assert.strictEqual(toAdmin.body.owner.userId, 'adm');
});

test('transfer of an active app-event automation re-subscribes it under the new owner', async () => {
    const res = await call('POST', '/a2/transfer-owner', { body: { userId: 'ed' } });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(calls.subs, [['revoke', 'a2', 'owner'], ['delete', 'a2'], ['sync', 'a2', 'ed']]);
});

test('GET /:id/principals: the automation organisation\'s people and groups, names only, for anyone who may view', async () => {
    const res = await call('GET', '/a1/principals', { as: 'vic' });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(res.body.groups, [{ id: 'g-fin', name: 'Finance', memberCount: 7 }]);
    const ids = res.body.users.map(u => u.id).sort();
    assert.deepStrictEqual(ids, ['adm', 'ed', 'newbie', 'owner', 'ron', 'vic']);
    assert.deepStrictEqual(res.body.users.find(u => u.id === 'owner'), { id: 'owner', name: 'Olga' });
    assert.ok(res.body.users.every(u => Object.keys(u).join() === 'id,name'), 'no e-mail or other fields');

    const runOnly = await call('GET', '/a1/principals', { as: 'ron' });
    assert.strictEqual(runOnly.status, 403);
    const stranger = await call('GET', '/a1/principals', { as: 'outsider' });
    assert.strictEqual(stranger.status, 403);
});

test('revocation during review prevents a stale PUT and an owner transfer', async () => {
    const { body: { sharesRevision } } = await call('GET', '/a1/shares');
    assert.match(sharesRevision, /^[a-f0-9]{64}$/);
    const before = structuredClone(shares.a1);
    const change = await call('PUT', '/a1/shares', { body: { shares: [], expectedSharesRevision: sharesRevision } });
    assert.equal(change.status, 200);
    assert.notEqual(change.body.sharesRevision, sharesRevision);
    const stale = await call('PUT', '/a1/shares', { body: { shares: before, expectedSharesRevision: sharesRevision } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'shares_changed');
    const transfer = await call('POST', '/a1/transfer-owner', { body: { userId: 'adm', expectedSharesRevision: sharesRevision } });
    assert.equal(transfer.status, 409);
    assert.equal(transfer.body.code, 'shares_changed');
    assert.deepEqual(shares.a1, []);
    assert.equal(automations.a1.userId, 'owner');
});

test('inactive or moved members are not offered for access or ownership, even in an old share', async () => {
    shares.a1.push({ principalType: 'user', principalId: 'outsider', role: 'edit' });
    const read = await call('GET', '/a1/shares');
    assert.equal(read.body.shares.at(-1).missing, true);
    assert.equal(read.body.shares.at(-1).name, null);
    const onlySuspended = [{ principalType: 'user', principalId: 'disabled', role: 'edit' }];
    const added = await call('PUT', '/a1/shares', { body: { shares: onlySuspended } });
    assert.equal(added.body.code, 'share_user_unknown');
    const moved = await call('POST', '/a1/transfer-owner', { body: { userId: 'disabled' } });
    assert.equal(moved.body.code, 'transfer_target_unknown');
    assert.equal(calls.replace.length, 0);
});

test('a search can reach an active colleague beyond five hundred people without returning all accounts', async t => {
    const ids = Array.from({ length: 501 }, (_, i) => `staff${i}`);
    t.after(() => { for (const id of ids) delete USERS[id]; });
    for (const id of ids) USERS[id] = { id, displayName: id, organizationId: 'org1' };
    const first = await call('GET', '/a1/principals');
    assert.equal(first.body.users.length, 500);
    assert.equal(first.body.moreUsers, true);
    const found = await call('GET', '/a1/principals?q=staff500');
    assert.deepEqual(found.body.users, [{ id: 'staff500', name: 'staff500' }]);
    assert.deepEqual(found.body.groups, []);
});

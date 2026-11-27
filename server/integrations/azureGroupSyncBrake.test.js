'use strict';
/**
 * The brake on mass removal in the directory sync (azureGroupSyncSteps.js): an
 * answer from Microsoft that assigns nothing, or that would take away a large
 * share of the synced memberships at once, removes nothing until an
 * administrator confirms the run.
 *
 * Run: cd server && node --test integrations/azureGroupSyncBrake.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { syncDirectory } = require('./azureGroupSyncSteps');

const TID = '11111111-1111-1111-1111-111111111111';
const GA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const oidOf = (/** @type {number} */ n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

/** @param {{ people: number, assigned: string[], membersOfA: number }} world */
function world({ people, assigned, membersOfA }) {
    const group = { id: 'azure-A', organizationId: 'B', azureTenantId: TID, azureGroupId: GA, source: 'azure' };
    const users = Array.from({ length: people }, (_, i) => ({ id: `u${i}`, organizationId: 'B', azureTenantId: TID, azureUserId: oidOf(i), groups: ['azure-A'] }));
    /** @type {string[]} */
    const removed = [];
    const deps = {
        userStore: {
            getAllGroups: async () => [structuredClone(group)], getAllUsers: async () => structuredClone(users),
            getGroupByAzureId: async () => structuredClone(group), getUserByAzureId: async (/** @type {string} */ oid) => users.find(u => u.azureUserId === oid),
            getUserByEmail: async () => null, updateGroup: async () => true, createGroup: async () => true,
            createUserWithSeatCheck: async () => ({ created: true }),
        },
        membershipStore: { add: async () => {}, remove: async (/** @type {string} */ id) => { removed.push(id); } },
        findUnboundIdentity: async () => [],
        loadConfig: async () => ({ providers: { microsoft: { clientId: 'app', clientSecret: 's', tenantId: TID } } }),
        graph: {
            getClientCredentialsToken: async () => 'token',
            getAppRoleAssignments: async () => assigned.map(principalId => ({ principalType: 'Group', principalId })),
            graphGet: async (/** @type {string} */ path) => ({ id: path.split('/')[1].split('?')[0], displayName: 'A' }),
            getGroupMembers: async () => Array.from({ length: membersOfA }, (_, i) => ({ id: oidOf(i) })),
        },
    };
    /** @param {boolean} [confirmRemovals] */
    const run = (confirmRemovals = false) => ({ orgId: 'B', tenantId: TID, settings: { destructiveSync: true }, confirmRemovals,
        details: [], errors: [], syncedGroups: 0, syncedUsers: 0, allGroups: [], managed: [], heldBack: null });
    return { deps, run, removed };
}

test('an answer that assigns nothing removes nothing and says what it held back', async () => {
    const w = world({ people: 3, assigned: [], membersOfA: 0 });
    const run = w.run();
    await syncDirectory(/** @type {any} */ (w.deps), /** @type {any} */ (run));
    assert.deepEqual(w.removed, []);
    assert.deepEqual(run.heldBack, { removals: 3, memberships: 3 });
});

test('a much smaller answer holds back the mass removal', async () => {
    const w = world({ people: 40, assigned: [GA], membersOfA: 4 });
    const run = w.run();
    await syncDirectory(/** @type {any} */ (w.deps), /** @type {any} */ (run));
    assert.deepEqual(w.removed, []);
    assert.deepEqual(run.heldBack, { removals: 36, memberships: 40 });
});

test('a few people leaving goes through without a brake', async () => {
    const w = world({ people: 40, assigned: [GA], membersOfA: 37 });
    const run = w.run();
    await syncDirectory(/** @type {any} */ (w.deps), /** @type {any} */ (run));
    assert.deepEqual(w.removed, ['u37', 'u38', 'u39']);
    assert.equal(run.heldBack, null);
});

test('an administrator who confirms applies the held-back removals', async () => {
    const w = world({ people: 3, assigned: [], membersOfA: 0 });
    const run = w.run(true);
    await syncDirectory(/** @type {any} */ (w.deps), /** @type {any} */ (run));
    assert.deepEqual(w.removed, ['u0', 'u1', 'u2']);
    assert.equal(run.heldBack, null);
});

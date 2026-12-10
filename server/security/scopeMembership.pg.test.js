// @typecheck
/**
 * Who holds a project's or app's key follows who is on it (security/scopeMembership.mts), and the "allow
 * automations" switch (usecases/encryption/scopeEscrow.mts), on a real Postgres (PGlite) with the real user store,
 * encryption policy and organisation root keys.
 *
 *   - zero-knowledge: a new project is held by its owner only (automations off); a member without a key pair waits,
 *     gets the key once a holder signs in, and loses it on removal, which rotates the key;
 *   - background work reaches a scope only through escrow; switching it on and off is the owner's choice on zk and
 *     fixed on managed;
 *   - an app's key follows its members the same way.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test security/scopeMembership.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'scope-membership-test-master-key-0123456789abcdef';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../stores/userStore');
const { invalidatePolicyCache } = require('../stores/encryptionPolicy');
const { invalidateOrgKeyCache } = require('../auth/orgEscrow');
const { scopeKeys } = require('./scopeKeys.mts');
const { scopeKeyStore } = require('../stores/scopeKeyStore.mts');
const { runWithScopeSession, runWithoutScopeSession } = require('./scopeSession.mts');
const membership = require('./scopeMembership.mts');
const { escrowView, switchEscrow } = require('../usecases/encryption/scopeEscrow.mts');

const keys = scopeKeys();
const store = scopeKeyStore();
const DEKS = { alice: crypto.randomBytes(32), bob: crypto.randomBytes(32), carol: crypto.randomBytes(32) };
/** @param {'alice'|'bob'|'carol'} id */
const sessionOf = (id) => ({ user: { id }, encryptionKey: DEKS[id] });
/** @param {'alice'|'bob'|'carol'} id @param {() => Promise<any>} fn */
const as = (id, fn) => runWithScopeSession(sessionOf(id), fn);

/** @param {string} org @param {string} tier */
async function setTier(org, tier) {
    await pg.query('UPDATE organizations SET encryption_tier = $1 WHERE id = $2', [tier, org]);
    invalidatePolicyCache(undefined);
}
/** @param {string} projectId */
const grants = async (projectId, type = 'p') => {
    const row = await store.activeKey(type, projectId);
    assert.ok(row, 'the scope has a key');
    return { kid: row.kid, byUser: Object.fromEntries((await store.grantsOf(row.kid)).map((g) => [g.userId, g.status])) };
};

before(async () => {
    await userStore.initDB();
    for (const id of ['org-zk', 'org-m']) await userStore.createOrganization({ id, name: id }, { autoGrantTrial: false });
    for (const [id, org] of [['alice', 'org-zk'], ['bob', 'org-zk'], ['carol', 'org-m']]) {
        await userStore.createUser({ id, username: id, email: `${id}@members.test`, passwordHash: 'x', role: 'user', organizationId: org, groups: [] });
    }
    await pg.exec(`
        CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, owner_id TEXT, organization_id TEXT DEFAULT '', created_at TIMESTAMPTZ DEFAULT NOW());
        CREATE TABLE IF NOT EXISTS project_shares (id TEXT PRIMARY KEY, project_id TEXT, shared_with_type TEXT, shared_with_id TEXT);
        CREATE TABLE IF NOT EXISTS studio_apps (id TEXT PRIMARY KEY, user_id TEXT, organization_id TEXT, created_at TIMESTAMPTZ DEFAULT NOW());
        CREATE TABLE IF NOT EXISTS studio_app_members (app_id TEXT, user_id TEXT);
    `);
    await require('../stores/scopeKeyStore.mts').initDB();
    await setTier('org-zk', 'zk');
    await setTier('org-m', 'managed');
}, { timeout: 120_000 });
after(close);
beforeEach(() => { invalidatePolicyCache(undefined); invalidateOrgKeyCache(); keys.forgetKeys(); });

test('zk: a new project is held by its owner only; background work is refused until automations are allowed', async () => {
    await pg.query(`INSERT INTO projects (id, owner_id, organization_id) VALUES ('p-zk', 'alice', 'org-zk')`);
    const made = await as('alice', () => membership.createScopeFor({ type: 'p', id: 'p-zk', orgId: 'org-zk', ownerId: 'alice' }));
    assert.deepStrictEqual(made && { kid: made.kid, escrow: made.escrow }, { kid: 'p:p-zk:1', escrow: false });

    await assert.rejects(runWithoutScopeSession(() => membership.assertScopeReachable({ type: 'p', id: 'p-zk' })),
        (err) => /** @type {any} */ (err).code === 'scope_automations_off');
    await as('alice', () => membership.assertScopeReachable({ type: 'p', id: 'p-zk' }));

    const view = await escrowView({ type: 'p', id: 'p-zk', orgId: 'org-zk' });
    assert.deepStrictEqual(view, { allowAutomations: false, fixed: false, tier: 'zk', keptOn: false, pending: false });
    const on = await as('alice', () => switchEscrow({ type: 'p', id: 'p-zk', orgId: 'org-zk' }, true, sessionOf('alice')));
    assert.strictEqual(on.allowAutomations, true);
    keys.forgetKeys();
    await runWithoutScopeSession(() => membership.assertScopeReachable({ type: 'p', id: 'p-zk' }));

    const off = await as('alice', () => switchEscrow({ type: 'p', id: 'p-zk', orgId: 'org-zk' }, false, sessionOf('alice')));
    assert.strictEqual(off.allowAutomations, false);
    keys.forgetKeys();
    await assert.rejects(runWithoutScopeSession(() => membership.assertScopeReachable({ type: 'p', id: 'p-zk' })),
        (err) => /** @type {any} */ (err).code === 'scope_automations_off');
});

test('zk: a member added before they have a key pair waits, gets the key at a holder\'s sign-in, and a removal rotates', async () => {
    await pg.query(`INSERT INTO projects (id, owner_id, organization_id) VALUES ('p-share', 'alice', 'org-zk')`);
    await as('alice', () => membership.createScopeFor({ type: 'p', id: 'p-share', orgId: 'org-zk', ownerId: 'alice' }));
    await pg.query(`INSERT INTO project_shares (id, project_id, shared_with_type, shared_with_id) VALUES ('s-bob', 'p-share', 'user', 'bob')`);

    // Shared by a background job (no session): nobody at hand can open the key, so Bob's grant waits.
    const first = await runWithoutScopeSession(() => membership.syncProjectScope('p-share'));
    assert.deepStrictEqual(first, { added: 0, pending: 1, removed: 0, failed: 0 });
    assert.deepStrictEqual((await grants('p-share')).byUser, { alice: 'active', bob: 'pending' });

    // Bob signs in (his key pair is made), but on zk without escrow only a holder can hand him the key.
    await keys.ensureUserKemKey('bob', DEKS.bob);
    assert.deepStrictEqual(await keys.completePendingGrants({ userId: 'bob', encryptionKey: DEKS.bob }), { completed: 0, waiting: 0 });
    assert.deepStrictEqual(await keys.completePendingGrants({ userId: 'alice', encryptionKey: DEKS.alice }), { completed: 1, waiting: 0 });
    assert.deepStrictEqual((await grants('p-share')).byUser, { alice: 'active', bob: 'active' });
    const v1 = await keys.getScopeKey({ type: 'p', id: 'p-share', session: { userId: 'bob', encryptionKey: DEKS.bob } });
    const v1Alice = await keys.getScopeKey({ type: 'p', id: 'p-share', session: { userId: 'alice', encryptionKey: DEKS.alice } });
    assert.ok(v1.key.equals(v1Alice.key), 'one key for both members');

    // Bob is taken off the project: the key rotates and Bob holds no version of it.
    await pg.query(`DELETE FROM project_shares WHERE id = 's-bob'`);
    const removed = await as('alice', () => membership.syncProjectScope('p-share'));
    assert.deepStrictEqual(removed, { added: 0, pending: 0, removed: 1, failed: 0 });
    const after2 = await grants('p-share');
    assert.strictEqual(after2.kid, 'p:p-share:2');
    assert.deepStrictEqual(after2.byUser, { alice: 'active' });
    keys.forgetKeys();
    await assert.rejects(keys.getScopeKey({ type: 'p', id: 'p-share', session: { userId: 'bob', encryptionKey: DEKS.bob } }),
        (err) => /** @type {any} */ (err).code === 'scope_key_unavailable');
    const v2 = await keys.getScopeKey({ type: 'p', id: 'p-share', session: { userId: 'alice', encryptionKey: DEKS.alice } });
    assert.ok(!v2.key.equals(v1.key), 'a new key after the removal');
    // Older content stays readable for whoever still holds it.
    assert.ok((await keys.resolveKid('p:p-share:1', { session: { userId: 'alice', encryptionKey: DEKS.alice } }))?.equals(v1.key));
});

test('managed: escrow is always on, cannot be switched off, and background work reaches the scope', async () => {
    await pg.query(`INSERT INTO projects (id, owner_id, organization_id) VALUES ('p-m', 'carol', 'org-m')`);
    const made = await membership.createScopeFor({ type: 'p', id: 'p-m', orgId: 'org-m', ownerId: 'carol' });
    assert.strictEqual(made?.escrow, true);
    await runWithoutScopeSession(() => membership.assertScopeReachable({ type: 'p', id: 'p-m' }));
    const view = await escrowView({ type: 'p', id: 'p-m', orgId: 'org-m' });
    assert.deepStrictEqual(view, { allowAutomations: true, fixed: true, tier: 'managed', keptOn: false, pending: false });
    await assert.rejects(as('carol', () => switchEscrow({ type: 'p', id: 'p-m', orgId: 'org-m' }, false, sessionOf('carol'))),
        (err) => /** @type {any} */ (err).code === 'scope_escrow_required');
});

test('an app made before app keys existed keeps escrow on, shown as kept on; its key follows its members', async () => {
    await pg.query(`INSERT INTO studio_apps (id, user_id, organization_id, created_at) VALUES ('app-old', 'alice', 'org-zk', '2020-01-01')`);
    await pg.query(`INSERT INTO studio_app_members (app_id, user_id) VALUES ('app-old', 'bob')`);
    const view = await escrowView({ type: 'a', id: 'app-old', orgId: 'org-zk' });
    assert.deepStrictEqual(view, { allowAutomations: true, fixed: false, tier: 'zk', keptOn: true, pending: false });

    // Escrow lets a background sync hand Bob his key at once (he has a key pair from the test above).
    const synced = await runWithoutScopeSession(() => membership.syncAppScope('app-old'));
    assert.deepStrictEqual(synced, { added: 1, pending: 0, removed: 0, failed: 0 });
    await pg.query(`DELETE FROM studio_app_members WHERE app_id = 'app-old' AND user_id = 'bob'`);
    const out = await runWithoutScopeSession(() => membership.syncAppScope('app-old'));
    assert.deepStrictEqual(out, { added: 0, pending: 0, removed: 1, failed: 0 });
    assert.strictEqual((await grants('app-old', 'a')).kid, 'a:app-old:2');
});

test('erasing an account takes the key of its own data with it, every version and grant', async () => {
    await userStore.createUser({ id: 'erin', username: 'erin', email: 'erin@members.test', passwordHash: 'x', role: 'user', organizationId: 'org-m', groups: [] });
    const row = await membership.ensureUserDataScope('erin');
    assert.ok(row, 'a managed account gets its own data scope');
    await keys.rotate({ type: 'ud', id: 'erin' });
    assert.strictEqual((await store.versionsOf('ud', 'erin')).length, 2);
    // The erasure step that holds it (stores/user/usersDeleteSteps.js), as deleteUser runs it.
    const steps = require('../stores/user/usersDeleteSteps');
    const { failed, step } = steps.erasureSteps('erin');
    await steps.eraseCredentialsAndConnections('erin', step);
    assert.deepStrictEqual(failed, []);
    assert.deepStrictEqual(await store.versionsOf('ud', 'erin'), []);
    const left = await pg.query(`SELECT count(*)::int AS n FROM scope_key_grants WHERE user_id = 'erin' OR kid LIKE 'ud:erin:%'`);
    assert.strictEqual(/** @type {any} */ (left.rows[0]).n, 0);
});

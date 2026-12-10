// @typecheck
/**
 * The one question unattended runners ask (security/automationsGate.mts), on a real Postgres (PGlite) with the real
 * encryption policy and scope keys, and the Studio trigger run that asks it (appStudio/triggers/triggerRun.mts):
 *
 *   - managed: always yes, without a key being opened;
 *   - zero-knowledge, the app's escrow off: a trigger run is refused with 423 `scope_automations_off` before a run
 *     row exists, even when a member's request set it off; the owner's own request may ask for a run they start;
 *   - zero-knowledge, escrow on: yes.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test security/automationsGate.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'automations-gate-test-master-key-0123456789abcdef';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../stores/userStore');
const { invalidatePolicyCache } = require('../stores/encryptionPolicy');
const { invalidateOrgKeyCache } = require('../auth/orgEscrow');
const { scopeKeys } = require('./scopeKeys.mts');
const { runWithScopeSession } = require('./scopeSession.mts');
const { createScopeFor } = require('./scopeMembership.mts');
const { automationsOffFor } = require('./automationsGate.mts');
const { startTriggerRun } = require('../appStudio/triggers/triggerRun.mts');

const keys = scopeKeys();
const owner = { user: { id: 'olga' }, encryptionKey: crypto.randomBytes(32) };

/** @param {string} org @param {string} tier */
async function setTier(org, tier) {
    await pg.query('UPDATE organizations SET encryption_tier = $1 WHERE id = $2', [tier, org]);
    invalidatePolicyCache(undefined);
}

/** The input a trigger run gets (unattendedIdentity.mts); the run never starts in these tests. */
const triggerInput = (/** @type {string} */ appId, /** @type {string} */ orgId) => /** @type {any} */ ({
    app: { id: appId, userId: 'olga', organizationId: orgId },
    viewer: { id: 'olga' },
    actionId: 'act-1',
    def: { actions: { 'act-1': { steps: [] } } },
    unattended: { refusedKinds: [] },
});
/** Deps that fail the test if a run row is ever written. */
const noRunDeps = () => /** @type {any} */ ({
    store: () => ({ insertRunningRun: async () => { throw new Error('a run row was written'); } }),
});

before(async () => {
    await userStore.initDB();
    for (const id of ['org-m', 'org-zk']) await userStore.createOrganization({ id, name: id }, { autoGrantTrial: false });
    await userStore.createUser({ id: 'olga', username: 'olga', email: 'olga@gate.test', passwordHash: 'x', role: 'user', organizationId: 'org-zk', groups: [] });
    await require('../stores/scopeKeyStore.mts').initDB();
    await setTier('org-m', 'managed');
    await setTier('org-zk', 'zk');
}, { timeout: 120_000 });
after(close);
beforeEach(() => { invalidatePolicyCache(undefined); invalidateOrgKeyCache(); keys.forgetKeys(); });

test('managed: background work may go on, nothing is asked', async () => {
    assert.strictEqual(await automationsOffFor({ type: 'a', id: 'app-m', orgId: 'org-m' }), null);
});

test('zero-knowledge, escrow off: a trigger run is refused before a run row exists; escrow on lets it through', async () => {
    const made = await runWithScopeSession(owner, () => createScopeFor({ type: 'a', id: 'app-zk', orgId: 'org-zk', ownerId: 'olga' }));
    assert.strictEqual(made?.escrow, false);

    // Even inside the owner's request: an unattended run acts on its own.
    const refused = /** @type {any} */ (await runWithScopeSession(owner, () => startTriggerRun(triggerInput('app-zk', 'org-zk'), 'tick', noRunDeps())));
    assert.deepStrictEqual({ ok: refused.ok, status: refused.status, code: refused.code }, { ok: false, status: 423, code: 'scope_automations_off' });

    // A run the owner starts by hand may go through their own key.
    assert.strictEqual(await runWithScopeSession(owner, () => automationsOffFor({ type: 'a', id: 'app-zk', orgId: 'org-zk' }, { memberMayAsk: true })), null);

    await keys.setEscrow({ type: 'a', id: 'app-zk', enabled: true, actorSession: { userId: 'olga', encryptionKey: owner.encryptionKey } });
    keys.forgetKeys();
    assert.strictEqual(await automationsOffFor({ type: 'a', id: 'app-zk', orgId: 'org-zk' }), null);
});

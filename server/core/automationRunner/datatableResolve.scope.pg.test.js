// @typecheck
/**
 * A 3am automation on a personal datatable, on a real Postgres (PGlite) with the real datatable store, user store,
 * encryption policy and scope keys. No member is signed in (the run has no session), so the owner's personal data
 * is reachable only through the escrow of their own data scope:
 *
 *   managed                        works (the server always keeps access)
 *   zero-knowledge, escrow off     stops with `scope_automations_off`, before anything is read
 *   zero-knowledge, escrow on      works
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/automationRunner/datatableResolve.scope.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'datatable-scope-test-master-key-0123456789abcdef';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../../stores/userStore');
const datatableStore = require('../../stores/datatableStore');
const { invalidatePolicyCache } = require('../../stores/encryptionPolicy');
const { invalidateOrgKeyCache } = require('../../auth/orgEscrow');
const { scopeKeys } = require('../../security/scopeKeys.mts');
const { runWithScopeSession, runWithoutScopeSession } = require('../../security/scopeSession.mts');
const { resolveDatatableForStep } = require('./datatableResolve');

const keys = scopeKeys();
const DEK = crypto.randomBytes(32);

/** @param {string} org @param {string} tier */
async function setTier(org, tier) {
    await pg.query('UPDATE organizations SET encryption_tier = $1 WHERE id = $2', [tier, org]);
    invalidatePolicyCache(undefined);
}
/** @param {string} userId */
async function personalTable(userId) {
    const id = `dt-${userId}`;
    await pg.query(`INSERT INTO datatables (id, scope_kind, scope_id, owner_user_id, key, name) VALUES ($1, 'user', $2, $2, $1, 'Expenses')`, [id, userId]);
    return id;
}
/** The run of an automation owned by `userId`, at 3am: no session. */
const nightlyRun = (/** @type {string} */ userId, /** @type {string} */ orgId, /** @type {string} */ tableId) =>
    runWithoutScopeSession(() => resolveDatatableForStep(tableId, { userId, orgId, userHomeOrgId: orgId, orgRole: 'member', userGroupIds: [] }, { requireColumns: false }));

before(async () => {
    await userStore.initDB();
    for (const id of ['org-m', 'org-zk']) await userStore.createOrganization({ id, name: id }, { autoGrantTrial: false });
    // A zero-knowledge account made after the transition started: its own data scope starts without escrow.
    for (const [id, org] of [['mona', 'org-m'], ['zoe', 'org-zk']]) {
        await userStore.createUser({ id, username: id, email: `${id}@nightly.test`, passwordHash: 'x', role: 'user', organizationId: org, groups: [] });
    }
    await pg.query(`UPDATE users SET "createdAt" = NOW() + INTERVAL '1 day' WHERE id = 'zoe'`);
    await pg.query(`INSERT INTO config (key, value) VALUES ('crypto_transition_started_at', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [new Date(Date.now() - 86_400_000).toISOString()]);
    await require('../../security/cryptoTransition.mts').start();
    await datatableStore.initDB();
    await require('../../stores/scopeKeyStore.mts').initDB();
    await setTier('org-m', 'managed');
    await setTier('org-zk', 'zk');
}, { timeout: 120_000 });
after(async () => { await require('../../security/cryptoTransition.mts').stop(); await close(); });
beforeEach(() => { invalidatePolicyCache(undefined); invalidateOrgKeyCache(); keys.forgetKeys(); });

test('managed: the nightly run reaches the personal table', async () => {
    const tableId = await personalTable('mona');
    const out = await nightlyRun('mona', 'org-m', tableId);
    assert.strictEqual(out.table.id, tableId);
    assert.strictEqual(out.grade, 'owner');
});

test('zero-knowledge without escrow: the nightly run stops with "automations off"; with escrow it runs', async () => {
    const tableId = await personalTable('zoe');
    // Zoe signs in once: her own data scope is made, held by her alone.
    const zoe = { user: { id: 'zoe' }, encryptionKey: DEK };
    const { ensureUserDataScope } = require('../../security/scopeMembership.mts');
    const row = await runWithScopeSession(zoe, () => ensureUserDataScope('zoe'));
    assert.ok(row && !row.escrowWrap, 'a new zero-knowledge account starts without escrow');

    await assert.rejects(nightlyRun('zoe', 'org-zk', tableId), (err) => {
        assert.strictEqual(/** @type {any} */ (err).errorClass, 'scope_automations_off');
        assert.match(String(/** @type {Error} */ (err).message), /Automations are off for your personal data/);
        return true;
    });
    // While she is signed in, the same run works through her own key.
    const live = await runWithScopeSession(zoe, () => resolveDatatableForStep(tableId, { userId: 'zoe', orgId: 'org-zk', userHomeOrgId: 'org-zk' }, { requireColumns: false }));
    assert.strictEqual(live.table.id, tableId);

    // She allows automations: the nightly run works.
    const { switchEscrow } = require('../../usecases/encryption/scopeEscrow.mts');
    const view = await runWithScopeSession(zoe, () => switchEscrow({ type: 'ud', id: 'zoe', orgId: 'org-zk' }, true, zoe));
    assert.strictEqual(view.allowAutomations, true);
    keys.forgetKeys();
    const out = await nightlyRun('zoe', 'org-zk', tableId);
    assert.strictEqual(out.table.id, tableId);
});

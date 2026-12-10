// @typecheck
/**
 * Leaving or changing organisation keeps a member's escrowed content key (auth/escrowDekMove.mts, called from
 * stores/user/users.js `updateUser`), on a real Postgres (PGlite) with the real user store and organisation root keys:
 * after the move a keyless reader (a 3am job) opens the same key under the new organisation, so the member's
 * history stays readable.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test auth/escrowDekMove.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'escrow-dek-move-test-master-key-0123456789abcdef';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { usePglitePool } = require('../testUtils/pglitePool');

const { close } = usePglitePool();
require('../boot/lateBoundPorts'); // installs the escrow move updateUser calls through its port
const userStore = require('../stores/userStore');
const { getOrCreateUserDek, invalidateOrgKeyCache } = require('./orgEscrow');
const { effectiveOrgId } = require('../stores/agent/messageCrypto');

/** The key a keyless reader gets for this member now. */
const readerKey = async (/** @type {string} */ userId) => getOrCreateUserDek(userId, await effectiveOrgId(userId));

before(async () => {
    await userStore.initDB();
    for (const id of ['org-a', 'org-b']) await userStore.createOrganization({ id, name: id }, { autoGrantTrial: false });
    await userStore.createGroup({ id: 'grp-b', organizationId: 'org-b', name: 'Team B' });
    for (const [id, org, groups] of [['lea', 'org-a', []], ['max', 'org-a', []], ['gil', '', ['grp-b']]]) {
        await userStore.createUser({ id, username: id, email: `${id}@move.test`, passwordHash: 'x', role: 'user', organizationId: org, groups });
    }
}, { timeout: 120_000 });
after(close);
beforeEach(() => invalidateOrgKeyCache());

test('leaving the organisation: the escrowed key opens without one, and is the same key', async () => {
    const before1 = await readerKey('lea');
    assert.ok(before1);
    await userStore.updateUser('lea', { organizationId: '', orgRole: '', groups: [] });
    const after1 = await readerKey('lea');
    assert.ok(after1 && after1.equals(before1), 'the same content key after leaving');
});

test('moving to another organisation: the key is wrapped for the new one', async () => {
    const before2 = await readerKey('max');
    await userStore.updateUser('max', { organizationId: 'org-b' });
    const after2 = await readerKey('max');
    assert.ok(after2 && before2 && after2.equals(before2));
});

test('a member without a home organisation who leaves its group keeps the key', async () => {
    const before3 = await readerKey('gil');
    assert.strictEqual(await effectiveOrgId('gil'), 'org-b', 'acts in the organisation of the group');
    await userStore.updateUser('gil', { groups: [] });
    const after3 = await readerKey('gil');
    assert.ok(after3 && before3 && after3.equals(before3));
});

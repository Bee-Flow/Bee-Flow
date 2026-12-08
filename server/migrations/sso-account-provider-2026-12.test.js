// @typecheck
'use strict';
/**
 * The provider backfill on a real Postgres (PGlite) with the real users
 * schema: only rows whose id proves which sign-in or sync made them, only
 * without a credential or second factor of their own, never over a provider
 * that is already there, and a rerun changes nothing.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test migrations/sso-account-provider-2026-12.test.js
 */

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const { initDB } = require('../stores/user/schema');
const users = require('../stores/user/users');
const { isSsoAccount, ssoPasswordSignInRefusal } = require('../auth/secondFactorDuty.mts');
const migration = require('./sso-account-provider-2026-12');

const TID = '11111111-1111-1111-1111-111111111111';
const OID = 'abcdef12-2222-2222-2222-222222222222';
const OID2 = 'bcdef123-3333-3333-3333-333333333333';
const OID3 = 'cdef1234-4444-4444-4444-444444444444';
const OID4 = 'def12345-eeee-eeee-eeee-eeeeeeeeeeee';

/** @type {Array<[string, Record<string, unknown>]>} id, extra columns: every row is a person in org1 unless it says otherwise. */
const ROWS = [
    // Made by an identity provider, nothing of its own: marked.
    [`azure-${TID}-${OID}`, { azureTenantId: TID, azureUserId: OID, passwordHash: '' }],
    ['azure-bcdef123', { azureTenantId: TID, azureUserId: OID2 }],
    ['azure-cdef1234-a1b2c3', { azureTenantId: TID, azureUserId: OID3 }],
    [OID4, { azureTenantId: TID, azureUserId: OID4 }],
    ['109876543210987654321', {}],
    ['nextcloud-carol', {}],
    // Left alone.
    ['anna', { azureTenantId: TID, azureUserId: '55555555-5555-5555-5555-555555555555', passwordHash: '$2b$10$own' }],
    ['bert', { azureTenantId: TID, azureUserId: '66666666-6666-6666-6666-666666666666' }],
    [`azure-${TID}-77777777-7777-7777-7777-777777777777`, { azureTenantId: TID, azureUserId: '77777777-7777-7777-7777-777777777777', passwordHash: '$2b$10$set-by-admin' }],
    ['azure-88888888', { azureTenantId: TID, azureUserId: '88888888-8888-8888-8888-888888888888', opaqueRecord: 'pin', kdfMode: 'opaque_v1' }],
    ['azure-99999999', { azureTenantId: TID, azureUserId: '99999999-9999-9999-9999-999999999999', mfa_enabled: true }],
    ['azure-aaaaaaaa', { azureTenantId: TID, azureUserId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' }],
    ['123456789012345678901', { passwordHash: '$2b$10$own' }],
    ['nextcloud-dave', { passwordHash: '$2b$10$own' }],
    ['nextcloud-root', { role: 'admin' }],
    [`azure-${TID}-dddddddd-dddd-dddd-dddd-dddddddddddd`, { azureTenantId: TID, azureUserId: 'dddddddd-dddd-dddd-dddd-dddddddddddd', provider: 'nextcloud_connector' }],
];
/** @type {Record<string, string>} */
const MARKED = {
    [`azure-${TID}-${OID}`]: 'microsoft', 'azure-bcdef123': 'microsoft', 'azure-cdef1234-a1b2c3': 'microsoft', [OID4]: 'microsoft',
    '109876543210987654321': 'google', 'nextcloud-carol': 'nextcloud',
};

before(async () => {
    await initDB();
    for (const [id, extra] of ROWS) {
        /** @type {Record<string, unknown>} */
        const cols = { id, username: id, organizationId: 'org1', role: 'user', ...extra };
        const names = Object.keys(cols);
        await pg.query(`INSERT INTO users (${names.map((n) => `"${n}"`).join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
            names.map((n) => cols[n]));
    }
});
after(close);

/** @returns {Promise<Record<string, { provider: string | null, auto_provisioned: boolean | null }>>} */
async function snapshot() {
    const { rows } = await pg.query('SELECT id, provider, auto_provisioned FROM users ORDER BY id');
    return Object.fromEntries(rows.map((/** @type {any} */ r) => [r.id, { provider: r.provider, auto_provisioned: r.auto_provisioned }]));
}

test('the backfill marks exactly the accounts an identity provider provably made, once', async () => {
    const before = await snapshot();
    const marked = await migration.up();
    assert.deepEqual(marked, { microsoft: 4, google: 1, nextcloud: 1 });

    const after = await snapshot();
    for (const [id] of ROWS) {
        const expected = MARKED[id]
            ? { provider: MARKED[id], auto_provisioned: true }
            : before[id];
        assert.deepEqual(after[id], expected, id);
    }
    assert.deepEqual(after[`azure-${TID}-dddddddd-dddd-dddd-dddd-dddddddddddd`], { provider: 'nextcloud_connector', auto_provisioned: false }, 'a provider already there is never replaced');

    assert.deepEqual(await migration.up(), { microsoft: 0, google: 0, nextcloud: 0 }, 'a rerun changes nothing');
    assert.deepEqual(await snapshot(), after);
});

test('a marked account falls under the work-account rules; a local password stays usable', async () => {
    const made = await users.getUser(`azure-${TID}-${OID}`);
    assert.equal(isSsoAccount(made), true);
    const local = await users.getUser('anna');
    assert.equal(isSsoAccount(local), false);
    assert.equal(ssoPasswordSignInRefusal(local), null);
    const adminSet = await users.getUser(`azure-${TID}-77777777-7777-7777-7777-777777777777`);
    assert.equal(ssoPasswordSignInRefusal(adminSet), null, 'a password set before the backfill keeps working');
});

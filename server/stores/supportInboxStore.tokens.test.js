// @typecheck
/**
 * supportInboxStore: the mailbox OAuth tokens are sealed on the master-key
 * chain (the org vault), not under SESSION_SECRET, against a real Postgres
 * (PGlite behind db.js's pool, testUtils/pglitePool.js).
 *
 *   - a new value is an org-vault envelope of the inbox's own organisation;
 *   - a value in the old SESSION_SECRET format is read while the transition
 *     window is open, counted, and sealed again under the vault;
 *   - after the window it is no longer read;
 *   - the boot migration seals every old value, and leaves a newer one alone.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/supportInboxStore.tokens.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'x'.repeat(48);
process.env.MASTER_ENCRYPTION_KEY = process.env.MASTER_ENCRYPTION_KEY || 'm'.repeat(64);

const { usePglitePool } = require('../testUtils/pglitePool');
const win = require('../testUtils/cryptoTransitionWindow');
const { createSecretBox } = require('../utils/secretBox');
const orgVault = require('./orgVault');

const { pg, close } = usePglitePool();
const { initDB: initSupport } = require('./supportStore/schema');
const store = require('./supportInboxStore');
const migration = require('../migrations/support-inbox-tokens-vault-2026-12');

/** How tokens were sealed before this version. */
const legacyBox = createSecretBox(/** @type {string} */ (process.env.SESSION_SECRET), 'support-inbox-salt');
const TOKENS = { accessToken: 'at-1', refreshToken: 'rt-1' };

test.before(async () => {
    await initSupport();
    await store.initDB();
});
test.after(async () => { win.reset(); await close(); });
test.beforeEach(() => win.open());

/** @param {string | null} blob @param {string} [org] */
async function inbox(blob, org = 'org-1') {
    const { rows } = await pg.query(
        `INSERT INTO support_inboxes (organization_id, created_by, provider, encrypted_tokens, active)
         VALUES ($1, 'u1', 'gmail', $2, true) RETURNING id`, [org, blob]);
    return /** @type {string} */ (/** @type {any} */ (rows[0]).id);
}
/** @param {string} id */
const storedBlob = async (id) => /** @type {any} */ ((await pg.query('SELECT encrypted_tokens FROM support_inboxes WHERE id = $1', [id])).rows[0]).encrypted_tokens;

test('new tokens are sealed with the vault of the inbox\'s own organisation', async () => {
    const id = await inbox(null, 'org-7');
    await store.updateTokens(id, TOKENS);
    const blob = await storedBlob(id);
    assert.equal(JSON.parse(blob)._encrypted, 'routine-vault-v1');
    assert.deepEqual(orgVault.decryptJSON(blob, 'org-7'), TOKENS);
    assert.equal(orgVault.decryptJSON(blob, 'org-8'), null);
    assert.deepEqual((await store.getInboxWithTokens(id))?.tokens, TOKENS);
});

test('old-format tokens are read in the window, counted, and sealed again under the vault', async () => {
    const id = await inbox(legacyBox.encrypt(TOKENS));
    assert.deepEqual((await store.getInboxWithTokens(id))?.tokens, TOKENS);
    assert.equal(await win.count('legacy_envelope_read'), 1);
    const blob = await storedBlob(id);
    assert.equal(JSON.parse(blob)._encrypted, 'routine-vault-v1', 'rewritten on read');
    assert.deepEqual((await store.getInboxWithTokens(id))?.tokens, TOKENS);
    assert.equal(await win.count('legacy_envelope_read'), 1, 'the second read is not a legacy read');
});

test('after the window old-format tokens are no longer read', async (t) => {
    t.mock.method(require('../telemetry/log'), 'error', () => {});
    await win.closed();
    const id = await inbox(legacyBox.encrypt(TOKENS));
    assert.equal((await store.getInboxWithTokens(id))?.tokens, null);
});

test('the boot migration seals every old value and leaves a newer one alone', async (t) => {
    t.mock.method(require('../telemetry/log'), 'error', () => {});
    await pg.query('DELETE FROM support_inboxes');
    const oldOne = await inbox(legacyBox.encrypt(TOKENS));
    const fresh = await inbox(null);
    await store.updateTokens(fresh, { accessToken: 'new' });
    const freshBlob = await storedBlob(fresh);
    const broken = await inbox('00:11:22');

    assert.deepEqual(await migration.up(), { resealed: 1, unreadable: 1 });
    assert.deepEqual(orgVault.decryptJSON(await storedBlob(oldOne), 'org-1'), TOKENS);
    assert.equal(await storedBlob(fresh), freshBlob);
    assert.equal(await storedBlob(broken), '00:11:22', 'an unreadable value is left as it is');
    assert.deepEqual(await migration.up(), { resealed: 0, unreadable: 1 }, 'a rerun changes nothing');
});

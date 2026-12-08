'use strict';

/**
 * stores/piiVaultStore.js against a real Postgres (PGlite): the keys of the vault.
 *
 *   - a write without the user's key stores nothing (never a value in the clear);
 *   - norm_key is the HMAC-SHA384 search key from the master-key chain;
 *   - an entry under an older index form is found while the transition window
 *     is open (and counted as `legacy_search_key`), and no longer after it;
 *   - the boot migration seals every value in the clear, rewrites every index,
 *     removes an older duplicate, and leaves a user without a key for the next run.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/piiVaultStore.keys.pg.test.js
 */

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = process.env.MASTER_ENCRYPTION_KEY || 'vault-test-master-key-0123456789abcdef';

const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { usePglitePool } = require('../testUtils/pglitePool');
const { makeSwaps } = require('../testUtils/swaps');
const win = require('../testUtils/cryptoTransitionWindow');

const { pg, close } = usePglitePool();
const messageCrypto = require('./agent/messageCrypto');
const vault = require('./piiVaultStore');
const migration = require('../migrations/pii-vault-search-key-2026-12');
const { encryptField, isEnvelope } = require('./lib/fieldEnvelope');
const log = require('../telemetry/log');

const DEK = crypto.createHash('sha256').update('vault-keys-test-dek').digest();
const KEYS = vault.vaultKeysFromDek(DEK);
/** @type {(userId: string) => Promise<Buffer|null>} */
let escrow = async () => DEK;
const { swap, restore } = makeSwaps();
before(async () => {
    swap(messageCrypto, '_escrowKey', async (/** @type {string} */ userId) => escrow(userId));
    await vault.initVaultTables();
});
after(async () => { restore(); win.reset(); await close(); });
beforeEach(async () => {
    escrow = async () => DEK;
    await win.open();
    await pg.query('DELETE FROM pii_vault_entries');
    await pg.query('DELETE FROM pii_vault_counters');
});

const all = async (/** @type {string} */ userId) => (await pg.query(
    'SELECT token, norm_key, value_enc FROM pii_vault_entries WHERE user_id = $1 ORDER BY token', [userId])).rows;

/** A row as an earlier version wrote it. */
async function oldRow(userId, token, value, { sealed = true, index = 'dek' } = {}) {
    const [plain, dekIndex] = vault.legacySearchKeys('person', value, KEYS);
    const valueEnc = sealed ? encryptField(value, { key: KEYS.value, aad: vault.vaultAad(userId, 'person'), encrypt: true }) : value;
    await pg.query(`INSERT INTO pii_vault_entries (id, user_id, category, token, norm_key, value_enc) VALUES ($1, $2, 'person', $3, $4, $5)`,
        [crypto.randomUUID(), userId, token, index === 'dek' ? dekIndex : plain, valueEnc]);
}

test('a write without the user\'s key stores nothing, and says so', async (t) => {
    t.mock.method(log, 'warn', () => {});
    escrow = async () => null;
    assert.deepEqual(await vault.recordTokens('u-nokey', { '[person_1]': 'Alice' }), { stored: 0, bumped: 0, refused: 1 });
    assert.deepEqual(await all('u-nokey'), []);
});

test('norm_key is the HMAC-SHA384 search key from the master-key chain', async () => {
    await vault.recordTokens('u-key', { '[person_1]': 'Alice' });
    const [row] = await all('u-key');
    assert.equal(row.norm_key.length, vault.SEARCH_KEY_LENGTH);
    assert.equal(row.norm_key, vault.searchKey('u-key', 'person', 'alice'));
    assert.ok(isEnvelope(row.value_enc));
});

test('an entry under an older index form is found in the window and counted', async () => {
    await oldRow('u-old', '[person_3]', 'Bob');
    const hits = await vault.lookupTokens('u-old', [{ category: 'person', value: 'Bob' }]);
    assert.deepEqual([...hits.values()], [{ token: '[person_3]', value: 'Bob' }]);
    assert.equal(await win.count('legacy_search_key'), 1);
    // A sighting finds it too, instead of storing the value a second time.
    assert.deepEqual(await vault.recordTokens('u-old', { '[person_9]': 'Bob' }), { stored: 0, bumped: 1 });
});

test('after the window an older index form is no longer read', async () => {
    await win.closed();
    await oldRow('u-closed', '[person_3]', 'Bob');
    assert.equal((await vault.lookupTokens('u-closed', [{ category: 'person', value: 'Bob' }])).size, 0);
});

test('the boot migration seals, re-indexes and merges, and a rerun changes nothing', async () => {
    await oldRow('u-mig', '[person_1]', 'Alice', { sealed: false, index: 'plain' });
    await oldRow('u-mig', '[person_2]', 'Carol', { sealed: true, index: 'dek' });
    // The same value twice, once per older form: one survives.
    await oldRow('u-mig', '[person_3]', 'Dave', { sealed: true, index: 'dek' });
    await oldRow('u-mig', '[person_4]', 'Dave', { sealed: false, index: 'plain' });

    const out = await migration.up();
    assert.deepEqual(out, { users: 1, sealed: 1, reindexed: 3, merged: 1, unreadable: 0, failedUsers: 0 });
    const rows = await all('u-mig');
    assert.deepEqual(rows.map((r) => r.token), ['[person_1]', '[person_2]', '[person_3]']);
    for (const r of rows) {
        assert.ok(isEnvelope(r.value_enc), `${r.token} is sealed`);
        assert.equal(r.norm_key.length, vault.SEARCH_KEY_LENGTH, `${r.token} has the search key`);
    }
    assert.ok(!JSON.stringify(rows).includes('Alice'));
    await win.closed();
    const hits = await vault.lookupTokens('u-mig', ['Alice', 'Carol', 'Dave'].map((value) => ({ category: 'person', value })));
    assert.deepEqual([...hits.values()].map((h) => h.value).sort(), ['Alice', 'Carol', 'Dave']);

    assert.deepEqual(await migration.up(), { users: 0, sealed: 0, reindexed: 0, merged: 0, unreadable: 0, failedUsers: 0 });
});

test('a user whose key cannot be had keeps their rows, and the entry fails for a retry', async (t) => {
    t.mock.method(log, 'warn', () => {});
    await oldRow('u-fail', '[person_1]', 'Erin', { sealed: false, index: 'plain' });
    escrow = async () => { throw new Error('escrow down'); };
    await assert.rejects(() => migration.up(), /could not be converted/);
    assert.equal((await all('u-fail'))[0].value_enc, 'Erin', 'left for the next run');
});

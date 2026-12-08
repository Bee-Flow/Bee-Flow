// @typecheck
/**
 * The `ai` config record keeps a reference per secret; the values are sealed
 * config rows of their own (stores/aiConfigSecrets.mts), against the real
 * configStore on a real Postgres (PGlite behind db.js's pool).
 *
 *   - a write moves an inline API key to its sealed row: the stored record
 *     holds no key, a reader still sees `apiKey`;
 *   - writing the record back unchanged writes no secret again; a changed key
 *     replaces its row; a removed provider takes its row along;
 *   - a reference to a vendor key row is read, never written;
 *   - mutateConfig keeps the references;
 *   - the boot migration seals a record that still holds keys inline.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/aiConfigSecrets.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = process.env.MASTER_ENCRYPTION_KEY || 'ai-config-secrets-test-master-0123456789';

const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const configStore = require('./configStore');
const migration = require('../migrations/ai-provider-keys-sealed-2026-12');

before(() => configStore.initDB());
after(close);
beforeEach(async () => {
    await pg.query(`DELETE FROM config WHERE key LIKE 'ai_secret:%' OR key = 'vendor_test_api_key'`);
    await configStore.deleteConfig('ai');
});

/** The raw stored text of a config row. @param {string} name */
const raw = async (name) => /** @type {any} */ ((await pg.query('SELECT value FROM config WHERE key = $1', [name])).rows[0])?.value ?? null;
const secretRows = async () => (await pg.query(`SELECT key, value, updated_at FROM config WHERE key LIKE 'ai_secret:%' ORDER BY key`)).rows;

test('a write moves an inline API key to its sealed row; a reader still sees apiKey', async () => {
    await configStore.setConfig('ai', {
        providers: [{ id: 'p1', type: 'openai', url: 'https://x', apiKey: 'sk-live-111' }],
        defaultProviderId: 'p1',
        lakeraApiKey: 'lk-222',
    });
    const stored = await raw('ai');
    assert.ok(!stored.includes('sk-live-111') && !stored.includes('lk-222'), 'no key in the record');
    const record = JSON.parse(stored);
    assert.equal(record.providers[0].apiKeyRef, 'ai_secret:provider:p1:apiKey');
    assert.equal(record.lakeraApiKeyRef, 'ai_secret:lakeraApiKey');
    for (const r of await secretRows()) {
        assert.equal(JSON.parse(r.value)._encrypted, 'config-v1', `${r.key} is sealed`);
    }
    const read = await configStore.getConfigFresh('ai');
    assert.equal(read.providers[0].apiKey, 'sk-live-111');
    assert.equal(read.lakeraApiKey, 'lk-222');
    assert.equal((await configStore.getConfig('ai')).providers[0].apiKey, 'sk-live-111');
});

test('written back unchanged nothing is resealed; a new key replaces its row; a removed provider takes its row', async () => {
    await configStore.setConfig('ai', { providers: [{ id: 'p1', apiKey: 'k1' }, { id: 'p2', apiKey: 'k2' }] });
    const before = await secretRows();
    await configStore.setConfig('ai', await configStore.getConfigFresh('ai'));
    assert.deepEqual(await secretRows(), before, 'an unchanged key is not written again');

    const changed = await configStore.getConfigFresh('ai');
    changed.providers[0].apiKey = 'k1-new';
    changed.providers = changed.providers.filter((/** @type {any} */ p) => p.id === 'p1');
    await configStore.setConfig('ai', changed);
    assert.deepEqual((await secretRows()).map((r) => r.key), ['ai_secret:provider:p1:apiKey']);
    assert.equal((await configStore.getConfigFresh('ai')).providers[0].apiKey, 'k1-new');
});

test('a reference to a vendor key row is read and never written', async () => {
    // Written straight into the table: setSecret also writes an audit row in the background, and
    // PGlite is one session, so that write would land inside the next test's transaction.
    await pg.query(`INSERT INTO config (key, value) VALUES ('vendor_test_api_key', $1)`, [configStore.encryptValue('vendor-key')]);
    await configStore.setConfig('ai', { providers: [{ id: 'claude-default', apiKeyRef: 'vendor_test_api_key', apiKey: 'vendor-key' }] });
    assert.deepEqual(await secretRows(), [], 'no copy of the vendor key');
    assert.equal(JSON.parse(await raw('ai')).providers[0].apiKeyRef, 'vendor_test_api_key');
    assert.equal((await configStore.getConfigFresh('ai')).providers[0].apiKey, 'vendor-key');
});

test('mutateConfig keeps the references and writes no key into the record', async () => {
    await configStore.setConfig('ai', { providers: [{ id: 'p1', apiKey: 'k1' }], piiDetectionEnabled: false });
    await configStore.mutateConfig('ai', (/** @type {any} */ cur) => ({ ...cur, piiDetectionEnabled: true }));
    const stored = await raw('ai');
    assert.ok(!stored.includes('"k1"'));
    const read = await configStore.getConfigFresh('ai');
    assert.equal(read.piiDetectionEnabled, true);
    assert.equal(read.providers[0].apiKey, 'k1');
});

test('the boot migration seals a record that still holds keys inline, and a rerun changes nothing', async () => {
    const inline = { providers: [{ id: 'p9', apiKey: 'old-inline', serviceAccountKey: '{"sa":1}' }], apiKey: 'top-inline' };
    await pg.query(`INSERT INTO config (key, value) VALUES ('ai', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(inline)]);
    assert.deepEqual(await migration.up(), { sealed: true });
    const stored = await raw('ai');
    assert.ok(!stored.includes('old-inline') && !stored.includes('top-inline') && !stored.includes('"sa"'));
    const read = await configStore.getConfigFresh('ai');
    assert.equal(read.providers[0].apiKey, 'old-inline');
    assert.equal(read.providers[0].serviceAccountKey, '{"sa":1}');
    assert.equal(read.apiKey, 'top-inline');
    assert.deepEqual(await migration.up(), { sealed: false });
});

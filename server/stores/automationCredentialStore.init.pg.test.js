'use strict';

/**
 * The automation credential store's schema init against a REAL Postgres
 * (@electric-sql/pglite behind db.js's pool, testUtils/pglitePool.js), on a
 * database that holds BOTH the old `routine_credentials` table and the new
 * `automation_credentials` one, each with its own indexes. That happens when an
 * image from before the 2026-10 rename runs after one from after it on the same
 * volume. The index renames used to run unguarded there, collided with the new
 * table's indexes and failed the init on every call, which also broke the
 * trigger bus's vault lookup (#279).
 */

delete process.env.REDIS_URL;
process.env.MASTER_ENCRYPTION_KEY = 'test-key-for-in-process-credential-store';
const { test, before, after } = require('node:test');
const assert = require('node:assert');

const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const store = require('./automationCredentialStore');

const TABLE = (name) => `
    CREATE TABLE ${name} (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id TEXT NOT NULL,
        org_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        access_token TEXT,
        refresh_token TEXT,
        expires_at TIMESTAMPTZ,
        scope TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        last_refresh_at TIMESTAMPTZ,
        last_error TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, provider)
    );
    CREATE INDEX idx_${name}_user ON ${name}(user_id);
    CREATE INDEX idx_${name}_status ON ${name}(status);
`;

before(async () => {
    await pg.exec(TABLE('routine_credentials') + TABLE('automation_credentials'));
});
after(close);

async function indexesOf(table) {
    const { rows } = await pg.query(`SELECT indexname FROM pg_indexes WHERE tablename = $1 AND indexname LIKE 'idx_%' ORDER BY indexname`, [table]);
    return rows.map((r) => r.indexname);
}

test('init succeeds when routine_credentials and automation_credentials both exist', async () => {
    await store.initDB();
    assert.deepStrictEqual(await indexesOf('automation_credentials'), ['idx_automation_credentials_status', 'idx_automation_credentials_user']);
    // The old table is left as it is: its rows (if any) are an operator's call.
    assert.deepStrictEqual(await indexesOf('routine_credentials'), ['idx_routine_credentials_status', 'idx_routine_credentials_user']);
});

test('the store reads on that database (the trigger bus path)', async () => {
    assert.strictEqual(await store.getCredential('nobody', 'microsoft'), null);
    assert.deepStrictEqual(await store.listProvidersForUser('nobody'), []);
});

test('Microsoft sign-in preserves explicit connections, including a concurrent connect, and never copies another org’s tokens', async () => {
    await pg.exec('CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT)');
    const login = { userId: 'user-a', orgId: 'org-a', provider: 'microsoft', accessToken: 'login', refreshToken: 'rt', scope: 'Mail.Read' };
    const grant = (org = login.orgId) => store.microsoftLoginGrant(login.userId, org);
    assert.deepEqual(await grant(), { version: '' });
    await store.upsertCredential(login, '');
    const { version } = await grant();
    assert.ok(version);
    await store.upsertCredential({ ...login, accessToken: 'new-login' }, version);
    assert.equal((await store.getCredential(login.userId, 'microsoft')).accessToken, 'new-login');
    const beforeConnect = await grant();
    await store.upsertCredential({ ...login, accessToken: 'mailbox', refreshToken: 'mailbox-rt', scope: 'Mail.Read.Shared Mail.Send.Shared' });
    await assert.rejects(store.upsertCredential(login, beforeConnect.version), /changed during sign-in/);
    await assert.rejects(store.upsertCredential(login, ''), /changed during sign-in/);
    assert.deepEqual((await grant()).connector, { access_token: 'mailbox', refresh_token: 'mailbox-rt', scope: 'Mail.Read.Shared Mail.Send.Shared' });
    assert.deepEqual(await grant('org-b'), {});
    assert.equal(await store.getCredential(login.userId, 'microsoft', 'org-b'), null);
    await pg.query('INSERT INTO config (key, value) VALUES ($1, $2)', ['microsoft365_email_user_user-a', '']);
    await store.upsertCredential({ ...login, accessToken: 'limited-connector' });
    assert.equal((await grant()).connector.access_token, 'limited-connector');
    await store.markRevoked('user-a', 'microsoft');
    assert.deepEqual(await grant(), {});
    // A previous connection's metadata may survive a generic credential deletion.
    await store.deleteCredential(login.userId, 'microsoft');
    await store.upsertCredential({ ...login, microsoftSource: 'login:secondary' }, '');
    assert.ok((await grant()).version);
    await store.upsertCredential({ ...login, accessToken: 'rotated' });
    assert.equal((await store.getCredential(login.userId, 'microsoft')).microsoftSource, 'login:secondary');
    await store.upsertCredential({ ...login, microsoftSource: 'connector', accessToken: 'explicit' });
    await pg.exec('DELETE FROM config');
    assert.equal((await grant()).connector.access_token, 'explicit');
});

test('a late refresh cannot overwrite, invalidate or recreate a replaced Microsoft connection', async () => {
    const row = { userId: 'race', provider: 'microsoft', orgId: 'org', accessToken: 'login', refreshToken: 'rt', microsoftSource: 'login:default' };
    const previous = await store.upsertCredential(row);
    const rotated = await store.upsertCredential({ ...row, accessToken: 'rotated' }, previous);
    const latest = await store.upsertCredential({ ...row, accessToken: 'mailbox', microsoftSource: 'connector' });
    await assert.rejects(store.upsertCredential(row, rotated), /changed/);
    assert.equal(await store.markNeedsReauth('race', 'microsoft', 'late failure', rotated), false);
    const cred = await store.getCredential('race', 'microsoft');
    assert.equal(cred.version, latest);
    assert.equal(cred.accessToken, 'mailbox');
    assert.equal(cred.status, 'active');
    await store.deleteCredential('race', 'microsoft');
    await assert.rejects(store.upsertCredential(row, latest), /changed/);
    assert.equal(await store.getCredential('race', 'microsoft'), null);
});

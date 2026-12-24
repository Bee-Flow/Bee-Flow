// @typecheck
/**
 * Automation Credential Store — long-lived OAuth tokens for unattended automations.
 *
 * Sits alongside the short-lived `user_sessions` row that backs the interactive
 * web session. The session row holds the tokens sealed under a key bound to
 * that session's id (auth/sessionSeal.js) and only exists while the user is
 * "recently logged in"; this store keeps an encrypted, refresh-capable copy
 * that the automation runner can decrypt at any time, even when the user is
 * offline.
 *
 * Encryption: AES-256-GCM with a per-org key derived from
 * `MASTER_ENCRYPTION_KEY` via HKDF-SHA256. A leaked org key only affects that
 * org's vault; rotating one org doesn't touch the others.
 */

const { run, getOne, getAll, exec } = require('../db');
const { makeStoreInit } = require('./lib/storeInit');

// ── Per-org key derivation — shared with integrationConnectionStore ──
// The envelope/key scheme lives in orgVault so automation_credentials and
// integration_connections ciphertext are interchangeable (same `routine-vault-v1`
// envelope, same per-org key). These thin aliases preserve the original names
// + `_internals` export below.
const orgVault = require('./orgVault');
const _orgVaultKey = orgVault.orgVaultKey;
const _encrypt = orgVault.encrypt;
const _decrypt = orgVault.decrypt;

// ── Schema ──────────────────────────────────────────────────────────
const initDB = makeStoreInit('AutomationCredentialStore', _initDB);

async function _initDB() {
    // This table was `routine_credentials` (with idx_routine_credentials_*)
    // until the feature took its product name, Automations (2026-10). Renamed
    // in place, once, so the stored (encrypted) rows stay where they are. The
    // index renames belong to that table rename: when both tables exist (an
    // image from before the rename ran after one from after it, on the same
    // volume) the old indexes stay on the old table, and renaming them would
    // collide with automation_credentials' own and fail this init forever (#279).
    await exec(`
        DO $$ BEGIN
            IF to_regclass('routine_credentials') IS NOT NULL AND to_regclass('automation_credentials') IS NULL THEN
                ALTER TABLE routine_credentials RENAME TO automation_credentials;
                ALTER INDEX IF EXISTS idx_routine_credentials_user RENAME TO idx_automation_credentials_user;
                ALTER INDEX IF EXISTS idx_routine_credentials_status RENAME TO idx_automation_credentials_status;
            END IF;
        END $$;
    `);
    await exec(`
        CREATE TABLE IF NOT EXISTS automation_credentials (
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
        ALTER TABLE automation_credentials ADD COLUMN IF NOT EXISTS microsoft_source TEXT;
        CREATE INDEX IF NOT EXISTS idx_automation_credentials_user ON automation_credentials(user_id);
        CREATE INDEX IF NOT EXISTS idx_automation_credentials_status ON automation_credentials(status);
    `);
}
// ── CRUD ────────────────────────────────────────────────────────────

/**
 * Insert or update the credentials for (userId, provider). orgId is required
 * because it scopes the encryption key — moving a user between orgs requires
 * a re-OAuth.
 * @param {{userId: string, orgId: string|null, provider: string, microsoftSource?: string, accessToken?: string|null, refreshToken?: string|null, expiresAt?: Date|number|string|null, scope?: string|null}} credential
 * @param {string} [expectedVersion] Compare before replacing a grant. Empty means insert only.
 */
async function upsertCredential({ userId, orgId, provider, accessToken, refreshToken, expiresAt, scope, microsoftSource }, expectedVersion) {
    if (!userId || !orgId || !provider) {
        throw new Error('upsertCredential requires userId, orgId, provider');
    }
    await initDB();
    const encAccess = accessToken ? _encrypt(accessToken, orgId) : null;
    const encRefresh = refreshToken ? _encrypt(refreshToken, orgId) : null;
    const expiresAtIso = expiresAt
        ? (expiresAt instanceof Date ? expiresAt.toISOString() : new Date(expiresAt).toISOString())
        : null;

    // Preserve existing refresh_token if the caller didn't pass a new one
    // (Google rotates refresh tokens rarely; Microsoft does on each refresh).
    // A delayed sign-in or refresh cannot replace a new grant or recreate a
    // disconnected one. Lock the observed version before attempting the write.
    const result = await run(`
        INSERT INTO automation_credentials
            (user_id, org_id, provider, access_token, refresh_token, expires_at, scope, status, last_refresh_at, last_error, updated_at, microsoft_source)
        SELECT $1, $2, $3, $4, $5, $6, $7, 'active', NOW(), NULL, NOW(), $9
        WHERE NULLIF($8::text, '') IS NULL OR EXISTS (
            SELECT 1 FROM automation_credentials WHERE user_id = $1 AND org_id = $2
                AND provider = $3 AND updated_at::text = $8 FOR UPDATE
        )
        ON CONFLICT (user_id, provider) DO UPDATE SET
            org_id = EXCLUDED.org_id,
            microsoft_source = COALESCE(EXCLUDED.microsoft_source, automation_credentials.microsoft_source),
            access_token = EXCLUDED.access_token,
            refresh_token = COALESCE(EXCLUDED.refresh_token, automation_credentials.refresh_token),
            expires_at = EXCLUDED.expires_at,
            scope = COALESCE(EXCLUDED.scope, automation_credentials.scope),
            status = 'active',
            last_refresh_at = NOW(),
            last_error = NULL,
            updated_at = NOW()
        WHERE $8::text IS NULL OR (automation_credentials.org_id = EXCLUDED.org_id
            AND automation_credentials.updated_at::text = $8)
        RETURNING updated_at::text AS version
    `, [userId, orgId, provider, encAccess, encRefresh, expiresAtIso, scope || null, expectedVersion ?? null, microsoftSource ?? null]);
    if (expectedVersion !== undefined && !result.rowCount) throw new Error('Credential changed during sign-in or refresh');
    return result.rows[0]?.version;
}

// New writes record the issuing registration with the tokens. Only pre-upgrade
// rows need the connector's email marker or its additional Graph permissions.
async function microsoftSource(row) {
    if (row.microsoft_source) return row.microsoft_source;
    if (/\b(?:Mail\.(?:Read|Send)\.Shared|Mail\.ReadWrite|Sites\.(?:Read|ReadWrite)\.All)\b/i.test(row.scope || '')) return 'connector';
    const marker = await getOne('SELECT 1 FROM config WHERE key = $1', [`microsoft365_email_user_${row.user_id}`]);
    return marker ? 'connector' : null;
}

async function microsoftLoginGrant(userId, orgId) {
    await initDB();
    const row = await getOne(`SELECT user_id, org_id, access_token, refresh_token, scope, status, microsoft_source, updated_at::text AS version
        FROM automation_credentials WHERE user_id = $1 AND provider = 'microsoft'`, [userId]);
    if (!row) return { version: '' };
    if (row.org_id !== orgId) return {};
    if (await microsoftSource(row) !== 'connector') return { version: row.version };
    if (row.status !== 'active' || !row.access_token) return {};
    const access = _decrypt(row.access_token, orgId);
    if (!access) return {};
    return { connector: {
        access_token: access,
        refresh_token: row.refresh_token ? _decrypt(row.refresh_token, orgId) || undefined : undefined,
        scope: row.scope || undefined,
    } };
}

async function getCredential(userId, provider, expectedOrgId = null) {
    await initDB();
    const row = await getOne(
        `SELECT user_id, org_id, provider, access_token, refresh_token, expires_at, scope, status, last_error, microsoft_source, updated_at::text AS version
         FROM automation_credentials WHERE user_id = $1 AND provider = $2`,
        [userId, provider]
    );
    if (!row || (expectedOrgId && row.org_id !== expectedOrgId)) return null;
    return {
        ...(provider === 'microsoft' ? { microsoftSource: await microsoftSource(row), version: row.version } : {}),
        userId: row.user_id,
        orgId: row.org_id,
        provider: row.provider,
        accessToken: row.access_token ? _decrypt(row.access_token, row.org_id) : null,
        refreshToken: row.refresh_token ? _decrypt(row.refresh_token, row.org_id) : null,
        expiresAt: row.expires_at ? new Date(row.expires_at).getTime() : null,
        scope: row.scope || null,
        status: row.status,
        lastError: row.last_error || null,
    };
}

async function markNeedsReauth(userId, provider, reason, expectedVersion = undefined) {
    await initDB();
    const result = await run(
        `UPDATE automation_credentials
         SET status = 'needs_reauth', last_error = $3, updated_at = NOW()
         WHERE user_id = $1 AND provider = $2 AND ($4::text IS NULL OR updated_at::text = $4)`,
        [userId, provider, String(reason || '').slice(0, 500), expectedVersion ?? null]
    );
    return result.rowCount > 0;
}

async function markRevoked(userId, provider) {
    await initDB();
    await run(
        `UPDATE automation_credentials SET status = 'revoked', updated_at = NOW()
         WHERE user_id = $1 AND provider = $2`,
        [userId, provider]
    );
}

async function deleteCredential(userId, provider) {
    await initDB();
    const { rowCount } = await run(
        `DELETE FROM automation_credentials WHERE user_id = $1 AND provider = $2`,
        [userId, provider]
    );
    return rowCount > 0;
}

async function listProvidersForUser(userId) {
    await initDB();
    const rows = await getAll(
        `SELECT provider, status FROM automation_credentials WHERE user_id = $1`,
        [userId]
    );
    return rows.map(r => ({ provider: r.provider, status: r.status }));
}

module.exports = {
    upsertCredential,
    microsoftLoginGrant,
    getCredential,
    markNeedsReauth,
    markRevoked,
    deleteCredential,
    listProvidersForUser,
    // Exported for tests / debugging. Do not call from app code.
    _internals: { _encrypt, _decrypt, _orgVaultKey },
    // Awaitbare init-ingang voor migrateDb (memoised — zelfde promise als de load-time init).
    initDB,
};

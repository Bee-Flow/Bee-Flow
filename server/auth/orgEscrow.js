// @typecheck
/**
 * Org key escrow — the "managed" encryption tier.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 *
 * In the zero-knowledge tier a user's DEK is wrapped only by a secret the
 * server never sees. That is the strongest posture, and it has two costs the
 * product cannot actually pay everywhere:
 *
 *   1. A password reset without the old password cannot keep the user's data:
 *      an admin reset drops the password-wrapped DEK, and the e-mailed reset
 *      (auth/login/passwordResetKey.mts) can only re-wrap a DEK the server can
 *      open, which on zk it cannot.
 *   2. Background work has no user present. Automations, scheduled agents and
 *      compaction run at 3am with no session, so they either scrape a stored
 *      session for a key or silently write plaintext.
 *
 * The managed tier fixes both by wrapping each user's DEK a second time under
 * a per-org root key (ORK) that the server can reach.
 *
 * ── Key hierarchy ───────────────────────────────────────────────────────────
 *
 *   MASTER_ENCRYPTION_KEY          env / K8s secret — never in the database
 *      │ HMAC-SHA256 (orgVault.orgVaultKey)
 *      ▼
 *   Org vault KEK  ──wraps──►  Org Root Key (random 32B, per org)
 *                                stored in organizations.org_root_key
 *      │ AES-256-GCM, AAD "dek-org:{orgId}:{userId}"
 *      ▼
 *   User DEK (random 32B)  ──►  stored in users."orgWrappedDEK"
 *
 * The ORK is random and wrapped rather than derived directly from the master.
 * orgVault derives its key straight from MASTER_ENCRYPTION_KEY, which means
 * rotating the master forces re-encrypting every row that used it. Here a
 * master rotation only has to rewrap ONE row per org, and an org can later
 * bring its own key (KMS/BYOK) by swapping the wrapping step alone.
 *
 * ── What this protects against, stated honestly ─────────────────────────────
 *
 * A stolen database, backup, disk or read replica yields nothing: the master
 * key lives in the orchestrator's secret store, not in Postgres. It does NOT
 * protect against the operator of the server, who has the master key in their
 * environment. This tier is not zero-knowledge and must never be described as
 * such.
 *
 * IMPORTANT for rotation: `scripts/rotate-master-key.js` keeps an inventory of
 * every envelope derived from MASTER_ENCRYPTION_KEY. organizations.org_root_key
 * belongs in it — omitting an envelope from that inventory is a silent
 * data-loss event, as the script's own header warns.
 */

const crypto = require('crypto');

const orgVault = require('../stores/orgVault');
const { wrapDEK, unwrapDEK, secureClear } = require('./encryption');
const { resolveOrgId } = require('../stores/integrationConnectionStore');

const DEK_LENGTH = 32;

/**
 * AAD binding a wrapped DEK to one (org, user) pair — blocks cross-tenant replay.
 * @param {string} userId
 */
function dekAad(orgId, userId) {
    return `dek-org:${orgId}:${userId}`;
}

// ── ORK cache ───────────────────────────────────────────────────────────────
// Bounded and expiring. auth/connectorJwt.js caches derived keys forever in an
// unbounded Map ("we cache forever"); that is a leak and long-lived key
// material in heap, and it is not a pattern to copy.
const _orkCache = new Map(); // orgId -> { at, key: Buffer }
const ORK_TTL_MS = 5 * 60_000;
const ORK_CACHE_MAX = 200;

// The cache owns its buffers (an entry is a copy, a hit hands out a copy): a
// caller holds its key across awaits, and an expired or evicted entry is zeroed.
function _cacheGet(orgId) {
    const hit = _orkCache.get(orgId);
    if (!hit) return null;
    if (Date.now() - hit.at > ORK_TTL_MS) {
        _orkCache.delete(orgId);
        secureClear(hit.key);
        return null;
    }
    return Buffer.from(hit.key);
}

/** @param {NonSharedBuffer | Buffer<ArrayBuffer>} key */
function _cacheSet(orgId, key) {
    if (_orkCache.size >= ORK_CACHE_MAX) {
        const oldest = _orkCache.keys().next().value;
        if (oldest !== undefined) {
            const ev = _orkCache.get(oldest);
            _orkCache.delete(oldest);
            if (ev) secureClear(ev.key);
        }
    }
    _orkCache.set(orgId, { at: Date.now(), key: Buffer.from(key) });
}

/**
 * Drop cached org root keys. Call after rotation.
 * @param {string} [orgId] omit to clear every org
 */
function invalidateOrgKeyCache(orgId) {
    if (orgId === undefined) {
        for (const [, v] of _orkCache) secureClear(v.key);
        _orkCache.clear();
        return;
    }
    const id = resolveOrgId(orgId);
    const hit = _orkCache.get(id);
    if (hit) secureClear(hit.key);
    _orkCache.delete(id);
}

/**
 * Load the org root key, creating and persisting one on first use.
 *
 * Org-less users (self-hosted single tenant, the built-in `admin`) funnel
 * through the SAME `resolveOrgId` sentinel the connection store uses. A
 * divergent sentinel would derive a different key for every org-less row —
 * stores/keyRotationEnvelopes.test.js exists precisely to pin that down.
 *
 * @param {string|null} rawOrgId
 * @returns {Promise<Buffer>} 32-byte root key, the caller's own copy
 */
async function getOrgRootKey(rawOrgId) {
    const orgId = resolveOrgId(rawOrgId);
    const cached = _cacheGet(orgId);
    if (cached) return cached;

    const { getOne, run } = require('../db');

    const row = await getOne('SELECT "org_root_key" FROM organizations WHERE id = $1', [orgId]);

    if (row && row.org_root_key) {
        const raw = orgVault.decrypt(row.org_root_key, orgId);
        if (!raw) {
            // The envelope exists but will not open. Generating a replacement
            // here would orphan every DEK already wrapped under the real key,
            // so refuse loudly instead. Usual cause: MASTER_ENCRYPTION_KEY was
            // rotated without running scripts/rotate-master-key.js.
            throw new Error(
                `[OrgEscrow] org_root_key for ${orgId} could not be decrypted. ` +
                'Refusing to mint a replacement — that would strand every wrapped DEK in this org. ' +
                'Check MASTER_ENCRYPTION_KEY and scripts/rotate-master-key.js.'
            );
        }
        const key = Buffer.from(raw, 'base64');
        _cacheSet(orgId, key);
        return key;
    }

    // First use for this org — mint one.
    const key = crypto.randomBytes(32);
    const sealed = orgVault.encrypt(key.toString('base64'), orgId);

    // Only write where none exists, so two concurrent requests cannot clobber
    // each other's key. If we lose the race we re-read the winner's value.
    const res = await run(
        `UPDATE organizations SET "org_root_key" = $1, "org_key_version" = COALESCE("org_key_version", 1)
         WHERE id = $2 AND "org_root_key" IS NULL`,
        [sealed, orgId]
    );
    const wrote = res?.rowCount ?? /** @type {typeof res & { changes?: number }} */ (res)?.changes ?? 0;
    if (wrote) {
        _cacheSet(orgId, key);
        return key;
    }

    // Lost a race against a concurrent writer? Re-read and use the winner.
    const again = await getOne('SELECT "org_root_key" FROM organizations WHERE id = $1', [orgId]);
    if (again && again.org_root_key) {
        secureClear(key);
        const raw = orgVault.decrypt(again.org_root_key, orgId);
        if (!raw) throw new Error(`[OrgEscrow] org_root_key for ${orgId} could not be decrypted after a concurrent write.`);
        const winner = Buffer.from(raw, 'base64');
        _cacheSet(orgId, winner);
        return winner;
    }

    // No organizations row at all. This is the normal case for a self-hosted
    // single-tenant install, where users carry an empty organizationId and
    // everything funnels through the DEFAULT_ORG_SENTINEL.
    //
    // Holding the key only in memory here would be a data-loss bug: the
    // process would mint a DIFFERENT root key on every restart and every
    // previously escrowed DEK would stop opening. Persist it in configStore
    // instead — durable, already master-key encrypted under the `config-v1`
    // envelope that scripts/rotate-master-key.js knows about, and its
    // set-if-absent is atomic so concurrent boots converge on one winner.
    secureClear(key);
    return await _rootKeyFromConfigStore(orgId);
}

const CONFIG_KEY_PREFIX = 'encryption.org_root_key.';

/**
 * Does a `config` row exist for this key, whatever its contents?
 *
 * Only meaningful AFTER setSecretIfAbsent has already failed to hand back a
 * readable value: at that point a row that is still there says "the stored key
 * cannot be decrypted", and no row says "the write did not stick". Used on its
 * own, before the set-if-absent, this probe cannot tell an undecryptable row
 * from a peer's INSERT that landed a moment ago — see _rootKeyFromConfigStore.
 * @param {string} configKey
 */
async function _configRowExists(configKey) {
    const { getOne } = require('../db');
    const row = await getOne('SELECT 1 AS present FROM config WHERE key = $1', [configKey]);
    return !!row;
}

/**
 * Decode a stored base64 root key, validate its length, cache and return it.
 * @param {import('buffer').WithImplicitCoercion<string>} b64
 */
function _adoptStoredRootKey(orgId, b64) {
    const buf = Buffer.from(b64, 'base64');
    if (buf.length !== 32) {
        throw new Error(`[OrgEscrow] Stored root key for '${orgId}' is malformed (${buf.length} bytes). Refusing to replace it.`);
    }
    _cacheSet(orgId, buf);
    return buf;
}

async function _rootKeyFromConfigStore(orgId) {
    const configStore = require('../stores/configStore');
    const configKey = `${CONFIG_KEY_PREFIX}${orgId}`;

    const existing = await configStore.getSecret(configKey);
    if (existing) return _adoptStoredRootKey(orgId, existing);

    // A null from getSecret() conflates THREE states, not two: no row yet; a
    // row whose value will not decrypt; and a stale `null` — getSecret caches
    // misses for CACHE_TTL_MS (60s), and on a cold single-tenant install a
    // concurrent first-use may have committed its INSERT since we looked.
    //
    // setSecretIfAbsent separates them without ever putting the stored value at
    // risk: `INSERT … ON CONFLICT DO NOTHING` cannot overwrite an existing row,
    // and its read-back invalidates the local cache first, so whatever comes
    // back is the authoritative winner — ours if we minted it, the other boot's
    // if it beat us to it. Probing the row BEFORE this call would lose that
    // convergence: a benign race and a stale cached null both look exactly like
    // an undecryptable row and would throw.
    const fresh = crypto.randomBytes(32).toString('base64');
    const winner = await configStore.setSecretIfAbsent(configKey, fresh);
    if (winner) return _adoptStoredRootKey(orgId, winner);

    // Nothing readable came back, so the row — if any — is genuinely broken.
    // Falling back to `fresh` here (what the original code did) adopts a root
    // key that exists only in this process's heap: every DEK and project key
    // wrapped under it during that boot becomes unrecoverable at the next
    // restart, silently, with a different key each time. Refuse instead,
    // exactly as the organizations-row path does at the top of getOrgRootKey.
    // The row probe now only picks which of the two fatal messages to print.
    if (await _configRowExists(configKey)) {
        throw new Error(
            `[OrgEscrow] org_root_key for '${orgId}' is stored in config but could not be decrypted. ` +
            'Refusing to mint a replacement — that would strand every wrapped DEK in this install. ' +
            'Check MASTER_ENCRYPTION_KEY and scripts/rotate-master-key.js.'
        );
    }
    throw new Error(
        `[OrgEscrow] Failed to persist a root key for '${orgId}' — the value could not be read back. ` +
        'Refusing to continue with an in-memory-only key: anything escrowed under it would be lost on restart.'
    );
}

/**
 * Wrap a user's DEK under their org's root key.
 * @returns {Promise<string>} JSON envelope, storable in users."orgWrappedDEK"
 * @param {Buffer<ArrayBufferLike>} dek
 * @param {string} userId
 */
async function wrapUserDek(dek, rawOrgId, userId) {
    const orgId = resolveOrgId(rawOrgId);
    const ork = await getOrgRootKey(orgId);
    return JSON.stringify(wrapDEK(dek, ork, dekAad(orgId, userId)));
}

/**
 * Unwrap a user's escrowed DEK.
 * @returns {Promise<Buffer|null>} the DEK, or null if it cannot be opened
 * @param {string} stored
 * @param {string} userId
 */
async function unwrapUserDek(stored, rawOrgId, userId) {
    if (!stored) return null;
    const orgId = resolveOrgId(rawOrgId);
    let envelope;
    try {
        envelope = typeof stored === 'string' ? JSON.parse(stored) : stored;
    } catch (_) {
        return null;
    }
    const ork = await getOrgRootKey(orgId);
    return unwrapDEK(envelope, ork, dekAad(orgId, userId));
}

/**
 * The escrow entry point: get this user's DEK, minting and persisting one on
 * first use. No user secret required — that is the point of the tier, and what
 * lets an admin reset a password, and a 3am automation read the same data,
 * without anyone losing anything.
 *
 * @param {string} userId
 * @param {string|null} [orgIdHint] avoids a user lookup when the caller knows it
 * @param {{ seedDek?: string | Buffer | null }} [opts] seedDek: the session key a first escrow adopts
 * @returns {Promise<Buffer|null>} DEK, or null if the user does not exist
 */
async function getOrCreateUserDek(userId, orgIdHint = undefined, { seedDek = null } = {}) {
    if (!userId) return null;
    const userStore = require('../stores/userStore');
    const user = await userStore.getUser(userId);
    if (!user) return null;

    const orgId = resolveOrgId(orgIdHint !== undefined ? orgIdHint : user.organizationId);

    if (user.orgWrappedDEK) {
        const dek = await unwrapUserDek(user.orgWrappedDEK, orgId, userId);
        if (dek) return dek;
        // Present but unopenable. Minting a fresh DEK would silently orphan
        // every row already encrypted under the old one, so surface it.
        throw new Error(
            `[OrgEscrow] orgWrappedDEK for user ${userId} could not be opened. ` +
            'Refusing to mint a replacement — existing encrypted rows would become unreadable.'
        );
    }

    // First escrow for this user. Prefer ADOPTING their login-derived DEK over
    // minting a random one.
    //
    // Always minting fresh would quietly give every user two unrelated keys:
    // content written while they are logged in goes under the login DEK
    // (resolveCrypto prefers the session key), while every keyless caller reads
    // under this one. The reads would then throw FieldDecryptError and the tier
    // would deliver neither of the two things it exists for. resolveCrypto
    // treats the escrow as authoritative on `managed`, so seeding it with the
    // key their existing rows were actually written under keeps that content
    // readable.
    const dek = _seedBuffer(seedDek) || crypto.randomBytes(DEK_LENGTH);
    const sealed = await wrapUserDek(dek, orgId, userId);

    // Set-if-absent, mirroring getOrgRootKey. Two concurrent requests can both
    // observe a null escrow — and if one carries a session DEK and the other
    // does not, a plain UPDATE would let the random key overwrite the adopted
    // one and strand everything written in between.
    const { run } = require('../db');
    const res = await run(
        'UPDATE users SET "orgWrappedDEK" = $1 WHERE id = $2 AND "orgWrappedDEK" IS NULL',
        [sealed, userId]
    );
    if ((res?.rowCount ?? /** @type {typeof res & { changes?: number }} */ (res)?.changes ?? 0) > 0) return dek;

    // Lost the race — use the winner's key, never our own.
    secureClear(dek);
    const winner = await userStore.getUser(userId);
    const winnerDek = await unwrapUserDek(winner?.orgWrappedDEK, orgId, userId);
    if (!winnerDek) {
        throw new Error(
            `[OrgEscrow] orgWrappedDEK for user ${userId} could not be opened after a concurrent write.`
        );
    }
    return winnerDek;
}

/** Accept a session DEK as base64 or Buffer; reject anything not 32 bytes. */
function _seedBuffer(seedDek) {
    if (!seedDek) return null;
    try {
        const buf = Buffer.isBuffer(seedDek) ? seedDek : Buffer.from(String(seedDek), 'base64');
        return buf.length === DEK_LENGTH ? buf : null;
    } catch (_) {
        return null;
    }
}

/**
 * Rotate an org's root key: mint a new ORK and, in ONE transaction, rewrap
 * everything it wraps: every member's escrowed DEK, the org's transcript DEK
 * and every scope key the org holds in escrow (security/scopeEscrow.mts). The
 * wrapped keys are unchanged, so no content is re-encrypted; anything that
 * cannot be rewrapped aborts the rotation and nothing is changed.
 *
 * Project content survives: every project's key is stored and wrapped
 * (security/scopeKeys.mts). A project that has no stored key yet gets one
 * first, from the ORK that is about to go, so content it sealed under the
 * derived key stays readable. The knowledge-base query log is still sealed
 * under a derived key, so `assertNoRootDerivedContent` refuses while it holds
 * sealed rows. An install whose root key sits in the config store (no
 * organisations row) is refused, not half rotated.
 *
 * @returns {Promise<{ rotated: number, skipped: number, scopeKeys: number }>}
 */
async function rotateOrgRootKey(rawOrgId) {
    const orgId = resolveOrgId(rawOrgId);
    const transcriptEscrow = require('./transcriptEscrow');
    const projectEscrow = require('./projectEscrow');
    const scopeKeyStore = require('../stores/scopeKeyStore.mts');

    await projectEscrow.assertNoRootDerivedContent(orgId);
    await scopeKeyStore.initDB(); // outside the transaction: a missing table inside it would abort it
    // Under the old ORK: a project that never got its stored key gets the derived one now, or never.
    const stored = await require('../security/scopeKeys.mts').scopeKeys().migrateDerivedProjectKeys();
    if (stored.failed > 0) throw new Error(`[OrgEscrow] Aborting rotation for ${orgId}: ${stored.failed} project key(s) could not be stored first.`);
    const newOrk = crypto.randomBytes(32);
    try {
        return await require('../db').withTransaction(async (client) => {
            /** @param {string} sql @param {unknown[]} [params] */
            const one = async (sql, params) => (await client.query(sql, params)).rows[0] || null;
            const row = await one('SELECT "org_root_key" FROM organizations WHERE id = $1 FOR UPDATE', [orgId]);
            const raw = row?.org_root_key ? orgVault.decrypt(row.org_root_key, orgId) : null;
            if (!raw) throw new Error(`[OrgEscrow] Aborting rotation for ${orgId}: its root key is not on its organisation row, or does not open.`);
            const oldOrk = Buffer.from(raw, 'base64');

            // Every member DEK, a group-only member's included (./orgRootMembers.mts).
            const { rewrapped, skipped } = await require('./orgRootMembers.mts').rewrapMemberDeks(
                client, orgId, oldOrk, newOrk, { unwrapDEK, wrapDEK, dekAad, secureClear });
            if (skipped) {
                // Swapping the ORK anyway would lock those members out of their own content.
                throw new Error(
                    `[OrgEscrow] Aborting rotation for ${orgId}: ${skipped} member DEK(s) could not be rewrapped. ` +
                    'Rotating anyway would strand their encrypted data.'
                );
            }
            // Throws when the transcript DEK exists and will not open: rotating
            // past it would strand every transcription in the organisation.
            const transcriptDek = await transcriptEscrow.rewrapForRotation(orgId, oldOrk, newOrk, { getOne: one });

            await client.query(
                `UPDATE organizations SET "org_root_key" = $1, "org_key_version" = COALESCE("org_key_version", 1) + 1 WHERE id = $2`,
                [orgVault.encrypt(newOrk.toString('base64'), orgId), orgId]
            );
            for (const [id, sealed] of rewrapped) await client.query('UPDATE users SET "orgWrappedDEK" = $1 WHERE id = $2', [sealed, id]);
            if (transcriptDek) await client.query(`UPDATE organizations SET "${transcriptEscrow.DEK_COLUMN}" = $1 WHERE id = $2`, [transcriptDek, orgId]);
            const scopeKeys = await require('../security/scopeEscrow.mts').rewrapEscrowOfOrg(
                scopeKeyStore.scopeKeyOps((sql, params) => client.query(sql, params)),
                { orgId, oldRootKey: oldOrk, newRootKey: newOrk }
            );
            secureClear(oldOrk);
            return { rotated: rewrapped.length, skipped: 0, scopeKeys };
        });
    } finally {
        secureClear(newOrk);
        // Whatever is cached was unwrapped under the old ORK.
        invalidateOrgKeyCache(orgId);
        transcriptEscrow.invalidateTranscriptKeyCache(orgId);
        projectEscrow.invalidateProjectKeyCache(orgId);
    }
}

module.exports = {
    ORG_ROOT_KEY_CONFIG_PREFIX: CONFIG_KEY_PREFIX,
    dekAad,
    getOrgRootKey,
    wrapUserDek,
    unwrapUserDek,
    getOrCreateUserDek,
    rotateOrgRootKey,
    invalidateOrgKeyCache,
};

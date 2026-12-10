// @typecheck strict
/**
 * Project key derivation — the key a SHARED project conversation is encrypted
 * under.
 *
 * ── Why a project needs its own key ─────────────────────────────────────────
 *
 * Every message key in this codebase is per-USER. On `managed` it is the
 * escrowed DEK bound to (org, user); on `zk` it is the session DEK derived from
 * that user's password. Both are, by construction, unreadable by anyone else.
 * That is correct for a private conversation and fatal for a shared one: member
 * B cannot open member A's thread, and the write path would re-encrypt the whole
 * conversation under B's key the first time B replied.
 *
 * So a shared thread is keyed to the PROJECT, derived from the org root key:
 *
 *   MASTER_ENCRYPTION_KEY  →  org vault KEK  →  Org Root Key (per org)
 *                                                    │ HKDF-SHA256
 *                                                    ▼
 *                                              Project key (per org+project)
 *                                                    │ HKDF-SHA256 (existing
 *                                                    ▼  conversationKey)
 *                                              Per-conversation key
 *
 * Derived rather than stored: nothing new to add to the rotate-master-key
 * inventory, and no second envelope to keep in sync. The per-conversation HKDF
 * step is kept so a leaked conversation key still does not open the project.
 *
 * ── What this costs, stated plainly ─────────────────────────────────────────
 *
 * On the `zk` tier this is a REAL WEAKENING, and it is deliberate. A shared
 * project conversation is readable by the server operator, because the key
 * chains back to MASTER_ENCRYPTION_KEY in their environment. It is the same
 * trade already made for ZK_ESCROW_SURFACES (the Privacy Shield token map and
 * conversation meta) and for the same reason: the alternative is not a stronger
 * shared thread, it is no shared thread at all — no background job, no
 * automation, and no second member could ever read it.
 *
 * PRIVATE conversations are untouched. They keep the per-user session DEK and
 * remain genuinely zero-knowledge. The weakening applies only when a user
 * explicitly shares a conversation into a project, and the UI says so at the
 * moment they do it.
 *
 * ── Derived, then stored ────────────────────────────────────────────────────
 *
 * A key DERIVED from the ORK changes when the ORK rotates, which would destroy
 * every project's content. So a project's key is STORED (security/scopeKeys.mts):
 * for a project with older content its version 1 is the derived key, wrapped
 * under the ORK (security/projectScopeKeys.mts), and a rotation rewraps it like
 * every other wrapped key. Readers and writers
 * take `projectKeyRing`; the derivation is kept for that migration and for
 * legacy reads.
 */

const crypto = require('crypto');

const { resolveOrgId } = require('../stores/integrationConnectionStore');
const { secureClear } = require('./encryption');

/** Distinct from the message HKDF salt so the two hierarchies can never collide. */
const PROJECT_HKDF_SALT = Buffer.from('beeflow:project:hkdf-salt:v1');

// Bounded + expiring, mirroring the ORK cache in orgEscrow. Explicitly NOT the
// unbounded "cache forever" Map in auth/connectorJwt.js — that is a leak and
// long-lived key material on the heap.
const _projectKeyCache = new Map(); // `${orgId}|${projectId}` -> { at, key }
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX = 500;

/** @param {string} cacheKey */
function _cacheGet(cacheKey) {
    const hit = _projectKeyCache.get(cacheKey);
    if (!hit) return null;
    if (Date.now() - hit.at > CACHE_TTL_MS) {
        _projectKeyCache.delete(cacheKey);
        secureClear(hit.key);
        return null;
    }
    return hit.key;
}

/**
 * @param {string} cacheKey
 * @param {Buffer<ArrayBufferLike>} key
 */
function _cacheSet(cacheKey, key) {
    if (_projectKeyCache.size >= CACHE_MAX) {
        const oldest = _projectKeyCache.keys().next().value;
        if (oldest !== undefined) {
            const ev = _projectKeyCache.get(oldest);
            _projectKeyCache.delete(oldest);
            if (ev) secureClear(ev.key);
        }
    }
    _projectKeyCache.set(cacheKey, { at: Date.now(), key });
}

/**
 * Drop cached project keys. Call after an ORK rotation.
 * @param {string} [orgId] omit to clear every org
 */
function invalidateProjectKeyCache(orgId) {
    if (orgId === undefined) {
        for (const [, v] of _projectKeyCache) secureClear(v.key);
        _projectKeyCache.clear();
        return;
    }
    const id = resolveOrgId(orgId);
    for (const [k, v] of [..._projectKeyCache]) {
        if (k.startsWith(`${id}|`)) {
            secureClear(v.key);
            _projectKeyCache.delete(k);
        }
    }
}

/**
 * Pure derivation, exported for tests and for callers that already hold the ORK.
 *
 * The info string binds BOTH the org and the project, mirroring
 * `orgEscrow.dekAad(orgId, userId)`. Binding the project alone would let a
 * project id recycled in another tenant derive the same key.
 *
 * @param {Buffer} ork 32-byte org root key
 * @param {string} orgId already passed through resolveOrgId
 * @param {string} projectId
 * @returns {Buffer} 32-byte key
 */
function deriveProjectKey(ork, orgId, projectId) {
    if (!Buffer.isBuffer(ork) || ork.length !== 32) {
        throw new Error('[ProjectEscrow] org root key must be a 32-byte Buffer');
    }
    if (!projectId) throw new Error('[ProjectEscrow] projectId is required');
    return Buffer.from(crypto.hkdfSync(
        'sha256', ork, PROJECT_HKDF_SALT,
        `beeflow:project:v1:key:${orgId}:${projectId}`, 32
    ));
}

/**
 * The key DERIVED for `projectId` under the ORK of `rawOrgId`: what a project's
 * content was sealed under before keys were stored. Readers take
 * `projectKeyRing`; this is left for content sealed under an organisation that
 * is not the project's own (written before that rule), read as legacy.
 *
 * Every call returns the caller's OWN copy. The cache zeroes its Buffer when
 * the entry expires or is evicted (`secureClear`), and callers hold the key
 * across awaits (a mention lookup, a context read, a whole chat stream). A
 * shared reference would be zeroed under them, and whatever they sealed next
 * would be sealed under a key derived from 32 zero bytes: unreadable for the
 * members, readable for anyone who knows the ids.
 *
 * THROWS rather than returning null when the key cannot be produced. Callers
 * must not fall back to plaintext here: unlike a fresh write, a shared-thread
 * write rewrites an ALREADY-ENCRYPTED conversation, so a silent downgrade would
 * strip protection from existing data. That is what
 * conversationMessages._refuseSilentDowngrade exists to stop, and this throw
 * keeps the failure upstream of it where the error message is useful.
 *
 * @param {string} projectId
 * @param {string | null | undefined} rawOrgId project.organizationId — '' is normal here
 * @returns {Promise<Buffer>}
 */
async function getDerivedProjectKey(projectId, rawOrgId) {
    if (!projectId) throw new Error('[ProjectEscrow] projectId is required');
    // Same sentinel as orgEscrow / orgVault. projects.organization_id defaults
    // to '' rather than NULL, so without this an org-less install would derive
    // a different key per code path.
    const orgId = resolveOrgId(rawOrgId);
    const cacheKey = `${orgId}|${projectId}`;

    const cached = _cacheGet(cacheKey);
    if (cached) return Buffer.from(cached);

    const { getOrgRootKey } = require('./orgEscrow');
    const ork = await getOrgRootKey(orgId);
    const key = deriveProjectKey(ork, orgId, projectId);
    _cacheSet(cacheKey, key);
    return Buffer.from(key);
}

/**
 * Refuse an ORK rotation while content is still sealed under a key DERIVED
 * from the ORK rather than wrapped by it.
 *
 * Project content is not: every project has a STORED key
 * (security/scopeKeys.mts, `p:<id>:<version>`), the derived key of an older
 * project stored as its version 1 and wrapped under the ORK, which a rotation
 * rewraps (orgEscrow.rotateOrgRootKey). Shared conversations, team chats,
 * comments, co-edited documents and project memory therefore survive it.
 *
 * What is left is the sealed text of the knowledge-base query log, whose key
 * is still derived from the ORK.
 *
 * @param {string} orgId
 * @throws {Error} when the org has knowledge-base query log rows sealed under a derived key
 */
async function assertNoRootDerivedContent(orgId) {
    const { getOne } = require('../db');
    const id = resolveOrgId(orgId);
    const logTable = await getOne(`SELECT to_regclass('kb_query_log') IS NOT NULL AS present`);
    if (logTable?.present !== true) return;
    const sealed = await getOne(
        `SELECT COUNT(*)::int AS n FROM kb_query_log WHERE COALESCE(NULLIF(organization_id, ''), $2) = $1 AND query_enc LIKE '{"_bfenc"%'`,
        [id, resolveOrgId(null)]);
    if ((sealed?.n || 0) > 0) {
        throw new Error(
            `[ProjectEscrow] Refusing to rotate the org root key for ${id}: ` +
            `${sealed.n} knowledge-base query log row(s) are encrypted with keys DERIVED from it, ` +
            'and rotation would make their text permanently unreadable. Delete or let expire the query log ' +
            '(turn it off with "delete now" on each knowledge base) before rotating.'
        );
    }
}

/**
 * The key ring of a project (security/keyRing.mts): its stored key, the version
 * new content is sealed under, plus the older versions the asker can open.
 * Every reader and writer of project content takes this one.
 *
 * The organisation is the project's own (`projects.organization_id`, on the
 * stored key), never the asker's. The asker is the member of the current
 * request; background work has only escrow, and gets `scope_automations_off`
 * when the project does not allow it.
 *
 * @param {string} projectId
 * @param {{ session?: import('../security/scopeKeyCore.mts').ScopeSession | null, purpose?: 'read'|'write' }} [opts]
 * @returns {Promise<Buffer>}
 */
async function projectKeyRing(projectId, opts = {}) {
    if (!projectId) throw new Error('[ProjectEscrow] projectId is required');
    const { scopeKeyRing } = require('../security/scopeKeyRing.mts');
    return scopeKeyRing({ type: 'p', id: projectId, ...opts });
}

module.exports = {
    PROJECT_HKDF_SALT,
    deriveProjectKey,
    getDerivedProjectKey,
    projectKeyRing,
    invalidateProjectKeyCache,
    assertNoRootDerivedContent,
};

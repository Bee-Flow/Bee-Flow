// @typecheck strict
/**
 * Per-conversation crypto context for the message store.
 *
 * Resolves three things for a request: is encryption on for this org, which
 * surfaces, and what key to use. Everything downstream (conversationMessages)
 * takes the resulting context and never talks to the policy or the escrow
 * itself.
 *
 * ── Key precedence, per tier ────────────────────────────────────────────────
 *
 *   managed  THE ESCROW KEY, ALWAYS — the session DEK is deliberately ignored.
 *            The two are different keys (users.wrappedDEK is derived from the
 *            user's password; users.orgWrappedDEK is a random DEK wrapped by
 *            the org root key), so preferring whichever happened to be present
 *            meant a logged-in user wrote under one key and every background
 *            job read under the other. Reads then threw FieldDecryptError, and
 *            both promises of the tier — admin password reset without data
 *            loss, and unattended automations — were false. One key per user is
 *            the invariant that makes `managed` mean anything.
 *
 *   zk       THE SESSION DEK for message content, so the server genuinely
 *            cannot read it. But `zk` has no escrow, which left every keyless
 *            caller writing plaintext: the Privacy Shield token map — the
 *            dictionary that de-anonymises every token in the conversation —
 *            could not be encrypted AT ALL, by construction, because it is
 *            written from the DLP runner with no session in scope.
 *
 *            So a NARROW ESCROW applies to the background surfaces only
 *            (ZK_ESCROW_SURFACES below). Message bodies and message meta stay
 *            strictly zero-knowledge; the token map and conversation meta are
 *            protected by an org-held key instead of not at all. This is a
 *            deliberate, stated weakening of `zk` and the admin tier card says
 *            so in plain words — a surface that silently protects nothing is
 *            worse than one that is honestly labelled.
 *
 * ── PROJECT_SHARED_MESSAGES: the second stated weakening of `zk` ────────────
 *
 * A conversation SHARED INTO A PROJECT is encrypted with the project's stored
 * key (security/scopeKeys.mts, through auth/projectEscrow.projectKeyRing), not
 * with any user's key. Every member holds it through their own grant. Whether
 * the server can open it too (escrow, "allow automations") is a switch per
 * project: always on for `managed`, a member's choice on `zk`. A project that
 * existed before keys were stored keeps escrow on until a member turns it off.
 *
 * The scope is narrow and user-controlled:
 *   - PRIVATE conversations are untouched. Still the session DEK, still zk.
 *   - Only an explicit "share into project" action moves a conversation across,
 *     it re-encrypts at that moment, and the UI states the consequence there.
 *   - Unsharing re-keys it back to the owner.
 *
 * As with ZK_ESCROW_SURFACES: honestly labelled beats silently degraded.
 *
 * ── A read degrades, a write refuses ────────────────────────────────────────
 *
 * For a READ (the default `purpose`) a policy or key that cannot be produced
 * resolves to the plaintext context: the format on the stored value decides,
 * and a lookup must not take down a request that only wants to show data.
 *
 * For a WRITE (`purpose: 'write'`) the same failure is refused with
 * ENCRYPTION_KEY_UNAVAILABLE (a 503 the client may see), the way a shared
 * project's key already was. An org that asked for encryption and is handed a
 * transient database error must not end up with cleartext rows and a log line
 * nobody reads. The one case that still writes message content in the clear
 * is structural, not a failure: `zk` with no session in scope has no content
 * key by design (the background surfaces are still sealed), and it is loud
 * about it.
 *
 * ── Which organisation ──────────────────────────────────────────────────────
 *
 * The policy and the escrow are the organisation the user acts in
 * (auth/orgScope.js `orgId`): the org on the account, else the first org a
 * group grants. A member who belongs only through a group is encrypted like
 * every other member. A shared conversation's key is the project's own, never
 * the asker's org.
 *
 * ── A write without a content key ──────────────────────────────────────────
 *
 * `wantsMessages` says the policy asks for message content to be sealed. When
 * it does and no content key resolved (`zk` without a session key), a write of
 * message content is refused with ENCRYPTION_KEY_UNAVAILABLE (503) by
 * conversationMessages, never stored in the clear.
 *
 * ── AAD binds to the conversation, NOT the reader ───────────────────────────
 *
 * The older message envelope used `v2:user:{userId}:conv:{id}`, which meant a
 * conversation read on behalf of anyone but the original author failed its AAD
 * check — and the read path turned that into an empty message list, i.e. data
 * loss presented as an empty chat. Binding to the conversation keeps the
 * cross-conversation replay protection that actually matters while letting a
 * shared or admin-viewed conversation decrypt.
 */

const crypto = require('crypto');
const log = require('../../telemetry/log');

const HKDF_SALT = Buffer.from('beeflow:msg:hkdf-salt:v1');
const { mapRing } = require('../../security/keyRing.mts');
const { SURFACES, resolvePolicy, shouldEncrypt } = require('../encryptionPolicy');
const { PROJECT_KEY_UNAVAILABLE, ENCRYPTION_KEY_UNAVAILABLE, keyUnavailable, warnNoKey } = require('./messageCryptoErrors');

/**
 * Derive the per-conversation key from a root DEK.
 * @param {Buffer} dek
 * @param {string} conversationId
 * @returns {Buffer} 32-byte key
 */
function conversationKey(dek, conversationId) {
    // A project's key ring (security/keyRing.mts) derives every version, so a value names the version it was sealed under.
    return mapRing(dek, (key) => Buffer.from(crypto.hkdfSync('sha256', key, HKDF_SALT, `beeflow:msg:v3:conv:${conversationId}`, 32)));
}

/**
 * AAD for a message field.
 * @param {string} conversationId
 * @param {string} type 'agent' | 'direct'
 * @param {string} field 'content' | 'meta'
 */
function messageAad(conversationId, type, field) {
    return `bfmsg:v3:${type || 'agent'}:${conversationId}:${field}`;
}

/** @param {string | Buffer | null | undefined} encryptionKey */
function _toKeyBuffer(encryptionKey) {
    if (!encryptionKey) return null;
    if (Buffer.isBuffer(encryptionKey)) return encryptionKey.length === 32 ? encryptionKey : null;
    if (typeof encryptionKey === 'string') {
        try {
            const buf = Buffer.from(encryptionKey, 'base64');
            return buf.length === 32 ? buf : null;
        } catch (_) { return null; }
    }
    return null;
}

/**
 * What resolveCrypto hands a store: the keys in scope and, per surface,
 * whether to encrypt.
 * @typedef CryptoContext
 * @property {Buffer|null} key                 message content (zero-knowledge surface)
 * @property {Buffer|null} backgroundKey       surfaces a keyless caller has to reach
 * @property {boolean} encryptMessages
 * @property {boolean} encryptMeta
 * @property {boolean} encryptConversationMeta
 * @property {boolean} encryptTitle
 * @property {boolean} encryptNotebookMessages
 * @property {boolean} encryptMemories        user_memories (a background surface: uses backgroundKey)
 * @property {string} tier
 * @property {boolean} [wantsMessages]     the policy asks for message content to be sealed
 * @property {boolean} [sharedProject]
 */

/**
 * A context that encrypts nothing — today's behaviour, and the fallback for
 * every error path of a read.
 * @type {Readonly<CryptoContext>}
 */
const PLAINTEXT_CONTEXT = Object.freeze({
    key: null,
    backgroundKey: null,
    encryptMessages: false,
    encryptMeta: false,
    encryptConversationMeta: false,
    encryptTitle: false,
    encryptNotebookMessages: false,
    encryptMemories: false,
    tier: 'none',
});

/**
 * Surfaces that use the org escrow even on `zk`.
 *
 * These are all written or read by code with no user session in scope — the DLP
 * runner persisting a token map, compaction summarising a conversation at 3am,
 * the vault being read to answer a settings page. On `zk` there was no key for
 * them at all, so they were written in the clear. An org-held key is weaker
 * than zero-knowledge and strictly stronger than plaintext.
 *
 * Message content is deliberately NOT in this set. That is the line that makes
 * `zk` still worth choosing.
 */
const ZK_ESCROW_SURFACES = Object.freeze([
    SURFACES.PII_TOKEN_MAP,
    SURFACES.CONVERSATION_META,
    SURFACES.CONVERSATION_TITLE,
    // Memory is extracted after the reply, read by automations and pruned by the
    // retention job, none of which has a session. Readable by the operator on
    // zk, like the token map; stated on the tier card.
    SURFACES.MEMORIES,
]);

/**
 * Resolve the escrowed DEK for a user, or null if it cannot be had.
 * Does not throw for a read (a key lookup must not be able to fail a request
 * that only shows data); `strict` lets the error through for a write, which
 * resolveCrypto turns into ENCRYPTION_KEY_UNAVAILABLE.
 * @param {string | null | undefined} userId
 * @param {string | null | undefined} [orgId]
 * @param {string | Buffer | null} [seedDek]
 * @param {{ strict?: boolean }} [opts]
 */
async function _escrowKey(userId, orgId, seedDek = null, { strict = false } = {}) {
    if (!userId) return null;
    try {
        const escrow = require('../../auth/orgEscrow');
        return await escrow.getOrCreateUserDek(userId, orgId, { seedDek });
    } catch (err) {
        log.error('[MessageCrypto] escrow key unavailable:', err.message);
        if (strict) throw err;
        return null;
    }
}

/**
 * The organisation a user acts in: the org on the account, else the first org
 * a group grants (auth/orgScope.js). Null for a user in no organisation.
 * @param {string} userId
 * @param {{ strict?: boolean }} [opts] strict: a failed read throws instead of narrowing to null
 * @returns {Promise<string|null>}
 */
async function effectiveOrgId(userId, { strict = false } = {}) {
    const { orgScope } = require('../../auth/orgScope');
    const scope = await orgScope({ session: { user: { id: userId } } }, { strict });
    return scope.orgId || null;
}

/**
 * Resolve the crypto context for a conversation operation.
 *
 * For a read any failure resolves to PLAINTEXT_CONTEXT, because reads stay
 * correct regardless (they detect the format on the value) and a policy lookup
 * must not be able to fail a request that only shows data. For a write the
 * same failure throws ENCRYPTION_KEY_UNAVAILABLE: see "A read degrades, a
 * write refuses" in this file's header.
 *
 * @param {{
 *   userId?: string|null, orgId?: string|null, encryptionKey?: string|Buffer|null,
 *   projectKeyFor?: {projectId: string, orgId?: string | null}|null,
 *   purpose?: 'read'|'write',
 * }} [opts]
 *   orgId: avoids a user lookup when known; encryptionKey: session DEK, if any
 *   projectKeyFor: Set for a conversation whose `crypto_scope` is 'project'. The key then comes from the project,
 *     not the caller — see the PROJECT_SHARED_MESSAGES note in this file's header. Never inferred: a caller must
 *     say so.
 *   purpose: 'write' when the context seals rows that are about to be stored. A policy or key that cannot be
 *     produced then refuses the write instead of resolving plaintext. Default 'read'.
 * @returns {Promise<CryptoContext>}
 */
async function resolveCrypto({ userId = null, orgId = undefined, encryptionKey = null, projectKeyFor = null, purpose = 'read' } = {}) {
    const strict = purpose === 'write';
    try {
        let resolvedOrgId = orgId;
        if (resolvedOrgId === undefined && userId) resolvedOrgId = await effectiveOrgId(userId, { strict });

        const policy = await resolvePolicy(resolvedOrgId, { strict });
        if (!policy.enabled) return PLAINTEXT_CONTEXT;

        // ── Shared project conversation ──────────────────────────────────────
        // The key belongs to the PROJECT, on every tier. Resolving it from the
        // caller instead would mean each member wrote under their own key and
        // the next reader — member, admin or 3am automation — got a decrypt
        // failure presented as an empty conversation.
        //
        // This is where `zk` is knowingly weakened, for shared threads only.
        if (projectKeyFor && projectKeyFor.projectId) {
            const { projectKeyRing } = require('../../auth/projectEscrow');
            // This must NOT degrade to plaintext. Unlike a fresh write, a shared
            // write rewrites rows that are already encrypted, so falling back
            // would strip protection from existing data. The outer catch below
            // exists to keep a policy hiccup from failing a chat request — it
            // must not apply here, so the failure is tagged and rethrown past it.
            //
            // The key is the project's stored key ring: its organisation is the
            // project's own (`projects.organization_id`), never the asker's.
            let key;
            try {
                key = await projectKeyRing(projectKeyFor.projectId, { purpose });
            } catch (err) {
                // No grant or automations off: the caller can act on that, so it keeps its code.
                if (!require('../../security/scopeKeyRing.mts').isScopeKeyRefusal(err)) err.code = PROJECT_KEY_UNAVAILABLE;
                throw err;
            }
            const on = (/** @type {string} */ surface) => shouldEncrypt(policy, surface);
            return {
                key,
                backgroundKey: key,
                encryptMessages: on(SURFACES.MESSAGES),
                encryptMeta: on(SURFACES.MESSAGE_META),
                encryptConversationMeta: on(SURFACES.CONVERSATION_META),
                encryptTitle: on(SURFACES.CONVERSATION_TITLE),
                encryptNotebookMessages: on(SURFACES.NOTEBOOK_MESSAGES),
                encryptMemories: on(SURFACES.MEMORIES),
                tier: policy.tier,
                wantsMessages: on(SURFACES.MESSAGES),
                sharedProject: true,
            };
        }

        // `key`           protects message content — the zero-knowledge surface.
        // `backgroundKey` protects the surfaces a keyless caller has to reach.
        // On `managed` they are the same key by design: one key per user is what
        // lets an admin-reset user and a 3am automation read the same rows.
        let key = null;
        let backgroundKey = null;

        if (policy.tier === 'managed') {
            // The session DEK is IGNORED as a content key here, on purpose: it
            // is a different key from the escrowed one, and honouring whichever
            // happened to be present is what split a user's data across two.
            //
            // It is still passed as a SEED, so the very first escrow created for
            // a user adopts the key their existing rows were already written
            // under instead of minting an unrelated one. After that first write
            // the seed is ignored — the stored escrow is authoritative forever.
            key = await _escrowKey(userId, resolvedOrgId, encryptionKey, { strict });
            // Rows from a `zk` period (session key) stay readable until stores/privateContentConversion.mts moved them.
            const sessionKey = _toKeyBuffer(encryptionKey);
            if (key && sessionKey) key = await require('../../auth/connectorLegacyKey.mts').withConnectorLegacyKey(key, null, sessionKey);
            backgroundKey = key;
        } else {
            backgroundKey = await _escrowKey(userId, resolvedOrgId, null, { strict });
            // Rows from the Nextcloud embed (derived key) and a `managed` period (escrowed key) stay readable likewise.
            key = _toKeyBuffer(encryptionKey);
            if (key) key = await require('../../auth/connectorLegacyKey.mts').withConnectorLegacyKey(key, userId, backgroundKey);
        }

        if (!key && !backgroundKey) {
            // The org asked for encryption and there is no key at all. A read
            // falls back to plaintext, loudly: returning silently would let an
            // org sit on the `zk` tier reading cleartext with nothing in the
            // logs to show for it. A write is refused: the alternative is a
            // cleartext row on an org that asked for the opposite.
            warnNoKey(resolvedOrgId, policy.tier, userId, 'all');
            if (strict) throw keyUnavailable();
            return PLAINTEXT_CONTEXT;
        }

        // Partial resolution is the dangerous case, because the org still sees
        // "encryption: on" while one half of it silently degrades. Warn for each
        // half independently or the louder one masks the quieter.
        //
        // No content key on `zk` is the tier's design (no session, no key) and
        // stays a warning on a write too. No background key with a session in
        // scope means the escrow could not be reached: a write refuses.
        if (!key && shouldEncrypt(policy, SURFACES.MESSAGES)) {
            warnNoKey(resolvedOrgId, policy.tier, userId, 'messages');
        }
        if (!backgroundKey && shouldEncrypt(policy, SURFACES.PII_TOKEN_MAP)) {
            warnNoKey(resolvedOrgId, policy.tier, userId, 'background');
            if (strict) throw keyUnavailable();
        }

        // A surface is only encrypted when the policy asks for it AND a key that
        // can serve it actually resolved. Without the second half, `zk` with no
        // session would report encryptMessages:true and then write plaintext,
        // which is precisely the silent failure this module exists to avoid.
        const on = (/** @type {string} */ surface, /** @type {Buffer | null} */ k) => !!k && shouldEncrypt(policy, surface);

        return {
            key,
            backgroundKey,
            encryptMessages: on(SURFACES.MESSAGES, key),
            encryptMeta: on(SURFACES.MESSAGE_META, key),
            encryptConversationMeta: on(SURFACES.CONVERSATION_META, backgroundKey),
            encryptTitle: on(SURFACES.CONVERSATION_TITLE, backgroundKey),
            encryptNotebookMessages: on(SURFACES.NOTEBOOK_MESSAGES, key),
            encryptMemories: on(SURFACES.MEMORIES, backgroundKey),
            tier: policy.tier,
            wantsMessages: shouldEncrypt(policy, SURFACES.MESSAGES),
        };
    } catch (err) {
        // A key that cannot be produced is never a "write plaintext and carry
        // on" situation: the shared-project path tags its own error, and a
        // write (`strict`) turns everything else into ENCRYPTION_KEY_UNAVAILABLE.
        // A read falls back: it stays correct regardless (the format is
        // detected on the value), and a policy lookup must not be able to fail
        // a request that only shows data.
        if (err.code === PROJECT_KEY_UNAVAILABLE || err.code === ENCRYPTION_KEY_UNAVAILABLE) throw err;
        if (require('../../security/scopeKeyRing.mts').isScopeKeyRefusal(err)) throw err;
        if (strict) {
            log.error('[MessageCrypto] crypto context unavailable, refusing the write:', err.message);
            throw keyUnavailable(err);
        }
        log.error('[MessageCrypto] policy resolution failed, reading as plaintext:', err.message);
        return PLAINTEXT_CONTEXT;
    }
}

module.exports = {
    conversationKey,
    messageAad,
    resolveCrypto,
    effectiveOrgId,
    PLAINTEXT_CONTEXT,
    ZK_ESCROW_SURFACES,
    PROJECT_KEY_UNAVAILABLE,
    ENCRYPTION_KEY_UNAVAILABLE,
    _toKeyBuffer,
    _escrowKey,
};

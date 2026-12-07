// @typecheck
/**
 * Agent Conversations - CRUD, search, multi-conversation support for agent chat
 *
 * Messages live in conversation_messages.
 *   - Reads: the rows once messages_migrated is set; before that the legacy messages_json copy.
 *   - Writes: the rows; a write switches the conversation to them and empties the copy.
 *   - Old conversations are switched or lazily migrated on first read.
 *
 * The copy is only still written for a conversation whose rows say something else (./mirroredRows.mts).
 */

const { randomUUID } = require('crypto');
const { run, getOne, getAll, withTransaction } = require('../../db');
const { initDB } = require('./initSchema');
const { encryptMessages, decryptMessages } = require('./messageEncryption');
const { resolveCrypto, conversationKey } = require('./messageCrypto');
const { encryptField, decryptField, isEnvelope } = require('../lib/fieldEnvelope');
const { sealTitle, openTitle, openTitles } = require('./conversationTitle');
const convMessages = require('./conversationMessages');
const log = require('../../telemetry/log');
const { searchConversationRows, byUpdatedDesc, AGENT_SEARCH } = require('../lib/conversationSearch');
const { bestEffort, fallback } = require('../../utils/bestEffort');
const { readRowsIfMirrored, writesLegacyCopy } = require('./mirroredRows.mts');
const { deleteConversationsWhere } = require('./agentConversationsDelete.mts');
// A Cowork run's conversation (origin 'cowork') is no chat: every chat read below filters on origin IS NULL.
const { createNewConversation, getConversationOrigin } = require('./conversationOrigin.mts');
// A shared thread appends what is new, every row with its author (the same write as direct chat's).
const { appendNewMessages, writerOf } = require('./sharedThreadWrite.mts');

/** What the shared search needs from this store's db and crypto modules. */
const SEARCH_DEPS = {
    getAll: (sql, params) => getAll(sql, params),
    resolveCrypto,
    openTitle,
    decryptMessages,
    getMessages: (/** @type {string} */ id, /** @type {import("./messageCrypto").CryptoContext | Readonly<import("./messageCrypto").CryptoContext> | undefined} */ ctx) => convMessages.getMessages(id, ctx),
};

/**
 * Agent-table twin of directConversations._resolveWriteContext.
 *
 * @returns {Promise<{ownerId, ctx, isShared, projectId}|null>} null = no access
 * @param {string} callerUserId
 */
async function _resolveAgentWriteContext(conversationId, callerUserId, encryptionKey) {
    let row;
    try {
        row = await getOne(
            'SELECT user_id, project_id, shared_scope, crypto_scope FROM agent_conversations WHERE id = $1',
            [conversationId]
        );
    } catch (err) {
        if (!/column .* does not exist/i.test(/** @type {Error} */ (err).message)) throw err;
        row = await getOne('SELECT user_id, project_id FROM agent_conversations WHERE id = $1', [conversationId]);
        if (row) { row.shared_scope = 'private'; row.crypto_scope = 'user'; }
    }
    if (!row) return null;

    const isShared = row.shared_scope === 'project' && !!row.project_id;
    // A null caller is a background job (compaction, an automation) acting on behalf
    // of the conversation itself — it has no identity to check, and the key it
    // gets is the row's either way.
    if (callerUserId && row.user_id !== callerUserId) {
        if (!isShared) return null;
        const { hasProjectRole } = require('../../auth/projectAccess');
        if (!await hasProjectRole(callerUserId, row.project_id, 'editor')) return null;
    }

    const ctx = row.crypto_scope === 'project' && row.project_id
        ? await resolveCrypto({ userId: row.user_id, projectKeyFor: { projectId: row.project_id }, purpose: 'write' })
        : await resolveCrypto({ userId: row.user_id || callerUserId, encryptionKey, purpose: 'write' });

    return { ownerId: row.user_id, ctx, isShared, projectId: row.project_id || null };
}

/**
 * Which key opens which column — the same rule as directConversations._rowCrypto.
 *
 * SCOPED columns (message rows, `meta_json`) follow the row's `crypto_scope`,
 * because sharedConversations re-keys exactly those when a conversation is
 * shared. `title` does NOT: listConversations, listAllConversations and
 * searchConversations each resolve ONE owner context for a whole page, so a
 * title that changed key on sharing would render null in the owner's own list.
 * @param {'read'|'write'} [purpose] 'write' seals a row about to be stored: a missing key then refuses the write
 */
function _rowCrypto(row, encryptionKey = null, purpose = 'read') {
    return row.crypto_scope === 'project' && row.project_id
        ? resolveCrypto({ userId: row.user_id, projectKeyFor: { projectId: row.project_id }, purpose })
        : resolveCrypto({ userId: row.user_id, encryptionKey, purpose });
}

/**
 * Fetch the columns the meta helpers need, tolerating a pre-migration install
 * with no shared_scope/crypto_scope columns (there, everything is private).
 */
async function _getMetaRow(conversationId) {
    try {
        return await getOne(
            'SELECT meta_json, user_id, project_id, crypto_scope FROM agent_conversations WHERE id = $1',
            [conversationId]
        );
    } catch (err) {
        if (!/column .* does not exist/i.test(/** @type {Error} */ (err).message)) throw err;
        const row = await getOne('SELECT meta_json, user_id FROM agent_conversations WHERE id = $1', [conversationId]);
        if (row) { row.project_id = null; row.crypto_scope = 'user'; }
        return row;
    }
}

const ConversationWriteDenied = class ConversationWriteDenied extends Error {
    constructor(id) {
        super(`Conversation ${id} is not writable by this caller`);
        this.name = 'ConversationWriteDenied';
        this.code = 'CONVERSATION_WRITE_DENIED';
    }
};

// ============ Basic Conversation CRUD ============

async function getConversation(agentId, userId, encryptionKey = /** @type {string | null | undefined} */ (null)) {
    await initDB();
    const row = await getOne('SELECT * FROM agent_conversations WHERE agent_id = $1 AND user_id = $2 AND origin IS NULL ORDER BY updated_at DESC LIMIT 1', [agentId, userId]);
    if (!row) return null;
    // Passing an owner-derived ctx in as `sharedCtx` short-circuited
    // _readMessages' crypto_scope branch, so a project-shared conversation was
    // read with the OWNER's key against project-key ciphertext and threw
    // FIELD_DECRYPT_FAILED — a 500 on the owner's own history. Let _readMessages
    // pick the key from the row, exactly as getConversationById does.
    const messages = await _readMessages(row, encryptionKey);
    const meta = _parseMeta(row.meta_json, row.id, await _rowCrypto(row, encryptionKey));
    const titleCtx = await resolveCrypto({ userId: row.user_id, encryptionKey });
    return { ...row, messages, meta, title: openTitle(row.title, row.id, 'agent', titleCtx) };
}

/**
 * AAD for the conversation-level meta_json blob.
 * Bound to the conversation so a meta blob cannot be replayed onto another.
 */
function _metaAad(conversationId) {
    return `bfconvmeta:v1:${conversationId}`;
}

/**
 * Parse conversation meta_json, decrypting when the stored value is an
 * envelope.
 *
 * meta_json holds `conversationSummary` — the LLM's précis of everything that
 * was compacted out of the history. That is the substance of the conversation,
 * condensed, and it was stored in plaintext even on the legacy encrypted path.
 *
 * A decrypt failure THROWS rather than yielding `{}`. Returning an empty object
 * would let updateConversationMeta's read-merge-write overwrite the real meta
 * with a partial one, destroying the summary and anything else stored there —
 * the same silent-then-destructive pattern as the attachment sidecars.
 * @param {CryptoContext | null} [ctx]
 */
function _parseMeta(metaJson, conversationId = null, ctx = null) {
    let raw = metaJson;
    if (conversationId && isEnvelope(raw)) {
        // backgroundKey, not key: conversation meta is written by compaction,
        // which runs with no session in scope. On `zk` that means the org
        // escrow; on `managed` the two are the same key anyway.
        const root = ctx && ctx.backgroundKey ? ctx.backgroundKey : (ctx && ctx.key) || null;
        raw = decryptField(raw, {
            key: root ? conversationKey(root, conversationId) : null,
            aad: _metaAad(conversationId),
        });
    }
    try { return JSON.parse(raw || '{}'); } catch (_) { return {}; }
}

/**
 * Merge partial fields into the conversation's meta_json. Used to persist
 * conversation-scoped state (e.g. compactionSummary). Safe against
 * concurrent writers because the merge uses a single UPDATE ... jsonb
 * read-modify-write round-trip; collisions overwrite last-writer-wins,
 * which is acceptable for this data.
 */
async function updateConversationMeta(conversationId, partial) {
    if (!partial || typeof partial !== 'object' || Object.keys(partial).length === 0) return;
    await initDB();
    const existing = await _getMetaRow(conversationId);
    if (!existing) return;

    // Called with no key by design (compaction runs from the agent runtime with
    // only a conversation id), so the key comes from the policy layer: the escrow
    // on the managed tier, the PROJECT key once shared, nothing on `none`.
    const ctx = await _rowCrypto(existing, null, 'write');
    const merged = { ..._parseMeta(existing.meta_json, conversationId, ctx), ...partial };

    const stored = encryptField(JSON.stringify(merged), {
        key: ctx.backgroundKey ? conversationKey(ctx.backgroundKey, conversationId) : null,
        aad: _metaAad(conversationId),
        encrypt: ctx.encryptConversationMeta,
    });
    await run('UPDATE agent_conversations SET meta_json = $1 WHERE id = $2', [stored, conversationId]);
}

/**
 * Read ONLY the conversation's meta_json (no message load/decrypt). Used by
 * the agent runtime to restore conversation-scoped state (e.g.
 * activatedSkillIds) before tool assembly. Same crypto resolution as
 * updateConversationMeta; a decrypt failure propagates (callers treat the
 * read as best-effort).
 * @param {string | null | undefined} conversationId
 * @param {{} | null | undefined} options
 */
async function getConversationMeta(conversationId, options) {
    await initDB();

    // THE READ GATE, and it has to be here. This function selects on `id` alone
    // — there is no user_id predicate of its own — and the key below comes from
    // the ROW. Those two together are fail-open: while the key came from the
    // CALLER, someone else's thread simply refused to open
    // (FIELD_DECRYPT_FAILED); row-keyed and ungated, the same caller gets the
    // owner's meta decrypted for them. The reachable path is
    // core/agentRuntime/chatStream.js:223, whose conversationId comes straight
    // from client-supplied messageMetadata. Row-derived key PLUS an
    // owner/project predicate is the only shape that is both correct on a
    // shared thread and closed on somebody else's.
    //
    // Two call shapes, and the difference is deliberate:
    //
    //   getConversationMeta(id)               a trusted in-process caller with
    //                                         no identity to check — the read
    //                                         twin of updateConversationMeta,
    //                                         which compaction invokes holding
    //                                         nothing but a conversation id.
    //                                         Same null-caller convention as
    //                                         _resolveAgentWriteContext.
    //
    //   getConversationMeta(id, { userId })   a request is behind it, so the
    //                                         identity is MANDATORY and a blank
    //                                         one THROWS. Dropping the
    //                                         predicate for a missing value is
    //                                         how a scoped call silently
    //                                         becomes an unscoped one.
    //
    // The bar is canRead (conversationAccess.js): the owner, or viewer+ on the
    // project a shared thread lives in.
    const requestScoped = options !== undefined && options !== null;
    const { userId = null, encryptionKey = null } = options || {};
    let isOwner = true;

    if (requestScoped) {
        if (typeof userId !== 'string' || !userId) {
            throw Object.assign(
                new TypeError('getConversationMeta was given a caller context with no userId — pass the caller id, or call it with no options at all for a system read'),
                { code: 'CALLER_USER_ID_REQUIRED' }
            );
        }
        const { resolveConversationAccess } = require('./conversationAccess');
        const access = await resolveConversationAccess(conversationId, userId, 'agent');
        if (!access) return null;      // absent or unreadable, indistinguishable
        isOwner = access.isOwner;
    }

    const row = await _getMetaRow(conversationId);
    if (!row) return null;
    // Key from the ROW, matching updateConversationMeta. The caller's session
    // DEK is forwarded only when the caller IS the owner: on `managed` that key
    // can seed a user's first escrow, so handing a project member's DEK to
    // resolveCrypto({ userId: <the owner> }) could mint the OWNER's escrow from
    // a key that is not theirs (same rule as directConversations._ownerCrypto).
    const ctx = await _rowCrypto(row, isOwner ? encryptionKey : null);
    return _parseMeta(row.meta_json, conversationId, ctx);
}

async function getOrCreateConversation(agentId, userId, encryptionKey = /** @type {string | null | undefined} */ (null)) {
    let conv = await getConversation(agentId, userId, encryptionKey);
    if (!conv) {
        const id = randomUUID();
        await run("INSERT INTO agent_conversations (id, agent_id, user_id, messages_json, created_at, updated_at) VALUES ($1,$2,$3,'[]',NOW(),NOW())", [id, agentId, userId]);
        conv = { id, agent_id: agentId, user_id: userId, messages: [] };
    }
    return conv;
}

/**
 * Write the whole conversation to conversation_messages; the legacy messages_json copy
 * only as ./mirroredRows.mts writesLegacyCopy says.
 */
async function updateConversation(conversationId, messages, encryptionKey = /** @type {string | null | undefined} */ (null), userId = /** @type {string | null | undefined} */ (null)) {
    await initDB();

    // ── New table write (Phase 4) ────────────────────────────────────────────
    // This table is what reads actually prefer once a conversation is migrated,
    // so it is the one that has to carry the encryption. It must take the
    // key: without one, enabling encryption would encrypt only the legacy
    // backup blob while every message stayed readable here.
    //
    // The key and the owner come from the ROW, not from whoever is asking. In a
    // shared thread the requester is routinely NOT the owner, and using their
    // key would re-encrypt the whole conversation under a key the owner does
    // not hold. See directConversations._resolveWriteContext.
    const access = await _resolveAgentWriteContext(conversationId, userId, encryptionKey);
    if (!access) throw new ConversationWriteDenied(conversationId);
    const { ctx, isShared } = access;

    // Shared threads append; a stale full array from one member would otherwise
    // delete another's message. Private conversations keep the replace path.
    const writeMessages = isShared
        ? () => appendNewMessages(conversationId, 'agent', messages, ctx, writerOf(userId, access.ownerId))
        : () => convMessages.replaceMessages(conversationId, 'agent', messages, ctx);
    const rowsStored = await writeMessages().then(() => true, (err) => {
        log.error('[AgentConversations] conversation_messages write error:', err.message);
        return false;
    });

    // ── Legacy blob ───────────────────────────────────────────────────────────
    // Rollback path for the Phase-4 migration, and a leak once encryption is on:
    // encryptMessages() passes the value straight through when the key is null,
    // so every escrow-only writer (automations, compaction — they hold no session
    // DEK) laid down a full PLAINTEXT copy of the conversation next to the
    // encrypted table.
    //
    // Once `messages_migrated` is true the blob is never read (see _readMessages),
    // so skip it entirely rather than trying to encrypt a copy nobody consults; nor is it written in place of
    // rows that were not stored, or beside rows that mirror it (./mirroredRows.mts writesLegacyCopy).
    const migratedRow = await getOne('SELECT messages_migrated FROM agent_conversations WHERE id = $1', [conversationId]);
    const readsRows = !!migratedRow?.messages_migrated;
    if (!await writesLegacyCopy({ conversationId, type: 'agent', messages, ctx, rowsStored, readsRows })) {
        await run('UPDATE agent_conversations SET updated_at = NOW() WHERE id = $1', [conversationId]);
        return;
    }
    const messagesJson = JSON.stringify(messages);
    const storedData = encryptMessages(messagesJson, encryptionKey, conversationId, userId);
    await run('UPDATE agent_conversations SET messages_json = $1, updated_at = NOW() WHERE id = $2', [storedData, conversationId]);
}

async function clearConversation(agentId, userId) {
    await initDB();
    await deleteConversationsWhere(withTransaction, 'agent_conversations', 'agent_id = $1 AND user_id = $2', [agentId, userId]);
}

async function updateConversationWorkspace(conversationId, content, notebookId = null) {
    await initDB();
    if (notebookId !== null) {
        await run('UPDATE agent_conversations SET workspace_content = $1, workspace_notebook_id = $2, updated_at = NOW() WHERE id = $3', [content, notebookId, conversationId]);
    } else {
        await run('UPDATE agent_conversations SET workspace_content = $1, updated_at = NOW() WHERE id = $2', [content, conversationId]);
    }
}

async function getConversationWorkspace(conversationId) {
    await initDB();
    const row = await getOne('SELECT workspace_content, workspace_notebook_id FROM agent_conversations WHERE id = $1', [conversationId]);
    return row ? { content: row.workspace_content || '', notebookId: row.workspace_notebook_id || null } : null;
}

// ============ Multi-Conversation ============

async function listConversations(agentId, userId) {
    await initDB();
    const rows = await getAll('SELECT id, agent_id, user_id, title, project_id, shared_scope, pinned, labels_json, created_at, updated_at FROM agent_conversations WHERE agent_id = $1 AND user_id = $2 AND origin IS NULL ORDER BY updated_at DESC', [agentId, userId]);
    // One resolve for the whole page: every row belongs to the same user, and
    // on `managed` each resolve unwraps the escrowed DEK.
    return openTitles(rows, 'agent', await resolveCrypto({ userId }));
}

async function listAllConversations(userId) {
    await initDB();
    const rows = await getAll(`SELECT c.id, c.agent_id, c.user_id, c.title, c.project_id, c.pinned, c.labels_json, c.created_at, c.updated_at,
        a.name as agent_name, a.avatar as agent_avatar
        FROM agent_conversations c
        LEFT JOIN agents a ON c.agent_id = a.id
        WHERE c.user_id = $1 AND c.origin IS NULL
        ORDER BY c.updated_at DESC
        LIMIT 50`, [userId]);
    return openTitles(rows, 'agent', await resolveCrypto({ userId }));
}

/**
 * @param {string} userId
 * @param {string} query
 */
async function searchConversations(userId, query, filters = {}, encryptionKey) {
    await initDB();
    // The message rows (and the parents' messages_migrated flag) exist once their store has run: on a fresh
    // install that is not yet the case before the first conversation, and the search reads both.
    await convMessages.initMessagesTable();
    // SQL-side search in four strategies (A, A2, B, C): see stores/lib/conversationSearch.js.
    const { results, searchCtx } = await searchConversationRows(AGENT_SEARCH, SEARCH_DEPS, userId, query, filters, encryptionKey);
    // Return unified results sorted by recency, capped at 50. openTitles is a
    // no-op for rows A2 already decrypted and for plaintext rows from A/B/C.
    return openTitles(results.sort(byUpdatedDesc).slice(0, 50), 'agent', searchCtx);
}

async function getConversationById(conversationId, encryptionKey = /** @type {string | null} */ (null), options = /** @type {{ restore?: boolean }} */ ({})) {
    await initDB();
    const row = await getOne('SELECT * FROM agent_conversations WHERE id = $1', [conversationId]);
    if (!row) return null;
    let messages = await _readMessages(row, encryptionKey);
    // Restore Privacy Shield tokens for UI render paths. `options.restore=false`
    // is reserved for the LLM history loader (so Claude keeps seeing tokens).
    const restore = options.restore !== false;
    if (restore && row.pii_token_map) {
        // Decrypted first: the stored column may be an encryption envelope.
        const { _restoreTokensInMessages, _displayTokenMap } = require('./tokenDisplay');
        messages = _restoreTokensInMessages(messages, await _displayTokenMap(row));
    }

    const meta = _parseMeta(row.meta_json, row.id, await _rowCrypto(row, encryptionKey));
    // Repair conversations damaged by BFSF-307 (the compacted LLM prompt was
    // persisted as history). Gated on the SAME `restore` flag as token
    // restoration: hiding compaction's synthetic turns from the LLM history
    // loader would silently undo compaction and re-inflate the prompt.
    /** @type {{ summarised: boolean; hiddenCount: number; }} */
    let compaction;
    if (restore) {
        const { normalizeStoredMessages } = require('./normalizeStoredMessages');
        const wasCompacted = !!(meta && (meta.conversationSummary || meta.summaryUpTo > 0));
        const norm = normalizeStoredMessages(messages, { wasCompacted });
        messages = norm.messages;
        if (norm.hiddenCount > 0 || norm.repairedCount > 0) {
            // A read-time mask nobody can measure is how you end up here twice.
            log.info(`[AgentConversations] conv ${row.id}: hid ${norm.hiddenCount} compaction synthetic(s), flattened ${norm.repairedCount} block-content message(s)`);
        }
        if (norm.summarised || norm.hiddenCount > 0) {
            compaction = { summarised: norm.summarised, hiddenCount: norm.hiddenCount };
        }
    }

    return {
        ...row, messages, meta,
        title: openTitle(row.title, row.id, 'agent', await resolveCrypto({ userId: row.user_id, encryptionKey })),
        ...(compaction ? { compaction } : {}),
        threadTitles: JSON.parse(row.thread_titles_json || '{}'),
    };
}

/**
 * @param {string} [title]
 */
async function createConversation(agentId, userId, title = 'New Chat') {
    await initDB();
    const id = randomUUID();
    const ctx = await resolveCrypto({ userId, purpose: 'write' });
    await run("INSERT INTO agent_conversations (id, agent_id, user_id, title, messages_json, created_at, updated_at) VALUES ($1,$2,$3,$4,'[]',NOW(),NOW())",
        [id, agentId, userId, sealTitle(title, id, 'agent', ctx)]);
    // The caller gets the readable title back, not what went to disk.
    return { id, agent_id: agentId, user_id: userId, title, messages: [], threadTitles: {} };
}

/**
 * @param {string} conversationId
 * @param {string} title
 */
async function updateConversationTitle(conversationId, title) {
    await initDB();
    // No key is threaded in: the auto-title pass runs after a turn completes,
    // from the runtime rather than a request. That is exactly why titles use
    // the escrow key (ctx.backgroundKey) rather than the session DEK.
    const row = await getOne('SELECT user_id FROM agent_conversations WHERE id = $1', [conversationId]);
    if (!row) return;
    const ctx = await resolveCrypto({ userId: row.user_id, purpose: 'write' });
    await run('UPDATE agent_conversations SET title = $1 WHERE id = $2', [sealTitle(title, conversationId, 'agent', ctx), conversationId]);
}

async function pinConversation(conversationId, pinned) {
    await initDB();
    await run('UPDATE agent_conversations SET pinned = $1 WHERE id = $2', [!!pinned, conversationId]);
}

async function setConversationLabels(conversationId, labels) {
    await initDB();
    await run('UPDATE agent_conversations SET labels_json = $1 WHERE id = $2', [JSON.stringify(labels), conversationId]);
}

async function updateThreadTitles(conversationId, threadTitles) {
    await initDB();
    await run('UPDATE agent_conversations SET thread_titles_json = $1 WHERE id = $2', [JSON.stringify(threadTitles), conversationId]);
}

/**
 * @param {string} conversationId
 */
async function deleteConversationById(conversationId) {
    await initDB();
    await deleteConversationsWhere(withTransaction, 'agent_conversations', 'id = $1', [conversationId], 'conversation_id = $1');
    // Drop the DLP token map / remembered choice so a reused conversation ID starts clean.
    try { require('./conversationStatePort').clearConversationState(conversationId); } catch (err) { bestEffort('stores/agent/agentConversations:deleteConversationById', err); /* the row is gone; the cached state ages out */ }
}

// ── Internal: read messages, preferring new table, lazy-migrating from blob ──

async function _readMessages(row, encryptionKey, sharedCtx = null) {
    // A project-shared conversation is opened with the PROJECT's key. Resolving
    // from the reader (or even from the owner's session key) would fail the
    // envelope, and the read path turns a decrypt failure into an empty
    // conversation — data loss presented as an empty chat.
    const ctx = sharedCtx || (row.crypto_scope === 'project' && row.project_id
        ? await resolveCrypto({ userId: row.user_id, projectKeyFor: { projectId: row.project_id } })
        : await resolveCrypto({ userId: row.user_id, encryptionKey }));

    // Phase 7a: Use the messages_migrated flag already present on the fetched row
    // instead of calling isMigrated() which fires an extra SELECT LIMIT 1 per read.
    if (row.messages_migrated) {
        try {
            return await convMessages.getMessages(row.id, ctx);
        } catch (e) {
            // A decrypt failure must NOT fall through to the blob and then
            // re-migrate — that path would overwrite good ciphertext with a
            // stale or empty copy. Only a genuine table/read error may fall back.
            if (e && e.code === 'FIELD_DECRYPT_FAILED') {
                log.error('[AgentConversations] Message decryption failed for', row.id, '-', /** @type {Error} */ (e).message);
                throw e;
            }
            log.warn('[AgentConversations] New table read failed, using blob fallback:', /** @type {Error} */ (e).message);
        }
    }

    // Legacy blob fallback (row not yet migrated, or new-table read failed)
    const messagesJson = decryptMessages(row.messages_json || '[]', encryptionKey, row.id, row.user_id);
    const messages = JSON.parse(messagesJson);

    // Rows that already mirror the blob (a conversation last written in full before the switch to rows) are read
    // now, not from the next open on: the blob's messages carry no id, and a chat hangs an answer's cards on it.
    const fromRows = await readRowsIfMirrored(row.id, 'agent', messages, ctx)
        .catch((/** @type {unknown} */ e) => fallback('stores/agent/agentConversations:_readMessages', e, null));
    if (fromRows) return fromRows;

    // Kick off lazy migration in background — does not block the response.
    // Passing ctx matters: without it the migration would copy the decrypted
    // blob into the new table as plaintext, silently undoing encryption for
    // every conversation that gets read.
    convMessages.migrateConversationIfNeeded(row.id, 'agent', messages, ctx).catch(err =>
        log.error('[AgentConversations] Lazy migration error:', err.message)
    );

    return messages;
}

module.exports = {
    getConversation, getOrCreateConversation, createNewConversation,
    updateConversation, clearConversation, updateConversationWorkspace, getConversationWorkspace,
    listConversations, listAllConversations, searchConversations, getConversationOrigin,
    getConversationById, createConversation,
    updateConversationTitle, pinConversation, setConversationLabels, updateThreadTitles, deleteConversationById,
    updateConversationMeta, getConversationMeta, _resolveAgentWriteContext, ConversationWriteDenied, // ./conversationTurns.js
    _rowCrypto, // ./legacyBlobCleanup.mts opens the rows with the same rule
    // sharedConversations re-keys meta_json when crypto_scope flips and must
    // bind the SAME AAD this table uses — exported rather than copied.
    _metaAad,
};

/** @typedef {import('./messageCrypto').CryptoContext} CryptoContext */

/** @typedef {import('./normalizeStoredMessages').StoredMessage} StoredMessage */

/** @typedef {{ id?: string, user_id?: string, project_id?: string | null, crypto_scope?: string | null }} ConversationCryptoRow */

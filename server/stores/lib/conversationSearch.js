// @typecheck strict
/**
 * Conversation search shared by the agent and the direct conversation stores.
 *
 * Four strategies, applied in priority order:
 *
 *  A  (SQL JOIN): title matches AND migrated-conversation content matches, one
 *     query with a LEFT JOIN on conversation_messages.
 *  A2 (app-side, encrypted migrated rows): `cm.content ILIKE` / `c.title ILIKE`
 *     match nothing against ciphertext (and the GIN trigram index on content is
 *     dead weight), so without this pass search would silently return fewer
 *     results once either surface is encrypted. Decrypts a bounded candidate set.
 *  B  (SQL ILIKE on the legacy blob): no encryption key, so messages_json is
 *     plain text for non-migrated conversations.
 *  C  (app-side, encrypted legacy blobs): only when encryptionKey is set and
 *     the conversation is not migrated yet; bounded to 200 rows.
 *
 * The caller finishes the result (title opening, sort, cap, row shape): the
 * two stores do that differently and each keeps its own tail.
 */

const log = require('../../telemetry/log');
const { snippetAround, matchingMessage, messagesOfBlob } = require('../../utils/searchSnippet.mts');

/** How many conversations an in-process (encrypted) strategy reads per request. */
const ENCRYPTED_WINDOW = 200;

// The store modules hand their own db and crypto functions in (`deps`): the
// conversation crypto modules sit in the server's large import cycle, and a
// require from here would pull this file into it.

/**
 * @typedef ConversationSearchSpec
 * @property {string} table           conversation table (agent_conversations | direct_conversations)
 * @property {'agent'|'direct'} kind  title AAD type
 * @property {string} cols            leading row columns, before messages_json / messages_migrated
 * @property {string} [extraCols]     columns after messages_migrated (e.g. joined agent name)
 * @property {string} [joins]         extra JOINs on every query
 * @property {string} [messageJoin]   extra ON condition for the conversation_messages join
 * @property {boolean} [agentIdFilter] honour filters.agentId
 * @property {string} [baseClause]    an extra condition on every query (`AND ...`, no parameters)
 * @property {string} logTag          log prefix
 */

/**
 * @typedef ConversationSearchDeps
 * @property {(sql: string, params: any[]) => Promise<any[]>} getAll
 * @property {(args: { userId: string, encryptionKey: any }) => Promise<any>} resolveCrypto
 * @property {(stored: any, id: string, type: string, ctx: any) => any} openTitle
 * @property {(id: string, ctx: any) => Promise<any>} getMessages
 * @property {(blob: string, key: any, id: string, userId: string) => string} decryptMessages
 */

/**
 * What a search could read. Without encryption the whole history is searched in
 * SQL. With it, the in-process strategies read a window of the most recent
 * conversations (ENCRYPTED_WINDOW, from `scanOffset`): `truncated` says there
 * are older ones that this request did not read, and `nextOffset` is where the
 * next window starts ("Search older").
 * @typedef SearchScope
 * @property {boolean} encrypted
 * @property {number} scanned       conversations the in-process strategies read
 * @property {boolean} truncated
 * @property {number} nextOffset
 */

/**
 * @typedef SearchFilters
 * @property {string} [agentId]
 * @property {string} [startDate]
 * @property {string} [endDate]
 * @property {number} [scanOffset]   where the encrypted window starts (0: the most recent)
 * @property {Partial<SearchScope>} [scope]  filled in with what was searched, for a caller that reports it
 */

/** @type {ConversationSearchSpec} Agent conversations: joined agent name/avatar and an agentId filter. */
const AGENT_SEARCH = {
    table: 'agent_conversations',
    kind: 'agent',
    cols: 'c.id, c.agent_id, c.user_id, c.title, c.updated_at',
    extraCols: 'a.name AS agent_name, a.avatar AS agent_avatar',
    joins: 'LEFT JOIN agents a ON c.agent_id = a.id',
    agentIdFilter: true,
    // A conversation a Cowork run wrote is not a chat (stores/agent/initSchema.base.js, origin).
    baseClause: 'AND c.origin IS NULL',
    logTag: '[AgentConversations]',
};

/** @type {ConversationSearchSpec} Direct conversations: message rows are shared, so the join filters on type. */
const DIRECT_SEARCH = {
    table: 'direct_conversations',
    kind: 'direct',
    cols: 'c.id, c.user_id, c.title, c.updated_at, c.model_tier',
    messageJoin: "AND cm.conversation_type = 'direct'",
    logTag: '[DirectConversations]',
};

/**
 * The columns every strategy reads (with the spec's own extra ones) and its joins.
 * @param {{ cols: string, extraCols?: string, joins?: string }} spec
 */
function columnsOf(spec) {
    const extra = spec.extraCols ? `, ${spec.extraCols}` : '';
    return {
        joins: spec.joins || '',
        rowCols: `${spec.cols}, c.messages_migrated${extra}`,
        blobCols: `${spec.cols}, c.messages_json, c.messages_migrated${extra}`,
    };
}

/**
 * The WHERE additions every strategy shares: the spec's base clause, the agent and the date window. userId is $1;
 * `likeIdx` is the number of the parameter that follows them (the LIKE text).
 * @param {{ baseClause?: string, agentIdFilter?: boolean }} spec
 * @param {{ agentId?: unknown, startDate?: unknown, endDate?: unknown }} filters
 * @param {string} userId
 * @returns {{ filterParams: unknown[], filterClauses: string, likeIdx: number }}
 */
function filterSql(spec, filters, userId) {
    /** @type {unknown[]} */
    const filterParams = [userId];
    let filterClauses = spec.baseClause ? ` ${spec.baseClause}` : '';
    const add = (/** @type {string} */ clause, /** @type {unknown} */ value) => {
        filterParams.push(value);
        filterClauses += ` AND ${clause} $${filterParams.length}`;
    };
    if (spec.agentIdFilter && filters.agentId) add('c.agent_id =', filters.agentId);
    if (filters.startDate) add('c.updated_at >=', filters.startDate);
    if (filters.endDate) add('c.updated_at <=', filters.endDate);
    return { filterParams, filterClauses, likeIdx: filterParams.length + 1 };
}

/**
 * @param {ConversationSearchSpec} spec
 * @param {ConversationSearchDeps} deps
 * @param {string} userId
 * @param {string} query
 * @param {SearchFilters} filters
 * @param {string | Buffer | null | undefined} encryptionKey  the caller's session DEK, if any
 * @returns {Promise<{ results: any[], searchCtx: any, scope: SearchScope }>}
 */
async function searchConversationRows(spec, deps, userId, query, filters, encryptionKey) {
    const { getAll, resolveCrypto, openTitle, getMessages, decryptMessages } = deps;
    const { table, kind, logTag } = spec;
    const { joins, rowCols, blobCols } = columnsOf(spec);

    // Literal text, like the in-process matching of the encrypted strategies
    // below (`includes`): % and _ in the query are not wildcards.
    const likeQuery = `%${String(query).replace(/[\\%_]/g, '\\$&')}%`;
    const lowerQuery = query.toLowerCase();

    const { filterParams, filterClauses, likeIdx } = filterSql(spec, filters, userId);

    const scanOffset = Math.max(0, Math.floor(Number(filters.scanOffset) || 0));
    /** @type {SearchScope} */
    const scope = { encrypted: false, scanned: 0, truncated: false, nextOffset: scanOffset };

    // ── Strategy A: title OR migrated message content (single JOIN query) ────
    // One row per conversation; when a message matched, the earliest matching
    // one rides along (match_content / match_role) for the snippet.
    const stratA = await getAll(`
        SELECT * FROM (
            SELECT DISTINCT ON (c.id) ${rowCols},
                   CASE WHEN cm.content ILIKE $${likeIdx} THEN cm.content END AS match_content,
                   CASE WHEN cm.content ILIKE $${likeIdx} THEN cm.role END AS match_role
            FROM ${table} c
            ${joins}
            LEFT JOIN conversation_messages cm
                ON cm.conversation_id = c.id ${spec.messageJoin || ''} AND c.messages_migrated = TRUE
            WHERE c.user_id = $1
              AND (c.title ILIKE $${likeIdx} OR cm.content ILIKE $${likeIdx})
              ${filterClauses}
            ORDER BY c.id, (cm.content ILIKE $${likeIdx}) DESC NULLS LAST, cm.seq ASC
        ) hits
        ORDER BY hits.updated_at DESC
        LIMIT 50
    `, [...filterParams, likeQuery]);

    const results = stratA.map(({ match_content: content, match_role: role, ...row }) => withSnippet(row, snippetAround(content, query), role));
    const matchedIds = new Set(results.map(r => r.id));

    // ── Strategy A2: migrated conversations whose content or TITLE is ENCRYPTED ──
    // A sealed title is opaque to ILIKE whether or not the messages were migrated
    // (a chat whose turn failed has a title and no rows), so with titles sealed the
    // scan takes every row; only the message read below needs a migrated one.
    const searchCtx = await resolveCrypto({ userId, encryptionKey });
    if (searchCtx.encryptMessages || searchCtx.encryptTitle) {
        scope.encrypted = true;
        const encMigrated = await getAll(`
            SELECT ${rowCols}
            FROM ${table} c
            ${joins}
            WHERE c.user_id = $1
              ${searchCtx.encryptMessages && !searchCtx.encryptTitle ? 'AND c.messages_migrated = TRUE' : ''}
              ${filterClauses}
            ORDER BY c.updated_at DESC
            LIMIT ${ENCRYPTED_WINDOW} OFFSET ${scanOffset}
        `, filterParams);
        noteWindow(scope, encMigrated.length, scanOffset);
        let added = 0;
        for (const conv of encMigrated) {
            if (matchedIds.has(conv.id)) continue;
            try {
                const title = openTitle(conv.title, conv.id, kind, searchCtx);
                const titleHit = !!title && String(title).toLowerCase().includes(lowerQuery);
                /** @type {{ snippet: string, role: string } | null} */
                let inMessage = null;
                if (!titleHit && searchCtx.encryptMessages && conv.messages_migrated) {
                    inMessage = matchingMessage(await getMessages(conv.id, searchCtx), query);
                }
                if (titleHit || inMessage) {
                    results.push(withSnippet({ ...conv, title }, inMessage?.snippet ?? null, inMessage?.role ?? null));
                    matchedIds.add(conv.id);
                    if (++added >= 50) break;
                }
            } catch (e) {
                // One unreadable conversation must not fail the whole search.
                log.error(`${logTag} Search decrypt error for`, conv.id, '-', /** @type {Error} */ (e).message);
            }
        }
    }

    if (!encryptionKey) {
        // ── Strategy B: non-migrated blobs, no encryption — search in SQL ──
        const stratB = await getAll(`
            SELECT ${blobCols}
            FROM ${table} c
            ${joins}
            WHERE c.user_id = $1
              AND c.messages_migrated = FALSE
              AND c.messages_json ILIKE $${likeIdx}
              ${filterClauses}
            ORDER BY c.updated_at DESC
            LIMIT 50
        `, [...filterParams, likeQuery]);
        for (const { messages_json: blob, ...r } of stratB) {
            if (matchedIds.has(r.id)) continue;
            const inMessage = matchingMessage(messagesOfBlob(blob), query);
            results.push(withSnippet(r, inMessage?.snippet ?? null, inMessage?.role ?? null));
            matchedIds.add(r.id);
        }
    } else {
        // ── Strategy C: non-migrated encrypted blobs — bounded JS fallback ──
        scope.encrypted = true;
        const encCandidates = await getAll(`
            SELECT ${blobCols}
            FROM ${table} c
            ${joins}
            WHERE c.user_id = $1
              AND c.messages_migrated = FALSE
              ${filterClauses}
            ORDER BY c.updated_at DESC
            LIMIT ${ENCRYPTED_WINDOW} OFFSET ${scanOffset}
        `, filterParams);
        noteWindow(scope, encCandidates.length, scanOffset);
        let cAdded = 0;
        for (const conv of encCandidates) {
            if (matchedIds.has(conv.id)) continue;
            try {
                const decrypted = decryptMessages(conv.messages_json || '[]', encryptionKey, conv.id, userId);
                if (decrypted.toLowerCase().includes(lowerQuery)) {
                    const inMessage = matchingMessage(messagesOfBlob(decrypted), query);
                    results.push(withSnippet({ ...conv, messages_json: decrypted }, inMessage?.snippet ?? null, inMessage?.role ?? null));
                    matchedIds.add(conv.id);
                    if (++cAdded >= 50) break;
                }
            } catch (e) {
                log.error(`${logTag} Search decrypt error:`, e);
            }
        }
    }

    if (filters.scope && typeof filters.scope === 'object') Object.assign(filters.scope, scope);
    return { results, searchCtx, scope };
}

/**
 * A result row with its excerpt: the matching message's text when one
 * matched, else null and `match_role: 'title'` (the conversation was found by
 * its title; the client says so in the reader's language).
 * @template {object} R
 * @param {R} row
 * @param {string | null} snippet
 * @param {string | null | undefined} role
 */
function withSnippet(row, snippet, role) {
    return { ...row, snippet, match_role: snippet ? (role || 'user') : 'title' };
}

/**
 * Widen the scope with one in-process window: how many rows it read, and
 * whether it was full (so older conversations exist that it did not read).
 * @param {SearchScope} scope
 * @param {number} read
 * @param {number} offset
 */
function noteWindow(scope, read, offset) {
    scope.scanned = Math.max(scope.scanned, read);
    if (read >= ENCRYPTED_WINDOW) {
        scope.truncated = true;
        scope.nextOffset = offset + ENCRYPTED_WINDOW;
    }
}

/**
 * Newest first, as both stores return search results.
 * @param {{ updated_at: string | number | Date }} a
 * @param {{ updated_at: string | number | Date }} b
 */
function byUpdatedDesc(a, b) {
    return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
}

module.exports = { searchConversationRows, byUpdatedDesc, AGENT_SEARCH, DIRECT_SEARCH, ENCRYPTED_WINDOW };

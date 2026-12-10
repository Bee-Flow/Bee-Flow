// @typecheck strict
/**
 * History merge helpers for conversation edit/retry.
 *
 * Shared by direct chat and the agent runtime: both receive a slim client
 * history on edit/retry and both persist a full replace, so both need the
 * rich DB rows grafted back on or the stored sidecars are destroyed.
 *
 * The client sends a slim history on edit/retry (and on surfaces that never
 * synced a conversation id): attachments are reduced to bare metadata and the
 * content is the PII-restored text. The DB rows are the rich source of truth —
 * they carry the attachment sidecars (extractedText / extractionKey /
 * storageKey) that the historyHydrator needs to keep file content visible to
 * the model, plus timestamps and privacy metadata.
 *
 * Aligning the two is not trivial: messages have no shared stable id (DB rows
 * get a server-side uuid, the client generates its own), and content strings
 * differ wherever PII tokenization rewrote the stored copy ([email_1] in the
 * DB vs the restored address on the client). So alignment anchors on exact
 * role+content matches where possible and falls back to role-ordinal pairing
 * in between — safe because the client history is a strict prefix of the DB
 * message sequence in edit/retry flows.
 */
const { randomUUID } = require('crypto');
const log = require('../../telemetry/log');

// Attachment sidecars read from the stored conversation. Only these (and keys
// under the caller's own users/<id>/ prefix) are re-signed by the history
// hydrator; a sidecar that arrived in a request body is not in this set.
/** @type {WeakSet<object>} */
const persistedSidecars = new WeakSet();

/**
 * Record the attachment sidecars of stored messages as persisted.
 * @param {HistoryMessage[] | null | undefined} messages
 * @returns {HistoryMessage[] | null | undefined} the same array
 */
function markPersistedSidecars(messages) {
    for (const m of Array.isArray(messages) ? messages : []) {
        for (const att of Array.isArray(m?.attachments) ? m.attachments : []) {
            if (att && typeof att === 'object') persistedSidecars.add(att);
        }
    }
    return messages;
}

/** @param {unknown} att */
function isPersistedSidecar(att) {
    return !!att && typeof att === 'object' && persistedSidecars.has(att);
}

/** @typedef {{ role?: string, content?: unknown, attachments?: Array<{ name?: string }>, [k: string]: unknown }} HistoryMessage */

/** @param {HistoryMessage | null | undefined} m */
function _isConvMessage(m) {
    return !!m && (m.role === 'user' || m.role === 'assistant');
}

/**
 * Align a slim client history onto rich DB messages.
 *
 * @param {HistoryMessage[]} clientHistory - messages as sent by the client (user/assistant, ordered)
 * @param {HistoryMessage[]} dbMessages - persisted messages (may include tool/system rows, skipped)
 * @returns {Array<{ client: HistoryMessage, dbMatch: HistoryMessage|null }>} one entry per client message,
 *   in order; dbMatch is null when no plausible counterpart exists (e.g. the
 *   client history is longer than the DB record). Inputs are not mutated.
 */
function alignClientToDb(clientHistory = [], dbMessages = []) {
    const dbConv = (Array.isArray(dbMessages) ? dbMessages : []).filter(_isConvMessage);
    const client = Array.isArray(clientHistory) ? clientHistory : [];
    const matchIdx = new Array(client.length).fill(-1);

    // Pass 1 — anchor on role + exact content (monotonic, no reuse). These
    // survive PII tokenization only when the message contained no PII, which
    // is still the common case and pins the alignment down.
    let cursor = 0;
    for (let i = 0; i < client.length; i++) {
        const c = client[i];
        if (!_isConvMessage(c) || typeof c.content !== 'string') continue;
        for (let j = cursor; j < dbConv.length; j++) {
            if (dbConv[j].role === c.role && dbConv[j].content === c.content) {
                matchIdx[i] = j;
                cursor = j + 1;
                break;
            }
        }
    }

    // Pass 2 — fill the unresolved messages by role-ordinal pairing inside the
    // window between surrounding anchors. Ordinal order is authoritative where
    // content is incomparable (tokenized DB copy vs restored client copy).
    const claimed = new Set(matchIdx.filter(j => j >= 0));
    let prevAnchor = -1;
    for (let i = 0; i < client.length; i++) {
        if (matchIdx[i] >= 0) { prevAnchor = matchIdx[i]; continue; }
        if (!_isConvMessage(client[i])) continue;
        let nextAnchor = dbConv.length;
        for (let k = i + 1; k < client.length; k++) {
            if (matchIdx[k] >= 0) { nextAnchor = matchIdx[k]; break; }
        }
        for (let j = prevAnchor + 1; j < nextAnchor; j++) {
            if (!claimed.has(j) && dbConv[j].role === client[i].role) {
                matchIdx[i] = j;
                claimed.add(j);
                prevAnchor = j;
                break;
            }
        }
    }

    return client.map((c, i) => ({
        client: c,
        dbMatch: matchIdx[i] >= 0 ? dbConv[matchIdx[i]] : null,
    }));
}

/**
 * The stored rows a shorter client history leaves out (an edit or retry): the rows the save of the turn drops
 * (usecases/ai/directChat/finalizeRows.js persistenceBase keeps only the rows the client history aligns to).
 * Empty when the client history is not shorter than the stored one.
 * @param {HistoryMessage[] | null | undefined} clientHistory
 * @param {HistoryMessage[] | null | undefined} dbMessages
 * @returns {HistoryMessage[]}
 */
function rowsLeftOut(clientHistory, dbMessages) {
    const db = Array.isArray(dbMessages) ? dbMessages : [];
    if (!Array.isArray(clientHistory) || clientHistory.length >= db.length) return [];
    const kept = new Set(alignClientToDb(clientHistory, db).map(({ dbMatch }) => dbMatch));
    return db.filter((m) => !kept.has(m));
}

/**
 * Graft persisted attachment sidecars onto a slim client history.
 *
 * The DB sidecar is a strict superset of the client's `{ name, type }` copy,
 * so it is adopted wholesale; content stays the client's (their truncation /
 * edit is authoritative). Defensive: when the client's attachment names
 * disagree with the DB row's, the client copy is kept untouched.
 *
 * @param {HistoryMessage[]} [clientHistory]
 * @param {HistoryMessage[]} [dbMessages]
 * @returns {HistoryMessage[]} a new history array; inputs are not mutated.
 */
function mergeAttachmentSidecars(clientHistory = [], dbMessages = []) {
    return alignClientToDb(clientHistory, dbMessages).map(({ client, dbMatch }) => {
        if (!client) return client;
        if (!dbMatch) return withoutClientResearch(client);
        return withStoredResearch(withStoredModelNote(withStoredFileSelection(withStoredOfficeCards(withStoredToolHistory(withStoredImageRefs(mergeOneSidecar(client, dbMatch), dbMatch), dbMatch), dbMatch), dbMatch), dbMatch), dbMatch);
    });
}

/**
 * A row with no stored match keeps no `swarm` of its own: only a stored snapshot feeds the next run.
 * @param {HistoryMessage} client
 * @returns {HistoryMessage}
 */
function withoutClientResearch(client) {
    if (!('swarm' in client)) return client;
    const { swarm: _client, ...rest } = client;
    return rest;
}

/**
 * The investigation behind an Investigate answer (its `swarm` snapshot): the next run reads the last one's notes
 * (usecases/ai/directChat/research/researchPlan.mts previousNotes). Only the stored, tokenised snapshot is taken: the
 * browser's copy holds restored text, and a client could put anything there.
 * @param {HistoryMessage} merged @param {HistoryMessage} dbMatch
 * @returns {HistoryMessage}
 */
function withStoredResearch(merged, dbMatch) {
    const { swarm: _client, ...rest } = merged;
    const stored = merged.role === 'assistant' && dbMatch.swarm && typeof dbMatch.swarm === 'object' ? dbMatch.swarm : null;
    return stored ? { ...rest, swarm: stored } : rest;
}

/**
 * The note for the model of an answer that lost its ending (usecases/ai/directChat/interruptedTurn.js): the browser's
 * copy holds only the calm line the person reads, and the note is what stops the model doing the work twice. Only the
 * stored note is taken, never the client's.
 * @param {HistoryMessage} merged @param {HistoryMessage} dbMatch
 * @returns {HistoryMessage}
 */
function withStoredModelNote(merged, dbMatch) {
    const { modelNote: _client, ...rest } = merged;
    const note = merged.role === 'assistant' ? modelNoteOf(dbMatch) : null;
    return note === null ? rest : { ...rest, modelNote: note };
}

/** How an answer that lost its ending began, when the note for the model was still stored as its text. */
const INTERRUPTED_NOTE_PREFIX = '[The response was interrupted by an error, but these actions had ALREADY completed';

/**
 * The note for the model of a stored answer that lost its ending: its `modelNote`, or, for a row stored before the
 * note was kept apart, its text. Null for every other row.
 * @param {HistoryMessage | null | undefined} row
 * @returns {string | null}
 */
function modelNoteOf(row) {
    if (!row || row.role !== 'assistant') return null;
    if (typeof row.modelNote === 'string' && row.modelNote) return row.modelNote;
    return row.interrupted === true && typeof row.content === 'string' && row.content.startsWith(INTERRUPTED_NOTE_PREFIX) ? row.content : null;
}

/**
 * The tool calls of an assistant message that made a document (what the stored row's `toolHistory` records), so an
 * edited or regenerated turn still knows the documents the earlier turns of the conversation made
 * (core/documents/aiDocumentScope.js): the browser's copy of a message has no tool history. Only the name, the document
 * and the short result preview are taken; the prompt never reads them.
 * @param {HistoryMessage} merged @param {HistoryMessage} dbMatch
 * @returns {HistoryMessage}
 */
function withStoredToolHistory(merged, dbMatch) {
    if (merged.role !== 'assistant' || Array.isArray(merged.toolHistory) || !Array.isArray(dbMatch.toolHistory)) return merged;
    const made = /** @type {Array<{ name?: unknown, document?: unknown, resultPreview?: unknown }>} */ (dbMatch.toolHistory)
        .filter((t) => t && typeof t === 'object' && typeof t.name === 'string' && (t.document || (typeof t.resultPreview === 'string' && t.resultPreview.includes('"documentId"'))))
        .map((t) => ({ name: t.name, ...(t.document ? { document: t.document } : {}), ...(typeof t.resultPreview === 'string' ? { resultPreview: t.resultPreview.slice(0, 300) } : {}) }));
    return made.length > 0 ? { ...merged, toolHistory: made } : merged;
}

/**
 * The stored images of an assistant message (where each one is stored and its
 * asset reference, never its bytes), so the AI reads their references on the
 * next turn (core/media/imageHistory.mts). The client's copy has none.
 * @param {HistoryMessage} merged @param {HistoryMessage} dbMatch
 * @returns {HistoryMessage}
 */
function withStoredImageRefs(merged, dbMatch) {
    if (merged.role !== 'assistant' || Array.isArray(merged.images) || !Array.isArray(dbMatch.images)) return merged;
    const images = /** @type {Array<{ url?: unknown, ref?: unknown, filename?: unknown }>} */ (dbMatch.images)
        .filter((img) => img && (typeof img.url === 'string' || typeof img.ref === 'string'))
        .map((img) => ({ ...(typeof img.url === 'string' ? { url: img.url } : {}), ...(typeof img.ref === 'string' ? { ref: img.ref } : {}), ...(typeof img.filename === 'string' ? { filename: img.filename } : {}) }));
    return images.length > 0 ? { ...merged, images } : merged;
}

/**
 * The cards of the changed copies an assistant message stored (office_edit: `officeOf`), so a
 * name still finds its latest version when the client's copy of the message lacks them
 * (core/documents/chatFiles.mts). Only the stored cards are taken, never the client's.
 * @param {HistoryMessage} merged @param {HistoryMessage} dbMatch
 * @returns {HistoryMessage}
 */
function withStoredOfficeCards(merged, dbMatch) {
    const isOfficeCard = /** @param {unknown} f */ (f) => !!f && typeof f === 'object' && !!(/** @type {{ officeOf?: unknown }} */ (f).officeOf);
    if (merged.role !== 'assistant' || !Array.isArray(dbMatch.files)) return merged;
    const stored = dbMatch.files.filter(isOfficeCard);
    if (stored.length === 0) return merged;
    const own = Array.isArray(merged.files) ? merged.files.filter((f) => !isOfficeCard(f)) : [];
    return { ...merged, files: [...own, ...stored] };
}

/**
 * What a user message kept of a selection in the file panel (refs and its one-line stub,
 * usecases/ai/directChat/fileSelection.mts), so an edited or regenerated turn still replays the stub
 * after that message and the rewritten conversation keeps it. Only the stored copy is taken, never
 * the client's.
 * @param {HistoryMessage} merged @param {HistoryMessage} dbMatch
 * @returns {HistoryMessage}
 */
function withStoredFileSelection(merged, dbMatch) {
    if (merged.role !== 'user') return merged;
    const { fileSelection: _client, ...rest } = merged;
    const stored = dbMatch.fileSelection;
    return stored && typeof stored === 'object' ? { ...rest, fileSelection: stored } : rest;
}

/**
 * One client message with the DB row's attachment sidecars, as above.
 * @param {HistoryMessage} client @param {HistoryMessage} dbMatch
 * @returns {HistoryMessage}
 */
function mergeOneSidecar(client, dbMatch) {
    const dbAtts = Array.isArray(dbMatch.attachments) ? dbMatch.attachments : [];
    if (dbAtts.length === 0) return client;
    const clientAtts = Array.isArray(client.attachments) ? client.attachments : [];
    if (clientAtts.length > 0) {
        const names = /** @param {Array<{ name?: string }>} atts */ atts => atts.map(a => a?.name || '').sort().join('|');
        if (names(clientAtts) !== names(dbAtts)) {
            log.warn('[HistoryMerge] Client attachments disagree with DB row — keeping client copy');
            return client;
        }
    }
    markPersistedSidecars([dbMatch]);
    return { ...client, attachments: dbAtts };
}

/**
 * Whether OpenAI Responses `previous_response_id` chaining must be disabled
 * for this turn.
 *
 * - Client-supplied history means edit/retry: the provider-side chain would
 *   replay the pre-edit conversation and ignore the truncation.
 * - Attachment context means the model needs the hydrated extractedText
 *   blocks, which a chained request never transmits (it sends only the last
 *   user message) — the file would silently depend on opaque provider state.
 */
function shouldDisableResponsesChaining({ clientHistoryProvided = false, attachmentContext = false } = {}) {
    return !!(clientHistoryProvided || attachmentContext);
}

/**
 * The id of the last stored message a turn was asked on: the last message
 * with an id in the history it read from the database. Null when there is
 * none (a new conversation, or an empty one).
 *
 * @param {HistoryMessage[] | null | undefined} history
 * @returns {string | null}
 */
function historyAnchorId(history) {
    if (!Array.isArray(history)) return null;
    for (let i = history.length - 1; i >= 0; i--) {
        const id = history[i]?.id;
        if (typeof id === 'string' && id) return id;
    }
    return null;
}

// placeTurnRows (where a finished turn's rows go) lives with the store that
// writes them, stores/agent/conversationOrder.mts; re-exported for the routes.
const { placeTurnRows, markOf } = require('../../stores/agent/conversationOrder.mts');

/**
 * How a turn saves its own rows: everything `messages` gained after the stored
 * history it was built from (`storedHistory`, the conversation as read at the
 * start of the turn), placed after that history's last stored message
 * (historyAnchorId). Each row keeps one id across the saves of the turn (an
 * agent turn saves after every tool round, then at its end), so a later save
 * replaces the earlier one instead of adding a copy.
 *
 * The turn's id and the time it was asked are taken HERE, when the turn starts
 * (`turnId`, `askedAt`): turns asked on the same history are stored in the
 * order they were asked, whichever finishes first (placeTurnRows).
 *
 * Null when the turn has no stored history it extends: an edit or retry sends
 * its own history and rewrites the conversation on purpose.
 *
 * The ids are kept beside the message objects, not written onto them: the
 * objects are shared with the prompt array the model sees.
 *
 * @template {{ [key: string]: unknown }} M
 * @param {M[]} messages  the stored history, then the turn's rows (appended as the turn goes)
 * @param {M[] | null | undefined} storedHistory
 * @returns {(<R>(write: (turn: { rows: M[], anchorId: string | null, turnId: string, askedAt: string }) => Promise<R>) => Promise<R>) | null}
 */
function turnSaver(messages, storedHistory) {
    if (!Array.isArray(storedHistory)) return null;
    const anchorId = historyAnchorId(/** @type {HistoryMessage[]} */ (storedHistory));
    const from = storedHistory.length;
    const turnId = randomUUID();
    const askedAt = new Date().toISOString();
    /** @type {WeakMap<object, string>} */
    const ids = new WeakMap();
    return (write) => write({
        rows: messages.slice(from).map((m) => {
            if (typeof m.id === 'string' && m.id) return m;
            let id = ids.get(m);
            if (!id) { id = randomUUID(); ids.set(m, id); }
            return { ...m, id };
        }),
        anchorId, turnId, askedAt,
    });
}

module.exports = {
    modelNoteOf, alignClientToDb, rowsLeftOut, mergeAttachmentSidecars, markPersistedSidecars, isPersistedSidecar, shouldDisableResponsesChaining, historyAnchorId, placeTurnRows, markOf, turnSaver };

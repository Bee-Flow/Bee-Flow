// @typecheck strict
/**
 * Direct Chat prompt assembly: the conversation history. Which history the
 * turn replays (the client's, with the persisted attachment sidecars grafted
 * back, or the persisted rows), appended to the prompt and hydrated so
 * earlier images and files stay visible. Split out of promptAssembly.js;
 * behaviour unchanged.
 */

/** @typedef {import('../../../core/conversation/historyMerge').HistoryMessage} HistoryMessage */
const agentStore = require('../../../stores/agentStore');
const { encryptionOpts } = require('./shared');
const log = require('../../../telemetry/log');

/**
 * Source-of-truth rule:
 *   - If the client sent `history` in the body, use it. This covers brand-new
 *     conversations (no DB row yet) and edit/retry flows where the client has
 *     truncated history before the edit point.
 *   - If `history` is missing/empty AND there is a conversationId, fall back
 *     to the persisted message rows. This eliminates the class of bugs where
 *     the client's in-memory history drifts from the durable record (e.g.
 *     tool messages stripped, page reload).
 * `loadConversation`: the turn's one read of the stored conversation (usecases/ai/directChat/conversationLoad.mts).
 * @param {{ req: import('express').Request, userId: string, conversationId?: string | null, history?: HistoryMessage[], loadConversation?: import('../../../usecases/ai/directChat/conversationLoad.mts').ConversationLoader | null }} params
 */
async function resolveHistory({ req, userId, conversationId, history, loadConversation = null }) {
    const readStored = () => /** @type {Promise<any>} */ (loadConversation?.(conversationId)
        ?? agentStore.getDirectConversation(/** @type {string} */ (conversationId), userId, { restore: false, ...encryptionOpts(req) }));
    let resolvedHistory = Array.isArray(history) ? history : null;
    // Whether the CLIENT supplied history this turn (edit/retry, or a surface
    // that never synced its conversation id), captured before the DB fallback
    // reassigns resolvedHistory. Also drives the OpenAI Responses chaining
    // guard: a provider-side chain would replay the pre-edit conversation and
    // ignore the client's truncation.
    const clientHistoryProvided = !!(resolvedHistory && resolvedHistory.length > 0);
    // The stored rows a shorter client history leaves out (an edit or retry): the save of the turn drops them, and
    // the Documents versions they made are not where the turn starts from (core/documents/libraryChatFiles.mts).
    /** @type {HistoryMessage[]} */
    let leftOutRows = [];
    if (clientHistoryProvided && resolvedHistory && conversationId) {
        // Client copies strip attachment sidecars to {name, type}. Graft the
        // persisted sidecars (extractedText / extractionKey / storageKey) back
        // onto the client history so the hydrator can re-inject real file
        // content instead of a bare "[File previously attached]" placeholder.
        try {
            const { mergeAttachmentSidecars, rowsLeftOut } = require('../../../core/conversation/historyMerge');
            const persisted = await readStored();
            if (persisted && Array.isArray(persisted.messages) && persisted.messages.length > 0) {
                leftOutRows = rowsLeftOut(resolvedHistory, persisted.messages);
                resolvedHistory = mergeAttachmentSidecars(resolvedHistory, persisted.messages);
            }
        } catch (mergeErr) {
            log.warn('[DirectChat] Attachment sidecar merge failed:', /** @type {Error} */ (mergeErr).message);
        }
    }
    if ((!resolvedHistory || resolvedHistory.length === 0) && conversationId) {
        try {
            // restore:false keeps [email_N] tokens in the history handed to the
            // model on follow-up turns so PII never re-leaks into its context.
            // UI fetch paths still default to restore:true.
            const persisted = await readStored();
            if (persisted && Array.isArray(persisted.messages) && persisted.messages.length > 0) {
                // Rows read from the conversation itself: their attachment
                // sidecars may be re-signed by the hydrator.
                const { markPersistedSidecars } = require('../../../core/conversation/historyMerge');
                resolvedHistory = /** @type {HistoryMessage[]} */ (markPersistedSidecars(persisted.messages));
                log.info(`[DirectChat] No client history — loaded ${resolvedHistory.length} persisted messages from DB`);
            }
        } catch (loadErr) {
            log.warn('[DirectChat] Failed to load persisted history:', /** @type {Error} */ (loadErr).message);
        }
    }
    return { resolvedHistory, clientHistoryProvided, leftOutRows };
}

/**
 * A user message sent with a selection in the file panel reads back with its one-line stub
 * ("[Selection: Deck.pptx v3, 2 items on slide 4]"), so a later "a bit bigger" still knows what "it" was.
 * @param {HistoryMessage} msg
 */
function withSelectionStub(msg) {
    const stub = /** @type {{ stub?: unknown } | undefined} */ (msg.fileSelection)?.stub;
    return msg.role === 'user' && typeof stub === 'string' && stub && typeof msg.content === 'string' ? `${msg.content}\n${stub}` : msg.content;
}

/**
 * One stored or sent message as the model reads it back. An answer that lost its ending
 * (usecases/ai/directChat/interruptedTurn.js) reads back as its note for the model, not as the calm line the person
 * sees.
 * @param {HistoryMessage} msg
 * @returns {HistoryMessage}
 */
function historyEntry(msg) {
    const note = require('../../../core/conversation/historyMerge').modelNoteOf(msg);
    /** @type {HistoryMessage} */
    const entry = { role: msg.role, content: note ?? withSelectionStub(msg) };
    // Client history cannot authorize reads of provider files. Hosted media
    // references belong to the current turn and may already have expired.
    if (Array.isArray(entry.content)) {
        entry.content = entry.content.filter(part => part?.type !== 'input_video_reference'
            && !(part?.type === 'input_audio' && part.file_id));
    }
    if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
        entry.attachments = msg.attachments;
    }
    // Generated images: the hydrator turns them into reference lines the AI can reuse.
    if (msg.role === 'assistant' && Array.isArray(msg.images) && msg.images.length > 0) {
        entry.images = msg.images;
    }
    return entry;
}

/**
 * Append the history to `messages`, preserving the `attachments` sidecar so
 * the hydrator can rebuild multimodal content (images stay visible across
 * turns). Stripping sidecar fields here would make the AI "lose"
 * uploaded images one turn after the upload.
 * `filesOnDemand`: earlier files leave a stub and are read with read_file
 * (core/agentRuntime/historyHydrator.js); false replays them as before.
 * @param {HistoryMessage[]} messages
 * @param {HistoryMessage[] | null} resolvedHistory
 * @param {string} userId
 * @param {{ filesOnDemand?: boolean }} [opts]
 */
async function appendHistory(messages, resolvedHistory, userId, { filesOnDemand = false } = {}) {
    if (!(resolvedHistory && resolvedHistory.length > 0)) return;
    for (const msg of resolvedHistory) {
        if (msg.role === 'user' || msg.role === 'assistant') messages.push(historyEntry(msg));
    }
    try {
        const { hydrateHistoryAttachments } = require('../../../core/agentRuntime/historyHydrator');
        await hydrateHistoryAttachments(messages, { userId, skipLast: false, filesOnDemand });
    } catch (hydrateErr) {
        log.warn('[DirectChat] History hydration failed:', /** @type {Error} */ (hydrateErr).message);
    }
}

module.exports = { resolveHistory, appendHistory };

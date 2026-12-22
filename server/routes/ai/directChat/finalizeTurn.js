// @typecheck
/**
 * Direct Chat — end-of-turn finalization after the streamed rounds are done:
 * untokeniser flush + display-segment join, the empty-response guard with the
 * Claude no-thinking auto-retry, PII token restoration for display, the regex
 * guard on agent output (finalizeContent.js), conversation persistence (user +
 * assistant rows with privacy metadata, media, drafts, tool history,
 * session-skill snapshots and meta; finalizeRows.js), the shared-thread feed
 * event, title generation and the background memory extraction
 * (finalizeAftercare.js).
 *
 * `clearInterruptedTurnHook` bridges the handler-scoped interrupted-turn hook
 * (a `let` the route's outer catch reads): once the turn is durably recorded
 * it must be cleared on the CALLER's binding, so the caller passes a setter.
 *
 * No request schema lives here: this file declares no route. The one body value
 * it reads, `memoryWriteEnabled`, arrives through POST /chat/direct/stream
 * (streamTurn.js) and is typed by that route's schema (./turnSchema.js).
 */

const agentStore = require('../../../stores/agentStore');
const { encryptionOpts, emitThreadEvent } = require('./shared');
const log = require('../../../telemetry/log');
const {
    settleStreamedContent, emitRawResponse, restoreForDisplay, applyOutputRegexGuard, withPersonWords, guardEmptyResponse,
} = require('../../../usecases/ai/directChat/finalizeContent');
const { persistenceBase, turnAnchorId, buildUserRow, resolveTokenisationInfo, buildAssistantRow, buildUpdateMeta } = require('../../../usecases/ai/directChat/finalizeRows');
const { webSearchesSettled } = require('../../../core/webSearch/searchCard.mts');
const { placeTurnRows, markOf } = require('../../../core/conversation/historyMerge');
const { scheduleTitle, extractTurnMemories } = require('./finalizeAftercare');
const { bestEffort } = require('../../../utils/bestEffort');

/**
 * ATTACHED KNOWLEDGE BASES. What is stored is `usableKbIds`: the ids
 * promptAssembly ran through kbVisibility + usage_contexts, never the raw
 * list the client named, so the column is by construction a subset of what
 * this person was authorised to search, and a guessed uuid never lands in it.
 *
 * It is rewritten on EVERY turn, including to `[]`. Absent or empty on the
 * request means NO knowledge bases exactly as it does at retrieval: today's
 * clients omit the key when nothing is ticked, and "leave the stored list
 * alone" would leave a picker showing bases the answer did not use. The
 * stored list is "what the last turn actually searched". Returns the convId
 * (created here when the turn has none yet).
 */
async function ensureConversationWithKbs({ convId, userId, modelTier, usableKbIds, validProjectId, send }) {
    const attachedKbIds = Array.isArray(usableKbIds) ? usableKbIds : [];
    if (!convId) {
        const conv = await agentStore.createDirectConversation(userId, modelTier || 'fast', attachedKbIds, validProjectId);
        send('conversation_created', { conversationId: conv.id });
        return conv.id;
    }
    // Owner-scoped inside the store (`AND user_id = $n`): a project EDITOR
    // posting into somebody else's shared thread does NOT get to rewrite the
    // owner's attachment list. Their write matches no row and returns false,
    // which is the safe direction and is not an error.
    try {
        await agentStore.setDirectConversationKnowledgeBases(convId, attachedKbIds, userId);
    } catch (kbErr) {
        log.warn('[DirectChat] Failed to persist attached knowledge bases:', /** @type {Error} */ (kbErr).message);
    }
    return convId;
}

/**
 * Save the user + assistant rows and the meta, clear the interrupted-turn
 * hook, tell the shared thread, remember the tier pick and schedule the
 * title. Returns the pending title promise (or null).
 */
async function persistTurn(t, conv) {
    const { req, send, userId, convId, modelTier, history, _sharedThread, clearInterruptedTurnHook, turnMark } = t;
    // The late pictures of this turn's web searches, so the stored answer has them (each search has its own deadline).
    await webSearchesSettled(t.webSearches);
    const userSave = buildUserRow(t);
    require('../../../usecases/ai/directChat/oneSpaceOffice.mts').markOfficeRow(req, convId, userSave);
    const tokenisationInfo = resolveTokenisationInfo(t);
    // `lengthLimited`: the answer stopped at the output cap, and the notice under it survives a reload.
    const turnRows = [userSave, { ...buildAssistantRow({ ...t, tokenisationInfo }), ...(turnMark?.turnId ? { id: turnMark.turnId } : {}), ...(t.lengthLimited ? { lengthLimited: true } : {}) }];
    const anchorId = turnAnchorId(t);
    // Right after the message this turn was asked on: another turn on this
    // conversation may have finished while this one ran (see placeTurnRows).
    const savedMessages = placeTurnRows(persistenceBase(history, conv.messages || []), turnRows, anchorId, markOf({ turnId: turnMark?.turnId, turnAskedAt: turnMark?.askedAt }));

    // Save with metadata for OpenAI response chaining + compaction. A turn
    // that extends the stored history saves only its own rows, under the
    // conversation's row lock; client history (edit/retry, a new chat), a
    // shared thread and a legacy-blob conversation write the whole array.
    const meta = buildUpdateMeta(t);
    const placed = anchorId !== null
        && await agentStore.placeDirectConversationTurn(convId, { rows: turnRows, anchorId, ...turnMark }, userId, meta, encryptionOpts(req));
    if (!placed) await agentStore.updateDirectConversation(convId, savedMessages, userId, meta, encryptionOpts(req));
    // Turn is durably recorded: a later throw (title generation etc.) must
    // not append a duplicate user/assistant pair via the hook.
    clearInterruptedTurnHook();

    // Only NOW tell the project, after the rows are committed. Firing earlier
    // would wake other members into reading a thread that does not yet
    // contain the turn they were told about.
    if (_sharedThread) {
        await emitThreadEvent(_sharedThread.projectId, {
            kind: 'message.created',
            actorId: userId,
            targetType: 'conversation',
            targetId: convId,
        });
    }
    // Persist the user's tier selection so a refresh restores the picker to
    // what they last chose ("auto" stays "auto"); otherwise model_tier is
    // frozen at creation and never reflects mid-conversation switches.
    if (modelTier) {
        await agentStore.updateDirectConversationModelTier(convId, modelTier, userId).catch((e) => bestEffort('routes/ai/directChat/finalizeTurn:persistTurn', e));
    }
    // Memory extraction runs ONCE per turn, at the tail of
    // finalizeDirectChatTurn (a second extraction from here would mean two fast-tier
    // calls and two dedupe-then-insert races).
    // Returned wrapped: an async function that returns a promise adopts it,
    // and the caller's await would then wait for the title model call.
    return scheduleTitle({ ...t, conv, savedMessages, send });
}

/**
 * The end of an incognito turn: the empty-response guard, and nothing stored.
 * @param {Turn} turn
 * @param {{ fullContent: string, displayContent: string }} content
 */
async function finalizeIncognitoTurn(turn, content) {
    const { displayContent } = await guardEmptyResponse({ ...turn, convId: null, ...content });
    turn.clearInterruptedTurnHook?.();
    return { convId: null, pendingTitle: null, displayContent };
}

/**
 * `turn` is the TurnState (./turnState.js) that every phase of this turn
 * shares. `fullContent` (stored, tokenised) and `displayContent` (shown) are
 * settled first; then the turn is persisted and the aftercare scheduled.
 */
async function finalizeDirectChatTurn(turn) {
    const { send, generatedFiles = [] } = turn;
    let fullContent = settleStreamedContent(turn);
    emitRawResponse({ fullContent, orgShield: turn.orgShield, tokenisationInfo: turn._assistantTokenisationInfo, send });
    // `displayContent` is used for: SSE content_replace, regex agent-output
    // check, memory extraction, title generation.
    let displayContent = restoreForDisplay({ fullContent, convId: turn.convId, piiTokenMap: turn.piiTokenMap, send });
    ({ fullContent, displayContent } = applyOutputRegexGuard({ fullContent, displayContent, regexConfig: turn.regexConfig, send }));
    ({ fullContent, displayContent } = withPersonWords({ fullContent, displayContent, send }));
    // Content moderation on agent output was removed when the Azure Content
    // Safety backend was dropped. PII detection still runs on the user input;
    // output is streamed through `untokeniseStream`, which restores PII
    // tokens to real values for display.

    // Incognito (core/conversation/incognito.mts): the answer is settled and
    // shown, and nothing is kept: no row, no title, no memory extraction.
    if (turn.incognito) return finalizeIncognitoTurn(turn, { fullContent, displayContent });

    const convId = await ensureConversationWithKbs(turn);
    // Streamed images: the stored answer names those uploaded by now and keeps the others' bytes; each upload is
    // recorded for the conversation when it finishes. Nothing here waits for one.
    require('../../../usecases/ai/directChat/streamedImageUploads.mts').recordImageUploads(turn.imageUploads, convId);
    ({ fullContent, displayContent } = await guardEmptyResponse({ ...turn, convId, fullContent, displayContent }));

    // Title generation runs in the background; the promise is handed back so
    // the route can hold the SSE open briefly for the `title` event without
    // making `done` wait for a second model call.
    let pendingTitle = null;
    const conv = await agentStore.getDirectConversation(convId, turn.userId, encryptionOpts(turn.req));
    if (conv) {
        ({ pendingTitle } = await persistTurn({ ...turn, convId, fullContent, generatedFiles }, conv));
    }
    await extractTurnMemories({ ...turn, convId });
    return { convId, pendingTitle, displayContent };
}

module.exports = { finalizeDirectChatTurn };

/** @typedef {ReturnType<typeof import('./turnState').createTurnState>} Turn */

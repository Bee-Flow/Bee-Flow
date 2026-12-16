// @typecheck strict
/**
 * Direct Chat — the streaming turn (POST /chat/direct/stream).
 *
 * This file holds the route handler's spine: the SSE lifecycle, the input
 * gates and their chat-signal count, the interrupted-turn hook, and the outer
 * catch/finally that releases the shared-thread turn lock. Everything else is
 * a phase beside it in this folder, called in pipeline order and sharing one
 * TurnState: turnSetup, turnPhases (toolStackAssembly,
 * promptAssembly, sharedThreadLock, sessionSkillSetup, stageModelSwap,
 * attachmentIntake), inputGates, compactionPhase, chatOptions, toolLoopSetup
 * and toolLoopRounds (the two tool-calling loops, the volatile-block layout,
 * stepMachine, toolRefresh, toolContext, streamCallbacks, toolResultEvents,
 * turnUsage) and finalizeTurn. An Investigate turn (the `swarm` tier) runs the
 * same pipeline with a research phase between the chat options and the tool
 * loop (usecases/ai/directChat/research/researchPhase.mts); the tool loop then
 * writes the answer.
 */

/** @typedef {ReturnType<typeof import('./turnState').createTurnState>} Turn */
/** @typedef {(reason: string, error?: unknown) => Promise<string | null>} InterruptedTurnPersister */
const express = require('express');
const log = require('../../../telemetry/log');
const router = express.Router();
const agentStore = require('../../../stores/agentStore');
// Org-health capture — fire-and-forget emits for the silent chat-killers
// (provider config/stream failures, DLP hard blocks) plus a success-side
// resolve so the dashboard self-heals once an org's chats work again.
const orgHealth = require('../../../services/orgHealth');
const { encryptionOpts, emitThreadEvent } = require('./shared');
const { emitPhase, emitPhaseEnd } = require('../../../core/agentRuntime/phaseEvents');
const { openSse } = require('../../../core/http/sseHelpers');
const { browserZone } = require('../../../core/llm/clock');

// requireAuth is the canonical gate from auth/permissions (verifies the
// user still exists in the DB, cached 5s, and destroys deleted-user sessions).
const { requireAuth } = require('../../../auth/permissions');
const { spendLimiter } = require('../../../utils/perUserRateLimit');

// The turn's pipeline phases. They share one mutable TurnState instead of
// the handler's own bindings.
const { createTurnState } = require('./turnState');
const { takeOneSpacePage } = require('../../../core/conversation/oneSpacePage.mts');
const { takeOfficeRequest, limitToOffice, markOfficeRow } = require('../../../usecases/ai/directChat/oneSpaceOffice.mts');
const { addOneSpaceContext } = require('../../../usecases/ai/directChat/oneSpaceContext.mts');
const { resolveTurnSetup } = require('./turnSetup');
const { runSetupPhases } = require('./turnPhases');
const { nameNewChat } = require('./finalizeAftercare');
const { runInputGates } = require('./inputGates');
const { countDirectTurn } = require('./chatSignalsTurn');
const { compactConversation } = require('../../../usecases/ai/directChat/compactionPhase');
const { buildChatOptions } = require('../../../usecases/ai/directChat/chatOptions');
const { prepareToolLoop } = require('./toolLoopSetup');
const { createToolContextFactory } = require('./toolContext');
const research = require('../../../usecases/ai/directChat/research/researchPhase.mts');
const { assertResearchAllowed } = require('../../../usecases/ai/directChat/research/researchGate.mts');
const { runToolLoop } = require('./toolLoopRounds');
const { logTurnTiming } = require('../../../usecases/ai/directChat/turnTiming.mts');
const { toFriendlyTurnError } = require('../../../usecases/ai/directChat/turnErrors');
const { finalizeDirectChatTurn } = require('./finalizeTurn');
const { endWithCalmLine } = require('../../../usecases/ai/directChat/interruptedTurn');
const { finishTurnLogs, failTurnLogs } = require('../../../core/kb/queryLog/hook.mts');
const { validate } = require('../../../core/http/validate');
// Typed, not closed: see the header of ./turnSchema.js.
const { DirectTurnBody } = require('./turnSchema');
const { fallback, ignoreGone } = require('../../../utils/bestEffort');
const { sessionUser } = require('../../../core/http/sessionUser');
const incognitoRules = require('../../../core/conversation/incognito.mts');

const TITLE_HOLD_MS = 15_000;

/**
 * The interrupted-turn hook. Armed once the tool loop starts, disarmed after
 * the successful final save. When the turn dies in between while a
 * side-effecting tool already ran, the failure exits call it so the DB
 * records what happened; otherwise the next turn's model re-runs the side
 * effect (duplicate issues, double emails, ...).
 */
/**
 * @param {Turn} turn
 * @returns {InterruptedTurnPersister}
 */
function makeInterruptedTurnPersister(turn) {
    const { req, userId } = turn;
    /** @param {string} reason @param {unknown} [error] */
    return async (reason, error) => {
        try {
            const { buildInterruptedTurnMessages, interruptedLine } = require('../../../usecases/ai/directChat/interruptedTurn');
            const { turnAnchorId } = require('../../../usecases/ai/directChat/finalizeRows');
            const { placeTurnRows } = require('../../../core/conversation/historyMerge');
            const { personLocale } = require('../../../i18n/personLocale.mts');
            const { translate } = require('../../../i18n/translate');
            const anchorId = turnAnchorId(turn);
            const visibleLine = await interruptedLine({ files: turn.generatedFiles, error, locale: await personLocale(req, userId), translate });
            // This turn's own two rows (null: nothing side-effecting ran).
            const rows = buildInterruptedTurnMessages({
                baseMessages: [],
                tokenizedMessage: turn.tokenizedMessage,
                persistedAttachments: turn.persistedAttachments,
                toolHistory: turn.collectedToolHistory,
                errorNote: reason,
                visibleLine,
                partialContent: turn.fullContent,
                files: turn.generatedFiles,
            });
            if (!rows) return null;
            markOfficeRow(req, turn.convId, rows[0]);
            // Incognito: there is no conversation to record it in, and none is made for it.
            if (turn.incognito) return visibleLine;
            // Saved under the row lock like a finished turn
            // (finalizeTurn.persistTurn); the whole array only where that does
            // not apply. meta null → meta_json stays untouched. Not incognito
            // (returned above), so the attachment intake made the conversation.
            if (anchorId !== null && await agentStore.placeDirectConversationTurn(/** @type {string} */ (turn.convId), { rows, anchorId, ...turn.turnMark }, userId, null, encryptionOpts(req))) return visibleLine;
            const convNow = await agentStore.getDirectConversation(turn.convId, userId, encryptionOpts(req));
            await agentStore.updateDirectConversation(turn.convId, placeTurnRows(convNow?.messages || [], rows, anchorId), userId, null, encryptionOpts(req));
            return visibleLine;
        } catch (e) {
            log.warn('[DirectChat] Interrupted-turn persistence failed:', /** @type {Error} */ (e).message);
            return null;
        }
    };
}

/**
 * The input gates, then the chat-signal count. Returns false when a gate
 * ended the stream.
 * @param {Turn} turn
 * @param {{ message?: string | null, attachments?: unknown[] | null }} input
 */
async function runGates(turn, { message, attachments }) {
    const { req, res, send, userId } = turn;
    // Chat signals: the gates fill this in with what they decided.
    /** @type {Parameters<typeof countDirectTurn>[0]['chatSignal']} */
    const chatSignal = { pii: {}, dlp: null, allowlistedHosts: [] };
    const inputGates = await runInputGates({
        req, res, send, userId, convId: turn.convId, message, messages: turn.messages, modelId: turn.modelId,
        config: turn.config, hasAttachments: !!(attachments && attachments.length > 0),
        volatileMessage: turn.volatileMessage, chatSignal,
    });
    // Reached on a normal return AND on every gate that ended the stream
    // (undefined); a throw skips it, so an unexpected error is never
    // counted. Fire-and-forget: see ./chatSignalsTurn.js.
    countDirectTurn({ req, userId, chatSignal, config: turn.config });
    if (!inputGates) return false;
    Object.assign(turn, inputGates);
    return true;
}

/**
 * The title is generated in the background (finalizeTurn). `done` has gone
 * out and the client ends its busy state on it (useChatEngine onDone); keep the socket open long enough
 * for the `title` event to ride along, bounded, because the title is a
 * nicety and the slot behind it may be busy. After the bound, `send` is a
 * no-op on the ended response and the title is still persisted.
 * @param {Promise<unknown> | null | undefined} pendingTitle
 */
async function holdForTitle(pendingTitle) {
    if (!pendingTitle) return;
    await Promise.race([
        pendingTitle.catch((e) => fallback('routes/ai/directChat/streamTurn:holdForTitle', e)),
        new Promise(resolve => { const t = setTimeout(resolve, TITLE_HOLD_MS); if (t.unref) t.unref(); }),
    ]);
}


/** The composer's Image switch: true on, false off, null when the client has no such switch. */
const imageSwitchOf = (/** @type {unknown} */ value) => (typeof value === 'boolean' ? value : null);

/**
 * A failed turn: quiet on a client cancel, otherwise org-health + persist + error event.
 * @param {Partial<Error>} error
 * @param {{ turn: Turn, clientAbort: AbortController, persistInterruptedTurn: InterruptedTurnPersister | null }} ctx
 */
async function handleTurnError(error, { turn, clientAbort, persistInterruptedTurn }) {
    const { req, res, send } = turn;
    // The user pressed stop: the socket is gone, there is nobody to tell, and
    // this is not an outage; reporting it as one would poison the org-health
    // signal with every cancelled answer.
    if (turn.clientGone || error?.name === 'AbortError' || clientAbort.signal.aborted) {
        log.info('[DirectChat] turn cancelled by the client');
        try { if (!res.writableEnded) res.end(); } catch (err) { ignoreGone('routes/ai/directChat/streamTurn:endCancelled', err); }
        return;
    }
    log.error('[DirectChat] Stream error:', error);
    // Org-health: surface the failed stream per org. The Error instance is
    // routed through core/errorSanitizer inside the emitter: raw provider
    // payloads (which can echo keys/content) are never stored.
    orgHealth.problem('chat.provider_error', {
        orgId: turn.userOrgForTiers || null, source: 'directChat', req,
        meta: {
            modelId: turn.modelId,
            provider: turn.config?.providerName || turn.config?.providerType || null,
            // Always an Error instance → always sanitized via errorSanitizer.
            error: (error instanceof Error) ? error : new Error(String(error?.message || error || 'unknown')),
        },
    });
    const raw = String(error?.message || error || '');
    const friendly = toFriendlyTurnError(raw);
    const line = persistInterruptedTurn ? await persistInterruptedTurn(friendly, error) : null;
    // The work landed and only the answer was lost: the turn ends on one calm line, not on an error.
    if (line && endWithCalmLine(turn, line)) return;
    try {
        if (!res.writableEnded) {
            send('error', { error: friendly, raw });
        }
    } catch (sendErr) {
        log.warn('[DirectChat] Failed to send SSE error event:', /** @type {Error} */ (sendErr).message);
    }
}

/**
 * Release the turn even on a crash or an abort: a lock that outlived its run
 * would block the thread for its full TTL. Scoped to the run id so a late
 * release cannot free a turn someone else has since claimed. The try starts
 * at the `if`, not inside it: anything that throws here would otherwise skip
 * the res.end() and leave the client holding a stream the server never closes.
 * @param {Turn} turn
 */
async function releaseTurn(turn) {
    const { res, userId } = turn;
    turn.research?.release();
    try {
        if (turn._turnLock) {
            await require('../../../stores/conversationLockStore').releaseTurn(turn._turnLock);
            if (turn._sharedThread) {
                await emitThreadEvent(turn._sharedThread.projectId, {
                    kind: 'run.finished', actorId: userId,
                    targetType: 'conversation', targetId: turn._turnLock.conversationId,
                });
            }
        }
    } catch (e) {
        log.warn('[DirectChat] turn release failed:', /** @type {Error} */ (e).message);
    }
    try { if (!res.writableEnded) res.end(); } catch (err) { ignoreGone('routes/ai/directChat/streamTurn:endReleased', err); }
}

/**
 * Investigate (the `swarm` tier) is a beta: a 403 for a person without it, before anything of the turn runs.
 * @param {import('express').Request} req
 * @param {string} userId
 * @param {unknown} modelTier
 */
async function assertResearchTier(req, userId, modelTier) {
    if (modelTier === 'swarm') await assertResearchAllowed(req, userId);
}

/**
 * The turn's setup: for Investigate first a free slot for this person (else a `research_busy` error and nothing
 * else), then the setup phases. False when the response already ended.
 * @param {Turn} turn
 * @param {Parameters<typeof runSetupPhases>[1]} body
 * @returns {Promise<boolean>}
 */
async function startTurn(turn, body) {
    if (research.isResearchTurn(turn) && !(await research.openResearch(turn))) return false;
    return runSetupPhases(turn, body);
}

/**
 * Add shared context only after privacy checks, title generation and compaction.
 * Investigate runs separately and can end its own response before the tool loop.
 * @param {Turn} turn
 * @param {ReturnType<typeof takeOneSpacePage>} page
 * @returns {Promise<boolean>}
 */
async function chatOptionsAndResearch(turn, page) {
    if (page) await addOneSpaceContext(turn, page);
    const document = limitToOffice(turn);
    buildChatOptions(turn);
    if (page || document) {
        Object.assign(turn.chatOptions, { store: false });
        return true;
    }
    if (!research.isResearchTurn(turn)) return true;
    return (await research.runResearchPhase(turn, { makeToolContext: createToolContextFactory(turn) })) !== 'ended';
}

// ─── Streaming Direct Chat ───────────────────────────────────────

// Turns per user per minute: every one is a model call. DIRECT_CHAT_RPM sets
// it (0 = no limit); the default is far above what a person types.
const directChatLimiter = spendLimiter({ env: 'DIRECT_CHAT_RPM', fallback: 60, name: 'direct-chat' });

router.use(require('./oneSpaceReceipts'));

router.post('/chat/direct/stream', requireAuth, directChatLimiter, validate({ body: DirectTurnBody }), async (req, res) => {
    const requestStartedAt = Date.now();
    // Incognito: refused combinations are a 400 before anything runs; memory
    // is switched off on the request itself (core/conversation/incognito.mts).
    await takeOfficeRequest(req);
    const oneSpacePage = takeOneSpacePage(req);
    incognitoRules.assertIncognitoRequest(req.body, 'direct');
    incognitoRules.applyIncognitoPolicy(req.body, 'direct');
    const incognito = incognitoRules.isIncognito(req.body);
    const { message, conversationId, modelTier, history, attachments, imageGenSettings, nanoBananaSettings, disabledMedia, webSearchEnabled = true, notebookspaceContent, notebookspaceSelection, notebookspaceAvailable, sidePanelWebpage, sidePanelDocument, projectId, timezone, systemPrompt: requestSystemPrompt, activeSkillIds, reasoningEffort: requestReasoningEffort, knowledgeBaseIds: requestedKbIds, planExecution: webpagePlanExecution, createImage, browseWebEnabled, fileSelection, askFormUi, formAnswers, a2uiUi, a2uiAction } = req.body;
    const userId = sessionUser(req).id;

    if (!message && (!attachments || attachments.length === 0)) {
        return res.status(400).json({ error: 'Message or attachments required' });
    }

    await assertResearchTier(req, userId, modelTier);
    const turnSetup = await resolveTurnSetup({ req, res, userId, message, modelTier, conversationId, attachments });
    if (!turnSetup) return;

    // resolveTurnSetup opened the stream (with its keep-alive, BFSF-221) before
    // the slow classification and provider lookup. Best-effort side channels
    // (title generation, memory extraction) outlive the turn; openSse's send is
    // a no-op after end(), because a write after end() raises on the response
    // and, unhandled, takes the process down.
    const { send } = turnSetup.sse || openSse(res, { heartbeat: true });
    // STOP. The composer's stop button aborts the browser's fetch, which closes
    // this response — and until 2026-09-16 nothing here listened, so the turn
    // ran to the end: every tool round, every token. On a single-slot local
    // llama.cpp that is the worst case, because the slot stays busy and the
    // NEXT message queues behind the answer the user just cancelled.
    //
    // `writableEnded` tells a normal completion apart from a cancel: the close
    // that follows our own res.end() must not be reported as a client stop.
    const clientAbort = new AbortController();
    const body = {
        message, conversationId, modelTier, history, attachments, imageGenSettings, nanoBananaSettings,
        disabledMedia, webSearchEnabled, notebookspaceContent, notebookspaceSelection, notebookspaceAvailable,
        // A browser on a machine set to UTC says nothing about its person's day (core/llm/clock.js browserZone).
        sidePanelWebpage, sidePanelDocument, projectId, timezone: browserZone(timezone), requestSystemPrompt, activeSkillIds, requestReasoningEffort,
        requestedKbIds, webpagePlanExecution, incognito,
        // The composer's Image switch: true on, false off (no image tool then), null from a client without it.
        createImage: imageSwitchOf(createImage), browseWebEnabled, fileSelection,
        askFormUi: askFormUi === true, formAnswers,
        a2uiUi: a2uiUi === true, a2uiAction,
    };
    // The schema leaves the lists' items open; createTurnState reads them as it always has.
    const turn = createTurnState(/** @type {Parameters<typeof createTurnState>[0]} */ ({ req, res, send, clientAbort, userId, requestStartedAt, ...body }));
    Object.assign(turn, turnSetup);
    res.on('close', () => {
        if (res.writableEnded) return;
        turn.clientGone = true;
        log.info('[DirectChat] client disconnected — aborting the generation');
        try { clientAbort.abort(); } catch (err) { ignoreGone('routes/ai/directChat/streamTurn:abortOnClose', err); }
    });

    // Emit on every turn so the "How I got this answer" panel always knows
    // which concrete model produced this reply, including for fixed tiers.
    // `fromAuto` distinguishes the case where the classifier picked the tier
    // (we want to show "Auto → Fast (gpt-5-mini)") from a user-pinned choice.
    send('model_selected', { tier: turn.resolvedTier, modelId: turn.modelId, fromAuto: modelTier === 'auto' });
    emitPhase(send, 'model_resolved', turn.modelId);
    emitPhaseEnd(send, 'model_resolved');

    // The interrupted-turn hook (see makeInterruptedTurnPersister). Declared
    // here, outside the try, because the catch below reads it.
    /** @type {InterruptedTurnPersister | null} */
    let _persistInterruptedTurn = null;

    try {
        if (!(await startTurn(turn, body))) return;
        if (!(await runGates(turn, { message, attachments }))) return;
        // A chat this turn created is named after its first message now, not after a model answered.
        await nameNewChat(turn, { createdThisTurn: !conversationId });
        await compactConversation(turn);
        // ─── Tool calling loop via unified adapter.chat() ──────────
        if (!(await chatOptionsAndResearch(turn, oneSpacePage))) return;

        const loop = await prepareToolLoop(turn, {
            notebookspaceContent,
            armInterruptedTurnHook: () => { _persistInterruptedTurn = makeInterruptedTurnPersister(turn); },
        });
        if (!(await runToolLoop(turn, loop, () => _persistInterruptedTurn, !!oneSpacePage))) return;
        // Investigate: the citations checked and the run stored as done (nothing without a run).
        research.finishResearch(turn);

        // The interrupted-turn hook is the handler's own `let` (the outer
        // catch reads it), so finalize clears it through this setter.
        turn.clearInterruptedTurnHook = () => { _persistInterruptedTurn = null; };
        const finalized = await finalizeDirectChatTurn(turn);
        turn.convId = finalized.convId;
        // KB query log: the final answer goes to every search of this turn (fire and forget).
        finishTurnLogs(turn.queryLogs, {
            outcome: 'answered', answer: finalized.displayContent || turn.fullContent, model: turn.modelId,
            answerMs: turn.streamStartTime ? Date.now() - turn.streamStartTime : null,
        });

        send('done', incognito ? incognitoRules.incognitoDonePayload({ conversationId: turn.convId }) : { conversationId: turn.convId });
        await holdForTitle(finalized.pendingTitle);
    } catch (error) {
        failTurnLogs(turn.queryLogs, error, turn.streamStartTime, turn.modelId);
        await handleTurnError(error, { turn, clientAbort, persistInterruptedTurn: _persistInterruptedTurn });
    } finally {
        // A turn that ended without an answer (blocked by a gate, interrupted): idempotent after a finished turn.
        finishTurnLogs(turn.queryLogs, { outcome: 'error', errorCode: 'not_answered', model: turn.modelId });
        await releaseTurn(turn);
        // Where the time of the turn went, in numbers and tool names only.
        logTurnTiming(turn.timing);
    }
});

module.exports = router;

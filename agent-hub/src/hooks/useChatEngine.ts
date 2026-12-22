import { useState, useRef, useCallback, useEffect } from 'react';
import { registerStream, releaseStream, detachStream } from './streamRegistry';
import type { ContentFlusher } from './useChatEngine/contentFlusher';
import type { ChatAttachment } from './useChatEngine/historyAttachment';
import { dispatchSSEEvent } from './useChatEngine/sseEvents';
import { finishPermissionDenied, finishStreamEnd, finishWithError, httpTurnErrorFrom, stoppedMessage, memoryInputFor, type TurnEndDeps } from './useChatEngine/turnEnd';
import type { UseChatEngineOptions } from './useChatEngine/options';
import { buildTurnRequest } from './useChatEngine/turnRequest';
import { markResendImage, takeImageRequest, type ResendOptions } from './useChatEngine/imageRequest';
import { editPlan, retryPlan, takeResent, type ResendPlan } from './useChatEngine/resend';
import { noteServerClock, openTurn, TAB_QUESTION, turnTarget } from './useChatEngine/turnStart';
import { closeTurn, directCallbacks, readTurnStream } from './useChatEngine/turnStream';
import { takeA2uiAction, takeFormAnswers, type FormReply } from './useChatEngine/formAnswers';
import useTurnOwner from './useChatEngine/turnOwner';
import type { ChatMessage, SseDispatchIds, SseEventData } from './useChatEngine/types';
import useTranslation from './useTranslation';
import { authFetch } from '../utils/helpers';

// Re-exported so the module's public surface is unchanged — the colocated unit
// tests (and any other consumer) keep importing these from './useChatEngine'.
export { createContentFlusher } from './useChatEngine/contentFlusher';
export { extractMdHeading, summarizeWorkItem } from './useChatEngine/workSummary';
export type { UseChatEngineOptions } from './useChatEngine/options';

export type { FormReply } from './useChatEngine/formAnswers';

function postTurn(url: string, payload: Record<string, unknown>, signal: AbortSignal) {
    return authFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
    });
}

/**
 * Custom hook that encapsulates the chat messaging engine.
 *
 * Owns: messages, isLoading, abortController, sendMessage, stopGenerating.
 * Receives agent/conversation context and workspace state via params.
 */
export default function useChatEngine({
    selectedAgent,
    currentConversation,
    onConversationCreated,
    getNotebookPayload,
    onNotebookUpdate,
    directMode,
    onDirectConversationCreated,
    activeProject,
    onNotebookDocUpdate,
    onNotebookSourceAdded,
    onHistoryLocked,
    onNotebookThemeUpdate,
    onWebpageDocUpdate,
    onWebpageSourceAdded,
    onWebpageExtraUpdate,
    onWebpageExtraDeleted,
    onGammaPreview,
    activeSkillIds,
    onSessionSkillsChanged,
    reloadConversation,
    canSend,
    testChat = null,
    getChatSignalsPayload,
    getMemoryLock,
    incognito = null,
    questionKeeper = TAB_QUESTION,
    askForms = false,
    a2ui = false,
}: UseChatEngineOptions) {
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    // Active stream controller. Ref instead of state so rapid double-send
    // can synchronously read+abort the previous controller in the same tick,
    // and so changes don't recreate `sendMessage`/`stopGenerating`.
    const abortControllerRef = useRef<AbortController | null>(null);
    // The current stream's content flusher (rAF coalescer). Held in a ref so
    // stopGenerating / unmount can cancel a pending frame from outside sendMessage.
    const activeFlusherRef = useRef<ContentFlusher | null>(null);
    // Key of the stream currently owned by this component, so unmount knows
    // which registry entry to detach.
    const streamKeyRef = useRef<string | null>(null);
    // The user message an edit or a retry sends again, for the send that follows (./useChatEngine/resend.ts).
    const resentRef = useRef<ChatMessage | null>(null);
    // The answers of an ask_user card, for the send that follows (answerForm).
    const formAnswersRef = useRef<Record<string, unknown> | null>(null);
    // The action of an A2UI surface's button, for the send that follows (answerForm).
    const a2uiActionRef = useRef<Record<string, unknown> | null>(null);

    // Keep a ref in sync with messages so `sendMessage` can read the current
    // conversation without listing `messages` in its dep array. With `messages`
    // in the deps, `sendMessage` was recreated on every keystroke — that
    // cascaded to `retryMessage` and `editAndRegenerate` (which depend on
    // `sendMessage`), breaking memoization for every child that consumes them.
    const messagesRef = useRef(messages);
    useEffect(() => { messagesRef.current = messages; }, [messages]);

    // ── Test chat: the mode, and what has been clicked on the cards ──────────
    // The mode lives in a ref so that it does not make `sendMessage` anew on every
    // render (same reason as tRef below).
    const testChatRef = useRef(testChat);
    useEffect(() => { testChatRef.current = testChat; }, [testChat]);
    // The key of THIS test session. Opaque, meant only to give the ephemeral
    // conversation on the server the same id over several turns
    // (`testChat.ephemeralConversationId` hashes it with user and agent).
    // A caller that passes its own id (`testChat.sessionId`) wins. That is the hook
    // with which "new test conversation" becomes one line later.
    const testSessionIdRef = useRef<string | null>(null);
    if (testSessionIdRef.current === null) {
        testSessionIdRef.current = `tc-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    }
    useEffect(() => {
        const given = testChat && typeof testChat.sessionId === 'string' ? testChat.sessionId.trim() : '';
        if (given.length >= 8) testSessionIdRef.current = given;
    }, [testChat]);
    // Decisions wait for the NEXT turn: the held call sat in a turn that has already
    // ended, so "yes" means "do it if you propose it that way again".
    //
    // ── TWO CARDS, BECAUSE THERE ARE TWO DIFFERENT QUESTIONS ────────────
    // There used to be one, and that was wrong in the dangerous way. The server
    // CONSUMES an approval per request (`_toolDecisions.delete`), but it builds its
    // Map afresh each turn from the body. So as long as the client kept sending the
    // same collection, one click on "Approve and run" bought EVERY later turn in
    // which the model proposed that same call with the same arguments. Without a
    // card, without a click.
    //
    //   OUTBOX (`toolDecisionsRef`)  what still has to go WITH a following message,
    //     on `argsKey`, the key the server understands. It is emptied on sending:
    //     one yes runs one action, and a model that repeats the call gets a fresh
    //     card instead of a blank cheque. If sending fails, the decision is gone and
    //     one has to click again. That is the side where nothing happens.
    //
    //   LEDGER (`toolDecisions`)  what this person HAS clicked, on `callId`. That is
    //     new per round, so the note colours exactly the card that was clicked, and
    //     never a later card for the same action. Keeping it on `argsKey` would let a
    //     new card in turn 5 say "You declined this" about a decision from five turns
    //     ago, and remove the buttons with which you could have revised it.
    const [toolDecisions, setToolDecisions] = useState<Record<string, string>>({});
    const toolDecisionsLedgerRef = useRef<Record<string, string>>({});
    const toolDecisionsRef = useRef<Record<string, string>>({});
    const decideTool = useCallback((argsKey: string, decision: string, call: { callId?: string } | null = null) => {
        if (!argsKey || (decision !== 'approve' && decision !== 'decline')) return;
        const ledgerKey = (call && typeof call.callId === 'string' && call.callId) || argsKey;
        // A second click on the SAME card is no new permission, here or on the server. A
        // new card (new callId) may be decided again. Otherwise a "no" would stick for
        // the rest of the session.
        if (toolDecisionsLedgerRef.current[ledgerKey]) return;
        if (toolDecisionsRef.current[argsKey]) return;
        toolDecisionsLedgerRef.current = { ...toolDecisionsLedgerRef.current, [ledgerKey]: decision };
        toolDecisionsRef.current = { ...toolDecisionsRef.current, [argsKey]: decision };
        setToolDecisions(toolDecisionsLedgerRef.current);
    }, []);

    // i18n access for SSE event handlers
    const { t } = useTranslation();
    const tRef = useRef(t);
    useEffect(() => { tRef.current = t; }, [t]);

    // Keep the recovery loader current without recreating sendMessage (it's read
    // in the interrupted catch-branch). Mirrors tRef/handleSSEEventRef.
    const reloadConversationRef = useRef(reloadConversation);
    useEffect(() => { reloadConversationRef.current = reloadConversation; }, [reloadConversation]);

    // Stable refs so SSE handlers always call the latest callback
    // (avoids stale closure when parent re-renders change the callback identity)
    const onNotebookDocUpdateRef = useRef(onNotebookDocUpdate);
    useEffect(() => { onNotebookDocUpdateRef.current = onNotebookDocUpdate; }, [onNotebookDocUpdate]);

    const onNotebookSourceAddedRef = useRef(onNotebookSourceAdded);
    useEffect(() => { onNotebookSourceAddedRef.current = onNotebookSourceAdded; }, [onNotebookSourceAdded]);

    const onHistoryLockedRef = useRef(onHistoryLocked);
    useEffect(() => { onHistoryLockedRef.current = onHistoryLocked; }, [onHistoryLocked]);

    const onNotebookThemeUpdateRef = useRef(onNotebookThemeUpdate);
    useEffect(() => { onNotebookThemeUpdateRef.current = onNotebookThemeUpdate; }, [onNotebookThemeUpdate]);

    const onWebpageDocUpdateRef = useRef(onWebpageDocUpdate);
    useEffect(() => { onWebpageDocUpdateRef.current = onWebpageDocUpdate; }, [onWebpageDocUpdate]);

    const onWebpageSourceAddedRef = useRef(onWebpageSourceAdded);
    useEffect(() => { onWebpageSourceAddedRef.current = onWebpageSourceAdded; }, [onWebpageSourceAdded]);

    const onWebpageExtraUpdateRef = useRef(onWebpageExtraUpdate);
    useEffect(() => { onWebpageExtraUpdateRef.current = onWebpageExtraUpdate; }, [onWebpageExtraUpdate]);

    const onWebpageExtraDeletedRef = useRef(onWebpageExtraDeleted);
    useEffect(() => { onWebpageExtraDeletedRef.current = onWebpageExtraDeleted; }, [onWebpageExtraDeleted]);

    const onGammaPreviewRef = useRef(onGammaPreview);
    useEffect(() => { onGammaPreviewRef.current = onGammaPreview; }, [onGammaPreview]);

    const getChatSignalsPayloadRef = useRef(getChatSignalsPayload);
    useEffect(() => { getChatSignalsPayloadRef.current = getChatSignalsPayload; }, [getChatSignalsPayload]);
    const getMemoryLockRef = useRef(getMemoryLock);
    // Server clock minus browser clock, learned from the `Date` header of the last turn.
    const serverSkewMsRef = useRef(0);
    useEffect(() => { getMemoryLockRef.current = getMemoryLock; }, [getMemoryLock]);
    // Read at send time, like testChatRef, so toggling does not rebuild sendMessage.
    const incognitoRef = useRef(incognito);
    useEffect(() => { incognitoRef.current = incognito; }, [incognito]);

    // Cleanup abort controller on unmount. Mount-only effect — the ref
    // always points at the current controller, so we don't need to re-run.
    useEffect(() => {
        return () => {
            const c = abortControllerRef.current;
            if (c) {
                // Aborting here does not merely stop listening: the server tears
                // down its generation on res close, so it KILLS the answer. Any
                // navigation unmounts this component, which is how switching
                // threads mid-reply used to lose the reply outright — and in a
                // shared thread, lose it for everyone watching.
                //
                // A stream whose conversation is being persisted is detached
                // instead: the fetch drains in the background, the server
                // finishes and saves, and the returning user reads a complete
                // answer. An ephemeral stream has nowhere to land, so it is
                // still aborted.
                const key = streamKeyRef.current;
                const canDetach = Boolean(key) && !String(key).startsWith('pending:');
                const kept = key ? detachStream(key, { canDetach }) : false;
                if (!kept) c.abort();
                abortControllerRef.current = null;
            }
            // Cancel any scheduled content frame so it can't fire post-unmount.
            activeFlusherRef.current?.cancel();
            activeFlusherRef.current = null;
        };
    }, []);

    const recoveryGeneration = useRef(0);
    const { claimTurn, detachTurn } = useTurnOwner({ abortControllerRef, streamKeyRef, activeFlusherRef, setIsLoading });
    const handleSSEEvent = useCallback((event: string, data: SseEventData, ids: SseDispatchIds) => {
        // The SSE switch lives in ./useChatEngine/sseEvents.js (verbatim
        // extraction). All state setters/refs are threaded through `ctx`; the
        // dep array is unchanged, so exactly the same values are captured at
        // memoization time as before the extraction.
        dispatchSSEEvent({
            setMessages,
            onConversationCreated,
            onNotebookUpdate,
            onSessionSkillsChanged,
            tRef,
            onGammaPreviewRef,
            onNotebookDocUpdateRef,
            onNotebookSourceAddedRef,
            onHistoryLockedRef,
            onNotebookThemeUpdateRef,
            onWebpageDocUpdateRef,
            onWebpageSourceAddedRef,
            onWebpageExtraUpdateRef,
            onWebpageExtraDeletedRef,
        }, event, data, ids);
    }, [onConversationCreated, onNotebookUpdate, onSessionSkillsChanged]);

    // Ref wrapper so `sendMessage` can dispatch SSE events without listing `handleSSEEvent` in its deps.
    // Keeps `sendMessage`'s identity stable as long as its real inputs (selectedAgent, directMode, …) don't change.
    const handleSSEEventRef = useRef(handleSSEEvent);
    useEffect(() => { handleSSEEventRef.current = handleSSEEvent; }, [handleSSEEvent]);

    // --- Core send ---
    // The phases live in ./useChatEngine/: turnStart (messages on screen),
    // turnRequest (URL and body), turnStream (read and dispatch the SSE),
    // turnEnd (completed, refused, interrupted, recovered).

    const sendMessage = useCallback(async (
        text: string,
        attachments: ChatAttachment[] = [],
        isHidden = false,
        historyOverride: ChatMessage[] | null = null,
        overrideTier: string | null = null,
    ) => {
        if (canSend && !canSend()) return;
        const resent = takeResent(resentRef); // the message an edit or a retry sends again, or null
        const formAnswers = takeFormAnswers(formAnswersRef, resent, text);
        const a2uiAction = takeA2uiAction(a2uiActionRef, resent, text);
        const isDirectMode = !!directMode?.enabled;
        if ((!isDirectMode && !selectedAgent) || isLoading || (!text && attachments.length === 0)) return;

        const createImage = takeImageRequest(); // the Image switch's mark is this message's (the direct chat reads it)
        abortControllerRef.current?.abort();
        const controller = new AbortController();
        abortControllerRef.current = controller;
        const incognitoTurn = incognitoRef.current; // read once: a toggle mid-stream changes nothing
        const { streamKey, chatProjectId, conversationId } = turnTarget(currentConversation, directMode, activeProject, !!incognitoTurn);
        streamKeyRef.current = streamKey;
        registerStream(streamKey, controller);
        setIsLoading(true);
        const testChat = !incognitoTurn && testChatRef.current?.enabled ? testChatRef.current : null;
        const owner = claimTurn(!incognitoTurn && !testChat);
        const recovery = ++recoveryGeneration.current;

        const turn = openTurn({
            text, attachments, isHidden, isDirectMode, keeper: !incognitoTurn && !testChat && !isHidden ? questionKeeper : null,
            projectId: chatProjectId, agent: selectedAgent,
            conversationId,
            serverSkewMs: serverSkewMsRef.current, createImage, extras: { ...directMode?.getUserMessageExtras?.(resent), ...(formAnswers ? { formAnswers } : {}), ...(a2uiAction ? { a2uiAction } : {}) },
            setMessages,
        });
        activeFlusherRef.current = turn.flusher;
        const endDeps: TurnEndDeps = {
            setMessages,
            setIsLoading,
            t: () => tRef.current,
            messages: () => messagesRef.current,
            reloadConversation: incognitoTurn ? undefined : reloadConversationRef.current,
            recoveryCancelled: () => owner.detached || controller.signal.aborted || recovery !== recoveryGeneration.current,
            onRecovered: isDirectMode ? id => onDirectConversationCreated?.({ conversationId: id }) : onConversationCreated,
        };

        try {
            const { url, payload, oneSpaceOpening, onOneSpaceEvent, endOneSpaceFlow } = buildTurnRequest({
                text, attachments, isHidden, historyOverride, overrideTier, isDirectMode, directMode, chatProjectId, activeSkillIds,
                messages: messagesRef.current,
                agentId: selectedAgent?.id,
                conversationId: currentConversation?.id, getNotebookPayload,
                testChat: testChat && { asGroup: testChat.asGroup, sessionId: testSessionIdRef.current, toolDecisions: toolDecisionsRef.current },
                getChatSignalsPayload: getChatSignalsPayloadRef.current, incognito: incognitoTurn, createImage, resent,
                askFormUi: askForms, formAnswers, a2uiUi: a2ui, a2uiAction,
            });
            // The outbox is in the body: sent is consumed. The LEDGER stays, so the clicked card keeps its colour.
            if (testChat && !isDirectMode) toolDecisionsRef.current = {};

            const response = await postTurn(url, payload, controller.signal);
            const skew = noteServerClock(response, turn);
            if (skew !== null) serverSkewMsRef.current = skew;

            if (response.status === 403 || response.status === 401) {
                if (!owner.detached) finishPermissionDenied(turn, endDeps);
                return;
            }
            if (!response.ok) throw await httpTurnErrorFrom(response);

            const memoryInput = memoryInputFor(getMemoryLockRef.current, !!testChatRef.current?.enabled, !!incognitoTurn, directMode?.customEndpoint, !!payload.oneSpacePage);
            await readTurnStream(response, controller.signal, turn, {
                dispatch: (event, data, ids) => { if (!owner.detached) handleSSEEventRef.current(event, data, ids); },
                isDirectMode, endOneSpaceFlow,
                // The answer is done: the turn stops looking busy now, not when the server closes the stream (title).
                onDone: () => { if (!owner.detached) finishStreamEnd(turn, endDeps, memoryInput); },
                ...directCallbacks(owner, controller.signal, oneSpaceOpening, onOneSpaceEvent, onDirectConversationCreated),
                incognito: !!incognitoTurn, // drops every conversation id before the callbacks see one
            });
            if (!owner.detached) finishStreamEnd(turn, endDeps, memoryInput);
        } catch (e) {
            if (!owner.detached) finishWithError(e, turn, endDeps);
        } finally {
            // Release the controller once the stream is done (success, error, or
            // abort). Leaving it set means the next send would needlessly call
            // .abort() on an already-finished controller.
            if (abortControllerRef.current === controller) abortControllerRef.current = null;
            // The stream is over (success, error or abort): it no longer needs to survive an unmount.
            releaseStream(streamKey, controller);
            // Drop the flusher reference (guard against a newer concurrent stream
            // having replaced it) so stopGenerating can't act on a dead stream.
            closeTurn(turn);
            if (activeFlusherRef.current === turn.flusher) activeFlusherRef.current = null;
        }
        // Deliberately NOT in deps: `messages` (read via messagesRef), `handleSSEEvent`
        // (invoked via handleSSEEventRef). Keeping them here would recreate
        // `sendMessage` on every streamed token and break child memoization.
    }, [selectedAgent, isLoading, currentConversation, getNotebookPayload, directMode, onDirectConversationCreated, onConversationCreated, activeProject, activeSkillIds, claimTurn, questionKeeper, askForms, a2ui, canSend]);

    const stopGenerating = useCallback(() => {
        recoveryGeneration.current++;
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            abortControllerRef.current = null;
        }
        questionKeeper.forget();
        // An explicit stop ends the generation: drop it from the registry too, or detach-on-unmount would keep it.
        if (streamKeyRef.current) {
            releaseStream(streamKeyRef.current);
            streamKeyRef.current = null;
        }
        // A pending content frame must not resurrect streaming text after a stop.
        activeFlusherRef.current?.cancel();
        setIsLoading(false);
        const now = Date.now();
        setMessages(prev => prev.map(m => stoppedMessage(m, now)));
    }, [questionKeeper]);

    /** Send a user message again (an edit or a retry): the conversation cut before it, what it was sent with kept. */
    const resend = useCallback((plan: ResendPlan | null, text: string, overrideTier: string | null, options?: ResendOptions) => {
        if (isLoading || !plan || (canSend && !canSend())) return;
        // The cut runs outside the state updater, so the send fires once (React 19 StrictMode runs updaters twice).
        setMessages(plan.truncated);
        setTimeout(() => {
            if (canSend && !canSend()) return;
            markResendImage(plan.userMsg, options);
            resentRef.current = plan.userMsg;
            sendMessage(text, (plan.userMsg.attachments as ChatAttachment[]) || [], false, plan.truncated, overrideTier);
        }, 50);
    }, [isLoading, sendMessage, canSend]);

    /**
     * Answer a card under an answer (an ask_user card, an A2UI surface's button): its words go to the AI, its answers
     * or its action stay on the message for the chat to draw.
     */
    const answerForm = useCallback((reply: FormReply) => {
        if (isLoading || !reply?.text || (canSend && !canSend())) return;
        formAnswersRef.current = (reply.formAnswers as Record<string, unknown> | undefined) ?? null;
        a2uiActionRef.current = (reply.a2uiAction as Record<string, unknown> | undefined) ?? null;
        sendMessage(reply.text, []);
    }, [isLoading, sendMessage, canSend]);

    /** Retry: regenerate the AI response at `messageIndex` (cut it and everything after, send its user message again). */
    const retryMessage = useCallback((messageIndex: number, overrideTier?: string, options?: ResendOptions) => {
        const plan = retryPlan(messagesRef.current, messageIndex);
        resend(plan, plan?.userMsg.content ?? '', overrideTier || null, options);
    }, [resend]);

    /**
     * Edit a user message and regenerate the response: cut from the user message onward, then send newContent.
     * `options.createImage` on either: the composer's Image switch is on at that moment (imageRequest.markResendImage).
     */
    const editAndRegenerate = useCallback((messageIndex: number, newContent: string, options?: ResendOptions) => {
        if (!newContent?.trim()) return;
        resend(editPlan(messagesRef.current, messageIndex), newContent.trim(), null, options);
    }, [resend]);

    return {
        messages,
        setMessages,
        isLoading,
        sendMessage,
        stopGenerating,
        detachTurn,
        retryMessage,
        editAndRegenerate,
        answerForm,
        toolDecisions,
        decideTool,
    };
}

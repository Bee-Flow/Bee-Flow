import { useState, useRef, useCallback, useEffect } from 'react';
import { registerStream, releaseStream, detachStream } from './streamRegistry';
import type { ContentFlusher } from './useChatEngine/contentFlusher';
import type { ChatAttachment } from './useChatEngine/historyAttachment';
import { dispatchSSEEvent } from './useChatEngine/sseEvents';
import { finishPermissionDenied, finishStreamEnd, finishWithError, httpTurnErrorFrom, type TurnEndDeps } from './useChatEngine/turnEnd';
import type { UseChatEngineOptions } from './useChatEngine/options';
import { buildTurnRequest } from './useChatEngine/turnRequest';
import { noteServerClock, openTurn, turnTarget } from './useChatEngine/turnStart';
import { readTurnStream } from './useChatEngine/turnStream';
import type { ChatMessage, SseDispatchIds, SseEventData } from './useChatEngine/types';
import useTranslation from './useTranslation';
import { authFetch } from '../utils/helpers';
import { readStoredMemoryFlags } from '../utils/memoryMode';

// Re-exported so the module's public surface is unchanged — the colocated unit
// tests (and any other consumer) keep importing these from './useChatEngine'.
export { createContentFlusher } from './useChatEngine/contentFlusher';
export { extractMdHeading, summarizeWorkItem } from './useChatEngine/workSummary';
export type { UseChatEngineOptions } from './useChatEngine/options';

/** The turn a chat shows: `persists` when the server stores it, `detached` once another chat took the screen. */
interface TurnOwner { detached: boolean; persists: boolean }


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
    testChat = null,
    getChatSignalsPayload,
    getMemoryLock,
    incognito = null,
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
    // The turn on screen. `detachTurn` marks it detached when another chat takes
    // the screen: its stream runs on (or stops, when nothing would store it), but
    // none of its events, its end or its error touch the chat now on screen.
    const activeTurnRef = useRef<TurnOwner | null>(null);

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

    /**
     * Another chat takes the screen (another agent, another conversation, a new
     * chat). The running turn lets go of this screen: a stored conversation's
     * answer finishes and is saved in the background (hooks/streamRegistry), one
     * nothing would store is stopped, and the composer is free at once.
     */
    const detachTurn = useCallback(() => {
        const owner = activeTurnRef.current;
        if (!owner) return;
        owner.detached = true;
        activeTurnRef.current = null;
        const c = abortControllerRef.current;
        if (c) {
            const key = streamKeyRef.current;
            const kept = key ? detachStream(key, { canDetach: owner.persists }) : false;
            if (!kept) c.abort();
            abortControllerRef.current = null;
        }
        streamKeyRef.current = null;
        activeFlusherRef.current?.cancel();
        activeFlusherRef.current = null;
        setIsLoading(false);
    }, []);

    // --- SSE Event Handlers ---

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

    // Ref wrapper so `sendMessage` can dispatch SSE events without listing
    // `handleSSEEvent` in its deps. Keeps `sendMessage`'s identity stable as
    // long as its real inputs (selectedAgent, directMode, …) don't change.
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
        const isDirectMode = !!directMode?.enabled;
        if (!isDirectMode && !selectedAgent) return;
        if (isLoading) return;
        if (!text && attachments.length === 0) return;

        abortControllerRef.current?.abort();
        const controller = new AbortController();
        abortControllerRef.current = controller;
        const incognitoTurn = incognitoRef.current; // read once: a toggle mid-stream changes nothing
        const { streamKey, chatProjectId, conversationId } = turnTarget(currentConversation, directMode, activeProject, !!incognitoTurn);
        streamKeyRef.current = streamKey;
        registerStream(streamKey, controller);
        setIsLoading(true);
        const testChat = !incognitoTurn && testChatRef.current?.enabled ? testChatRef.current : null;
        const owner: TurnOwner = { detached: false, persists: !incognitoTurn && !testChat };
        activeTurnRef.current = owner;

        const turn = openTurn({
            text, attachments, isHidden, isDirectMode,
            agent: selectedAgent,
            conversationId,
            serverSkewMs: serverSkewMsRef.current,
            setMessages,
        });
        activeFlusherRef.current = turn.flusher;
        const endDeps: TurnEndDeps = {
            setMessages,
            setIsLoading,
            t: () => tRef.current,
            messages: () => messagesRef.current,
            reloadConversation: () => (incognitoTurn ? undefined : reloadConversationRef.current), // incognito: nothing to recover
        };

        try {
            const { url, payload } = buildTurnRequest({
                text, attachments, isHidden, historyOverride, overrideTier, isDirectMode, directMode, chatProjectId, activeSkillIds,
                messages: messagesRef.current,
                agentId: selectedAgent?.id,
                conversationId: currentConversation?.id,
                getNotebookPayload,
                testChat: testChat && { asGroup: testChat.asGroup, sessionId: testSessionIdRef.current, toolDecisions: toolDecisionsRef.current },
                getChatSignalsPayload: getChatSignalsPayloadRef.current, incognito: incognitoTurn,
            });
            // The outbox is now in the body. Empty it: sent is consumed. The
            // LEDGER stays, so the card that was clicked keeps its colour.
            if (testChat && !isDirectMode) toolDecisionsRef.current = {};

            const response = await authFetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: controller.signal
            });
            const skew = noteServerClock(response, turn);
            if (skew !== null) serverSkewMsRef.current = skew;

            if (owner.detached) return;
            if (response.status === 403 || response.status === 401) {
                finishPermissionDenied(turn, endDeps);
                return;
            }
            if (!response.ok) throw await httpTurnErrorFrom(response);

            await readTurnStream(response, controller.signal, turn, {
                dispatch: (event, data, ids) => { if (!owner.detached) handleSSEEventRef.current(event, data, ids); },
                isDirectMode,
                onDirectConversation: (info) => { if (!owner.detached) onDirectConversationCreated?.(info); },
                incognito: !!incognitoTurn, // drops every conversation id before the callbacks see one
            });
            if (owner.detached) return;
            finishStreamEnd(turn, endDeps, {
                getMemoryLock: getMemoryLockRef.current,
                isTestChat: !!testChatRef.current?.enabled, isIncognito: !!incognitoTurn,
                customEndpoint: directMode?.customEndpoint,
                memoryWriteEnabled: () => readStoredMemoryFlags().memoryWriteEnabled,
            });
        } catch (e) {
            if (!owner.detached) finishWithError(e, turn, endDeps);
        } finally {
            if (activeTurnRef.current === owner) activeTurnRef.current = null;
            // Release the controller once the stream is done (success, error, or
            // abort). Leaving it set means the next send would needlessly call
            // .abort() on an already-finished controller.
            if (abortControllerRef.current === controller) abortControllerRef.current = null;
            // The stream is over (success, error or abort), so it no longer
            // needs to survive an unmount.
            releaseStream(streamKey, controller);
            // Drop the flusher reference (guard against a newer concurrent stream
            // having replaced it) so stopGenerating can't act on a dead stream.
            turn.flusher.cancel();
            if (activeFlusherRef.current === turn.flusher) activeFlusherRef.current = null;
        }
        // Deliberately NOT in deps: `messages` (read via messagesRef), `handleSSEEvent`
        // (invoked via handleSSEEventRef). Keeping them here would recreate
        // `sendMessage` on every streamed token and break child memoization.
    }, [selectedAgent, isLoading, currentConversation, getNotebookPayload, directMode, onDirectConversationCreated, activeProject, activeSkillIds]);

    const stopGenerating = useCallback(() => {
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            abortControllerRef.current = null;
        }
        // An explicit stop is the one case that really should end the
        // generation, so drop it from the registry too — otherwise the
        // detach-on-unmount path would keep a stream the user just cancelled.
        if (streamKeyRef.current) {
            releaseStream(streamKeyRef.current);
            streamKeyRef.current = null;
        }
        activeTurnRef.current = null;
        // Cancel any pending content frame so a late flush can't resurrect
        // streaming text after the user stopped generation.
        activeFlusherRef.current?.cancel();
        setIsLoading(false);
        setMessages(prev => prev.map(m =>
            m.isStreaming ? { ...m, isStreaming: false } : m
        ));
    }, []);

    /**
     * Retry: regenerate the AI response at `messageIndex`.
     * Truncates that AI message and everything after it,
     * then re-sends the preceding user message.
     * @param {number} messageIndex - Index of the assistant message to retry
     * @param {string} [overrideTier] - Optional model tier override (e.g. 'fast', 'think')
     */
    const retryMessage = useCallback((messageIndex: number, overrideTier?: string) => {
        if (isLoading) return;

        // Compute truncation outside the state updater so the side-effect
        // (sendMessage) runs exactly once — React 19 StrictMode double-invokes
        // updater functions, which would otherwise fire sendMessage twice.
        const currentMessages = messagesRef.current;
        const visibleMessages = currentMessages.filter(m => !m.parentId);
        const assistantMsg = visibleMessages[messageIndex];
        if (!assistantMsg || assistantMsg.role !== 'assistant') return;

        let userMsgIndex = messageIndex - 1;
        while (userMsgIndex >= 0 && visibleMessages[userMsgIndex]?.role !== 'user') {
            userMsgIndex--;
        }
        const userMsg = visibleMessages[userMsgIndex];
        if (!userMsg) return;

        const userIdx = currentMessages.indexOf(userMsg);
        const truncated = currentMessages.slice(0, userIdx);

        setMessages(truncated);
        setTimeout(() => {
            sendMessage(userMsg.content ?? '', (userMsg.attachments as ChatAttachment[]) || [], false, truncated, overrideTier || null);
        }, 50);
    }, [isLoading, sendMessage]);

    /**
     * Edit a user message and regenerate the response.
     * Truncates from the user message onward, then sends newContent.
     * @param {number} messageIndex - Index of the user message to edit
     * @param {string} newContent - The edited message content
     */
    const editAndRegenerate = useCallback((messageIndex: number, newContent: string) => {
        if (isLoading) return;
        if (!newContent?.trim()) return;

        const currentMessages = messagesRef.current;
        const visibleMessages = currentMessages.filter(m => !m.parentId);
        const userMsg = visibleMessages[messageIndex];
        if (!userMsg || userMsg.role !== 'user') return;

        const userIdx = currentMessages.indexOf(userMsg);
        const truncated = currentMessages.slice(0, userIdx);

        setMessages(truncated);
        setTimeout(() => {
            sendMessage(newContent.trim(), (userMsg.attachments as ChatAttachment[]) || [], false, truncated);
        }, 50);
    }, [isLoading, sendMessage]);

    return {
        messages,
        setMessages,
        isLoading,
        sendMessage,
        stopGenerating,
        detachTurn,
        retryMessage,
        editAndRegenerate,
        // Testchat: wat er geklikt is, en de klik zelf.
        toolDecisions,
        decideTool,
    };
}

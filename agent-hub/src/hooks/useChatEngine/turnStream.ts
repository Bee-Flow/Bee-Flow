/**
 * Phase 2 of a chat turn: read the SSE response and hand every event to the
 * dispatcher, while keeping the bookkeeping the end of the turn needs (did the
 * stream produce work, did it finish with `done`, which conversation, what
 * was produced).
 */
import { turnEvents } from './turnReconnect';
import { logger } from '../../utils/logger';
import type { PageOpening, PageTurn } from '../../utils/oneSpacePage';
import type { QuestionKeeper } from '../../utils/questionKeeper';
import type { ContentFlusher } from './contentFlusher';
import { WORK_EVENT_KINDS, extractMdHeading, type WorkItem } from './workSummary';
import type { SseDispatchIds, SseEventData } from './types';

/** Everything one turn tracks from its first message to its end. */
export interface ChatTurn {
    userMsgId: string;
    assistantMsgId: string;
    /** The message streamed into right now (a sub-agent can take over). */
    activeIdRef: { current: string };
    /** The streamed text, ahead of what the flusher committed. */
    contentRef: { current: string };
    flusher: ContentFlusher;
    /**
     * Last work item ({ kind, title }) seen on this stream, so the
     * interrupted/error notices can say WHAT was produced (BFSF-221).
     */
    workRef: { current: WorkItem | null };
    /**
     * The stream produced real work (content/tool/build events) before it
     * ended, so a drop AFTER work was in flight (e.g. a long webpage/notebook
     * build that tripped a proxy idle-timeout) isn't misreported as a hard
     * failure (BFSF-221).
     */
    producedWork: boolean;
    /** Its question waits here until `done` says the answer was stored. */
    keeper?: QuestionKeeper | null;
    /** Ends the keeper's "being answered" mark: called once the stream is over, however it ended. */
    answered?: () => void;
    /**
     * The server sent its terminal `done` event: the turn completed and was
     * persisted. Anything that fails after this is teardown noise (a socket
     * the server never closed cleanly, a proxy reset) and must NOT be shown as
     * "interrupted": the answer on screen is the whole answer.
     */
    sawDone: boolean;
    /** The turn was closed on screen (busy state ended, message no longer streaming): once, however it ended. */
    closed?: boolean;
    conversationId: string | undefined;
    persistedReply?: { conversationId: string; replyId: string };
    /** ISO time the memory chip asks "what did this turn save since". */
    startedAt: string;
}

/** Events that represent real progress (see `ChatTurn.producedWork`). */
const WORK_EVENTS = new Set([
    'content', 'content_replace', 'tool_start', 'tool_end',
    'webpage_doc_update', 'webpage_doc_partial', 'webpage_extra_update',
    'workspace_update', 'notebook_doc_update', 'slides_deck_update',
    'sheet_update', 'image', 'calendar_draft', 'linkedin_draft',
    'document_update',
]);

export interface TurnStreamHandlers {
    /** The SSE dispatcher (handleSSEEventRef.current). */
    dispatch: (event: string, data: SseEventData, ids: SseDispatchIds) => void;
    isDirectMode: boolean;
    onOneSpaceEvent?: PageTurn['receive'];
    endOneSpaceFlow?: PageTurn['end'];
    /**
     * The terminal `done` arrived: the answer is complete and stored. The stream may stay open a little longer for
     * background extras (the chat title), which must not keep the turn looking busy.
     */
    onDone?: () => void;
    /** Direct chats report a created/renamed conversation to the page. */
    onDirectConversation?: (info: { conversationId?: string | null; title?: string | null }) => void;
    /**
     * An incognito turn. The server creates no conversation for it, and the
     * client does not take its word for that: whatever id an event carries is
     * dropped here, before the bookkeeping and the dispatcher see it, so no
     * created-callback, URL change or list reload can follow.
     */
    incognito?: boolean;
}

// The ID is bound to the exact first request. A failed send followed by a
// navigation to an existing conversation can never transfer consent to it.
export function directCallbacks(owner: { detached: boolean }, signal: AbortSignal, opening: PageOpening | undefined,
    receive: PageTurn['receive'] | undefined, report: TurnStreamHandlers['onDirectConversation']): Partial<TurnStreamHandlers> {
    return {
        onOneSpaceEvent(event, data) {
            if (!owner.detached && !signal.aborted) receive?.(event, data);
        },
        onDirectConversation(info) {
            if (owner.detached) return;
            if (opening && info.conversationId) opening.id ??= info.conversationId;
            report?.(info);
        },
    };
}

/** An incognito event without any conversation id; `conversation_created` is dropped whole (null). */
function incognitoEvent(event: string, data: SseEventData): SseEventData | null {
    if (event === 'conversation_created') return null;
    if (!data || typeof data !== 'object' || !('conversationId' in data)) return data;
    const { conversationId: _dropped, ...rest } = data;
    return rest as SseEventData;
}

/**
 * Capture WHAT was produced (kind + best-known title) so the interrupted/error
 * notices can name it. Latest event wins; a titleless follow-up of the same
 * kind keeps the earlier title.
 */
function noteWorkItem(turn: ChatTurn, event: string, data: SseEventData): void {
    const kind = WORK_EVENT_KINDS[event];
    if (!kind) return;
    const prev = turn.workRef.current;
    const title = data.title
        || (event === 'workspace_update' ? extractMdHeading(data.content) : null)
        || (prev?.kind === kind ? prev.title : null);
    turn.workRef.current = { kind, title };
}

/**
 * Direct-chat specific events. An incognito chat has no conversation to create
 * or rename, and no list entry to refresh. The lists are read again at the start, at the
 * title and when the answer is done.
 */
function noteDirectConversation(event: string, data: SseEventData, handlers: TurnStreamHandlers): void {
    if (!handlers.isDirectMode || handlers.incognito) return;
    if (event === 'conversation_created' && data.conversationId) {
        handlers.onDirectConversation?.({ conversationId: data.conversationId });
    } else if (event === 'title' && data.title) {
        handlers.onDirectConversation?.({ conversationId: data.conversationId, title: data.title });
    } else if (event === 'done' && data.conversationId) {
        // The first answer is stored by now: a chat is listed once it has a message, so the lists are read again.
        handlers.onDirectConversation?.({ conversationId: data.conversationId });
    }
}

function privatePageEvent(turn: ChatTurn, event: string, raw: SseEventData, handlers: TurnStreamHandlers) {
    // These are private, one-use capabilities for the sending composer.
    // They never enter messages, diagnostics, generic SSE handlers or history.
    if (event === 'onespace_action' || event === 'onespace_confirm') {
        if (handlers.isDirectMode && !handlers.incognito && !turn.sawDone
            && turn.conversationId && raw?.conversationId === turn.conversationId) {
            handlers.onOneSpaceEvent?.(event, raw);
        }
        return true;
    }
    return false;
}

function noteReply(turn: ChatTurn, raw: SseEventData, handlers: TurnStreamHandlers) {
    if (!handlers.incognito && typeof raw?.conversationId === 'string' && typeof raw?.replyId === 'string'
        && (!turn.conversationId || turn.conversationId === raw.conversationId)) {
        turn.persistedReply ??= { conversationId: raw.conversationId, replyId: raw.replyId };
    }
}

/** Book-keep one event on the turn, then dispatch it. */
export function applyTurnEvent(turn: ChatTurn, event: string, raw: SseEventData, handlers: TurnStreamHandlers): void {
    if (privatePageEvent(turn, event, raw, handlers)) return;
    if (event === 'persisted_reply') return noteReply(turn, raw, handlers);
    const data = handlers.incognito ? incognitoEvent(event, raw) : raw;
    if (!data) return;
    if (WORK_EVENTS.has(event)) turn.producedWork = true;
    if (event === 'done') {
        turn.sawDone = true;
        turn.keeper?.forget();
    }
    if ((event === 'done' || event === 'conversation_created') && typeof data.conversationId === 'string') {
        turn.conversationId = data.conversationId;
    }
    noteWorkItem(turn, event, data);
    noteDirectConversation(event, data, handlers);

    handlers.dispatch(event, data, {
        assistantMsgId: turn.assistantMsgId,
        userMsgId: turn.userMsgId,
        activeIdRef: turn.activeIdRef,
        contentRef: turn.contentRef,
        flusher: turn.flusher,
        workRef: turn.workRef,
    });
    if (event === 'done') handlers.onDone?.();
}

/** The stream is over (done, failed or aborted): no more frames, and its question is no longer being answered. */
export function closeTurn(turn: ChatTurn): void {
    turn.flusher.cancel();
    turn.answered?.();
}

/**
 * Read the whole response. The reader accepts the spec-legal `data:{…}`
 * without a space and CRLF framing a proxy may introduce, and it flushes a
 * final event that arrived without a trailing newline: the server's terminal
 * `done` can be in the last chunk, and dropping it left the message stuck in
 * isStreaming:true (BFSF-177). A bad line or a throwing handler skips that
 * event only.
 */
export async function readTurnStream(
    response: Response,
    signal: AbortSignal,
    turn: ChatTurn,
    handlers: TurnStreamHandlers,
): Promise<void> {
    const events = turnEvents(response, signal);
    let end = handlers.endOneSpaceFlow;
    const finish = () => {
        if (!end) return;
        signal.removeEventListener('abort', finish);
        const release = end;
        end = undefined;
        release();
    };
    if (end) signal.addEventListener('abort', finish, { once: true });
    try {
        for await (const { event, data } of events) {
            try {
                if (event === 'done') finish();
                applyTurnEvent(turn, event, data, handlers);
            } catch (e) {
                logger.debug('[useChatEngine] SSE event parse skipped', event, e);
            }
        }
    } finally {
        finish();
    }
}

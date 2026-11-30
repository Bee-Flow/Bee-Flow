/**
 * The chat stream's dispatcher in a test: the ids of one turn ('u' sent, 'a'
 * answering) and a messages list the handlers really update.
 */
import { dispatchSSEEvent } from '@/hooks/useChatEngine/sse/dispatch';
import type { ChatMessage, SseDispatchContext, SseDispatchIds, SseEventData } from '@/hooks/useChatEngine/types';

const noop = () => {};

/** One turn: the user's message 'u', the answer 'a'. */
export function turnIds(): SseDispatchIds {
    return {
        assistantMsgId: 'a',
        userMsgId: 'u',
        activeIdRef: { current: 'a' },
        contentRef: { current: '' },
        flusher: { schedule: noop, flushNow: noop, cancel: noop },
        workRef: { current: null },
    };
}

/** A dispatch context whose callbacks do nothing: a test replaces the one it watches. */
export function quietContext(): SseDispatchContext {
    return {
        setMessages: noop,
        tRef: { current: (key) => key ?? '' },
        onGammaPreviewRef: { current: undefined },
        onNotebookDocUpdateRef: { current: undefined },
        onNotebookSourceAddedRef: { current: undefined },
        onHistoryLockedRef: { current: undefined },
        onNotebookThemeUpdateRef: { current: undefined },
        onWebpageDocUpdateRef: { current: undefined },
        onWebpageSourceAddedRef: { current: undefined },
        onWebpageExtraUpdateRef: { current: undefined },
        onWebpageExtraDeletedRef: { current: undefined },
    };
}

/** Send events into a messages list and read it back. */
export function messagesHarness(initial: ChatMessage[]) {
    let messages = initial;
    const ids = turnIds();
    const ctx: SseDispatchContext = {
        ...quietContext(),
        setMessages: (next) => { messages = typeof next === 'function' ? next(messages) : next; },
    };
    return {
        send: (event: string, data: Record<string, unknown>) => dispatchSSEEvent(ctx, event, data as SseEventData, ids),
        get: (id: string) => messages.find(m => m.id === id),
    };
}

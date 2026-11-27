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

/** Send events into a messages list and read it back. */
export function messagesHarness(initial: ChatMessage[]) {
    let messages = initial;
    const ids = turnIds();
    const ctx = {
        setMessages: (next: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])) => { messages = typeof next === 'function' ? next(messages) : next; },
        tRef: { current: (key: string | undefined) => key ?? '' },
    } as unknown as SseDispatchContext;
    return {
        send: (event: string, data: Record<string, unknown>) => dispatchSSEEvent(ctx, event, data as SseEventData, ids),
        get: (id: string) => messages.find(m => m.id === id),
    };
}

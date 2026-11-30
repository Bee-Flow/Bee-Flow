import { beforeEach, describe, expect, it } from 'vitest';

import { createContentFlusher } from '../contentFlusher';
import { dispatchSSEEvent } from './dispatch';
import type { ChatMessage, SseDispatchContext, SseDispatchIds, SseEventData } from '../types';
import { _clearFailedReferences, recentFailedReferences } from '@/api/recentFailures';

/**
 * A failed turn keeps the server's reference (the correlationId of the SSE error): the error card shows it, and
 * "Report a problem" carries it, so "it doesn't work" can be traced to a log line.
 */

const ID = 'assistant-1';

function harness() {
    let messages: ChatMessage[] = [{ id: ID, role: 'assistant', content: '', isStreaming: true }];
    const setMessages = (fn: unknown) => {
        messages = (fn as (prev: ChatMessage[]) => ChatMessage[])(messages);
    };
    const activeIdRef = { current: ID };
    const contentRef = { current: '' };
    const ctx = { setMessages, tRef: { current: (k: string) => k }, onGammaPreviewRef: { current: undefined } } as unknown as SseDispatchContext;
    const ids = {
        assistantMsgId: ID, userMsgId: 'user-1', activeIdRef, contentRef,
        flusher: createContentFlusher(setMessages as SseDispatchContext['setMessages'], activeIdRef, contentRef),
        workRef: { current: null },
    } as SseDispatchIds;
    return {
        send: (event: string, data: SseEventData) => dispatchSSEEvent(ctx, event, data, ids),
        get msg() { return messages[0]; },
    };
}

beforeEach(() => _clearFailedReferences());

describe('the reference of a failed turn', () => {
    it('stays on the error message and is remembered for a report', () => {
        const h = harness();
        h.send('error', { error: 'An unexpected error occurred', correlationId: '752dbaea-0d1f' } as SseEventData);
        expect(h.msg.isError).toBe(true);
        expect(h.msg.errorRef).toBe('752dbaea-0d1f');
        expect(recentFailedReferences()).toEqual(['752dbaea-0d1f']);
    });

    it('an error without a reference has none', () => {
        const h = harness();
        h.send('error', { error: 'Stopped' } as SseEventData);
        expect(h.msg.errorRef).toBeUndefined();
        expect(recentFailedReferences()).toEqual([]);
    });
});

import { describe, it, expect } from 'vitest';

import { dispatchSSEEvent } from '../dispatch';
import { partial, stub } from '@/test/mocks';

/**
 * A shared project thread answers one question at a time. The second sender
 * is told who is asking Bee, instead of getting an "interrupted" answer.
 */
const ID = 'assistant-1';

function send(data: Record<string, unknown>) {
    let messages: Record<string, unknown>[] = [{ id: ID, role: 'assistant', content: '', isStreaming: true }];
    const ctx = {
        setMessages: (fn: (m: typeof messages) => typeof messages) => { messages = fn(messages); },
        tRef: { current: (k: string, p?: Record<string, unknown>) => (p ? `${k}|${JSON.stringify(p)}` : k) },
    };
    const ids = { assistantMsgId: ID, activeIdRef: { current: ID }, contentRef: { current: '' }, flusher: { flushNow: () => {} }, workRef: { current: null } };
    dispatchSSEEvent(stub<Parameters<typeof dispatchSSEEvent>[0]>(ctx), 'turn_busy', data, partial<Parameters<typeof dispatchSSEEvent>[3]>(ids));
    return messages[0];
}

describe('turn_busy', () => {
    it('says who is asking Bee, and closes the answer as that, not as an interruption', () => {
        const msg = send({ holderUserId: 'u2', holderName: 'Anna Visser', conversationId: 'c1' });
        expect(msg.content).toBe('chat.turn_busy_named|{"name":"Anna Visser"}');
        expect(msg.isStreaming).toBe(false);
        expect(msg.isError).toBe(true);
        expect(msg.errorCode).toBe('turn_busy');
    });

    it('without a name it says someone in the project', () => {
        expect(send({ holderUserId: 'u2', holderName: null }).content).toBe('chat.turn_busy');
    });
});

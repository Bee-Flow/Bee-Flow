import { describe, it, expect } from 'vitest';

import { dispatchSSEEvent } from '../dispatch';
import { partial, stub } from '@/test/mocks';

/**
 * `length_limit`: the answer stopped at the output cap and the server had no
 * continuation left (server core/agentRuntime/chatStream/lengthContinuation.mts).
 * The answer is marked, so the bubble says so and offers Continue.
 */

const ID = 'assistant-1';

describe('length_limit', () => {
    it('marks the answer being written as cut off at the length limit', () => {
        let messages: { id: string; role: string; content: string; lengthLimited?: boolean }[] = [
            { id: ID, role: 'assistant', content: 'A long answer that sto' },
            { id: 'other', role: 'assistant', content: 'Earlier' },
        ];
        const ctx = { setMessages: (fn: (m: typeof messages) => typeof messages) => { messages = fn(messages); } };
        const ids = { assistantMsgId: ID, activeIdRef: { current: ID }, contentRef: { current: '' }, flusher: { flushNow: () => {} }, workRef: { current: null } };
        dispatchSSEEvent(stub<Parameters<typeof dispatchSSEEvent>[0]>(ctx), 'length_limit', {}, partial<Parameters<typeof dispatchSSEEvent>[3]>(ids));
        expect(messages[0].lengthLimited).toBe(true);
        expect(messages[1].lengthLimited).toBeUndefined();
    });
});

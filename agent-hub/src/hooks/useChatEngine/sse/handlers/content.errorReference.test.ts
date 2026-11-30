import { describe, it, expect } from 'vitest';

import { dispatchSSEEvent } from '../dispatch';
import { partial, stub } from '@/test/mocks';

/**
 * A failed turn names its cause and keeps the reference the server logged it
 * under, so the bubble can show it and an administrator can find the failure.
 */

const ID = 'assistant-1';

function harness() {
    let messages: Record<string, unknown>[] = [{ id: ID, role: 'assistant', content: '', isStreaming: true }];
    const ctx = {
        setMessages: (fn: (m: typeof messages) => typeof messages) => { messages = fn(messages); },
        tRef: { current: (k: string) => k },
    };
    const ids = {
        assistantMsgId: ID,
        activeIdRef: { current: ID },
        contentRef: { current: '' },
        flusher: { flushNow: () => {} },
        workRef: { current: null },
    };
    return {
        send: (data: Record<string, unknown>) => dispatchSSEEvent(stub<Parameters<typeof dispatchSSEEvent>[0]>(ctx), 'error', data, partial<Parameters<typeof dispatchSSEEvent>[3]>(ids)),
        get msg() { return messages[0]; },
    };
}

describe('error event', () => {
    it('shows the server\'s reason and keeps its reference and code', () => {
        const h = harness();
        h.send({
            error: 'No AI provider is available for this model. Ask an administrator to check the model configuration.',
            errorType: 'permanent', correlationId: 'ref-123', code: 'provider_unavailable',
        });
        expect(h.msg.isError).toBe(true);
        expect(h.msg.isStreaming).toBe(false);
        expect(h.msg.content).toBe('No AI provider is available for this model. Ask an administrator to check the model configuration.');
        expect(h.msg.correlationId).toBe('ref-123');
        expect(h.msg.errorCode).toBe('provider_unavailable');
    });

    it('a failure without a reference adds none', () => {
        const h = harness();
        h.send({ error: 'Something failed' });
        expect(h.msg).not.toHaveProperty('correlationId');
        expect(h.msg).not.toHaveProperty('errorCode');
    });
});

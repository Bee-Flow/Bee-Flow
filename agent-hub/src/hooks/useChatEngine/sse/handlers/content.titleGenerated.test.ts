import { describe, it, expect } from 'vitest';

import { dispatchSSEEvent } from '../dispatch';
import { partial, stub } from '@/test/mocks';

/**
 * An agent chat sends `done` at its last token and its title right after, on
 * the same stream. The list that `done` re-read still had the old name, so the
 * title event reads it again.
 */
function send(data: Record<string, unknown>) {
    const created: string[] = [];
    const ctx = { setMessages: () => {}, onConversationCreated: (id: string) => created.push(id) };
    const ids = { assistantMsgId: 'a1', activeIdRef: { current: 'a1' }, contentRef: { current: '' }, flusher: { flushNow: () => {} }, workRef: { current: null } };
    dispatchSSEEvent(stub<Parameters<typeof dispatchSSEEvent>[0]>(ctx), 'title_generated', data, partial<Parameters<typeof dispatchSSEEvent>[3]>(ids));
    return created;
}

describe('title_generated', () => {
    it('reads the conversation list again for the titled conversation', () => {
        expect(send({ title: 'Verhuisplanning', conversationId: 'c1' })).toEqual(['c1']);
    });

    it('without a conversation id it does nothing', () => {
        expect(send({ title: 'Verhuisplanning' })).toEqual([]);
    });
});

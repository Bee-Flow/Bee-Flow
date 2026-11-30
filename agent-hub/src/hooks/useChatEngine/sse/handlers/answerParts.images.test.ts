import { describe, expect, it } from 'vitest';

import { dispatchSSEEvent } from '../dispatch';
import type { ChatMessage, SseDispatchContext, SseDispatchIds, SseEventData } from '../../types';

function conversation() {
    let messages = [{ id: 'a', role: 'assistant', content: '' }] as unknown as ChatMessage[];
    const setMessages = (update: (prev: ChatMessage[]) => ChatMessage[]) => { messages = update(messages); };
    const ctx = { setMessages } as unknown as SseDispatchContext;
    const ids = { assistantMsgId: 'a', activeIdRef: { current: 'a' } } as unknown as SseDispatchIds;
    return {
        image: (data: Record<string, unknown>) => dispatchSSEEvent(ctx, 'image', data as SseEventData, ids),
        images: () => messages[0].images || [],
    };
}

describe('image — a generated image on the answer', () => {
    it('keeps where it is stored, its reference and what is left of the limit', () => {
        const c = conversation();
        c.image({ data: 'AAAA', mimeType: 'image/png', url: '/api/storage/file/users/u1/images/a.png', ref: 'asset:img_0123456789abcdef01234567', remaining: { window: 'day', limit: 10, left: 7 } });
        expect(c.images()).toEqual([{
            data: 'AAAA', mimeType: 'image/png', url: '/api/storage/file/users/u1/images/a.png',
            ref: 'asset:img_0123456789abcdef01234567', remaining: { window: 'day', limit: 10, left: 7 },
        }]);
    });

    it('an image without those extras stays as it was', () => {
        const c = conversation();
        c.image({ data: 'AAAA', mimeType: 'image/png' });
        expect(c.images()).toEqual([{ data: 'AAAA', mimeType: 'image/png' }]);
    });
});

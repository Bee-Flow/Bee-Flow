import { afterEach, describe, expect, it, vi } from 'vitest';

const { handoff } = vi.hoisted(() => ({ handoff: vi.fn() }));
vi.mock('@/components/chat/documentHandoff', () => ({ editDocumentInChat: handoff }));

import { editInChatAction, isPhone } from './editInChat';

const screenIs = (phone: boolean) => vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({ matches: phone && q.includes('max-width'), media: q }) as MediaQueryList);

describe('editInChatAction', () => {
    afterEach(() => { vi.restoreAllMocks(); handoff.mockReset(); });

    it('a document on its own page gets Edit: a new chat with it beside, in its project', () => {
        screenIs(false);
        const edit = editInChatAction({ id: 'd1', projectId: 'p1' }, false);
        edit?.();
        expect(handoff).toHaveBeenCalledWith('d1', 'p1');
    });

    it('beside a chat, or on a phone (no room beside the chat), there is no Edit', () => {
        screenIs(false);
        expect(editInChatAction({ id: 'd1' }, true)).toBeUndefined();
        screenIs(true);
        expect(isPhone()).toBe(true);
        expect(editInChatAction({ id: 'd1' }, false)).toBeUndefined();
    });
});

describe('withSave', () => {
    it('saves first, then opens the chat, also when the save failed', async () => {
        const order: string[] = [];
        const { withSave } = await import('./editInChat');
        const edit = withSave(async () => { order.push('save'); throw new Error('offline'); }, () => order.push('edit'));
        edit?.();
        await vi.waitFor(() => expect(order).toEqual(['save', 'edit']));
        expect(withSave(async () => undefined, undefined)).toBeUndefined();
    });
});

import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import scopedStorage from '@/utils/scopedStorage';
import { editDocumentInChat, takeDocumentHandoff } from '@/components/chat/documentHandoff';
import { useDocumentChat } from './documentChat';

/** The document panel and the chat Edit opened for it. */
describe('useDocumentChat', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        scopedStorage.setCurrentUser(null);
    });

    it('ties the document to the new chat once that chat has its id, and opens it beside that chat on Edit again', async () => {
        scopedStorage.setCurrentUser('u4');
        await editDocumentInChat('doc-8');
        takeDocumentHandoff();
        const open = vi.fn();
        const { rerender, unmount } = renderHook(({ chatId }) => useDocumentChat(chatId, true, { id: 'doc-8', open }), { initialProps: { chatId: null as string | null } });
        rerender({ chatId: 'c40' });
        expect(scopedStorage.getJSON('documents.documentChats')).toEqual({ 'doc-8': 'c40' });
        unmount();

        const recent = new Date(Date.now() - 60_000).toISOString();
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ id: 'c40', messages: [{ role: 'user', content: 'x', timestamp: recent }] }), { headers: { 'Content-Type': 'application/json' } })));
        const other = vi.fn();
        const { rerender: move } = renderHook(({ chatId }) => useDocumentChat(chatId, true, { id: null, open: other }), { initialProps: { chatId: 'c41' as string | null } });
        await editDocumentInChat('doc-8');
        expect(other).not.toHaveBeenCalled();
        move({ chatId: 'c40' });
        expect(other).toHaveBeenCalledWith('doc-8');
    });

    it('a chat already on screen opens a document parked for it at once', async () => {
        scopedStorage.setCurrentUser('u5');
        scopedStorage.setJSON('documents.documentChats', { 'doc-9': 'c50' });
        const recent = new Date(Date.now() - 60_000).toISOString();
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ id: 'c50', messages: [{ role: 'user', content: 'x', timestamp: recent }] }), { headers: { 'Content-Type': 'application/json' } })));
        const open = vi.fn();
        renderHook(() => useDocumentChat('c50', true, { id: null, open }));
        await editDocumentInChat('doc-9');
        expect(open).toHaveBeenCalledWith('doc-9');
    });
});

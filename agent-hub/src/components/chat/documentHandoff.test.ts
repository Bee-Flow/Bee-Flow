import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import scopedStorage from '@/utils/scopedStorage';
import {
    documentParkedForChat, editDocumentInChat, noteDocumentChat, onDocumentHandoff, onDocumentHandoffProject, takeDocumentForChat, takeDocumentHandoff,
} from './documentHandoff';

/** "Edit" on a Bee Flow document: a new regular chat opens with the document beside it. */
describe('a document handed to a new chat', () => {
    it('opens the new chat and waits there until the chat\'s side panel takes it', () => {
        window.history.replaceState(null, '', '/app/documents');
        void editDocumentInChat('doc-1');
        expect(window.location.pathname).toBe('/app');
        const open = vi.fn();
        onDocumentHandoff(open)();
        expect(open).toHaveBeenCalledWith('doc-1');
        expect(takeDocumentHandoff()).toBeNull();
    });

    it('a chat already on screen takes it at once', () => {
        const open = vi.fn();
        const stop = onDocumentHandoff(open);
        void editDocumentInChat('doc-2');
        stop();
        expect(open).toHaveBeenCalledWith('doc-2');
    });

    it('a document of a project hands its project to the new chat; one outside a project hands none', () => {
        const adopt = vi.fn();
        const stop = onDocumentHandoffProject(adopt);
        void editDocumentInChat('doc-3', 'p1');
        void editDocumentInChat('doc-4');
        stop();
        takeDocumentHandoff();
        expect(adopt.mock.calls).toEqual([['p1']]);
    });
});

/** Edit again on a document opens the chat Edit opened for it before while that chat is still in use. */
describe('Edit again on a document whose chat is still in use', () => {
    const NOW = Date.parse('2026-12-04T13:00:00Z');
    const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

    function chatWith(rows: unknown[]) {
        const fetched = vi.fn(async (url: string) => (String(url).includes('/ai/direct/conversations/c30')
            ? new Response(JSON.stringify({ id: 'c30', messages: rows }), { headers: { 'Content-Type': 'application/json' } })
            : new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } })));
        vi.stubGlobal('fetch', fetched);
        return fetched;
    }

    beforeEach(() => {
        scopedStorage.setCurrentUser('u3');
        vi.spyOn(Date, 'now').mockReturnValue(NOW);
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        takeDocumentHandoff();
        takeDocumentForChat('c30');
        scopedStorage.setCurrentUser(null);
    });

    it('the new chat is tied to the document once it has its id, and Edit again opens that chat with the document beside it', async () => {
        await editDocumentInChat('doc-5');
        takeDocumentHandoff();
        noteDocumentChat('c30', 'doc-5');
        chatWith([{ role: 'user', content: 'maak de titel rood', timestamp: ago(30) }, { role: 'assistant', content: 'ok', timestamp: ago(29) }]);
        window.history.replaceState(null, '', '/app/documents');
        await editDocumentInChat('doc-5');
        expect(window.location.pathname).toBe('/app/d/c30');
        expect(takeDocumentHandoff()).toBeNull();
        expect(documentParkedForChat('other')).toBeNull();
        expect(takeDocumentForChat('c30')).toBe('doc-5');
        expect(takeDocumentForChat('c30')).toBeNull();
    });

    it('a chat last used more than eight hours ago, or gone, gets a new chat', async () => {
        await editDocumentInChat('doc-6');
        takeDocumentHandoff();
        noteDocumentChat('c30', 'doc-6');
        chatWith([{ role: 'user', content: 'hoi', timestamp: ago(9 * 60) }]);
        await editDocumentInChat('doc-6');
        expect(window.location.pathname).toBe('/app');
        expect(takeDocumentHandoff()).toBe('doc-6');
        expect(takeDocumentForChat('c30')).toBeNull();
    });

    it('a document only opened beside a chat, not handed by Edit, is not tied to it', async () => {
        noteDocumentChat('c30', 'doc-7');
        chatWith([{ role: 'user', content: 'hoi', timestamp: ago(5) }]);
        await editDocumentInChat('doc-7');
        expect(window.location.pathname).toBe('/app');
        expect(takeDocumentHandoff()).toBe('doc-7');
    });
});

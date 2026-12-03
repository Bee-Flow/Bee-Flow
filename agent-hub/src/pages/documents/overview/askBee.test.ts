import { afterEach, describe, expect, it, vi } from 'vitest';
import { takeFileOpen } from '@/components/chat/sideFile/fileOpenHandoff';
import { takeComposerHandoff } from '@/components/chat/composerHandoff';
import { askBeeAboutLibraryFile, askBeeInChat, conversationPath } from './askBee';

/** "Ask Bee" is always the regular chat with the file on the right: the file's own chat, or the one the server makes for a library file. */
describe('"Ask Bee" about a file', () => {
    afterEach(() => { vi.unstubAllGlobals(); });

    it('opens the chat a chat file belongs to, with that version to show on the right', () => {
        askBeeInChat({ id: 'c1', kind: 'direct' }, 'Offerte.docx', 2);
        expect(window.location.pathname).toBe('/app/d/c1');
        expect(takeFileOpen('c1')).toEqual({ conversationId: 'c1', name: 'Offerte.docx', version: 2 });
        expect(conversationPath({ id: 'c2', kind: 'agent', agentId: 'a1' })).toBe('/app/a/a1/c2');
    });

    it('a file from an agent\'s chat goes into a new regular chat, attached, since an agent chat has no file panel', async () => {
        const fetched = vi.fn(async () => new Response('PK', { headers: { 'Content-Type': 'application/octet-stream' } }));
        vi.stubGlobal('fetch', fetched);
        await askBeeInChat({ id: 'c3', kind: 'agent', agentId: 'a1' }, 'Offerte.docx', null, 'users/u1/documents/o.docx');
        expect(String((fetched.mock.calls[0] as unknown as [string])[0])).toContain('/api/storage/file/users%2Fu1%2Fdocuments%2Fo.docx');
        const handed = takeComposerHandoff();
        expect(handed?.files.map((f) => f.name)).toEqual(['Offerte.docx']);
        expect(takeFileOpen('c3')).toBeNull();
        expect(window.location.pathname).not.toContain('/app/a/');
    });

    it('asks the server to put a library file in a chat, then opens that chat with the file beside it', async () => {
        const fetched = vi.fn(async () => new Response(JSON.stringify({ conversationId: 'c9', card: { name: 'Jaarrekening.docx', officeOf: { name: 'Jaarrekening.docx' } } }), { headers: { 'Content-Type': 'application/json' } }));
        vi.stubGlobal('fetch', fetched);
        await askBeeAboutLibraryFile('doc1', 'fallback.docx');
        const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
        expect(String(url)).toContain('/api/studio-documents/doc1/file/chat');
        expect(init.method).toBe('POST');
        expect(window.location.pathname).toBe('/app/d/c9');
        expect(takeFileOpen('c9')).toEqual({ conversationId: 'c9', name: 'Jaarrekening.docx', version: null });
    });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { takeFileOpen } from '@/components/chat/sideFile/fileOpenHandoff';
import { takeComposerHandoff, takeImageWanted } from '@/components/chat/composerHandoff';
import { askBeeAboutChatPicture, askBeeAboutLibraryFile, askBeeInChat, conversationPath } from './askBee';
import scopedStorage from '@/utils/scopedStorage';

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

    it('a picture from a chat goes into a new regular chat, attached, with Image on for that chat', async () => {
        const fetched = vi.fn(async () => new Response('PNG', { headers: { 'Content-Type': 'image/png' } }));
        vi.stubGlobal('fetch', fetched);
        await askBeeAboutChatPicture({ id: 'c4', kind: 'direct' }, 'groepenkast.png', 'users/u1/images/g.png');
        expect(String((fetched.mock.calls[0] as unknown as [string])[0])).toContain('/api/storage/file/users%2Fu1%2Fimages%2Fg.png');
        expect(takeComposerHandoff()?.files.map((f) => f.name)).toEqual(['groepenkast.png']);
        expect(window.location.pathname).not.toContain('/app/d/c4');
        expect(takeImageWanted()).toBe(true);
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

    it('Edit again on a file whose chat has no word of the person yet opens that chat, not another untitled one', async () => {
        scopedStorage.setCurrentUser('u1');
        let spoke = false;
        const fetched = vi.fn(async (url: string) => {
            if (String(url).includes('/ai/direct/conversations/c10')) {
                return new Response(JSON.stringify({ id: 'c10', messages: [{ role: 'assistant', content: 'file' }, ...(spoke ? [{ role: 'user', content: 'hi' }] : [])] }), { headers: { 'Content-Type': 'application/json' } });
            }
            return new Response(JSON.stringify({ conversationId: 'c10', card: { officeOf: { name: 'Plan.docx' } } }), { headers: { 'Content-Type': 'application/json' } });
        });
        vi.stubGlobal('fetch', fetched);
        try {
            const posts = () => fetched.mock.calls.filter(([url]) => String(url).includes('/file/chat')).length;
            await askBeeAboutLibraryFile('doc2', 'Plan.docx', 3);
            expect(posts()).toBe(1);
            await askBeeAboutLibraryFile('doc2', 'Plan.docx', 3);
            expect(posts()).toBe(1);
            expect(window.location.pathname).toBe('/app/d/c10');
            expect(takeFileOpen('c10')).toEqual({ conversationId: 'c10', name: 'Plan.docx', version: null });
            await askBeeAboutLibraryFile('doc2', 'Plan.docx', 4);
            expect(posts()).toBe(2);
            spoke = true;
            await askBeeAboutLibraryFile('doc2', 'Plan.docx', 4);
            expect(posts()).toBe(3);
        } finally {
            scopedStorage.setCurrentUser(null);
        }
    });

    describe('Edit again on a file whose chat the person worked in', () => {
        const NOW = Date.parse('2026-12-04T13:00:00Z');
        const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
        const opened = { role: 'assistant', content: 'file', fileOpen: { documentId: 'doc3', name: 'Deck.pptx', version: 2 }, timestamp: ago(60) };
        const changed = (minutes: number, name = 'Deck.pptx', version = 3) => ({ role: 'assistant', content: 'ok', timestamp: ago(minutes), files: [{ officeOf: { name, version, library: name === 'Deck.pptx' ? { documentId: 'doc3' } : null } }] });

        /** Edit twice on doc3 with the chat holding `rows` by the second time; the calls the second Edit made. */
        async function editTwice(rows: unknown[], version = 3) {
            scopedStorage.setCurrentUser('u2');
            vi.spyOn(Date, 'now').mockReturnValue(NOW);
            const fetched = vi.fn(async (url: string) => {
                if (String(url).includes('/ai/direct/conversations/c20')) return new Response(JSON.stringify({ id: 'c20', messages: rows }), { headers: { 'Content-Type': 'application/json' } });
                if (String(url).includes('/file/chat')) return new Response(JSON.stringify({ conversationId: 'c21', card: { officeOf: { name: 'Deck.pptx' } }, message: {} }), { headers: { 'Content-Type': 'application/json' } });
                return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
            });
            vi.stubGlobal('fetch', fetched);
            scopedStorage.setJSON('documents.editChats', { doc3: { conversationId: 'c20', version: 2, name: 'Deck.pptx' } });
            try {
                await askBeeAboutLibraryFile('doc3', 'Deck.pptx', version);
                return { posts: (fetched.mock.calls as unknown as [string, RequestInit][]).filter(([url]) => String(url).includes('/file/chat')).map(([, init]) => JSON.parse(String(init.body))), path: window.location.pathname };
            } finally {
                vi.restoreAllMocks();
                scopedStorage.setCurrentUser(null);
            }
        }

        it('opens that chat again while it is recent and still on this file, with no new chat', async () => {
            const out = await editTwice([opened, { role: 'user', content: 'titel rood', timestamp: ago(50) }, changed(49)]);
            expect(out.posts).toEqual([]);
            expect(out.path).toBe('/app/d/c20');
        });

        it('puts a newer version of the file into that chat first', async () => {
            const out = await editTwice([opened, { role: 'user', content: 'titel rood', timestamp: ago(50) }, changed(49)], 5);
            expect(out.posts).toEqual([{ conversationId: 'c20' }]);
            expect(out.path).toBe('/app/d/c20');
        });

        it('a chat that moved on to another file, or was last used more than eight hours ago, gets a new chat', async () => {
            const other = await editTwice([opened, { role: 'user', content: 'titel rood', timestamp: ago(50) }, changed(40, 'Begroting.xlsx', 1)]);
            expect(other.posts).toEqual([{}]);
            expect(other.path).toBe('/app/d/c21');
            const old = await editTwice([{ ...opened, timestamp: ago(600) }, { role: 'user', content: 'titel rood', timestamp: ago(590) }, changed(9 * 60)]);
            expect(old.posts).toEqual([{}]);
        });
    });
});

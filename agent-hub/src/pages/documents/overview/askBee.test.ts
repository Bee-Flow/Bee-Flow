import { afterEach, describe, expect, it, vi } from 'vitest';
import { takeComposerFiles, takeFileOpen } from '@/components/chat/composerHandoff';
import { askBee, conversationPath } from './askBee';

/** "Ask Bee" is always the regular chat: the file's own chat at the version shown, or a new chat with the file attached. */
describe('"Ask Bee" about a file', () => {
    afterEach(() => { vi.unstubAllGlobals(); takeComposerFiles(); });

    it('opens the chat the file belongs to, with that version to show on the right', async () => {
        await askBee({ name: 'Offerte.docx', version: 2, conversation: { id: 'c1', kind: 'direct' } });
        expect(window.location.pathname).toBe('/app/d/c1');
        expect(takeFileOpen('c1')).toEqual({ conversationId: 'c1', name: 'Offerte.docx', version: 2 });
        expect(conversationPath({ id: 'c2', kind: 'agent', agentId: 'a1' })).toBe('/app/a/a1/c2');
    });

    it('starts a new chat with a file that has no chat, attached as its own bytes', async () => {
        const fetched = vi.fn(async () => new Response('%PDF', { headers: { 'Content-Type': 'application/pdf' } }));
        vi.stubGlobal('fetch', fetched);
        await askBee({ name: 'Scan.pdf', version: null, storageKey: 'users/me/uploads/scan.pdf' });
        expect(String((fetched.mock.calls[0] as unknown[] | undefined)?.[0])).toContain('/api/storage/file/');
        expect(window.location.pathname).toBe('/app');
        expect(takeComposerFiles()?.map((f) => [f.name, f.type])).toEqual([['Scan.pdf', 'application/pdf']]);
        expect(takeFileOpen('c1')).toBeNull();
    });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { pickLibraryFile } from './libraryPick';
import { takeComposerHandoff } from '@/components/chat/composerHandoff';

/** "From Documents" in the chat: a picture rides along with the message, another file joins the chat beside it. */
const ports = () => ({ conversationId: 'c1' as string | null, addMessage: vi.fn(), failed: vi.fn() });

afterEach(() => { vi.unstubAllGlobals(); takeComposerHandoff(); });

describe('a file picked from Documents in the chat', () => {
    it('a picture is attached to the message being written, under its own name', async () => {
        const fetched = vi.fn(async () => new Response('png', { headers: { 'Content-Type': 'image/png' } }));
        vi.stubGlobal('fetch', fetched);
        const p = ports();
        await pickLibraryFile({ id: 'f2', name: 'logo.png', docType: 'file', file: { family: 'picture' } }, p);
        expect(p.failed).not.toHaveBeenCalled();
        expect(String((fetched.mock.calls[0] as unknown as [string])[0])).toContain('/api/studio-documents/f2/file/download');
        const handed = takeComposerHandoff();
        expect(handed?.files.map((f) => [f.name, f.type])).toEqual([['logo.png', 'image/png']]);
        expect(p.addMessage).not.toHaveBeenCalled();
        expect(p.failed).not.toHaveBeenCalled();
    });

    it('a deck is put into this chat as its card and shown beside it', async () => {
        const message = { role: 'assistant', files: [{ officeOf: { name: 'Geschiedenis-van-AI.pptx', version: 9 } }] };
        const fetched = vi.fn(async () => new Response(JSON.stringify({ message }), { headers: { 'Content-Type': 'application/json' } }));
        vi.stubGlobal('fetch', fetched);
        const opened: unknown[] = [];
        const take = (e: Event) => { e.preventDefault(); opened.push((e as CustomEvent).detail); };
        window.addEventListener('beeflow:open-file-side', take);
        try {
            const p = ports();
            await pickLibraryFile({ id: 'f1', name: 'Geschiedenis-van-AI.pptx', docType: 'file', file: { family: 'powerpoint' } }, p);
            const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
            expect(String(url)).toContain('/api/studio-documents/f1/file/chat');
            expect(JSON.parse(String(init.body))).toEqual({ conversationId: 'c1' });
            expect(p.addMessage).toHaveBeenCalledWith(message);
            expect(opened).toEqual([{ name: 'Geschiedenis-van-AI.pptx' }]);
        } finally {
            window.removeEventListener('beeflow:open-file-side', take);
        }
    });

    it('a file that cannot be had says so with its name', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500, headers: { 'Content-Type': 'application/json' } })));
        const p = ports();
        await pickLibraryFile({ id: 'f1', name: 'Offerte.pdf', docType: 'file', file: { family: 'pdf' } }, p);
        expect(p.failed).toHaveBeenCalledWith('Offerte.pdf');
        expect(p.addMessage).not.toHaveBeenCalled();
    });
});

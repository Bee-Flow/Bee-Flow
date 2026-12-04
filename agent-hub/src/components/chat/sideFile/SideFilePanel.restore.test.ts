import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreVia } from './SideFilePanel';

/** The three routes a restore may take, answered here (the calls kept per route). */
const lib = { restoreLibraryFile: vi.fn(), putLibraryFileInChat: vi.fn() };
const chat = { restoreFileVersion: vi.fn() };
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

async function answer(url: string, init?: RequestInit): Promise<Response> {
    const u = String(url);
    const body = (init?.body ? JSON.parse(String(init.body)) : {}) as { version?: number; conversationId?: string; file?: string };
    const id = decodeURIComponent(u.split('/api/studio-documents/')[1]?.split('/')[0] ?? '');
    if (u.includes('/file/restore')) return json({ version: await lib.restoreLibraryFile(id, body.version) });
    if (u.includes('/file/chat')) return json({ message: await lib.putLibraryFileInChat(id, body.conversationId) });
    return json(await chat.restoreFileVersion(body.file, body.conversationId));
}

/** "Restore this version" beside the chat, for a file of Documents and for a file of the chat. */
const v1 = { name: 'Kwartaaloverzicht.xlsx', version: 1, key: 'users/u1/library/lib-1/v1.xlsx', changed: [] };

beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(answer));
    lib.restoreLibraryFile.mockReset().mockResolvedValue(5);
    lib.putLibraryFileInChat.mockReset().mockResolvedValue({ id: 'row', fileOpen: { version: 5 } });
    chat.restoreFileVersion.mockReset().mockResolvedValue({ message: { id: 'r', fileRestore: { from: 1, version: 5 } } });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('restoring a version beside the chat', () => {
    it('a version only Documents holds is restored in Documents, and its new version is put into the chat', async () => {
        const done = await restoreVia(v1, { conversationId: 'c1', libraryId: 'lib-1', heldByChat: false });
        expect(lib.restoreLibraryFile).toHaveBeenCalledWith('lib-1', 1);
        expect(lib.putLibraryFileInChat).toHaveBeenCalledWith('lib-1', 'c1');
        expect(chat.restoreFileVersion).not.toHaveBeenCalled();
        expect(done).toEqual({ message: { id: 'row', fileOpen: { version: 5 } }, from: 1, version: 5 });
    });

    it('a version the chat holds goes through the chat, as before', async () => {
        const done = await restoreVia(v1, { conversationId: 'c1', libraryId: 'lib-1', heldByChat: true });
        expect(chat.restoreFileVersion).toHaveBeenCalledWith(v1.key, 'c1');
        expect(lib.restoreLibraryFile).not.toHaveBeenCalled();
        expect(done.version).toBe(5);
    });

    it('in Documents the library\'s own restore says the version it made', async () => {
        const restore = vi.fn().mockResolvedValue(7);
        const done = await restoreVia(v1, { conversationId: null, libraryId: null, heldByChat: false, library: { downloadUrl: () => '', restore } });
        expect(restore).toHaveBeenCalledWith(1);
        expect(done).toEqual({ message: {}, from: 1, version: 7 });
    });
});

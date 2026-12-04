import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '@/components/shared/Toast';
import { withQueryClient } from '@/test/queryWrapper';
import { ChatPlaceContext, type ChatPlace } from '../chatPlaceContext';
import { FileCardRow, type GeneratedFile } from './FileCard';

/** "Save to Documents" on a file card in a chat: every version of the file's line goes to the library, or to the project of a project chat. */

const card: GeneratedFile = { kind: 'word', name: 'Offerte.docx', url: '/api/storage/file/users/u1/documents/x_Offerte.docx', officeOf: { name: 'Offerte.docx', version: 2 } };
const inChat = (file: GeneratedFile, place: ChatPlace | null) => render(withQueryClient(<ChatPlaceContext.Provider value={place}><FileCardRow file={file} /><Toaster /></ChatPlaceContext.Provider>));

function stubServer(status = 201, body: unknown = { document: { id: 'd1', name: 'Offerte.docx' } }) {
    const fetched = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetched);
    return fetched;
}
const sent = (fetched: ReturnType<typeof stubServer>) => {
    const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
    return { url: String(url), body: JSON.parse(String(init.body)) as Record<string, unknown> };
};

describe('Save to Documents on a chat file card', () => {
    afterEach(() => { vi.unstubAllGlobals(); });

    it('keeps the file of this chat in Documents and says so', async () => {
        const fetched = stubServer();
        inChat(card, { conversationId: 'c1', projectId: null });
        await userEvent.setup().click(screen.getByRole('button', { name: 'Save to Documents: Offerte.docx' }));
        await waitFor(() => expect(fetched).toHaveBeenCalled());
        expect(sent(fetched)).toEqual({ url: expect.stringContaining('/api/studio-documents/files/from-chat'), body: { conversationId: 'c1', name: 'Offerte.docx' } });
        expect(await screen.findByText('"Offerte.docx" is in Documents.')).toBeInTheDocument();
    });

    it('offers the project in a project chat', async () => {
        const fetched = stubServer();
        inChat(card, { conversationId: 'c1', projectId: 'p1' });
        await userEvent.setup().click(screen.getByRole('button', { name: 'Save to the project: Offerte.docx' }));
        await waitFor(() => expect(fetched).toHaveBeenCalled());
        expect(sent(fetched).body).toEqual({ conversationId: 'c1', name: 'Offerte.docx', projectId: 'p1' });
    });

    it('says when the file is in Documents already', async () => {
        stubServer(409, { error: 'already', code: 'already_in_documents' });
        inChat(card, { conversationId: 'c1', projectId: null });
        await userEvent.setup().click(screen.getByRole('button', { name: 'Save to Documents: Offerte.docx' }));
        expect(await screen.findByText('This file is already in Documents.')).toBeInTheDocument();
    });

    it('saved again, it says the file is in Documents already, not a second time saved', async () => {
        stubServer(200, { document: { id: 'd1', name: 'Offerte.docx' }, alreadyInDocuments: true });
        inChat(card, { conversationId: 'c1', projectId: null });
        await userEvent.setup().click(screen.getByRole('button', { name: 'Save to Documents: Offerte.docx' }));
        expect(await screen.findByText('This file is already in Documents.')).toBeInTheDocument();
        expect(screen.queryByText('"Offerte.docx" is in Documents.')).not.toBeInTheDocument();
    });

    it('is not offered outside a chat, nor on a file that is in the library already', () => {
        inChat(card, null);
        expect(screen.queryByTestId('generated-file-save')).not.toBeInTheDocument();
        inChat({ ...card, url: '/api/studio-documents/d1/file/download?version=2' }, { conversationId: 'c1', projectId: null });
        expect(screen.queryByTestId('generated-file-save')).not.toBeInTheDocument();
    });

    it('a card\'s actions share one quiet look, and its name stays on one line with its end in sight', () => {
        const long = { ...card, name: 'Offerte groepenkast nieuwe opmaak definitief.docx', officeOf: { name: 'Offerte groepenkast nieuwe opmaak definitief.docx', version: 2 } };
        inChat(long, { conversationId: 'c1', projectId: null });
        const open = screen.getByTestId('generated-file-open-beside');
        const download = screen.getByRole('link', { name: 'Download' });
        expect(open.className).toBe(download.className);
        const name = screen.getByTitle(long.name);
        expect(name.className).not.toContain('line-clamp');
        expect(name.lastElementChild?.lastElementChild).toHaveTextContent('tief.docx');
    });
});

import { render, screen, waitFor } from '@testing-library/react';
import { renderHook, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentTray from '../InputArea/AttachmentTray';
import MessageAttachments from '../MessageItem/MessageAttachments';
import useSideFileState from '@/AgentHub/useSideFileState';
import type { PdfDocHandle } from '@/components/shared/pdf/pdfTypes';
import LocalFilePanel from './LocalFilePanel';
import { blobOfDataUrl } from './openComposerFile';
import { OPEN_FILE_SIDE_EVENT, type OpenFileDetail } from './sideFileEvents';
import { withQueryClient } from '@/test/queryWrapper';
import { fileSelectionPayload } from '@/AgentHub/sideFileTurn';
import type { GridWindow } from '@/api/queries/filePreviews';
import { gridCell } from './grid/SheetGrid.testkit';

/**
 * A file opens in the panel from its chip: in the composer before it is sent (its own bytes; a PDF is drawn from them,
 * an Office file is kept as a draft and drawn through the preview; what is selected goes with the message that carries
 * the file), and on the sent message (by name, the stored copy).
 */
const PDF_URL = `data:application/pdf;base64,${btoa('%PDF-1.4 test')}`;
const DOCX_URL = `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${btoa('PK docx')}`;

const listen = () => {
    const seen = vi.fn((e: Event) => e.preventDefault());
    window.addEventListener(OPEN_FILE_SIDE_EVENT, seen);
    return { seen, detail: (i = 0) => (seen.mock.calls[i]?.[0] as CustomEvent<OpenFileDetail>).detail, stop: () => window.removeEventListener(OPEN_FILE_SIDE_EVENT, seen) };
};

let stop: (() => void) | null = null;
afterEach(() => { stop?.(); stop = null; });

describe('a chip in the composer, before sending', () => {
    it('opens a PDF or Office file beside the chat with its own bytes; an image stays a picture', async () => {
        const user = userEvent.setup();
        const l = listen();
        stop = l.stop;
        render(<AttachmentTray onRemove={vi.fn()} attachments={[
            { name: 'Offerte.pdf', type: 'application/pdf', size: 13, content: PDF_URL },
            { name: 'Brief.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 7, content: DOCX_URL },
            { name: 'notes.txt', type: 'text/plain', size: 3, content: 'data:text/plain;base64,YWJj' },
        ]} />);
        await user.click(screen.getByRole('button', { name: 'Open Offerte.pdf beside the chat' }));
        expect(l.detail().name).toBe('Offerte.pdf');
        expect(await l.detail().local?.text()).toBe('%PDF-1.4 test');
        await user.click(screen.getByRole('button', { name: 'Open Brief.docx beside the chat' }));
        expect(l.detail(1).local?.type).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        expect(screen.queryByRole('button', { name: 'Open notes.txt beside the chat' })).toBeNull();
    });

    it('reads a data address into its bytes', async () => {
        expect(await blobOfDataUrl('data:text/plain;base64,YWJj')?.text()).toBe('abc');
        expect(blobOfDataUrl('https://example.test/a.pdf')).toBeNull();
    });
});

describe('the panel with a file that is not sent yet', () => {
    const engine = vi.fn(async (): Promise<PdfDocHandle> => ({
        numPages: 1,
        getPage: async () => ({ width: 600, height: 800, render: () => ({ promise: Promise.resolve(), cancel: () => {} }) }),
        destroy: () => {},
    }));

    it('draws a PDF from its bytes, says an Office file shows once sent when it cannot be kept, and offers no versions', async () => {
        const { result } = renderHook(() => useSideFileState(() => {}));
        const pdf = blobOfDataUrl(PDF_URL) as Blob;
        act(() => result.current.open({ name: 'Offerte.pdf', local: pdf }));
        const { unmount } = render(withQueryClient(<LocalFilePanel state={result.current} blob={pdf} openPdf={engine} />));
        await waitFor(() => expect(engine).toHaveBeenCalled());
        expect(screen.getByRole('heading', { name: 'Offerte.pdf' })).toBeInTheDocument();
        expect(screen.queryByTestId('file-panel-version')).toBeNull();
        unmount();
        // An Office file that cannot be kept for a look (no storage, refused): it shows once sent.
        const docx = new Blob(['PK']);
        act(() => result.current.open({ name: 'Brief.docx', local: docx }));
        const refused = { create: vi.fn(async () => { throw new Error('refused'); }), remove: vi.fn(async () => undefined) };
        render(withQueryClient(<LocalFilePanel state={result.current} blob={docx} draftApi={refused} />));
        expect(await screen.findByText('This file shows here once your message is sent.')).toBeInTheDocument();
        expect(refused.create).toHaveBeenCalledWith(docx, 'Brief.docx');
    });

    it('keeps an Office file as a draft while the panel shows it, draws it through the preview, and removes it after', async () => {
        const { result } = renderHook(() => useSideFileState(() => {}));
        const docx = new Blob(['PK']);
        act(() => result.current.open({ name: 'Brief.docx', local: docx }));
        const drafts = { create: vi.fn(async () => 'users/ann/drafts/1-a.docx'), remove: vi.fn(async () => undefined) };
        const fetched: string[] = [];
        const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
            fetched.push(String(url));
            return new Response(JSON.stringify({ code: 'renderer_unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } });
        });
        try {
            const { unmount } = render(withQueryClient(<LocalFilePanel state={result.current} blob={docx} draftApi={drafts} />));
            expect(await screen.findByText('No preview for this file here. You can still ask the AI to change it.')).toBeInTheDocument();
            expect(fetched.some((u) => u.includes('file=users%2Fann%2Fdrafts%2F1-a.docx') && u.includes('part=pdf'))).toBe(true);
            unmount();
            expect(drafts.remove).toHaveBeenCalledWith('users/ann/drafts/1-a.docx');
        } finally {
            fetchSpy.mockRestore();
        }
    });

    it('attach → select → send in one message: a cell selected in the draft goes with the message as version 1', async () => {
        const user = userEvent.setup();
        const { result } = renderHook(() => useSideFileState(() => {}));
        const xlsx = new Blob(['PK']);
        act(() => result.current.open({ name: 'Book.xlsx', local: xlsx }));
        const drafts = { create: vi.fn(async () => 'users/ann/drafts/2-b.xlsx'), remove: vi.fn(async () => undefined) };
        const grid: GridWindow = {
            sheets: [{ name: 'Data' }], sheet: 'Data', size: { rows: 2, columns: 2 }, frozen: { rows: 0, columns: 0 },
            columns: [], merges: [], styles: [{}], from: 1, to: 100,
            rows: [{ row: 1, cells: [{ column: 1, text: 'Item' }] }, { row: 2, cells: [{ column: 1, text: 'Pens' }] }],
        };
        const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(grid), { status: 200, headers: { 'content-type': 'application/json' } }));
        try {
            const view = render(withQueryClient(<LocalFilePanel state={result.current} blob={xlsx} draftApi={drafts} />));
            await waitFor(() => expect(gridCell(2, 1)).not.toBeNull());
            await user.click(gridCell(2, 1));
            expect(result.current.selection).toMatchObject({ name: 'Book.xlsx', version: 1 });
            expect(fileSelectionPayload(result.current)).toEqual({ fileSelection: { name: 'Book.xlsx', version: 1, items: ['Data!A2'] } });
            view.unmount();
        } finally {
            fetchSpy.mockRestore();
        }
    });

    it('turns into the sent copy (its latest version) once the message goes', () => {
        const { result } = renderHook(() => useSideFileState(() => {}));
        act(() => result.current.open({ name: 'Offerte.pdf', local: new Blob(['%PDF']) }));
        expect(result.current.file?.local).toBeInstanceOf(Blob);
        act(() => result.current.sent(['offerte.pdf']));
        expect(result.current.file).toEqual({ name: 'Offerte.pdf', version: null });
    });

    it('closes when its file was taken out of the composer before the message went (no sent copy to wait for)', () => {
        const { result } = renderHook(() => useSideFileState(() => {}));
        act(() => result.current.open({ name: 'report.docx', local: new Blob(['PK']) }));
        act(() => result.current.sent(['other.pdf']));
        expect(result.current.file).toBeNull();
    });

    it('leaves a file that is not from the composer as it is', () => {
        const { result } = renderHook(() => useSideFileState(() => {}));
        act(() => result.current.open({ name: 'Deck.pptx', version: 2 }));
        act(() => result.current.sent([]));
        expect(result.current.file).toEqual({ name: 'Deck.pptx', version: 2 });
    });
});

describe('a chip on a sent message', () => {
    it('its name opens the stored file beside the chat', async () => {
        const user = userEvent.setup();
        const l = listen();
        stop = l.stop;
        const msg = { id: 'm1', attachments: [{ name: 'Deck.pptx', type: 'application/vnd.ms-powerpoint', storageKey: 'users/u1/deck.pptx', url: '/api/storage/file/users/u1/deck.pptx' }] };
        render(<MessageAttachments msg={msg} isUser setLightboxImage={() => {}} />);
        await user.click(screen.getByTestId('attachment-name-open'));
        expect(l.detail()).toEqual({ name: 'Deck.pptx' });
    });
});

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

/**
 * A file opens in the panel from its chip: in the composer before it is sent (its own bytes; a PDF is drawn from them,
 * an Office file waits for the sent copy), and on the sent message (by name, the stored copy).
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

    it('draws a PDF from its bytes, says an Office file shows once sent, and offers no selecting or versions', async () => {
        const { result } = renderHook(() => useSideFileState(() => {}));
        const pdf = blobOfDataUrl(PDF_URL) as Blob;
        act(() => result.current.open({ name: 'Offerte.pdf', local: pdf }));
        const { unmount } = render(<LocalFilePanel state={result.current} blob={pdf} openPdf={engine} />);
        await waitFor(() => expect(engine).toHaveBeenCalled());
        expect(screen.getByRole('heading', { name: 'Offerte.pdf' })).toBeInTheDocument();
        expect(screen.queryByTestId('file-panel-version')).toBeNull();
        expect(screen.queryByTestId('file-panel-hint')).toBeNull();
        unmount();
        act(() => result.current.open({ name: 'Brief.docx', local: new Blob(['PK']) }));
        render(<LocalFilePanel state={result.current} blob={new Blob(['PK'])} />);
        expect(screen.getByText('This file shows here once your message is sent.')).toBeInTheDocument();
    });

    it('turns into the sent copy (its latest version) once the message goes', () => {
        const { result } = renderHook(() => useSideFileState(() => {}));
        act(() => result.current.open({ name: 'Offerte.pdf', local: new Blob(['%PDF']) }));
        expect(result.current.file?.local).toBeInstanceOf(Blob);
        act(() => result.current.sent());
        expect(result.current.file).toEqual({ name: 'Offerte.pdf', version: null });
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

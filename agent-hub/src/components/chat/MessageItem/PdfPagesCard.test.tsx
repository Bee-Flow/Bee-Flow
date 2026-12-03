import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import type { PdfDocHandle } from '../../shared/pdf/pdfTypes';
import PdfPagesCard from './PdfPagesCard';
import { GeneratedFiles } from './GeneratedFiles';
import type { GeneratedFile } from './FileCard';

/**
 * A PDF the chat made shows its pages in the card: asked for once someone reaches for the card, the first page
 * with previous/next and "1 / 2", Open (the panel beside the chat), Download, and the check against the original.
 */
const KEY = 'users/u1/documents/1_ab_Offerte groepenkast.pdf';
const file: GeneratedFile = {
    kind: 'pdf', name: 'Offerte groepenkast.pdf', url: `/api/storage/file/${KEY.split('/').map(encodeURIComponent).join('/')}`,
    documentId: 'doc-1', builtVersion: 'fp1', pages: 2, size: 84_000, basedOn: { name: 'Offerte.pdf' },
    officeOf: { name: 'Offerte groepenkast.pdf', version: 1, storageKey: KEY },
    check: { ok: true, source: 'Offerte.pdf', facts: 14, kept: 14, missing: [], changed: [], fewer: [], reworded: [], placeholders: [] },
};

const pdfDoc = (numPages: number): PdfDocHandle => ({
    numPages,
    getPage: async () => ({ width: 595, height: 842, render: () => ({ promise: new Promise<void>(() => undefined), cancel: () => undefined }) }),
    destroy: () => undefined,
});

const card = (f: GeneratedFile, load = vi.fn().mockResolvedValue(new Blob(['%PDF']))) => {
    render(withQueryClient(<PdfPagesCard file={f} loadPdf={load} openPdf={async () => pdfDoc(2)} />));
    return load;
};

beforeEach(() => cleanup());
afterEach(() => vi.restoreAllMocks());

describe('the pages of a PDF in its card', () => {
    it('asks for nothing until the card is reached for, then pages through the PDF', async () => {
        const user = userEvent.setup();
        const load = card(file);
        expect(load).not.toHaveBeenCalled();
        expect(screen.getByTestId('pdf-skeleton')).toBeInTheDocument();
        expect(screen.getByText('2 pages · 82 KB · Made from Offerte.pdf')).toBeInTheDocument();
        await user.tab();
        expect(load).toHaveBeenCalledWith({ documentId: 'doc-1', key: KEY, name: 'Offerte groepenkast.pdf', built: 'fp1' });
        expect(await screen.findByText('1 / 2')).toBeInTheDocument();
        const previous = screen.getByRole('button', { name: 'Previous page' });
        expect(previous).toBeDisabled();
        await user.click(screen.getByRole('button', { name: 'Next page' }));
        expect(screen.getByText('2 / 2')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
        screen.getByTestId('pdf-card-open').focus();
        await user.keyboard('{ArrowLeft}');
        expect(screen.getByText('1 / 2')).toBeInTheDocument();
    });

    it('Open shows the PDF beside the chat; Download is the card\'s own file', async () => {
        const user = userEvent.setup();
        const asked: unknown[] = [];
        const claim = (e: Event) => { asked.push((e as CustomEvent).detail); e.preventDefault(); };
        window.addEventListener('beeflow:open-file-side', claim);
        try {
            card(file);
            await user.click(screen.getByTestId('pdf-card-open'));
            expect(asked).toEqual([{ name: 'Offerte groepenkast.pdf', version: 1 }]);
        } finally {
            window.removeEventListener('beeflow:open-file-side', claim);
        }
        const href = screen.getByTestId('pdf-card-download').getAttribute('href') || '';
        expect(href).toContain('/api/studio-documents/doc-1/chat-file?');
        expect(new URLSearchParams(href.slice(href.indexOf('?') + 1)).get('built')).toBe('fp1');
        expect(screen.getByTestId('pdf-card-download').getAttribute('download')).toBe('Offerte groepenkast.pdf');
    });

    it('a click on the page opens the PDF beside the chat, Enter on it too; the arrows only page', async () => {
        const user = userEvent.setup();
        const asked: unknown[] = [];
        const claim = (e: Event) => { asked.push((e as CustomEvent).detail); e.preventDefault(); };
        window.addEventListener('beeflow:open-file-side', claim);
        try {
            card(file);
            await user.tab();
            await screen.findByText('1 / 2');
            await user.click(screen.getByRole('button', { name: 'Next page' }));
            expect(screen.getByText('2 / 2')).toBeInTheDocument();
            expect(asked).toEqual([]);
            const preview = screen.getByTestId('pdf-card-preview');
            expect(preview).toHaveAccessibleName('Open Offerte groepenkast.pdf beside the chat');
            expect(preview.className).toContain('cursor-pointer');
            await user.click(preview);
            expect(asked).toEqual([{ name: 'Offerte groepenkast.pdf', version: 1 }]);
            preview.focus();
            await user.keyboard('{Enter}');
            expect(asked).toHaveLength(2);
            expect(asked[1]).toEqual(asked[0]);
            expect(screen.getByText('2 / 2')).toBeInTheDocument();
        } finally {
            window.removeEventListener('beeflow:open-file-side', claim);
        }
    });

    it('says quietly that everything matches, and in one line that opens to the list what does not', async () => {
        const user = userEvent.setup();
        card(file);
        expect(screen.getByTestId('pdf-check-ok')).toHaveTextContent('All 14 amounts and names match Offerte.pdf');
        cleanup();
        card({ ...file, check: { ok: false, source: 'Offerte.pdf', facts: 14, kept: 12, missing: [{ kind: 'sentence', text: 'De meterkast is leeg bij aankomst.' }], changed: [{ kind: 'amount', text: '€ 1.975,30', now: '€ 1.975,00' }], fewer: [], reworded: [], placeholders: ['[person_1]'] } });
        const warn = screen.getByTestId('pdf-check-warn');
        expect(warn).toHaveTextContent('Checked against Offerte.pdf: 3 things to look at');
        expect(screen.queryByTestId('pdf-check-list')).toBeNull();
        await user.click(screen.getByRole('button', { name: /3 things to look at/ }));
        expect(warn).toHaveTextContent('Missing: De meterkast is leeg bij aankomst.');
        expect(warn).toHaveTextContent('Changed: € 1.975,30 → € 1.975,00');
        expect(warn).toHaveTextContent('Not filled in: [person_1]');
    });

    it('a PDF that cannot be loaded keeps its card, its actions and its check', async () => {
        const user = userEvent.setup();
        card(file, vi.fn().mockRejectedValue(new Error('pdf 404')));
        await user.tab();
        expect(await screen.findByTestId('pdf-card-no-preview')).toBeInTheDocument();
        expect(screen.getByTestId('pdf-card-open')).toBeInTheDocument();
        expect(screen.getByTestId('pdf-check-ok')).toBeInTheDocument();
        expect(screen.queryByText('Edit in Documents')).toBeNull();
    });

    it('a PDF from Documents (Bewerken on a library file) shows its pages from that version, not an empty box', async () => {
        const user = userEvent.setup();
        const library: GeneratedFile = {
            kind: 'pdf', name: 'Offerte.pdf', url: '/api/studio-documents/lib-1/file/download?version=3', documentId: 'lib-1', size: 84_000,
            officeOf: { name: 'Offerte.pdf', version: 3, storageKey: 'users/u1/library/lib-1/v3.pdf', library: { documentId: 'lib-1' } },
        };
        const load = card(library);
        await user.tab();
        expect(load).toHaveBeenCalledWith({ documentId: 'lib-1', libraryVersion: 3 });
        expect(await screen.findByText('1 / 2')).toBeInTheDocument();
        expect(screen.queryByTestId('pdf-skeleton')).toBeNull();
    });

    it('the files under a reply show a PDF with its pages', () => {
        render(withQueryClient(<GeneratedFiles msg={{ role: 'assistant', content: '', files: [file] } as never} />));
        expect(screen.getByTestId('pdf-card')).toBeInTheDocument();
    });
});

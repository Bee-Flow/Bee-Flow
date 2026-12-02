import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GeneratedFiles } from './GeneratedFiles';
import type { ComponentProps } from 'react';
import { partial } from '@/test/mocks';

/**
 * A deck a tool built shows up as a card under the reply — from the tool's
 * RESULT, so it is there even when the model forgot to write the link.
 */
beforeEach(() => cleanup());

describe('GeneratedFiles', () => {
    it('renders a Nextcloud deck with "Open in Nextcloud Office" and a local deck with Download', () => {
        render(<GeneratedFiles msg={partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: [
            { kind: 'presentation', name: 'Q3.pptx', slideCount: 8, size: 204800, path: '/Presentations/Q3.pptx', webUrl: 'https://nc.example/f/482' },
            { kind: 'presentation', name: 'local.pptx', slideCount: 3, url: '/api/storage/file/users/u1/presentations/x_local.pptx' },
        ] })} />);
        const open = screen.getByText('Open in Nextcloud Office');
        expect(open.closest('a')!.getAttribute('href')).toBe('https://nc.example/f/482');
        expect(open.closest('a')!.getAttribute('target')).toBe('_blank');
        expect(screen.getByText('Q3.pptx')).toBeTruthy();
        expect(screen.getByText(/8 slides · 200 KB · \/Presentations\/Q3\.pptx/)).toBeTruthy();
        const dl = screen.getByText('Download');
        expect(dl.closest('a')!.getAttribute('href')).toMatch(/\/api\/storage\/file\/users\/u1\/presentations\/x_local\.pptx$/);
        expect(screen.queryAllByText('Open in Nextcloud Office')).toHaveLength(1);
    });

    it('a Word document from create_word_document gets its own icon and a Download link', () => {
        const { container } = render(<GeneratedFiles msg={partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: [
            { kind: 'word', name: 'Offerte-Acme.docx', size: 12288, url: '/api/storage/file/users/u1/documents/x_Offerte-Acme.docx', source: 'create_word_document' },
        ] })} />);
        expect(screen.getByText('Offerte-Acme.docx')).toBeTruthy();
        expect(container.querySelector('[data-file-kind]')!.getAttribute('data-file-kind')).toBe('word');
        expect(screen.getByText('Download').closest('a')!.getAttribute('href')).toMatch(/\/documents\/x_Offerte-Acme\.docx$/);
    });

    it('a deck kept in the library gets an Open button that hands it to the chat shell, and falls back to the Studio page', async () => {
        const user = userEvent.setup();
        render(<GeneratedFiles msg={partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: [
            { kind: 'presentation', name: 'Kick-off.pptx', slideCount: 5, url: '/api/storage/file/users/u1/presentations/k.pptx', documentId: 'doc-9', documentUrl: '/app/studio/documents/doc-9' },
        ] })} loadDeckHtml={() => new Promise(() => {})} />);
        const open = screen.getByTestId('generated-file-open');
        expect(open.textContent).toBe('Open');
        // Claimed by the shell: no navigation.
        const claim = (e: Event) => { e.preventDefault(); };
        window.addEventListener('beeflow:open-document-side', claim);
        const seen: unknown[] = [];
        const spy = (e: Event) => seen.push((e as CustomEvent).detail);
        window.addEventListener('beeflow:open-document-side', spy);
        const push = vi.spyOn(window.history, 'pushState');
        await user.click(open);
        expect(seen).toEqual([{ id: 'doc-9', href: '/app/studio/documents/doc-9' }]);
        expect(push).not.toHaveBeenCalled();
        // Nobody claims it: the Studio page.
        window.removeEventListener('beeflow:open-document-side', claim);
        await user.click(open);
        expect(push).toHaveBeenCalledWith({ page: 'studio' }, '', '/app/studio/documents/doc-9');
        window.removeEventListener('beeflow:open-document-side', spy);
        push.mockRestore();
        expect(screen.getByText('Download')).toBeTruthy();
    });

    it('the Download of a file with a copy in Documents asks for the document as it is now, under the name on the card', () => {
        render(<GeneratedFiles msg={partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: [
            { kind: 'spreadsheet', name: 'Q3-sales.xlsx', url: '/api/storage/file/users/u1/documents/1_Q3-sales.xlsx', documentId: 'doc-3', builtVersion: 'fp1' },
        ] })} />);
        const href = screen.getByText('Download').closest('a')!.getAttribute('href')!;
        expect(href).toMatch(/\/api\/studio-documents\/doc-3\/chat-file\?/);
        const params = new URLSearchParams(href.split('?')[1]);
        expect([params.get('file'), params.get('name'), params.get('built')]).toEqual(['users/u1/documents/1_Q3-sales.xlsx', 'Q3-sales.xlsx', 'fp1']);
    });

    it('a changed copy of the person\'s own file says which version it is and what it was made from', () => {
        render(<GeneratedFiles msg={partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: [
            { kind: 'spreadsheet', name: 'report.xlsx', size: 20480, url: '/api/storage/file/users/u1/documents/v2_report.xlsx', source: 'office_edit', officeOf: { name: 'report.xlsx', version: 2, derivedFrom: { name: 'report.xlsx', version: 1 } } },
            { kind: 'word', name: 'offer final.docx', url: '/api/storage/file/users/u1/documents/v1_offer.docx', source: 'office_edit', officeOf: { name: 'offer final.docx', version: 1, derivedFrom: { name: 'offer.docx', version: 3 } } },
        ] })} />);
        expect(screen.getByText('Version 2 of report.xlsx · 20 KB')).toBeTruthy();
        expect(screen.getByText('Made from offer.docx (version 3)')).toBeTruthy();
        const downloads = screen.getAllByText('Download').map((d) => d.closest('a')!);
        expect(downloads[0].getAttribute('href')).toMatch(/\/documents\/v2_report\.xlsx$/);
        expect(downloads[0].getAttribute('download')).toBe('report.xlsx');
    });
});


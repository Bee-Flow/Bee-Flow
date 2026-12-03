import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GeneratedFiles } from './GeneratedFiles';
import { setShownFile } from '../sideFile/sideFileEvents';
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
        expect(dl.closest('a')!.getAttribute('href')).toMatch(/\/api\/storage\/file\/users\/u1\/presentations\/x_local\.pptx\?name=local\.pptx$/);
        expect(screen.queryAllByText('Open in Nextcloud Office')).toHaveLength(1);
    });

    it('a Word document from create_word_document gets its own icon and a Download link', () => {
        const { container } = render(<GeneratedFiles msg={partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: [
            { kind: 'word', name: 'Offerte-Acme.docx', size: 12288, url: '/api/storage/file/users/u1/documents/x_Offerte-Acme.docx', source: 'create_word_document' },
        ] })} />);
        expect(screen.getByText('Offerte-Acme.docx')).toBeTruthy();
        expect(container.querySelector('[data-file-kind]')!.getAttribute('data-file-kind')).toBe('word');
        expect(screen.getByText('Download').closest('a')!.getAttribute('href')).toMatch(/\/documents\/x_Offerte-Acme\.docx\?name=Offerte-Acme\.docx$/);
    });

    it('a long name wraps to a second line before it is cut (narrow chat column, large zoom)', () => {
        const name = 'Geschiedenis-van-de-kunstmatige-intelligentie-2026.pptx';
        render(<GeneratedFiles msg={partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: [
            { kind: 'presentation', name, url: `/api/storage/file/users/u1/documents/x_${name}`, source: 'create_presentation' },
            { kind: 'pdf', name: `${name}.pdf`, url: `/api/storage/file/users/u1/documents/y_${name}.pdf`, source: 'document_download' },
        ] })} />);
        for (const shown of [name, `${name}.pdf`]) {
            const el = screen.getByTitle(shown);
            expect(el).toHaveClass('line-clamp-2');
            expect(el).not.toHaveClass('truncate');
        }
    });

    it('a file the chat built that is a version of a file line opens beside the chat, also with a copy in Documents', () => {
        render(<GeneratedFiles msg={partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: [
            { kind: 'word', name: 'Brief.docx', url: '/api/storage/file/users/u1/documents/b.docx', documentId: 'doc-7',
                officeOf: { name: 'Brief.docx', version: 1, storageKey: 'users/u1/documents/b.docx' } },
        ] })} />);
        expect(screen.getByTestId('generated-file-open-beside')).toBeTruthy();
        expect(screen.queryByTestId('generated-file-open')).toBeNull();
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
        expect(downloads[0].getAttribute('href')).toMatch(/\/documents\/v2_report\.xlsx\?name=report\.xlsx$/);
        expect(downloads[0].getAttribute('download')).toBe('report.xlsx');
    });

    describe('one card per file in an answer', () => {
        const stored = (name: string, version: number) => ({
            kind: 'word', name, url: `/api/storage/file/users/u1/documents/${1796247207565 + version}_7e2d97_${name}`, source: 'office_edit',
            officeOf: { name, version, storageKey: `users/u1/documents/${1796247207565 + version}_7e2d97_${name}`, derivedFrom: { name, version: version - 1 } },
        });
        const files = (...v: number[]) => v.map((n) => stored('Brief-netjes.docx', n));

        it('a stored answer that kept a show_file card draws no card for it, and nothing at all when that is its only card', () => {
            const shown = { ...stored('Brief-netjes.docx', 3), source: 'show_file' };
            const { container, unmount } = render(<GeneratedFiles msg={partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: [shown] })} />);
            expect(container.querySelector('[data-testid="generated-files"]')).toBeNull();
            unmount();
            render(<GeneratedFiles msg={partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: [...files(2), shown] })} />);
            expect(screen.getAllByText('Brief-netjes.docx')).toHaveLength(1);
            expect(screen.queryByText(/Version 3/)).toBeNull();
        });

        it('shows the newest version once, with its version and how many changes went into it', () => {
            render(<GeneratedFiles msg={partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: files(2, 3, 4, 5) })} />);
            expect(screen.getAllByText('Brief-netjes.docx')).toHaveLength(1);
            expect(screen.getByText('Version 5 of Brief-netjes.docx · 4 changes in this answer')).toBeTruthy();
            expect(screen.getAllByText('Download')).toHaveLength(1);
        });

        it('says nothing false about a newer version: an older card names its own version and offers the newest', async () => {
            const user = userEvent.setup();
            const first = partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: files(3) });
            const later = partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: files(6) });
            const opened: unknown[] = [];
            const take = (e: Event) => { e.preventDefault(); opened.push((e as CustomEvent).detail); };
            window.addEventListener('beeflow:open-file-side', take);
            render(<GeneratedFiles msg={first} allMessages={[first, later]} />);
            expect(screen.getByText('Version 3 of Brief-netjes.docx')).toBeTruthy();
            await user.click(screen.getByRole('button', { name: 'Open the newest version of Brief-netjes.docx' }));
            expect(opened).toEqual([{ name: 'Brief-netjes.docx', version: null }]);
            window.removeEventListener('beeflow:open-file-side', take);
        });

        it('the newest card has no newer-version hint', () => {
            const latest = partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: files(6) });
            render(<GeneratedFiles msg={latest} allMessages={[latest]} />);
            expect(screen.queryByTestId('generated-file-newer')).toBeNull();
        });

        it('downloads as the name the person knows, with the version when it is not the newest, and says so', async () => {
            const user = userEvent.setup();
            const first = partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: files(2) });
            const later = partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: files(3) });
            const toasts: string[] = [];
            const listen = (e: Event) => toasts.push((e as CustomEvent).detail.item.message);
            window.addEventListener('beeflow:toast', listen);
            const { unmount } = render(<GeneratedFiles msg={first} allMessages={[first, later]} />);
            const link = screen.getByText('Download').closest('a')!;
            link.addEventListener('click', (e) => e.preventDefault());
            expect(link.getAttribute('download')).toBe('Brief-netjes (version 2).docx');
            expect(new URLSearchParams(link.getAttribute('href')!.split('?')[1]).get('name')).toBe('Brief-netjes (version 2).docx');
            await user.click(link);
            expect(toasts).toEqual(['Downloaded: Brief-netjes (version 2).docx']);
            unmount();
            render(<GeneratedFiles msg={later} allMessages={[first, later]} />);
            expect(screen.getByText('Download').closest('a')!.getAttribute('download')).toBe('Brief-netjes.docx');
            window.removeEventListener('beeflow:toast', listen);
        });

        it('the Open and Download of a card are real buttons and links with names in the person\'s language', () => {
            render(<GeneratedFiles msg={partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: files(2) })} />);
            expect(screen.getByRole('button', { name: 'Open Brief-netjes.docx beside the chat' })).toBeTruthy();
            expect(screen.getByRole('link', { name: 'Download' })).toBeTruthy();
        });

        it('while the panel shows the file, the newest card says "Open on the right"; an older card keeps its actions', () => {
            const first = partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: files(2) });
            const later = partial<ComponentProps<typeof GeneratedFiles>['msg']>({ files: files(3) });
            setShownFile('Brief-netjes.docx');
            try {
                const { unmount } = render(<GeneratedFiles msg={later} allMessages={[first, later]} />);
                expect(screen.getByTestId('generated-file-shown').textContent).toBe('Open on the right');
                unmount();
                render(<GeneratedFiles msg={first} allMessages={[first, later]} />);
                expect(screen.queryByTestId('generated-file-shown')).toBeNull();
                expect(screen.getByText('Download')).toBeTruthy();
            } finally { setShownFile(null); }
        });
    });
});


import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { libraryFileDownloadUrl } from '@/api/libraryFilesApi';
import { SessionProvider } from '@/authedApp/SessionContext';
import type { AuthedUser } from '@/AuthedApp.types';
import { OPEN_FILE_SIDE_EVENT } from '../sideFile/sideFileEvents';
import FileVersionsBadge from './FileVersionsBadge';

const version = (n: number, by: string, extra: Record<string, unknown> = {}) => ({
    version: n, format: 'docx', size: 10, by, createdBy: 'me', createdAt: '2026-12-03T10:0' + n + ':00Z', storageKey: `k${n}`, url: `/u/${n}`, ...extra,
});

afterEach(() => { vi.unstubAllGlobals(); });

const signedIn = (id: string, ui: ReactElement) => <SessionProvider user={{ id } as AuthedUser}>{ui}</SessionProvider>;

describe('the versions of a Documents file on its chat card', () => {
    it('are the library\'s own: every number, version 1 included, each saying who made it', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({
            document: { id: 'doc-1', name: 'Brief.docx', userId: 'me' },
            versions: [version(1, 'upload'), version(2, 'edit'), version(3, 'restore', { from: 1 })], canEdit: true,
        }));
        render(withQueryClient(signedIn('me', <FileVersionsBadge name="Brief.docx" version={3} documentId="doc-1" />)));
        const badge = await screen.findByTestId('file-versions-badge');
        expect(badge).toHaveTextContent('3 versions');
        expect(calls.some((c) => c.url.includes('/api/studio-documents/doc-1/file'))).toBe(true);
        await userEvent.setup().click(badge);
        const lines = await screen.findAllByTestId('timeline-version');
        expect(lines.map((l) => l.getAttribute('data-version'))).toEqual(['3', '2', '1']);
        expect(within(lines[0] as HTMLElement).getByText(/Restored from version 1/)).toBeInTheDocument();
        expect(within(lines[1] as HTMLElement).getByText(/Made by Bee/)).toBeInTheDocument();
        expect(within(lines[2] as HTMLElement).getByText(/Added by you/)).toBeInTheDocument();
    });

    it('say "Added by you" only for the versions the person looking made, not for the owner\'s', async () => {
        stubRecordingFetch(() => jsonResponse({
            document: { id: 'doc-3', name: 'Brief.docx', userId: 'owner' },
            versions: [version(1, 'upload', { createdBy: 'owner' }), version(2, 'upload', { createdBy: 'reader' })], canEdit: true,
        }));
        render(withQueryClient(signedIn('reader', <FileVersionsBadge name="Brief.docx" version={2} documentId="doc-3" />)));
        await userEvent.setup().click(await screen.findByTestId('file-versions-badge'));
        const lines = await screen.findAllByTestId('timeline-version');
        expect(lines.map((l) => l.getAttribute('data-version'))).toEqual(['2', '1']);
        expect(within(lines[0] as HTMLElement).getByText(/Added by you/)).toBeInTheDocument();
        expect(within(lines[1] as HTMLElement).queryByText(/Added by you/)).toBeNull();
        expect(within(lines[1] as HTMLElement).getByText(/Added/)).toBeInTheDocument();
    });

    it('for a reader an older version opens as its download: the panel beside the chat holds only the chat\'s versions', async () => {
        stubRecordingFetch(() => jsonResponse({
            document: { id: 'doc-2', name: 'Brief.docx', userId: 'someone' },
            versions: [version(1, 'upload'), version(2, 'upload'), version(3, 'upload')], canEdit: false,
        }));
        const opened = vi.fn();
        vi.stubGlobal('open', opened);
        const claim = (e: Event) => e.preventDefault();
        window.addEventListener(OPEN_FILE_SIDE_EVENT, claim);
        try {
            render(withQueryClient(<FileVersionsBadge name="Brief.docx" version={3} documentId="doc-2" />));
            const user = userEvent.setup();
            await user.click(await screen.findByTestId('file-versions-badge'));
            await user.click(await screen.findByRole('button', { name: /Open version 1 of Brief\.docx/ }));
            expect(opened).toHaveBeenCalledWith(libraryFileDownloadUrl('doc-2', 1), '_blank', 'noopener');
        } finally {
            window.removeEventListener(OPEN_FILE_SIDE_EVENT, claim);
        }
    });
});

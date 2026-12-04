import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import FileVersionsBadge from './FileVersionsBadge';

const version = (n: number, by: string, extra: Record<string, unknown> = {}) => ({
    version: n, format: 'docx', size: 10, by, createdBy: 'me', createdAt: '2026-12-03T10:0' + n + ':00Z', storageKey: `k${n}`, url: `/u/${n}`, ...extra,
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('the versions of a Documents file on its chat card', () => {
    it('are the library\'s own: every number, version 1 included, each saying who made it', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({
            document: { id: 'doc-1', name: 'Brief.docx', userId: 'me' },
            versions: [version(1, 'upload'), version(2, 'edit'), version(3, 'restore', { from: 1 })], canEdit: true,
        }));
        render(withQueryClient(<FileVersionsBadge name="Brief.docx" version={3} documentId="doc-1" />));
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
});

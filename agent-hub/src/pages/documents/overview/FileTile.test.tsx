import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { testQueryClient, withQueryClient } from '@/test/queryWrapper';
import FileTile, { TileShown } from './FileTile';

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

/** A grid card's miniature: a page of a document on a sheet, a slide of a deck as the landscape slide it is. */
describe('FileTile miniature', () => {
    afterEach(() => { vi.unstubAllGlobals(); });

    it('a deck shows its first slide in a landscape frame, not at the top of a portrait sheet', () => {
        const { unmount } = render(<TileShown data={{ kind: 'page', src: 'blob:slide' }} name="Deck.pptx" kind="presentation" />);
        expect(screen.getByTestId('file-tile-slide')).toBeInTheDocument();
        expect(screen.queryByTestId('file-tile-page')).toBeNull();
        unmount();
        render(<TileShown data={{ kind: 'page', src: 'blob:page' }} name="Memo.docx" kind="word" />);
        expect(screen.getByTestId('file-tile-page')).toBeInTheDocument();
    });

    it('a library file\'s new version shows its own first rows, not the ones kept for the version before', async () => {
        vi.stubGlobal('IntersectionObserver', class { constructor(private cb: (e: Array<{ isIntersecting: boolean }>) => void) {} observe() { this.cb([{ isIntersecting: true }]); } disconnect() {} });
        let newest = 1;
        // The file's versions, and the first rows of the stored one asked for.
        vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
            const url = new URL(String(input), 'http://localhost');
            if (url.pathname === '/api/studio-documents/f1/file') return json({ versions: [{ version: newest, storageKey: `v${newest}` }] });
            return json({ rows: [{ row: 1, cells: [{ column: 1, text: `rows of ${url.searchParams.get('file')}` }] }] });
        }));
        const client = testQueryClient();
        const tile = (version: number) => withQueryClient(<FileTile name="Uren.xlsx" kind="spreadsheet" libraryId="f1" version={version} />, client);
        const view = render(tile(1));
        await waitFor(() => expect(screen.getByTestId('file-tile-sheet')).toHaveTextContent('rows of v1'));
        newest = 2;
        view.rerender(tile(2));
        await waitFor(() => expect(screen.getByTestId('file-tile-sheet')).toHaveTextContent('rows of v2'));
    });
});

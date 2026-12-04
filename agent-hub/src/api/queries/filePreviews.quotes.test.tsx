// A quote selected on a Word page, looked up on the server: the paragraphs it lies in, by the quote's ref, so the panel
// marks every line of them. Only quotes are asked about, and only for the file shown.
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { useQuoteParagraphs } from './filePreviews';

afterEach(() => { vi.unstubAllGlobals(); });

function wrapper() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('useQuoteParagraphs', () => {
    it('asks for the paragraphs of each selected quote with its page, and answers them by the quote\'s ref', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({ selectable: false, pages: [], paragraphs: [{ ref: 'p:B', text: 'Wij leveren binnen veertien dagen.' }] }));
        const items = [
            { ref: 'page:2/quote:veertien dagen', slide: 2, role: 'quote', quote: 'veertien dagen' },
            { ref: 'page:2/area:0,0,1,1', slide: 2, role: 'area' },
        ];
        const { result } = renderHook(() => useQuoteParagraphs('users/u1/Offerte.docx', items), { wrapper: wrapper() });
        await waitFor(() => expect(result.current['page:2/quote:veertien dagen']).toEqual([{ ref: 'p:B', text: 'Wij leveren binnen veertien dagen.' }]));
        expect(calls).toHaveLength(1);
        const url = new URL(calls[0]?.url ?? '', 'http://x');
        expect(url.pathname).toBe('/api/file-previews');
        expect(Object.fromEntries(url.searchParams)).toEqual({ file: 'users/u1/Offerte.docx', part: 'map', quote: 'veertien dagen', page: '2' });
    });

    it('asks nothing without a file', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({}));
        renderHook(() => useQuoteParagraphs(null, [{ ref: 'q', slide: 1, role: 'quote', quote: 'x' }]), { wrapper: wrapper() });
        await new Promise((r) => setTimeout(r, 30));
        expect(calls).toEqual([]);
    });
});

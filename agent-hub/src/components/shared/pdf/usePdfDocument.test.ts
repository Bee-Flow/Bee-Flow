import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { usePdfDocument } from './usePdfDocument';
import { pageRenderingOf } from './pageRendering';
import type { PdfDocHandle } from './pdfTypes';

describe('usePdfDocument', () => {
    it('frees the drawn pages of a document when it closes', async () => {
        const destroy = vi.fn();
        const doc: PdfDocHandle = { numPages: 1, getPage: vi.fn(), destroy };
        const blob = new Blob(['%PDF']);
        const { result, unmount } = renderHook(() => usePdfDocument(blob, async () => doc));
        await waitFor(() => expect(result.current.status).toBe('ready'));
        const close = vi.fn();
        pageRenderingOf(doc).cache.put({ page: 1, cssWidth: 100, rotation: 0, dpr: 1 }, { source: document.createElement('canvas'), width: 10, height: 10, close });
        unmount();
        expect(close).toHaveBeenCalledTimes(1);
        expect(destroy).toHaveBeenCalledTimes(1);
        // A later use starts from nothing.
        expect(pageRenderingOf(doc).cache.pixels()).toBe(0);
    });
});

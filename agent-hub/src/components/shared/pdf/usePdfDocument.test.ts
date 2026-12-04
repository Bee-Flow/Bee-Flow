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

    it('a new blob with holdPrevious: the previous document stays on screen until the new one is open, then it is closed', async () => {
        const first: PdfDocHandle = { numPages: 3, getPage: vi.fn(), destroy: vi.fn() };
        const second: PdfDocHandle = { numPages: 4, getPage: vi.fn(), destroy: vi.fn() };
        let release: (doc: PdfDocHandle) => void = () => {};
        const opens = [async () => first, () => new Promise<PdfDocHandle>((resolve) => { release = resolve; })];
        const a = new Blob(['%PDF a']);
        const b = new Blob(['%PDF b']);
        const { result, rerender } = renderHook(({ blob }) => usePdfDocument(blob, () => (opens.shift() as () => Promise<PdfDocHandle>)(), { holdPrevious: true }), { initialProps: { blob: a } });
        await waitFor(() => expect(result.current.doc).toBe(first));
        rerender({ blob: b });
        await waitFor(() => expect(release).not.toBe(undefined));
        expect(result.current).toEqual({ status: 'ready', doc: first, error: null, stale: true });
        expect(first.destroy).not.toHaveBeenCalled();
        release(second);
        await waitFor(() => expect(result.current.doc).toBe(second));
        expect(result.current.stale).toBeUndefined();
        expect(first.destroy).toHaveBeenCalledTimes(1);
        expect(second.destroy).not.toHaveBeenCalled();
    });

    it('without holdPrevious a new blob is "loading" until it is open', async () => {
        const docs: PdfDocHandle[] = [{ numPages: 1, getPage: vi.fn(), destroy: vi.fn() }, { numPages: 1, getPage: vi.fn(), destroy: vi.fn() }];
        let n = 0;
        const { result, rerender } = renderHook(({ blob }) => usePdfDocument(blob, async () => docs[n++] as PdfDocHandle), { initialProps: { blob: new Blob(['a']) } });
        await waitFor(() => expect(result.current.status).toBe('ready'));
        rerender({ blob: new Blob(['b']) });
        expect(result.current.status).toBe('loading');
        await waitFor(() => expect(result.current.doc).toBe(docs[1]));
    });
});


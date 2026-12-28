import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { stub } from '@/test/mocks';
import { verifyCopy } from './verifyCopy';
import type { Sheet } from '../types';

import * as pdf from '../pdf';
import * as symbols from './symbols';

afterEach(() => vi.restoreAllMocks());

function copy() {
    const controller = new AbortController();
    const sheet = stub<Sheet>({ regions: [{ x: 0, y: 0, width: 1, height: 1, kind: 'drawing' }] });
    const data = new Uint8ClampedArray(16).fill(255);
    const canvas = { getContext: () => ({ getImageData: () => ({ width: 2, height: 2, data }) }) };
    const page = {
        getTextContent: vi.fn().mockResolvedValue({ items: [] }),
        getAnnotations: vi.fn().mockResolvedValue([]),
        cleanup: vi.fn(),
    };
    const doc = { numPages: 1, getPage: async () => page };
    vi.spyOn(pdf, 'withPdf').mockImplementation(async (_file, _signal, read) => read(stub<PDFDocumentProxy>(doc)));
    vi.spyOn(pdf, 'bitmap').mockResolvedValue(stub<HTMLCanvasElement>(canvas));
    const release = vi.spyOn(pdf, 'release').mockImplementation(() => undefined);
    const codes = vi.spyOn(symbols, 'codes').mockResolvedValue([]);
    const run = () => verifyCopy(new Blob(), [sheet], controller.signal, 1024);
    return { page, doc, run, controller, canvas, data, release, codes };
}

describe('post-export drawing checks', () => {
    it('accepts a clean copy only after re-reading the image and decoding symbols', async () => {
        const { run, page, canvas, codes, release } = copy();
        await run();
        expect(page.getAnnotations).toHaveBeenCalledWith({ intent: 'any' });
        expect(codes).toHaveBeenCalledOnce();
        expect(release).toHaveBeenCalledWith(canvas);
        expect(page.cleanup).toHaveBeenCalledOnce();
    });
    it.each(['text', 'annotation', 'pixel', 'barcode', 'decoder failure'])(
        'blocks a copy with %s and frees its canvas',
        async (reason) => {
            const { run, page, canvas, data, codes, release } = copy();
            if (reason === 'text') page.getTextContent.mockResolvedValue({ items: [{ str: 'hidden' }] });
            if (reason === 'annotation') page.getAnnotations.mockResolvedValue([{ subtype: 'Square' }]);
            if (reason === 'pixel') data[0] = 43;
            if (reason === 'barcode') codes.mockResolvedValue([{ label: 'Barcode', x: 0, y: 0, w: 1, h: 1 }]);
            if (reason === 'decoder failure') codes.mockRejectedValue(new Error('decoder failed'));
            await expect(run()).rejects.toMatchObject({ reason: 'verification' });
            expect(release).toHaveBeenCalledWith(canvas);
            expect(page.cleanup).toHaveBeenCalledOnce();
        }
    );
    it('rejects a partial output and preserves cancellation', async () => {
        const { run, controller, doc } = copy();
        doc.numPages = 0;
        await expect(run()).rejects.toMatchObject({ reason: 'verification' });
        controller.abort();
        await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
    });
});

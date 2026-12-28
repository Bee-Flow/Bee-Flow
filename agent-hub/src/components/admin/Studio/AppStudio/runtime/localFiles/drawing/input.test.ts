import { afterEach, expect, it, vi } from 'vitest';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import * as engine from '@/components/shared/pdf/pdfEngine';
import { stub } from '@/test/mocks';
import { embeddedWords, protectedRegions, withPdf } from '../pdf';
import type { TextBox } from './model';
import { LocalOcr } from '../ocr';

afterEach(() => vi.restoreAllMocks());

const memory = (text: string) =>
    stub<Blob>({
        size: text.length,
        arrayBuffer: async () => new TextEncoder().encode(text).buffer,
    });

const signal = new AbortController().signal;

it('distinguishes local file permission failures, invalid PDFs and reader errors', async () => {
    const load = vi.spyOn(engine, 'loadEngine');
    const file = stub<Blob>({
        size: 23,
        arrayBuffer: async () => {
            throw new DOMException('private path', 'NotReadableError');
        },
    });
    const read = vi.fn();
    await expect(withPdf(file, signal, read)).rejects.toMatchObject({ reason: 'access', message: 'access' });
    await expect(withPdf(memory('plain'), signal, read)).rejects.toMatchObject({ reason: 'invalid' });
    await expect(withPdf(memory('%PDF-1.6'), signal, read, 5)).rejects.toMatchObject({ reason: 'large' });
    expect(load).not.toHaveBeenCalled();
    load.mockRejectedValueOnce(new Error('engine unavailable'));
    await expect(withPdf(memory('%PDF-1.6'), signal, read)).rejects.toMatchObject({ reason: 'engine' });
    expect(read).not.toHaveBeenCalled();
});

it('does not trust extensions or use a second slice read to validate a cloud-backed file', async () => {
    const load = vi.spyOn(engine, 'loadEngine');
    const file = memory('%PDF-1.5');
    const read = vi.fn(async () => 1);
    const destroy = vi.fn(async () => undefined);
    const doc = stub<PDFDocumentProxy>({ numPages: 1 });
    const getDocument = vi.fn(() => ({ destroy, promise: Promise.resolve(doc) }));
    load.mockResolvedValue(stub<Awaited<ReturnType<typeof engine.loadEngine>>>({ getDocument }));
    expect(await withPdf(file, signal, read)).toBe(1);
    expect(read).toHaveBeenCalledWith(doc);
    expect(destroy).toHaveBeenCalledOnce();
});

it('keeps print-only covers and never passes covered native text to the drawing detector', async () => {
    const getAnnotations = vi.fn(async () => [{ subtype: 'Square', rect: [10, 10, 100, 100] }]);
    const viewport = {
        width: 200,
        height: 200,
        scale: 1,
        userUnit: 1,
        convertToViewportPoint: (x: number, y: number) => [x, y],
    };
    const tokens = ['Hidden', 'Visible'].map((str, i) => ({
        str,
        width: 40,
        height: 10,
        transform: [0, 1, -1, 0, 20 + i * 120, 25],
    }));
    const page = stub<PDFPageProxy>({
        getAnnotations,
        getViewport: () => viewport,
        getTextContent: async () => ({ items: tokens }),
    });
    vi.spyOn(engine, 'loadEngine').mockResolvedValue(
        stub<Awaited<ReturnType<typeof engine.loadEngine>>>({
            Util: { transform: (_: number[], value: number[]) => value },
        })
    );
    const covers = await protectedRegions(page);
    expect(getAnnotations).toHaveBeenCalledWith({ intent: 'any' });
    const oriented: TextBox[] = [];
    const words = await embeddedWords(page, covers, oriented);
    expect(words.map((w) => w.text)).toEqual(['Visible']);
    expect(oriented).toEqual([expect.objectContaining({ text: 'Visible', vertical: true, turn: 1 })]);
    expect(words[0]).not.toHaveProperty('turn');
});

it('scales native text extents on a PDF with non-standard user units', async () => {
    const viewport = { width: 1000, height: 500, scale: 1, userUnit: 2 };
    const tokens = [{ str: 'Order', width: 40, height: 10, transform: [2, 0, 0, 2, 20, 45] }];
    const page = stub<PDFPageProxy>({ getViewport: () => viewport, getTextContent: async () => ({ items: tokens }) });
    vi.spyOn(engine, 'loadEngine').mockResolvedValue(
        stub<Awaited<ReturnType<typeof engine.loadEngine>>>({
            Util: { transform: (_: number[], value: number[]) => value },
        })
    );
    const oriented: TextBox[] = [];
    await embeddedWords(page, [], oriented);
    expect(oriented[0]).toMatchObject({ x: 20, w: 80, h: 25 });
});

it('accepts a full native run at the drawing limit and never truncates the next character', async () => {
    const viewport = { width: 250, height: 150, scale: 1, userUnit: 1 };
    const item = { str: 'A'.repeat(8192), width: 64, height: 10, transform: [1, 0, 0, 1, 10, 40] };
    const page = stub<PDFPageProxy>({ getViewport: () => viewport, getTextContent: async () => ({ items: [item] }) });
    vi.spyOn(engine, 'loadEngine').mockResolvedValue(
        stub<Awaited<ReturnType<typeof engine.loadEngine>>>({
            Util: { transform: (_: number[], value: number[]) => value },
        })
    );
    const oriented: TextBox[] = [];
    await embeddedWords(page, [], oriented);
    expect(oriented[0].text).toBe(item.str);
    item.str += 'B';
    await expect(embeddedWords(page, [], oriented)).rejects.toMatchObject({ reason: 'large' });
    expect(oriented).toHaveLength(1);
    expect((await embeddedWords(page, []))[0].text).toBe(item.str);
});

it.each(['line', 'word'])('rejects oversized OCR %s text only in drawing mode', async (part) => {
    const bbox = { x0: 5, y0: 5, x1: 90, y1: 30 };
    const large = 'A'.repeat(8193);
    const word = { bbox, text: part === 'word' ? large : 'Example' };
    const line = { bbox, text: part === 'line' ? large : 'Example', words: [word] };
    const recognize = async () => ({ data: { blocks: [{ paragraphs: [{ lines: [line] }] }] } });
    const load = vi.fn().mockResolvedValue({
        createWorker: async () => ({ setParameters: vi.fn(), recognize, terminate: vi.fn() }),
        OEM: { LSTM_ONLY: 1 },
        PSM: { SPARSE_TEXT: 11 },
    });
    const reader = new LocalOcr(load);
    const canvas = stub<HTMLCanvasElement>({ width: 100, height: 100 });
    try {
        await expect(reader.read(canvas, 'eng', signal, vi.fn(), [])).rejects.toMatchObject({ reason: 'large' });
        await expect(reader.read(canvas, 'eng', signal, vi.fn())).resolves.toMatchObject([{ text: word.text }]);
    } finally {
        reader.dispose();
    }
});

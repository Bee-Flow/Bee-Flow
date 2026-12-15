import type { PDFPageProxy } from 'pdfjs-dist';
import { LocalFileError } from './types';
import type { Plan, ReadFile, Sheet, Word } from './types';
import { LocalOcr } from './ocr';
import { bitmap, containsScan, dimensions, embeddedWords, protectedRegions, release, withPdf } from './pdf';
import { suggest } from './regions';

interface Context {
    plan: Plan;
    signal: AbortSignal;
    reader: LocalOcr;
    progress: (fraction: number) => void;
}

async function readImage(page: PDFPageProxy, sheet: Sheet, ctx: Context): Promise<Word[]> {
    const canvas = await bitmap(page, ctx.signal, 11_000_000, sheet.regions);
    try {
        const words = await ctx.reader.read(canvas, ctx.plan.language, ctx.signal, ctx.progress);
        sheet.ocr = words.length ? 'read' : 'empty';
        return words;
    } catch (e) {
        if (!(e instanceof LocalFileError) || e.reason !== 'ocr') throw e;
        // A person can still inspect an unrecognized image and mark it manually.
        sheet.ocr = 'unavailable';
        return [];
    } finally { release(canvas); }
}

async function readPage(page: PDFPageProxy, ctx: Context) {
    const { plan } = ctx;
    const size = dimensions(page);
    const covers = await protectedRegions(page);
    const text = await embeddedWords(page, covers);
    const scan = text.length === 0 || await containsScan(page);
    const sheet: Sheet = { ...size, words: text, scan, ocr: 'none', regions: covers, approved: false };
    if (plan.scanMode === 'always' || (scan && plan.scanMode !== 'never')) {
        const image = await readImage(page, sheet, ctx);
        sheet.words = [...text, ...image];
    }
    if (sheet.words.length > 30_000 || sheet.words.reduce((n, w) => n + w.text.length, 0) > 400_000) throw new LocalFileError('large');
    sheet.regions = [...covers, ...suggest(sheet.words, page.pageNumber, plan)];
    if (sheet.regions.length > 2_000) throw new LocalFileError('large');
    return sheet;
}

export function createReader() {
    const reader = new LocalOcr();
    const read: ReadFile = (file, plan, signal, progress) => withPdf(file, signal, async doc => {
        const pages: Sheet[] = [];
        let count = 0;
        for (let i = 0; i < doc.numPages; i++) {
            signal.throwIfAborted();
            const p = await doc.getPage(i + 1);
            try {
                const page = await readPage(p, { plan, signal, reader, progress: value => progress((i + value) / doc.numPages) });
                count += page.words.length;
                if (count > 150_000) throw new LocalFileError('large');
                pages.push(page);
                progress((i + 1) / doc.numPages);
            } finally { p.cleanup(); }
        }
        return pages;
    });
    return { read, dispose: () => reader.dispose() };
}

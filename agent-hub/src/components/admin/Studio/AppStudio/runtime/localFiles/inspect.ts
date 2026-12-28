import type { PDFPageProxy } from 'pdfjs-dist';
import { LocalFileError } from './types';
import type { Plan, ReadFile, Sheet, Word } from './types';
import { LocalOcr } from './ocr';
import { bitmap, containsScan, dimensions, embeddedWords, protectedRegions, release, withPdf } from './pdf';
import { suggest } from './regions';
import type { Mask, TextBox } from './drawing/model';
import type { DrawingContext } from './drawing/review';

interface Context {
    plan: Plan;
    signal: AbortSignal;
    reader: LocalOcr;
    progress: (fraction: number) => void;
}

function checkWords(words: readonly Word[]) {
    if (words.length > 30_000 || words.reduce((n, w) => n + w.text.length, 0) > 400_000) throw new LocalFileError('large');
}

function drawingContext(ctx: Context): DrawingContext {
    return {
        plan: ctx.plan, signal: ctx.signal,
        async recognize(canvas, details) {
            const words = await ctx.reader.read(canvas, ctx.plan.language, ctx.signal, ctx.progress, details);
            checkWords(words);
            return words;
        },
    };
}

async function readImage(page: PDFPageProxy, sheet: Sheet, ctx: Context, masks?: Mask[]): Promise<Word[]> {
    const canvas = masks
        ? await bitmap(page, ctx.signal, 15_900_000, sheet.regions, 260)
        : await bitmap(page, ctx.signal, 11_000_000, sheet.regions);
    try {
        const { words, incomplete, mixedContact } = masks
            ? await (await import('./drawing/review')).inspectDrawingScan(canvas, masks, drawingContext(ctx))
            : { words: await ctx.reader.read(canvas, ctx.plan.language, ctx.signal, ctx.progress), incomplete: false, mixedContact: false };
        if (mixedContact) sheet.mixedContact = true;
        sheet.ocr = incomplete ? 'unavailable' : words.length ? 'read' : 'empty';
        return words;
    } catch (e) {
        ctx.signal.throwIfAborted();
        if (!(e instanceof LocalFileError) || e.reason !== 'ocr') throw e;
        // A person can still inspect an unrecognized image and mark it manually.
        sheet.ocr = 'unavailable';
        return [];
    } finally { release(canvas); }
}

async function readPage(page: PDFPageProxy, ctx: Context) {
    const { plan, signal } = ctx;
    const size = dimensions(page);
    const covers = await protectedRegions(page);
    const drawing = plan.process === 'review' && plan.drawingDetection ? await import('./drawing/review') : undefined;
    const oriented: TextBox[] = [];
    const text = await embeddedWords(page, covers, drawing ? oriented : undefined);
    checkWords(text);
    const scan = text.length === 0 || await containsScan(page);
    const sheet: Sheet = { ...size, words: text, scan, ocr: 'none', regions: covers, approved: false };
    const masks = await drawing?.inspectDrawing(page, sheet, oriented, drawingContext(ctx));
    if (plan.scanMode === 'always' || (scan && plan.scanMode !== 'never')) {
        const image = await readImage(page, sheet, ctx, masks);
        sheet.words = [...text, ...image];
        checkWords(sheet.words);
    }
    signal.throwIfAborted();
    const regions = [...covers, ...suggest(sheet.words, page.pageNumber, plan, () => { sheet.mixedContact = true; })];
    sheet.regions = drawing && masks ? drawing.combine(regions, masks) : regions;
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

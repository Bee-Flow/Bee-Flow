/**
 * Read the pages of a PDF once for page pictures: text items with their boxes, the pictures
 * drawn and how much vector drawing there is. Runs where pdf.js runs (a document parse worker,
 * ./job.mts); the bytes come in, plain data goes out.
 *
 *   withPdf(bytes, fn, extra?)       open the PDF with the shipped font data, run fn, always close it
 *   readPage(doc, n)                 one page: its pdf.js objects plus the facts below
 *   analysePdfPages(bytes, pages)    { totalPages, pages: AnalysedPage[] } for the pages asked
 *
 * An AnalysedPage holds what the mask plan (./mask.mts) decides by: the text items (string,
 * box, end of line), the raster pictures with their boxes and likely kind, the number of vector
 * paths, and the characters of the text layer, with how many of them cannot be real text
 * (replacement characters, control characters, private-use glyph codes: a text layer that does
 * not say what the page shows).
 */
import { createRequire } from 'node:module';
import { classifyPixels, looksLikeSignature, nearSignatureLabel, type ImageLikely } from '../../media/imageKind.mts';
import { pathOpsOf, pixelsOf, placementsOf, type ImagePlacement, type OperatorList, type OpsTable } from '../pdfImages.mts';
import { itemBox, textsNear, type Box, type TextItem } from './textBoxes.mts';

const nodeRequire = createRequire(import.meta.url);

type PdfToImages = typeof import('../pdfToImages.js');
const pdfToImages = (): PdfToImages => nodeRequire('../pdfToImages.js') as PdfToImages;

export interface PictureFact {
    box: Box;
    area: number;
    widthPx: number;
    heightPx: number;
    likely: ImageLikely | 'signature' | 'unknown';
    stencil: boolean;
}

export interface AnalysedPage {
    page: number;
    /** Size in points as displayed (rotation applied). */
    width: number;
    height: number;
    items: TextItem[];
    pictures: PictureFact[];
    pathOps: number;
    chars: number;
    badChars: number;
}

/** A pdf.js page as used here. */
export interface PdfPage {
    getViewport(o: { scale: number }): { width: number; height: number; convertToViewportPoint(x: number, y: number): number[] };
    getTextContent(): Promise<{ items: unknown[] }>;
    getOperatorList(): Promise<OperatorList>;
    objs: { has(id: string): boolean; get(id: string): unknown };
    commonObjs: { has(id: string): boolean; get(id: string): unknown };
    render(o: unknown): { promise: Promise<void> };
    cleanup(): void;
}
export interface PdfDoc { numPages: number; getPage(n: number): Promise<PdfPage> }

/** Open the PDF, run `fn`, close it whatever happens. */
export async function withPdf<T>(bytes: Buffer | Uint8Array, fn: (doc: PdfDoc, OPS: OpsTable) => Promise<T>, extra: Record<string, unknown> = {}): Promise<T> {
    const lib = pdfToImages();
    const pdfjs = await lib.loadPdfjs();
    const task = await lib.openPdfDocument(bytes, extra);
    try {
        const doc = (await task.promise) as unknown as PdfDoc;
        return await fn(doc, pdfjs.OPS as unknown as OpsTable);
    } finally {
        await task.destroy().catch(() => undefined);
    }
}

interface RawItem { str?: unknown; transform?: unknown; width?: unknown; hasEOL?: unknown; fontName?: unknown; height?: unknown }

export interface ReadPage {
    pdfPage: PdfPage;
    width: number;
    height: number;
    items: Array<TextItem & { fontName: string; size: number }>;
    placements: ImagePlacement[];
    ops: OperatorList;
}

/** One page with its text items (boxes as page fractions) and its picture placements. */
export async function readPage(doc: PdfDoc, n: number, OPS: OpsTable): Promise<ReadPage> {
    const pdfPage = await doc.getPage(n);
    const vp = pdfPage.getViewport({ scale: 1 });
    const toViewport = (x: number, y: number): [number, number] => {
        const p = vp.convertToViewportPoint(x, y);
        return [Number(p[0]) || 0, Number(p[1]) || 0];
    };
    const content = await pdfPage.getTextContent();
    const items: ReadPage['items'] = [];
    for (const raw of content.items as RawItem[]) {
        if (typeof raw?.str !== 'string') continue;
        const transform = Array.isArray(raw.transform) ? (raw.transform as number[]) : [];
        const box = raw.str.trim() ? itemBox(transform, Number(raw.width) || 0, toViewport, vp.width, vp.height) : null;
        items.push({ s: raw.str, box: box ?? [0, 0, 0, 0], eol: raw.hasEOL === true, fontName: typeof raw.fontName === 'string' ? raw.fontName : '', size: Math.hypot(Number(transform[2]) || 0, Number(transform[3]) || 0) });
    }
    const ops = await pdfPage.getOperatorList();
    const placements = placementsOf(ops, OPS, toViewport, vp.width, vp.height);
    return { pdfPage, width: vp.width, height: vp.height, items, placements, ops };
}

/** Characters that cannot be the text a page shows. */
function isBadChar(code: number): boolean {
    return code === 0xfffd || (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || (code >= 0xe000 && code <= 0xf8ff);
}

export function textStats(items: readonly TextItem[]): { chars: number; badChars: number } {
    let chars = 0;
    let badChars = 0;
    for (const item of items) {
        for (const ch of item.s) {
            const code = ch.codePointAt(0) ?? 0;
            if (ch.trim() === '') continue;
            chars += 1;
            if (isBadChar(code)) badChars += 1;
        }
    }
    return { chars, badChars };
}

/** Pictures smaller than this share of the page are not classified (icons, bullets). */
const CLASSIFY_MIN_AREA = 0.002;

async function pictureFacts(read: ReadPage): Promise<PictureFact[]> {
    const out: PictureFact[] = [];
    for (const p of read.placements) {
        let likely: PictureFact['likely'] = 'unknown';
        if (p.area >= CLASSIFY_MIN_AREA) {
            const px = await pixelsOf(read.pdfPage, p);
            const facts = px ? classifyPixels(px.rgba, px.width, px.height) : null;
            if (facts) likely = looksLikeSignature(facts, nearSignatureLabel(textsNear(p.box, read.items))) ? 'signature' : facts.likely;
        }
        out.push({ box: p.box, area: p.area, widthPx: p.widthPx, heightPx: p.heightPx, likely, stencil: p.stencil });
    }
    return out;
}

/** The facts of the pages asked for (pages outside the document are left out). */
export async function analysePdfPages(bytes: Buffer | Uint8Array, pages: readonly number[]): Promise<{ totalPages: number; pages: AnalysedPage[] }> {
    return withPdf(bytes, async (doc, OPS) => {
        const out: AnalysedPage[] = [];
        for (const n of pages) {
            if (!Number.isInteger(n) || n < 1 || n > doc.numPages) continue;
            const read = await readPage(doc, n, OPS);
            const items = read.items.map(({ s, box, eol }) => ({ s, box, eol }));
            out.push({
                page: n, width: read.width, height: read.height, items, pictures: await pictureFacts(read),
                pathOps: pathOpsOf(read.ops, OPS), ...textStats(items),
            });
            read.pdfPage.cleanup();
        }
        return { totalPages: doc.numPages, pages: out };
    });
}

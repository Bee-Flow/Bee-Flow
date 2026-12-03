/**
 * Draw page pictures with their covers painted in. Runs where pdf.js runs (a document parse
 * worker, ./job.mts): the page is drawn on a canvas, every cover of the plan (./mask.mts) is
 * painted over it as an opaque box with its label clipped inside, and only then is the canvas
 * encoded. Nothing uncovered leaves this function.
 *
 *   renderPictures(bytes, request) → [{ pages, png, widthPx, heightPx }]
 *     request.pages   [{ page, boxes, longEdge }]: one picture per page, its long edge at longEdge px
 *     request.region  { page, x, y, w, h }: one close-up of that rectangle (fractions), enlarged at
 *                     most regionMaxScale times
 *     request.sheet   true: all pages on one contact sheet (at most 9), each with its number
 *     every picture stays within maxPixels (drawn smaller when it would not)
 *
 * The labels are drawn with the Liberation Sans that pdf.js ships, registered with the canvas
 * library once per thread, so they show in a container without any installed font.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import type { MaskBox } from './mask.mts';
import { withPdf, type PdfPage } from './pdfPages.mts';

const nodeRequire = createRequire(import.meta.url);
type PdfToImages = typeof import('../pdfToImages.js');
/** The canvas module as ../pdfToImages.js loads it (this file names no package: the frontend typecheck follows server test imports without server dependencies). */
type CanvasMod = NonNullable<ReturnType<PdfToImages['loadCanvas']>>;
type Ctx = ReturnType<ReturnType<CanvasMod['createCanvas']>['getContext']>;

/** The fill of a covered value, and the colour of its label. */
export const VALUE_FILL = '#1D3A8A';
export const VALUE_INK = '#FFFFFF';
/** The fill of a covered picture, and the colour of its label. */
export const PICTURE_FILL = '#8C8C8C';
export const PICTURE_INK = '#111111';
/** Pixels a cover reaches past the box it covers, on every side. */
export const COVER_PAD = 2;
const LABEL_FONT = 'BeeFlowCoverSans';
const MIN_LABEL_PX = 6;

export interface PageRequest { page: number; boxes: MaskBox[]; longEdge: number }
export interface RenderRequest {
    pages: PageRequest[];
    region?: { page: number; x: number; y: number; w: number; h: number } | null;
    sheet?: boolean;
    maxPixels: number;
    regionMaxScale: number;
}
export interface RenderedPicture { pages: number[]; png: Buffer; widthPx: number; heightPx: number }

let fontReady = false;
function canvasWithFont(): CanvasMod {
    const lib = nodeRequire('../pdfToImages.js') as PdfToImages;
    const mod = lib.loadCanvas();
    if (!mod) throw new Error('The page renderer is not installed on this server.');
    if (!fontReady) {
        mod.GlobalFonts.registerFromPath(path.join(lib.PDFJS_ROOT, 'standard_fonts', 'LiberationSans-Regular.ttf'), LABEL_FONT);
        fontReady = true;
    }
    return mod;
}

interface Frame { x: number; y: number; w: number; h: number }
const WHOLE: Frame = { x: 0, y: 0, w: 1, h: 1 };

/** Paint the covers of `boxes` that fall in `frame` (page fractions) on a canvas of width × height. */
export function paintCovers(ctx: Ctx, boxes: readonly MaskBox[], width: number, height: number, frame: Frame = WHOLE): void {
    for (const cover of boxes) {
        const [bx0, by0, bx1, by1] = cover.box;
        const x0 = Math.max(0, Math.floor(((bx0 - frame.x) / frame.w) * width) - COVER_PAD);
        const y0 = Math.max(0, Math.floor(((by0 - frame.y) / frame.h) * height) - COVER_PAD);
        const x1 = Math.min(width, Math.ceil(((bx1 - frame.x) / frame.w) * width) + COVER_PAD);
        const y1 = Math.min(height, Math.ceil(((by1 - frame.y) / frame.h) * height) + COVER_PAD);
        if (x1 <= x0 || y1 <= y0) continue;
        ctx.fillStyle = cover.kind === 'picture' ? PICTURE_FILL : VALUE_FILL;
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        drawLabel(ctx, cover, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
}

function drawLabel(ctx: Ctx, cover: MaskBox, { x, y, w, h }: { x: number; y: number; w: number; h: number }): void {
    let size = Math.min(h * 0.7, 18);
    if (size < MIN_LABEL_PX) return;
    ctx.font = `${size}px ${LABEL_FONT}`;
    const width = ctx.measureText(cover.label).width;
    if (width > w - 4) size = Math.max(0, size * ((w - 4) / Math.max(1, width)));
    if (size < MIN_LABEL_PX) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.font = `${size}px ${LABEL_FONT}`;
    ctx.fillStyle = cover.kind === 'picture' ? PICTURE_INK : VALUE_INK;
    ctx.textBaseline = 'middle';
    ctx.fillText(cover.label, x + 2, y + h / 2);
    ctx.restore();
}

/** The scale that puts the long edge at `longEdge` px, kept within `maxPixels`. */
export function fitScale(widthPt: number, heightPt: number, longEdge: number, maxPixels: number): number {
    let scale = longEdge / Math.max(1, widthPt, heightPt);
    const pixels = widthPt * heightPt * scale * scale;
    if (pixels > maxPixels) scale *= Math.sqrt(maxPixels / pixels);
    return scale;
}

async function drawCovered(page: PdfPage, mod: CanvasMod, scale: number, boxes: readonly MaskBox[], frame: Frame | null) {
    const lib = nodeRequire('../pdfToImages.js') as PdfToImages;
    const drawn = await lib.drawPdfPage(page, mod, { scale, region: frame, background: '#FFFFFF' });
    paintCovers(drawn.ctx as Ctx, boxes, drawn.width, drawn.height, frame ?? WHOLE);
    return drawn;
}

function sizeOf(page: PdfPage): { w: number; h: number } {
    const vp = page.getViewport({ scale: 1 });
    return { w: vp.width, h: vp.height };
}

async function onePerPage(doc: { getPage(n: number): Promise<PdfPage> }, req: RenderRequest, mod: CanvasMod): Promise<RenderedPicture[]> {
    const out: RenderedPicture[] = [];
    for (const p of req.pages) {
        const page = await doc.getPage(p.page);
        const { w, h } = sizeOf(page);
        const drawn = await drawCovered(page, mod, fitScale(w, h, p.longEdge, req.maxPixels), p.boxes, null);
        out.push({ pages: [p.page], png: drawn.canvas.toBuffer('image/png'), widthPx: drawn.width, heightPx: drawn.height });
        page.cleanup();
    }
    return out;
}

async function closeUp(doc: { getPage(n: number): Promise<PdfPage> }, req: RenderRequest, mod: CanvasMod): Promise<RenderedPicture[]> {
    const r = req.region as NonNullable<RenderRequest['region']>;
    const p = req.pages.find((x) => x.page === r.page);
    if (!p) return [];
    const page = await doc.getPage(r.page);
    const { w, h } = sizeOf(page);
    const frame = { x: r.x, y: r.y, w: r.w, h: r.h };
    const scale = Math.min(req.regionMaxScale, fitScale(frame.w * w, frame.h * h, p.longEdge, req.maxPixels));
    const drawn = await drawCovered(page, mod, scale, p.boxes, frame);
    page.cleanup();
    return [{ pages: [r.page], png: drawn.canvas.toBuffer('image/png'), widthPx: drawn.width, heightPx: drawn.height }];
}

async function contactSheet(doc: { getPage(n: number): Promise<PdfPage> }, req: RenderRequest, mod: CanvasMod): Promise<RenderedPicture[]> {
    const list = req.pages.slice(0, 9);
    if (!list.length) return [];
    const cols = Math.ceil(Math.sqrt(list.length));
    const rows = Math.ceil(list.length / cols);
    const first = sizeOf(await doc.getPage((list[0] as PageRequest).page));
    const longEdge = Math.max(...list.map((p) => p.longEdge));
    const cellScale = fitScale(first.w * cols, first.h * rows, longEdge, req.maxPixels);
    const cellW = Math.max(1, Math.floor(first.w * cellScale));
    const cellH = Math.max(1, Math.floor(first.h * cellScale));
    const gap = 6;
    const sheet = mod.createCanvas(cols * cellW + (cols + 1) * gap, rows * cellH + (rows + 1) * gap);
    const ctx = sheet.getContext('2d');
    ctx.fillStyle = '#D0D0D0';
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    for (const [i, p] of list.entries()) {
        const page = await doc.getPage(p.page);
        const { w, h } = sizeOf(page);
        const drawn = await drawCovered(page, mod, Math.min(cellW / w, cellH / h), p.boxes, null);
        const x = gap + (i % cols) * (cellW + gap);
        const y = gap + Math.floor(i / cols) * (cellH + gap);
        ctx.drawImage(drawn.canvas, x, y);
        ctx.font = `14px ${LABEL_FONT}`;
        ctx.fillStyle = '#111111';
        ctx.fillRect(x, y, 30, 20);
        ctx.fillStyle = '#FFFFFF';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(p.page), x + 4, y + 10);
        page.cleanup();
    }
    return [{ pages: list.map((p) => p.page), png: sheet.toBuffer('image/png'), widthPx: sheet.width, heightPx: sheet.height }];
}

/** The pictures of a request; covers are painted before anything is encoded. */
export async function renderPictures(bytes: Buffer | Uint8Array, req: RenderRequest): Promise<RenderedPicture[]> {
    const mod = canvasWithFont();
    return withPdf(bytes, async (doc) => {
        if (req.region) return closeUp(doc, req, mod);
        if (req.sheet) return contactSheet(doc, req, mod);
        return onePerPage(doc, req, mod);
    });
}

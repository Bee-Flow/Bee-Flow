import { paint } from './pixels';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { loadEngine as loadPdfEngine } from '@/components/shared/pdf/pdfEngine';
import { LocalFileError } from './types';
import type { Box, Region, Word } from './types';
import { drawingText, type TextBox } from './drawing/model';
import { rectangle } from './regions';

export function assets() {
    // Embedded builds are served below a proxy path. Keep workers on this origin.
    const base = import.meta.env.BASE_URL || '/';
    return new URL(base + 'studio-documents/', window.location.origin).href;
}

async function loadEngine() {
    try { return await loadPdfEngine(); }
    catch { throw new LocalFileError('engine'); }
}

async function sourceBytes(file: Blob, limit: number) {
    if (file.size > limit) throw new LocalFileError('large');
    if (!file.size) throw new LocalFileError('invalid');
    const data = await file.arrayBuffer().catch(() => { throw new LocalFileError('access'); });
    if (!new TextDecoder().decode(new Uint8Array(data, 0, Math.min(1024, data.byteLength))).includes('%PDF-')) {
        throw new LocalFileError('invalid');
    }
    return data;
}

export async function withPdf<T>(file: Blob, signal: AbortSignal, read: (doc: PDFDocumentProxy) => Promise<T>, limit = 64 * 1024 * 1024): Promise<T> {
    signal.throwIfAborted();
    const data = await sourceBytes(file, limit);
    const pdf = await loadEngine();
    signal.throwIfAborted();
    const root = assets();
    const task = pdf.getDocument({
        data, stopAtErrors: true, enableXfa: false, cMapPacked: true,
        cMapUrl: root + 'cmaps/', standardFontDataUrl: root + 'standard_fonts/',
        wasmUrl: root + 'wasm/', iccUrl: root + 'iccs/', verbosity: 0,
    });
    let disposed: Promise<void> | undefined;
    const abort = () => { disposed ??= task.destroy().catch(() => undefined); };
    signal.addEventListener('abort', abort, { once: true });
    try {
        const doc = await task.promise;
        if (doc.numPages > 100) throw new LocalFileError('tooManyPages');
        if (!doc.numPages) throw new LocalFileError('invalid');
        signal.throwIfAborted();
        return await read(doc);
    } catch (e) {
        if (e instanceof Error && /setting up fake worker failed|worker was destroyed|worker initialization/i.test(e.message)) {
            throw new LocalFileError('engine');
        }
        if (e instanceof Error && e.name === 'PasswordException') throw new LocalFileError('locked');
        throw e;
    } finally {
        signal.removeEventListener('abort', abort);
        await (disposed ?? task.destroy());
    }
}

export function release(canvas: HTMLCanvasElement) {
    canvas.width = canvas.height = 1;
}

export function dimensions(page: PDFPageProxy) {
    const { width, height } = page.getViewport({ scale: 1 });
    if (!Number.isFinite(width + height) || Math.min(width, height) < 1 || Math.max(width, height) > 14400) throw new LocalFileError('large');
    return { width, height };
}

/** The viewport includes crop, rotation and user units in every operation.
 * Bound the canvas by area as well as length, including on panoramic pages. */
export async function bitmap(page: PDFPageProxy, signal: AbortSignal, pixels: number, regions: readonly Box[] = [], dpi = 300) {
    const { width, height } = dimensions(page);
    const scale = Math.min(dpi / 72, Math.sqrt(pixels / (width * height)), 8192 / Math.max(width, height));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const pdf = await loadEngine();
    const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    if (!context) throw new LocalFileError('render');
    signal.throwIfAborted();
    const job = page.render({ canvas, canvasContext: context, viewport, background: 'white', annotationMode: pdf.AnnotationMode.DISABLE });
    const abort = () => job.cancel();
    signal.addEventListener('abort', abort, { once: true });
    try {
        await job.promise;
        signal.throwIfAborted();
        paint(canvas, regions);
        return canvas;
    } catch {
        release(canvas);
        throw new LocalFileError('render');
    } finally { signal.removeEventListener('abort', abort); }
}

interface Annotation { rect?: number[]; subtype?: string }

/** PDF.js exposes the stroke but not always the fill or appearance stream of
 * square annotations. Keep the whole rectangle opaque when dropping annotations.
 * This also covers a black or white patch with a contrasting stroke. */
export async function protectedRegions(page: PDFPageProxy): Promise<Region[]> {
    const viewport = page.getViewport({ scale: 1 });
    const regions: Region[] = [];
    const marks: Annotation[] = await page.getAnnotations({ intent: 'any' });
    for (const a of marks) {
        if (!a.rect || a.rect.length !== 4) continue;
        if (a.subtype !== 'Redact' && a.subtype !== 'Square') continue;
        const [x, y] = viewport.convertToViewportPoint(a.rect[0], a.rect[1]);
        const [r, b] = viewport.convertToViewportPoint(a.rect[2], a.rect[3]);
        const box = rectangle(x / viewport.width, y / viewport.height, r / viewport.width, b / viewport.height);
        if (box) regions.push({ ...box, kind: 'cover' });
    }
    return regions;
}

function intersects(a: Box, b: Box) {
    return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function bounds(origin: { x: number; y: number }, dx: number, dy: number, height: number, drawing: boolean) {
    const { x, y } = origin;
    const a = Math.atan2(dy, dx);
    const ascent = drawing ? 1 : .96, descent = drawing ? .25 : .26;
    const hx = Math.sin(a) * height, hy = -Math.cos(a) * height;
    return {
        x: Math.min(x, x + dx) + Math.min(hx * ascent, -hx * descent),
        y: Math.min(y, y + dy) + Math.min(hy * ascent, -hy * descent),
        right: Math.max(x, x + dx) + Math.max(hx * ascent, -hx * descent),
        bottom: Math.max(y, y + dy) + Math.max(hy * ascent, -hy * descent),
    };
}

export async function embeddedWords(page: PDFPageProxy, covers: Region[], oriented?: TextBox[]): Promise<Word[]> {
    const { Util } = await loadEngine();
    const v = page.getViewport({ scale: 1 });
    const words: Word[] = [];
    const { items } = await page.getTextContent();
    for (const t of items) {
        if (!('str' in t) || !t.str.trim() || !t.width || !t.height) continue;
        const [a, b, , , x, y] = Util.transform(v.transform, t.transform);
        // PDF.js applies UserUnit to the transform and viewport but not to
        // TextItem.width or height. Scale those extents exactly once.
        const unit = v.scale * v.userUnit;
        const angle = Math.atan2(b, a), length = t.width * unit;
        const r = bounds({ x, y }, Math.cos(angle) * length, Math.sin(angle) * length, t.height * unit, !!oriented);
        const box = rectangle(r.x / v.width, r.y / v.height, r.right / v.width, r.bottom / v.height);
        if (!box || covers.some(c => intersects(box, c))) continue;
        words.push({ ...box, text: t.str.trim() });
        if (oriented && (r.right - r.x > 2 * v.width || r.bottom - r.y > 2 * v.height)) {
            throw new LocalFileError('large');
        }
        oriented?.push({
            text: drawingText(t.str), x: r.x, y: r.y, w: r.right - r.x, h: r.bottom - r.y,
            vertical: Math.abs(Math.cos(angle)) < .15,
            turn: (Math.round(angle / (Math.PI / 2)) + 4) % 4,
        });
    }
    return words;
}

/** A page can include text *and* a scan, e.g. a stamp or an invisible OCR
 * layer over a background image. Track area multipliers without decoding pixels. */
export async function containsScan(page: PDFPageProxy) {
    const { OPS } = await loadEngine();
    const { fnArray, argsArray } = await page.getOperatorList();
    const [x0, y0, x1, y1] = page.view;
    const threshold = Math.abs((x1 - x0) * (y1 - y0)) * .3;
    let scale = 1;
    const stack: number[] = [];
    for (const [i, op] of fnArray.entries()) {
        if (op === OPS.save) stack.push(scale);
        if (op === OPS.restore) scale = stack.pop() ?? 1;
        if (op === OPS.transform) {
            const [a, b, c, d] = argsArray[i];
            scale *= Math.abs(a * d - b * c);
        }
        if ((op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject) && scale >= threshold) return true;
    }
    return false;
}

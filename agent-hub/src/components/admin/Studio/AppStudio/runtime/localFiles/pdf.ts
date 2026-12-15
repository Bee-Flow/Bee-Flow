import { paint } from './pixels';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { loadEngine } from '@/components/shared/pdf/pdfEngine';
import { LocalFileError } from './types';
import type { Box, Region, Word } from './types';
import { rectangle } from './regions';

export function assets() {
    // Embedded builds are served below a proxy path. Keep workers on this origin.
    const base = import.meta.env.BASE_URL || '/';
    return new URL(base + 'studio-documents/', window.location.origin).href;
}

export async function withPdf<T>(file: File, signal: AbortSignal, read: (doc: PDFDocumentProxy) => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (file.size > 64 * 1024 * 1024) throw new LocalFileError('large');
    if (!(await file.slice(0, 1024).text()).includes('%PDF-')) throw new LocalFileError('invalid');
    const pdf = await loadEngine();
    const data = await file.arrayBuffer();
    signal.throwIfAborted();
    const root = assets();
    const task = pdf.getDocument({
        data, stopAtErrors: true, enableXfa: false, cMapPacked: true,
        cMapUrl: root + 'cmaps/', standardFontDataUrl: root + 'standard_fonts/',
        wasmUrl: root + 'wasm/', iccUrl: root + 'iccs/', verbosity: 0,
    });
    let disposed: Promise<void> | undefined;
    const abort = () => { disposed ??= task.destroy(); };
    signal.addEventListener('abort', abort, { once: true });
    try {
        const doc = await task.promise;
        if (doc.numPages > 100) throw new LocalFileError('tooManyPages');
        if (!doc.numPages) throw new LocalFileError('invalid');
        return await read(doc);
    } catch (e) {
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
export async function bitmap(page: PDFPageProxy, signal: AbortSignal, pixels: number, regions: readonly Box[] = []) {
    const { width, height } = dimensions(page);
    const scale = Math.min(300 / 72, Math.sqrt(pixels / (width * height)), 8192 / Math.max(width, height));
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
    const marks: Annotation[] = await page.getAnnotations();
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

function bounds(x: number, y: number, dx: number, dy: number, height: number) {
    const a = Math.atan2(dy, dx);
    const hx = Math.sin(a) * height, hy = -Math.cos(a) * height;
    return {
        x: Math.min(x, x + dx) + Math.min(hx * .96, -hx * .26),
        y: Math.min(y, y + dy) + Math.min(hy * .96, -hy * .26),
        right: Math.max(x, x + dx) + Math.max(hx * .96, -hx * .26),
        bottom: Math.max(y, y + dy) + Math.max(hy * .96, -hy * .26),
    };
}

export async function embeddedWords(page: PDFPageProxy, covers: Region[]): Promise<Word[]> {
    const { Util } = await loadEngine();
    const v = page.getViewport({ scale: 1 });
    const words: Word[] = [];
    const { items } = await page.getTextContent();
    for (const t of items) {
        if (!('str' in t) || !t.str.trim() || !t.width || !t.height) continue;
        const [a, b, , , x, y] = Util.transform(v.transform, t.transform);
        const angle = Math.atan2(b, a), length = t.width * v.scale;
        const r = bounds(x, y, Math.cos(angle) * length, Math.sin(angle) * length, t.height * v.scale);
        const box = rectangle(r.x / v.width, r.y / v.height, r.right / v.width, r.bottom / v.height);
        if (box && !covers.some(c => intersects(box, c))) words.push({ ...box, text: t.str.trim() });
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

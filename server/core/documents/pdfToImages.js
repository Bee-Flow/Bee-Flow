// @typecheck
/**
 * PDF → PNG page images, and the pdf.js document and canvas every page
 * picture is drawn with.
 *
 *   openPdfDocument(bytes)       a pdf.js loading task with the font data pdf.js ships set
 *                                (standard fonts and CMaps), so a PDF that names Helvetica or
 *                                Arial without embedding it draws its text from those files and
 *                                never depends on fonts installed on the host.
 *   drawPdfPage(page, canvasMod, { scale, region?, background? })
 *                                one page (or a clipped region of it) on a new canvas
 *   renderPdfPagesToImages       the last-resort fallback for scanned PDFs when Azure Document
 *                                Intelligence and Mistral OCR are both unavailable (at most
 *                                `maxPages`, 20 by default: a 100-page scan as pictures is a
 *                                context-window and cost disaster; `truncated` says so)
 *   renderPdfRegions             clipped regions of pages, one at a time
 *
 * Renders with pdfjs-dist's page.render() against an off-screen canvas from
 * @napi-rs/canvas (prebuilt native binary, no system deps; it works inside a
 * worker thread too). If @napi-rs/canvas isn't installed, the renderers return
 * null and the caller degrades gracefully rather than crashing.
 */
const path = require('path');
const log = require('../../telemetry/log');

/**
 * @type {typeof import("@napi-rs/canvas") | null}
 */
let _canvasMod = null;
let _canvasImportAttempted = false;

function loadCanvas() {
    if (_canvasMod) return _canvasMod;
    if (_canvasImportAttempted) return null;
    _canvasImportAttempted = true;
    try {
        _canvasMod = require('@napi-rs/canvas');
        return _canvasMod;
    } catch (err) {
        log.warn('[PdfToImages] @napi-rs/canvas is not installed — vision fallback for scanned PDFs disabled. To enable: `npm install @napi-rs/canvas` in server/.');
        return null;
    }
}

/** @type {typeof import('pdfjs-dist/legacy/build/pdf.mjs') | null} */
let _pdfjs = null;
/** The pdf.js module (getDocument, OPS), imported once, bound to its own worker code. */
async function loadPdfjs() {
    if (_pdfjs) return _pdfjs;
    const mod = /** @type {typeof import('pdfjs-dist/legacy/build/pdf.mjs')} */ (await Promise.race([
        import('pdfjs-dist/legacy/build/pdf.mjs'),
        new Promise((_, reject) => setTimeout(() => reject(new Error('pdfjs-dist import timed out after 10s')), 10000)),
    ]));
    await bindOwnWorker(mod);
    _pdfjs = mod;
    return _pdfjs;
}

/**
 * On a server pdf.js runs its "worker" on the calling thread, and takes the worker code it finds on
 * `globalThis.pdfjsWorker` first. The text reader (pdf-parse) brings a pdf.js of another version that puts its own
 * there, so in a document parse worker that had read a PDF's text every page picture failed ("The API version …
 * does not match the Worker version …"). pdf.js settles which worker code it uses once, on first use: settle it here
 * on our own version, then put back what was there, so the text reader keeps its own.
 * @param {typeof import('pdfjs-dist/legacy/build/pdf.mjs')} mod
 */
async function bindOwnWorker(mod) {
    const holder = /** @type {{ pdfjsWorker?: unknown }} */ (globalThis);
    const had = Object.hasOwn(holder, 'pdfjsWorker');
    const before = holder.pdfjsWorker;
    const own = /** @type {{ WorkerMessageHandler: unknown }} */ (await import('pdfjs-dist/legacy/build/pdf.worker.mjs'));
    holder.pdfjsWorker = { WorkerMessageHandler: own.WorkerMessageHandler };
    try {
        // Reading it settles (and keeps) the worker code pdf.js will use from now on.
        void (/** @type {{ _setupFakeWorkerGlobal?: unknown }} */ (/** @type {unknown} */ (mod.PDFWorker)))._setupFakeWorkerGlobal;
    } finally {
        if (had) holder.pdfjsWorker = before;
        else delete holder.pdfjsWorker;
    }
}

/** The folder pdfjs-dist is installed in (its build files sit two levels down). */
const PDFJS_ROOT = path.resolve(path.dirname(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')), '..', '..');

/**
 * Where pdf.js reads the 14 standard fonts and the CMaps from: the files it ships.
 * `useSystemFonts: false` makes it use them even where the host has fonts, so a picture
 * looks the same on a desktop and in a container without any font package.
 */
const PDF_FONT_OPTIONS = Object.freeze({
    standardFontDataUrl: path.join(PDFJS_ROOT, 'standard_fonts') + path.sep,
    cMapUrl: path.join(PDFJS_ROOT, 'cmaps') + path.sep,
    cMapPacked: true,
    useSystemFonts: false,
});

/**
 * Open a PDF with the shipped font data. The caller destroys the returned task when done.
 * `extra` adds pdf.js options (fontExtraProperties for the font names of a layout).
 * @param {Buffer|Uint8Array} pdfBuffer
 * @param {Record<string, unknown>} [extra]
 */
async function openPdfDocument(pdfBuffer, extra = {}) {
    const { getDocument } = await loadPdfjs();
    return getDocument({ ...extra, data: new Uint8Array(pdfBuffer), ...PDF_FONT_OPTIONS, verbosity: 0 });
}

/**
 * A rectangle of a page as fractions (0..1) from the top-left of the page as displayed.
 * @typedef {{ x: number, y: number, w: number, h: number }} PageFraction
 */

/**
 * Draw one page, or the `region` of it, at `scale` on a new canvas just large enough.
 * pdf.js clips by viewport: `offsetX/offsetY` shift the page so the region starts at the
 * canvas origin. `background` fills the canvas first (pdf.js leaves it transparent).
 * @param {{ getViewport: Function, render: Function }} page  a pdf.js page
 * @param {typeof import("@napi-rs/canvas")} canvasMod
 * @param {{ scale: number, region?: PageFraction | null, background?: string | null }} opts
 */
async function drawPdfPage(page, canvasMod, { scale, region = null, background = null }) {
    const base = page.getViewport({ scale: 1 });
    const r = region || { x: 0, y: 0, w: 1, h: 1 };
    const viewport = page.getViewport({ scale, offsetX: -r.x * base.width * scale, offsetY: -r.y * base.height * scale });
    const width = Math.max(1, Math.ceil(r.w * base.width * scale));
    const height = Math.max(1, Math.ceil(r.h * base.height * scale));
    const canvas = canvasMod.createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (background) {
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, width, height);
    }
    await withOwnCanvasClasses(canvasMod, () => page.render({ canvasContext: ctx, viewport }).promise);
    return { canvas, ctx, width, height };
}

/** The canvas classes pdf.js draws with from the thread's globals (`new Path2D()` and so on). */
const CANVAS_CLASSES = /** @type {const} */ (['Path2D', 'DOMMatrix', 'ImageData']);
/** Draws in progress on this thread, and the classes that sat on it before the first. */
const ownClasses = { depth: 0, /** @type {Map<string, { had: boolean, value: unknown }>} */ before: new Map() };

/**
 * pdf.js draws with the Path2D, DOMMatrix and ImageData it finds on the thread's globals, and only puts its own there
 * when none is. The text reader (pdf-parse) brings another canvas build and puts ITS classes there, and a canvas
 * refuses a path of another build ("parameter 1 is not of type 'Path2D'"): in a worker that had read a PDF's text,
 * every page with a clip failed to draw. While a page draws, the classes are those of the canvas it draws on; after
 * the last draw, what was there before is put back, so the text reader keeps its own.
 * @template T
 * @param {Record<string, unknown>} canvasMod
 * @param {() => Promise<T>} draw
 * @returns {Promise<T>}
 */
async function withOwnCanvasClasses(canvasMod, draw) {
    const holder = /** @type {Record<string, unknown>} */ (globalThis);
    if (ownClasses.depth++ === 0) {
        for (const name of CANVAS_CLASSES) {
            if (!canvasMod[name]) continue;
            ownClasses.before.set(name, { had: Object.hasOwn(holder, name), value: holder[name] });
            holder[name] = canvasMod[name];
        }
    }
    try {
        return await draw();
    } finally {
        if (--ownClasses.depth === 0) {
            for (const [name, was] of ownClasses.before) {
                if (was.had) holder[name] = was.value;
                else delete holder[name];
            }
            ownClasses.before.clear();
        }
    }
}

/**
 * Pick the render scale for ONE page. Claude downsamples anything past
 * ~1568 px on the long edge and image tokens cost (w×h)/750, so rendering past
 * the target is pure waste — while the old fixed 1.5 (≈108 DPI) made the
 * dimension text on an A4/A3 technical drawing unreadable. `targetLongEdge`
 * computes a per-page scale from the unscaled viewport so the longer edge
 * lands at ~target px, clamped to [1.0, 4.0]; an explicit `scale` keeps the
 * legacy fixed behaviour; neither → the historical 1.5.
 * @param {{ width?: number, height?: number, scale?: number|null, targetLongEdge?: number|null }} [opts]
 */
function computeRenderScale({ width, height, scale = null, targetLongEdge = null } = {}) {
    if (scale) return scale;
    const longEdge = Math.max(Number(width) || 0, Number(height) || 0);
    if (targetLongEdge && longEdge > 0) {
        return Math.min(4.0, Math.max(1.0, targetLongEdge / longEdge));
    }
    return 1.5;
}

/**
 * Render PDF pages to PNG images.
 *
 * @param {Buffer|Uint8Array} pdfBuffer
 * @param {{ maxPages?: number, scale?: number, targetLongEdge?: number, filename?: string }} [opts]
 *   `maxPages`: hard cap on page count to avoid runaway cost/context; `scale`: fixed render scale; wins
 *   when given (legacy behaviour); `targetLongEdge`: px; per-page scale so the longer edge lands here
 *   (clamped 1.0–4.0)
 * @returns {Promise<{ images: Array<{ base64: string, mimeType: 'image/png' }>, totalPages: number, truncated: boolean } | null>}
 *          Returns null if canvas is unavailable or rendering fails outright.
 */
async function renderPdfPagesToImages(pdfBuffer, { maxPages = 20, scale = null, targetLongEdge = null, filename = 'unknown' } = {}) {
    const canvasMod = loadCanvas();
    if (!canvasMod) return null;

    try {
        const doc = await (await openPdfDocument(pdfBuffer)).promise;

        const totalPages = doc.numPages;
        const pageCount = Math.min(totalPages, maxPages);
        const truncated = totalPages > maxPages;
        /** @type {Array<{ base64: string, mimeType: 'image/png' }>} */
        const images = [];

        for (let i = 1; i <= pageCount; i++) {
            const page = await doc.getPage(i);
            const base = page.getViewport({ scale: 1 });
            const pageScale = computeRenderScale({ width: base.width, height: base.height, scale, targetLongEdge });
            const { canvas } = await drawPdfPage(page, canvasMod, { scale: pageScale });
            const pngBuffer = canvas.toBuffer('image/png');
            images.push({ base64: pngBuffer.toString('base64'), mimeType: 'image/png' });
        }

        log.info(`[PdfToImages] ${log.nameForLog(filename)}: rendered ${images.length}/${totalPages} pages to PNG${truncated ? ' (truncated)' : ''}`);
        return { images, totalPages, truncated };
    } catch (err) {
        log.warn(`[PdfToImages] Failed to render ${log.nameForLog(filename)}:`, /** @type {Error} */ (err).message);
        return null;
    }
}

/**
 * A rectangle of a page, as fractions (0..1) of the page measured from the
 * top-left of the page as displayed.
 * @typedef {{ pageNumber: number, label: string, x: number, y: number, w: number, h: number }} PdfRegionRequest
 */

/**
 * Render clipped regions of the first `maxPages` pages, each so that ITS long
 * edge lands at `targetLongEdge` px (scale clamped to [1, 6]). The caller sees
 * every page's size first (`plan`), so it can budget before anything is drawn.
 * Regions are rendered strictly one at a time: the canvas is dropped before
 * the next one is allocated, so memory stays at one region's bitmap.
 *
 * pdf.js clips by viewport: `offsetX/offsetY` shift the page so the region
 * starts at the canvas origin, and the canvas is only as big as the region.
 *
 * @param {Buffer|Uint8Array} pdfBuffer
 * @param {{ maxPages: number, targetLongEdge: number, filename?: string,
 *   plan: (pages: Array<{ pageNumber: number, width: number, height: number }>) => PdfRegionRequest[] }} opts
 * @returns {Promise<Array<{ pageNumber: number, label: string, base64: string, mimeType: 'image/png', width: number, height: number }> | null>}
 */
async function renderPdfRegions(pdfBuffer, { maxPages, targetLongEdge, filename = 'unknown', plan }) {
    const canvasMod = loadCanvas();
    if (!canvasMod) return null;
    /** @type {{ destroy?: () => Promise<void> } | null} */
    let task = null;
    try {
        const loading = await openPdfDocument(pdfBuffer);
        task = loading;
        const doc = await loading.promise;
        const sizes = [];
        for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
            const vp = (await doc.getPage(i)).getViewport({ scale: 1 });
            sizes.push({ pageNumber: i, width: vp.width, height: vp.height });
        }
        const out = [];
        for (const req of plan(sizes)) {
            const size = sizes[req.pageNumber - 1];
            if (!size) continue;
            const page = await doc.getPage(req.pageNumber);
            const regionLong = Math.max(req.w * size.width, req.h * size.height);
            const s = Math.min(6, Math.max(1, targetLongEdge / regionLong));
            const drawn = await drawPdfPage(page, canvasMod, { scale: s, region: req });
            const { width, height } = drawn;
            const png = drawn.canvas.toBuffer('image/png');
            page.cleanup();
            out.push({ pageNumber: req.pageNumber, label: req.label, base64: png.toString('base64'), mimeType: /** @type {const} */ ('image/png'), width, height });
        }
        return out;
    } catch (err) {
        log.warn(`[PdfToImages] Region render failed for ${log.nameForLog(filename)}:`, /** @type {Error} */ (err).message);
        return null;
    } finally {
        // The document is opened a second time for the crops; let its worker state go.
        if (task && typeof task.destroy === 'function') {
            await task.destroy().catch((e) => log.debug(`[PdfToImages] destroy after regions: ${/** @type {Error} */ (e).message}`));
        }
    }
}

module.exports = { renderPdfPagesToImages, renderPdfRegions, computeRenderScale, openPdfDocument, drawPdfPage, loadCanvas, loadPdfjs, PDF_FONT_OPTIONS, PDFJS_ROOT };

/**
 * Opt-in, single-file page planning and reading. A range is a selection, never an
 * authority: the caller loads the original again with the current viewer's rights.
 * Never send a native whole-file block or OCR the entire file for a partial read.
 */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { documentId, receiptFor } from './aiSourceReport.mts';
import type { DocReport } from './aiDocumentRead.mts';

const nodeRequire = createRequire(import.meta.url);
const pdf = () => nodeRequire('../core/documents/pdfToImages') as typeof import('../core/documents/pdfToImages.js');
type Obj = Record<string, unknown>;
type Stored = { type: string; content: string };
type Window = { start: number; end: number; fingerprint?: string };
type Page = import('pdfjs-dist/types/src/display/api.js').PDFPageProxy;
type Options = { vision: boolean; mode?: string; maxChars: number; maxBytes: number };
const MAX_SIZE = 20;
const MAX_BATCHES = 5000;

function invalid(message: string): never {
    throw Object.assign(new Error(message), { status: 400, code: 'invalid_pdf_selection' });
}

export function onlyStoredPdf(files: Obj[]) {
    const file = files[0];
    if (files.length !== 1 || typeof file?.fileId !== 'string' || !file.fileId || file.kind === 'mailbox_attachment') {
        invalid('Select a single readable PDF.');
    }
    return file;
}

function readWindow(raw: unknown, total: number, fingerprint: string): Window {
    const { start, end, fingerprint: expected } = (raw ?? {}) as Window;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end > total || end - start >= MAX_SIZE) {
        invalid('Select 1 to 20 consecutive pages within the PDF, starting at page 1 or later.');
    }
    if (expected !== undefined && expected !== fingerprint) invalid('The PDF changed. Plan its pages again.');
    return { start, end };
}

async function open(att: Stored) {
    const bytes = Buffer.from(att.content, 'base64');
    if (att.type !== 'application/pdf' || !bytes.subarray(0, 1024).includes('%PDF-')) invalid('This selection is not a PDF.');
    const fingerprint = createHash('sha256').update(bytes).digest('hex');
    const task = await pdf().openPdfDocument(bytes);
    try {
        const doc = await task.promise;
        if (!doc.numPages) invalid('Empty PDF.');
        return { task, doc, fingerprint };
    } catch {
        await task.destroy();
        invalid('The PDF is unreadable or password-protected.');
    }
}

export async function planPdf(file: Obj, att: Stored, size: number) {
    if (!Number.isInteger(size) || size < 1 || size > MAX_SIZE) invalid('Use 1 to 20 pages per batch.');
    const { task, doc, fingerprint } = await open(att);
    try {
        const totalPages = doc.numPages;
        const count = Math.ceil(totalPages / size);
        if (count > MAX_BATCHES) invalid('Too many page batches. Split this PDF first.');
        const pageBatches = Array.from({ length: count }, (_, i) => ({
            start: 1 + i * size, end: Math.min(totalPages, (i + 1) * size), fingerprint,
        }));
        return { sourceId: documentId(file), fileId: file.fileId, totalPages, fingerprint, pageBatches };
    } finally { await task.destroy(); }
}

async function imageOf(page: Page) {
    const { loadCanvas, drawPdfPage } = pdf();
    const canvasMod = loadCanvas();
    if (!canvasMod) return null;
    const { width, height } = page.getViewport({ scale: 1 });
    const scale = Math.min(4, 1568 / Math.max(width, height));
    if (!Number.isFinite(scale) || scale <= 0) return null;
    const { canvas } = await drawPdfPage(page, canvasMod, { scale });
    return canvas.toBuffer('image/png');
}

async function pageInput(page: Page, opts: Options, charsLeft: number, bytesLeft: number) {
    const content = await page.getTextContent();
    const text = content.items.map(t => 'str' in t ? t.str : '').join(' ').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').trim();
    // A dense page must be retried in a smaller batch, never silently replaced
    // by a thumbnail just because earlier pages used up the text budget.
    if (opts.mode !== 'images' && text.length > charsLeft) return { error: 'text_limit' };
    const needsImage = opts.mode === 'images' || (opts.mode !== 'text' && text.length < 100);
    if (needsImage && opts.vision) {
        const image = await imageOf(page);
        if (!image) return { error: 'render_failed' };
        if (image.length > bytesLeft) return { error: 'image_byte_limit' };
        return { text: text.length <= charsLeft ? text : '', image };
    }
    if (needsImage || !text) return { error: 'vision_required' };
    return { text };
}

export async function readPdfWindow(file: Obj, att: Stored, range: unknown, report: DocReport, opts: Options) {
    const receipt = receiptFor(report, file);
    if (!receipt) invalid('A PDF range requires sourceReport.');
    const { task, doc, fingerprint } = await open(att);
    const blocks: Obj[] = [];
    let bytes = 0;
    try {
        const { start, end } = readWindow(range, doc.numPages, fingerprint);
        receipt.totalPages = doc.numPages;
        receipt.range = { start, end };
        receipt.fingerprint = fingerprint;
        receipt.pageNumbers = [];
        for (let n = start; n <= end; n++) {
            try {
                const page = await doc.getPage(n);
                const input = await pageInput(page, opts, opts.maxChars - receipt.characters, opts.maxBytes - bytes);
                page.cleanup();
                if (input.error || input.text === undefined) {
                    receipt.reasons.push(input.error || 'no_readable_content');
                    break;
                }
                blocks.push({ type: 'text', text: '[' + receipt.sourceId + ', page ' + n + '/' + doc.numPages + ']\n' + input.text });
                receipt.characters += input.text.length;
                if (input.image) {
                    bytes += input.image.length;
                    receipt.images++;
                    blocks.push({ type: 'image_url', image_url: { url: 'data:image/png;base64,' + input.image.toString('base64') } });
                }
                receipt.pageNumbers.push(n);
            } catch {
                receipt.reasons.push('page_unreadable');
                break;
            }
        }
        receipt.pages = receipt.pageNumbers.length;
        const next = start + receipt.pages;
        receipt.nextPage = next <= doc.numPages ? next : null;
        receipt.status = !receipt.pages ? 'unreadable' : next <= end ? 'partial' : 'read';
        if (receipt.pages) report.read++;
        return blocks;
    } finally { await task.destroy(); }
}

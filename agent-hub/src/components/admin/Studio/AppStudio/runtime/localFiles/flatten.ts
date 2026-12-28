import type { PDFDocument } from 'pdf-lib';
import { bitmap, release, withPdf } from './pdf';
import type { FileItem } from './types';
import { LocalFileError } from './types';
import { paint } from './pixels';
import { approved } from './summary';

const MAX_PDF_BYTES = 192 * 1024 * 1024;
type Library = typeof import('pdf-lib');

/** Lossless RGB, in short strips. Even a high-resolution page needs only
 * one live canvas. The new document contains no imported PDF objects. */
async function compress(canvas: HTMLCanvasElement, signal: AbortSignal) {
    const { width, height } = canvas;
    const context = canvas.getContext('2d');
    if (!context) throw new LocalFileError('render');
    const encoder = new CompressionStream('deflate');
    const writer = encoder.writable.getWriter();
    const output = new Response(encoder.readable).arrayBuffer();
    try {
        for (let y = 0; y < height; y += 64) {
            signal.throwIfAborted();
            const rows = Math.min(64, height - y);
            const rgba = context.getImageData(0, y, width, rows).data;
            const rgb = new Uint8Array(width * rows * 3);
            for (let i = 0, j = 0; i < rgba.length; i += 4) {
                rgb[j++] = rgba[i];
                rgb[j++] = rgba[i + 1];
                rgb[j++] = rgba[i + 2];
            }
            await writer.write(rgb);
        }
    } finally { await writer.close(); }
    return new Uint8Array(await output);
}

interface RasterPage {
    width: number;
    height: number;
    canvas: HTMLCanvasElement;
    data: Uint8Array;
}

function append(lib: Library, doc: PDFDocument, { width, height, canvas, data }: RasterPage) {
    const page = doc.addPage([width, height]);
    const image = doc.context.stream(data, {
        Type: 'XObject', Subtype: 'Image', ColorSpace: 'DeviceRGB', BitsPerComponent: 8,
        Width: canvas.width, Height: canvas.height, Filter: 'FlateDecode',
    });
    const ref = page.node.newXObject('Image', doc.context.register(image));
    page.pushOperators(lib.pushGraphicsState(), lib.concatTransformationMatrix(width, 0, 0, height, 0, 0),
        lib.drawObject(ref), lib.popGraphicsState());
}

/** Flatten every page, even a page without marks. A copied page tree could
 * retain invisible OCR text, annotation streams or the source as an attachment. */
export async function redact(item: FileItem, signal: AbortSignal) {
    if (!approved(item)) throw new LocalFileError('expired');
    const lib = await import('pdf-lib');
    const output = await lib.PDFDocument.create({ updateMetadata: false });
    const result = await withPdf(item.file, signal, async doc => {
        if (doc.numPages !== item.pages.length) throw new LocalFileError('expired');
        let total = 0;
        for (const [i, sheet] of item.pages.entries()) {
            signal.throwIfAborted();
            const page = await doc.getPage(i + 1);
            const canvas = await bitmap(page, signal, 16_000_000);
            try {
                paint(canvas, sheet.regions, item.plan.drawingDetection);
                const data = await compress(canvas, signal);
                total += data.length;
                if (total > MAX_PDF_BYTES) throw new LocalFileError('large');
                append(lib, output, { width: sheet.width, height: sheet.height, canvas, data });
            } finally { release(canvas); page.cleanup(); }
        }
        signal.throwIfAborted();
        const bytes = await output.save({ useObjectStreams: false, addDefaultPage: false });
        return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
    });
    if (item.plan.drawingDetection) {
        const { verifyCopy } = await import('./drawing/verifyCopy');
        await verifyCopy(result, item.pages, signal, MAX_PDF_BYTES);
    }
    return result;
}

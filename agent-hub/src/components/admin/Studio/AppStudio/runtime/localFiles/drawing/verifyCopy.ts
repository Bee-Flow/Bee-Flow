import { bitmap, release, withPdf } from '../pdf';
import { LocalFileError, type Sheet } from '../types';
import { codes } from './symbols';

/** Check the pixels in the final, reopened copy. A mask alone says nothing
 * about the exported pixels, and arbitrary missed labels still need review. */
export function verifyPixels(image: ImageData, regions: Sheet['regions']) {
    const { width, height, data } = image;
    for (const r of regions) {
        const x0 = Math.floor(r.x * width),
            y0 = Math.floor(r.y * height);
        const x1 = Math.min(width, Math.ceil((r.x + r.width) * width)),
            y1 = Math.min(height, Math.ceil((r.y + r.height) * height));
        for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) {
                const offset = (y * width + x) * 4;
                if (Math.min(data[offset], data[offset + 1], data[offset + 2]) < 250)
                    throw new LocalFileError('verification');
            }
        }
    }
}

export async function verifyCopy(blob: Blob, pages: readonly Sheet[], signal: AbortSignal, limit: number) {
    try {
        await withPdf(
            blob,
            signal,
            async (doc) => {
                if (doc.numPages !== pages.length) throw new LocalFileError('verification');
                for (const [i, sheet] of pages.entries()) {
                    signal.throwIfAborted();
                    const page = await doc.getPage(i + 1);
                    const canvas = await bitmap(page, signal, 16_000_000);
                    try {
                        const words = await page.getTextContent();
                        const annotations = await page.getAnnotations({ intent: 'any' });
                        if (words.items.length || annotations.length) throw new LocalFileError('verification');
                        const image = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
                        verifyPixels(image, sheet.regions);
                        if ((await codes(image)).length) throw new LocalFileError('verification');
                    } finally {
                        release(canvas);
                        page.cleanup();
                    }
                }
            },
            limit
        );
    } catch {
        signal.throwIfAborted();
        throw new LocalFileError('verification');
    }
}

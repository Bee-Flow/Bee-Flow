/**
 * The tunables of page pictures (view_file_pages) and of taking pictures out of a file
 * (extract_file_images), read when a call needs them. 0 means unlimited where the line says so.
 *
 *   VIEW_PAGES_MAX_PER_CALL      4        pages one call shows
 *   VIEW_PAGES_MAX_PER_TURN      6        pages one answer shows in all (a contact sheet counts as one)
 *   VIEW_PAGES_LONG_EDGE         1024     long edge of a page picture in px (slides, landscape pages, light pages)
 *   VIEW_PAGES_TEXT_LONG_EDGE    1568     long edge of a portrait page full of text, so small print stays readable
 *   VIEW_PAGES_REGION_MAX_SCALE  6        most a close-up (region) is enlarged
 *   VIEW_PAGES_MAX_PIXELS        4000000  pixels of one picture; a larger one is drawn smaller
 *   VIEW_PAGES_TIMEOUT_MS        30000    one reading or drawing job in a document parse worker; 0 = no deadline,
 *                                         on the server's main thread
 *   VIEW_PAGES_MAX_FILE_BYTES    52428800 largest file opened for pictures (0 = unlimited)
 *   FILE_IMAGES_MAX_PER_CALL     20       pictures one extract_file_images call stores (0 = unlimited)
 *   VIEW_PAGES_RENDER_WAIT_MS    30000    how long one call waits for the converter to draw an Office file it has
 *                                         not drawn yet (a version made a moment ago); 0 = no waiting
 */
import { envInt } from '../../../utils/envNumber.mts';

export interface PagePictureLimits {
    perCall: number;
    perTurn: number;
    longEdge: number;
    textLongEdge: number;
    regionMaxScale: number;
    maxPixels: number;
    timeoutMs: number;
    maxFileBytes: number;
    imagesPerCall: number;
    renderWaitMs: number;
}

export function pagePictureLimits(): PagePictureLimits {
    return {
        perCall: envInt('VIEW_PAGES_MAX_PER_CALL', 4, { min: 1, max: 9 }),
        perTurn: envInt('VIEW_PAGES_MAX_PER_TURN', 6, { min: 0 }),
        longEdge: envInt('VIEW_PAGES_LONG_EDGE', 1024, { min: 256, max: 4096 }),
        textLongEdge: envInt('VIEW_PAGES_TEXT_LONG_EDGE', 1568, { min: 256, max: 4096 }),
        regionMaxScale: envInt('VIEW_PAGES_REGION_MAX_SCALE', 6, { min: 1, max: 12 }),
        maxPixels: envInt('VIEW_PAGES_MAX_PIXELS', 4_000_000, { min: 65_536 }),
        timeoutMs: envInt('VIEW_PAGES_TIMEOUT_MS', 30_000, { min: 0 }),
        maxFileBytes: envInt('VIEW_PAGES_MAX_FILE_BYTES', 52_428_800, { min: 0 }),
        imagesPerCall: envInt('FILE_IMAGES_MAX_PER_CALL', 20, { min: 0 }),
        renderWaitMs: envInt('VIEW_PAGES_RENDER_WAIT_MS', 30_000, { min: 0 }),
    };
}

/** Whether `n` is past `cap`, where 0 means no cap. */
export const overCap = (n: number, cap: number): boolean => cap > 0 && n > cap;

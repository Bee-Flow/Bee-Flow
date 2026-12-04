/** A drawn page kept in memory: something drawImage takes, its size in device pixels, and what frees it. */
export interface PageBitmap {
    source: CanvasImageSource;
    width: number;
    height: number;
    close(): void;
}

/** What a drawn page was drawn for: the same page at another width, turn or pixel density is another bitmap. */
export interface PageBitmapKey { page: number; cssWidth: number; rotation: number; dpr: number }

export interface PageBitmapCache {
    /** The bitmap drawn for exactly this key (and it becomes the most recently used), or null. */
    get(key: PageBitmapKey): PageBitmap | null;
    /** The sharpest bitmap of a page at this turn, at any width: shown scaled while the right one is drawn. */
    closest(page: number, rotation: number): PageBitmap | null;
    /** Keep a bitmap; the least recently used ones beyond the budget are closed and dropped. */
    put(key: PageBitmapKey, bitmap: PageBitmap): void;
    /** Close and drop everything (the document closed). */
    clear(): void;
    /** Pixels held now. */
    pixels(): number;
}

/**
 * Pixels one document keeps drawn: 48 megapixels, about 190 MB at 4 bytes a pixel. That holds some 35 A4 pages
 * in the panel beside the chat on a sharp screen (about 940 x 1330 device px each), or the whole of a typical
 * document; a wide viewer keeps fewer. Beyond it the page used longest ago is dropped and drawn again if it returns.
 */
const PAGE_CACHE_PIXELS = 48 * 1024 * 1024;

const keyOf = (k: PageBitmapKey) => `${k.page}|${k.rotation}|${k.cssWidth}|${k.dpr}`;
const pixelsOf = (b: PageBitmap) => b.width * b.height;

/** A canvas as a cache entry: closing it shrinks it to nothing, which frees its pixels at once. */
export function canvasBitmap(canvas: HTMLCanvasElement): PageBitmap {
    return {
        source: canvas,
        width: canvas.width,
        height: canvas.height,
        close() { canvas.width = 0; canvas.height = 0; },
    };
}

/** Least recently used page bitmaps, bounded by their total pixels. */
export function createPageBitmapCache(maxPixels: number = PAGE_CACHE_PIXELS): PageBitmapCache {
    // A Map keeps insertion order: the first entry is the least recently used.
    const entries = new Map<string, { key: PageBitmapKey; bitmap: PageBitmap }>();
    let total = 0;

    const remove = (id: string) => {
        const entry = entries.get(id);
        if (!entry) return;
        entries.delete(id);
        total -= pixelsOf(entry.bitmap);
        entry.bitmap.close();
    };

    return {
        get(key) {
            const id = keyOf(key);
            const entry = entries.get(id);
            if (!entry) return null;
            entries.delete(id);
            entries.set(id, entry);
            return entry.bitmap;
        },
        closest(page, rotation) {
            let best: PageBitmap | null = null;
            for (const { key, bitmap } of entries.values()) {
                if (key.page === page && key.rotation === rotation && (!best || bitmap.width > best.width)) best = bitmap;
            }
            return best;
        },
        put(key, bitmap) {
            const id = keyOf(key);
            remove(id);
            entries.set(id, { key, bitmap });
            total += pixelsOf(bitmap);
            // The newest stays even when it alone is over the budget: it is the page on screen.
            for (const oldest of entries.keys()) {
                if (total <= maxPixels || oldest === id) break;
                remove(oldest);
            }
        },
        clear() {
            for (const id of [...entries.keys()]) remove(id);
        },
        pixels: () => total,
    };
}

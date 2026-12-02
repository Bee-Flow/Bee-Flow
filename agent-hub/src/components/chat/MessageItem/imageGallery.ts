/**
 * The images of one answer as a gallery: how many tiles it shows, how big, and what each one is called and
 * downloaded as. Pure, so the rules can be tested without a DOM.
 *
 *   1 image     the image itself, as large as it reads well
 *   2–4 images  equal tiles in a grid (3 side by side, else 2 per row), each cropped to fill
 *   5 or more   one row of small equal thumbnails: the first few, and a "+N" tile that stands for the rest
 */
import { resolveUrl } from './messageItemHelpers';

export interface ImagesLeft { window?: string; limit?: number; left?: number }
export interface GeneratedImage {
    url?: string;
    data?: string;
    mimeType?: string;
    filename?: string;
    ref?: string;
    remaining?: ImagesLeft | null;
}

/** Tiles in the row of thumbnails, the "+N" tile included. */
const STRIP_TILES = 6;

type GalleryLayout =
    | { mode: 'single' }
    | { mode: 'grid'; columns: 2 | 3 }
    | { mode: 'strip'; shown: number; more: number };

export function galleryLayout(count: number): GalleryLayout {
    if (count <= 1) return { mode: 'single' };
    if (count <= 4) return { mode: 'grid', columns: count === 3 ? 3 : 2 };
    if (count <= STRIP_TILES) return { mode: 'strip', shown: count, more: 0 };
    const shown = STRIP_TILES - 1;
    return { mode: 'strip', shown, more: count - shown };
}

const IMAGE_EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

/** Where the picture is read from: its stored address, else the bytes the stream carried. */
function imageSrc(img: GeneratedImage): string | null {
    return resolveUrl(img.url) || (img.data ? `data:${img.mimeType};base64,${img.data}` : null);
}

/** The name a download gets: the image's own file name, else a numbered one with the right extension. */
export function imageDownloadName(img: GeneratedImage, index: number): string {
    return img.filename || `ai-image-${index + 1}.${IMAGE_EXTENSIONS[img.mimeType || ''] || 'png'}`;
}

/** The images that can be drawn, each with the place it had in the answer. */
export function drawableImages(images: GeneratedImage[]): Array<{ img: GeneratedImage; src: string; index: number }> {
    const out: Array<{ img: GeneratedImage; src: string; index: number }> = [];
    images.forEach((img, index) => {
        const src = img && imageSrc(img);
        if (src) out.push({ img, src, index });
    });
    return out;
}

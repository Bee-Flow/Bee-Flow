/**
 * An answer that generated an image and put it in an A2UI card (../a2ui) shows it once: in the card. The separate
 * preview under the answer leaves out every image whose address is a picture of a card that answer created or
 * changed (../a2ui/conversation.ts, pictureUrlsTouchedBy). Pure.
 */
import type { GeneratedImage } from './imageGallery';

/** One way of writing an address, so `https://host/api/x.png?a=1` and `/api/x.png` compare equal. */
function normalised(value: string): string {
    let text = value.trim().toLowerCase();
    if (text.startsWith('http://') || text.startsWith('https://')) {
        const path = text.indexOf('/', text.indexOf('//') + 2);
        text = path < 0 ? '/' : text.slice(path);
    }
    for (const mark of ['#', '?']) {
        const at = text.indexOf(mark);
        if (at >= 0) text = text.slice(0, at);
    }
    return text;
}

function lastSegment(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1);
}

/** Whether a card shows this image: the same address, or an address that ends in the image's file name. */
function shownIn(img: GeneratedImage, cardPaths: ReadonlySet<string>, cardFiles: ReadonlySet<string>): boolean {
    if (typeof img.url === 'string' && img.url.trim() !== '' && cardPaths.has(normalised(img.url))) return true;
    return typeof img.filename === 'string' && img.filename.trim() !== '' && cardFiles.has(img.filename.trim().toLowerCase());
}

export function withoutImagesInCards(images: GeneratedImage[], cardUrls: readonly string[]): GeneratedImage[] {
    if (cardUrls.length === 0 || images.length === 0) return images;
    const cardPaths = new Set(cardUrls.map(normalised).filter(p => p !== '' && p !== '/'));
    const cardFiles = new Set([...cardPaths].map(lastSegment).filter(Boolean));
    const kept = images.filter(img => !shownIn(img, cardPaths, cardFiles));
    return kept.length === images.length ? images : kept;
}

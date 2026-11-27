/**
 * A picture for an `image` field of a document template: the chosen file made
 * small enough to travel inside the document (a template's values hold at most
 * a few hundred KB; the server checks again: server/core/media/imageAssetRefs.mts
 * EMBED_LIMITS.value). JPEG, or WebP when the file may be transparent.
 */

const MAX_DIM = 900;
const MAX_BYTES = 120 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

export type PictureResult = { dataUrl: string } | { error: 'not_image' | 'too_large' };

/** The size in bytes of a data: URL's content. */
const bytesOf = (dataUrl: string): number => Math.floor(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);

function loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('unreadable image'));
        img.src = url;
    });
}

export async function pictureForField(file: File): Promise<PictureResult> {
    if (!TYPES.includes(file.type)) return { error: 'not_image' };
    const url = URL.createObjectURL(file);
    try {
        const img = await loadImage(url);
        const alpha = file.type !== 'image/jpeg';
        for (let dim = MAX_DIM; dim >= 300; dim = Math.floor(dim * 0.7)) {
            const scale = Math.min(1, dim / Math.max(img.naturalWidth, img.naturalHeight, 1));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) return { error: 'too_large' };
            if (!alpha) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL(alpha ? 'image/webp' : 'image/jpeg', 0.8);
            if (dataUrl.startsWith('data:image/') && bytesOf(dataUrl) <= MAX_BYTES) return { dataUrl };
        }
        return { error: 'too_large' };
    } catch {
        return { error: 'not_image' };
    } finally {
        URL.revokeObjectURL(url);
    }
}

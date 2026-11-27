/**
 * A picture made small enough for a page. A page embeds its pictures as
 * data: URLs (the PDF renderer fetches nothing), each under a byte cap. A
 * picture that is already small goes in unchanged; a larger one (a phone
 * photo, a generated image) is scaled down in the browser and re-encoded
 * until it fits, so the person never has to shrink it by hand. Only when even
 * the smallest step does not fit is it refused, with `image_too_large`.
 */

/** A decoded picture: its size and something the encoder can draw. */
export interface DecodedImage {
    width: number;
    height: number;
    source: CanvasImageSource;
    close?: () => void;
}

/** Decoding and encoding, injectable so the steps can be tested without a canvas. */
export interface ImageCodec {
    decode: (file: Blob) => Promise<DecodedImage>;
    encode: (image: DecodedImage, width: number, height: number, type: string, quality: number) => Promise<Blob | null>;
}

/** The steps tried in order: longest side in pixels and encoder quality. */
const STEPS: ReadonlyArray<{ side: number; quality: number }> = [
    { side: 1600, quality: 0.85 },
    { side: 1600, quality: 0.7 },
    { side: 1200, quality: 0.7 },
    { side: 900, quality: 0.6 },
    { side: 640, quality: 0.55 },
];

/** Formats a canvas cannot redraw without losing what they are (vector, animation). */
const KEEP_AS_IS = new Set(['image/svg+xml']);

function readAsDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('image_unreadable'));
        reader.readAsDataURL(blob);
    });
}

const browserCodec: ImageCodec = {
    decode: async (file) => {
        const bitmap = await createImageBitmap(file);
        return { width: bitmap.width, height: bitmap.height, source: bitmap, close: () => bitmap.close() };
    },
    encode: (image, width, height, type, quality) => new Promise((resolve) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) { resolve(null); return; }
        // JPEG has no transparency: a white sheet under the picture, as on paper.
        if (type === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, width, height); }
        ctx.drawImage(image.source, 0, 0, width, height);
        canvas.toBlob((blob) => resolve(blob), type, quality);
    }),
};

/** One step: WebP where the browser writes it, else JPEG. */
async function encodeStep(codec: ImageCodec, image: DecodedImage, side: number, quality: number): Promise<Blob | null> {
    const scale = Math.min(1, side / Math.max(image.width, image.height, 1));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const webp = await codec.encode(image, width, height, 'image/webp', quality);
    if (webp && webp.type === 'image/webp') return webp;
    return codec.encode(image, width, height, 'image/jpeg', quality);
}

/** The picture as a data: URL under `maxBytes`, scaled down when it has to be. */
export async function fitImage(file: File, maxBytes: number, codec: ImageCodec = browserCodec): Promise<{ src: string; alt: string }> {
    if (file.size <= maxBytes) return { src: await readAsDataUrl(file), alt: file.name };
    if (KEEP_AS_IS.has(file.type)) throw new Error('image_too_large');
    let image: DecodedImage;
    // A large picture this browser cannot redraw is still too large: the notice names the limit.
    try { image = await codec.decode(file); } catch { throw new Error('image_too_large'); }
    try {
        for (const { side, quality } of STEPS) {
            const blob = await encodeStep(codec, image, side, quality);
            if (blob && blob.size > 0 && blob.size <= maxBytes) return { src: await readAsDataUrl(blob), alt: file.name };
        }
    } finally {
        image.close?.();
    }
    throw new Error('image_too_large');
}

import sharp from 'sharp';
import { rasterFormat } from '../../utils/rasterFormat.mts';
import { ImageCropError, MAX_CROP_INPUT_BYTES } from './imageCrop.mts';

export type ReviewImage = { dataUrl: string; label: string };
export type ReviewQueue = ReviewImage[];
const MAX_PREVIEW_SIDE = 1280;

/** A bounded, correctly oriented preview for a model, with the whole frame visible. */
export async function imageReviewUrl(bytes: Buffer): Promise<string> {
    if (bytes.length > MAX_CROP_INPUT_BYTES || !rasterFormat(bytes)) {
        throw new ImageCropError('This image is unavailable for visual inspection.');
    }
    const preview = await sharp(bytes, { autoOrient: true, limitInputPixels: 25_000_000 })
        .resize({ width: MAX_PREVIEW_SIDE, height: MAX_PREVIEW_SIDE, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 85 })
        .toBuffer();
    return `data:image/jpeg;base64,${preview.toString('base64')}`;
}

export function appendImageReviews(messages: unknown[], queue: ReviewQueue | undefined): boolean {
    if (!queue?.length) return false;
    const content = queue.splice(0).flatMap(({ dataUrl, label }) => [
        { type: 'text', text: label },
        { type: 'image_url', image_url: { url: dataUrl } },
    ]);
    messages.push({ role: 'user', content });
    return true;
}

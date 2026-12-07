/**
 * The focal point of a picture: where its subject is (a face, a person, the
 * thing the photo is of), as x and y in percent of the upright picture. A card
 * that crops the picture to its frame centres the crop there instead of on the
 * middle, so heads and the subject stay in view.
 *
 *   focalPointOf(bytes)   {x, y} in percent, or null when the bytes are no picture (or a tiny one)
 *
 * Computed once, when Bee Flow stores the picture, with libvips' attention
 * strategy (sharp): skin tones, saturated colour and edges weigh most. The
 * picture is first scaled down, so the cost is a few milliseconds whatever
 * its size. The point travels with the stored picture's address
 * (shared/a2ui/imageFrame.mjs withImageFocus).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { fallback } = nodeRequire('../../utils/bestEffort') as { fallback: <T>(label: string, err: unknown, value: T) => T };

export interface FocalPoint {
    /** Percent from the left edge. */
    x: number;
    /** Percent from the top edge. */
    y: number;
}

/** Longest side the attention map is computed on. */
const SAMPLE = 256;
/** A picture smaller than this on a side is an icon or a pixel, never cropped around a subject. */
const MIN_SIDE = 32;
const MAX_PIXELS = 40_000_000;

type Sharp = {
    metadata(): Promise<{ autoOrient?: { width?: number; height?: number } }>;
    resize(width: number, height: number, options: { fit: 'cover'; position: 'attention' }): Sharp;
    toBuffer(options: { resolveWithObject: true }): Promise<{ info: { attentionX?: number; attentionY?: number } }>;
};

function openUpright(bytes: Buffer): Sharp {
    const sharp = nodeRequire('sharp') as (input: Buffer, options: { limitInputPixels: number; autoOrient: boolean }) => Sharp;
    return sharp(bytes, { limitInputPixels: MAX_PIXELS, autoOrient: true });
}

const clampPercent = (n: number): number => Math.round(Math.min(100, Math.max(0, n)) * 10) / 10;

/**
 * Where the subject of the picture is. The picture is scaled to SAMPLE on its
 * longest side and cropped to half its width with the attention strategy:
 * libvips reports the centre of attention it found (attentionX/Y, in the
 * scaled picture before the crop), on both axes.
 */
export async function focalPointOf(bytes: Buffer): Promise<FocalPoint | null> {
    if (!bytes.length) return null;
    try {
        const size = (await openUpright(bytes).metadata()).autoOrient;
        if (!size?.width || !size.height || Math.min(size.width, size.height) < MIN_SIDE) return null;
        const scale = Math.min(1, SAMPLE / Math.max(size.width, size.height));
        const height = Math.max(2, Math.round(size.height * scale));
        const width = Math.max(2, Math.round(size.width * (height / size.height)));
        const { info } = await openUpright(bytes)
            .resize(Math.max(1, Math.floor(width / 2)), height, { fit: 'cover', position: 'attention' })
            .toBuffer({ resolveWithObject: true });
        if (typeof info.attentionX !== 'number' || typeof info.attentionY !== 'number') return null;
        return { x: clampPercent(((info.attentionX + 0.5) / width) * 100), y: clampPercent(((info.attentionY + 0.5) / height) * 100) };
    } catch (err) {
        return fallback('core/media/focalPoint:attention', err, null);
    }
}

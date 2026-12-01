import { createRequire } from 'node:module';
import type { Readable } from 'node:stream';
import { rasterFormat } from '../../utils/rasterFormat.mts';

export const MAX_CROP_INPUT_BYTES = 20 * 1024 * 1024;
const MAX_PIXELS = 25_000_000;
const MAX_OUTPUT_SIDE = 2048;
const nodeRequire = createRequire(import.meta.url);

type Raster = {
    metadata(): Promise<{ pages?: number; autoOrient: { width: number; height: number } }>;
    extract(box: Box): Raster;
    resize(options: { width: number; height: number; fit: 'inside'; withoutEnlargement: boolean }): Raster;
    flatten(options: { background: string }): Raster;
    jpeg(options: { quality: number }): Raster;
    webp(options: { quality: number }): Raster;
    toBuffer(): Promise<Buffer>;
    toBuffer(options: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width: number; height: number } }>;
};

/** The frontend typecheck follows server test imports without installing server dependencies. */
export function openRaster(bytes: Buffer): Raster {
    const sharp = nodeRequire('sharp') as (input: Buffer, options: { limitInputPixels: number; autoOrient: boolean }) => Raster;
    return sharp(bytes, { limitInputPixels: MAX_PIXELS, autoOrient: true });
}

const ANCHORS = ['center', 'top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;

export const CROP_PROPERTIES = {
    aspect_ratio: { type: 'string', description: 'Final width:height proportions, e.g. 1:1 for square, 16:9 or 3:1 for a banner, or 9:16 for a tall image. Each side must be a whole number from 1 to 100.' },
    anchor: { type: 'string', enum: [...ANCHORS], description: 'Which part to keep when cropping to a ratio. Defaults to center.' },
    region: {
        type: 'object',
        description: 'Optional custom rectangle, in percentages of the original displayed image. For example {left:0,top:0,width:50,height:50} keeps the top-left quarter. If a ratio is also given, it is applied inside this rectangle.',
        properties: Object.fromEntries(['left', 'top', 'width', 'height'].map((key) => [key, { type: 'number', minimum: 0, maximum: 100 }])),
        required: ['left', 'top', 'width', 'height'],
    },
};

export class ImageCropError extends Error {}

type CropArgs = { aspect_ratio?: unknown; anchor?: unknown; region?: unknown };
type Box = { left: number; top: number; width: number; height: number };

function percent(value: unknown): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
        throw new ImageCropError('Crop percentages must be numbers from 0 to 100.');
    }
    return value;
}

function regionBox(width: number, height: number, region: unknown): Box {
    if (region === undefined) return { left: 0, top: 0, width, height };
    if (!region || typeof region !== 'object') throw new ImageCropError('Provide a crop region with left, top, width and height.');
    const input = region as Partial<Box>;
    const [left, top, w, h] = [input.left, input.top, input.width, input.height].map(percent);
    if (!w || !h || left + w > 100 || top + h > 100) {
        throw new ImageCropError('The crop region must have a positive size and fit within the image.');
    }
    const x = Math.min(width - 1, Math.floor(width * left / 100));
    const y = Math.min(height - 1, Math.floor(height * top / 100));
    return { left: x, top: y, width: Math.ceil(width * (left + w) / 100) - x, height: Math.ceil(height * (top + h) / 100) - y };
}

function ratioBox(box: Box, ratio: string, anchor: string): Box {
    const parts = ratio.split(':');
    if (parts.length !== 2 || parts.some((part) => !part.length || part.length > 3 || [...part].some((digit) => digit < '0' || digit > '9'))) {
        throw new ImageCropError('Enter an aspect ratio as width:height, such as 3:1.');
    }
    const [w, h] = parts.map(Number);
    if (w < 1 || h < 1 || w > 100 || h > 100) throw new ImageCropError('Aspect ratio terms must be between 1 and 100.');
    const scale = Math.floor(Math.min(box.width / w, box.height / h));
    if (scale === 0) throw new ImageCropError('The selected region is too small for that aspect ratio.');
    const width = w * scale;
    const height = h * scale;
    const dx = box.width - width;
    const dy = box.height - height;
    return {
        left: box.left + (anchor.includes('left') ? 0 : anchor.includes('right') ? dx : Math.floor(dx / 2)),
        top: box.top + (anchor.includes('top') ? 0 : anchor.includes('bottom') ? dy : Math.floor(dy / 2)),
        width,
        height,
    };
}

/** Read a bounded image stream and close it promptly when the limit is reached. */
export async function readCropSource({ stream, contentLength }: { stream: Readable; contentLength?: number }): Promise<Buffer> {
    if (contentLength && contentLength > MAX_CROP_INPUT_BYTES) {
        stream.destroy();
        throw new ImageCropError('This image is too large to crop (maximum 20 MB).');
    }
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of stream) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        length += bytes.length;
        if (length > MAX_CROP_INPUT_BYTES) throw new ImageCropError('This image is too large to crop (maximum 20 MB).');
        chunks.push(bytes);
    }
    return Buffer.concat(chunks, length);
}

export function inlineCropSource(dataUrl: string): Buffer {
    const comma = dataUrl.indexOf(',');
    if (!dataUrl.startsWith('data:image/') || comma < 0 || !dataUrl.slice(0, comma).endsWith(';base64')) {
        throw new ImageCropError('This attachment does not contain a readable image.');
    }
    if (dataUrl.length - comma - 1 > Math.ceil(MAX_CROP_INPUT_BYTES / 3) * 4) {
        throw new ImageCropError('This image is too large to crop (maximum 20 MB).');
    }
    return Buffer.from(dataUrl.slice(comma + 1), 'base64');
}

export async function cropImage(bytes: Buffer, { aspect_ratio, anchor = 'center', region }: CropArgs) {
    if (!aspect_ratio && region === undefined) throw new ImageCropError('Choose an aspect ratio or a crop region.');
    if (aspect_ratio !== undefined && typeof aspect_ratio !== 'string') throw new ImageCropError('Choose an aspect ratio from the tool options.');
    if (!ANCHORS.some((position) => position === anchor)) throw new ImageCropError('Choose a crop anchor from the tool options.');
    if (bytes.length > MAX_CROP_INPUT_BYTES) throw new ImageCropError('This image is too large to crop (maximum 20 MB).');

    if (!rasterFormat(bytes)) {
        throw new ImageCropError('This file is not a supported raster image.');
    }
    const input = openRaster(bytes);
    const meta = await input.metadata();
    if ((meta.pages ?? 1) > 1 || !meta.autoOrient.width || !meta.autoOrient.height) {
        throw new ImageCropError('Use a still image with readable dimensions.');
    }
    let box = regionBox(meta.autoOrient.width, meta.autoOrient.height, region);
    if (typeof aspect_ratio === 'string') box = ratioBox(box, aspect_ratio, String(anchor));

    const { data, info } = await input.extract(box)
        .resize({ width: MAX_OUTPUT_SIDE, height: MAX_OUTPUT_SIDE, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 90 })
        .toBuffer({ resolveWithObject: true });
    return { bytes: data, mimeType: 'image/webp', width: info.width, height: info.height };
}

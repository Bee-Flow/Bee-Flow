/**
 * Local edits of a picture, with no AI model: crop, grayscale, black_and_white, rotate, flip, resize, adjust
 * (brightness, contrast) and replace_color (one colour of a logo for another). Every operation of one call
 * applies in order on one working copy; the result keeps the source's format (a PNG stays a PNG, with its
 * transparency) and its pixels: nothing is scaled unless a resize asks for it.
 *
 * The work happens on raw RGBA pixels between operations, so their order is the order given (sharp would
 * otherwise apply its steps in its own fixed order). A refusal is an ImageEditError with a plain sentence.
 */
import { cropBox, encodedAs, ImageCropError, MIME_OF, rawRaster, stillImage, type CropArgs, type Raster } from './imageCrop.mts';
import type { RasterFormat } from '../../utils/rasterFormat.mts';

export const IMAGE_EDIT_OPERATIONS = ['crop', 'grayscale', 'black_and_white', 'rotate', 'flip', 'resize', 'adjust', 'replace_color'] as const;
const MAX_RESIZE_SIDE = 8000;

export class ImageEditError extends Error {}

type Op = Record<string, unknown> & { op: string };
type Raw = { data: Buffer; width: number; height: number };

const fromRaw = (raw: Raw): Raster => rawRaster(raw.data, raw.width, raw.height);

async function rawOf(pipeline: Raster): Promise<Raw> {
    const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
}

const clamp = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/** Each visible pixel's RGB through `map` (alpha untouched). */
function eachPixel(raw: Raw, map: (r: number, g: number, b: number) => [number, number, number] | null): Raw {
    const data = Buffer.from(raw.data);
    for (let at = 0; at < data.length; at += 4) {
        if (data[at + 3] === 0) continue;
        const next = map(data[at] as number, data[at + 1] as number, data[at + 2] as number);
        if (!next) continue;
        [data[at], data[at + 1], data[at + 2]] = next.map(clamp) as [number, number, number];
    }
    return { ...raw, data };
}

const luminance = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function numberIn(value: unknown, min: number, max: number, what: string, fallback?: number): number {
    if (value === undefined && fallback !== undefined) return fallback;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new ImageEditError(`${what} must be a number from ${min} to ${max}.`);
    return value;
}

function hexColour(value: unknown, what: string): [number, number, number] {
    const text = typeof value === 'string' ? value.trim() : '';
    const hex = text.startsWith('#') ? text.slice(1) : text;
    if (hex.length !== 6 || [...hex.toLowerCase()].some((c) => !'0123456789abcdef'.includes(c))) throw new ImageEditError(`${what} must be a colour as #rrggbb.`);
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

/** One colour (within `tolerance` %) becomes another; shading around it moves along, so edges stay smooth. */
function replaceColour(raw: Raw, op: Op): Raw {
    const from = hexColour(op.from, 'from');
    const to = hexColour(op.to, 'to');
    const reach = (numberIn(op.tolerance, 0, 100, 'tolerance', 30) / 100) * Math.sqrt(3) * 255;
    return eachPixel(raw, (r, g, b) => {
        const d = Math.hypot(r - from[0], g - from[1], b - from[2]);
        return d <= reach ? [to[0] + r - from[0], to[1] + g - from[1], to[2] + b - from[2]] : null;
    });
}

function adjust(raw: Raw, op: Op): Raw {
    const bright = 1 + numberIn(op.brightness, -100, 100, 'brightness', 0) / 100;
    const contrast = 1 + numberIn(op.contrast, -100, 100, 'contrast', 0) / 100;
    if (op.brightness === undefined && op.contrast === undefined) throw new ImageEditError('adjust needs brightness or contrast (-100 to 100).');
    const one = (v: number) => (v * bright - 128) * contrast + 128;
    return eachPixel(raw, (r, g, b) => [one(r), one(g), one(b)]);
}

function resizeTo(raw: Raw, op: Op): Raster {
    if (op.percent !== undefined) {
        const p = numberIn(op.percent, 1, 1000, 'percent');
        return fromRaw(raw).resize({ width: Math.max(1, Math.round(raw.width * p / 100)), height: Math.max(1, Math.round(raw.height * p / 100)), fit: 'inside' });
    }
    const width = op.width === undefined ? undefined : Math.round(numberIn(op.width, 1, MAX_RESIZE_SIDE, 'width'));
    const height = op.height === undefined ? undefined : Math.round(numberIn(op.height, 1, MAX_RESIZE_SIDE, 'height'));
    if (!width && !height) throw new ImageEditError('resize needs width, height (pixels) or percent.');
    return fromRaw(raw).resize({ ...(width ? { width } : {}), ...(height ? { height } : {}), fit: 'inside' });
}

type Step = (raw: Raw, op: Op) => Promise<Raw> | Raw;

const STEPS: Readonly<Record<(typeof IMAGE_EDIT_OPERATIONS)[number], Step>> = {
    crop: (raw, op) => rawOf(fromRaw(raw).extract(cropBox(raw.width, raw.height, op as CropArgs))),
    grayscale: (raw) => eachPixel(raw, (r, g, b) => {
        const y = luminance(r, g, b);
        return [y, y, y];
    }),
    black_and_white: (raw, op) => {
        const threshold = numberIn(op.threshold, 1, 254, 'threshold', 128);
        return eachPixel(raw, (r, g, b) => (luminance(r, g, b) >= threshold ? [255, 255, 255] : [0, 0, 0]));
    },
    rotate: (raw, op) => {
        if (![90, 180, 270, -90].includes(op.degrees as number)) throw new ImageEditError('rotate turns by 90, 180 or 270 degrees (clockwise).');
        return rawOf(fromRaw(raw).rotate(op.degrees as number));
    },
    flip: (raw, op) => {
        if (op.direction !== 'horizontal' && op.direction !== 'vertical') throw new ImageEditError('flip needs direction "horizontal" (mirror) or "vertical" (upside down).');
        return rawOf(op.direction === 'horizontal' ? fromRaw(raw).flop() : fromRaw(raw).flip());
    },
    resize: (raw, op) => rawOf(resizeTo(raw, op)),
    adjust,
    replace_color: replaceColour,
};

const isStep = (name: string): name is keyof typeof STEPS => Object.hasOwn(STEPS, name);

export interface ImageEditResult {
    bytes: Buffer;
    format: RasterFormat;
    mimeType: string;
    width: number;
    height: number;
    applied: Array<{ i: number; op: string; summary: string }>;
}

/** Apply the operations in order; the new bytes in the source's format, or an ImageEditError. */
export async function editImage(bytes: Buffer, ops: readonly Op[]): Promise<ImageEditResult> {
    let still: Awaited<ReturnType<typeof stillImage>>;
    try {
        still = await stillImage(bytes);
    } catch (err) {
        throw err instanceof ImageCropError ? new ImageEditError(err.message) : err;
    }
    let raw = await rawOf(still.input);
    const applied: ImageEditResult['applied'] = [];
    for (const [n, op] of ops.entries()) {
        if (!isStep(op.op)) {
            throw new ImageEditError(`Operation ${n + 1}: a picture changes with ${IMAGE_EDIT_OPERATIONS.join(', ')}; "${op.op}" is none of these.`);
        }
        try {
            raw = await STEPS[op.op](raw, op);
        } catch (err) {
            if (err instanceof ImageEditError || err instanceof ImageCropError) throw new ImageEditError(`Operation ${n + 1} (${op.op}): ${err.message}`);
            throw err;
        }
        applied.push({ i: n + 1, op: op.op, summary: `${op.op}: now ${raw.width}x${raw.height} px.` });
    }
    const out = still.hasAlpha ? fromRaw(raw) : fromRaw(raw).removeAlpha();
    const { data, info } = await encodedAs(out, still.format).toBuffer({ resolveWithObject: true });
    return { bytes: data, format: still.format, mimeType: MIME_OF[still.format], width: info.width, height: info.height, applied };
}

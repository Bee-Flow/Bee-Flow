/**
 * One picture made the size it can ever be printed at in a designed document, with as little loss as possible:
 *
 *   - never wider than `widthPx` (its printed width at the print resolution), never enlarged;
 *   - upright (EXIF orientation applied), in sRGB, with every other piece of metadata (camera, place) left out;
 *   - a PHOTO becomes JPEG at quality 90 (mozjpeg), which Chromium passes into the PDF as it is;
 *   - a GRAPHIC (transparency, or few colours: a logo, a drawing) stays lossless: PNG, lossless WebP, or a palette PNG
 *     when it truly has 256 colours or fewer, whichever is smallest;
 *   - the original bytes stay when nothing would be gained: upright, without metadata, no wider than needed, and
 *     either already in the format fitting gives its kind (a picture fitted before) or not larger than the result;
 *   - an SVG is left exactly as it is.
 *
 * Above `maxBytes` a photo steps down in quality (85, 80) and then in width; a graphic steps down in width and only at
 * the end becomes lossy WebP. sharp is loaded by name at call time, so the types name no package
 * (core/documents/sharpPipeline.mts follows the same rule).
 */

import { createRequire } from 'node:module';
import { embedProfileOf, pictureColours, GRAPHIC_MAX_COLOURS } from '../../media/imageAssetRefs.mts';
import { sizeText } from './limits.mts';

const nodeRequire = createRequire(import.meta.url);

interface Meta {
    width?: number; height?: number; format?: string; hasAlpha?: boolean; orientation?: number; space?: string;
    exif?: unknown; icc?: unknown; xmp?: unknown; iptc?: unknown; autoOrient?: { width: number; height: number };
}
interface RawOut { data: Buffer; info: { width: number; height: number; channels: number } }
export interface Pipe {
    metadata(): Promise<Meta>;
    resize(options: { width: number; withoutEnlargement: boolean }): Pipe;
    toColourspace(space: 'srgb'): Pipe;
    jpeg(options: { quality: number; mozjpeg: boolean }): Pipe;
    png(options: { compressionLevel: number; adaptiveFiltering?: boolean; palette?: boolean; colours?: number; dither?: number }): Pipe;
    webp(options: { lossless?: boolean; quality?: number; alphaQuality?: number; effort?: number }): Pipe;
    raw(): Pipe;
    toBuffer(): Promise<Buffer>;
    toBuffer(options: { resolveWithObject: true }): Promise<RawOut>;
}
export type Sharp = (input: Buffer, options?: { failOn?: 'none'; autoOrient?: boolean }) => Pipe;

export interface FitTarget {
    /** The most pixels across the picture needs (its printed width at the print resolution). */
    widthPx: number;
    /** Bytes the result may have (Infinity when unlimited). */
    maxBytes: number;
}
export interface FittedPicture {
    bytes: Buffer;
    mime: string;
    width: number;
    height: number;
    /** The original bytes, untouched. */
    kept: boolean;
    kind: 'photo' | 'graphic' | 'vector';
}
export type FitResult = FittedPicture | { error: string };

const SVG = 'image/svg+xml';
const KEPT_FORMATS: ReadonlyMap<string, string> = new Map([['png', 'image/png'], ['jpeg', 'image/jpeg'], ['webp', 'image/webp'], ['gif', 'image/gif']]);
const PHOTO_QUALITIES = [90, 85, 80];
const SMALLEST_WIDTH = 400;

/** sharp, loaded when a picture is first fitted. */
export function loadSharp(): Sharp {
    return nodeRequire('sharp') as Sharp;
}

interface Encoded { bytes: Buffer; mime: string; width: number; height: number }
/** The picture being fitted: sharp, its bytes and its own width (upright). */
interface Source { sharp: Sharp; input: Buffer; own: number }

const open = (sharp: Sharp, input: Buffer): Pipe => sharp(input, { failOn: 'none', autoOrient: true });

/** The picture `width` pixels wide (or as it is when that is not narrower), upright and in sRGB. */
function sized(src: Source, width: number): Pipe {
    const pipe = open(src.sharp, src.input);
    return (width < src.own ? pipe.resize({ width, withoutEnlargement: true }) : pipe).toColourspace('srgb');
}

async function measured(pipe: Pipe, mime: string): Promise<Encoded> {
    const bytes = await pipe.toBuffer();
    return { bytes, mime, width: 0, height: 0 };
}

/** Distinct colours of the whole picture at `width`, counted up to one past GRAPHIC_MAX_COLOURS. */
async function exactColours(src: Source, width: number): Promise<number> {
    const { data, info } = await sized(src, width).raw().toBuffer({ resolveWithObject: true });
    const seen = new Set<number>();
    const step = info.channels;
    for (let i = 0; i + step <= data.length && seen.size <= GRAPHIC_MAX_COLOURS; i += step) {
        let key = 0;
        for (let c = 0; c < step; c += 1) key = key * 256 + data[i + c];
        seen.add(key);
    }
    return seen.size;
}

/** The smallest lossless encoding of a graphic at `width`. */
async function losslessGraphic(src: Source, width: number): Promise<Encoded> {
    const tries = [
        measured(sized(src, width).png({ compressionLevel: 9, adaptiveFiltering: true }), 'image/png'),
        measured(sized(src, width).webp({ lossless: true, effort: 6 }), 'image/webp'),
    ];
    if (await exactColours(src, width) <= GRAPHIC_MAX_COLOURS) {
        tries.push(measured(sized(src, width).png({ compressionLevel: 9, palette: true, colours: 256, dither: 0 }), 'image/png'));
    }
    const all = await Promise.all(tries);
    return all.reduce((best, e) => (e.bytes.length < best.bytes.length ? e : best));
}

/** A photo at `width`: JPEG, or (with transparency) lossy WebP that keeps the transparency exact. */
function photo(src: Source, width: number, alpha: boolean, quality: number): Promise<Encoded> {
    const pipe = sized(src, width);
    return alpha
        ? measured(pipe.webp({ quality, alphaQuality: 100, effort: 6 }), 'image/webp')
        : measured(pipe.jpeg({ quality, mozjpeg: true }), 'image/jpeg');
}

/** The widths to try, from the target down to SMALLEST_WIDTH in steps of 15%. */
function widths(first: number): number[] {
    const out = [first];
    for (let w = Math.floor(first * 0.85); w >= SMALLEST_WIDTH; w = Math.floor(w * 0.85)) out.push(w);
    return out;
}

/** The encodings to try in order: a graphic lossless and narrower, then lossy; a photo in lower quality, then narrower. */
function stepsFor(src: Source, kind: 'photo' | 'graphic', width: number, alpha: boolean): Array<() => Promise<Encoded>> {
    if (kind === 'graphic') {
        return [...widths(width).map((w) => () => losslessGraphic(src, w)), ...widths(width).map((w) => () => photo(src, w, true, 90))];
    }
    return [...PHOTO_QUALITIES.map((q) => () => photo(src, width, alpha, q)), ...widths(width).slice(1).map((w) => () => photo(src, w, alpha, 80))];
}

/** The first encoding within `maxBytes`, trying smaller steps; the last one tried when none fits. */
async function withinBytes(steps: Array<() => Promise<Encoded>>, maxBytes: number): Promise<{ fits: boolean; out: Encoded }> {
    let out: Encoded | null = null;
    for (const step of steps) {
        out = await step();
        if (out.bytes.length <= maxBytes) return { fits: true, out };
    }
    return { fits: false, out: out as Encoded };
}

/** Whether the original bytes may stay as they are: a format kept as is, upright, sRGB, no metadata, not too wide. */
function keepable(meta: Meta, input: Buffer, width: number, own: number, maxBytes: number): string | null {
    const mime = KEPT_FORMATS.get(meta.format || '');
    if (!mime || width < own || input.length > maxBytes) return null;
    if ((meta.orientation ?? 1) !== 1 || (meta.space && meta.space !== 'srgb' && meta.space !== 'b-w')) return null;
    return meta.exif || meta.icc || meta.xmp || meta.iptc ? null : mime;
}

/** The format fitting gives a picture of this kind: JPEG for a photo, WebP for one with transparency, lossless for a graphic. */
function settledMime(kind: 'photo' | 'graphic', alpha: boolean, mime: string): string | null {
    if (kind === 'graphic') return mime === 'image/jpeg' ? null : mime;
    return alpha ? 'image/webp' : 'image/jpeg';
}

/** The upright size of a picture from its metadata. */
const uprightSize = (meta: Meta): { width: number; height: number } => ({
    width: meta.autoOrient?.width ?? meta.width ?? 0,
    height: meta.autoOrient?.height ?? meta.height ?? 0,
});

async function fitRaster(sharp: Sharp, input: Buffer, target: FitTarget): Promise<FitResult> {
    const meta = await open(sharp, input).metadata();
    const { width: own, height: ownHeight } = uprightSize(meta);
    if (!own || !ownHeight) return { error: 'This picture cannot be read.' };
    const src: Source = { sharp, input, own };
    const width = Math.max(1, Math.min(own, Math.round(target.widthPx)));
    const alpha = meta.hasAlpha === true;
    const kind = embedProfileOf({ hasAlpha: alpha, colours: await pictureColours(input), bytes: input.length, width: own, height: ownHeight }) === 'graphic' ? 'graphic' : 'photo';
    const keptMime = keepable(meta, input, width, own, target.maxBytes);
    const original: FittedPicture | null = keptMime ? { bytes: input, mime: keptMime, width: own, height: ownHeight, kept: true, kind } : null;
    // Already what fitting makes of it (a picture fitted before, carried in a package or a copied template): it keeps
    // its bytes, since encoding it again only loses quality or changes nothing.
    if (original && keptMime === settledMime(kind, alpha, original.mime)) return original;
    const { fits, out } = await withinBytes(stepsFor(src, kind, width, alpha), target.maxBytes);
    if (original && input.length <= out.bytes.length) return original;
    if (!fits) return { error: `This picture is still ${sizeText(out.bytes.length)} after it was made smaller; one picture may be ${sizeText(target.maxBytes)}.` };
    const info = uprightSize(await open(sharp, out.bytes).metadata());
    return { ...out, width: info.width || width, height: info.height, kept: false, kind };
}

/** The picture fitted for print, or why it cannot be used. Never throws for a picture that cannot be read. */
export async function fitPicture(input: Buffer, mime: string, target: FitTarget, sharp: Sharp = loadSharp()): Promise<FitResult> {
    if (mime === SVG) {
        return input.length <= target.maxBytes
            ? { bytes: input, mime, width: 0, height: 0, kept: true, kind: 'vector' }
            : { error: `This drawing is ${sizeText(input.length)}; one picture may be ${sizeText(target.maxBytes)}.` };
    }
    try {
        return await fitRaster(sharp, input, target);
    } catch {
        return { error: 'This picture cannot be read: it is not a working PNG, JPEG, WebP or GIF image.' };
    }
}

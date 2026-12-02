/**
 * The pictures an office_edit puts into a file. Every `image` field of the operations names an
 * image of this chat ("asset:img_…", an attached picture's name, or nothing for the only one);
 * it is resolved with the asking person's own access (core/media/chatImageSource.mts) and
 * prepared here, so the engine gets plain data and never a ref, a user or storage:
 *
 *   - re-encoded with sharp: turned upright, metadata stripped, at most OFFICE_IMAGE_MAX_LONG_EDGE
 *     pixels on the long edge; PNG when the picture has transparency, else JPEG at quality 82 (never
 *     WebP: older Office versions cannot open it); smaller again until it is at most
 *     OFFICE_IMAGE_MAX_BYTES;
 *   - a small pixel sample for the contrast check;
 *   - at most OFFICE_EDIT_MAX_IMAGES distinct pictures per edit.
 *
 * Refusals are { error } with a sentence naming the operation.
 */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { exceeds, officeFormatLimits, type OfficeFormatLimits } from '../core/documents/ooxml/limits.mts';
import type { ImageData } from '../core/documents/ooxml/pptx/media.mts';
import { resolveChatImage, type ChatImage, type ImageCaller } from '../core/media/chatImageSource.mts';
import { ImageCropError } from '../core/media/imageCrop.mts';

const nodeRequire = createRequire(import.meta.url);

/** Pixels on the long edge of the contrast sample. */
const SAMPLE_EDGE = 48;

export interface OfficeImageDeps {
    resolve(ref: unknown, caller: ImageCaller & { userId: string }): Promise<ChatImage>;
    prepare(image: ChatImage, caps: OfficeFormatLimits): Promise<ImageData>;
    limits(): OfficeFormatLimits;
}

type Sharp = typeof import('sharp').default;
const sharpOf = (): Sharp => nodeRequire('sharp') as Sharp;

async function encode(bytes: Buffer, edge: number, alpha: boolean, quality: number): Promise<{ data: Buffer; width: number; height: number }> {
    const pipeline = sharpOf()(bytes, { failOn: 'error' }).rotate();
    const sized = edge > 0 ? pipeline.resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true }) : pipeline;
    const out = alpha ? sized.png({ compressionLevel: 9 }) : sized.flatten({ background: '#FFFFFF' }).jpeg({ quality, mozjpeg: true });
    const { data, info } = await out.toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
}

async function sampleOf(bytes: Buffer): Promise<ImageData['sample']> {
    const { data, info } = await sharpOf()(bytes).resize({ width: SAMPLE_EDGE, height: SAMPLE_EDGE, fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { width: info.width, height: info.height, rgba: new Uint8Array(data) };
}

/** Re-encode a chat image for a file: PNG with transparency, else JPEG q82; within the caps. */
export async function prepareOfficeImage(image: ChatImage, caps: OfficeFormatLimits): Promise<ImageData> {
    const meta = await sharpOf()(image.bytes).metadata();
    const alpha = Boolean(meta.hasAlpha);
    let edge = caps.imageMaxLongEdge;
    let quality = 82;
    let encoded = await encode(image.bytes, edge, alpha, quality);
    for (let round = 0; round < 6 && exceeds(encoded.data.length, caps.imageMaxBytes); round += 1) {
        if (!alpha && quality > 62) quality -= 10;
        else edge = Math.max(320, Math.round(Math.max(encoded.width, encoded.height) * 0.75));
        encoded = await encode(image.bytes, edge, alpha, quality);
    }
    if (exceeds(encoded.data.length, caps.imageMaxBytes)) throw new Error('too large');
    const dot = image.filename.lastIndexOf('.');
    const base = (dot > 0 ? image.filename.slice(0, dot) : image.filename) || 'picture';
    return {
        bytes: encoded.data, contentType: alpha ? 'image/png' : 'image/jpeg', widthPx: encoded.width, heightPx: encoded.height,
        sha256: createHash('sha256').update(encoded.data).digest('hex'), name: `${base}.${alpha ? 'png' : 'jpeg'}`, sample: await sampleOf(encoded.data),
    };
}

export function defaultOfficeImageDeps(): OfficeImageDeps {
    return {
        resolve: (ref, caller) => resolveChatImage(ref, caller, undefined, { missing: 'Name the picture: an image ref from this chat (asset:img_…) or the name of an attached picture.' }),
        prepare: prepareOfficeImage,
        limits: officeFormatLimits,
    };
}

const errorText = (err: unknown): string => (err instanceof ImageCropError ? err.message : '');

/**
 * The operations with every `image` field replaced by its prepared picture (each distinct ref
 * resolved once), or a refusal.
 */
export async function withResolvedImages(
    ops: Array<Record<string, unknown> & { op: string }>, caller: ImageCaller & { userId: string }, deps: OfficeImageDeps,
): Promise<{ ops: Array<Record<string, unknown> & { op: string }> } | { error: string }> {
    const asking = ops.map((op, n) => ({ op, n })).filter(({ op }) => Object.hasOwn(op, 'image'));
    if (!asking.length) return { ops };
    const caps = deps.limits();
    const keys = new Set(asking.map(({ op }) => (typeof op.image === 'string' ? op.image.trim() : '')));
    if (exceeds(keys.size, caps.maxImages)) return { error: `One edit can put at most ${caps.maxImages} pictures into a file; this one has ${keys.size}. Split it into smaller edits.` };
    const prepared = new Map<string, ImageData>();
    for (const key of keys) {
        const n = (asking.find(({ op }) => (typeof op.image === 'string' ? op.image.trim() : '') === key) as { n: number }).n + 1;
        try {
            prepared.set(key, await deps.prepare(await deps.resolve(key || undefined, caller), caps));
        } catch (err) {
            const said = errorText(err);
            return { error: `Operation ${n}: ${said || 'this picture could not be read or made small enough for the file.'}` };
        }
    }
    return { ops: ops.map((op) => (Object.hasOwn(op, 'image') ? { ...op, image: prepared.get(typeof op.image === 'string' ? op.image.trim() : '') } : op)) };
}

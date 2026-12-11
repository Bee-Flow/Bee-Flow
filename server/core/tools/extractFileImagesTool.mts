/**
 * extract_file_images: the pictures inside a PDF, Word, Excel or PowerPoint file of this
 * conversation, kept as the owner's image assets (origin "extracted", stores/imageAssets.mts) so
 * the AI can put a logo into a new document or file by its ref.
 *
 *   extract_file_images { file?, pages?, minPx?, includePhotos? }
 *     → { images: [{ ref: "asset:img_…", page, box, shownMm, widthPx, heightPx, kind: "raster", likely, hasAlpha }],
 *         skipped: [{ page, box, reason }], note? }
 *
 * PDF: the raster pictures pdf.js decodes (core/documents/pagePictures/pdfPictures.mts), PNG.
 * Office: the pictures in word/media, ppt/media and xl/media (pagePictures/officeMedia.mts,
 * an ooxml worker job), re-encoded without their metadata. Logos drawn as vector shapes in a
 * PDF are not taken out; the note says so.
 *
 * Never taken out: what looks like a signature (core/media/imageKind.mts), listed under skipped.
 * Photos are skipped unless includePhotos is true (they may show a person). The model never sees
 * these pixels here; it gets refs. Only files under the caller's own prefix are read, and the
 * pictures are stored under that same prefix. An incognito chat stores nothing, so it is refused.
 */
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { pagePictureLimits } from '../documents/pagePictures/limits.mts';
import { defaultPictureFileDeps, pictureFileFor, type PictureFileContext, type PictureFileDeps } from '../documents/pagePictures/fileSource.mts';
import { OfficeFileUnavailable, readOwnFile } from '../documents/officeFileVersions.mts';
import { isOfficeFileError } from '../documents/ooxml/errors.mts';
import { parsePageRange } from '../documents/pageMarks.mts';
import type { Box } from '../documents/pagePictures/textBoxes.mts';

const nodeRequire = createRequire(import.meta.url);

export const EXTRACT_FILE_IMAGES = 'extract_file_images';

export const EXTRACT_FILE_IMAGES_DESCRIPTION = 'Take the pictures (logos, artwork) out of a PDF, Word, Excel or PowerPoint file of this conversation and keep '
    + 'them as image refs (asset:img_…) to put into a new document or file (office_edit image, <img src="asset:img_…" style="width:<shownMm>mm"> in a designed document, which keeps the picture and fits it for print). Use it when a '
    + 'document is rebuilt or restyled and its logo must stay. Signatures are never taken out; photos only with includePhotos:true after '
    + 'the person asked for them. pages limits a PDF to pages such as "1-2".';

export function extractFileImagesTool() {
    return {
        type: 'function',
        function: {
            name: EXTRACT_FILE_IMAGES,
            description: EXTRACT_FILE_IMAGES_DESCRIPTION,
            parameters: {
                type: 'object',
                properties: {
                    file: { type: 'object', description: 'Which file: { name, version? } as listed; leave out when there is one.', properties: { name: { type: 'string' }, version: { type: 'integer', minimum: 1 } } },
                    pages: { type: 'string', description: 'PDF only: pages such as "1-2".' },
                    minPx: { type: 'integer', minimum: 1, description: 'Leave out pictures smaller than this on both sides (default 32).' },
                    includePhotos: { type: 'boolean', description: 'Also photos; only when the person asked for them.' },
                },
            },
        },
    };
}

export interface ExtractContext extends PictureFileContext {
    incognito?: boolean;
    orgId?: string | null;
}

interface Found { page: number | null; box: Box | null; shownMm?: { w: number; h: number }; widthPx: number; heightPx: number; likely: string; hasAlpha: boolean; mimeType: string; bytes: Buffer }
interface Skipped { page: number | null; box: Box | null; reason: string }

export interface ExtractDeps extends PictureFileDeps {
    maxFileBytes: number;
    perCall: number;
    pdfPictures(bytes: Buffer, args: { pages: number[] | null; minPx: number; maxImages: number }): Promise<{ images: Found[]; skipped: Skipped[] }>;
    officePictures(bytes: Buffer, args: { minPx: number }): Promise<{ images: Found[]; skipped: Skipped[] }>;
    /** Store one picture under the owner's prefix as an asset; its ref. */
    store(bytes: Buffer, mimeType: string, filename: string, owner: { userId: string; orgId: string | null; conversationId: string | null }): Promise<string | null>;
}

const REASONS: Readonly<Record<string, string>> = Object.freeze({
    signature: 'looks like a signature: never taken out (a new document gets an empty signature line)',
    photo: 'a photo, which may show a person: taken out only with includePhotos after the person asked',
    vector_format: 'an EMF or WMF drawing: cannot be taken out here',
    unsupported: 'a picture format that cannot be taken out here',
    unreadable: 'could not be read',
    too_large: 'too large to take out',
    limit: 'more pictures than one call keeps: ask with pages',
});
const QUIET = new Set(['too_small', 'stencil']);

const frac = (b: Box | null) => (b ? { x: round(b[0]), y: round(b[1]), w: round(b[2] - b[0]), h: round(b[3] - b[1]) } : null);
const round = (n: number): number => Math.round(n * 1000) / 1000;

function pagesArg(raw: unknown): { pages: number[] | null } | { error: string } {
    if (raw === undefined || raw === null || raw === '') return { pages: null };
    const r = parsePageRange(raw);
    if (!r) return { error: 'Name the pages such as pages:"1-2".' };
    const to = Math.min(r.to, r.from + 199);
    return { pages: Array.from({ length: to - r.from + 1 }, (_, i) => r.from + i) };
}

/** Which pictures are kept: photos only when asked, at most `perCall`; the rest are skipped with a reason. */
function choose(images: Found[], includePhotos: boolean, perCall: number): { keep: Found[]; skipped: Skipped[] } {
    const keep: Found[] = [];
    const skipped: Skipped[] = [];
    for (const image of images) {
        if (image.likely === 'photo' && !includePhotos) skipped.push({ page: image.page, box: image.box, reason: 'photo' });
        else if (perCall > 0 && keep.length >= perCall) skipped.push({ page: image.page, box: image.box, reason: 'limit' });
        else keep.push(image);
    }
    return { keep, skipped };
}

const stemOf = (name: string): string => {
    const dot = name.lastIndexOf('.');
    return (dot > 0 ? name.slice(0, dot) : name).slice(0, 40) || 'file';
};

type Owner = { userId: string; orgId: string | null; conversationId: string | null };

/** Store the kept pictures; null when storage refused one. */
async function storeAll(keep: Found[], stem: string, owner: Owner, deps: ExtractDeps): Promise<Array<Record<string, unknown>> | null> {
    const images = [];
    for (const [i, image] of keep.entries()) {
        const ext = image.mimeType === 'image/jpeg' ? 'jpg' : 'png';
        const ref = await deps.store(image.bytes, image.mimeType, `${stem}-${image.page ? `p${image.page}-` : ''}${i + 1}.${ext}`, owner);
        if (!ref) return null;
        images.push({ ref, page: image.page, box: frac(image.box), ...(image.shownMm ? { shownMm: image.shownMm } : {}), widthPx: image.widthPx, heightPx: image.heightPx, kind: 'raster', likely: image.likely, hasAlpha: image.hasAlpha });
    }
    return images;
}

function answer(images: Array<Record<string, unknown>>, skipped: Skipped[], isPdf: boolean): Record<string, unknown> {
    const quiet = skipped.filter((s) => QUIET.has(s.reason)).length;
    const out: Record<string, unknown> = {
        images,
        skipped: skipped.filter((s) => !QUIET.has(s.reason)).map((s) => ({ page: s.page, box: frac(s.box), reason: REASONS[s.reason] ?? s.reason })),
    };
    const notes = [];
    if (images.some((i) => i.shownMm)) notes.push('shownMm is the size the page shows each picture at: give a rebuilt logo that width (width: <w>mm) so it is not smaller than in the original.');
    if (quiet) notes.push(`${quiet} small or one-colour shapes were left out.`);
    if (isPdf) notes.push('Logos drawn as vector shapes are not taken out; view_file_pages shows them.');
    if (notes.length) out.note = notes.join(' ');
    return out;
}

/** A failure the model may read as it is, or the general sentence. */
function failure(err: unknown): Record<string, unknown> {
    if (err instanceof OfficeFileUnavailable || isOfficeFileError(err) || (err instanceof Error && err.name === 'PagePicturesError')) return { error: (err as Error).message };
    (nodeRequire('../../utils/bestEffort') as { bestEffort: (l: string, e: unknown) => void }).bestEffort('tools/extractFileImages', err);
    return { error: 'The pictures of this file could not be taken out.' };
}

/** extract_file_images. Never throws. */
export async function executeExtractFileImages(raw: unknown, ctx: ExtractContext, deps: ExtractDeps = defaultExtractDeps()): Promise<Record<string, unknown>> {
    const userId = ctx.userId;
    if (!userId) return { error: 'Sign in to take pictures out of a file.' };
    if (ctx.incognito) return { error: 'An incognito chat keeps nothing, so pictures cannot be taken out and kept here.' };
    const args = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const pagesOrError = pagesArg(args.pages);
    if ('error' in pagesOrError) return pagesOrError;
    const minPx = Math.max(1, Math.floor(Number(args.minPx) || 32));
    const found = pictureFileFor(args.file, ctx);
    if ('error' in found) return found;
    try {
        const bytes = await readOwnFile(found.file.storageKey, userId, deps.storage, deps.maxFileBytes);
        const isPdf = found.file.kind === 'pdf';
        const got = isPdf
            ? await deps.pdfPictures(bytes, { pages: pagesOrError.pages, minPx, maxImages: deps.perCall > 0 ? deps.perCall * 2 : 0 })
            : await deps.officePictures(bytes, { minPx });
        const { keep, skipped } = choose(got.images, args.includePhotos === true, deps.perCall);
        const owner = { userId, orgId: ctx.orgId ?? null, conversationId: ctx.conversationId ?? null };
        const images = await storeAll(keep, stemOf(found.file.name), owner, deps);
        if (!images) return { error: 'File storage is not available right now, so the pictures cannot be kept.' };
        return answer(images, [...got.skipped, ...skipped], isPdf);
    } catch (err) {
        return failure(err);
    }
}

/** Store under users/<owner>/images/ and register as an "extracted" asset of the owner. */
async function storeExtracted(bytes: Buffer, mimeType: string, filename: string, owner: Owner): Promise<string | null> {
    const storage = nodeRequire('../../stores/storageStore') as { isAvailable(): boolean; buildKey(u: string, c: string, f: string): string; uploadFile(k: string, b: Buffer, t: string): Promise<unknown>; uploadSealedFile(k: string, b: Buffer, t: string, s: { type: 'ud'; id: string }): Promise<unknown> };
    if (!storage.isAvailable()) return null;
    const safe = filename.split('/').join('-').split('\\').join('-');
    const key = storage.buildKey(owner.userId, 'images', `${randomBytes(8).toString('hex')}--${safe}`);
    await storage.uploadSealedFile(key, bytes, mimeType, { type: 'ud', id: owner.userId });
    const assets = (nodeRequire('../../stores/imageAssets.mts') as typeof import('../../stores/imageAssets.mts')).imageAssetStore();
    const asset = await assets.register({ userId: owner.userId, organizationId: owner.orgId, conversationId: owner.conversationId, origin: 'extracted', storageKey: key, mimeType });
    return asset ? asset.ref : null;
}

const asBuffer = (b: unknown): Buffer => (Buffer.isBuffer(b) ? b : Buffer.from(b as Uint8Array));

export function defaultExtractDeps(): ExtractDeps {
    const limits = pagePictureLimits();
    return {
        ...defaultPictureFileDeps(),
        maxFileBytes: limits.maxFileBytes,
        perCall: limits.imagesPerCall,
        async pdfPictures(bytes, args) {
            const { runPagePicturesJob } = await import('../documents/pagePictures/job.mts');
            const r = await runPagePicturesJob('pages.images', bytes, args) as { images: Array<Omit<Found, 'mimeType' | 'bytes'> & { png: Uint8Array }>; skipped: Skipped[] };
            return { images: r.images.map(({ png, ...rest }) => ({ ...rest, mimeType: 'image/png', bytes: asBuffer(png) })), skipped: r.skipped };
        },
        async officePictures(bytes, args) {
            const { runOoxmlJob } = await import('../documents/ooxml/worker.mts');
            const { result } = await runOoxmlJob({ handler: 'media.pictures', buffer: bytes, args });
            const r = result as { images: Array<Found & { bytes: Uint8Array }>; skipped: Skipped[] };
            return { images: r.images.map((i) => ({ ...i, bytes: asBuffer(i.bytes) })), skipped: r.skipped };
        },
        store: storeExtracted,
    };
}

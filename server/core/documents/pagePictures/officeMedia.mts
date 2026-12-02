/**
 * The pictures stored in a Word, Excel or PowerPoint package (word/media, xl/media, ppt/media),
 * for extract_file_images. An ooxml worker job ('media.pictures', ../ooxml/worker.mts): the
 * package is opened under the package caps, nothing is written back.
 *
 *   run(pkg, { minPx? }) → { result: { images: [{ part, page, box, ref, widthPx, heightPx, likely,
 *                                                  hasAlpha, mimeType, bytes }],
 *                                       skipped: [{ part, page, box, reason }] } }
 *
 * A presentation says where each picture sits (the first slide that shows it: slide number,
 * box as page fractions, shape ref "s2/7"), and the text of the shapes around it is read for a
 * signature label. Every picture is re-encoded (PNG, or JPEG for a JPEG photo), which drops its
 * metadata (camera, place, author). Left out with a reason: EMF/WMF and other vector or unknown
 * formats ("vector_format", "unsupported"), what looks like a signature ("signature"), pictures
 * smaller than minPx ("too_small"), and pictures that cannot be decoded ("unreadable").
 */
import { createRequire } from 'node:module';
import { classifyPixels, looksLikeSignature, nearSignatureLabel, type ImageLikely } from '../../media/imageKind.mts';
import type { OoxmlPackage } from '../ooxml/package.mts';
import type { Box } from './textBoxes.mts';

const nodeRequire = createRequire(import.meta.url);

const MEDIA_FOLDERS = ['word/media/', 'ppt/media/', 'xl/media/'];
const RASTER = new Set(['png', 'jpg', 'jpeg', 'gif', 'bmp', 'tif', 'tiff', 'webp']);
const VECTOR = new Set(['emf', 'wmf', 'emz', 'wmz', 'svg']);
const MAX_DECODE_PIXELS = 40_000_000;
/** Long edge the pixels are judged at (logo, photo, signature). */
const JUDGE_EDGE = 800;

export interface OfficePicture {
    part: string; page: number | null; box: Box | null; ref: string | null;
    widthPx: number; heightPx: number; likely: ImageLikely; hasAlpha: boolean; mimeType: string; bytes: Buffer;
}
export interface OfficeSkipped { part: string; page: number | null; box: Box | null; reason: string }

interface Placed { page: number; box: Box | null; ref: string; near: string[] }

const ext = (part: string): string => part.slice(part.lastIndexOf('.') + 1).toLowerCase();
const inMedia = (part: string): boolean => MEDIA_FOLDERS.some((f) => part.toLowerCase().startsWith(f));

/** Where each media part of a presentation is first shown, with the texts of the shapes near it. */
async function placementsOfDeck(pkg: OoxmlPackage): Promise<Map<string, Placed>> {
    const out = new Map<string, Placed>();
    if (pkg.format.family !== 'presentation') return out;
    const { readDeck } = await import('../ooxml/pptx/deck.mts');
    for (const slide of readDeck(pkg).slides) {
        for (const shape of slide.shapes) {
            const media = shape.picture?.media;
            if (!media || out.has(media.toLowerCase())) continue;
            const f = shape.bbox ?? shape.box;
            const box: Box | null = f ? [f[0], f[1], f[0] + f[2], f[1] + f[3]] : null;
            const near = slide.shapes.filter((s) => s !== shape && s.text && isNear(s.bbox ?? s.box, f)).map((s) => s.text);
            out.set(media.toLowerCase(), { page: slide.number, box, ref: shape.ref, near });
        }
    }
    return out;
}

function isNear(a: readonly number[] | undefined, b: readonly number[] | undefined): boolean {
    if (!a || !b) return false;
    const [ax, ay, aw, ah] = a as [number, number, number, number];
    const [bx, by, bw, bh] = b as [number, number, number, number];
    const dy = Math.max(1.5 * bh, 0.05);
    const dx = Math.max(0.5 * bw, 0.05);
    return ax < bx + bw + dx && ax + aw > bx - dx && ay < by + bh + dy && ay + ah > by - dy;
}

type Sharp = typeof import('sharp').default;

async function judge(sharp: Sharp, bytes: Buffer) {
    const { data, info } = await sharp(bytes, { limitInputPixels: MAX_DECODE_PIXELS })
        .resize({ width: JUDGE_EDGE, height: JUDGE_EDGE, fit: 'inside', withoutEnlargement: true })
        .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return classifyPixels(data, info.width, info.height);
}

async function reencode(sharp: Sharp, bytes: Buffer, jpeg: boolean, hasAlpha: boolean): Promise<{ bytes: Buffer; mimeType: string }> {
    const img = sharp(bytes, { limitInputPixels: MAX_DECODE_PIXELS }).rotate();
    if (jpeg && !hasAlpha) return { bytes: await img.jpeg({ quality: 90 }).toBuffer(), mimeType: 'image/jpeg' };
    return { bytes: await img.png().toBuffer(), mimeType: 'image/png' };
}

type Taken = { picture: OfficePicture } | { reason: string };

/** Why a part is not a picture that can be taken out, or null when it is one. */
function formatReason(part: string): string | null {
    const kind = ext(part);
    if (VECTOR.has(kind)) return 'vector_format';
    return RASTER.has(kind) ? null : 'unsupported';
}

async function decodeOne(source: Buffer, part: string, placed: Placed | undefined, minPx: number, sharp: Sharp): Promise<Taken> {
    const meta = await sharp(source, { limitInputPixels: MAX_DECODE_PIXELS }).metadata();
    const widthPx = meta.width ?? 0;
    const heightPx = meta.height ?? 0;
    if (widthPx < minPx && heightPx < minPx) return { reason: 'too_small' };
    const facts = await judge(sharp, source);
    if (looksLikeSignature(facts, nearSignatureLabel(placed?.near ?? []))) return { reason: 'signature' };
    const kind = ext(part);
    const out = await reencode(sharp, source, kind === 'jpg' || kind === 'jpeg', facts.hasAlpha);
    return {
        picture: {
            part, page: placed?.page ?? null, box: placed?.box ?? null, ref: placed?.ref ?? null,
            widthPx, heightPx, likely: facts.likely, hasAlpha: facts.hasAlpha, ...out,
        },
    };
}

async function takeOne(pkg: OoxmlPackage, part: string, placed: Placed | undefined, minPx: number, sharp: Sharp): Promise<Taken> {
    const reason = formatReason(part);
    if (reason) return { reason };
    try {
        return await decodeOne(await pkg.readBytes(part), part, placed, minPx, sharp);
    } catch {
        return { reason: 'unreadable' };
    }
}

/** The ooxml worker handler. */
export async function run(pkg: OoxmlPackage, args: unknown): Promise<{ result: { images: OfficePicture[]; skipped: OfficeSkipped[] } }> {
    const a = (args && typeof args === 'object' ? args : {}) as { minPx?: unknown };
    const minPx = Math.max(1, Math.floor(Number(a.minPx) || 32));
    const sharp = nodeRequire('sharp') as Sharp;
    const placed = await placementsOfDeck(pkg);
    const images: OfficePicture[] = [];
    const skipped: OfficeSkipped[] = [];
    for (const part of pkg.partNames().filter(inMedia)) {
        const where = placed.get(part.toLowerCase()) ?? placed.get(`/${part}`.toLowerCase());
        const taken = await takeOne(pkg, part, where, minPx, sharp);
        if ('picture' in taken) images.push(taken.picture);
        else skipped.push({ part, page: where?.page ?? null, box: where?.box ?? null, reason: taken.reason });
    }
    return { result: { images, skipped } };
}

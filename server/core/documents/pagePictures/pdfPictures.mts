/**
 * The raster pictures inside a PDF, as PNG, for extract_file_images. Runs where pdf.js runs
 * (a document parse worker, ./job.mts).
 *
 *   extractPdfPictures(bytes, { pages?, minPx?, maxImages? })
 *     → { totalPages, images: [{ page, box, shownMm, widthPx, heightPx, likely, hasAlpha, png }],
 *         skipped: [{ page, box, reason }] }
 *
 * Each picture is taken once (a logo repeated on every page is one picture). Left out, with a
 * reason, and never encoded:
 *   signature  what looks like a signature or initials (thin dark strokes on a blank, wide
 *              picture with little ink, or a signature label next to it: ../../media/imageKind.mts)
 *   too_small  smaller than minPx on both sides
 *   stencil    a one-colour shape drawn through a mask, not a picture of its own
 *   unreadable pdf.js holds no bitmap for it (an unsupported encoding)
 * Photos are returned with likely "photo"; the tool decides whether they are kept.
 */
import { createRequire } from 'node:module';
import { classifyPixels, looksLikeSignature, nearSignatureLabel, type ImageLikely } from '../../media/imageKind.mts';
import { pixelsOf, type ImagePlacement } from '../pdfImages.mts';
import { readPage, withPdf } from './pdfPages.mts';
import { textsNear, type Box } from './textBoxes.mts';

const nodeRequire = createRequire(import.meta.url);

export interface ExtractRequest { pages?: number[] | null; minPx?: number; maxImages?: number }
/** The size the page shows a picture at, in millimetres: a rebuilt document shows its logo as large. */
export interface ShownMm { w: number; h: number }
export interface ExtractedPicture { page: number; box: Box; shownMm: ShownMm; widthPx: number; heightPx: number; likely: ImageLikely; hasAlpha: boolean; png: Buffer }
export type SkipReason = 'signature' | 'too_small' | 'stencil' | 'unreadable' | 'too_large';
export interface SkippedPicture { page: number; box: Box; reason: SkipReason }
export interface ExtractResult { totalPages: number; images: ExtractedPicture[]; skipped: SkippedPicture[] }

/** Pixels one picture may have to be decoded and encoded here. */
const MAX_DECODE_PIXELS = 40_000_000;

const PT_TO_MM = 25.4 / 72;
const tenth = (n: number): number => Math.round(n * 10) / 10;

/** The picture's box (fractions of the page) in millimetres on a page of `width` x `height` points. */
export function shownMmOf(box: Box, width: number, height: number): ShownMm {
    return { w: tenth(Math.max(0, box[2] - box[0]) * width * PT_TO_MM), h: tenth(Math.max(0, box[3] - box[1]) * height * PT_TO_MM) };
}

async function encodePng(rgba: Uint8ClampedArray, width: number, height: number, hasAlpha: boolean): Promise<Buffer> {
    const sharp = nodeRequire('sharp') as typeof import('sharp').default;
    const raw = sharp(Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength), { raw: { width, height, channels: 4 } });
    return (hasAlpha ? raw : raw.removeAlpha()).png().toBuffer();
}

type Outcome = { picture: ExtractedPicture } | { skip: SkipReason };

async function takeOne(read: Awaited<ReturnType<typeof readPage>>, page: number, p: ImagePlacement, minPx: number): Promise<Outcome> {
    if (p.stencil) return { skip: 'stencil' };
    if (p.widthPx && p.heightPx && p.widthPx < minPx && p.heightPx < minPx) return { skip: 'too_small' };
    if (p.widthPx * p.heightPx > MAX_DECODE_PIXELS) return { skip: 'too_large' };
    const px = await pixelsOf(read.pdfPage, p);
    if (!px) return { skip: 'unreadable' };
    if (px.width < minPx && px.height < minPx) return { skip: 'too_small' };
    const facts = classifyPixels(px.rgba, px.width, px.height);
    if (looksLikeSignature(facts, nearSignatureLabel(textsNear(p.box, read.items)))) return { skip: 'signature' };
    const png = await encodePng(px.rgba, px.width, px.height, facts.hasAlpha);
    return { picture: { page, box: p.box, shownMm: shownMmOf(p.box, read.width, read.height), widthPx: px.width, heightPx: px.height, likely: facts.likely, hasAlpha: facts.hasAlpha, png } };
}

/** The pictures of the pages asked for (all pages when none are named). */
export async function extractPdfPictures(bytes: Buffer | Uint8Array, req: ExtractRequest): Promise<ExtractResult> {
    const minPx = Math.max(1, Math.floor(Number(req.minPx) || 32));
    const maxImages = Math.max(0, Math.floor(Number(req.maxImages) || 0));
    return withPdf(bytes, async (doc, OPS) => {
        const wanted = Array.isArray(req.pages) && req.pages.length ? req.pages : Array.from({ length: doc.numPages }, (_, i) => i + 1);
        const out: ExtractResult = { totalPages: doc.numPages, images: [], skipped: [] };
        const seen = new Set<string>();
        for (const n of wanted) {
            if (!Number.isInteger(n) || n < 1 || n > doc.numPages) continue;
            const read = await readPage(doc, n, OPS);
            for (const p of read.placements) {
                if (p.id && seen.has(p.id)) continue;
                if (p.id) seen.add(p.id);
                if (maxImages && out.images.length >= maxImages) break;
                const outcome = await takeOne(read, n, p, minPx);
                if ('skip' in outcome) out.skipped.push({ page: n, box: p.box, reason: outcome.skip });
                else out.images.push(outcome.picture);
            }
            read.pdfPage.cleanup();
        }
        return out;
    });
}

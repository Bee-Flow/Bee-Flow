/**
 * Images in one vision request. Keep the whole pictures in their input order.
 * A provider can ignore EXIF, so send upright pixels for a sideways still.
 * Optional close-ups come last, after every original has had its place.
 */
import { encodedAs, MAX_CROP_INPUT_BYTES, MIME_OF, openRaster, stillImage } from '../core/media/imageCrop.mts';
import type { receiptFor } from './aiSourceReport.mts';

type Image = { mimeType: string; base64: string };
type Block = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
type Reference = { number: number; receipt?: ReturnType<typeof receiptFor> };
type Source = Reference & { bytes: Buffer; width: number; height: number };

const CORNERS = ['top left', 'top right', 'bottom left', 'bottom right'];
const MAX_DETAIL_BYTES = 4 * 1024 * 1024;
const DETAIL_EDGE = 1536;
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function imageBlock(photo: Image): Block {
    return { type: 'image_url', image_url: { url: `data:${photo.mimeType};base64,${photo.base64}` } };
}

function viewLabel(ref: Reference, view: string): Block {
    const prefix = ref.receipt ? `[${ref.receipt.sourceId}] ` : '';
    return { type: 'text', text: `${prefix}[Attachment ${ref.number}, ${view}]` };
}

/** Slight overlap keeps small print near either centre line together. */
async function closeUps(source: Source, budget: number): Promise<Block[]> {
    const width = Math.ceil(source.width * 0.55);
    const height = Math.ceil(source.height * 0.55);
    const out: Block[] = [];
    // One tile in memory at a time. Return the complete set or none of it.
    for (const [i, corner] of CORNERS.entries()) {
        const left = i % 2 ? source.width - width : 0;
        const top = i >= 2 ? source.height - height : 0;
        const data = await openRaster(source.bytes)
            .extract({ left, top, width, height })
            .resize({ width: DETAIL_EDGE, height: DETAIL_EDGE, fit: 'inside', withoutEnlargement: true })
            .flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer();
        budget -= data.length;
        if (budget < 0) return [];
        out.push(viewLabel(source, `${corner} close-up. Overlaps adjacent views. Count objects only once.`));
        out.push(imageBlock({ mimeType: 'image/jpeg', base64: data.toString('base64') }));
    }
    return out;
}

export class VisionImages {
    private source?: Source;
    private bytes = 0;
    private readonly details: boolean;
    remaining: number;

    constructor(limit: number, details: boolean) {
        this.remaining = limit;
        this.details = details;
    }

    private async upright(photo: Image, ref: Reference): Promise<Image> {
        if (Buffer.byteLength(photo.base64, 'base64') > MAX_CROP_INPUT_BYTES) return photo;
        try {
            const bytes = Buffer.from(photo.base64, 'base64');
            const { input, width, height, format, orientation } = await stillImage(bytes);
            const upright = orientation === 1 ? null : await encodedAs(input, format).toBuffer();
            if (this.details && !this.source && Math.max(width, height) >= 2048) {
                this.source = { ...ref, bytes, width, height };
            }
            return upright ? { mimeType: MIME_OF[format], base64: upright.toString('base64') } : photo;
        } catch {
            // Animated, unsupported or over the decoder limit: preserve the original.
            return photo;
        }
    }

    async add(images: Image[], mime: string, number: number, receipt?: ReturnType<typeof receiptFor>): Promise<Block[]> {
        const blocks: Block[] = [];
        // A selection that could not be redeemed still has a position in the report.
        const ref = { number: receipt ? receipt.index + 1 : number, receipt };
        // Rendered PDF pages and drawing views already have their own legend.
        const photo = images.length === 1 && images[0].mimeType === mime && PHOTO_TYPES.has(mime);
        for (const image of images) {
            if (this.remaining <= 0) break;
            const full = photo ? await this.upright(image, ref) : image;
            if (photo && this.details) blocks.push(viewLabel(ref, 'full image'));
            this.bytes += Buffer.byteLength(full.base64, 'base64');
            this.remaining--;
            blocks.push(imageBlock(full));
        }
        return blocks;
    }

    async extra(byteBudget: number): Promise<Block[]> {
        const room = Math.min(MAX_DETAIL_BYTES, byteBudget - this.bytes);
        if (!this.source || room <= 0 || this.remaining < CORNERS.length) return [];
        try {
            const views = await closeUps(this.source, room);
            if (views.length) {
                this.remaining -= CORNERS.length;
                if (this.source.receipt) this.source.receipt.images += CORNERS.length;
            }
            this.source = undefined;
            return views;
        } catch {
            // Optional views must never fail an otherwise usable request.
            return [];
        }
    }
}

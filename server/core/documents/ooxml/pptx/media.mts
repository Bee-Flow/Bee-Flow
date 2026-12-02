/**
 * Pictures an edit puts into a presentation. The tool layer resolves an image
 * ref with the asking person's own access, re-encodes it and passes plain data
 * (ImageData); this module never sees a ref, a user or storage.
 *
 *   imageOf(op.image)          the ImageData of an operation, or a sentence
 *   mediaIndex(pkg)            sha256 -> part of the pictures the package already holds
 *   MediaPlanner               one media part per distinct picture (by sha256, against the
 *                              package and the rest of the edit), a unique part name, and one
 *                              relationship per slide that shows it (reused when the slide
 *                              already has one to that part); `stem` names the media folder
 *                              ('word/media/image' for a Word document)
 */
import { createHash } from 'node:crypto';
import type { EditPlan } from '../docx/editPlan.mts';
import type { OoxmlPackage } from '../package.mts';
import { partKey } from '../partNames.mts';
import { PPTX_REL } from './model.mts';

/** A small picture of an image as plain pixels, for the contrast check (row by row, 4 bytes per pixel). */
export interface PixelSample { width: number; height: number; rgba: Uint8Array }

export interface ImageData {
    bytes: Uint8Array;
    contentType: 'image/png' | 'image/jpeg';
    widthPx: number;
    heightPx: number;
    sha256: string;
    /** The image's name, for a picture's description. */
    name?: string;
    sample?: PixelSample;
}

const EXTENSION: Readonly<Record<ImageData['contentType'], string>> = Object.freeze({ 'image/png': '.png', 'image/jpeg': '.jpeg' });

/** The image of an operation (as the tool layer resolved it), or a sentence when there is none. */
export function imageOf(raw: unknown): ImageData | { error: string } {
    if (typeof raw === 'string') return { error: `the image "${raw}" was not resolved to a picture. Give an image ref from this chat (asset:img_…) or the name of an attached image.` };
    const v = raw && typeof raw === 'object' ? raw as Partial<ImageData> : null;
    const bytes = v?.bytes;
    const okBytes = bytes instanceof Uint8Array && bytes.length > 0;
    if (!v || !okBytes || !(v.contentType === 'image/png' || v.contentType === 'image/jpeg') || !(Number(v.widthPx) > 0) || !(Number(v.heightPx) > 0)) {
        return { error: '"image" is needed: an image ref from this chat (asset:img_…) or the name of an attached image.' };
    }
    const sha256 = typeof v.sha256 === 'string' && v.sha256 ? v.sha256 : createHash('sha256').update(bytes).digest('hex');
    return { ...v, bytes, contentType: v.contentType, widthPx: Number(v.widthPx), heightPx: Number(v.heightPx), sha256 } as ImageData;
}

/** sha256 -> part name of the image parts the package holds. */
export async function mediaIndex(pkg: OoxmlPackage): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const name of pkg.partNames()) {
        if (!(pkg.contentType(name) ?? '').startsWith('image/')) continue;
        const bytes = await pkg.readBytes(name);
        const sha = createHash('sha256').update(bytes).digest('hex');
        if (!out.has(sha)) out.set(sha, name);
    }
    return out;
}

export class MediaPlanner {
    readonly #pkg: OoxmlPackage;
    readonly #plan: EditPlan;
    /** sha256 -> part: what the package holds, then what this edit adds. */
    readonly #parts: Map<string, string>;
    /** "<source> <part>" -> relationship id planned in this edit. */
    readonly #rels = new Map<string, string>();
    readonly added: string[] = [];
    readonly #stem: string;

    constructor(pkg: OoxmlPackage, plan: EditPlan, existing: ReadonlyMap<string, string> = new Map(), stem = 'ppt/media/image') {
        this.#pkg = pkg;
        this.#plan = plan;
        this.#parts = new Map(existing);
        this.#stem = stem;
    }

    /** The relationship id from `source` (a slide, document or header part) to the media part of `image`, planned once per pair. */
    relationshipFor(source: string, image: ImageData): string {
        const part = this.#parts.get(image.sha256);
        if (!part) {
            const name = this.#plan.freePartName(this.#pkg, this.#stem, EXTENSION[image.contentType]);
            const { relationshipId } = this.#plan.addPart(this.#pkg, name, Buffer.from(image.bytes), { contentType: image.contentType, relationship: { source, type: PPTX_REL.image } });
            this.#parts.set(image.sha256, name);
            this.added.push(name);
            this.#rels.set(`${source} ${partKey(name)}`, relationshipId as string);
            return relationshipId as string;
        }
        const key = `${source} ${partKey(part)}`;
        const planned = this.#rels.get(key);
        if (planned) return planned;
        const existing = this.#pkg.relationships(source).find((r) => r.type === PPTX_REL.image && !r.external && r.partName && partKey(this.#pkg.resolvePart(r.partName) ?? r.partName) === partKey(part));
        const id = existing?.id ?? this.#plan.addRelationship(this.#pkg, source, { type: PPTX_REL.image, target: part });
        this.#rels.set(key, id);
        return id;
    }

    /** The media part an image is stored in (after relationshipFor). */
    partOf(image: ImageData): string | undefined {
        return this.#parts.get(image.sha256);
    }
}

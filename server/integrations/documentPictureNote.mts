/**
 * What the model is told after a document write that kept pictures apart from the markup
 * (stores/document/documentPictures.mts): one line per write, with the reference to use next time.
 */

import type { PictureFacts, PictureNote } from '../core/documents/pictures/preparePictures.mts';

const TYPES: Readonly<Record<string, string>> = { 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP', 'image/gif': 'GIF', 'image/svg+xml': 'SVG' };

function one(p: PictureNote): string {
    const size = p.width && p.height ? `${p.width}x${p.height} px ` : '';
    return `${p.ref} (${size}${TYPES[p.type] || p.type}, ${p.size}, ${p.fitted})`;
}

/** `{ pictures }` for a tool result, or nothing when the write kept no new picture. */
export function pictureNote(updated: { pictures?: PictureFacts } | null | undefined): { pictures?: string } {
    const facts = updated?.pictures;
    if (!facts || facts.stored.length === 0) return {};
    const n = facts.stored.length;
    return {
        pictures: `Kept ${n === 1 ? '1 picture' : `${n} pictures`} with the document, apart from the markup: ${facts.stored.map(one).join('; ')}. `
            + 'The body names each as src="asset:img_…"; use that src to place it again, and never paste image bytes (data: URLs).',
    };
}

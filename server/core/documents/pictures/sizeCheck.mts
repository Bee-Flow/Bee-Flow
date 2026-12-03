/**
 * The size check of a document's two slots, after its pictures are taken out (./preparePictures.mts): oversized
 * content is refused rather than cut off (a silently cut invoice looks complete and is missing its total). The refusal
 * says which part is large, how large, and the limit, in words the model can act on; its first sentence is the same
 * every time, so the chat can show the person a line of its own (agent-hub MessageItem/documentFailures.ts).
 */

import { documentPictureLimits, sizeText } from './limits.mts';

export const TOO_LARGE_LEAD = 'The document is too large to store.';
export const MAX_CSS_BYTES = 128 * 1024;

export type SizeRefusal = Error & { status: number; errorClass: string };

const refusal = (message: string): SizeRefusal => Object.assign(new Error(message), { status: 413, errorClass: 'document_too_large' });

/** Throws when the body markup or the stylesheet is over its limit. `picturesApart`: a designed document (its pictures do not count). */
export function assertSlotSizes(slots: { bodyHtml?: unknown; css?: unknown }, { picturesApart = true }: { picturesApart?: boolean } = {}): void {
    const { bodyBytes } = documentPictureLimits();
    if (typeof slots.bodyHtml === 'string') {
        const size = Buffer.byteLength(slots.bodyHtml, 'utf8');
        if (size > bodyBytes) {
            throw refusal(picturesApart
                ? `${TOO_LARGE_LEAD} Its markup is ${sizeText(size)}; the limit is ${sizeText(bodyBytes)}. Pictures are kept apart and do not count: shorten the markup (repeated inline styles, very long tables) or split the document in two.`
                : `${TOO_LARGE_LEAD} Its text with its pictures is ${sizeText(size)}; the limit is ${sizeText(bodyBytes)}. Remove a large picture or split the document in two.`);
        }
    }
    if (typeof slots.css === 'string') {
        const size = Buffer.byteLength(slots.css, 'utf8');
        if (size > MAX_CSS_BYTES) throw refusal(`${TOO_LARGE_LEAD} Its stylesheet is ${sizeText(size)}; the limit is ${sizeText(MAX_CSS_BYTES)}. Remove rules that are not used.`);
    }
}

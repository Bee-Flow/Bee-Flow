// A document tool's refusal in the member's own words. The server opens these refusals with the same English
// sentence every time (server core/documents/pictures/sizeCheck.mts and preparePictures.mts); the rest is written
// for the model, so the row shows one calm line instead. Pure: read live from the result, and after a reload from
// the stored preview (its first 200 characters).
import type { TranslateFn } from '@/hooks/useTranslation';

import { say } from './stepText';

const TOO_LARGE = 'The document is too large to store.';
const NOTHING_WRITTEN = 'Nothing was written.';

/** The line for a known refusal of a document tool, or null for any other reason. */
export function documentFailureLine(reason: string, t: TranslateFn | null): string | null {
    const text = reason.trim();
    if (text.startsWith(TOO_LARGE)) return say(t, 'doc_pictures.too_large_line', 'The document is too large to save');
    if (text.startsWith(NOTHING_WRITTEN) && (text.includes('asset:img_') || text.includes('picture') || text.includes('image'))) {
        return say(t, 'doc_pictures.unusable_line', 'A picture could not be used');
    }
    return null;
}

/**
 * What the document store uses of the pictures of a designed document (stores/document/documentPictures.mts):
 * taking them out of the markup, the references in a text, the limits and the size check, and the bytes of an image
 * file in storage.
 */

import { createRequire } from 'node:module';

export { preparePictures } from './preparePictures.mts';
export { refsIn } from './pictureTokens.mts';
export { documentPictureLimits } from './limits.mts';
export { assertSlotSizes, MAX_CSS_BYTES } from './sizeCheck.mts';

const nodeRequire = createRequire(import.meta.url);

/** An image file of storage as bytes and type (core/documents/imageInline.js reads it, up to its size cap), or null. */
export async function readImageFile(storageKey: string): Promise<{ bytes: Buffer; mime: string } | null> {
    const inline = nodeRequire('../imageInline') as { readAsDataUrl(key: string): Promise<string | null> };
    const dataUrl = await inline.readAsDataUrl(storageKey);
    if (!dataUrl || !dataUrl.startsWith('data:')) return null;
    const comma = dataUrl.indexOf(',');
    const semi = dataUrl.indexOf(';');
    if (comma < 0 || semi < 0 || semi > comma) return null;
    return { mime: dataUrl.slice(5, semi), bytes: Buffer.from(dataUrl.slice(comma + 1), 'base64') };
}

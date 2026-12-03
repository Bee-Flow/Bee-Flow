/**
 * A file card whose address carries the file itself (`data:<type>;base64,…`): what an incognito chat sends, since
 * the server stores nothing of it (server core/conversation/incognitoFile.mts). The tab keeps the bytes as a Blob
 * and the card's Download points at that, for as long as the page is open.
 */

const DATA_PREFIX = 'data:';
const BASE64_MARK = ';base64';

/** A `blob:` address for a base64 `data:` address; any other address, or a browser without Blob URLs, is left as it is. */
export function blobAddressOf(url: string): string {
    if (!url.startsWith(DATA_PREFIX) || typeof URL.createObjectURL !== 'function') return url;
    const comma = url.indexOf(',');
    const head = comma > 0 ? url.slice(DATA_PREFIX.length, comma) : '';
    if (!head.endsWith(BASE64_MARK)) return url;
    try {
        const binary = atob(url.slice(comma + 1));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        const type = head.slice(0, -BASE64_MARK.length) || 'application/octet-stream';
        return URL.createObjectURL(new Blob([bytes], { type }));
    } catch {
        return url;
    }
}

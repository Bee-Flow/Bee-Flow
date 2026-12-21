/** Shared by the composer, live screenshots and the stored conversation. */
export const IMAGE_MIME_ALLOWLIST = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export const IMAGE_ACCEPT_ATTR = IMAGE_MIME_ALLOWLIST.join(',');
export const MAX_IMAGES_PER_TURN = 4;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
// All images of one turn together, decoded. The server refuses a turn above
// this with a 400, so apply the same bound at staging and during restoration.
export const MAX_IMAGE_BYTES_PER_TURN = 12 * 1024 * 1024;

/** Decoded byte length of a base64 data URL's payload (no buffer allocated). */
export function dataUrlBytes(dataUrl: string): number {
    const comma = typeof dataUrl === 'string' ? dataUrl.indexOf(',') : -1;
    if (comma < 0) return 0;
    const b64 = dataUrl.slice(comma + 1);
    const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
    return Math.floor((b64.length * 3) / 4) - pad;
}

const prefixes = IMAGE_MIME_ALLOWLIST.map(mime => 'data:' + mime + ';base64,');
const maxLength = Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + Math.max(...prefixes.map(prefix => prefix.length));

/** Only local, bounded raster images belong in the transcript. Older screenshots can lack padding. */
export function transcriptImage(value: unknown): value is string {
    if (typeof value !== 'string' || value.length > maxLength) return false;
    const prefix = prefixes.find(head => value.startsWith(head));
    if (!prefix) return false;
    const data = value.slice(prefix.length);
    if (!data || data.length % 4 === 1 || (data.endsWith('=') && data.length % 4)) return false;
    return dataUrlBytes(value) <= MAX_IMAGE_BYTES && /^[a-zA-Z0-9+/]+={0,2}$/.test(data);
}

/** Apply upload limits per user's request. The assistant's screenshots are individual results. */
export function restoredMessageFilter() {
    let count = 0;
    let bytes = 0;
    return (message: { kind?: unknown; dataUrl?: unknown; fromUser?: unknown }) => {
        if (!message || typeof message !== 'object') return false;
        if (message.kind !== 'image') {
            count = 0;
            bytes = 0;
            return true;
        }
        if (!transcriptImage(message.dataUrl)) return false;
        if (message.fromUser !== true) return true;
        count += 1;
        bytes += dataUrlBytes(message.dataUrl);
        return count <= MAX_IMAGES_PER_TURN && bytes <= MAX_IMAGE_BYTES_PER_TURN;
    };
}

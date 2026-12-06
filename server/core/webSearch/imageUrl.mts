/**
 * The address of a picture a search result names (Serper's `imageUrl`, a
 * page's og:image), made safe to fetch later: resolved against the page it
 * came from, https only, no credentials in it, a sane length. Anything else is
 * ''. Pure; used by integrations/serperSearch.js and ./pageText.js, and by
 * ./webImages.mts before it downloads.
 *
 *   httpsImageUrl(raw, base?)   the absolute https address, or ''
 *   imageHost(url)              the host without "www.", for a log line or a caption
 */

/** Longer than this is not a picture address worth keeping. */
export const MAX_IMAGE_URL_LENGTH = 2048;

export function httpsImageUrl(raw: unknown, base?: string | null): string {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text || text.length > MAX_IMAGE_URL_LENGTH) return '';
    let u: URL;
    try {
        u = base ? new URL(text, base) : new URL(text);
    } catch (_) {
        return '';
    }
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname) return '';
    u.hash = '';
    const out = u.toString();
    return out.length > MAX_IMAGE_URL_LENGTH ? '' : out;
}

export function imageHost(url: string): string {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return host.startsWith('www.') ? host.slice(4) : host;
    } catch (_) {
        return '';
    }
}

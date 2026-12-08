/**
 * The picture a web page names for itself (og:image, else twitter:image), read
 * from the head of the page only: for a search hit whose page the search did
 * not read, so its card can show a picture too (./latePictures.mts).
 *
 *   readPageImage(url, { fetchImpl, maxBytes, signal })   the picture's https address, or ''
 *   pageHeadBytes()                                        WEB_SEARCH_PAGE_HEAD_BYTES
 *
 * The rules:
 *   - Through safeFetch (private and internal addresses refused at every
 *     connect and redirect hop), a GET without cookies or referrer.
 *   - HTML only. The body is read until `</head>` or `maxBytes`, whichever
 *     comes first, and the rest is never downloaded.
 *   - Never throws: a page that fails, is slow or names no picture gives ''.
 */

import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);
const { bestEffort } = nodeRequire('../../utils/bestEffort') as { bestEffort: (label: string, err: unknown) => void };
const { decodeHtml, pageImageOf } = nodeRequire('./pageText') as {
    decodeHtml: (bytes: Buffer, contentType: string) => string;
    pageImageOf: (html: string, baseUrl: string) => string;
};

const USER_AGENT = 'Mozilla/5.0 (compatible; BeeFlowSearchBot/1.0; +https://beeflow.nl)';
/** What 0 means for WEB_SEARCH_PAGE_HEAD_BYTES: no cap of its own, up to the search's page cap. */
const HEAD_BYTES_WHEN_UNCAPPED = 512 * 1024;
const HEAD_END = '</head';

/** WEB_SEARCH_PAGE_HEAD_BYTES: the most of a page read for its picture (default 64 KB; 0 = up to `</head>`, at most 512 KB). */
export function pageHeadBytes(): number {
    return envInt('WEB_SEARCH_PAGE_HEAD_BYTES', 64 * 1024, { min: 0, max: HEAD_BYTES_WHEN_UNCAPPED }) || HEAD_BYTES_WHEN_UNCAPPED;
}

export type HeadFetch = (url: string, init: Record<string, unknown>) => Promise<Response>;

function defaultFetch(): HeadFetch {
    return (nodeRequire('../../utils/ssrfGuard') as { safeFetch: HeadFetch }).safeFetch;
}

function isHtml(contentType: string): boolean {
    return contentType === '' || contentType.includes('html');
}

/** The body up to the end of its head, or `cap` bytes. */
async function readHead(res: Response, cap: number): Promise<Buffer> {
    const reader = res.body?.getReader();
    if (!reader) return Buffer.alloc(0);
    const chunks: Buffer[] = [];
    let total = 0;
    let tail = '';
    while (total < cap) {
        const { done, value } = await reader.read();
        if (done) return Buffer.concat(chunks);
        const chunk = Buffer.from(value);
        chunks.push(chunk);
        total += chunk.byteLength;
        // The tail of the previous chunk too: `</head` may straddle two chunks.
        const seen = tail + chunk.toString('latin1').toLowerCase();
        if (seen.includes(HEAD_END)) break;
        tail = seen.slice(-HEAD_END.length);
    }
    try { await reader.cancel(); } catch (err) { bestEffort('core/webSearch/pageHeadImage:cancel', err); }
    const bytes = Buffer.concat(chunks);
    return bytes.length > cap ? bytes.subarray(0, cap) : bytes;
}

/** The page's own picture, read from its head; '' when there is none or the page could not be read. */
export async function readPageImage(url: string, opts: { fetchImpl?: HeadFetch; maxBytes?: number; signal?: AbortSignal } = {}): Promise<string> {
    try {
        const res = await (opts.fetchImpl || defaultFetch())(url, {
            method: 'GET',
            headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml;q=0.9' },
            redirect: 'follow',
            ...(opts.signal ? { signal: opts.signal } : {}),
        });
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (!res.ok || !isHtml(contentType)) {
            try { await res.body?.cancel(); } catch (err) { bestEffort('core/webSearch/pageHeadImage:cancel', err); }
            return '';
        }
        const bytes = await readHead(res, opts.maxBytes || pageHeadBytes());
        return pageImageOf(decodeHtml(bytes, contentType), res.url || url);
    } catch {
        // A slow, refused or broken page is common and costs only its picture; the error would name the address.
        return '';
    }
}

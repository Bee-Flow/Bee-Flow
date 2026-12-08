/**
 * The page fetches of one CPU web search (./nodeSearchTools.js), bounded in
 * time so one slow site never holds the whole search.
 *
 *   fetchTopPages(results, topN, fetchPage, { deadline })   reads the top pages onto the hits
 *     → { ok, failed, late }   counts for the search's timing line
 *   pagesAsked(topN)          how many of the first hits have their page requested
 *
 * The rules:
 *   - One page more than asked is requested (a hedge): the search goes on as
 *     soon as `topN` pages have arrived, and the slowest page is let go.
 *   - Nothing is waited for past the deadline (WEB_SEARCH_DEADLINE_MS after
 *     Google's answer). A page that is not in by then keeps its snippet.
 *   - Search fetches read less than read_url: at most WEB_SEARCH_PAGE_BYTE_CAP of
 *     HTML (the main content is nearly always early, and parsing a long page
 *     blocks the event loop) and WEB_SEARCH_PDF_BYTE_CAP of a PDF.
 */

import { createRequire } from 'node:module';
import { envInt } from '../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../telemetry/log') as { warn: (...a: unknown[]) => void };
const { PAGE_FETCH_TIMEOUT_MS, PAGE_BYTE_CAP, PDF_BYTE_CAP } = nodeRequire('../core/webSearch/pageFetch') as {
    PAGE_FETCH_TIMEOUT_MS: number; PAGE_BYTE_CAP: number; PDF_BYTE_CAP: number;
};

const USER_AGENT = 'Mozilla/5.0 (compatible; BeeFlowSearchBot/1.0; +https://beeflow.nl)';
/** Pages asked beyond `topN`, so a slow one can be passed over. */
const HEDGE_PAGES = 1;

/** WEB_SEARCH_FETCH_TIMEOUT_MS: the longest one page may take (default 8 s). */
export function pageTimeoutMs(): number {
    return envInt('WEB_SEARCH_FETCH_TIMEOUT_MS', 8000, { min: 1000 });
}

/** WEB_SEARCH_DEADLINE_MS: how long after Google's answer the pages may take together (default 3.5 s, 0 = only the per-page time-out). */
export function searchDeadlineMs(): number {
    return envInt('WEB_SEARCH_DEADLINE_MS', 3500, { min: 0 });
}

/** WEB_SEARCH_PAGE_BYTE_CAP: HTML read per search page (default 512 KB; read_url keeps its own cap). */
export function searchPageByteCap(): number {
    return envInt('WEB_SEARCH_PAGE_BYTE_CAP', 512 * 1024, { min: 16 * 1024, max: PAGE_BYTE_CAP });
}

/** WEB_SEARCH_PDF_BYTE_CAP: the largest PDF a search reads (default 5 MB; read_url keeps its own cap). */
export function searchPdfByteCap(): number {
    return envInt('WEB_SEARCH_PDF_BYTE_CAP', 5 * 1024 * 1024, { min: 64 * 1024, max: PDF_BYTE_CAP });
}

export interface PageHit {
    url: string;
    content?: string;
    kind?: string;
    published?: string;
    siteName?: string;
    pageImage?: string;
    /** The icon the page declares for its site (core/webSearch/pageIcon.mts). */
    pageIcon?: string;
}
interface PageDoc { ok: boolean; text?: string; kind?: string; published?: string; siteName?: string; image?: string; icon?: string }
export interface SearchFetchOptions {
    scope: 'main'; timeoutMs: number; userAgent: string; signal: AbortSignal; byteCap: number; pdfByteCap: number;
}
export type FetchPage = (url: string, opts: SearchFetchOptions) => Promise<PageDoc | null>;
export interface PageCounts { ok: number; failed: number; late: number }

/** How many of the first hits have their page requested for `topN` pages. */
export function pagesAsked(topN: number): number {
    return topN > 0 ? topN + HEDGE_PAGES : 0;
}

/**
 * Read the top pages onto the hits: the first `topN` that arrive by `deadline`
 * (ms since the epoch; 0 = none).
 */
export async function fetchTopPages(results: PageHit[], topN: number, fetchPage: FetchPage, { deadline = 0, now = Date.now }: { deadline?: number; now?: () => number } = {}): Promise<PageCounts> {
    const toFetch = results.slice(0, pagesAsked(topN));
    if (!toFetch.length) return { ok: 0, failed: 0, late: 0 };
    const controller = new AbortController();
    const left = deadline > 0 ? Math.max(0, deadline - now()) : Infinity;
    const timeoutMs = Math.max(1, Math.min(pageTimeoutMs(), PAGE_FETCH_TIMEOUT_MS, left));
    const docs: (PageDoc | null)[] = toFetch.map(() => null);
    let arrived = 0;
    let settled = 0;
    let failed = 0;
    await new Promise<void>((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const finish = () => {
            if (timer) clearTimeout(timer);
            resolve();
        };
        if (Number.isFinite(left)) timer = setTimeout(finish, left);
        toFetch.forEach((r, i) => {
            fetchPage(r.url, {
                scope: 'main', timeoutMs, userAgent: USER_AGENT, signal: controller.signal,
                byteCap: searchPageByteCap(), pdfByteCap: searchPdfByteCap(),
            }).catch((err: unknown) => {
                log.warn(`[NodeSearch] fetch failed: ${(err as Error | null)?.message}`);
                return null;
            }).then((doc) => {
                settled += 1;
                if (doc && doc.ok && doc.text && arrived < topN && !controller.signal.aborted) {
                    docs[i] = doc;
                    arrived += 1;
                } else if (!doc || !doc.ok) failed += 1;
                if (arrived >= topN || settled === toFetch.length) finish();
            });
        });
    });
    const late = toFetch.length - settled;
    controller.abort();
    toFetch.forEach((r, i) => {
        const doc = docs[i];
        if (!doc || !doc.text) return;
        r.content = doc.text;
        r.kind = doc.kind;
        if (doc.published) r.published = doc.published;
        if (doc.siteName) r.siteName = doc.siteName;
        if (doc.image) r.pageImage = doc.image;
        if (doc.icon) r.pageIcon = doc.icon;
    });
    return { ok: arrived, failed, late };
}

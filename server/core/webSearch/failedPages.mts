/**
 * Pages that did not answer a moment ago, so read_url does not wait for them twice (integrations/readUrlTools.js).
 *
 * A page that runs into the reader's time-out costs a model round its full twelve seconds. A model that asks for
 * the same page again in its next round used to wait them once more. This memo keeps, for a few minutes, the pages
 * whose fetch itself failed (a time-out, a connection that could not be made, a read that broke off), so the second
 * ask is answered at once and the model goes to another source.
 *
 * What the address or the page is, is not kept: a private address, a type that is no text, a PDF that is too large
 * and an HTTP status are answered fast anyway, and the next ask may be a different one.
 *
 * In memory, per server process, keyed by the page however its address is spelled (./pageKey.mts samePageKey), and
 * bounded: when it is full the oldest entry leaves. An entry is an address and the kind of failure, nothing about
 * who asked.
 *
 *   READ_URL_FAILED_PAGE_TTL_MS   how long a failed page is remembered (default 180000; 0 = not at all)
 *   READ_URL_FAILED_PAGE_MAX      how many pages are remembered (default 500, at least 1)
 *
 *   createFailedPages({ now })    a memo (tests give it a clock)
 *   failedPages                   the server's own
 */

import { envInt } from '../../utils/envNumber.mts';
import { samePageKey } from './pageKey.mts';

/** The failure of a page fetch as core/webSearch/pageFetch.js reports it. */
export interface PageFailure { ok: false; reason: string; status?: number; contentType?: string; detail?: string }

/** Failures of the fetch itself: the page did not answer, whatever was asked of it. */
const REMEMBERED: ReadonlySet<string> = new Set(['timeout', 'network', 'read']);

export function failedPageTtlMs(): number {
    return envInt('READ_URL_FAILED_PAGE_TTL_MS', 180_000, { min: 0 });
}

export function failedPageMax(): number {
    return envInt('READ_URL_FAILED_PAGE_MAX', 500, { min: 1 });
}

export interface FailedPages {
    /** Keep the failure of a page whose fetch itself failed; any other failure is not kept. */
    remember(url: string, failure: PageFailure): void;
    /** The failure of this page, when it failed within the time it is remembered; else null. */
    recall(url: string): PageFailure | null;
    size(): number;
}

export function createFailedPages({ now = Date.now }: { now?: () => number } = {}): FailedPages {
    // In insertion order: the first key is the oldest entry.
    const pages = new Map<string, { failure: PageFailure; at: number }>();
    return {
        remember(url, failure) {
            const key = samePageKey(url);
            if (!key || !REMEMBERED.has(failure.reason) || failedPageTtlMs() === 0) return;
            pages.delete(key);
            pages.set(key, { failure, at: now() });
            const max = failedPageMax();
            for (const oldest of pages.keys()) {
                if (pages.size <= max) break;
                pages.delete(oldest);
            }
        },
        recall(url) {
            const key = samePageKey(url);
            const entry = key ? pages.get(key) : undefined;
            if (!entry) return null;
            if (now() - entry.at < failedPageTtlMs()) return entry.failure;
            pages.delete(key);
            return null;
        },
        size: () => pages.size,
    };
}

export const failedPages: FailedPages = createFailedPages();

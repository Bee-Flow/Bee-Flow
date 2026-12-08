/**
 * One page, one key: the rule every web search route uses to tell whether two
 * result addresses are the same page, so the sources of an answer list a page
 * once however a search engine spelled it.
 *
 *   normalizeResultUrl(raw)   the address without tracking parameters and fragment (http/https only, else ''):
 *                             what is fetched, cited and shown
 *   samePageKey(url)          the page under all its spellings: no scheme, no "www.", no trailing slash; the other
 *                             query parameters stay, because they often name the page (?id=3, ?p=12)
 *   resultHost(url)           the host without "www.", lower case ('' when it is no address)
 *   onePerPage(sources)       the sources of one card with each page once: the first spelling stays and takes the
 *                             site, snippet, date and picture it lacked from the others
 *
 * The chat clients apply the same rule to the cards they merge
 * (agent-hub/src/components/chat/webResults/webSourceFacts.ts `samePage`).
 */

import type { WebSearchSource } from './searchCard.mts';

/** Parameters that only say where a click came from; dropping them leaves the same page. */
export const TRACKING_PARAMS: readonly string[] = Object.freeze([
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid', 'mc_cid', 'mc_eid', 'ref', 'srsltid',
]);

function parsed(raw: unknown): URL | null {
    if (typeof raw !== 'string' || !raw) return null;
    try {
        const u = new URL(raw);
        return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
    } catch {
        return null;
    }
}

export function normalizeResultUrl(raw: unknown): string {
    const u = parsed(typeof raw === 'string' ? raw : String(raw || ''));
    if (!u) return '';
    u.hash = '';
    for (const p of TRACKING_PARAMS) u.searchParams.delete(p);
    return u.toString();
}

function withoutWww(host: string): string {
    return host.startsWith('www.') ? host.slice(4) : host;
}

export function samePageKey(url: string): string {
    const clean = normalizeResultUrl(url);
    if (!clean) return '';
    const u = new URL(clean);
    const path = u.pathname.length > 1 && u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : u.pathname;
    return `${withoutWww(u.hostname.toLowerCase())}${path}${u.search}`;
}

export function resultHost(url: string): string {
    const u = parsed(url);
    return u ? withoutWww(u.hostname.toLowerCase()) : '';
}

/** The fields a later spelling of the same page can lend the first one. */
const LENT_FIELDS = ['site', 'snippet', 'image'] as const;

/** Lend `first` what `other` has and it lacks: site, snippet, a date (a parsed one beats Google's wording), a picture. */
function fillFrom(first: WebSearchSource, other: WebSearchSource): void {
    for (const key of LENT_FIELDS) {
        if (!first[key] && other[key]) Object.assign(first, { [key]: other[key] });
    }
    if (!first.date && other.date) {
        first.date = other.date;
        delete first.dateText;
    } else if (!first.date && !first.dateText && other.dateText) {
        first.dateText = other.dateText;
    }
}

/** The sources with each page once: the first spelling stays and takes what the others add. */
export function onePerPage(list: WebSearchSource[]): WebSearchSource[] {
    const byKey = new Map<string, WebSearchSource>();
    const out: WebSearchSource[] = [];
    for (const s of list) {
        const key = samePageKey(s.url);
        const first = byKey.get(key);
        if (first) {
            fillFrom(first, s);
            continue;
        }
        byKey.set(key, s);
        out.push(s);
    }
    return out;
}

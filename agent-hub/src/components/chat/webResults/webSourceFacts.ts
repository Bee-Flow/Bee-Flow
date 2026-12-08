/**
 * What one web source of an answer shows as, and whether the answer cites it. Pure: no React, no DOM, only the types
 * of ./webResultsModel.ts, so the phone runs the same file (scripts/shared-mirror.manifest.json).
 *
 *   siteName(source), siteMark(host)     the site as people know it; two letters of its domain as its mark
 *   snippetOf(source)                    the snippet without the date the engine put in front of it
 *   pageAddress(url)                     an address as an answer may write it, to tell the same page
 *   samePage(url)                        one key per page, the server's rule (server/core/webSearch/pageKey.mts): no
 *                                        scheme, www, fragment, tracking parameters or closing slash; other query
 *                                        parameters stay, because they often name the page
 *   citedUrls(sources, answer)           the sources the answer's text links to
 *   citedFirst(sources, cited)           those first, each part in its own order
 *   rowSources(sources, cited, max)      the tiles of the row under the answer: the cited sources once there are any,
 *                                        else all; at most ROW_PER_SITE of one site, at most `max`
 *
 * A site's mark is drawn from its name. It stands where the search kept no copy of the site's icon: the reader's
 * device fetches no icon from the site or from anyone else, which would tell them who reads what.
 */
import type { WebSearchSource } from './webResultsModel';

/** The site as people know it: the name the page gives itself, else its domain. */
export function siteName(source: { site?: string; host: string }): string {
    return source.site || source.host;
}

/** Labels that are part of a public suffix ("co" in bbc.co.uk), not a site's own name. */
const SUFFIX_LABELS: readonly string[] = ['co', 'com', 'org', 'net', 'ac', 'gov', 'edu'];

function isLetterOrDigit(c: string): boolean {
    return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');
}

/** Two letters of the site's own name ("No" for nos.nl, "Bb" for news.bbc.co.uk): its mark where no copy of its icon was kept. */
export function siteMark(host: string): string {
    const labels = host.toLowerCase().split('.').filter(Boolean);
    if (labels[0] === 'www') labels.shift();
    let at = labels.length - 2;
    if (at > 0 && SUFFIX_LABELS.includes(labels[at] ?? '')) at -= 1;
    const own = [...(labels[Math.max(at, 0)] ?? '')].filter(isLetterOrDigit);
    return (own[0] ?? '').toUpperCase() + (own[1] ?? '');
}

const DATE_MARK = '\\s*(?:[—–|·•:-]|\\.{2,}|…)+\\s*';
const WORD = '[A-Za-zÀ-ÿ]';
const LEADING_DATE = new RegExp(
    `^(?:\\d{1,2}[\\s./-]+${WORD}{3,12}\\.?,?[\\s./-]+\\d{4}|${WORD}{3,12}\\.?\\s+\\d{1,2},?\\s+\\d{4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[./-]\\d{1,2}[./-]\\d{2,4}|\\d+\\s+${WORD}+\\s+(?:ago|geleden))${DATE_MARK}`,
    'i',
);
const LEADING_MARK = new RegExp(`^${DATE_MARK}`);

/**
 * The snippet without the date a search engine puts in front of it ("7 dec 2026 — ..."): the row shows the date on
 * its own line. Only a date set apart by a mark goes; a sentence that starts with a date keeps it.
 */
export function snippetOf(source: WebSearchSource): string {
    const snippet = source.snippet ?? '';
    const said = source.dateText ?? '';
    if (said && snippet.toLowerCase().startsWith(said.toLowerCase())) {
        const rest = snippet.slice(said.length);
        if (LEADING_MARK.test(rest)) return rest.replace(LEADING_MARK, '');
    }
    return snippet.replace(LEADING_DATE, '');
}

/** An address as an answer may write it: no protocol, www, fragment, query or closing slash, in lower case. */
export function pageAddress(url: string): string {
    let key = url.toLowerCase();
    const scheme = key.indexOf('://');
    if (scheme !== -1) key = key.slice(scheme + 3);
    if (key.startsWith('www.')) key = key.slice(4);
    for (const mark of ['#', '?']) {
        const at = key.indexOf(mark);
        if (at !== -1) key = key.slice(0, at);
    }
    return key.endsWith('/') ? key.slice(0, -1) : key;
}

/** Parameters that only say where a click came from (the server's list in server/core/webSearch/pageKey.mts). */
const TRACKING_PARAMS: readonly string[] = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid', 'mc_cid', 'mc_eid', 'ref', 'srsltid'];

function cutAt(text: string, mark: string): [string, string] {
    const at = text.indexOf(mark);
    return at === -1 ? [text, ''] : [text.slice(0, at), text.slice(at + 1)];
}

/** One key per page: the same page under its spellings gives the same key. Plain string work, so the phone needs no URL support. */
export function samePage(url: string): string {
    let rest = url.trim();
    const scheme = rest.indexOf('://');
    if (scheme !== -1) rest = rest.slice(scheme + 3);
    const [beforeHash] = cutAt(rest, '#');
    const [address, query] = cutAt(beforeHash, '?');
    const slash = address.indexOf('/');
    let host = (slash === -1 ? address : address.slice(0, slash)).toLowerCase();
    if (host.startsWith('www.')) host = host.slice(4);
    let path = slash === -1 ? '' : address.slice(slash);
    if (path.endsWith('/')) path = path.slice(0, -1);
    const kept = query.split('&').filter((pair) => pair && !TRACKING_PARAMS.includes(cutAt(pair, '=')[0].toLowerCase()));
    return `${host}${path}${kept.length ? `?${kept.join('&')}` : ''}`;
}

function isHostChar(c: string): boolean {
    return isLetterOrDigit(c) || c === '.' || c === '-';
}

/** The address starts here, not in the middle of a longer host (www. is the same site). */
function startsAddress(text: string, at: number): boolean {
    if (at === 0 || !isHostChar(text.charAt(at - 1))) return true;
    return text.slice(Math.max(0, at - 4), at) === 'www.' && (at === 4 || !isHostChar(text.charAt(at - 5)));
}

/** The address ends here, not in the middle of a longer path (a query or a fragment is the same page). */
function endsAddress(text: string, end: number): boolean {
    const next = text.charAt(end);
    if (!next) return true; // the address closes the text
    if (isLetterOrDigit(next) || '-_%=&~+'.includes(next)) return false;
    return (next !== '/' && next !== '.') || !isLetterOrDigit(text.charAt(end + 1));
}

function mentions(text: string, key: string): boolean {
    if (!key) return false;
    for (let at = text.indexOf(key); at !== -1; at = text.indexOf(key, at + 1)) {
        if (startsAddress(text, at) && endsAddress(text, at + key.length)) return true;
    }
    return false;
}

/** The addresses of the sources the answer's text links to, in the order of the sources. */
export function citedUrls(sources: readonly WebSearchSource[], answer: string): string[] {
    const text = answer.toLowerCase();
    return text ? sources.filter((s) => mentions(text, pageAddress(s.url))).map((s) => s.url) : [];
}

/** The sources the answer used first; each part keeps its own order. */
export function citedFirst<T extends WebSearchSource>(sources: readonly T[], cited: readonly string[]): T[] {
    if (!cited.length) return [...sources];
    return [...sources.filter((s) => cited.includes(s.url)), ...sources.filter((s) => !cited.includes(s.url))];
}

/** Tiles of one site in the row under the answer, so one site cannot fill it. */
const ROW_PER_SITE = 3;

/**
 * The tiles of the row under the answer: once the finished answer cites sources, only those (the full list keeps the
 * rest); else every source. Each in its own order, at most ROW_PER_SITE of one site and `max` in all.
 */
export function rowSources<T extends WebSearchSource>(sources: readonly T[], cited: readonly string[], max: number): T[] {
    const shown = cited.length ? sources.filter((s) => cited.includes(s.url)) : sources;
    const perSite = new Map<string, number>();
    const out: T[] = [];
    for (const s of shown) {
        if (out.length >= max) break;
        const seen = perSite.get(s.host) ?? 0;
        if (s.host && seen >= ROW_PER_SITE) continue;
        perSite.set(s.host, seen + 1);
        out.push(s);
    }
    return out;
}

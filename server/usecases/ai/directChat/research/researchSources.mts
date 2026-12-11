/**
 * The sources of an Investigate run: the addresses the researchers found and read, the source list the writer gets,
 * the card of the pages a step read (so every address the writer may cite is a source chip), and the check of the
 * answer's links against what was seen.
 *
 * The scanners walk the text once, without regular expressions: the texts are tool and model output, and a
 * hand-written scan has no backtracking to worry about.
 */

import type { ResearchRun } from './researchRun.mts';

export interface CardSource { url: string; title: string; host: string }
export interface SourceCard { query: string; mode: 'web' | 'web_fast' | 'images'; searchedAt: string; sources: CardSource[] }
export interface SourceEntry { n: number; site: string; title: string; url: string }

const URL_MAX = 2048;
const STOP = new Set([' ', '\n', '\r', '\t', '"', '\'', '<', '>', ']', '`']);
const TRAILING = new Set(['.', ',', ';', ':', '!', '?']);

/** One spelling per page: lower-case host, no fragment, no utm_* parameters, no trailing slash. Null when not http(s). */
export function normaliseUrl(raw: string): string | null {
    if (typeof raw !== 'string' || raw.length > URL_MAX) return null;
    let u: URL;
    try { u = new URL(raw.trim()); } catch { return null; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    for (const key of [...u.searchParams.keys()]) if (key.toLowerCase().startsWith('utm_')) u.searchParams.delete(key);
    let path = u.pathname;
    while (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    const search = u.searchParams.toString();
    return `${u.protocol}//${u.host.toLowerCase()}${path === '/' ? '' : path}${search ? `?${search}` : ''}`;
}

/** The end of an address starting at `from`: up to whitespace or a closing mark; a `)` only when it closes a `(` of the address. */
function urlEnd(text: string, from: number): number {
    let depth = 0;
    let i = from;
    for (; i < text.length; i++) {
        const c = text[i];
        if (STOP.has(c)) break;
        if (c === '(') depth++;
        else if (c === ')') {
            if (depth === 0) break;
            depth--;
        }
    }
    while (i > from && TRAILING.has(text[i - 1])) i--;
    return i;
}

function nextScheme(text: string, from: number): number {
    const a = text.indexOf('http://', from);
    const b = text.indexOf('https://', from);
    if (a < 0) return b;
    if (b < 0) return a;
    return Math.min(a, b);
}

/** Every http(s) address in a text, in order, without repeats. */
export function collectUrls(text: string, max: number = 200): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    if (typeof text !== 'string') return out;
    let at = nextScheme(text, 0);
    while (at >= 0 && out.length < max) {
        const end = urlEnd(text, at);
        const url = text.slice(at, end);
        if (url.length > 'https://'.length && !seen.has(url)) {
            seen.add(url);
            out.push(url);
        }
        at = nextScheme(text, Math.max(end, at + 1));
    }
    return out;
}

/** The targets of the markdown links `[text](url)` in a text, http(s) only. */
export function markdownLinks(text: string): string[] {
    const out: string[] = [];
    if (typeof text !== 'string') return out;
    let at = text.indexOf('](');
    while (at >= 0) {
        const start = at + 2;
        const end = urlEnd(text, start);
        const url = text.slice(start, end).trim();
        if (url.startsWith('http://') || url.startsWith('https://')) out.push(url);
        at = text.indexOf('](', Math.max(end, start));
    }
    return out;
}

function hostOf(url: string): string {
    try { return new URL(url).host.toLowerCase(); } catch { return ''; }
}

function siteOf(host: string): string {
    return host.startsWith('www.') ? host.slice(4) : host;
}

function cardSources(cards: readonly unknown[]): CardSource[] {
    const out: CardSource[] = [];
    for (const card of cards) {
        const sources = (card as { sources?: unknown } | null)?.sources;
        if (!Array.isArray(sources)) continue;
        for (const s of sources) {
            const url = typeof s?.url === 'string' ? s.url : '';
            if (url) out.push({ url, title: typeof s.title === 'string' ? s.title : '', host: typeof s.host === 'string' ? s.host : hostOf(url) });
        }
    }
    return out;
}

/** Every address the run's cards hold, normalised. */
export function cardUrls(cards: readonly unknown[]): Set<string> {
    const out = new Set<string>();
    for (const s of cardSources(cards)) {
        const n = normaliseUrl(s.url);
        if (n) out.add(n);
    }
    return out;
}

/** found = distinct pages on the run's cards; read = pages and files the researchers read. */
export function sourceCounts(run: Pick<ResearchRun, 'readUrls' | 'readFiles'>, cards: readonly unknown[]): { found: number; read: number } {
    return { found: cardUrls(cards).size, read: run.readUrls.size + run.readFiles.size };
}

/** The source list for the writer: the pages read first, then the addresses the notes name, then the other results. */
export function sourceList(run: Pick<ResearchRun, 'readUrls' | 'snapshot'>, cards: readonly unknown[], max: number = 80): SourceEntry[] {
    const titles = new Map<string, string>();
    const fromCards: string[] = [];
    for (const s of cardSources(cards)) {
        const n = normaliseUrl(s.url);
        if (!n) continue;
        if (!titles.has(n) && s.title) titles.set(n, s.title);
        fromCards.push(s.url);
    }
    const inNotes = run.snapshot.steps.flatMap((s) => collectUrls(s.findings));
    const out: SourceEntry[] = [];
    const seen = new Set<string>();
    for (const url of [...run.readUrls, ...inNotes, ...fromCards]) {
        if (out.length >= max) break;
        const n = normaliseUrl(url);
        if (!n || seen.has(n)) continue;
        seen.add(n);
        const site = siteOf(hostOf(url));
        out.push({ n: out.length + 1, site, title: titles.get(n) || site, url });
    }
    return out;
}

/** A results card of the pages a step read that no card holds yet; null when there are none. */
export function readPagesCard(question: string, urls: readonly string[], now: Date, alreadyCarded: ReadonlySet<string> = new Set()): SourceCard | null {
    const sources: CardSource[] = [];
    const seen = new Set<string>();
    for (const url of urls) {
        const n = normaliseUrl(url);
        if (!n || seen.has(n) || alreadyCarded.has(n)) continue;
        seen.add(n);
        const host = hostOf(url);
        sources.push({ url, title: siteOf(host), host });
    }
    if (sources.length === 0) return null;
    return { query: String(question || '').slice(0, 300), mode: 'web', searchedAt: now.toISOString(), sources };
}

/** How many links the answer has, how many point at a page the run saw, and (at most 10) the ones that do not. */
export function citationCheck(answer: string, seen: ReadonlySet<string>): { links: number; matched: number; unmatched: string[] } {
    const links = markdownLinks(answer);
    let matched = 0;
    const unmatched: string[] = [];
    for (const link of links) {
        const n = normaliseUrl(link);
        if (n && seen.has(n)) matched++;
        else if (unmatched.length < 10) unmatched.push(link);
    }
    return { links: links.length, matched, unmatched };
}

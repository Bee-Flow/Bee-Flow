/**
 * The web sources of an answer as the chat shows them with it: the cards the server stored with the answer
 * (`webSearches`, one per web search, server/core/webSearch/searchCard.mts), read strictly, merged into one list of
 * sources and one of photos, and filtered and sorted on the device: no request and no model. What one source shows
 * as, which sources the answer cites, and when two addresses are the same page, is ./webSourceFacts.ts.
 *
 * Pure: no React, no DOM, only ./webSourceFacts.ts, so the phone runs the same files (scripts/shared-mirror.manifest.json).
 *
 *   readWebSearches(raw)                 the stored or streamed cards; anything else is dropped
 *   mergeSearches(searches)              one row per page (any spelling of it), with the queries that found it, ranked:
 *                                        found by more of the answer's searches first, then by its best place in a
 *                                        search, then by first appearance; pages read without a search come last
 *   filterSources(sources, filter, now)  text, sites, queries, with a photo, PDF, period
 *   sortSources(sources, sort)           relevance (search order), newest, oldest, site A-Z
 *   siteCounts(sources)                  the sites with how many sources each, most first
 *   controlsOf(sources, now)             the controls that can change this list (none that would change nothing)
 *   searchesKey(searches)                which answer's searches these are, for the panel that follows them
 *   photosOf(searches)                   every photo once: those of the sources, then those of image searches
 *   photoSite(photo)                     the site a photo came from (its host, else its page's), or ''
 *   summaryOf(searches)                  the counts and what the controls can offer
 *
 * A picture, and the icon of a source's site, is only ever the member's own stored copy (/api/storage/file/...); every
 * other address is dropped while reading, so nothing here can make the browser load anything from a third party.
 */

import { samePage } from './webSourceFacts';

/** The wire shape of server/core/webSearch/searchCard.mts. A date is yyyy-mm-dd; `dateText` is the engine's own wording. */
interface WebSearchImage { url: string; width: number | null; height: number | null }
export interface WebSearchSource {
    url: string; title: string; host: string; site?: string; snippet?: string;
    date?: string; dateText?: string; kind?: 'pdf'; image?: WebSearchImage;
    /** The stored copy of the site's icon, when the search kept one. */
    icon?: string;
}
export interface WebSearchCard {
    query: string; searchedAt: string; mode: 'web' | 'web_fast' | 'images'; recency?: string;
    answer?: WebSearchAnswer; sources: WebSearchSource[]; photos?: WebSearchPhoto[];
}
export interface WebSearchAnswer { text: string; title?: string; url?: string }
export interface WebSearchPhoto { url: string; title: string; host?: string; pageUrl?: string; width: number | null; height: number | null }

/** A source of the merged list: its place in the search order and every query that found it. */
export interface MergedSource extends WebSearchSource { order: number; queries: string[] }

export type WebResultsPeriod = 'all' | 'week' | 'month' | 'year';
export type WebResultsSort = 'relevance' | 'newest' | 'oldest' | 'site';

export interface WebResultsFilter {
    text: string;
    hosts: readonly string[];
    queries: readonly string[];
    withPhoto: boolean;
    pdfOnly: boolean;
    period: WebResultsPeriod;
}

export const EMPTY_FILTER: WebResultsFilter = Object.freeze({ text: '', hosts: [], queries: [], withPhoto: false, pdfOnly: false, period: 'all' });

export interface WebResultsSummary {
    sources: number;
    photos: number;
    /** The first three sites, in search order. */
    hosts: string[];
    queries: string[];
    hasDates: boolean;
    hasPdf: boolean;
    hasSourcePhotos: boolean;
    answer: WebSearchAnswer | null;
}

const OWN_FILE = '/api/storage/file/';
const MODES: readonly string[] = ['web', 'web_fast', 'images'];
const DAY_MS = 24 * 60 * 60 * 1000;
const PERIOD_DAYS: Readonly<Record<WebResultsPeriod, number>> = Object.freeze({ all: 0, week: 7, month: 31, year: 366 });

type Raw = Record<string, unknown>;

function record(value: unknown): Raw | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null;
}

function text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function size(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function webUrl(value: unknown): string {
    const url = text(value);
    const lower = url.toLowerCase();
    return lower.startsWith('https://') || lower.startsWith('http://') ? url : '';
}

/** The member's own stored copy of a picture, or ''. */
function ownFileUrl(value: unknown): string {
    const url = text(value);
    if (!url.startsWith(OWN_FILE) || url.includes('..')) return '';
    for (const c of url.slice(OWN_FILE.length)) {
        const ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '/' || c === '.' || c === '_' || c === '-';
        if (!ok) return '';
    }
    return url.length > OWN_FILE.length ? url : '';
}

function readImage(value: unknown): WebSearchImage | undefined {
    const r = record(value);
    const url = ownFileUrl(r?.url);
    return r && url ? { url, width: size(r.width), height: size(r.height) } : undefined;
}

function readSource(value: unknown): WebSearchSource | null {
    const r = record(value);
    const url = webUrl(r?.url);
    const title = text(r?.title);
    if (!r || !url || !title) return null;
    const out: WebSearchSource = { url, title, host: text(r.host) };
    const [site, snippet, date, dateText] = [text(r.site), text(r.snippet), text(r.date), text(r.dateText)];
    if (site) out.site = site;
    if (snippet) out.snippet = snippet;
    if (date) out.date = date;
    if (dateText) out.dateText = dateText;
    if (r.kind === 'pdf') out.kind = 'pdf';
    const image = readImage(r.image);
    if (image) out.image = image;
    const icon = ownFileUrl(r.icon);
    if (icon) out.icon = icon;
    return out;
}

function readPhoto(value: unknown): WebSearchPhoto | null {
    const r = record(value);
    const url = ownFileUrl(r?.url);
    if (!r || !url) return null;
    const out: WebSearchPhoto = { url, title: text(r.title), width: size(r.width), height: size(r.height) };
    const pageUrl = webUrl(r.pageUrl);
    if (pageUrl) out.pageUrl = pageUrl;
    const host = text(r.host);
    if (host) out.host = host;
    return out;
}

function readAnswer(value: unknown): WebSearchAnswer | undefined {
    const r = record(value);
    const body = text(r?.text);
    if (!r || !body) return undefined;
    const out: WebSearchAnswer = { text: body };
    const title = text(r.title);
    if (title) out.title = title;
    const url = webUrl(r.url);
    if (url) out.url = url;
    return out;
}

function present<T>(list: Array<T | null>): T[] {
    return list.filter((x): x is T => x !== null);
}

function readCard(value: unknown): WebSearchCard | null {
    const r = record(value);
    if (!r || !Array.isArray(r.sources)) return null;
    const mode = MODES.includes(text(r.mode)) ? (text(r.mode) as WebSearchCard['mode']) : 'web';
    const card: WebSearchCard = { query: text(r.query), mode, searchedAt: text(r.searchedAt), sources: present(r.sources.map(readSource)) };
    const recency = text(r.recency);
    if (recency) card.recency = recency;
    const photos = Array.isArray(r.photos) ? present(r.photos.map(readPhoto)) : [];
    if (photos.length) card.photos = photos;
    const answer = readAnswer(r.answer);
    if (answer) card.answer = answer;
    return card.sources.length || photos.length ? card : null;
}

export function readWebSearches(raw: unknown): WebSearchCard[] {
    return Array.isArray(raw) ? present(raw.map(readCard)) : [];
}

/** How a merged source ranks: how many searches found it, its best place in one, when it was first seen. */
interface Rank { searches: number; best: number; first: number }

function byRank(a: Rank, b: Rank): number {
    const searchedA = a.searches > 0 ? 0 : 1;
    const searchedB = b.searches > 0 ? 0 : 1;
    return searchedA - searchedB || b.searches - a.searches || a.best - b.best || a.first - b.first;
}

export function mergeSearches(searches: readonly WebSearchCard[]): MergedSource[] {
    const byPage = new Map<string, { source: MergedSource; rank: Rank; cards: Set<number> }>();
    searches.forEach((card, c) => {
        // A card without a query holds the pages the answer read by their address: no search found them.
        const searched = !!card.query;
        card.sources.forEach((source, place) => {
            const key = samePage(source.url);
            const held = byPage.get(key);
            if (!held) {
                const rank: Rank = { searches: searched ? 1 : 0, best: place, first: byPage.size };
                byPage.set(key, { source: { ...source, order: 0, queries: card.query ? [card.query] : [] }, rank, cards: new Set([c]) });
                return;
            }
            const seen = held.source;
            if (searched && !held.cards.has(c)) {
                held.cards.add(c);
                held.rank.searches += 1;
            }
            held.rank.best = Math.min(held.rank.best, place);
            if (card.query && !seen.queries.includes(card.query)) seen.queries.push(card.query);
            if (!seen.image && source.image) seen.image = source.image;
            if (!seen.date && source.date) seen.date = source.date;
            if (!seen.snippet && source.snippet) seen.snippet = source.snippet;
        });
    });
    // One icon per site: every source of a site shows the icon one of the searches kept of it.
    const icons = new Map<string, string>();
    for (const card of searches) for (const s of card.sources) if (s.icon && !icons.has(s.host)) icons.set(s.host, s.icon);
    return [...byPage.values()].sort((a, b) => byRank(a.rank, b.rank)).map((entry, order) => {
        const icon = icons.get(entry.source.host);
        return icon ? { ...entry.source, order, icon } : { ...entry.source, order };
    });
}

function dayOf(source: WebSearchSource): number | null {
    if (!source.date) return null;
    const t = Date.parse(`${source.date}T00:00:00Z`);
    return Number.isFinite(t) ? t : null;
}

export function isFiltered(filter: WebResultsFilter): boolean {
    return !!filter.text.trim() || filter.hosts.length > 0 || filter.queries.length > 0 || filter.withPhoto || filter.pdfOnly || filter.period !== 'all';
}

function matchesText(source: WebSearchSource, needle: string): boolean {
    if (!needle) return true;
    return [source.title, source.site, source.host, source.snippet].some((v) => !!v && v.toLowerCase().includes(needle));
}

export function filterSources<T extends MergedSource>(sources: readonly T[], filter: WebResultsFilter, now: number): T[] {
    const needle = filter.text.trim().toLowerCase();
    const days = PERIOD_DAYS[filter.period];
    const since = days ? now - days * DAY_MS : null;
    return sources.filter((s) => {
        if (!matchesText(s, needle)) return false;
        if (filter.hosts.length && !filter.hosts.includes(s.host)) return false;
        if (filter.queries.length && !s.queries.some((q) => filter.queries.includes(q))) return false;
        if (filter.withPhoto && !s.image) return false;
        if (filter.pdfOnly && s.kind !== 'pdf') return false;
        if (since !== null) {
            const day = dayOf(s);
            if (day === null || day < since) return false;
        }
        return true;
    });
}

function byDate(newestFirst: boolean) {
    return (a: MergedSource, b: MergedSource): number => {
        const da = dayOf(a);
        const db = dayOf(b);
        if (da === null || db === null) return da === db ? a.order - b.order : da === null ? 1 : -1;
        return da === db ? a.order - b.order : newestFirst ? db - da : da - db;
    };
}

export function sortSources<T extends MergedSource>(sources: readonly T[], sort: WebResultsSort): T[] {
    const list = [...sources];
    if (sort === 'newest' || sort === 'oldest') return list.sort(byDate(sort === 'newest'));
    if (sort === 'site') return list.sort((a, b) => a.host.localeCompare(b.host) || a.order - b.order);
    return list.sort((a, b) => a.order - b.order);
}

export function siteCounts(sources: readonly WebSearchSource[]): Array<{ host: string; count: number }> {
    const counts = new Map<string, number>();
    for (const s of sources) if (s.host) counts.set(s.host, (counts.get(s.host) ?? 0) + 1);
    return [...counts.entries()].map(([host, count]) => ({ host, count })).sort((a, b) => b.count - a.count || a.host.localeCompare(b.host));
}

export function photosOf(searches: readonly WebSearchCard[]): WebSearchPhoto[] {
    const seen = new Set<string>();
    const out: WebSearchPhoto[] = [];
    const add = (photo: WebSearchPhoto) => {
        if (seen.has(photo.url)) return;
        seen.add(photo.url);
        out.push(photo);
    };
    for (const source of mergeSearches(searches)) {
        if (source.image) add({ url: source.image.url, title: source.title, host: source.host, pageUrl: source.url, width: source.image.width, height: source.image.height });
    }
    for (const card of searches) for (const photo of card.photos ?? []) add(photo);
    return out;
}

export function photoSite(photo: WebSearchPhoto): string {
    if (photo.host || !photo.pageUrl) return photo.host ?? '';
    try {
        const host = new URL(photo.pageUrl).hostname;
        return host.startsWith('www.') ? host.slice(4) : host;
    } catch {
        return '';
    }
}

export function summaryOf(searches: readonly WebSearchCard[]): WebResultsSummary {
    const sources = mergeSearches(searches);
    const hosts: string[] = [];
    for (const s of sources) if (s.host && !hosts.includes(s.host) && hosts.length < 3) hosts.push(s.host);
    const queries: string[] = [];
    for (const card of searches) if (card.query && !queries.includes(card.query)) queries.push(card.query);
    return {
        sources: sources.length,
        photos: photosOf(searches).length,
        hosts,
        queries,
        hasDates: sources.some((s) => dayOf(s) !== null),
        hasPdf: sources.some((s) => s.kind === 'pdf'),
        hasSourcePhotos: sources.some((s) => !!s.image),
        answer: searches.find((c) => c.answer)?.answer ?? null,
    };
}

/** What the full list can be narrowed and ordered by. Empty: the control would change nothing, so it is not drawn. */
export interface WebResultsControls {
    /** A text filter: for a list too long to read at a glance. */
    text: boolean;
    /** The searches, when there were two or more, with how many sources each found. */
    queries: Array<{ query: string; count: number }>;
    /** The sites, when some site has more than one source. */
    sites: Array<{ host: string; count: number }>;
    /** 'all' and the periods that keep some sources and drop others. */
    periods: WebResultsPeriod[];
    /** 'relevance' and the other orders that can differ from it. */
    sorts: WebResultsSort[];
    withPhoto: boolean;
    pdf: boolean;
}

const TEXT_FILTER_FROM = 7;
const PERIODS: readonly WebResultsPeriod[] = ['week', 'month', 'year'];

function some(count: number, total: number): boolean {
    return count > 0 && count < total;
}

function queryCounts(sources: readonly MergedSource[]): Array<{ query: string; count: number }> {
    const counts = new Map<string, number>();
    for (const s of sources) for (const q of s.queries) counts.set(q, (counts.get(q) ?? 0) + 1);
    return counts.size > 1 ? [...counts.entries()].map(([query, count]) => ({ query, count })) : [];
}

function usefulPeriods(sources: readonly MergedSource[], now: number): WebResultsPeriod[] {
    const out: WebResultsPeriod[] = [];
    let last = 0;
    for (const period of PERIODS) {
        const kept = filterSources(sources, { ...EMPTY_FILTER, period }, now).length;
        if (some(kept, sources.length) && kept !== last) out.push(period);
        last = kept;
    }
    return out.length ? ['all', ...out] : [];
}

export function controlsOf(sources: readonly MergedSource[], now: number): WebResultsControls {
    const total = sources.length;
    const days = sources.map(dayOf).filter((d): d is number => d !== null);
    const sites = siteCounts(sources);
    const repeated = sites.length > 1 && sites.length < total;
    const sorts: WebResultsSort[] = [];
    if (new Set(days).size > 1) sorts.push('newest', 'oldest');
    if (repeated) sorts.push('site');
    return {
        text: total >= TEXT_FILTER_FROM,
        queries: queryCounts(sources),
        sites: repeated ? sites : [],
        periods: days.length > 1 ? usefulPeriods(sources, now) : [],
        sorts: sorts.length ? ['relevance', ...sorts] : [],
        withPhoto: some(sources.filter((s) => !!s.image).length, total),
        pdf: some(sources.filter((s) => s.kind === 'pdf').length, total),
    };
}

/** Which answer's searches these are: the same while more searches of the answer arrive, another for another answer. */
export function searchesKey(searches: readonly WebSearchCard[]): string {
    const first = searches[0];
    if (!first) return '';
    return [first.searchedAt, first.query, first.sources[0]?.url ?? first.photos?.[0]?.url ?? ''].join('|');
}

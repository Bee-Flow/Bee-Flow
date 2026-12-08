/**
 * The web results card of one search: what the chat draws as the sources of
 * an answer (a row under it, the full list beside the chat) whenever a web
 * search ran in a turn (the sources, the pictures the search kept, Google's
 * quick answer), next to the markdown the model reads.
 *
 *   cardFromPipeline({ query, settings, results, serp, knowledgeImage, now })   the in-process search
 *   cardFromService({ query, modeUsed, results, data, images, now })             the search service's answer
 *   cardFromImages(query, rows, now)                                              an image search
 *   addWebSearch(list, card)       the turn's cards, within WEB_SEARCH_CARD_MAX_SOURCES: the card as added (or, for a
 *                                  search the list holds, as updated with the pictures it lacked), or null
 *   withPictures(card, images)     the card with a kept picture for the sources that had none (keyed by the source's url)
 *   handCard(onResults, card, later?)   give a card to the chat that asked for one, and later its update with the
 *                                  pictures that came after the text; a failure never fails the search
 *   webResultsReceiver(list, send) the chat's side: keep each card (and update) in `list` and show it live
 *   webSearchesSettled(list)       wait for the updates still on their way, before the answer is stored
 *   serpDateToIso(text, now)       Google's date text ("3 days ago", "30 nov. 2026") as yyyy-mm-dd, or null
 *
 * The rules:
 *   - Every field comes from an allow-list of public web metadata: url, title,
 *     host, site name, Google's snippet, a date, "PDF". No score, no page text.
 *   - A picture is only ever the member's own stored copy (/api/storage/file/...):
 *     a third party's picture address is never copied, so the browser never
 *     loads one.
 *   - A source address loses its tracking parameters and fragment, and one card
 *     lists a page once (./pageKey.mts), whichever search route made it.
 *   - Title and snippet are capped; the cards of one answer hold at most
 *     WEB_SEARCH_CARD_MAX_SOURCES sources and photos together (0 = unlimited).
 */

import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import type { StoredImage } from './webImages.mts';
import { normalizeResultUrl, onePerPage, samePageKey } from './pageKey.mts';

const nodeRequire = createRequire(import.meta.url);
const { bestEffort } = nodeRequire('../../utils/bestEffort') as { bestEffort: (label: string, err: unknown) => void };

/** A date is yyyy-mm-dd; `dateText` is Google's own wording when it could not be read as one. */
export interface CardImage { url: string; width: number | null; height: number | null }
export interface WebSearchSource {
    url: string; title: string; host: string; site?: string; snippet?: string;
    date?: string; dateText?: string; kind?: 'pdf'; image?: CardImage;
}
export interface WebSearchPhoto { url: string; title: string; pageUrl?: string; host?: string; width: number | null; height: number | null }
export interface WebSearchAnswer { title?: string; text: string; url?: string }
/** One search's card; the chat clients read it with agent-hub/src/components/chat/webResults/webResultsModel.ts. */
export interface WebSearchCard {
    query: string; mode: 'web' | 'web_fast' | 'images'; recency?: string; searchedAt: string;
    sources: WebSearchSource[]; photos?: WebSearchPhoto[]; answer?: WebSearchAnswer;
}

const TITLE_MAX = 200;
const SNIPPET_MAX = 300;
const SITE_MAX = 120;
const QUERY_MAX = 300;
const ANSWER_MAX = 600;
const DATE_TEXT_MAX = 60;
/** A longer address is dropped like an invalid one, so one odd result cannot swell the stored answer. */
const URL_MAX = 2048;
/** How much of a page's markdown becomes the snippet of a hit the search service sent without one. */
const SERVICE_SNIPPET = 240;
const DAY_MS = 24 * 60 * 60 * 1000;
const OWN_IMAGE = /^\/api\/storage\/file\/[A-Za-z0-9._/-]+$/;

/** WEB_SEARCH_CARD_MAX_SOURCES: sources and photos kept on one answer's cards (default 60, 0 = unlimited). */
export function maxCardEntries(): number {
    return envInt('WEB_SEARCH_CARD_MAX_SOURCES', 60, { min: 0 });
}

function text(value: unknown, max: number): string {
    if (typeof value !== 'string') return '';
    const flat = value.replace(/\s+/g, ' ').trim();
    return flat.length > max ? flat.slice(0, max) : flat;
}

/** A source's address: a web address without tracking parameters and fragment, or ''. */
function sourceUrl(value: unknown): string {
    const url = webUrl(value);
    return url ? normalizeResultUrl(url) : '';
}

function webUrl(value: unknown): string {
    if (typeof value !== 'string' || !value || value.length > URL_MAX) return '';
    try {
        const u = new URL(value);
        return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
    } catch {
        return '';
    }
}

function hostOf(url: string): string {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return host.startsWith('www.') ? host.slice(4) : host;
    } catch {
        return '';
    }
}

/** The member's own stored copy of a picture, or nothing. */
export function ownImageUrl(value: unknown): string {
    return typeof value === 'string' && OWN_IMAGE.test(value) && !value.includes('..') ? value : '';
}

function cardImage(image: StoredImage | null | undefined): CardImage | undefined {
    const url = ownImageUrl(image?.url);
    return url && image ? { url, width: image.width ?? null, height: image.height ?? null } : undefined;
}

function isoDay(t: number): string {
    return new Date(t).toISOString().slice(0, 10);
}

const MONTHS: Readonly<Record<string, number>> = Object.freeze({
    jan: 1, feb: 2, mar: 3, mrt: 3, maa: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12,
});
const UNIT_MS: Readonly<Record<string, number>> = Object.freeze({
    second: 1000, seconde: 1000, seconden: 1000, minute: 60000, minuut: 60000, minuten: 60000, min: 60000, mins: 60000,
    hour: 3600000, uur: 3600000, day: DAY_MS, dag: DAY_MS, dagen: DAY_MS, week: 7 * DAY_MS, weken: 7 * DAY_MS,
});

function relativeDate(words: string[], now: Date): string | null {
    const [count, rawUnit, tail] = words;
    if (words.length !== 3 || !(tail === 'ago' || tail === 'geleden') || !/^\d{1,3}$/.test(count)) return null;
    const n = Number(count);
    const unit = rawUnit.endsWith('s') && !(rawUnit in UNIT_MS) ? rawUnit.slice(0, -1) : rawUnit;
    if (unit in UNIT_MS) return isoDay(now.getTime() - n * UNIT_MS[unit]);
    const months = unit === 'month' || unit === 'maand' || unit === 'maanden' ? n : unit === 'year' || unit === 'jaar' || unit === 'jaren' ? n * 12 : 0;
    if (!months) return null;
    const d = new Date(now.getTime());
    d.setUTCMonth(d.getUTCMonth() - months);
    return isoDay(d.getTime());
}

function calendarDay(year: number, month: number, day: number): string | null {
    if (!year || !month || !day || year < 1990 || year > 2100 || month > 12) return null;
    const t = Date.UTC(year, month - 1, day);
    return new Date(t).getUTCDate() === day ? isoDay(t) : null;
}

function absoluteDate(words: string[]): string | null {
    let year = 0;
    let month = 0;
    let day = 0;
    for (const w of words) {
        if (/^\d{4}$/.test(w)) year = Number(w);
        else if (/^\d{1,2}$/.test(w)) day = Number(w);
        else if (/^[a-z]{3,}$/.test(w) && MONTHS[w.slice(0, 3)]) month = MONTHS[w.slice(0, 3)];
        else return null;
    }
    return calendarDay(year, month, day);
}

/** Google's date text as yyyy-mm-dd: "3 days ago", "3 dagen geleden", "Nov 30, 2026", "30 nov. 2026", "2026-11-30"; else null. */
export function serpDateToIso(raw: unknown, now: Date = new Date()): string | null {
    const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!value || value.length > DATE_TEXT_MAX) return null;
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (iso) return calendarDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    const words = value.split(/[\s,.]+/).filter(Boolean);
    return relativeDate(words, now) ?? absoluteDate(words);
}

/** The plain text of a bit of markdown, cut to about `max` characters on a word. */
export function plainSnippet(markdown: unknown, max: number = SERVICE_SNIPPET): string {
    if (typeof markdown !== 'string') return '';
    const plain = markdown
        .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/[#*_`>|~]+/g, ' ')
        .replace(/-{3,}/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/\s+([.,;:!?])/g, '$1')
        .trim();
    if (plain.length <= max) return plain;
    const cut = plain.slice(0, max);
    const space = cut.lastIndexOf(' ');
    return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trim()}…`;
}

interface SourceFields { url: unknown; title: unknown; site?: unknown; snippet?: unknown; published?: unknown; dateText?: unknown; kind?: unknown; image?: StoredImage | null }

function source(f: SourceFields, now: Date): WebSearchSource | null {
    const url = sourceUrl(f.url);
    const title = text(f.title, TITLE_MAX);
    if (!url || !title) return null;
    const out: WebSearchSource = { url, title, host: hostOf(url) };
    const site = text(f.site, SITE_MAX);
    if (site) out.site = site;
    const snippet = text(f.snippet, SNIPPET_MAX);
    if (snippet) out.snippet = snippet;
    const date = serpDateToIso(f.published, now) || serpDateToIso(f.dateText, now);
    const dateText = text(f.dateText, DATE_TEXT_MAX);
    if (date) out.date = date;
    else if (dateText) out.dateText = dateText;
    if (f.kind === 'pdf') out.kind = 'pdf';
    const image = cardImage(f.image);
    if (image) out.image = image;
    return out;
}

function answerOf(a: { title?: unknown; text?: unknown; url?: unknown } | null | undefined): WebSearchAnswer | undefined {
    const body = text(a?.text, ANSWER_MAX);
    if (!body) return undefined;
    const out: WebSearchAnswer = { text: body };
    const title = text(a?.title, TITLE_MAX);
    if (title) out.title = title;
    const url = webUrl(a?.url);
    if (url) out.url = url;
    return out;
}

function base(query: unknown, mode: WebSearchCard['mode'], now: Date, recency?: unknown): WebSearchCard {
    const card: WebSearchCard = { query: text(query, QUERY_MAX), mode, searchedAt: now.toISOString(), sources: [] };
    if (typeof recency === 'string' && recency) card.recency = recency;
    return card;
}

function present<T>(list: Array<T | null>): T[] {
    return list.filter((x): x is T => x !== null);
}

type PipelineHit = { title?: unknown; url?: unknown; snippet?: unknown; date?: unknown; siteName?: unknown; published?: unknown; kind?: unknown; keptImage?: StoredImage | null };
type Featured = { title?: unknown; text?: unknown; url?: unknown } | null | undefined;

/** The knowledge panel's stored picture as a photo, or null. */
function panelPhoto(knowledge: Featured, image: StoredImage | null | undefined, query: string): WebSearchPhoto | null {
    const panel = cardImage(image);
    if (!panel || !image) return null;
    const photo: WebSearchPhoto = { url: panel.url, title: text(knowledge?.title, TITLE_MAX) || query, width: panel.width, height: panel.height };
    if (image.host) photo.host = image.host;
    const page = webUrl(knowledge?.url);
    if (page) photo.pageUrl = page;
    return photo;
}

/** The card of a search that ran in this process (integrations/nodeSearchTools.js). */
export function cardFromPipeline({ query, settings, results, serp, knowledgeImage = null, now = new Date() }: {
    query: string; settings: { searchMode: string; recency?: string | null }; results: PipelineHit[];
    serp: { answer?: Featured; knowledge?: Featured }; knowledgeImage?: StoredImage | null; now?: Date;
}): WebSearchCard {
    const card = base(query, settings.searchMode === 'web_fast' ? 'web_fast' : 'web', now, settings.recency);
    card.sources = onePerPage(present(results.map((r) => source({
        url: r.url, title: r.title, site: r.siteName, snippet: r.snippet, published: r.published, dateText: r.date, kind: r.kind, image: r.keptImage,
    }, now))));
    const answer = answerOf(serp.answer) || answerOf(serp.knowledge);
    if (answer) card.answer = answer;
    const panel = panelPhoto(serp.knowledge, knowledgeImage, card.query);
    if (panel) card.photos = [panel];
    return card;
}

type ServiceHit = { title?: unknown; url?: unknown; markdown?: unknown; metadata?: { site?: unknown; published?: unknown; kind?: unknown } };

/** The card of the search service's answer (integrations/agentSearchTools.js): pictures keyed by the hit's index. */
export function cardFromService({ query, modeUsed, results, data, images = new Map(), now = new Date() }: {
    query: string; modeUsed: string; results: ServiceHit[]; data: { answer?: Featured; knowledge?: Featured };
    images?: Map<string, StoredImage>; now?: Date;
}): WebSearchCard {
    const card = base(query, modeUsed === 'web_fast' ? 'web_fast' : 'web', now);
    card.sources = onePerPage(present(results.map((r, i) => source({
        url: r.url, title: r.title, site: r.metadata?.site, snippet: plainSnippet(r.markdown), published: r.metadata?.published,
        kind: r.metadata?.kind, image: images.get(String(i)),
    }, now))));
    const answer = answerOf(data.answer) || answerOf(data.knowledge);
    if (answer) card.answer = answer;
    const panel = panelPhoto(data.knowledge, images.get('knowledge'), card.query);
    if (panel) card.photos = [panel];
    return card;
}

type ImageRow = { found: { title?: unknown; link?: unknown; domain?: unknown }; kept: StoredImage };

/** The card of an image search (integrations/imageSearch.mts): photos only. */
export function cardFromImages(query: string, rows: ImageRow[], now: Date = new Date()): WebSearchCard {
    const card = base(query, 'images', now);
    card.photos = present(rows.map(({ found, kept }) => {
        const image = cardImage(kept);
        if (!image) return null;
        const photo: WebSearchPhoto = { url: image.url, title: text(found.title, TITLE_MAX) || card.query, width: image.width, height: image.height };
        const page = webUrl(found.link);
        if (page) photo.pageUrl = page;
        const host = text(found.domain, SITE_MAX) || (page ? hostOf(page) : '');
        if (host) photo.host = host;
        return photo;
    }));
    return card;
}

function entries(card: WebSearchCard): number {
    return card.sources.length + (card.photos?.length ?? 0);
}

function sameSearch(a: WebSearchCard, b: WebSearchCard): boolean {
    return a.mode === b.mode && (a.recency ?? '') === (b.recency ?? '') && a.query.toLowerCase() === b.query.toLowerCase();
}

/** The pictures of `card`'s sources that `held` lacks, set on `held` in place; whether any was. */
function mergePictures(held: WebSearchCard, card: WebSearchCard): boolean {
    const byPage = new Map(card.sources.filter((s) => s.image).map((s) => [samePageKey(s.url), s.image as CardImage]));
    let changed = false;
    for (const s of held.sources) {
        const image = s.image ? undefined : byPage.get(samePageKey(s.url));
        if (image) {
            s.image = image;
            changed = true;
        }
    }
    return changed;
}

/**
 * Add a search's card to the turn's list: the card as added (cut when it
 * crosses the cap), or null (nothing added) for an empty card or a full list.
 * For a search the list already holds (asked again in the same turn, or the
 * update with the pictures that came late) the held card takes the pictures
 * its sources lacked: the held card when it changed, else null.
 */
export function addWebSearch(list: WebSearchCard[], card: WebSearchCard | null | undefined): WebSearchCard | null {
    if (!card || entries(card) === 0) return null;
    const held = list.find((c) => sameSearch(c, card));
    if (held) return mergePictures(held, card) ? held : null;
    const cap = maxCardEntries();
    const left = cap === 0 ? Infinity : cap - list.reduce((n, c) => n + entries(c), 0);
    if (left <= 0) return null;
    let added = card;
    if (entries(card) > left) {
        const sources = card.sources.slice(0, left);
        const photos = (card.photos ?? []).slice(0, left - sources.length);
        added = { ...card, sources };
        if (photos.length) added.photos = photos;
        else delete added.photos;
    }
    list.push(added);
    return added;
}

/**
 * The card with the kept pictures of its sources that had none, keyed by the source's address (any spelling of the
 * same page); the same card when none.
 */
export function withPictures(card: WebSearchCard, images: Map<string, StoredImage>): WebSearchCard {
    const byPage = new Map<string, StoredImage>();
    for (const [key, image] of images) {
        const page = samePageKey(key);
        if (page && !byPage.has(page)) byPage.set(page, image);
    }
    let changed = false;
    const sources = card.sources.map((s) => {
        const image = s.image ? undefined : cardImage(images.get(s.url) ?? byPage.get(samePageKey(s.url)));
        if (!image) return s;
        changed = true;
        return { ...s, image };
    });
    return changed ? { ...card, sources } : card;
}

/** A card, and maybe the promise of its update with the pictures that came after the text (null: none came). */
export type OnWebResults = (card: WebSearchCard, later?: Promise<WebSearchCard | null>) => void;

/** Give a search's card to the chat that asked for one. A failing receiver never fails the search. */
export function handCard(onResults: OnWebResults | null | undefined, card: WebSearchCard | null | undefined, later?: Promise<WebSearchCard | null> | null): void {
    if (!onResults || !card) return;
    try {
        if (later) onResults(card, later);
        else onResults(card);
    } catch (err) {
        bestEffort('core/webSearch/searchCard:handCard', err);
    }
}

/** The updates still on their way, per turn's list. */
const PENDING = new WeakMap<WebSearchCard[], Set<Promise<void>>>();

/**
 * The chat's receiver: each card joins `list` (the cards stored with the answer) and is shown with `send`; an update
 * with late pictures changes the held card and is shown again (the client puts it in place of the card it has).
 */
export function webResultsReceiver(list: WebSearchCard[], send: (card: WebSearchCard) => void): OnWebResults {
    return (card, later) => {
        const added = addWebSearch(list, card);
        if (added) send(added);
        if (!later) return;
        const pending = PENDING.get(list) ?? new Set<Promise<void>>();
        PENDING.set(list, pending);
        const done: Promise<void> = later.then((update) => {
            const merged = addWebSearch(list, update);
            if (merged) send(merged);
        }).catch((err: unknown) => bestEffort('core/webSearch/searchCard:later', err)).finally(() => pending.delete(done));
        pending.add(done);
    };
}

/** Wait for the late pictures of the turn's searches (each has its own deadline), so the stored answer has them. */
export async function webSearchesSettled(list: WebSearchCard[] | null | undefined): Promise<void> {
    const pending = list ? PENDING.get(list) : undefined;
    if (pending?.size) await Promise.allSettled([...pending]);
}

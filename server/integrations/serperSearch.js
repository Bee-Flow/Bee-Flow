// @typecheck strict
'use strict';

/**
 * Google results through Serper.dev, for the CPU web search
 * (integrations/nodeSearchTools.js). Besides the organic hits Serper answers
 * what Google shows above them: the answer box and the knowledge panel, which
 * often hold the one fact a question needs, and the date Google shows for a
 * hit, which tells the model how fresh it is.
 *
 *   serperSearch({ query, num, recency }, { apiKey }) → SerpResponse
 *     recency 'day' | 'week' | 'month' | 'year' limits the hits to that period;
 *     more than ten hits are fetched as a second page.
 *   normalizeResultUrl(url)   the address without tracking parameters and fragment
 * The same page is listed once (www or not, a trailing slash or not), and one
 * site gives at most MAX_PER_HOST hits.
 */

const { fetchFixedEndpoint } = require('../utils/fixedEndpointFetch.mts');
const { fallback } = require('../utils/bestEffort');

const SERPER_URL = 'https://google.serper.dev/search';
const SERPER_TIMEOUT_MS = 12000;
/** @type {Readonly<Record<string, string>>} */
const RECENCY_TBS = Object.freeze({ day: 'qdr:d', week: 'qdr:w', month: 'qdr:m', year: 'qdr:y' });
const RECENCY_VALUES = Object.freeze(Object.keys(RECENCY_TBS));
const TRACKING_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid', 'mc_cid', 'mc_eid', 'ref', 'srsltid'];
/** At most this many hits from one site, so one site cannot fill the whole answer. */
const MAX_PER_HOST = 3;
/** Hits per Serper request: one search credit (a larger `num` is billed as two). */
const PAGE_SIZE = 10;

/**
 * @typedef {{ title: string, url: string, snippet: string, date: string, position: number, host: string }} SerpHit
 * @typedef {{ title: string, text: string, url: string }} SerpAnswer
 * @typedef {{ hits: SerpHit[], answer: SerpAnswer | null, knowledge: SerpAnswer | null, questions: string[] }} SerpResponse
 * @typedef {(url: string, init: Record<string, unknown>) => Promise<Response>} SerpFetch
 */

/**
 * The address without tracking parameters and fragment: what is fetched and cited.
 * @param {unknown} raw
 */
function normalizeResultUrl(raw) {
    let u;
    try { u = new URL(String(raw || '')); } catch (_) { return ''; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    u.hash = '';
    for (const p of TRACKING_PARAMS) u.searchParams.delete(p);
    return u.toString();
}

/**
 * The same page under its spellings (www or not, a trailing slash or not).
 * @param {string} url  already normalised
 */
function samePageKey(url) {
    const u = new URL(url);
    const host = u.hostname.startsWith('www.') ? u.hostname.slice(4) : u.hostname;
    const path = u.pathname.length > 1 && u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : u.pathname;
    return `${host}${path}${u.search}`;
}

/** @param {string} url */
function hostOf(url) {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return host.startsWith('www.') ? host.slice(4) : host;
    } catch (_) {
        return '';
    }
}

/** @param {unknown} v */
const str = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * Organic hits, then top stories, without the same page twice and with at most
 * MAX_PER_HOST from one site.
 * @param {Record<string, any>} data
 * @param {number} num
 * @returns {SerpHit[]}
 */
function hitsOf(data, num) {
    const organic = Array.isArray(data.organic) ? data.organic : [];
    const stories = Array.isArray(data.topStories) ? data.topStories : [];
    /** @type {SerpHit[]} */
    const hits = [];
    const seen = new Set();
    /** @type {Map<string, number>} */
    const perHost = new Map();
    for (const r of [...organic, ...stories]) {
        const url = normalizeResultUrl(r?.link);
        if (!url || seen.has(samePageKey(url))) continue;
        const host = hostOf(url);
        if ((perHost.get(host) || 0) >= MAX_PER_HOST) continue;
        seen.add(samePageKey(url));
        perHost.set(host, (perHost.get(host) || 0) + 1);
        hits.push({
            title: str(r.title) || 'Untitled',
            url,
            snippet: str(r.snippet) || (str(r.source) ? `${str(r.source)} (news)` : ''),
            date: str(r.date),
            position: hits.length + 1,
            host,
        });
        if (hits.length >= num) break;
    }
    return hits;
}

/**
 * The answer box: a direct answer Google shows above the hits.
 * @param {unknown} raw
 * @returns {SerpAnswer | null}
 */
function answerBoxOf(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const box = /** @type {Record<string, any>} */ (raw);
    const highlighted = Array.isArray(box.snippetHighlighted) ? box.snippetHighlighted.map(str).join(' ') : '';
    const text = str(box.answer) || str(box.snippet) || highlighted;
    return text ? { title: str(box.title), text: text.slice(0, 1200), url: normalizeResultUrl(box.link) } : null;
}

/**
 * The knowledge panel: what an entity is, and its main facts.
 * @param {unknown} raw
 * @returns {SerpAnswer | null}
 */
function knowledgeOf(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const kg = /** @type {Record<string, any>} */ (raw);
    const attributes = kg.attributes && typeof kg.attributes === 'object' ? Object.entries(kg.attributes).slice(0, 8) : [];
    const facts = [str(kg.type), str(kg.description), ...attributes.map(([k, v]) => (str(v) ? `${k}: ${str(v)}` : ''))].filter(Boolean);
    if (!facts.length) return null;
    return { title: str(kg.title), text: facts.join('\n').slice(0, 1500), url: normalizeResultUrl(kg.descriptionLink || kg.website) };
}

/**
 * The error without its text for the log: Serper's answer can repeat the query.
 * @param {unknown} e
 */
function withoutText(e) {
    const err = /** @type {{ status?: number, name?: string }} */ (e || {});
    return new Error(err.status ? `Serper HTTP ${err.status}` : (err.name || 'Error'));
}

/**
 * One page of Google results.
 * @param {Record<string, unknown>} body
 * @param {{ apiKey: string, doFetch: SerpFetch }} opts
 * @returns {Promise<Record<string, any>>}
 */
async function fetchPage(body, { apiKey, doFetch }) {
    const res = await doFetch(SERPER_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-KEY': apiKey },
        body: JSON.stringify(body),
        timeoutMs: SERPER_TIMEOUT_MS,
    });
    if (!res.ok) {
        const txt = await res.text();
        throw Object.assign(new Error(`Serper ${res.status}: ${txt.slice(0, 300)}`), { status: res.status });
    }
    return /** @type {Record<string, any>} */ (await res.json());
}

/**
 * Pages of PAGE_SIZE: Google stopped serving more than ten hits per request
 * (September 2025) and Serper bills a larger `num` as two searches, so a
 * request asks ten (the margin for the dedupe is free up to there) and a
 * second page only when more than ten hits are wanted. The featured answers
 * come from the first page; a second page that fails costs only its hits.
 * @param {{ query: string, num: number, recency?: string | null }} q
 * @param {{ apiKey: string, fetchImpl?: SerpFetch }} opts
 * @returns {Promise<SerpResponse>}
 */
async function serperSearch({ query, num, recency = null }, { apiKey, fetchImpl }) {
    if (!apiKey) throw new Error('Serper API key not configured');
    /** @type {Record<string, unknown>} */
    const body = { q: query, num: PAGE_SIZE };
    if (recency && RECENCY_TBS[recency]) body.tbs = RECENCY_TBS[recency];
    const doFetch = fetchImpl || ((/** @type {string} */ url, /** @type {Record<string, unknown>} */ init) => fetchFixedEndpoint(url, init));
    const [data, second] = await Promise.all([
        fetchPage(body, { apiKey, doFetch }),
        num > PAGE_SIZE ? fetchPage({ ...body, page: 2 }, { apiKey, doFetch }).catch((e) => fallback('integrations/serperSearch:page2', withoutText(e), null)) : null,
    ]);
    const organic = [...(Array.isArray(data.organic) ? data.organic : []), ...(Array.isArray(second?.organic) ? second.organic : [])];
    const questions = (Array.isArray(data.peopleAlsoAsk) ? data.peopleAlsoAsk : []).map((q) => str(q?.question)).filter(Boolean).slice(0, 4);
    return { hits: hitsOf({ ...data, organic }, num), answer: answerBoxOf(data.answerBox), knowledge: knowledgeOf(data.knowledgeGraph), questions };
}

module.exports = {
    serperSearch,
    normalizeResultUrl,
    RECENCY_VALUES,
    _internals: { hitsOf, answerBoxOf, knowledgeOf, hostOf, MAX_PER_HOST, PAGE_SIZE },
};

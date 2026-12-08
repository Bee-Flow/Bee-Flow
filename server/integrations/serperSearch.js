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
 *   serperImages({ query, num }, { apiKey }) → SerpImage[]
 *     Google Images through Serper's image endpoint: one request (one credit).
 *   normalizeResultUrl(url)   the address without tracking parameters and fragment
 * A hit, a top story and the knowledge panel carry Google's picture of it
 * (`image`: absolute https, else ''), downloaded later only for a member who
 * may keep it (core/webSearch/webImages.mts).
 * The same page is listed once (core/webSearch/pageKey.mts: www or not, a
 * trailing slash or not, tracking parameters or not), one site gives at most
 * WEB_SEARCH_MAX_PER_HOST hits, and hits on social networks and short-video
 * pages go below the others (core/webSearch/hostRules.mts) before the hits are
 * cut to the number asked, so the pages read for the answer are the
 * informative ones.
 */

const { fetchFixedEndpoint } = require('../utils/fixedEndpointFetch.mts');
const { fallback } = require('../utils/bestEffort');
const { httpsImageUrl } = require('../core/webSearch/imageUrl.mts');
const { normalizeResultUrl, samePageKey, resultHost: hostOf } = require('../core/webSearch/pageKey.mts');
const { maxPerHost, demoteLowValue } = require('../core/webSearch/hostRules.mts');

const SERPER_URL = 'https://google.serper.dev/search';
const SERPER_IMAGES_URL = 'https://google.serper.dev/images';
const SERPER_TIMEOUT_MS = 12000;
/** @type {Readonly<Record<string, string>>} */
const RECENCY_TBS = Object.freeze({ day: 'qdr:d', week: 'qdr:w', month: 'qdr:m', year: 'qdr:y' });
const RECENCY_VALUES = Object.freeze(Object.keys(RECENCY_TBS));
/** Hits per Serper request: one search credit (a larger `num` is billed as two). */
const PAGE_SIZE = 10;

/**
 * @typedef {{ title: string, url: string, snippet: string, date: string, position: number, host: string, image: string }} SerpHit
 * @typedef {{ title: string, text: string, url: string, image?: string, direct?: boolean }} SerpAnswer
 * @typedef {{ title: string, imageUrl: string, thumbnailUrl: string, width: number | null, height: number | null,
 *   source: string, domain: string, link: string }} SerpImage
 * @typedef {{ hits: SerpHit[], answer: SerpAnswer | null, knowledge: SerpAnswer | null, questions: string[] }} SerpResponse
 * @typedef {(url: string, init: Record<string, unknown>) => Promise<Response>} SerpFetch
 */

/** @param {unknown} v */
const str = (v) => (typeof v === 'string' ? v.trim() : '');

/** Whether a site already has its share of the results (0 = no limit). @param {Map<string, number>} perHost @param {string} host @param {number} perSite */
const siteFull = (perHost, host, perSite) => perSite > 0 && (perHost.get(host) || 0) >= perSite;

/**
 * Organic hits, then top stories, without the same page twice, with at most
 * WEB_SEARCH_MAX_PER_HOST from one site (0 = no limit), the demoted hosts
 * below the others, then cut to `num`; `position` is the place in that order.
 * @param {Record<string, any>} data
 * @param {number} num
 * @param {{ oneSite?: boolean }} [opts]
 * @returns {SerpHit[]}
 */
function hitsOf(data, num, { oneSite = false } = {}) {
    const organic = Array.isArray(data.organic) ? data.organic : [];
    const stories = Array.isArray(data.topStories) ? data.topStories : [];
    // A search inside one site ("site:example.org …") wants that site's pages: the limit per site does not apply.
    const perSite = oneSite ? 0 : maxPerHost();
    /** @type {Omit<SerpHit, 'position'>[]} */
    const found = [];
    const seen = new Set();
    /** @type {Map<string, number>} */
    const perHost = new Map();
    for (const r of [...organic, ...stories]) {
        const url = normalizeResultUrl(r?.link);
        if (!url || seen.has(samePageKey(url))) continue;
        const host = hostOf(url);
        if (siteFull(perHost, host, perSite)) continue;
        seen.add(samePageKey(url));
        perHost.set(host, (perHost.get(host) || 0) + 1);
        found.push({
            title: str(r.title) || 'Untitled',
            url,
            snippet: str(r.snippet) || (str(r.source) ? `${str(r.source)} (news)` : ''),
            date: str(r.date),
            host,
            image: httpsImageUrl(r.imageUrl),
        });
    }
    return demoteLowValue(found, (h) => h.url).slice(0, num).map((h, i) => ({ ...h, position: i + 1 }));
}

/**
 * The answer box: what Google shows above the hits. `direct` marks an answer Google gives itself (a figure, a date,
 * a conversion); without it the box is a passage quoted from one page, which answers less than the pages do.
 * @param {unknown} raw
 * @returns {SerpAnswer | null}
 */
function answerBoxOf(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const box = /** @type {Record<string, any>} */ (raw);
    const highlighted = Array.isArray(box.snippetHighlighted) ? box.snippetHighlighted.map(str).join(' ') : '';
    const text = str(box.answer) || str(box.snippet) || highlighted;
    if (!text) return null;
    const answer = { title: str(box.title), text: text.slice(0, 1200), url: normalizeResultUrl(box.link) };
    return str(box.answer) ? { ...answer, direct: true } : answer;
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
    return {
        title: str(kg.title), text: facts.join('\n').slice(0, 1500), url: normalizeResultUrl(kg.descriptionLink || kg.website),
        image: httpsImageUrl(kg.imageUrl),
    };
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
 * @param {{ apiKey: string, doFetch: SerpFetch, endpoint?: string }} opts
 * @returns {Promise<Record<string, any>>}
 */
async function fetchPage(body, { apiKey, doFetch, endpoint = SERPER_URL }) {
    const res = await doFetch(endpoint, {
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
    return { hits: hitsOf({ ...data, organic }, num, { oneSite: query.toLowerCase().includes('site:') }), answer: answerBoxOf(data.answerBox), knowledge: knowledgeOf(data.knowledgeGraph), questions };
}

/** @param {unknown} v */
const dim = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : null);

/**
 * The pictures of an image search, with an https address to download.
 * @param {Record<string, any>} data @param {number} num
 * @returns {SerpImage[]}
 */
function imagesOf(data, num) {
    const rows = Array.isArray(data.images) ? data.images : [];
    /** @type {SerpImage[]} */
    const out = [];
    for (const r of rows) {
        const imageUrl = httpsImageUrl(r?.imageUrl);
        const thumbnailUrl = httpsImageUrl(r?.thumbnailUrl);
        if (!imageUrl && !thumbnailUrl) continue;
        const link = normalizeResultUrl(r.link);
        out.push({
            title: str(r.title) || 'Untitled', imageUrl, thumbnailUrl, width: dim(r.imageWidth), height: dim(r.imageHeight),
            source: str(r.source), domain: str(r.domain) || hostOf(link), link,
        });
        if (out.length >= num) break;
    }
    return out;
}

/**
 * Google Images: one request (`num` up to PAGE_SIZE, one credit).
 * @param {{ query: string, num: number }} q
 * @param {{ apiKey: string, fetchImpl?: SerpFetch }} opts
 * @returns {Promise<SerpImage[]>}
 */
async function serperImages({ query, num }, { apiKey, fetchImpl }) {
    if (!apiKey) throw new Error('Serper API key not configured');
    const want = Math.min(Math.max(1, Math.floor(num) || 1), PAGE_SIZE);
    const doFetch = fetchImpl || ((/** @type {string} */ url, /** @type {Record<string, unknown>} */ init) => fetchFixedEndpoint(url, init));
    const data = await fetchPage({ q: query, num: want }, { apiKey, doFetch, endpoint: SERPER_IMAGES_URL }).catch((e) => { throw withoutText(e); });
    return imagesOf(data, want);
}

module.exports = {
    serperSearch,
    serperImages,
    normalizeResultUrl,
    samePageKey,
    RECENCY_VALUES,
    _internals: { hitsOf, answerBoxOf, knowledgeOf, imagesOf, hostOf, PAGE_SIZE },
};

/**
 * What one agent_search call asks, and how deep the server searches for it.
 *
 *   searchQueries(args)     the queries of a call: `query` and the further ones in `queries`, trimmed, each
 *                           once, at most maxQueriesPerCall()
 *   searchQueryText(args)   every query the call names as one text, for the guards that check what leaves
 *                           Bee Flow: also the ones past the cap, so a guard never reads less than is sent
 *   maxQueriesPerCall()     WEB_SEARCH_MAX_QUERIES
 *   defaultResults() / defaultPages() / defaultPageChars()
 *                           results per query, pages read per query and characters per read page when the
 *                           administrator stored no search defaults (WEB_SEARCH_DEFAULT_*)
 *   storableDepth()         those three as the settings page shows them (routes/ai/config/integrations.js)
 *   CITATION_NOTE           the closing line of every search result the model reads
 *
 * The model chooses the queries and the period, nothing about the depth of a search: a model that may choose
 * picks the cheapest search and then searches again and again, each time a full model round.
 */

import { envInt } from '../../utils/envNumber.mts';

/** WEB_SEARCH_MAX_QUERIES: the queries one agent_search call may carry (default 4, 0 = no limit). */
export function maxQueriesPerCall(): number {
    return envInt('WEB_SEARCH_MAX_QUERIES', 4, { min: 0 });
}

/**
 * The search tool's words about several queries in one call. With one query per call (WEB_SEARCH_MAX_QUERIES=1)
 * the tool has no `queries` (`single`) and its description does not name it.
 */
export function queryRule(): { single: boolean; more: string; rule: string } {
    const max = maxQueriesPerCall();
    const more = max > 0 ? `up to ${Math.max(max - 1, 1)} more` : 'more';
    if (max === 1) {
        return { single: true, more, rule: 'ONE CALL IS NORMALLY ENOUGH: the best pages of the query are read and their matching passages returned. Call again only when something essential is still missing, never to repeat a search.' };
    }
    return {
        single: false, more,
        rule: `ONE CALL PER QUESTION: put every search the question needs in this one call: the first in "query", the others (${more}) in "queries": the other parts of the question, the other things to compare, a second wording. They run at the same time and come back as one result. For every query the best pages are read and their matching passages returned, so one call is normally enough: call again only when something essential is still missing, never to repeat a search.`,
    };
}

/** WEB_SEARCH_DEFAULT_RESULTS: results per query (default 8, 1 to 10: ten is one page of Google results). */
export function defaultResults(): number {
    return envInt('WEB_SEARCH_DEFAULT_RESULTS', 8, { min: 1, max: 10 });
}

/** WEB_SEARCH_DEFAULT_PAGES: the best pages read per query (default 4, at most 5; 0 = none, snippets only). */
export function defaultPages(): number {
    return envInt('WEB_SEARCH_DEFAULT_PAGES', 4, { min: 0, max: 5 });
}

/** WEB_SEARCH_DEFAULT_PAGE_CHARS: characters of matching passages per read page (default 3000, 200 to 20000). */
export function defaultPageChars(): number {
    return envInt('WEB_SEARCH_DEFAULT_PAGE_CHARS', 3000, { min: 200, max: 20000 });
}

/**
 * The depth of a web search while the administrator stored nothing, within what the settings page can store
 * (at least one page, 500 to 5000 characters): what that page shows, so saving it changes nothing.
 */
export function storableDepth(): { results: number; pages: number; pageChars: number } {
    return { results: defaultResults(), pages: Math.max(defaultPages(), 1), pageChars: Math.min(Math.max(defaultPageChars(), 500), 5000) };
}

/** `queries` as the model sent it: a list, one query, or a list written as JSON text. */
function listed(value: unknown): unknown[] {
    if (Array.isArray(value)) return value;
    if (typeof value !== 'string') return [];
    const text = value.trim();
    if (!text.startsWith('[')) return [text];
    try {
        const parsed: unknown = JSON.parse(text);
        return Array.isArray(parsed) ? parsed : [text];
    } catch {
        return [text];
    }
}

/** Every query a call names, trimmed and each once. */
function namedQueries(args: unknown): string[] {
    const a = (args && typeof args === 'object' ? args : {}) as { query?: unknown; queries?: unknown };
    const out: string[] = [];
    const seen = new Set<string>();
    for (const q of [a.query, ...listed(a.queries)]) {
        const text = typeof q === 'string' ? q.trim() : '';
        if (!text || seen.has(text.toLowerCase())) continue;
        seen.add(text.toLowerCase());
        out.push(text);
    }
    return out;
}

export function searchQueries(args: unknown): string[] {
    const named = namedQueries(args);
    const max = maxQueriesPerCall();
    return max > 0 ? named.slice(0, max) : named;
}

export function searchQueryText(args: unknown): string {
    return namedQueries(args).join('\n');
}

export const CITATION_NOTE = 'Only cite URLs listed above. Never invent URLs. Put the link of a source directly after the claim it supports, '
    + 'as a markdown link whose text is the site name, e.g. "The law takes effect on 1 July ([Rijksoverheid](https://…)).", '
    + 'or use the links of a card when you show the results as one. Do not end the answer with a list of sources: the sources are shown under the answer.';

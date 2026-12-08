import type { SseHandlerMap } from '../handlerTypes';

/** A card with something to show: sources or photos. The card reads it strictly when it draws (components/chat/webResults). */
function hasEntries(search: unknown): search is Record<string, unknown> {
    if (!search || typeof search !== 'object' || Array.isArray(search)) return false;
    const { sources, photos } = search as { sources?: unknown; photos?: unknown };
    return Array.isArray(sources) && (sources.length > 0 || (Array.isArray(photos) && photos.length > 0));
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The same search as the server counts it (searchCard.mts sameSearch): query in any case, mode and period. */
function sameSearch(a: unknown, b: Record<string, unknown>): boolean {
    if (!a || typeof a !== 'object') return false;
    const held = a as Record<string, unknown>;
    return text(held.mode) === text(b.mode) && text(held.recency) === text(b.recency) && text(held.query).toLowerCase() === text(b.query).toLowerCase();
}

/** The card in place of the one of the same search (an update with the pictures that came later), else at the end. */
function withWebSearch(list: unknown[] | undefined, search: Record<string, unknown>): unknown[] {
    const held = list ?? [];
    const at = held.findIndex(c => sameSearch(c, search));
    return at < 0 ? [...held, search] : held.map((c, i) => (i === at ? search : c));
}

/**
 * `web_results`: a web search of this turn finished, with the card of its sources and kept photos
 * (server/core/webSearch/searchCard.mts). It joins the `webSearches` of the answer being written, in order; a second
 * card of the same search is its update (the pictures that came after the text) and takes the first one's place. The
 * server stores the same list with the answer, so the card reads the same after a reload.
 */
export const webResultsHandlers: SseHandlerMap = {
    web_results(ctx, data, ids) {
        const search = data?.search;
        if (!hasEntries(search)) return;
        ctx.setMessages(prev => prev.map(m => (m.id === ids.assistantMsgId ? { ...m, webSearches: withWebSearch(m.webSearches, search) } : m)));
    },
};

import type { SseHandlerMap } from '../handlerTypes';

/** A card with something to show: sources or photos. The card reads it strictly when it draws (components/chat/webResults). */
function hasEntries(search: unknown): search is Record<string, unknown> {
    if (!search || typeof search !== 'object' || Array.isArray(search)) return false;
    const { sources, photos } = search as { sources?: unknown; photos?: unknown };
    return Array.isArray(sources) && (sources.length > 0 || (Array.isArray(photos) && photos.length > 0));
}

/**
 * `web_results`: a web search of this turn finished, with the card of its sources and kept photos
 * (server/core/webSearch/searchCard.mts). It joins the `webSearches` of the answer being written, in order; the
 * server stores the same list with the answer, so the card reads the same after a reload.
 */
export const webResultsHandlers: SseHandlerMap = {
    web_results(ctx, data, ids) {
        const search = data?.search;
        if (!hasEntries(search)) return;
        ctx.setMessages(prev => prev.map(m => (m.id === ids.assistantMsgId ? { ...m, webSearches: [...(m.webSearches ?? []), search] } : m)));
    },
};

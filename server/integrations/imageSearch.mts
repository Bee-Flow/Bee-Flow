/**
 * agent_search with mode "images": pictures for a query, from Google Images
 * through Serper (integrations/serperSearch.js serperImages, one request), each
 * downloaded and kept as the member's own file (core/webSearch/webImages.mts)
 * within the search's time budget. The model reads a numbered list: title, the
 * own-origin address of the copy, its size, and the page it was found on. It
 * gets addresses, never pixels (web_screenshot is the tool that shows a page
 * to a seeing model).
 *
 * Runs in this process whichever search provider is configured: the search
 * service has no image mode. It needs a Serper key, and a member who may keep
 * the pictures (signed in, not incognito); otherwise it answers with an error
 * and no third-party address.
 *
 *   executeImageSearch(args, { imageOwner, onResults }, deps?) → markdown | { error, ... }
 *     onResults gets the photos as the chat's web results card (core/webSearch/searchCard.mts)
 */

import { createRequire } from 'node:module';
import {
    canKeepImages, createImageCollector, imageBudgetMs, imageSize, imagesPerImageSearch, IMAGE_USE_NOTE,
    type CollectorDeps, type ImageOwner, type StoredImage,
} from '../core/webSearch/webImages.mts';
import { cardFromImages, handCard, type OnWebResults } from '../core/webSearch/searchCard.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../telemetry/log') as { info: (...a: unknown[]) => void };

type SerpImage = {
    title: string; imageUrl: string; thumbnailUrl: string; width: number | null; height: number | null;
    source: string; domain: string; link: string;
};
type SerperImages = (q: { query: string; num: number }, opts: { apiKey: string }) => Promise<SerpImage[]>;

export interface ImageSearchDeps {
    apiKey?: () => Promise<string>;
    serperImages?: SerperImages;
    images?: CollectorDeps;
    now?: () => number;
}

export type ImageSearchFailure = { error: string; noResults?: boolean; hint?: string; query?: string; mode_used?: string };

function defaultKey(): Promise<string> {
    return (nodeRequire('./nodeSearchTools') as { serperKey: () => Promise<string> }).serperKey();
}

function defaultSerperImages(): SerperImages {
    return (nodeRequire('./serperSearch') as { serperImages: SerperImages }).serperImages;
}

function wanted(raw: unknown): number {
    const ceiling = imagesPerImageSearch();
    const n = Number.parseInt(String(raw ?? ''), 10);
    return Number.isFinite(n) && n > 0 ? Math.min(n, ceiling) : ceiling;
}

function entry(i: number, found: SerpImage, kept: StoredImage): string {
    const source = found.link ? `[${found.domain || found.source || found.link}](${found.link})` : (found.domain || found.source || kept.host);
    return [
        `${i}. **${found.title}**`,
        `   Image: ${kept.url}`,
        `   Size: ${imageSize(kept)}`,
        `   Found on: ${source}`,
    ].join('\n');
}

export function formatImageResults(query: string, rows: Array<{ found: SerpImage; kept: StoredImage }>): string {
    return `# Image results for: "${query}"
**Mode:** images | **Images:** ${rows.length}

${rows.map((r, i) => entry(i + 1, r.found, r.kept)).join('\n\n')}

> ${IMAGE_USE_NOTE} Credit the page a picture was found on when you show it.`;
}

export async function executeImageSearch(
    args: { query?: unknown; max_results?: unknown },
    ctx: { imageOwner?: ImageOwner | null; onResults?: OnWebResults | null } = {},
    deps: ImageSearchDeps = {},
): Promise<string | ImageSearchFailure> {
    const query = typeof args?.query === 'string' ? args.query.trim() : '';
    if (!query) return { error: 'query is required' };
    if (!canKeepImages(ctx.imageOwner)) {
        return { error: 'Image search is not available in this conversation: pictures are only kept for a signed-in member, and never in an incognito chat. Do not use picture addresses from anywhere else.' };
    }
    const apiKey = await (deps.apiKey || defaultKey)();
    if (!apiKey) return { error: 'Image search needs Google search through Serper, which is not set up on this installation.' };
    const num = wanted(args.max_results);
    let found: SerpImage[];
    try {
        found = await (deps.serperImages || defaultSerperImages())({ query, num }, { apiKey });
    } catch (err) {
        return { error: `Search failed: ${(err as Error | null)?.message || 'unknown error'}` };
    }
    const now = deps.now || Date.now;
    const collector = createImageCollector({
        owner: ctx.imageOwner, max: num, deadline: now() + imageBudgetMs(), deps: { now, ...deps.images },
    });
    found.forEach((f, i) => collector.add(String(i), [f.imageUrl, f.thumbnailUrl]));
    const kept = await collector.settle();
    const rows = found.flatMap((f, i) => {
        const k = kept.get(String(i));
        return k ? [{ found: f, kept: k }] : [];
    });
    log.info(`[ImageSearch] query ${query.length} chars: ${found.length} found, ${rows.length} kept`);
    if (!rows.length) {
        return {
            error: `No pictures could be downloaded for "${query}".`,
            noResults: true,
            hint: 'Try other words, or describe the subject without a picture. Do NOT invent picture addresses.',
            query,
            mode_used: 'images',
        };
    }
    handCard(ctx.onResults, cardFromImages(query, rows, new Date(now())));
    return formatImageResults(query, rows);
}

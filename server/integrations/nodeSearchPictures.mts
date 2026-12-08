/**
 * The pictures of one CPU web search (./nodeSearchTools.js) and the timing line that reports them.
 *
 *   startPictures(serp, hits, settings, deps)   the pictures started as soon as the hits are in:
 *                                               Google's (and the knowledge panel's) in the first collector,
 *                                               the page heads of hits whose page is not read in the late one
 *   picturesAfterText(results, pictures, timer, keptFirst)   what came after the text, for the card only
 *   stageTimer()                                the time per stage of the search, logged as one line
 *
 * The text's own pictures only where pages are read ("web"): web_fast stays a one-second lookup for the model. The
 * card's late pictures run in both modes, after the text. The first pictures have their own short
 * budget (core/webSearch/webImages.mts) and the text never waits for them longer than a grace; the rest
 * (core/webSearch/latePictures.mts) never reach the text the model reads.
 */

import { canKeepImages, createImageCollector, imagesPerSearch, webSearchImageBudgetMs, type ImageCollector, type ImageOwner, type StoredImage } from '../core/webSearch/webImages.mts';
import { createLatePictures, type LateCounts, type LateDeps, type LatePictures } from '../core/webSearch/latePictures.mts';
import { pagesAsked, type PageCounts } from './nodeSearchPages.mts';

interface Hit { url: string; image?: string }
interface Result { url: string; keptImage?: StoredImage }
export interface SearchPictures { images: ImageCollector; late: LatePictures; imageDeadline: number; keepsLate: boolean }

export function startPictures(
    serp: { knowledge?: { image?: string } | null }, hits: Hit[], settings: { fetchTopN: number },
    deps: { imageOwner?: ImageOwner | null; imageDeps?: LateDeps },
): SearchPictures {
    const reading = settings.fetchTopN > 0;
    // Late pictures reach the card only, after the text: also when no page is read (a quick or news lookup).
    const keepsLate = canKeepImages(deps.imageOwner);
    const imageDeadline = Date.now() + webSearchImageBudgetMs();
    const images = createImageCollector({ owner: deps.imageOwner, max: reading ? imagesPerSearch() : 0, deadline: imageDeadline, deps: deps.imageDeps });
    const late = createLatePictures({ owner: deps.imageOwner, deps: deps.imageDeps, enabled: keepsLate });
    if (serp.knowledge?.image) images.add('knowledge', [serp.knowledge.image]);
    // Google's thumbnail: in the text's first pictures when pages are read, else for the card only.
    for (const h of hits) if (h.image) (reading ? images : late).add(h.url, [h.image]);
    // A hit whose page is not read and that has no picture of Google's: its page head, read alongside the pages.
    for (const h of hits.slice(pagesAsked(settings.fetchTopN))) if (!h.image) late.readHead(h.url, h.url);
    return { images, late, imageDeadline, keepsLate };
}

export interface StageTimer {
    pages: PageCounts | null;
    lap(stage: string): void;
    line(kept: number, late?: LateCounts | null): string;
}

/**
 * The pictures of the hits that had none when the text was ready: the first pictures still on their way, and the
 * late ones. Logs the search's timing line once they are in.
 */
export async function picturesAfterText(results: Result[], pictures: SearchPictures, timer: StageTimer, keptFirst: number, log: (line: string) => void): Promise<Map<string, StoredImage>> {
    const [first, after] = await Promise.all([pictures.images.settle(), pictures.late.settle()]);
    const out = new Map<string, StoredImage>();
    for (const r of results) {
        const image = r.keptImage ? null : first.get(r.url) || after.images.get(r.url);
        if (image) out.set(r.url, image);
    }
    log(timer.line(keptFirst, { ...after.counts, kept: out.size }));
    return out;
}

/**
 * The time each stage of one search took, logged as one line: which stage is slow on a given install. Counts only:
 * no query text, no hosts. `total` is when the text was ready; the late pictures come after it.
 */
export function stageTimer(): StageTimer {
    const started = Date.now();
    let last = started;
    const ms: Record<string, number> = {};
    return {
        pages: null,
        lap(stage) {
            if (stage === 'total') {
                ms.total = Date.now() - started;
                return;
            }
            const now = Date.now();
            ms[stage] = now - last;
            last = now;
        },
        line(kept, late = null) {
            const p = this.pages || { ok: 0, failed: 0, late: 0 };
            const l = late || { reads: 0, found: 0, kept: 0, ms: 0 };
            return `[NodeSearch] timing serper=${ms.serper ?? 0}ms pages=${ms.pages ?? 0}ms (ok ${p.ok}, failed ${p.failed}, late ${p.late}) `
                + `rank=${ms.rank ?? 0}ms cleanup=${ms.cleanup ?? 0}ms pictures=${ms.pictures ?? 0}ms (kept ${kept}) total=${ms.total ?? 0}ms `
                + `late pictures=${l.ms}ms (heads read ${l.reads}, found ${l.found}, kept ${l.kept})`;
        },
    };
}

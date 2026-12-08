/**
 * The pictures of a web search's hits that are not ready when the text is:
 * kept for the card the chat draws (./searchCard.mts), never for the text the
 * model reads, so they hold up neither the answer's first word nor the tool
 * result. The chat gets them as an update of the same search's card.
 *
 *   createLatePictures({ owner, deps })
 *     .add(key, candidates)   a picture address already known (a page the search read
 *                             after its first pictures' budget, or a spare page)
 *     .readHead(key, pageUrl) the hit's page head, read for its og:image (./pageHeadImage.mts)
 *     .settle()               → { images: Map<key, StoredImage>, counts }: what was kept by the deadline
 *   latePicturesMs()          WEB_SEARCH_LATE_PICTURES_MS
 *   latePicturesMax()         WEB_SEARCH_LATE_PICTURES
 *
 * The rules:
 *   - The same gates as every kept picture (./webImages.mts): a known member,
 *     a turn that may store, object storage present; otherwise nothing is read.
 *   - At most WEB_SEARCH_LATE_PICTURES pictures looked for per search, page
 *     heads and known addresses together, all within WEB_SEARCH_LATE_PICTURES_MS
 *     from the start of the search.
 */

import { envInt } from '../../utils/envNumber.mts';
import { outboundTimeoutMs, DEFAULT_OUTBOUND_TIMEOUT_MS } from '../../utils/outboundTimeout.mts';
import { readPageImage, type HeadFetch } from './pageHeadImage.mts';
import { canKeepImages, createImageCollector, imageStorageOf, type CollectorDeps, type ImageOwner, type StoredImage } from './webImages.mts';

/** WEB_SEARCH_LATE_PICTURES_MS: how long after the search starts its late pictures may take (default 6 s; 0 = each request's own time-out). */
export function latePicturesMs(): number {
    return envInt('WEB_SEARCH_LATE_PICTURES_MS', 6000, { min: 0 }) || outboundTimeoutMs() || DEFAULT_OUTBOUND_TIMEOUT_MS;
}

/** WEB_SEARCH_LATE_PICTURES: pictures looked for after the text, per search (default 10; 0 = one for every hit). */
export function latePicturesMax(): number {
    return envInt('WEB_SEARCH_LATE_PICTURES', 10, { min: 0 }) || Number.MAX_SAFE_INTEGER;
}

export interface LateCounts { reads: number; found: number; kept: number; ms: number }
export interface LateResult { images: Map<string, StoredImage>; counts: LateCounts }
export interface LatePictures {
    add(key: string, candidates: unknown[]): void;
    readHead(key: string, pageUrl: string): void;
    settle(): Promise<LateResult>;
}
/** `headFetch`: how a page head is fetched (default: the pictures' own fetch, safeFetch). */
export interface LateDeps extends CollectorDeps { headFetch?: HeadFetch }

const NONE: LatePictures = Object.freeze({
    add: () => {},
    readHead: () => {},
    settle: async () => ({ images: new Map<string, StoredImage>(), counts: { reads: 0, found: 0, kept: 0, ms: 0 } }),
});

export function createLatePictures({ owner, deps = {}, enabled = true }: { owner: ImageOwner | null | undefined; deps?: LateDeps; enabled?: boolean }): LatePictures {
    if (!enabled || !canKeepImages(owner) || !imageStorageOf(deps).isAvailable()) return NONE;
    const now = deps.now || Date.now;
    const started = now();
    const deadline = started + latePicturesMs();
    const max = latePicturesMax();
    const images = createImageCollector({ owner, max, deadline, deps });
    const reads: Promise<void>[] = [];
    const keys = new Set<string>();
    let found = 0;

    function claim(key: string): boolean {
        if (keys.has(key) || keys.size >= max) return false;
        keys.add(key);
        return true;
    }

    return {
        add(key, candidates) {
            if (claim(key)) images.add(key, candidates);
        },
        readHead(key, pageUrl) {
            const left = deadline - now();
            if (left <= 0 || !claim(key)) return;
            reads.push(readPageImage(pageUrl, { fetchImpl: deps.headFetch || deps.fetchImpl, signal: AbortSignal.timeout(left) }).then((image) => {
                if (!image) return;
                found += 1;
                images.add(key, [image]);
            }));
        },
        async settle() {
            if (reads.length) {
                let timer: ReturnType<typeof setTimeout> | undefined;
                const late = new Promise<void>((resolve) => { timer = setTimeout(resolve, Math.max(0, deadline - now())); });
                await Promise.race([Promise.allSettled(reads), late]);
                if (timer) clearTimeout(timer);
            }
            const kept = keys.size ? await images.settle() : new Map<string, StoredImage>();
            return { images: kept, counts: { reads: reads.length, found, kept: kept.size, ms: now() - started } };
        },
    };
}

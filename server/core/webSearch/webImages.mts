/**
 * The pictures of a web search, downloaded while the search runs and kept as
 * the member's own files, so a picture in an answer keeps working after the
 * site that had it changes or goes away, and the browser never loads a third
 * party's address.
 *
 *   createImageCollector({ owner, max, deadline, deps })
 *     .add(key, candidates)   start one picture: the first candidate address that
 *                             downloads as a picture wins (an original, then a thumbnail)
 *     .settle(by?)            → Map<key, StoredImage>: what was kept by the deadline (or by `by`);
 *                             a slow or failed picture is simply not there
 *   downloadImage(url, { fetchImpl, maxBytes, signal })   one picture's bytes, or why not
 *   storeWebImage(bytes, format, userId, storage)         the member's copy, once per content
 *   webImageFormat(bytes)                                 png | jpeg | gif | webp | avif by signature
 *   imageLine(image)                                      the line the model reads
 *
 * The rules:
 *   - Only for a known member (not a guest of a public agent) and a turn that
 *     may store (not incognito): otherwise no pictures at all, never the
 *     third-party address instead.
 *   - Downloaded through safeFetch (private and internal addresses refused at
 *     every connect and redirect hop), no cookies, no referrer, a neutral user
 *     agent, at most WEB_SEARCH_IMAGE_MAX_BYTES, and kept only when the bytes
 *     are a raster picture (no SVG: it can carry script).
 *   - Stored the way web_screenshot stores its pictures (storageStore,
 *     users/<id>/images/), so /api/storage/file/... serves it to its owner
 *     only. The name is the content hash: the same picture found twice is one
 *     file. Without object storage nothing is kept.
 *   - Its focal point (where the subject is, ../media/focalPoint.mts) is
 *     computed once from the bytes in hand and carried in the address the
 *     model reads (`#focus=x,y`), so a card that crops it keeps the subject.
 *   - Log lines name hosts, never addresses.
 */

import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { withImageFocus } from '../../shared/a2ui/imageFrame.mjs';
import { focalPointOf, type FocalPoint } from '../media/focalPoint.mts';
import { envInt } from '../../utils/envNumber.mts';
import { rasterFormat } from '../../utils/rasterFormat.mts';
import { httpsImageUrl, imageHost } from './imageUrl.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log') as { info: (...a: unknown[]) => void; debug: (...a: unknown[]) => void };
const { bestEffort, fallback } = nodeRequire('../../utils/bestEffort') as {
    bestEffort: (label: string, err: unknown) => void;
    fallback: <T>(label: string, err: unknown, value: T) => T;
};
const { isAnonymousUserId } = nodeRequire('../../utils/anonymousUser') as { isAnonymousUserId: (id: unknown) => boolean };

export type WebImageFormat = 'png' | 'jpeg' | 'gif' | 'webp' | 'avif';

const MIME: Readonly<Record<WebImageFormat, string>> = Object.freeze({
    png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
});
const EXT: Readonly<Record<WebImageFormat, string>> = Object.freeze({
    png: 'png', jpeg: 'jpg', gif: 'gif', webp: 'webp', avif: 'avif',
});
/** A user agent that names no product and no person. */
const NEUTRAL_USER_AGENT = 'Mozilla/5.0 (compatible; ImageFetch/1.0)';
const ACCEPT = 'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9,*/*;q=0.1';
/** Hard ceilings on the tunables below. */
const MAX_BYTES_CEILING = 25 * 1024 * 1024;
const MAX_PER_SEARCH_CEILING = 20;

/** WEB_SEARCH_IMAGE_MAX_BYTES: the largest picture kept (default 4 MB). */
export function maxImageBytes(): number {
    return envInt('WEB_SEARCH_IMAGE_MAX_BYTES', 4 * 1024 * 1024, { min: 1024, max: MAX_BYTES_CEILING });
}

/** WEB_SEARCH_IMAGES_PER_SEARCH: pictures kept with the hits of one web search (default 6, 0 = none). */
export function imagesPerSearch(): number {
    return envInt('WEB_SEARCH_IMAGES_PER_SEARCH', 6, { min: 0, max: MAX_PER_SEARCH_CEILING });
}

/** WEB_SEARCH_IMAGE_SEARCH_MAX: pictures of one image search (mode "images", default 10). */
export function imagesPerImageSearch(): number {
    return envInt('WEB_SEARCH_IMAGE_SEARCH_MAX', 10, { min: 1, max: MAX_PER_SEARCH_CEILING });
}

/**
 * WEB_SEARCH_FETCH_TIMEOUT_MS, the time budget of one search's page fetches
 * (default 8 s): the pictures share it.
 */
export function imageBudgetMs(): number {
    return envInt('WEB_SEARCH_FETCH_TIMEOUT_MS', 8000, { min: 1000 });
}

/**
 * WEB_SEARCH_IMAGE_BUDGET_MS, the pictures of a web search (default 2.5 s from
 * Google's answer): the text of the answer never waits for a slow picture
 * host. 0 = the page budget above, as before.
 */
export function webSearchImageBudgetMs(): number {
    return envInt('WEB_SEARCH_IMAGE_BUDGET_MS', 2500, { min: 0 }) || imageBudgetMs();
}

/** Who the pictures are kept for: the member who reads the answer. */
export interface ImageOwner {
    userId?: string | null;
    incognito?: boolean;
}

/**
 * Pictures can be kept: a known member, in a turn that may store. Not a guest of a public agent (`guest_…`): the
 * storage route serves a picture to its signed-in owner only, and nobody could open or delete a guest's files.
 */
export function canKeepImages(owner: ImageOwner | null | undefined): owner is ImageOwner & { userId: string } {
    return !!owner && typeof owner.userId === 'string' && owner.userId.length > 0 && !isAnonymousUserId(owner.userId) && owner.incognito !== true;
}

function ascii(bytes: Uint8Array, from: number, to: number): string {
    let out = '';
    for (let i = from; i < to && i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
    return out;
}

/** The raster format by its signature; AVIF by the brand of its ISO-BMFF `ftyp` box. Anything else (SVG, HTML) is null. */
export function webImageFormat(bytes: Uint8Array): WebImageFormat | null {
    const raster = rasterFormat(bytes);
    if (raster) return raster;
    if (bytes.length < 16 || ascii(bytes, 4, 8) !== 'ftyp') return null;
    const boxSize = ((bytes[0] << 24) >>> 0) + (bytes[1] << 16) + (bytes[2] << 8) + bytes[3];
    const end = Math.min(boxSize, bytes.length, 64);
    // Major brand at 8, the minor version at 12, compatible brands from 16.
    for (let at = 8; at + 4 <= end; at += 4) {
        if (at === 12) continue;
        const brand = ascii(bytes, at, at + 4);
        if (brand === 'avif' || brand === 'avis') return 'avif';
    }
    return null;
}

export type ImageFetch = (url: string, init: Record<string, unknown>) => Promise<Response>;
export type DownloadFailure = 'private' | 'timeout' | 'network' | 'http' | 'too_large' | 'not_image';
export type Downloaded =
    | { ok: true; bytes: Buffer; format: WebImageFormat; mimeType: string }
    | { ok: false; reason: DownloadFailure };

function defaultFetch(): ImageFetch {
    return (nodeRequire('../../utils/ssrfGuard') as { safeFetch: ImageFetch }).safeFetch;
}

function isPrivateRefusal(err: unknown): boolean {
    return (nodeRequire('../../utils/ssrfGuard') as { isPrivateAddressError: (e: unknown) => boolean }).isPrivateAddressError(err);
}

async function cancelBody(res: Response): Promise<void> {
    try { await res.body?.cancel(); } catch (err) { bestEffort('core/webSearch/webImages:cancel', err); }
}

/** The body, up to `cap` bytes; null when it is larger. */
async function readUpTo(res: Response, cap: number): Promise<Buffer | null> {
    const reader = res.body?.getReader();
    if (!reader) return Buffer.alloc(0);
    const chunks: Buffer[] = [];
    let total = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > cap) {
            try { await reader.cancel(); } catch (err) { bestEffort('core/webSearch/webImages:cancel', err); }
            return null;
        }
        chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
}

function failureOf(err: unknown): DownloadFailure {
    if (isPrivateRefusal(err)) return 'private';
    const name = (err as Error | null)?.name;
    return name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network';
}

/** The answer's body as a picture, or why not. */
async function pictureOf(res: Response, maxBytes: number): Promise<Downloaded> {
    if (!res.ok) {
        await cancelBody(res);
        return { ok: false, reason: 'http' };
    }
    if (Number(res.headers.get('content-length') || 0) > maxBytes) {
        await cancelBody(res);
        return { ok: false, reason: 'too_large' };
    }
    const bytes = await readUpTo(res, maxBytes);
    if (!bytes) return { ok: false, reason: 'too_large' };
    const format = webImageFormat(bytes);
    return format ? { ok: true, bytes, format, mimeType: MIME[format] } : { ok: false, reason: 'not_image' };
}

/** One picture's bytes, sniffed; never throws. */
export async function downloadImage(url: string, opts: { fetchImpl?: ImageFetch; maxBytes?: number; signal?: AbortSignal } = {}): Promise<Downloaded> {
    try {
        const res = await (opts.fetchImpl || defaultFetch())(url, {
            method: 'GET',
            headers: { 'User-Agent': NEUTRAL_USER_AGENT, Accept: ACCEPT },
            redirect: 'follow',
            ...(opts.signal ? { signal: opts.signal } : {}),
        });
        return await pictureOf(res, opts.maxBytes || maxImageBytes());
    } catch (err) {
        return { ok: false, reason: failureOf(err) };
    }
}

/** The part of stores/storageStore.js a kept picture needs. */
export interface ImageStorage {
    isAvailable(): boolean;
    buildKey(userId: string, category: string, filename: string): string;
    headFile(key: string): Promise<unknown>;
    uploadFile(key: string, bytes: Buffer, contentType: string): Promise<unknown>;
    buildProxyUrl(key: string): string;
}

function defaultStorage(): ImageStorage {
    return nodeRequire('../../stores/storageStore') as ImageStorage;
}

/** Where kept pictures go: a test's storage, else object storage. */
export function imageStorageOf(deps: { storage?: ImageStorage } = {}): ImageStorage {
    return deps.storage || defaultStorage();
}

/** The writes in flight, by storage key. */
const storing = new Map<string, Promise<void>>();

/**
 * The member's copy, named by its content: the same picture twice is one file.
 * Returns the own-origin address (/api/storage/file/...).
 */
export async function storeWebImage(bytes: Buffer, format: WebImageFormat, userId: string, storage: ImageStorage = defaultStorage()): Promise<string> {
    const hash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 40);
    const key = storage.buildKey(userId, 'images', `web-${hash}.${EXT[format]}`);
    // Two hits of one search with the same picture arrive together: one write.
    let pending = storing.get(key);
    if (!pending) {
        pending = (async () => {
            const exists = await storage.headFile(key).then(() => true, () => false);
            if (!exists) await storage.uploadFile(key, bytes, MIME[format]);
        })().finally(() => storing.delete(key));
        storing.set(key, pending);
    }
    await pending;
    return storage.buildProxyUrl(key);
}

export type Measure = (bytes: Buffer) => Promise<{ width: number; height: number; focus?: FocalPoint | null } | null>;

/**
 * Width and height from the picture's header (sharp reads no pixels for this), and where its subject is
 * (../media/focalPoint.mts); null when unknown.
 */
async function measureImage(bytes: Buffer): Promise<{ width: number; height: number; focus: FocalPoint | null } | null> {
    try {
        const sharp = nodeRequire('sharp') as (b: Buffer) => { metadata: () => Promise<{ width?: number; height?: number }> };
        const meta = await sharp(bytes).metadata();
        return meta.width && meta.height ? { width: meta.width, height: meta.height, focus: await focalPointOf(bytes) } : null;
    } catch (err) {
        return fallback('core/webSearch/webImages:measure', err, null);
    }
}

export interface StoredImage {
    /**
     * The own-origin address of the member's copy, with its focal point in the fragment (`#focus=x,y`) when the
     * subject is off-centre: a card that crops it keeps the subject in view.
     */
    url: string;
    /** Where it was found, for the caption. */
    host: string;
    bytes: number;
    mimeType: string;
    width: number | null;
    height: number | null;
    /** Where the subject is, in percent; null when unknown. */
    focus: FocalPoint | null;
}

export interface CollectorDeps {
    fetchImpl?: ImageFetch;
    storage?: ImageStorage;
    now?: () => number;
    measure?: Measure;
    maxBytes?: number;
}

export interface ImageCollector {
    add(key: string, candidates: unknown[]): void;
    /** `by` (ms since the epoch): stop waiting then when it is before the deadline. */
    settle(by?: number): Promise<Map<string, StoredImage>>;
}

const NONE: ImageCollector = Object.freeze({ add: () => {}, settle: async () => new Map<string, StoredImage>() });

/**
 * Pictures downloaded and kept in parallel, all by `deadline` (ms since the
 * epoch). At most `max` are started; the same address is started once.
 */
export function createImageCollector({ owner, max, deadline, deps = {} }: {
    owner: ImageOwner | null | undefined; max: number; deadline: number; deps?: CollectorDeps;
}): ImageCollector {
    if (!canKeepImages(owner) || max <= 0) return NONE;
    const storage = imageStorageOf(deps);
    if (!storage.isAvailable()) return NONE;
    const userId = owner.userId;
    const now = deps.now || Date.now;
    const measure = deps.measure || measureImage;
    const kept = new Map<string, StoredImage>();
    const tasks: Promise<void>[] = [];
    const seen = new Set<string>();
    let started = 0;
    const failures: string[] = [];

    async function fetchOne(key: string, urls: string[]): Promise<void> {
        for (const url of urls) {
            const left = deadline - now();
            if (left <= 0) return;
            const got = await downloadImage(url, { fetchImpl: deps.fetchImpl, maxBytes: deps.maxBytes, signal: AbortSignal.timeout(left) });
            if (!got.ok) {
                failures.push(`${imageHost(url)}:${got.reason}`);
                continue;
            }
            const stored = await storeWebImage(got.bytes, got.format, userId, storage);
            const size = await measure(got.bytes);
            const focus = size?.focus ?? null;
            kept.set(key, {
                url: withImageFocus(stored, focus), host: imageHost(url), bytes: got.bytes.length, mimeType: got.mimeType,
                width: size?.width ?? null, height: size?.height ?? null, focus,
            });
            return;
        }
    }

    return {
        add(key, candidates) {
            if (started >= max || kept.has(key)) return;
            const urls = [...new Set(candidates.map((c) => httpsImageUrl(c)).filter(Boolean))];
            if (!urls.length || seen.has(urls[0])) return;
            seen.add(urls[0]);
            started += 1;
            tasks.push(fetchOne(key, urls).catch((err) => {
                failures.push(`${imageHost(urls[0])}:${(err as Error | null)?.name || 'error'}`);
            }));
        },
        async settle(by) {
            if (!tasks.length) return new Map(kept);
            const left = Math.max(0, Math.min(deadline, by ?? deadline) - now());
            let timer: ReturnType<typeof setTimeout> | undefined;
            // Not unref'd: a waiting search is work, and the timer is cleared as soon as the pictures are in.
            const late = new Promise<void>((resolve) => { timer = setTimeout(resolve, left); });
            await Promise.race([Promise.allSettled(tasks), late]);
            if (timer) clearTimeout(timer);
            log.info(`[WebImages] kept ${kept.size} of ${started} pictures`);
            if (failures.length) log.debug(`[WebImages] not kept: ${failures.join(', ')}`);
            return new Map(kept);
        },
    };
}

function sizeText(image: StoredImage): string {
    const kb = Math.max(1, Math.round(image.bytes / 1024));
    const dims = image.width && image.height ? `${image.width}×${image.height}, ` : '';
    return `${dims}${kb} KB`;
}

/** The line under a hit the model reads: the member's copy, its size and where it was found. */
export function imageLine(image: StoredImage): string {
    return `Image: ${image.url} (${sizeText(image)}, from ${image.host})`;
}

/** The size alone, for the numbered list of an image search. */
export function imageSize(image: StoredImage): string {
    return sizeText(image);
}

/** One sentence for the tool description and the results: what these addresses are. */
export const IMAGE_USE_NOTE = 'Image addresses in these results (/api/storage/file/...) are Bee Flow copies of the pictures, kept for this user: use them exactly as given (in show_ui Image components or as markdown images), never invent, shorten or rewrite them, and never use the original site\'s picture address instead.';

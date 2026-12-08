/**
 * The icons of the sites a web search found (the one a browser shows in the tab), kept as the member's own files
 * like the pictures of the search (./webImages.mts), so the chat can show each source with its site's icon and the
 * member's browser still loads nothing from another host.
 *
 *   findSiteIcons(sources, { owner, declared, deps })   → Promise<Map<host, own address>>, or null when no icon
 *                                                        may be kept or none is wanted
 *   iconFormat(bytes)                                    png | jpeg | gif | webp | ico by signature, else null
 *   createIconMemo(now?)                                 what is remembered between searches (a test's own)
 *   siteIconsOn(), siteIconsPerSearch(), siteIconMaxBytes(), siteIconsMs()   the tunables below
 *
 * The rules:
 *   - The same gates as every kept picture: a known member, a turn that may store, object storage present.
 *     WEB_SEARCH_SITE_ICONS=0 switches the icons off.
 *   - One icon per site (the source's host): the icon a page of that site declared when the search read it
 *     (./pageIcon.mts), else /favicon.ico of the site. The first address that downloads as an icon wins.
 *   - Downloaded through safeFetch (private and internal addresses refused at every connect and redirect hop),
 *     no cookies, no referrer, a neutral user agent, at most WEB_SEARCH_SITE_ICON_MAX_BYTES, and kept only when
 *     the bytes are a raster icon by their signature. No SVG (it can carry script), and the error page many sites
 *     answer for a missing icon is not an icon.
 *   - Bounded per search: at most WEB_SEARCH_SITE_ICONS_PER_SEARCH sites, a few requests at a time, everything
 *     within WEB_SEARCH_SITE_ICONS_MS. It runs after the text of the search is ready and never holds it up.
 *   - Remembered in this process, bounded: an address that gave no icon is not asked again for a while (shorter
 *     when the site was only slow), and an icon kept for a member is used again for that member without a fetch.
 *   - Log lines carry counts, and hosts at debug level; never an address, never a member.
 */

import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import { outboundTimeoutMs, DEFAULT_OUTBOUND_TIMEOUT_MS } from '../../utils/outboundTimeout.mts';
import { rasterFormat, type RasterFormat } from '../../utils/rasterFormat.mts';
import { httpsImageUrl, imageHost } from './imageUrl.mts';
import { storeOwnCopy } from './ownCopy.mts';
import { canKeepImages, downloadAs, imageStorageOf, type DownloadFailure, type ImageFetch, type ImageOwner, type ImageStorage, type Sniff } from './webImages.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log') as { info: (...a: unknown[]) => void; debug: (...a: unknown[]) => void };
const { createTtlCache } = nodeRequire('../../utils/ttlCache') as {
    createTtlCache: <T>(o: { ttlMs: number; max: number; now?: () => number }) => { get(key: string): T | undefined; set(key: string, value: T): T };
};

export type IconFormat = RasterFormat | 'ico';

const MIME: Readonly<Record<IconFormat, string>> = Object.freeze({
    png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon',
});
const EXT: Readonly<Record<IconFormat, string>> = Object.freeze({ png: 'png', jpeg: 'jpg', gif: 'gif', webp: 'webp', ico: 'ico' });
const ACCEPT = 'image/png,image/x-icon,image/vnd.microsoft.icon,image/webp,image/jpeg,image/gif;q=0.9,*/*;q=0.1';
/** Requests of one search under way at the same time. */
const AT_A_TIME = 6;
/** How long an address that gave no icon is left alone, and one that was only slow or unreachable. */
const MISSING_MS = 6 * 60 * 60 * 1000;
const UNREACHABLE_MS = 10 * 60 * 1000;
/** How long a kept icon is used again for the same member without a fetch. */
const FOUND_MS = 24 * 60 * 60 * 1000;
const MEMO_MAX = 5000;
/** A request that had less time than this and ran out of it says nothing about the site. */
const FAIR_CHANCE_MS = 1000;
const MAX_BYTES_CEILING = 2 * 1024 * 1024;

/** WEB_SEARCH_SITE_ICONS: keep the icons of the sites a web search found (default 1; 0 = off). */
export function siteIconsOn(): boolean {
    return envInt('WEB_SEARCH_SITE_ICONS', 1, { min: 0, max: 1 }) === 1;
}

/** WEB_SEARCH_SITE_ICONS_PER_SEARCH: sites whose icon one search looks for (default 12; 0 = every site). */
export function siteIconsPerSearch(): number {
    return envInt('WEB_SEARCH_SITE_ICONS_PER_SEARCH', 12, { min: 0 }) || Number.MAX_SAFE_INTEGER;
}

/** WEB_SEARCH_SITE_ICON_MAX_BYTES: the largest icon kept (default 200 KB; at most 2 MB). */
export function siteIconMaxBytes(): number {
    return envInt('WEB_SEARCH_SITE_ICON_MAX_BYTES', 200 * 1024, { min: 1024, max: MAX_BYTES_CEILING });
}

/** WEB_SEARCH_SITE_ICONS_MS: how long the icons of one search may take together (default 3 s; 0 = each request's own time-out). */
export function siteIconsMs(): number {
    return envInt('WEB_SEARCH_SITE_ICONS_MS', 3000, { min: 0 }) || outboundTimeoutMs() || DEFAULT_OUTBOUND_TIMEOUT_MS;
}

function uint32(bytes: Uint8Array, at: number): number {
    return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16)) + bytes[at + 3] * 0x1000000;
}

/** An ICO file: its header, a sane number of entries, and a first entry that lies inside the file. */
function isIco(bytes: Uint8Array): boolean {
    if (bytes.length < 22 || bytes[0] !== 0 || bytes[1] !== 0 || bytes[2] !== 1 || bytes[3] !== 0) return false;
    const entries = bytes[4] | (bytes[5] << 8);
    const table = 6 + 16 * entries;
    if (entries < 1 || entries > 64 || bytes.length < table) return false;
    const size = uint32(bytes, 14);
    const offset = uint32(bytes, 18);
    return size > 0 && offset >= table && offset + size <= bytes.length;
}

/** The raster format of an icon by its signature. Anything else (SVG, HTML, text) is null. */
export function iconFormat(bytes: Uint8Array): IconFormat | null {
    return rasterFormat(bytes) ?? (isIco(bytes) ? 'ico' : null);
}

const sniffIcon: Sniff<IconFormat> = (bytes) => {
    const format = iconFormat(bytes);
    return format ? { format, mimeType: MIME[format] } : null;
};

/** What is remembered between searches; every part bounded in size and time. */
export interface IconMemo {
    /** "member, host" → the own address of the icon kept for that member. */
    found: { get(key: string): string | undefined; set(key: string, value: string): string };
    /** Icon addresses that gave no icon, and the ones that were slow or unreachable. */
    missing: { get(key: string): true | undefined; set(key: string, value: true): true };
    unreachable: { get(key: string): true | undefined; set(key: string, value: true): true };
    /** "member, host" → the fetch under way: two searches of one call that share a site ask it once. */
    inFlight: Map<string, Promise<string | null>>;
}

export function createIconMemo(now: () => number = Date.now): IconMemo {
    return {
        found: createTtlCache<string>({ ttlMs: FOUND_MS, max: MEMO_MAX, now }),
        missing: createTtlCache<true>({ ttlMs: MISSING_MS, max: MEMO_MAX, now }),
        unreachable: createTtlCache<true>({ ttlMs: UNREACHABLE_MS, max: MEMO_MAX, now }),
        inFlight: new Map(),
    };
}

const MEMO = createIconMemo();

/** A source of a search's card, as far as its icon goes. */
export interface IconSource { url: string; host: string }
export interface IconDeps { fetchImpl?: ImageFetch; storage?: ImageStorage; now?: () => number; memo?: IconMemo }
interface Site { host: string; candidates: string[] }

/** Where a site's default icon is: /favicon.ico over https, on the host that served the page. */
function defaultIcon(pageUrl: string): string {
    try {
        const u = new URL(pageUrl);
        return httpsImageUrl('/favicon.ico', `https://${u.protocol === 'https:' ? u.host : u.hostname}`);
    } catch {
        return '';
    }
}

/** One entry per site, in the order of the sources: the icon a page of it declared, then its default icon. */
function sitesOf(sources: readonly IconSource[], declared: ReadonlyMap<string, string>): Site[] {
    const sites = new Map<string, Site>();
    for (const s of sources) {
        if (!s.host || sites.has(s.host)) continue;
        const candidates = [...new Set([httpsImageUrl(declared.get(s.host)), defaultIcon(s.url)].filter(Boolean))];
        if (candidates.length) sites.set(s.host, { host: s.host, candidates });
    }
    return [...sites.values()];
}

interface Run {
    userId: string; storage: ImageStorage; fetchImpl?: ImageFetch; now: () => number; deadline: number; maxBytes: number;
    memo: IconMemo; failures: string[];
}

function known(memo: IconMemo, address: string): boolean {
    return memo.missing.get(address) === true || memo.unreachable.get(address) === true;
}

/**
 * Remember an address that gave no icon; not one that merely ran out of a budget too short to say anything. What the
 * answer itself says (no image, too large, a private address) is remembered for hours; an HTTP error answer (a
 * passing server error as much as a missing file) only as long as an unreachable site.
 */
const SAYS_NO_ICON: ReadonlySet<DownloadFailure> = new Set(['private', 'too_large', 'not_image']);

function remember(run: Run, address: string, reason: DownloadFailure, had: number): void {
    run.failures.push(`${imageHost(address)}:${reason}`);
    if (SAYS_NO_ICON.has(reason)) run.memo.missing.set(address, true);
    else if (reason !== 'timeout' || had >= FAIR_CHANCE_MS) run.memo.unreachable.set(address, true);
}

/** The site's icon, downloaded and kept: its own address, or null. */
async function keepIcon(site: Site, run: Run): Promise<string | null> {
    for (const address of site.candidates) {
        if (known(run.memo, address)) continue;
        const left = run.deadline - run.now();
        if (left <= 0) return null;
        const got = await downloadAs(address, sniffIcon, { fetchImpl: run.fetchImpl, maxBytes: run.maxBytes, accept: ACCEPT, signal: AbortSignal.timeout(left) });
        if (!got.ok) {
            remember(run, address, got.reason, left);
            continue;
        }
        return storeOwnCopy(got.bytes, { stem: 'web-icon', ext: EXT[got.format], mimeType: got.mimeType }, run.userId, run.storage);
    }
    return null;
}

/** The same, once per member and site while it is under way, and remembered when it was kept. */
function keepOnce(site: Site, run: Run): Promise<string | null> {
    const key = `${run.userId}\n${site.host}`;
    const pending = run.memo.inFlight.get(key);
    if (pending) return pending;
    const task = keepIcon(site, run).then((address) => {
        if (address) run.memo.found.set(key, address);
        return address;
    }, () => {
        // Storage that fails says nothing about the site: not remembered.
        run.failures.push(`${site.host}:store`);
        return null;
    }).finally(() => run.memo.inFlight.delete(key));
    run.memo.inFlight.set(key, task);
    return task;
}

async function collect(sites: Site[], run: Run): Promise<Map<string, string>> {
    const started = run.now();
    const kept = new Map<string, string>();
    const queue: Site[] = [];
    let remembered = 0;
    for (const site of sites) {
        const held = run.memo.found.get(`${run.userId}\n${site.host}`);
        if (held) {
            kept.set(site.host, held);
            remembered += 1;
        } else if (!site.candidates.every((c) => known(run.memo, c))) queue.push(site);
    }
    const asked = queue.length;
    const worker = async (): Promise<void> => {
        for (let site = queue.shift(); site; site = queue.shift()) {
            const address = await keepOnce(site, run);
            if (address) kept.set(site.host, address);
        }
    };
    if (asked) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<void>((resolve) => { timer = setTimeout(resolve, Math.max(0, run.deadline - run.now())); });
        await Promise.race([Promise.allSettled(Array.from({ length: Math.min(AT_A_TIME, asked) }, worker)), late]);
        if (timer) clearTimeout(timer);
    }
    log.info(`[SiteIcons] kept ${kept.size} of ${sites.length} sites (asked ${asked}, remembered ${remembered}) in ${run.now() - started}ms`);
    if (run.failures.length) log.debug(`[SiteIcons] not kept: ${run.failures.join(', ')}`);
    return new Map(kept);
}

/**
 * The icons of the sources' sites, kept for `owner`: host → own address. `declared`: host → the icon address a
 * page of that site declared. Null when icons are off, no icon may be kept, or there is no site to ask.
 */
export function findSiteIcons(sources: readonly IconSource[], { owner, declared = new Map(), deps = {} }: {
    owner: ImageOwner | null | undefined; declared?: ReadonlyMap<string, string>; deps?: IconDeps;
}): Promise<Map<string, string>> | null {
    if (!siteIconsOn() || !canKeepImages(owner)) return null;
    const storage = imageStorageOf(deps);
    if (!storage.isAvailable()) return null;
    const sites = sitesOf(sources, declared).slice(0, siteIconsPerSearch());
    if (!sites.length) return null;
    const now = deps.now || Date.now;
    return collect(sites, {
        userId: owner.userId, storage, fetchImpl: deps.fetchImpl, now, deadline: now() + siteIconsMs(), maxBytes: siteIconMaxBytes(),
        memo: deps.memo || MEMO, failures: [],
    });
}

/**
 * Image references in what the AI writes: an `asset:<id>` reference
 * (stores/imageAssets.mts) or the caller's own storage URL (what generate_image
 * answers as imageUrl) becomes an embedded, downscaled `data:` picture.
 *
 * Documents are self-contained on purpose (services/documentCompose.js strips
 * every remote URL, and the PDF renders with the network blocked), so a
 * picture has to travel inside the document. Embedding a copy also means the
 * people a document is shared with see it without access to the owner's
 * storage.
 *
 * Only the caller's own images resolve: an asset is read with its owner, and
 * a storage URL only when its key is in the caller's own folder. Anything else
 * (another member's image, an unknown id, a remote URL) is never fetched.
 * String scanning only: no regular expression runs over the model's text.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Asset = { userId: string; storageKey: string };
interface AssetStore { get(id: string, userId: string): Promise<Asset | null> }
interface Sharp {
    (input: Buffer, options?: Record<string, unknown>): SharpPipe;
}
interface SharpPipe {
    metadata(): Promise<{ width?: number; height?: number; hasAlpha?: boolean }>;
    rotate(): SharpPipe;
    resize(o: Record<string, unknown>): SharpPipe;
    flatten(o: Record<string, unknown>): SharpPipe;
    jpeg(o: Record<string, unknown>): SharpPipe;
    webp(o: Record<string, unknown>): SharpPipe;
    toBuffer(): Promise<Buffer>;
}
interface Log { warn(...args: unknown[]): void }

const ASSET_PREFIX = 'asset:';
const STORAGE_PATH = '/api/storage/file/';
const DATA_IMAGE = 'data:image/';
const SUPPORTED = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

/** How large an embedded picture may be. A document body holds at most 512 KB, a template's values 256 KB. */
export const EMBED_LIMITS = {
    body: { maxDim: 1400, maxBytes: 300 * 1024 },
    value: { maxDim: 900, maxBytes: 120 * 1024 },
} as const;
type EmbedLimit = { maxDim: number; maxBytes: number };

/** Collaborators, resolved at call time so a test can replace them. */
export const seams = {
    assets: (): AssetStore => (nodeRequire('../../stores/imageAssets.mts') as { imageAssetStore(): AssetStore }).imageAssetStore(),
    readAsDataUrl: (key: string): Promise<string | null> => (nodeRequire('../documents/imageInline') as { readAsDataUrl(k: string): Promise<string | null> }).readAsDataUrl(key),
    shrink: (dataUrl: string, limit: EmbedLimit): Promise<string | null> => shrinkDataUrl(dataUrl, limit),
};
const log = (): Log => nodeRequire('../../telemetry/log') as Log;

const NOT_USABLE = 'This image cannot be used here: it is not one of your own images. Call list_images to see the images you can use.';
const TOO_LARGE = 'This image is too large to put in a document, even after making it smaller.';

/** True for text that names an image this module resolves (a reference, an own-storage URL or a data: picture). */
export function looksLikeImageRef(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    const v = value.trim();
    return v.startsWith(ASSET_PREFIX + 'img_') || v.includes(STORAGE_PATH) || v.startsWith(DATA_IMAGE);
}

/** The storage key in an own-storage URL (relative or absolute), or null. */
function storageKeyOf(url: string): string | null {
    const at = url.indexOf(STORAGE_PATH);
    if (at < 0) return null;
    let rest = url.slice(at + STORAGE_PATH.length);
    for (const stop of ['?', '#']) {
        const i = rest.indexOf(stop);
        if (i >= 0) rest = rest.slice(0, i);
    }
    try {
        return rest.split('/').map((seg) => decodeURIComponent(seg)).join('/');
    } catch {
        return null;
    }
}

function isOwnKey(key: string, userId: string): boolean {
    if (!userId || !key.startsWith(`users/${userId}/`)) return false;
    return !key.includes('\\') && !key.includes('\0') && !key.split('/').some((seg) => seg === '..' || seg === '.' || seg === '');
}

/** A data: picture of a supported type with nothing but base64 after the comma. */
function isCleanDataImage(value: string): boolean {
    const comma = value.indexOf(',');
    if (comma < 0) return false;
    const head = value.slice(5, comma);
    if (!SUPPORTED.some((t) => head === `${t};base64`)) return false;
    for (const ch of value.slice(comma + 1)) {
        const ok = (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch === '+' || ch === '/' || ch === '=';
        if (!ok) return false;
    }
    return true;
}

let sharpModule: Sharp | null | undefined;
function loadSharp(): Sharp | null {
    if (sharpModule === undefined) {
        try { sharpModule = nodeRequire('sharp') as Sharp; } catch { sharpModule = null; }
    }
    return sharpModule;
}

/**
 * The picture at most `maxDim` pixels on its longest side and `maxBytes` large:
 * JPEG, or WebP when it has transparency. Smaller steps until it fits; null
 * when it does not fit at 300 pixels, or cannot be read.
 */
export async function shrinkDataUrl(dataUrl: string, { maxDim, maxBytes }: EmbedLimit): Promise<string | null> {
    const sharp = loadSharp();
    const input = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
    if (!sharp) return input.length <= maxBytes ? dataUrl : null;
    try {
        const meta = await sharp(input, { failOn: 'none' }).metadata();
        const alpha = meta.hasAlpha === true;
        for (let dim = maxDim; dim >= 300; dim = Math.floor(dim * 0.7)) {
            let pipe = sharp(input, { failOn: 'none' }).rotate().resize({ width: dim, height: dim, fit: 'inside', withoutEnlargement: true });
            pipe = alpha ? pipe.webp({ quality: 80 }) : pipe.flatten({ background: '#ffffff' }).jpeg({ quality: 80 });
            const out = await pipe.toBuffer();
            if (out.length <= maxBytes) return `data:${alpha ? 'image/webp' : 'image/jpeg'};base64,${out.toString('base64')}`;
        }
    } catch (e) {
        log().warn('[ImageRefs] picture could not be made smaller:', e instanceof Error ? e.message : String(e));
    }
    return null;
}

/**
 * One reference as an embedded picture: `{ dataUrl }`, or `{ error }` that the
 * AI can pass on. Never says whether somebody else's image exists.
 */
export async function resolveImageRef(ref: string, userId: string, limit: EmbedLimit = EMBED_LIMITS.body): Promise<{ dataUrl: string } | { error: string }> {
    const text = ref.trim();
    let raw: string | null = null;
    if (text.startsWith(DATA_IMAGE)) {
        if (!isCleanDataImage(text)) return { error: 'This picture is not a PNG, JPEG, WebP or GIF image.' };
        raw = text;
    } else {
        let key: string | null = null;
        if (text.startsWith(ASSET_PREFIX)) {
            const id = text.slice(ASSET_PREFIX.length);
            const asset = userId ? await seams.assets().get(id, userId) : null;
            key = asset ? asset.storageKey : null;
        } else {
            key = storageKeyOf(text);
        }
        if (!key || !isOwnKey(key, userId)) return { error: NOT_USABLE };
        try {
            raw = await seams.readAsDataUrl(key);
        } catch (e) {
            log().warn('[ImageRefs] stored image unreadable:', e instanceof Error ? e.message : String(e));
            raw = null;
        }
        if (!raw) return { error: 'This image could not be read from storage.' };
    }
    const small = await seams.shrink(raw, limit);
    return small ? { dataUrl: small } : { error: TOO_LARGE };
}

/**
 * Every `src` value in an HTML fragment that names one of the caller's images
 * becomes the embedded picture. A reference that does not resolve is emptied
 * (and reported); every other `src` stays exactly as written.
 */
export async function embedImageRefsInHtml(html: string, userId: string): Promise<{ html: string; problems: string[] }> {
    const problems: string[] = [];
    if (!html.includes(ASSET_PREFIX) && !html.includes(STORAGE_PATH)) return { html, problems };
    let out = '';
    let from = 0;
    const lower = html.toLowerCase();
    for (;;) {
        const at = lower.indexOf('src=', from);
        if (at < 0) break;
        const quote = html[at + 4];
        if (quote !== '"' && quote !== "'") { out += html.slice(from, at + 4); from = at + 4; continue; }
        const end = html.indexOf(quote, at + 5);
        if (end < 0) break;
        const value = html.slice(at + 5, end);
        out += html.slice(from, at + 5);
        const trimmed = value.trim();
        if (trimmed.startsWith(ASSET_PREFIX) || trimmed.includes(STORAGE_PATH)) {
            const resolved = await resolveImageRef(trimmed, userId, EMBED_LIMITS.body);
            if ('dataUrl' in resolved) out += resolved.dataUrl;
            else problems.push(`${trimmed.slice(0, 80)}: ${resolved.error}`);
        } else {
            out += value;
        }
        out += quote;
        from = end + 1;
    }
    return { html: out + html.slice(from), problems };
}

/**
 * Template values: a top-level text value that names one of the caller's images
 * becomes its embedded picture (the `image` field type renders it). Other values
 * are untouched; a reference that does not resolve is reported and left as is,
 * so the field's own check refuses it by name.
 */
export async function resolveImageValues(values: Record<string, unknown>, userId: string): Promise<{ values: Record<string, unknown>; problems: string[] }> {
    const problems: string[] = [];
    const out: Record<string, unknown> = { ...values };
    for (const [key, value] of Object.entries(values)) {
        if (typeof value !== 'string') continue;
        const v = value.trim();
        if (!v.startsWith(ASSET_PREFIX + 'img_') && !v.includes(STORAGE_PATH) && !v.startsWith(DATA_IMAGE)) continue;
        const resolved = await resolveImageRef(v, userId, EMBED_LIMITS.value);
        if ('dataUrl' in resolved) out[key] = resolved.dataUrl;
        else problems.push(`${key}: ${resolved.error}`);
    }
    return { values: out, problems };
}

import { createRequire } from 'node:module';
import { assetIdOf, pdfAssetTextOf, sniffAssetMime } from '../../appAssets.mts';
import { getAssetRow, openAsset, type AssetApp } from '../../appAssetStore.mts';
import { cssAssetIds } from '../../appCss.mts';
import { sanitizeCssText } from '../../../templates/documentSanitize.mts';

const nodeRequire = createRequire(import.meta.url);
const { JSDOM } = nodeRequire('jsdom') as { JSDOM: { fragment: (html: string) => DocumentFragment } };
const { safeFetch } = nodeRequire('../../../core/http/ssrfGuard.js') as typeof import('../../../core/http/ssrfGuard.js');
const { readBytesBounded } = nodeRequire('../../../core/http/httpResponseLimits.js') as typeof import('../../../core/http/httpResponseLimits.js');

const MAX_RESOURCES = 12;
const RESOURCE_BYTES = 5 * 1024 * 1024;
const ASSET_URL = /url\(\s*(['"]?)(asset:[\w-]{1,64})\1\s*\)/gi;

type Resource = { mime: string; bytes: Buffer };
type ResourceReaders = {
    image: (url: string) => Promise<Resource | null>;
    asset: (id: string) => Promise<Resource | null>;
};

async function readImage(url: string): Promise<Resource | null> {
    const response = await safeFetch(url, { signal: AbortSignal.timeout(8_000) });
    if (!response.ok) {
        await response.body?.cancel();
        return null;
    }
    const { buffer } = await readBytesBounded(response, { byteCap: RESOURCE_BYTES });
    const mime = buffer && sniffAssetMime(buffer);
    return buffer && mime?.startsWith('image/') ? { mime, bytes: buffer } : null;
}

async function readAsset(app: AssetApp, id: string): Promise<Resource | null> {
    const row = await getAssetRow(app, id);
    if (!row?.scanned || row.size > RESOURCE_BYTES) return null;
    const opened = await openAsset(app, row);
    if (!opened) return null;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of opened.stream) {
        size += chunk.length;
        if (size > RESOURCE_BYTES) return null;
        chunks.push(chunk);
    }
    return { mime: row.mimeType, bytes: Buffer.concat(chunks) };
}

function httpsUrl(value: unknown): string | null {
    if (typeof value !== 'string' || value.length > 2048 || !URL.canParse(value)) return null;
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    url.hash = '';
    return url.href;
}

function sourceOf(value: string, assets: Set<string>, urls: Set<string>): string | null {
    const id = assetIdOf(value);
    if (id) return assets.has(id) ? value : null;
    const url = httpsUrl(value);
    return url && urls.has(url) ? url : null;
}

function resourceError(message: string): Error {
    return Object.assign(new Error(message), { errorClass: 'document_resource_unavailable' });
}

async function loadResource(source: string, readers: ResourceReaders): Promise<Resource> {
    const id = assetIdOf(source);
    // Keep storage details and remote URL query strings out of user-visible errors.
    const resource = await (id ? readers.asset(id) : readers.image(source)).catch(() => null);
    if (!resource) throw resourceError(id ? `Could not load PDF asset ${id}.` : 'Could not load an allowed PDF image.');
    return resource;
}

const dataUrl = ({ mime, bytes }: Resource) => `data:${mime};base64,${bytes.toString('base64')}`;

export function pdfResourceLoader(
    app: AssetApp, step: Record<string, unknown>, readers: ResourceReaders = { image: readImage, asset: (id) => readAsset(app, id) },
): ((html: string) => Promise<{ html: string; css: string }>) | undefined {
    if (step.contentFormat !== 'html') return undefined;
    // Only references in the saved step can spend the owner's I/O budget. Resolved document
    // text can contain form answers and model output, neither of which authorises a URL.
    const assets = new Set(cssAssetIds(pdfAssetTextOf(step)?.text));
    const allowed = Array.isArray(step.allowedImageUrls) ? step.allowedImageUrls : [];
    if (allowed.length > MAX_RESOURCES) return async () => { throw resourceError(`Allow at most ${MAX_RESOURCES} PDF image URLs.`); };
    const urls = new Set(allowed.map(httpsUrl).filter((url): url is string => url !== null));
    if (!assets.size && !urls.size) return undefined;
    return (html) => embedResources(html, assets, urls, readers);
}

async function embedResources(html: string, assets: Set<string>, urls: Set<string>, readers: ResourceReaders) {
    const fragment = JSDOM.fragment(html);
    const images = Array.from(fragment.querySelectorAll('img')).flatMap((node) => {
        const source = sourceOf(node.getAttribute('src')?.trim() || '', assets, urls);
        return source ? [{ node, source }] : [];
    });
    const styles = Array.from(fragment.querySelectorAll('style'), (node) => node.textContent || '');
    const sources = new Set(images.map(({ source }) => source));
    for (const style of styles) {
        for (const [, , ref] of style.matchAll(ASSET_URL)) {
            if (sourceOf(ref, assets, urls)) sources.add(ref);
        }
    }
    if (sources.size > MAX_RESOURCES) throw resourceError(`A PDF may reference at most ${MAX_RESOURCES} images and fonts.`);
    const pairs = await Promise.all([...sources].map(async (source) => [source, await loadResource(source, readers)] as const));
    const total = pairs.reduce((sum, [, resource]) => sum + resource.bytes.length, 0);
    if (total > 16 * 1024 * 1024) throw resourceError('A PDF may use at most 16 MiB of external images and fonts.');
    const loaded = new Map(pairs);
    for (const { node, source } of images) {
        const resource = loaded.get(source);
        if (!resource?.mime.startsWith('image/')) throw resourceError('A PDF image must be a PNG, JPEG, GIF or WebP file.');
        node.setAttribute('src', dataUrl(resource));
        node.removeAttribute('loading');
    }
    const template = fragment.ownerDocument.createElement('template');
    template.content.appendChild(fragment);
    return { html: template.innerHTML, css: styles.map((style) => inlineFontStyles(style, loaded)).join('\n') };
}

function inlineFontStyles(style: string, resources: Map<string, Resource>): string {
    let usesFont = false;
    const css = style.replace(ASSET_URL, (_match, _quote: string, ref: string) => {
        const resource = resources.get(ref);
        if (resource?.mime !== 'font/woff2') return 'none';
        usesFont = true;
        return `url("${dataUrl(resource)}")`;
    });
    return usesFont ? sanitizeCssText(css) : '';
}

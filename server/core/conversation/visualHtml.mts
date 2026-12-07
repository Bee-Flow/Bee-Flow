/**
 * HTML and CSS from the AI for a show_visual frame (./a2uiVisual.mts), cut down to what cannot run code or reach
 * another host. The frame enforces the same (agent-hub/src/components/chat/visual/: sandbox="allow-scripts" without
 * same-origin, a Content-Security-Policy that allows only data: images and the host's own bridge script); this is the
 * second wall, and it keeps the stored answer free of other hosts' addresses.
 *
 * DOMPurify (with jsdom, as core/cms/blogMarkdown.js) does the parsing and the allow-list of elements and attributes
 * (no script, no event handler, no javascript: address). After it, a pass over the tree:
 *
 *   dropped elements   script, iframe, frame, frameset, object, embed, base, meta, link, noscript, template, portal,
 *                      applet, video, audio, source, track, a password or file input
 *   dropped attributes srcset, sizes, ping, action, formaction, target, background, poster, nonce, download,
 *                      integrity, crossorigin, http-equiv, lowsrc, dynsrc, longdesc
 *   links              an <a> keeps only an absolute http, https or mailto address (the host opens it, never the
 *                      frame); any other element's href keeps only a `#fragment` (SVG <use>)
 *   src                an <img> keeps a data: image, or the person's OWN stored image (/api/storage/file/users/<id>/...
 *                      or asset:img_...), which is read through core/media/imageAssetRefs.mts (ownership checked
 *                      there) and inlined as a data: URI within the byte budget; every other src is removed
 *   CSS                <style> text, style attributes and any attribute with url(...) go through ./visualCss.mts
 *
 * What was removed is reported in plain labels, so the model learns what the frame does not take.
 */

import { createRequire } from 'node:module';
import { sanitizeVisualCss, isDataImageUrl } from './visualCss.mts';

const nodeRequire = createRequire(import.meta.url);

/** The longest input parsed at all (characters); far above any frame that could fit the html cap. */
export const MAX_VISUAL_INPUT_CHARS = 600_000;
/** The most images one visual inlines. */
export const MAX_VISUAL_IMAGES = 12;

const FORBID_TAGS = [
    'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'base', 'meta', 'link', 'noscript', 'template', 'portal',
    'applet', 'video', 'audio', 'source', 'track', 'param', 'xmp', 'plaintext', 'noembed', 'noframes', 'map', 'area',
];
const DROP_ATTRS = new Set([
    'srcset', 'sizes', 'ping', 'action', 'formaction', 'target', 'background', 'poster', 'nonce', 'download', 'integrity',
    'crossorigin', 'http-equiv', 'lowsrc', 'dynsrc', 'longdesc', 'imagesrcset', 'imagesizes', 'manifest', 'codebase',
    'archive', 'classid', 'data', 'usemap',
]);
const DROP_INPUT_TYPES = new Set(['password', 'file']);
const OPENABLE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
const STORAGE_PATH = '/api/storage/file/';
const SHELL_TAGS = new Set(['remove', 'html', 'head', 'body']);
const ASSET_REF = 'asset:img_';

interface PurifyRemoved { element?: { nodeName?: string }; attribute?: { name?: string } | null }
interface Purify {
    sanitize(html: string, config: Record<string, unknown>): VisualElement | null;
    removed: PurifyRemoved[];
}
/** The few DOM members this module touches (jsdom's elements). */
export interface VisualElement {
    localName: string;
    attributes: ArrayLike<{ name: string; value: string }>;
    textContent: string | null;
    innerHTML: string;
    getAttribute(name: string): string | null;
    setAttribute(name: string, value: string): void;
    removeAttribute(name: string): void;
    remove(): void;
    querySelectorAll(selector: string): ArrayLike<VisualElement>;
}

/** An image reference resolved to a data: URI, or the reason it was not. */
export type ResolveVisualImage = (ref: string) => Promise<{ dataUrl: string } | { error: string }>;

export interface VisualHtmlOptions {
    /** Reads the person's own image (ownership checked by the resolver); without one, stored images are removed. */
    resolveImage?: ResolveVisualImage | null;
    /** UTF-8 bytes the result may take, images included. */
    budgetBytes: number;
}

export interface CleanVisual {
    html: string;
    /** Labels of what was removed, with counts ("<script> x2", "external image"). */
    removed: string[];
    /** Images inlined from the person's storage. */
    inlined: number;
}

let windowOf: unknown = null;
function purifier(): Purify {
    if (!windowOf) {
        const { JSDOM } = nodeRequire('jsdom') as { JSDOM: new (html: string) => { window: unknown } };
        windowOf = new JSDOM('').window;
    }
    const createDOMPurify = nodeRequire('dompurify') as (window: unknown) => Purify;
    return createDOMPurify(windowOf);
}

class Removals {
    private counts = new Map<string, number>();
    add(label: string): void { this.counts.set(label, (this.counts.get(label) ?? 0) + 1); }
    list(): string[] { return [...this.counts].map(([label, n]) => (n > 1 ? `${label} x${n}` : label)); }
}

/** An absolute http, https or mailto address, or null. */
function openableHref(raw: string): string | null {
    try {
        const url = new URL(raw.trim());
        return OPENABLE_PROTOCOLS.has(url.protocol) ? url.href : null;
    } catch {
        return null;
    }
}

function isStoredImageRef(src: string): boolean {
    const v = src.trim();
    return v.startsWith(STORAGE_PATH) || v.startsWith(ASSET_REF);
}

function cleanHref(el: VisualElement, name: string, value: string, removals: Removals): void {
    if (el.localName === 'a') {
        const href = openableHref(value);
        if (href) { el.setAttribute(name, href); return; }
        removals.add('link that is not http, https or mailto');
    } else if (value.trim().startsWith('#')) {
        return;
    } else {
        removals.add(`${name} on <${el.localName}>`);
    }
    el.removeAttribute(name);
}

function cleanCssAttr(el: VisualElement, name: string, value: string, removals: Removals): void {
    const clean = sanitizeVisualCss(value);
    for (const label of clean.dropped) removals.add(label);
    if (clean.css.trim()) el.setAttribute(name, clean.css);
    else el.removeAttribute(name);
}

/** One element's attributes; an <img> with a stored image is returned for inlining. */
function cleanAttributes(el: VisualElement, removals: Removals, pending: VisualElement[]): void {
    for (const { name: rawName, value } of Array.from(el.attributes)) {
        const name = rawName.toLowerCase();
        if (DROP_ATTRS.has(name)) { el.removeAttribute(rawName); removals.add(`${name} attribute`); continue; }
        if (name === 'href' || name === 'xlink:href') { cleanHref(el, rawName, value, removals); continue; }
        if (name === 'src') {
            if (el.localName === 'img' && isDataImageUrl(value)) continue;
            if (el.localName === 'img' && isStoredImageRef(value) && pending.length < MAX_VISUAL_IMAGES) { pending.push(el); continue; }
            el.removeAttribute(rawName);
            removals.add(el.localName === 'img' ? 'external image' : `src on <${el.localName}>`);
            continue;
        }
        if (name === 'style' || value.toLowerCase().includes('url(')) cleanCssAttr(el, rawName, value, removals);
    }
}

function cleanTree(body: VisualElement, removals: Removals, pending: VisualElement[]): void {
    for (const el of Array.from(body.querySelectorAll('*'))) {
        if (el.localName === 'input' && DROP_INPUT_TYPES.has((el.getAttribute('type') ?? '').trim().toLowerCase())) {
            el.remove();
            removals.add(`${(el.getAttribute('type') ?? '').toLowerCase()} input`);
            continue;
        }
        if (el.localName === 'style') {
            const clean = sanitizeVisualCss(el.textContent ?? '');
            for (const label of clean.dropped) removals.add(label);
            el.textContent = clean.css;
        }
        cleanAttributes(el, removals, pending);
    }
}

function labelOf(removed: PurifyRemoved): string | null {
    if (removed.attribute?.name) return `${removed.attribute.name.toLowerCase()} attribute`;
    const tag = removed.element?.nodeName?.toLowerCase();
    // DOMPurify's own parsing aid (<remove>) and the document shell are no removal of the model's.
    return tag && !tag.startsWith('#') && !SHELL_TAGS.has(tag) ? `<${tag}>` : null;
}

const utf8 = (text: string): number => Buffer.byteLength(text, 'utf8');

/** The stored images inlined one by one while the budget lasts; the rest lose their src. */
async function inlineImages(body: VisualElement, pending: VisualElement[], opts: VisualHtmlOptions, removals: Removals): Promise<number> {
    let inlined = 0;
    for (const img of pending) {
        const ref = img.getAttribute('src') ?? '';
        img.removeAttribute('src');
        if (!opts.resolveImage) { removals.add('stored image (not available here)'); continue; }
        const got = await opts.resolveImage(ref);
        if ('error' in got) { removals.add('image that is not one of your own'); continue; }
        if (utf8(body.innerHTML) + got.dataUrl.length > opts.budgetBytes) { removals.add('image over the size budget'); continue; }
        img.setAttribute('src', got.dataUrl);
        inlined++;
    }
    return inlined;
}

/** The AI's HTML for a frame: safe markup, the person's own images inlined, and what was removed. */
export async function sanitizeVisualHtml(html: string, opts: VisualHtmlOptions): Promise<CleanVisual> {
    const purify = purifier();
    const body = purify.sanitize(html.slice(0, MAX_VISUAL_INPUT_CHARS), {
        USE_PROFILES: { html: true, svg: true, svgFilters: true },
        FORBID_TAGS,
        ADD_TAGS: ['style'],
        RETURN_DOM: true,
        FORCE_BODY: true,
        ALLOW_UNKNOWN_PROTOCOLS: false,
    });
    const removals = new Removals();
    // A document that is a <frameset> has no body at all: nothing of it can be shown.
    if (!body) return { html: '', removed: ['<frameset>'], inlined: 0 };
    for (const r of purify.removed) {
        const label = labelOf(r);
        if (label) removals.add(label);
    }
    const pending: VisualElement[] = [];
    cleanTree(body, removals, pending);
    const inlined = await inlineImages(body, pending, opts, removals);
    return { html: body.innerHTML, removed: removals.list(), inlined };
}

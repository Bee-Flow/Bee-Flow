/**
 * The pictures inside the text of a designed document, found with plain string scans (no regular expression runs
 * over what a person or the model wrote):
 *
 *   findDataImages(text)     every `data:image/<type>;base64,<payload>` (in an attribute, a srcset, a CSS url())
 *   findAssetRefs(text)      every `asset:img_<hex>` reference
 *   placedWidthMm(text, at)  the printed width the <img> around position `at` asks for, in mm, or null
 *   replaceSpans(text, ...)  the text with those spans replaced, everything else exactly as written
 */

import { CONTENT_WIDTH_MM } from './limits.mts';

export interface Span { start: number; end: number }
export interface DataImageSpan extends Span { mime: string; base64: string }
export interface AssetRefSpan extends Span { id: string }

const DATA_IMAGE = 'data:image/';
const BASE64_MARK = ';base64,';
/** The picture types a designed document may hold, by the subtype a data: URL names. */
const TYPES: ReadonlyMap<string, string> = new Map([
    ['png', 'image/png'], ['jpeg', 'image/jpeg'], ['jpg', 'image/jpeg'], ['webp', 'image/webp'], ['gif', 'image/gif'], ['svg+xml', 'image/svg+xml'],
]);
export const ASSET_PREFIX = 'asset:';
const REF_START = `${ASSET_PREFIX}img_`;

const isBase64Char = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 43 || c === 47 || c === 61;
const isHex = (c: number): boolean => (c >= 48 && c <= 57) || (c >= 97 && c <= 102);
const isWordChar = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95;

/** Every base64 data: picture of a known type, in order. */
export function findDataImages(text: string): DataImageSpan[] {
    const out: DataImageSpan[] = [];
    const lower = text.toLowerCase();
    let from = 0;
    for (;;) {
        const at = lower.indexOf(DATA_IMAGE, from);
        if (at < 0) return out;
        from = at + DATA_IMAGE.length;
        const mark = lower.indexOf(BASE64_MARK, from);
        if (mark < 0 || mark - from > 16) continue;
        const mime = TYPES.get(lower.slice(from, mark));
        if (!mime) continue;
        const payloadStart = mark + BASE64_MARK.length;
        let end = payloadStart;
        while (end < text.length && isBase64Char(text.charCodeAt(end))) end += 1;
        if (end === payloadStart) continue;
        out.push({ start: at, end, mime, base64: text.slice(payloadStart, end) });
        from = end;
    }
}

/** Every `asset:img_<hex>` reference, in order (an id of 8 to 64 characters, as stores/imageAssets.mts makes them). */
export function findAssetRefs(text: string): AssetRefSpan[] {
    const out: AssetRefSpan[] = [];
    let from = 0;
    for (;;) {
        const at = text.indexOf(REF_START, from);
        if (at < 0) return out;
        let end = at + REF_START.length;
        while (end < text.length && isHex(text.charCodeAt(end))) end += 1;
        from = Math.max(end, at + 1);
        const id = text.slice(at + ASSET_PREFIX.length, end);
        if (id.length < 8 || id.length > 64 || (end < text.length && isWordChar(text.charCodeAt(end)))) continue;
        out.push({ start: at, end, id });
    }
}

/** The distinct picture ids a text references. */
export function refsIn(text: string): string[] {
    return [...new Set(findAssetRefs(text).map((r) => r.id))];
}

/** The text with each span replaced by its value; spans must not overlap. */
export function replaceSpans(text: string, spans: ReadonlyArray<Span & { value: string }>): string {
    if (spans.length === 0) return text;
    const sorted = [...spans].sort((a, b) => a.start - b.start);
    let out = '';
    let from = 0;
    for (const s of sorted) {
        out += text.slice(from, s.start) + s.value;
        from = s.end;
    }
    return out + text.slice(from);
}

const UNIT_MM: ReadonlyMap<string, number> = new Map([
    ['mm', 1], ['cm', 10], ['in', 25.4], ['pt', 25.4 / 72], ['pc', 25.4 / 6], ['px', 25.4 / 96], ['q', 0.25],
]);

/** A CSS length (or an HTML width attribute, in pixels) in mm; a percentage of the text column; null for anything else. */
export function lengthMm(raw: string, bareIsPx = false): number | null {
    const value = raw.trim().toLowerCase().split('!')[0].trim();
    let i = 0;
    while (i < value.length && ((value[i] >= '0' && value[i] <= '9') || value[i] === '.')) i += 1;
    const n = Number(value.slice(0, i));
    if (i === 0 || !Number.isFinite(n) || n <= 0) return null;
    const unit = value.slice(i).trim();
    if (unit === '%') return (n / 100) * CONTENT_WIDTH_MM;
    if (unit === '' && bareIsPx) return n * (25.4 / 96);
    const factor = UNIT_MM.get(unit);
    return factor === undefined ? null : n * factor;
}

const SPACE = ' \n\t\r';
/** The index of the first character at or after `i` that is not in `chars`. */
function skip(tag: string, i: number, chars: string): number {
    let at = i;
    while (at < tag.length && chars.includes(tag[at])) at += 1;
    return at;
}
/** The index of the first character at or after `i` that is in `stops`. */
function until(tag: string, i: number, stops: string): number {
    let at = i;
    while (at < tag.length && !stops.includes(tag[at])) at += 1;
    return at;
}

/** One attribute value starting at `i` (quoted or bare): the value and where the scan goes on. */
function valueAt(tag: string, i: number): { value: string; next: number } {
    const quote = tag[i] === '"' || tag[i] === "'" ? tag[i] : '';
    if (!quote) {
        const end = until(tag, i, `${SPACE}>`);
        return { value: tag.slice(i, end), next: end };
    }
    const close = tag.indexOf(quote, i + 1);
    const end = close < 0 ? tag.length : close;
    return { value: tag.slice(i + 1, end), next: end + 1 };
}

/** The attributes of one start tag (`<img a="1" b='2' c=3>`), lower-cased names, values unquoted. */
function attributesOf(tag: string): Map<string, string> {
    const attrs = new Map<string, string>();
    let i = until(tag, 0, SPACE);
    while (i < tag.length) {
        i = skip(tag, i, `${SPACE}/`);
        const nameEnd = until(tag, i, `${SPACE}=/>`);
        const name = tag.slice(i, nameEnd).toLowerCase();
        if (!name) break;
        if (tag[nameEnd] !== '=') { attrs.set(name, ''); i = nameEnd; continue; }
        const { value, next } = valueAt(tag, nameEnd + 1);
        attrs.set(name, value);
        i = next;
    }
    return attrs;
}

/** `width` and `max-width` of a style attribute, in mm (null when not given as a length). */
function styleWidths(style: string): { width: number | null; max: number | null } {
    let width: number | null = null;
    let max: number | null = null;
    for (const declaration of style.split(';')) {
        const colon = declaration.indexOf(':');
        if (colon < 0) continue;
        const prop = declaration.slice(0, colon).trim().toLowerCase();
        if (prop === 'width') width = lengthMm(declaration.slice(colon + 1));
        else if (prop === 'max-width') max = lengthMm(declaration.slice(colon + 1));
    }
    return { width, max };
}

/** The `<img …>` start tag `at` stands in, without its `>`, or null when `at` is not inside one. */
function imgTagAround(text: string, at: number): string | null {
    const tagStart = text.lastIndexOf('<', at);
    if (tagStart < 0 || text.slice(tagStart + 1, tagStart + 4).toLowerCase() !== 'img' || !SPACE.includes(text[tagStart + 4] ?? 'x')) return null;
    const closeBefore = text.indexOf('>', tagStart);
    if (closeBefore >= 0 && closeBefore < at) return null;
    const tagEnd = text.indexOf('>', at);
    return text.slice(tagStart, tagEnd < 0 ? text.length : tagEnd);
}

/**
 * The printed width the `<img>` tag around `at` asks for, in mm: its style width (capped by a style max-width), else
 * its width attribute. Null when `at` is not inside an <img> start tag or the tag gives no usable width (the
 * document's stylesheet may still size it).
 */
export function placedWidthMm(text: string, at: number): number | null {
    const tag = imgTagAround(text, at);
    if (tag === null) return null;
    const attrs = attributesOf(tag);
    const { width, max } = styleWidths(attrs.get('style') || '');
    const attrWidth = attrs.has('width') ? lengthMm(attrs.get('width') || '', true) : null;
    const chosen = width ?? attrWidth;
    if (chosen === null) return max;
    return max === null ? chosen : Math.min(chosen, max);
}

import { useQuery } from '@tanstack/react-query';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { studioAppFetch } from '@/api/queries/studioApps';
import { assetNeedsFetch, assetUrl, type AssetTransport } from '../../assets/assetUrl';
import { FONT_STACKS } from '../../appDesign';
import { FONT_ROLE_FAMILIES } from '../../fonts/fontRoles';

/**
 * App Studio runtime: the app's fonts inside a react_block's sealed frame.
 *
 * The frame's policy allows fonts only as data: URLs (frameDoc.ts SEALED_FRAME_CSP) and the frame
 * may fetch nothing, so a family name alone falls back to a system font there. The HOST reads the
 * files instead and hands the frame `@font-face` rules whose source is the bytes themselves:
 *   - a design font (fonts/designFonts.css, marketing/self-hosted-fonts.css): the woff2 file the
 *     page's own stylesheet names, same-origin and under /fonts/ only;
 *   - an uploaded font of a font role (`asset:<id>`, registered as app-font-<id>): by the address
 *     and the transport fonts/AppFontFaces.tsx already uses for this viewer, nothing wider.
 * Only the faces that cover Latin are taken (another script falls back per glyph), the upright
 * ones first. A file above FONT_FILE_MAX_BYTES is skipped, and the rules stop before their bytes
 * pass FONT_TOTAL_MAX_BYTES. The sealed relay allows for the base64 encoding and rule headers.
 *
 * Every file is read once per page (a module cache shared by all blocks, one request in flight
 * per address) and the result of a set of faces is kept (and the query of a set of stacks), so a
 * second block gets it at once. The block never waits: it draws with the fallback and its frame
 * is rebuilt once the rules arrive.
 */

/** The largest font file embedded. The design fonts are 8–48 KB a file (agent-hub/public/fonts). */
export const FONT_FILE_MAX_BYTES = 64 * 1024;
/** All the font bytes one frame carries: a body and a heading family of three weights each fit. */
export const FONT_TOTAL_MAX_BYTES = 192 * 1024;

/** One face to embed: the family it declares and where its bytes are. */
export interface FrameFontFace {
    family: string;
    url: string;
    weight: string;
    style: string;
    range: string;
    /** 'static': a same-origin file the page's stylesheet names; 'asset': an uploaded font of the app. */
    kind: 'static' | 'asset';
}

const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'emoji', 'math', 'fangsong', 'inherit', 'initial', 'unset']);
const FAMILY_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 _-';
const HEX_CHARS = '0123456789abcdefABCDEF';
const WEIGHT_CHARS = '0123456789 ';
const ASSET_FAMILY_PREFIX = 'app-font-';

function keep(text: string, chars: string): string {
    let out = '';
    for (const ch of text) if (chars.includes(ch)) out += ch;
    return out;
}

/** A unicode-range with only well-formed `U+hex`, `U+hex-hex` and `U+hex?` entries; '' when none is. */
function cleanRange(range: string): string {
    const kept: string[] = [];
    for (const raw of range.split(',')) {
        const part = raw.trim();
        if (!part.toUpperCase().startsWith('U+')) continue;
        const ends = part.slice(2).split('-');
        const wellFormed = ends.length <= 2 && ends.every((end) => end.length >= 1 && end.length <= 6
            && [...end].every((ch) => HEX_CHARS.includes(ch) || (ch === '?' && ends.length === 1)));
        if (wellFormed) kept.push(`U+${ends.join('-').toUpperCase()}`);
    }
    return kept.join(',');
}

/** The family names of a font-family list, unquoted, without the generic keywords. */
export function familyNames(stack: string): string[] {
    const out: string[] = [];
    for (const part of String(stack || '').split(',')) {
        const name = part.trim().split('"').join('').split("'").join('').trim();
        if (name && !GENERIC.has(name.toLowerCase()) && !name.startsWith('-')) out.push(name);
    }
    return out;
}

/** Does a unicode-range cover Basic Latin? An empty range covers everything. */
export function coversLatin(range: string): boolean {
    const text = range.trim();
    if (!text) return true;
    const A = 0x41;
    for (const raw of text.split(',')) {
        const part = raw.trim().toUpperCase();
        if (!part.startsWith('U+')) continue;
        const body = part.slice(2);
        const [lo, hi] = body.includes('-') ? body.split('-') : [body.split('?').join('0'), body.split('?').join('F')];
        const from = parseInt(lo, 16);
        const to = parseInt(hi, 16);
        if (Number.isFinite(from) && Number.isFinite(to) && from <= A && A <= to) return true;
    }
    return false;
}

/** The first `url(…)` of a src descriptor, unquoted. */
function firstUrl(src: string): string | null {
    const at = src.indexOf('url(');
    if (at === -1) return null;
    const end = src.indexOf(')', at);
    if (end === -1) return null;
    return src.slice(at + 4, end).trim().split('"').join('').split("'").join('');
}

/** A same-origin woff2 under a /fonts/ directory, as an absolute address; null for anything else. */
function staticFontUrl(raw: string, doc: Document): string | null {
    let url: URL;
    try {
        url = new URL(raw, doc.baseURI);
    } catch {
        return null;
    }
    const here = doc.defaultView?.location.origin;
    if (!here || url.origin !== here || url.username || url.password) return null;
    if (!url.pathname.includes('/fonts/') || !url.pathname.toLowerCase().endsWith('.woff2')) return null;
    return url.href;
}

function isFontFaceRule(rule: CSSRule): rule is CSSFontFaceRule {
    return rule.cssText.trim().toLowerCase().startsWith('@font-face') && 'style' in rule;
}

/** Every @font-face of the page's stylesheets whose source is one of its own font files. */
function stylesheetFaces(doc: Document): FrameFontFace[] {
    const out: FrameFontFace[] = [];
    for (const sheet of Array.from(doc.styleSheets)) {
        let rules: CSSRuleList;
        try {
            rules = sheet.cssRules;
        } catch {
            continue; // another origin's sheet: not ours to read
        }
        for (const rule of Array.from(rules)) {
            if (!isFontFaceRule(rule)) continue;
            const family = familyNames(rule.style.getPropertyValue('font-family'))[0];
            const raw = firstUrl(rule.style.getPropertyValue('src'));
            const url = raw ? staticFontUrl(raw, doc) : null;
            if (!family || !url) continue;
            out.push({
                family,
                url,
                weight: rule.style.getPropertyValue('font-weight').trim(),
                style: rule.style.getPropertyValue('font-style').trim(),
                range: rule.style.getPropertyValue('unicode-range').trim(),
                kind: 'static',
            });
        }
    }
    return out;
}

/** The uploaded font a family name stands for (app-font-<id>), addressed for this viewer. */
function assetFace(family: string, transport: AssetTransport): FrameFontFace | null {
    if (!family.startsWith(ASSET_FAMILY_PREFIX)) return null;
    const url = assetUrl(`asset:${family.slice(ASSET_FAMILY_PREFIX.length)}`, transport);
    return url ? { family, url, weight: '', style: '', range: '', kind: 'asset' } : null;
}

/** The families Bee Flow serves itself: the font roles' and the design pairings' (appDesign.ts FONT_STACKS). */
const KNOWN_FAMILIES = new Set([...Object.values(FONT_ROLE_FAMILIES).map((f) => f.family), ...familyNames(Object.values(FONT_STACKS).join(','))].map((f) => f.toLowerCase()));

/** What the page offers for a set of stacks: the faces to embed, and whether a design font has no rules yet. */
export interface FontFaceScan {
    faces: FrameFontFace[];
    /** A design font is named but its stylesheet has not arrived (AppFontLoader loads it on demand). */
    waiting: boolean;
}

/**
 * The faces to embed for the families in `stacks`, in the order they are worth their bytes: the
 * first stack's upright faces first, italics after. Latin-covering faces only, each address once.
 */
export function frameFontFaces(doc: Document, stacks: readonly string[], transport: AssetTransport): FontFaceScan {
    const wanted: string[] = [];
    for (const stack of stacks) for (const name of familyNames(stack)) if (!wanted.includes(name)) wanted.push(name);
    if (!wanted.length) return { faces: [], waiting: false };
    const sheetFaces = stylesheetFaces(doc);
    const picked: FrameFontFace[] = [];
    let waiting = false;
    for (const name of wanted) {
        const asset = assetFace(name, transport);
        if (asset) { picked.push(asset); continue; }
        const lower = name.toLowerCase();
        const faces = sheetFaces.filter((f) => f.family.toLowerCase() === lower && coversLatin(f.range));
        if (!faces.length && KNOWN_FAMILIES.has(lower)) waiting = true;
        picked.push(...faces.filter((f) => f.style !== 'italic'), ...faces.filter((f) => f.style === 'italic'));
    }
    const seen = new Set<string>();
    return { faces: picked.filter((f) => (seen.has(f.url) ? false : (seen.add(f.url), true))), waiting };
}

/** The media type of font bytes by their signature, or null when they are not a font (an HTML fallback page, say). */
function fontMime(bytes: Uint8Array): string | null {
    const sig = String.fromCharCode(...bytes.subarray(0, 4));
    if (sig === 'wOF2') return 'font/woff2';
    if (sig === 'wOFF') return 'font/woff';
    if (sig === 'OTTO') return 'font/otf';
    if (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0) return 'font/ttf';
    return null;
}

function toBase64(bytes: Uint8Array): string {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
}

/** A font file as embeddable data, or null (missing, not a font, over the per-file cap). */
interface FontData { mime: string; base64: string; bytes: number }

/** The response for a face: a page file by a plain same-origin GET, an asset through the viewer's transport. */
function requestFont(face: FrameFontFace, transport: AssetTransport): Promise<Response> {
    if (face.kind === 'asset' && assetNeedsFetch(transport)) return studioAppFetch(face.url);
    // A static file of this site (or the app's asset address, where the cookie or the page token is
    // the credential, as AppFontFaces links it): not an API call, so not through the typed request layer.
    return window.fetch(face.url, { credentials: face.kind === 'asset' ? 'include' : 'same-origin' });
}

async function readFont(face: FrameFontFace, transport: AssetTransport): Promise<FontData | null> {
    try {
        const res = await requestFont(face, transport);
        const declared = Number(res.headers?.get('content-length'));
        if (!res.ok || (Number.isFinite(declared) && declared > FONT_FILE_MAX_BYTES)) return null;
        const bytes = new Uint8Array(await res.arrayBuffer());
        const mime = bytes.length <= FONT_FILE_MAX_BYTES ? fontMime(bytes) : null;
        return mime ? { mime, base64: toBase64(bytes), bytes: bytes.length } : null;
    } catch {
        return null; // a font is never worth breaking the block for: the fallback stands
    }
}

const fileCache = new Map<string, Promise<FontData | null>>();
const cssCache = new Map<string, string>();

function fontData(face: FrameFontFace, transport: AssetTransport): Promise<FontData | null> {
    let pending = fileCache.get(face.url);
    if (!pending) {
        pending = readFont(face, transport);
        fileCache.set(face.url, pending);
    }
    return pending;
}

/** One @font-face rule, every part reduced to the characters its descriptor needs. */
function faceRule(face: FrameFontFace, data: FontData): string {
    const family = keep(face.family, FAMILY_CHARS).trim();
    const weight = keep(face.weight, WEIGHT_CHARS).trim() || (face.weight === 'bold' ? '700' : '');
    const style = face.style === 'italic' || face.style === 'oblique' ? face.style : 'normal';
    const range = cleanRange(face.range);
    return `@font-face{font-family:"${family}";src:url(data:${data.mime};base64,${data.base64});`
        + `${weight ? `font-weight:${weight};` : ''}font-style:${style};font-display:swap;${range ? `unicode-range:${range};` : ''}}`;
}

/** The faces whose bytes arrived, as rules, in order, until the next one would pass the total cap. */
export function fontFaceCss(loaded: ReadonlyArray<readonly [FrameFontFace, FontData | null]>): string {
    let total = 0;
    let css = '';
    for (const [face, data] of loaded) {
        if (!data) continue;
        if (total + data.bytes > FONT_TOTAL_MAX_BYTES) break;
        total += data.bytes;
        css += faceRule(face, data);
    }
    return css;
}

const keyOf = (faces: readonly FrameFontFace[]) => faces.map((f) => f.url).join('\n');

/** The rules for `faces`: each file read once per page, the set's result kept. */
export async function loadFontCss(faces: readonly FrameFontFace[], transport: AssetTransport): Promise<string> {
    if (!faces.length) return '';
    const key = keyOf(faces);
    const known = cssCache.get(key);
    if (known !== undefined) return known;
    const loaded = await Promise.all(faces.map(async (face) => [face, await fontData(face, transport)] as const));
    const css = fontFaceCss(loaded);
    cssCache.set(key, css);
    return css;
}

/** Forget every file and result (tests). */
export function resetFrameFontCache(): void {
    fileCache.clear();
    cssCache.clear();
}

/** How often, and how far apart, the page is looked at again for a design font whose rules load on demand. */
const RESCAN_TRIES = 5;
const RESCAN_MS = 400;

/**
 * The rules for the families of `stacks` on this page: the faces are read from the page's
 * stylesheets, again a few times while a design font's stylesheet is still on its way.
 */
export async function frameFontCss(doc: Document, stacks: readonly string[], transport: AssetTransport, wait = RESCAN_MS): Promise<string> {
    let scan = frameFontFaces(doc, stacks, transport);
    for (let tries = RESCAN_TRIES; scan.waiting && tries > 0; tries -= 1) {
        await new Promise((resolve) => { setTimeout(resolve, wait); });
        scan = frameFontFaces(doc, stacks, transport);
    }
    return loadFontCss(scan.faces, transport);
}

/**
 * The @font-face rules for the app fonts named in `stacks` (the body and heading stacks the block
 * theme resolved), '' until they arrive. Never blocks the block: it draws with the fallback first.
 * A query per set of stacks and viewer, kept for the page; off where there is no query provider
 * (the headless screenshot mount), which then keeps the fallback.
 */
export function useFrameFontCss(stacks: readonly string[], transport: AssetTransport): string {
    const { client, attached } = useOptionalQueryClient();
    const { appId = null, publicToken = null } = transport;
    const named = stacks.some((stack) => familyNames(stack).length > 0);
    const { data } = useQuery({
        queryKey: ['react-block-frame-fonts', ...stacks, appId, publicToken],
        queryFn: () => frameFontCss(document, stacks, { appId, publicToken }),
        enabled: attached && named && typeof document !== 'undefined',
        staleTime: Infinity,
        gcTime: Infinity,
        retry: false,
    }, client);
    return data ?? '';
}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    coversLatin, familyNames, FONT_FILE_MAX_BYTES, FONT_TOTAL_MAX_BYTES, fontFaceCss, frameFontCss, frameFontFaces, loadFontCss, resetFrameFontCache,
    type FrameFontFace,
} from './frameFonts';

const ORIGIN = 'http://localhost:3000';
const TRANSPORT = { appId: 'app_1', publicToken: null };

/** A @font-face rule as a browser's CSSOM shows it (jsdom's drops the src and range descriptors). */
function faceRule(descriptors: Record<string, string>) {
    return {
        cssText: `@font-face { font-family: ${descriptors['font-family']}; }`,
        style: { getPropertyValue: (name: string) => descriptors[name] ?? '' },
    };
}

/** A document whose stylesheets hold `rules`, plus one sheet from another origin that refuses to be read. */
function pageWith(rules: unknown[]): Document {
    const foreign = { get cssRules(): never { throw new DOMException('cross-origin', 'SecurityError'); } };
    return { styleSheets: [foreign, { cssRules: rules }], baseURI: `${ORIGIN}/apps/x`, defaultView: { location: { origin: ORIGIN } } } as unknown as Document;
}

const CABINET = faceRule({ 'font-family': '"Cabinet Grotesk"', src: 'url("/fonts/cabinet-grotesk/CabinetGrotesk-Variable.woff2") format("woff2-variations"), url("/fonts/cabinet-grotesk/CabinetGrotesk-Variable.woff2") format("woff2")', 'font-weight': '100 900', 'font-style': 'normal' });
const PLEX_LATIN = faceRule({ 'font-family': '"IBM Plex Sans"', src: 'url("/fonts/ibm-plex-sans/latin-400.woff2") format("woff2")', 'font-weight': '400', 'font-style': 'normal', 'unicode-range': 'U+0000-00FF, U+0131' });
const PLEX_CYRILLIC = faceRule({ 'font-family': '"IBM Plex Sans"', src: 'url("/fonts/ibm-plex-sans/cyrillic-400.woff2") format("woff2")', 'font-weight': '400', 'font-style': 'normal', 'unicode-range': 'U+0400-045F' });
const SATOSHI_ITALIC = faceRule({ 'font-family': 'Satoshi', src: "url('/fonts/satoshi/Satoshi-VariableItalic.woff2')", 'font-weight': '100 900', 'font-style': 'italic' });
const SATOSHI = faceRule({ 'font-family': 'Satoshi', src: "url('/fonts/satoshi/Satoshi-Variable.woff2')", 'font-weight': '100 900', 'font-style': 'normal' });
const FOREIGN_HOST = faceRule({ 'font-family': 'Satoshi', src: 'url("https://fonts.example.com/fonts/satoshi.woff2")', 'font-style': 'normal' });
const NOT_FONTS_DIR = faceRule({ 'font-family': 'Satoshi', src: 'url("/api/studio-apps/x/data.woff2")', 'font-style': 'normal' });
const NOT_WOFF2 = faceRule({ 'font-family': 'Satoshi', src: 'url("/fonts/satoshi/Satoshi.ttf")', 'font-style': 'normal' });

/** Bytes that start like a woff2 file, `size` long. */
function woff2(size: number): ArrayBuffer {
    const bytes = new Uint8Array(size);
    bytes.set([0x77, 0x4f, 0x46, 0x32]);
    return bytes.buffer;
}

function respond(body: ArrayBuffer, init: ResponseInit = {}) {
    return new Response(body, { status: 200, ...init });
}

describe('frame fonts: which faces', () => {
    it('reads family names from a stack, without quotes and generic keywords', () => {
        expect(familyNames(`"Cabinet Grotesk", system-ui, -apple-system, sans-serif`)).toEqual(['Cabinet Grotesk']);
        expect(familyNames(`'Fraunces', Georgia, "Times New Roman", serif`)).toEqual(['Fraunces', 'Georgia', 'Times New Roman']);
        expect(familyNames('')).toEqual([]);
    });

    it('knows which unicode ranges cover Latin', () => {
        expect(coversLatin('')).toBe(true);
        expect(coversLatin('U+0000-00FF, U+0131')).toBe(true);
        expect(coversLatin('U+00??')).toBe(true);
        expect(coversLatin('U+0400-045F, U+0490-0491')).toBe(false);
    });

    it('takes the same-origin /fonts/ woff2 faces of the families in use, Latin only, upright first', () => {
        const page = pageWith([SATOSHI_ITALIC, SATOSHI, CABINET, PLEX_CYRILLIC, PLEX_LATIN, FOREIGN_HOST, NOT_FONTS_DIR, NOT_WOFF2]);
        const { faces, waiting } = frameFontFaces(page, [`"Satoshi", system-ui, sans-serif`, `'IBM Plex Sans', sans-serif`], TRANSPORT);
        expect(waiting).toBe(false);
        expect(faces.map((f) => f.url)).toEqual([
            `${ORIGIN}/fonts/satoshi/Satoshi-Variable.woff2`,
            `${ORIGIN}/fonts/satoshi/Satoshi-VariableItalic.woff2`,
            `${ORIGIN}/fonts/ibm-plex-sans/latin-400.woff2`,
        ]);
        expect(faces[0]).toMatchObject({ family: 'Satoshi', weight: '100 900', style: 'normal', kind: 'static' });
    });

    it('takes nothing for a system font, and says when a design font has no rules on the page yet', () => {
        expect(frameFontFaces(pageWith([CABINET]), ['system-ui, sans-serif'], TRANSPORT)).toEqual({ faces: [], waiting: false });
        expect(frameFontFaces(pageWith([]), [`'Geist', system-ui`], TRANSPORT)).toEqual({ faces: [], waiting: true });
        expect(frameFontFaces(pageWith([]), ['Comic Sans MS'], TRANSPORT)).toEqual({ faces: [], waiting: false });
    });

    it('addresses an uploaded font of a role through the viewer\'s own asset address, nothing else', () => {
        const { faces } = frameFontFaces(pageWith([]), [`'app-font-logo_1', system-ui`], TRANSPORT);
        expect(faces).toHaveLength(1);
        expect(faces[0]).toMatchObject({ family: 'app-font-logo_1', kind: 'asset' });
        expect(faces[0].url).toContain('/api/studio-apps/app_1/assets/logo_1');
        expect(frameFontFaces(pageWith([]), [`'app-font-logo_1'`], { appId: null, publicToken: null }).faces).toEqual([]);
    });
});

describe('frame fonts: the bytes', () => {
    let fetchSpy: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        resetFrameFontCache();
        fetchSpy = vi.spyOn(window, 'fetch');
    });
    afterEach(() => { fetchSpy.mockRestore(); });

    const face = (url: string, over: Partial<FrameFontFace> = {}): FrameFontFace => ({ family: 'Satoshi', url: `${ORIGIN}${url}`, weight: '100 900', style: 'normal', range: '', kind: 'static', ...over });

    it('embeds a face as a data: woff2 rule; each file is read once, also by two blocks at the same time', async () => {
        fetchSpy.mockImplementation(async () => respond(woff2(16)));
        const faces = [face('/fonts/satoshi/a.woff2')];
        const [a, b] = await Promise.all([loadFontCss(faces, TRANSPORT), loadFontCss([...faces], TRANSPORT)]);
        expect(a).toBe(b);
        expect(a.startsWith('@font-face{font-family:"Satoshi";src:url(data:font/woff2;base64,d09GMg')).toBe(true);
        expect(a).toContain('font-weight:100 900;font-style:normal;font-display:swap;}');
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(fetchSpy.mock.calls[0][1]).toMatchObject({ credentials: 'same-origin' });
        await loadFontCss([face('/fonts/satoshi/a.woff2'), face('/fonts/satoshi/b.woff2')], TRANSPORT);
        expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('skips a file over the per-file cap (by its header or its bytes) and anything that is not a font', async () => {
        fetchSpy.mockImplementation(async (url: RequestInfo | URL) => {
            const u = String(url);
            if (u.endsWith('declared.woff2')) return respond(woff2(16), { headers: { 'content-length': String(FONT_FILE_MAX_BYTES + 1) } });
            if (u.endsWith('big.woff2')) return respond(woff2(FONT_FILE_MAX_BYTES + 1));
            if (u.endsWith('html.woff2')) return respond(new TextEncoder().encode('<!doctype html><p>app</p>').buffer as ArrayBuffer);
            if (u.endsWith('missing.woff2')) return new Response('', { status: 404 });
            throw new Error('offline');
        });
        const css = await loadFontCss(['declared', 'big', 'html', 'missing', 'offline'].map((n) => face(`/fonts/x/${n}.woff2`)), TRANSPORT);
        expect(css).toBe('');
    });

    it('stops before the total cap, keeping the faces in their order of worth', () => {
        const third = Math.floor(FONT_TOTAL_MAX_BYTES / 3) + 1;
        const data = { mime: 'font/woff2', base64: 'AAAA', bytes: third };
        const css = fontFaceCss([[face('/fonts/a.woff2', { family: 'A' }), data], [face('/fonts/b.woff2', { family: 'B' }), data], [face('/fonts/c.woff2', { family: 'C' }), data]]);
        expect(css).toContain('font-family:"A"');
        expect(css).toContain('font-family:"B"');
        expect(css).not.toContain('font-family:"C"');
    });

    it('escapes every descriptor: nothing a stylesheet name, weight or range holds can leave its rule', () => {
        const data = { mime: 'font/woff2', base64: 'AAAA', bytes: 4 };
        const css = fontFaceCss([[face('/fonts/a.woff2', { family: 'Evil";}body{background:url(//x)}', weight: '400;}x{', style: 'normal}', range: 'U+0041;} @import url(//x)' }), data]]);
        expect(css).toBe('@font-face{font-family:"Evilbodybackgroundurlx";src:url(data:font/woff2;base64,AAAA);font-weight:400;font-style:normal;font-display:swap;}');
        expect(css.match(/[{}]/g)).toEqual(['{', '}']);
        expect(fontFaceCss([[face('/fonts/a.woff2', { range: 'U+0000-00ff, U+04??, U+zz, U+1-2-3' }), data]])).toContain('unicode-range:U+0000-00FF,U+04??;');
    });

    it('looks at the page again while a design font\'s stylesheet is still on its way', async () => {
        fetchSpy.mockImplementation(async () => respond(woff2(16)));
        const rules: unknown[] = [];
        const page = pageWith(rules);
        setTimeout(() => { rules.push(SATOSHI); }, 5);
        const css = await frameFontCss(page, [`'Satoshi', sans-serif`], TRANSPORT, 10);
        expect(css).toContain('font-family:"Satoshi"');
        expect(await frameFontCss(pageWith([]), ['system-ui'], TRANSPORT, 1)).toBe('');
    });

    it('reads an uploaded font with the viewer\'s cookie, like the app page links it', async () => {
        fetchSpy.mockImplementation(async () => respond(woff2(8)));
        const css = await loadFontCss([{ family: 'app-font-f1', url: '/api/studio-apps/app_1/assets/f1', weight: '', style: '', range: '', kind: 'asset' }], TRANSPORT);
        expect(css).toContain('font-family:"app-font-f1"');
        expect(fetchSpy.mock.calls[0][1]).toMatchObject({ credentials: 'include' });
    });
});

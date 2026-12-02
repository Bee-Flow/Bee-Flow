// @typecheck
/**
 * Deck theme options — how a presentation LOOKS, as data.
 *
 * The document house style says what an organisation's paper looks like:
 * one accent, ink, muted, a font stack, a logo. A deck needs more decisions
 * than a letter does — is the title in a band or plain, is the slide light
 * or dark, how does a table read, where does the logo sit — and it needs
 * them as choices a person can make and see, not as CSS the model invents.
 * So the deck has its own small vocabulary here, stored under `deck` in the
 * house style and overridable per call (a chat argument, an automation node's
 * "Look" section, an App Studio step) for the deck in somebody else's brand.
 *
 * TWO INVARIANTS THIS MODULE OWNS:
 *
 *  1. CONTRAST IS ENFORCED, NEVER TRUSTED. `resolveDeckTheme` derives every
 *     text colour from the surface it sits on: a house style whose "ink" is
 *     near-white (it happens — a letterhead designed against a dark panel)
 *     must not produce a deck whose table reads white-on-white. A preferred
 *     colour is kept only when it clears WCAG's 4.5:1; otherwise the darker
 *     or lighter of two safe inks wins.
 *  2. THE RESOLVED THEME IS COMPLETE. Both renderers (officegen for .pptx,
 *     documentRenderer for the PDF deck) read the same resolved object and
 *     never fall back on their own defaults, so the two formats agree.
 *
 * Pure: no I/O, no dependencies. The house style module normalises and
 * stores; the renderers consume.
 */

// ── Vocabulary ──────────────────────────────────────────────────────────

/**
 * The visual families. Each one fixes what the others leave open: the slide
 * surface, how a title is set, and what colour body text wants. A person
 * picks a preset first and adjusts from there.
 */
const DECK_PRESETS = Object.freeze({
    band: {
        label: 'Title band',
        description: 'White slides with the title in a coloured band across the top.',
        background: '#FFFFFF', titleStyle: 'band', text: null, titleColor: null,
    },
    clean: {
        label: 'Clean',
        description: 'White slides, the title in the accent colour with a thin rule under it.',
        background: '#FFFFFF', titleStyle: 'rule', text: null, titleColor: 'accent',
    },
    bold: {
        label: 'Bold',
        description: 'Every slide in the accent colour, white titles and text.',
        background: 'accent', titleStyle: 'plain', text: null, titleColor: null,
    },
    dark: {
        label: 'Dark',
        description: 'Charcoal slides, titles in the accent colour, light text.',
        background: '#16191F', titleStyle: 'rule', text: null, titleColor: 'accent',
    },
});
const DECK_PRESET_IDS = Object.freeze(Object.keys(DECK_PRESETS));

/** Typefaces PowerPoint, Keynote and Collabora all carry (or substitute metrically). */
const DECK_FONTS = Object.freeze([
    'Calibri', 'Arial', 'Helvetica', 'Verdana', 'Segoe UI', 'Trebuchet MS', 'Century Gothic',
    'Georgia', 'Cambria', 'Times New Roman', 'Garamond', 'Consolas',
]);
/** The document font KEY → a deck typeface, when the deck does not choose its own. */
const FONT_KEY_TO_FACE = Object.freeze({ sans: 'Calibri', serif: 'Cambria', mono: 'Consolas' });
/** A deck typeface → the CSS stack the PDF deck uses. */
const FACE_TO_STACK = Object.freeze({
    Calibri: 'Calibri, Carlito, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    Arial: 'Arial, "Liberation Sans", Helvetica, sans-serif',
    Helvetica: 'Helvetica, Arial, "Liberation Sans", sans-serif',
    Verdana: 'Verdana, "DejaVu Sans", Geneva, sans-serif',
    'Segoe UI': '"Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    'Trebuchet MS': '"Trebuchet MS", "Fira Sans", Helvetica, sans-serif',
    'Century Gothic': '"Century Gothic", "URW Gothic", Futura, sans-serif',
    Georgia: 'Georgia, "DejaVu Serif", serif',
    Cambria: 'Cambria, Caladea, Georgia, serif',
    'Times New Roman': '"Times New Roman", "Liberation Serif", Times, serif',
    Garamond: 'Garamond, "EB Garamond", Georgia, serif',
    Consolas: 'Consolas, "Liberation Mono", Menlo, monospace',
});

const COVER_STYLES = Object.freeze({
    accent: { label: 'Accent block', description: 'A full accent-colour cover with the title in white.' },
    light: { label: 'Light', description: 'A white cover with the title in the accent colour and the logo large.' },
    split: { label: 'Split', description: 'An accent panel on the left with the logo, the title on the right.' },
});
const TABLE_STYLES = Object.freeze({
    banded: { label: 'Banded', description: 'A coloured header row and alternating row shading.' },
    lines: { label: 'Lines', description: 'A coloured header, thin horizontal lines between rows.' },
    minimal: { label: 'Minimal', description: 'No borders; a bold header in the accent colour.' },
});
const LOGO_PLACEMENTS = Object.freeze({
    footer: { label: 'Footer', description: 'Small, bottom-left of every slide, and on the cover.' },
    corner: { label: 'Top corner', description: 'Small, top-right of every slide, and on the cover.' },
    cover: { label: 'Cover only', description: 'Only on the cover and closing slides.' },
    none: { label: 'Nowhere', description: 'Never placed.' },
});

/** What is stored under `deck` in the house style. '' means "inherit / preset default". */
const DEFAULT_DECK_STYLE = Object.freeze({
    preset: 'band',
    accent: '',
    background: '',
    text: '',
    titleFont: '',
    bodyFont: '',
    coverStyle: 'accent',
    tableStyle: 'banded',
    logoPlacement: 'footer',
    slideNumbers: true,
    brandOnSlides: true,
    footerText: '',
    // A template deck's extracted look (core/documents/pptxTemplate.js), or null.
    template: null,
});

const DATA_IMAGE_RE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;
const MAX_TEMPLATE_OVERLAYS = 8;

/**
 * A stored or per-call template deck: the shape pptxTemplate.extractDeckTemplate
 * produces, checked field by field (inline PNG/JPEG only, overlay boxes as
 * fractions). Anything else is null — a template never fails a deck, it is
 * simply not applied.
 */
function normaliseTemplate(input) {
    if (!input || typeof input !== 'object') return null;
    const side = (v) => {
        if (!v || typeof v !== 'object') return null;
        const image = typeof v.image === 'string' && DATA_IMAGE_RE.test(v.image.replace(/\s+/g, '')) ? v.image.replace(/\s+/g, '') : '';
        const overlays = (Array.isArray(v.overlays) ? v.overlays : []).slice(0, MAX_TEMPLATE_OVERLAYS).map((o) => {
            if (!o || typeof o !== 'object' || typeof o.image !== 'string' || !DATA_IMAGE_RE.test(o.image.replace(/\s+/g, ''))) return null;
            /**
             * @param {string} k
             */
            const n = (k) => Math.max(-1, Math.min(2, Number(o[k]) || 0));
            const w = n('w'); const h = n('h');
            return w > 0 && h > 0 ? { image: o.image.replace(/\s+/g, ''), x: n('x'), y: n('y'), w, h } : null;
        }).filter(Boolean);
        return image || overlays.length ? { image, overlays } : null;
    };
    const cover = side(input.cover);
    const content = side(input.content);
    if (!cover && !content) return null;
    return {
        name: String(input.name || '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 80),
        aspect: Number(input.aspect) > 0 ? Number(input.aspect) : 16 / 9,
        cover: cover || content,
        content: content || cover,
        background: normHex(input.background, null) || normHex(input.coverBackground, null) || '#1A1D21',
        coverBackground: normHex(input.coverBackground, null) || normHex(input.background, null) || '#1A1D21',
        text: normHex(input.text, null) || '',
        accent: normHex(input.accent, null) || '',
        fonts: { title: pickFont(input.fonts && input.fonts.title) || '', body: pickFont(input.fonts && input.fonts.body) || '' },
    };
}

/** An overlay that starts in the title strip (the top 28% of the slide); any other one would sit in the body. */
const inTitleStrip = (/** @type {{ y: number }} */ o) => o.y < 0.28;

/**
 * Where a content slide's title may start so it clears the template's
 * overlays (a logo in the top-left corner): the right edge of every overlay
 * that reaches into the title strip, as a fraction of the slide width.
 */
function templateTitleInset(template) {
    if (!template) return 0;
    let inset = 0;
    for (const o of template.content.overlays) {
        if (inTitleStrip(o) && o.x < 0.5) inset = Math.max(inset, o.x + o.w);
    }
    return Math.min(inset, 0.5);
}

/**
 * Where a content slide's title must END so it clears an overlay in the top-right corner: the distance from the
 * slide's right edge to the left edge of every such overlay, as a fraction of the slide width.
 */
function templateTitleRightInset(template) {
    if (!template) return 0;
    let inset = 0;
    for (const o of template.content.overlays) {
        if (inTitleStrip(o) && o.x >= 0.5) inset = Math.max(inset, 1 - o.x);
    }
    return Math.min(inset, 0.45);
}

/**
 * How far down a content slide's body must start so it clears the overlays in
 * the title strip, left or right: the lowest edge of every such overlay, as a
 * fraction of the slide height. A logo with a line of text under it reaches
 * below the title: a body that starts at the usual height is written across it.
 */
function templateBodyInset(template) {
    if (!template) return 0;
    let inset = 0;
    for (const o of template.content.overlays) {
        if (inTitleStrip(o)) inset = Math.max(inset, o.y + o.h);
    }
    return Math.min(inset, 0.45);
}

/**
 * Where a template's body panel starts on a content slide, in inches of the
 * 5.625-inch-high slide: under the title strip and below the overlays (a
 * corner logo) that sit in it. The .pptx and the PDF deck both place it here.
 * @param {number} bodyInset  templateBodyInset, a fraction of the slide height
 */
function templatePanelTop(bodyInset) {
    return Math.max(1.15, (Number(bodyInset) || 0) * 5.625 + 0.1);
}

/**
 * The template as content slides use it: an overlay that starts below the
 * title strip would sit on the table or the text, so it stays on the cover only.
 */
function contentSlideTemplate(template) {
    if (!template) return null;
    return { ...template, content: { ...template.content, overlays: template.content.overlays.filter(inTitleStrip) } };
}

/**
 * The words on a template's picture (the cover, a section slide, a content
 * slide's title strip): the deck's or the template's own text colour when it
 * reads, else the one the picture asks for. Slide titles are large, so the
 * 3:1 bar is the honest one there.
 * @param {string} picture  the picture's mean colour
 */
function wordsOnPicture(picture, d, template) {
    return readableOn(picture, d.text || template.text || null, 3);
}

/**
 * What a template adds to the theme: the colours of the words on its pictures
 * (a section slide and a content slide's title on the content picture, the
 * cover on its own) and the room its overlays take. Without a template the
 * words keep the slide's own colours.
 * @param {string} text
 * @param {string} muted
 */
function templateFields(template, d, text, muted) {
    if (!template) {
        return { template: null, titleInset: 0, titleRightInset: 0, bodyInset: 0, pictureText: text, pictureMuted: muted, coverText: text, coverMuted: muted };
    }
    const pictureText = wordsOnPicture(template.background, d, template);
    const coverText = wordsOnPicture(template.coverBackground, d, template);
    return {
        template,
        titleInset: templateTitleInset(template),
        titleRightInset: templateTitleRightInset(template),
        bodyInset: templateBodyInset(template),
        pictureText,
        pictureMuted: mutedOn(template.background, pictureText),
        coverText,
        coverMuted: mutedOn(template.coverBackground, coverText),
    };
}

/**
 * The calm surface the body of a template's content slide sits on. A template
 * paints its look with a picture (a gradient, light streaks, a pattern), and
 * text, tables and tiles drawn straight on it have lines running through them.
 * The body gets a plain panel in the template's own colour instead: a deep
 * shade of it when the template writes light text, a pale tint when it writes
 * dark text, so the deck still reads as the template's.
 * @param {string} picture  the template picture's mean colour
 * @param {string} ink  the text colour the template writes in on that picture
 */
function templatePanel(picture, ink) {
    if (isDark(ink)) return mix(picture, '#FFFFFF', 0.92);
    for (const amount of [0.45, 0.6, 0.75]) {
        const panel = mix(picture, '#0E1116', amount);
        if (contrastRatio(ink, panel) >= 7) return panel;
    }
    return mix(picture, '#0E1116', 0.85);
}

const { normHex, luminance, contrastRatio, isDark, mix, rotateHue, SAFE_DARK, SAFE_LIGHT, readableOn, oklch, snapToBand } = require('./deckColour');

/**
 * The categorical hue families (blue, orange, aqua, yellow, magenta, green,
 * violet, red) in a light and a dark stepping, and — per family the brand
 * accent belongs to — the ORDER of the five slots that follow it. Every order
 * was searched with the data-viz palette validator (CVD ΔE ≥ 8 on adjacent
 * pairs, normal-vision ΔE ≥ 15, with the family's own hue standing in as
 * slot 1), so a chart never puts two look-alike series side by side. Order
 * is the safety mechanism: slots are assigned in sequence, never cycled.
 */
const CATEGORICAL_LIGHT = Object.freeze(['#2A78D6', '#EB6834', '#1BAF7A', '#EDA100', '#E87BA4', '#008300', '#4A3AA7', '#E34948']);
const CATEGORICAL_DARK = Object.freeze(['#3987E5', '#D95926', '#199E70', '#C98500', '#D55181', '#008300', '#9085E9', '#E66767']);
const CATEGORICAL_ORDERS = Object.freeze({
    light: { 0: [1, 6, 3, 4, 5], 1: [0, 2, 6, 4, 5], 2: [0, 1, 6, 4, 5], 3: [0, 1, 6, 4, 5], 4: [5, 0, 1, 6, 2], 5: [4, 6, 1, 0, 2], 6: [1, 0, 3, 4, 5], 7: [0, 1, 6, 4, 5], grey: [1, 6, 3, 0, 5] },
    dark: { 0: [1, 6, 3, 4, 5], 1: [0, 2, 6, 3, 4], 2: [0, 1, 6, 3, 4], 3: [0, 1, 6, 4, 5], 4: [3, 0, 1, 6, 2], 5: [0, 1, 6, 3, 4], 6: [1, 0, 3, 4, 5], 7: [0, 1, 6, 3, 4], grey: [1, 0, 3, 6, 5] },
});

/**
 * Which of the eight families a colour belongs to (nearest OKLCH hue), or 'grey'.
 * @param {string | null} hex
 * @param {boolean} dark
 */
function hueFamily(hex, dark) {
    const { h, C } = oklch(hex);
    if (C < 0.04) return 'grey';
    const pal = dark ? CATEGORICAL_DARK : CATEGORICAL_LIGHT;
    let best = 0; let bestGap = 361;
    pal.forEach((c, i) => {
        const gap = Math.abs(oklch(c).h - h);
        const d = Math.min(gap, 360 - gap);
        if (d < bestGap) { bestGap = d; best = i; }
    });
    return best;
}

/**
 * Eight series colours (CHART_LIMITS.maxSeries) for a chart on `background`:
 * the brand accent first (its hue kept, lightness and chroma snapped into the
 * categorical band), then the validated order for its hue family, then the
 * families that order leaves out. Each is checked to show on
 * the surface; the sub-3:1 ones rely on the value labels the charts carry.
 * @param {string} text
 * @param {string | null} accent
 * @param {string | null} background
 */
function chartColorsFor(accent, background, text) {
    const bg = normHex(background, SAFE_LIGHT);
    const dark = isDark(bg);
    const first = snapToBand(normHex(accent, '#123A5E'), dark);
    const pal = dark ? CATEGORICAL_DARK : CATEGORICAL_LIGHT;
    const family = hueFamily(first, dark);
    const validated = CATEGORICAL_ORDERS[dark ? 'dark' : 'light'][family];
    const rest = pal.map((_, i) => i).filter((i) => !validated.includes(i) && i !== family);
    /** @type {number[]} */
    const order = [...validated, ...rest].slice(0, 7);
    /** @type {string[]} */
    const base = [first || '#123A5E', ...order.map((i) => pal[i])];
    // A mid-tone surface (a brand blue, a photo) swallows most of the band;
    // charts there are drawn in the text colour and light tints of the same
    // ordered hues — the "on colour" variant of the palette.
    if (base.filter((c) => contrastRatio(c, bg) >= 1.5).length < 3) {
        const ink = normHex(text, SAFE_LIGHT) || SAFE_LIGHT;
        return [ink, ...order.map((i) => mix(pal[i], ink, 0.55))].map((c) => (contrastRatio(c, bg) < 1.5 ? mix(c, ink, 0.5) : c));
    }
    return base.map((c) => (contrastRatio(c, bg) < 1.5 ? mix(c, text, 0.5) : c));
}

/**
 * A muted variant of `text` that still reads on `background` (≥ 3:1).
 * @param {string} text
 * @param {string | null} background
 */
function mutedOn(background, text) {
    const bg = normHex(background, SAFE_LIGHT);
    const ink = normHex(text, SAFE_DARK);
    let candidate = mix(ink, bg, 0.45);
    if (contrastRatio(candidate, bg) < 3) candidate = mix(ink, bg, 0.25);
    return contrastRatio(candidate, bg) >= 3 ? candidate : ink;
}

// ── Normalisation ───────────────────────────────────────────────────────

/**
 * @param {string | null} fallback
 */
function pickEnum(value, table, fallback) {
    const v = typeof value === 'string' ? value.trim() : '';
    return Object.prototype.hasOwnProperty.call(table, v) ? v : fallback;
}

function pickFont(value) {
    const v = typeof value === 'string' ? value.trim() : '';
    const hit = DECK_FONTS.find((f) => f.toLowerCase() === v.toLowerCase());
    return hit || '';
}

/**
 * Coerce whatever was stored or sent into a complete, valid `deck` style.
 * Unknown keys are dropped; '' keeps "inherit". Used for the house style
 * AND for per-call overrides (where every key is optional).
 */
function normaliseDeckStyle(input = {}) {
    const s = /** @type {Record<string, any>} */ (input && typeof input === 'object' ? input : {}); // untrusted input, any shape
    return {
        preset: pickEnum(s.preset, DECK_PRESETS, DEFAULT_DECK_STYLE.preset),
        accent: normHex(s.accent, '') || '',
        background: normHex(s.background, '') || '',
        text: normHex(s.text, '') || '',
        titleFont: pickFont(s.titleFont),
        bodyFont: pickFont(s.bodyFont ?? s.font),
        coverStyle: pickEnum(s.coverStyle, COVER_STYLES, DEFAULT_DECK_STYLE.coverStyle),
        tableStyle: pickEnum(s.tableStyle, TABLE_STYLES, DEFAULT_DECK_STYLE.tableStyle),
        logoPlacement: pickEnum(s.logoPlacement, LOGO_PLACEMENTS, DEFAULT_DECK_STYLE.logoPlacement),
        slideNumbers: s.slideNumbers === undefined ? DEFAULT_DECK_STYLE.slideNumbers : s.slideNumbers !== false && s.slideNumbers !== 'false',
        brandOnSlides: s.brandOnSlides === undefined ? DEFAULT_DECK_STYLE.brandOnSlides : s.brandOnSlides !== false && s.brandOnSlides !== 'false',
        footerText: String(s.footerText ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 200),
        template: normaliseTemplate(s.template),
    };
}

/**
 * Per-call overrides: only the keys that were actually given, each validated
 * the same way the stored style is. An invalid value is dropped, never an
 * error — a wrong colour in an automation binding must not fail the run.
 */
function normaliseDeckOverrides(input) {
    if (!input || typeof input !== 'object') return {};
    const out = {};
    if (input.preset !== undefined) { const v = pickEnum(input.preset, DECK_PRESETS, null); if (v) out.preset = v; }
    for (const k of ['accent', 'background', 'text']) {
        if (input[k] !== undefined) { const v = normHex(input[k], null); if (v) out[k] = v; }
    }
    if (input.titleFont !== undefined) { const v = pickFont(input.titleFont); if (v) out.titleFont = v; }
    const body = input.bodyFont !== undefined ? input.bodyFont : input.font;
    if (body !== undefined) { const v = pickFont(body); if (v) out.bodyFont = v; }
    if (input.coverStyle !== undefined) { const v = pickEnum(input.coverStyle, COVER_STYLES, null); if (v) out.coverStyle = v; }
    if (input.tableStyle !== undefined) { const v = pickEnum(input.tableStyle, TABLE_STYLES, null); if (v) out.tableStyle = v; }
    if (input.logoPlacement !== undefined) { const v = pickEnum(input.logoPlacement, LOGO_PLACEMENTS, null); if (v) out.logoPlacement = v; }
    if (input.slideNumbers !== undefined) out.slideNumbers = input.slideNumbers !== false && input.slideNumbers !== 'false';
    if (input.brandOnSlides !== undefined) out.brandOnSlides = input.brandOnSlides !== false && input.brandOnSlides !== 'false';
    if (typeof input.footerText === 'string') out.footerText = input.footerText.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 200);
    // The template deck: 'none' leaves the house-style template off for this
    // deck; an object (extracted from a .pptx the caller read) replaces it.
    if (input.template === 'none' || input.template === false) out.template = 'none';
    else if (input.template && typeof input.template === 'object') { const t = normaliseTemplate(input.template); if (t) out.template = t; }
    // The deck's own logo: 'none' switches the letterhead logo off; anything
    // else is an image REFERENCE (data: URL, storage key, proxy URL) the
    // renderer resolves — never fetched here, never trusted as bytes.
    if (typeof input.logo === 'string' && input.logo.trim()) {
        const v = input.logo.trim();
        out.logo = /^(none|off|false|no|geen)$/i.test(v) ? 'none' : v.slice(0, 4 * 1024 * 1024);
    }
    return out;
}

// ── Resolution ──────────────────────────────────────────────────────────

/**
 * The COMPLETE theme both renderers read.
 *
 * @param {any} base      the document house style (accent, ink, muted, font, logo…, enabled) or null
 * @param {any} [deck]    the stored deck style (normaliseDeckStyle output) — defaults when absent
 * @param {any} [overrides] per-call overrides (normaliseDeckOverrides output)
 */
function resolveDeckTheme(base, deck = null, overrides = null) {
    const style = base && typeof base === 'object' ? base : {};
    const enabled = !!style.enabled;
    const d = { ...normaliseDeckStyle(deck || {}), ...(overrides || {}) };
    const preset = DECK_PRESETS[d.preset] || DECK_PRESETS.band;

    // A template deck paints the slides with its own pictures: a content
    // slide's body sits on a panel in the picture's colour (templatePanel),
    // the title never sits in a band, and the template's logo replaces the
    // letterhead's.
    const template = contentSlideTemplate(d.template === 'none' ? null : (d.template && typeof d.template === 'object' ? d.template : null));

    // Under a template the template's brand colour is the accent, unless the
    // deck (or its house-style deck settings) chose one.
    const accent = d.accent || (template && template.accent) || (enabled ? normHex(style.accent, '#123A5E') : '#123A5E');
    // A content slide's body sits on a plain panel, never on the picture.
    const background = template ? templatePanel(template.background, wordsOnPicture(template.background, d, template)) : (d.background || (preset.background === 'accent' ? accent : preset.background));
    const onAccent = readableOn(accent);
    // Body text: the deck's own choice, else the document ink (the template's
    // text colour under a template) — but only if it reads; a near-white ink
    // on a white slide is exactly what this refuses.
    const text = readableOn(background, d.text || (template ? template.text : null) || (enabled && !template ? style.ink : null));
    const muted = mutedOn(background, text);

    const titleStyle = template ? 'plain' : preset.titleStyle;
    // A slide painted in the accent (bold, or a custom background) cannot
    // carry an accent band or header: those take a tint of the text instead.
    const accentIsSurface = contrastRatio(accent, background) < 1.5;
    const bandColor = titleStyle === 'band' ? (accentIsSurface ? mix(background, text, 0.18) : accent) : null;
    // A title in a band reads on the band; a plain/rule title reads on the slide
    // and prefers the accent, unless the slide IS the accent. A template's
    // title sits on its picture.
    /** @type {string} */
    let titleColor;
    if (titleStyle === 'band') titleColor = readableOn(bandColor);
    else if (template) titleColor = wordsOnPicture(template.background, d, template);
    else if (preset.titleColor === 'accent' && contrastRatio(accent, background) >= 3) titleColor = accent;
    else titleColor = text;
    const accentOnSlide = contrastRatio(accent, background) >= 3 ? accent : text;

    const docFontFace = FONT_KEY_TO_FACE[style.font] || 'Calibri';
    const bodyFont = d.bodyFont || (template && template.fonts.body) || docFontFace;
    const titleFont = d.titleFont || (template && template.fonts.title) || bodyFont;

    let logoDataUrl = enabled && typeof style.logoDataUrl === 'string' ? style.logoDataUrl : '';
    const logoWidthMm = Number(style.logoWidthMm) || 24;
    // A per-deck logo: 'none' removes it; a data: URL replaces it here; any
    // other reference rides along as `logoRef` for the renderer to resolve.
    let logoRef = null;
    if (d.logo === 'none') logoDataUrl = '';
    else if (typeof d.logo === 'string' && d.logo) {
        if (/^data:image\//i.test(d.logo)) logoDataUrl = d.logo;
        else { logoRef = d.logo; logoDataUrl = ''; }
    }
    // With a template that brings its own overlays (a logo), the letterhead
    // logo stays off unless the deck asked for a placement explicitly.
    const templateHasLogo = !!(template && (template.cover.overlays.length || template.content.overlays.length));
    // The house style "asks" when it stores a placement other than the default.
    const askedPlacement = !!(overrides && overrides.logoPlacement)
        || !!(deck && typeof deck.logoPlacement === 'string' && pickEnum(deck.logoPlacement, LOGO_PLACEMENTS, DEFAULT_DECK_STYLE.logoPlacement) !== DEFAULT_DECK_STYLE.logoPlacement);
    const hasLogo = !!(logoDataUrl || logoRef) && !(templateHasLogo && !askedPlacement);

    return {
        enabled,
        preset: d.preset,
        accent,
        accent2: mix(accent, isDark(background) ? '#FFFFFF' : '#000000', 0.25),
        background,
        text,
        muted,
        onAccent,
        accentOnSlide,
        titleStyle,
        bandColor,
        titleColor,
        bodyFont,
        titleFont,
        fontFace: bodyFont,
        fontStack: FACE_TO_STACK[bodyFont] || FACE_TO_STACK.Calibri,
        titleFontStack: FACE_TO_STACK[titleFont] || FACE_TO_STACK.Calibri,
        coverStyle: d.coverStyle,
        tableStyle: d.tableStyle,
        tableHeaderFill: accentIsSurface ? mix(background, text, 0.18) : accent,
        tableHeaderText: accentIsSurface ? text : onAccent,
        tableBand: mix(background, accent, isDark(background) ? 0.18 : 0.08),
        tableLine: mix(background, text, 0.18),
        logoPlacement: hasLogo ? d.logoPlacement : 'none',
        logoDataUrl,
        logoRef,
        logoWidthIn: Math.min(Math.max(logoWidthMm / 25.4, 0.3), 2.5),
        chartColors: chartColorsFor(accent, background, text),
        statFill: mix(background, accent, isDark(background) ? 0.22 : 0.09),
        slideNumbers: d.slideNumbers,
        brandOnSlides: template ? false : d.brandOnSlides,
        ...templateFields(template, d, text, muted),
        brandName: enabled ? String(style.companyName || '') : '',
        tagline: enabled ? String(style.companyTagline || '') : '',
        // Only a footer line somebody wrote: the deck's own, the house style's
        // deck footer, or the letterhead's. The company name is never put
        // there by itself; a deck is often about somebody else.
        footerText: d.footerText || (enabled ? String(style.footerText || '') : ''),
    };
}

/**
 * The same theme re-resolved for ONE slide painted differently: 'accent'
 * (the accent colour as the surface) or 'dark' (charcoal). Every colour a
 * renderer reads for that slide — text, muted, title, table, chart palette,
 * stat fill — is recomputed on the new surface, so an emphasis slide keeps
 * the contrast guarantee the deck has.
 */
function slideVariant(theme, style) {
    if (!theme || (style !== 'accent' && style !== 'dark')) return theme;
    const background = style === 'accent' ? theme.accent : '#16191F';
    const text = readableOn(background, style === 'dark' ? '#F3F4F6' : null);
    const muted = mutedOn(background, text);
    const accentOnSlide = style === 'accent' ? text : (contrastRatio(theme.accent, background) >= 3 ? theme.accent : text);
    return {
        ...theme,
        variant: style,
        background,
        text,
        muted,
        onAccent: theme.onAccent,
        accentOnSlide,
        titleStyle: 'plain',
        bandColor: null,
        titleColor: style === 'accent' ? text : accentOnSlide,
        tableHeaderFill: style === 'accent' ? mix(background, text, 0.18) : theme.accent,
        tableHeaderText: style === 'accent' ? text : theme.onAccent,
        tableBand: mix(background, text, 0.08),
        tableLine: mix(background, text, 0.25),
        chartColors: style === 'accent'
            ? [text, mix(text, background, 0.3), mix(text, background, 0.5), rotateHue(theme.accent, 150), mix(text, background, 0.65), rotateHue(theme.accent, 60), rotateHue(theme.accent, 240), mix(rotateHue(theme.accent, 150), text, 0.5)].map((c) => (contrastRatio(c, background) < 1.5 ? mix(text, background, 0.4) : c))
            : chartColorsFor(theme.accent, background, text),
        statFill: mix(background, text, 0.1),
    };
}

/** The JSON-schema fragment every tool/node that takes a per-deck look spreads in. */
const DECK_THEME_INPUT_SCHEMA = Object.freeze({
    type: 'object',
    description: 'Optional look overrides for THIS deck — only when the user asks for a specific style or another brand; the organisation\'s house style is the default.',
    properties: {
        preset: { type: 'string', enum: [...DECK_PRESET_IDS], description: 'band = white slides with a coloured title band; clean = white, accent titles; bold = accent-coloured slides; dark = charcoal slides.' },
        accent: { type: 'string', description: 'Accent colour as #RRGGBB.' },
        background: { type: 'string', description: 'Slide background as #RRGGBB (text colours adapt for contrast).' },
        font: { type: 'string', enum: [...DECK_FONTS], description: 'Typeface for the whole deck.' },
        coverStyle: { type: 'string', enum: Object.keys(COVER_STYLES) },
        tableStyle: { type: 'string', enum: Object.keys(TABLE_STYLES) },
        logo: { type: 'string', description: 'A logo for this deck: a Bee Flow storage URL or data: URL, or "none" to leave the house-style logo off.' },
        template: { type: 'string', enum: ['none'], description: '"none" builds this deck without the house-style template deck (plain slides).' },
        logoPlacement: { type: 'string', enum: Object.keys(LOGO_PLACEMENTS) },
        footerText: { type: 'string', description: 'A line in every slide footer (e.g. "Vertrouwelijk · Q3 2026"), only when the user asks for one. Without it the footer carries no company name.' },
    },
});

/** What the house-style editor needs to draw its selects. */
function deckOptionCatalog() {
    const entries = (table) => Object.entries(table).map(([id, v]) => ({ id, label: v.label, description: v.description }));
    return {
        presets: entries(DECK_PRESETS),
        fonts: [...DECK_FONTS],
        coverStyles: entries(COVER_STYLES),
        tableStyles: entries(TABLE_STYLES),
        logoPlacements: entries(LOGO_PLACEMENTS),
    };
}

module.exports = {
    DECK_PRESETS,
    DECK_PRESET_IDS,
    DECK_FONTS,
    COVER_STYLES,
    TABLE_STYLES,
    LOGO_PLACEMENTS,
    DEFAULT_DECK_STYLE,
    DECK_THEME_INPUT_SCHEMA,
    normaliseDeckStyle,
    normaliseDeckOverrides,
    normaliseTemplate,
    templateTitleInset,
    templateBodyInset,
    templateTitleRightInset,
    templatePanel,
    templatePanelTop,
    resolveDeckTheme,
    slideVariant,
    chartColorsFor,
    snapToBand,
    oklch,
    rotateHue,
    deckOptionCatalog,
    readableOn,
    mutedOn,
    contrastRatio,
    luminance,
    isDark,
    mix,
    normHex,
};

/**
 * @typedef {{ preset?: string, accent?: string, background?: string, text?: string, titleFont?: string,
 *   bodyFont?: string, coverStyle?: string, tableStyle?: string, logoPlacement?: string, slideNumbers?: boolean,
 *   brandOnSlides?: boolean, footerText?: string, template?: 'none' | NonNullable<ReturnType<typeof normaliseTemplate>>,
 *   logo?: string }} DeckOverrides
 */

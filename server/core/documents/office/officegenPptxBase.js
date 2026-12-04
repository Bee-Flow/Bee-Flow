// @typecheck
const { resolveDeckTheme } = require('../deckThemeOptions');
// Every position comes from the geometry the HTML deck reads too, so the file and the viewer cannot drift apart.
const { SLIDE_W, SLIDE_H, BAND_H, FOOTER_Y, BODY_BOTTOM, FONT, fitBox, panelTop, bodyTop, chromeLayout, contentMaster, coverLayout, sectionLayout } = require('../deckGeometry.mts');

const NEUTRAL_DECK_THEME = Object.freeze(resolveDeckTheme(null));

const DATA_IMAGE_RE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;

/**
 * pptxgenjs wants `RRGGBB`; the theme carries CSS `#rgb`/`#rrggbb`.
 * @param {string} value
 * @param {string} fallback
 */
function pptxHex(value, fallback) {
    const raw = String(value ?? '').trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(raw)) return raw.toUpperCase();
    if (/^[0-9a-fA-F]{3}$/.test(raw)) return raw.split('').map((c) => c + c).join('').toUpperCase();
    return fallback;
}

/**
 * A theme that is not yet RESOLVED (no `titleStyle`) is a bare palette —
 * accent/ink/font/logo/brand — as tests and older callers hand it. Resolve
 * it through the same rules the house style goes through, so contrast and
 * derived colours are never skipped just because the caller was terse.
 */
function ensureResolvedTheme(theme) {
    if (!theme || typeof theme !== 'object') return null;
    if (typeof theme.titleStyle === 'string') return theme;
    const base = {
        enabled: true,
        accent: theme.accent,
        ink: theme.ink || theme.text,
        muted: theme.muted,
        font: 'sans',
        companyName: theme.brandName,
        companyTagline: theme.tagline,
        footerText: theme.footerText,
        logoDataUrl: theme.logoDataUrl,
        logoWidthMm: theme.logoWidthIn ? Number(theme.logoWidthIn) * 25.4 : undefined,
    };
    const face = theme.fontFace || theme.bodyFont;
    return resolveDeckTheme(base, theme.deck || null, {
        ...(face ? { bodyFont: face } : {}),
        ...(theme.preset ? { preset: theme.preset } : {}),
        ...(theme.logoPlacement ? { logoPlacement: theme.logoPlacement } : {}),
    });
}

/** A complete theme with every colour valid for pptxgenjs and every field present. */
function deckTheme(theme) {
    // Measured by the renderer on the theme as given; a bare palette loses
    // it in ensureResolvedTheme, so read it before.
    const measuredAspect = theme && Number(theme.logoAspect) > 0 ? Number(theme.logoAspect) : null;
    theme = ensureResolvedTheme(theme);
    const t = { ...NEUTRAL_DECK_THEME, ...(theme && typeof theme === 'object' ? theme : {}) };
    /**
     * @param {string} k
     */
    const hex = (k) => pptxHex(t[k], pptxHex(NEUTRAL_DECK_THEME[k], '1A1D21'));
    return {
        preset: t.preset,
        // Set by slideVariant on an emphasis surface; themeFor compares it.
        variant: t.variant === 'accent' || t.variant === 'dark' ? t.variant : null,
        accent: hex('accent'),
        accent2: hex('accent2'),
        background: hex('background'),
        text: hex('text'),
        muted: hex('muted'),
        onAccent: hex('onAccent'),
        accentOnSlide: hex('accentOnSlide'),
        titleStyle: ['band', 'rule', 'plain'].includes(t.titleStyle) ? t.titleStyle : 'band',
        bandColor: t.bandColor ? pptxHex(t.bandColor, hex('accent')) : null,
        titleColor: hex('titleColor'),
        titleFont: String(t.titleFont || t.fontFace || 'Calibri').slice(0, 60),
        bodyFont: String(t.bodyFont || t.fontFace || 'Calibri').slice(0, 60),
        coverStyle: ['accent', 'light', 'split'].includes(t.coverStyle) ? t.coverStyle : 'accent',
        tableStyle: ['banded', 'lines', 'minimal'].includes(t.tableStyle) ? t.tableStyle : 'banded',
        tableHeaderFill: hex('tableHeaderFill'),
        tableHeaderText: hex('tableHeaderText'),
        tableBand: hex('tableBand'),
        tableLine: hex('tableLine'),
        logoDataUrl: DATA_IMAGE_RE.test(String(t.logoDataUrl || '').replace(/\s+/g, '')) ? String(t.logoDataUrl).replace(/\s+/g, '') : '',
        // A partial theme that brings a logo but no placement gets the footer,
        // not the neutral theme's 'none' (which only means "it had no logo").
        logoPlacement: ['footer', 'corner', 'cover', 'none'].includes(theme && theme.logoPlacement) ? theme.logoPlacement : 'footer',
        logoWidthIn: Math.min(Math.max(Number(t.logoWidthIn) || 0.95, 0.3), 2.5),
        // Measured by the renderer; 2.5 (a wide wordmark) when it could not be.
        logoAspect: measuredAspect || (Number(t.logoAspect) > 0 ? Number(t.logoAspect) : 2.5),
        slideNumbers: t.slideNumbers !== false,
        brandOnSlides: t.brandOnSlides !== false,
        chartColors: (Array.isArray(t.chartColors) && t.chartColors.length ? t.chartColors : NEUTRAL_DECK_THEME.chartColors || []).map((/** @type {string} */ c) => pptxHex(c, hex('accent'))),
        statFill: pptxHex(t.statFill, hex('tableBand')),
        // A template deck's pictures (already validated by the theme model).
        template: t.template && typeof t.template === 'object' && t.template.cover && t.template.content ? t.template : null,
        titleInset: Math.min(Math.max(Number(t.titleInset) || 0, 0), 0.5),
        titleRightInset: Math.min(Math.max(Number(t.titleRightInset) || 0, 0), 0.45),
        bodyInset: Math.min(Math.max(Number(t.bodyInset) || 0, 0), 0.45),
        // The words on a template's pictures; the slide's own colours without one.
        pictureText: pptxHex(t.pictureText, hex('text')),
        pictureMuted: pptxHex(t.pictureMuted, hex('muted')),
        coverText: pptxHex(t.coverText, hex('text')),
        coverMuted: pptxHex(t.coverMuted, hex('muted')),
        brandName: String(t.brandName || '').slice(0, 80),
        tagline: String(t.tagline || '').slice(0, 120),
        footerText: String(t.footerText || '').slice(0, 200),
    };
}

/**
 * Only inline PNG/JPEG bytes reach pptxgenjs. SVG would be written as a broken
 * "png preview" and WebP is not a PowerPoint image type — the renderer
 * rasterises both before calling this; here anything else is refused.
 */
function assertDataImage(dataUrl, what) {
    const s = String(dataUrl || '').replace(/\s+/g, '');
    if (!DATA_IMAGE_RE.test(s)) {
        throw Object.assign(new Error(`${what}: only PNG or JPEG data: URLs can be placed in a presentation.`), { errorClass: 'deck_image_unsupported' });
    }
    return s;
}

/** The fill of a card (a KPI tile, a column): a tint of the slide's surface. */
function cardFill(th) {
    return { color: th.statFill };
}

/** The template's overlay pictures (a logo) as master objects, boxes as fractions of the slide. */
function templateOverlayObjects(side) {
    return (side && Array.isArray(side.overlays) ? side.overlays : []).map((o) => ({
        image: { x: o.x * SLIDE_W, y: o.y * SLIDE_H, w: o.w * SLIDE_W, h: o.h * SLIDE_H, data: o.image },
    }));
}

/**
 * One text run per bullet, or one per part of a bullet with bold parts (deckBase boldRuns): the
 * paragraph options ride on its first run and the line break on its last, as pptxgenjs reads them.
 * @param {Array<{ text: string, level?: number, runs?: Array<{ text: string, bold?: true }> }>} bullets
 * @param {{ text: string, bodyFont: string }} th
 * @param {{ fontSize?: number, subSize?: number }} [sizes]
 */
function bulletRuns(bullets, th, { fontSize = FONT.bullets, subSize = FONT.subBullets } = {}) {
    return bullets.flatMap((b) => {
        const parts = b.runs?.length ? b.runs : [{ text: String(b.text) }];
        const size = b.level ? subSize : fontSize;
        return parts.map((part, n) => ({
            text: String(part.text),
            options: {
                ...(n === 0 ? { bullet: b.level ? { indent: 18 } : true, indentLevel: b.level ? 1 : 0, paraSpaceAfter: b.level ? FONT.subBulletAfter : FONT.bulletAfter } : {}),
                fontSize: size,
                color: th.text,
                fontFace: th.bodyFont,
                ...(part.bold ? { bold: true } : {}),
                ...(n === parts.length - 1 ? { breakLine: true } : {}),
            },
        }));
    });
}

/** The body of a bullets slide: an optional paragraph, then the bullets. */
function addBulletsBody(slide, s, th, box) {
    const runs = [];
    if (s.body) {
        runs.push({ text: s.body, options: { fontSize: FONT.body, color: th.text, fontFace: th.bodyFont, breakLine: true, paraSpaceAfter: FONT.bodyAfter } });
    }
    runs.push(...bulletRuns(s.bullets, th));
    if (!runs.length) return;
    slide.addText(runs, { ...box, valign: 'top', fontFace: th.bodyFont, color: th.text, fit: 'shrink' });
}

/** The footer line: a footer text somebody wrote, and the AI marking. Never the company name by itself. */
function footerLineFor(th, marking) {
    const parts = [th.footerText, marking && marking.footerLine].filter(Boolean);
    return parts.join('  ·  ');
}

/** A rectangle filled with one colour, no outline. */
function filledRect(box, color) {
    return { rect: { ...box, fill: { color }, line: { color, width: 0 } } };
}

/** The slide number of a master, in `color` (deckGeometry chromeLayout places it). */
function slideNumberOptions(th, color) {
    const box = chromeLayout(th).number;
    return box ? { ...box, fontSize: FONT.number, color, fontFace: th.bodyFont, align: /** @type {'right'} */ ('right') } : undefined;
}

/** The footer strip and the logo, as master objects; `color` is the footer's on the slide's surface. */
function chromeObjects(th, marking, { color = th.muted } = {}) {
    const objects = [];
    const at = chromeLayout(th);
    for (const box of [at.footerLogo, at.cornerLogo]) if (box) objects.push({ image: { ...box, data: th.logoDataUrl } });
    const footer = footerLineFor(th, marking);
    if (footer) {
        objects.push({ text: { text: footer, options: { ...at.footer, fontSize: FONT.footer, color, fontFace: th.bodyFont, valign: 'middle' } } });
    }
    return objects;
}

/**
 * A template deck: its pictures ARE the masters (the cover's under the cover,
 * the content's under everything else) with its overlays (a logo) at their
 * own places and only the footer line as chrome. A content slide's body sits
 * on a plain panel below the title strip, so no line or pattern of the
 * picture runs through a table or a sentence.
 */
function defineTemplateMasters(pptx, th, marking) {
    const t = th.template;
    const picture = (side) => (side.image ? { data: side.image } : { color: th.background });
    const top = panelTop(th);
    const panel = filledRect({ x: 0, y: top, w: SLIDE_W, h: SLIDE_H - top }, th.background);
    pptx.defineSlideMaster({ title: 'BF_COVER', background: picture(t.cover), objects: [...templateOverlayObjects(t.cover), ...chromeObjects(th, marking, { color: th.coverMuted })] });
    pptx.defineSlideMaster({ title: 'BF_CONTENT', background: picture(t.content), objects: [...templateOverlayObjects(t.content), panel, ...chromeObjects(th, marking)], slideNumber: slideNumberOptions(th, th.muted) });
    pptx.defineSlideMaster({
        title: 'BF_SECTION',
        background: picture(t.content),
        objects: [...templateOverlayObjects(t.content), filledRect(sectionLayout().rule, th.pictureText), ...chromeObjects(th, marking, { color: th.pictureMuted })],
        slideNumber: slideNumberOptions(th, th.pictureMuted),
    });
}

/** The cover master: an accent block, a light slide with an accent foot, or an accent column on the left. */
function defineCoverMaster(pptx, th, marking) {
    const at = coverLayout(th);
    const objects = [];
    if (at.block) objects.push(filledRect(at.block, th.accent));
    if (at.logo) objects.push({ image: { ...at.logo, data: th.logoDataUrl } });
    const footer = footerLineFor(th, marking);
    const accent = th.coverStyle === 'accent';
    if (footer) {
        objects.push({ text: { text: footer, options: { ...at.footer, fontSize: FONT.footer, color: accent ? th.onAccent : th.muted, fontFace: th.bodyFont, valign: 'middle', ...(accent ? { transparency: 25 } : {}) } } });
    }
    pptx.defineSlideMaster({ title: 'BF_COVER', background: { color: accent ? th.accent : th.background }, objects });
}

function defineMasters(pptx, th, marking) {
    // A template deck: its pictures ARE the masters — the cover's under the
    // cover, the content's under everything else — with its overlays (a
    // logo) at their own places and only the footer line as chrome.
    if (th.template) {
        defineTemplateMasters(pptx, th, marking);
        return;
    }
    defineCoverMaster(pptx, th, marking);

    // ── Content ──
    const contentObjects = [];
    const master = contentMaster(th);
    if (master.band) contentObjects.push(filledRect(master.band, th.bandColor));
    if (master.brand) {
        const band = th.titleStyle === 'band';
        const look = band ? { color: th.titleColor, transparency: 15 } : { color: th.muted };
        contentObjects.push({ text: { text: th.brandName, options: { ...master.brand.box, fontSize: master.brand.size, fontFace: th.bodyFont, align: 'right', valign: 'middle', charSpacing: 2, ...look } } });
    }
    contentObjects.push(...chromeObjects(th, marking));
    pptx.defineSlideMaster({ title: 'BF_CONTENT', background: { color: th.background }, objects: contentObjects, slideNumber: slideNumberOptions(th, th.muted) });

    // ── Section ──
    pptx.defineSlideMaster({
        title: 'BF_SECTION',
        background: { color: th.background },
        objects: [filledRect(sectionLayout().rule, th.accentOnSlide), ...chromeObjects(th, marking)],
        slideNumber: slideNumberOptions(th, th.muted),
    });
}

module.exports = { SLIDE_W, BAND_H, FOOTER_Y, BODY_BOTTOM, pptxHex, ensureResolvedTheme, deckTheme, assertDataImage, cardFill, fitBox, panelTop, bodyTop, bulletRuns, addBulletsBody, footerLineFor, filledRect, slideNumberOptions, chromeObjects, defineMasters };

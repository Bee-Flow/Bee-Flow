/**
 * Where everything sits on a slide, for both deck renderers.
 *
 * A deck is drawn twice: as a .pptx (office/officegenPptx*.js, pptxgenjs) and as HTML (render/deckSlideHtml.mts:
 * the viewer, the chat's slides card, the library thumbnail and the PDF). Both read their boxes from here, in
 * inches on the 10 × 5.625 inch slide pptxgenjs' 16:9 layout uses; the HTML turns them into fractions of the slide.
 * The font sizes are the points the .pptx sets; the HTML scales them by the same factor as the slide.
 *
 * Pure: no I/O, no colours (a colour is the theme's business, a box is this module's).
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { templatePanelTop } = nodeRequire('./deckThemeOptions') as { templatePanelTop: (bodyInset: number) => number };

export const SLIDE_W = 10;
export const SLIDE_H = 5.625;
/** The coloured title band of the band preset. */
export const BAND_H = 0.85;
/** The footer row: the footer line, the footer logo and the slide number. */
export const FOOTER_Y = 5.15;
/** Where the body of a content slide ends. */
export const BODY_BOTTOM = 5.0;

/** A text box's inner margin when it sets none (the DrawingML defaults pptxgenjs leaves in place). */
export const TEXT_INSET = Object.freeze({ x: 0.1, y: 0.05 });
/** The inner margin of a KPI tile's text (pptxgenjs `margin: 4`, in points). */
export const STAT_TEXT_INSET = 4 / 72;
/** A table cell's inner margin. */
export const CELL_INSET = Object.freeze({ x: 0.1, y: 0.05 });
/** Hanging bullets: where the text starts and how far the bullet hangs before it, per level. */
export const BULLET = Object.freeze({ marL: 0.375, indent: 0.375, subMarL: 0.5, subIndent: 0.25 });

/** Point sizes, as the .pptx sets them. A box marked `fit` shrinks its text until it fits (normAutofit). */
export const FONT = Object.freeze({
    bandTitle: 24, title: 26, brandBand: 10, brand: 9, footer: 9, number: 9,
    bullets: 20, subBullets: 16, body: 16, bodyAfter: 10, bulletAfter: 6, subBulletAfter: 2,
    coverTitle: 36, coverSub: 18, coverMeta: 12,
    sectionTitle: 32, sectionSub: 16,
    quoteMark: 96, quote: 26, quoteBy: 13,
    columnTitle: 17, columnBullets: 16, columnSub: 14, columnBody: 14,
    table: 12, tableDense: 10,
    statValue: 32, statValueMany: 26, statLabel: 11, statValueAfter: 4,
    cardTitle: 16, cardText: 12.5, cardTitleSmall: 13, cardTextSmall: 10.5, cardTitleAfter: 5, cardsBody: 15,
    stepNumber: 13, stepTitle: 15, stepText: 12, stepTitleMany: 13, stepTextMany: 10, stepsBody: 13,
});

export interface Box { x: number; y: number; w: number; h: number }

/** What of a resolved deck theme decides a position (deckTheme in officegenPptxBase.js and deckThemeCss both carry it). */
export interface GeometryTheme {
    titleStyle: string;
    brandOnSlides: boolean;
    brandName: string;
    template: unknown;
    titleInset: number;
    titleRightInset: number;
    bodyInset: number;
    logoDataUrl: string;
    logoPlacement: string;
    logoWidthIn: number;
    logoAspect: number;
    coverStyle: string;
    slideNumbers: boolean;
}

interface FitOptions { align?: 'left' | 'center' | 'right'; valign?: 'top' | 'middle' | 'bottom' }

/**
 * A box of the picture's own proportions that fits inside `area`, `align`/`valign` deciding where the slack goes. Never pptxgenjs' `sizing: 'contain'`: it fits with a negative crop that some office suites
 * ignore, and the picture comes out stretched to the box.
 */
export function fitBox(aspect: number | null | undefined, area: Box, { align = 'left', valign = 'middle' }: FitOptions = {}): Box {
    const { x, y, w: maxW, h: maxH } = area;
    const a = Number(aspect) > 0 ? Number(aspect) : 1;
    let w = maxW; let h = w / a;
    if (h > maxH) { h = maxH; w = h * a; }
    const dx = align === 'center' ? (maxW - w) / 2 : (align === 'right' ? maxW - w : 0);
    const dy = valign === 'middle' ? (maxH - h) / 2 : (valign === 'bottom' ? maxH - h : 0);
    return { x: x + dx, y: y + dy, w, h };
}

/** A logo measured as wide as tall as it is; a wide wordmark (2.5:1) when it could not be measured. */
function logoAspectOf(th: GeometryTheme): number {
    return Number(th.logoAspect) > 0 ? Number(th.logoAspect) : 2.5;
}

/** Where a template's body panel starts on a content slide. */
export function panelTop(th: GeometryTheme): number {
    return templatePanelTop(th.bodyInset);
}

/** Where the body of a content slide starts: under the band, under a rule/plain title, or inside a template's panel. */
export function bodyTop(th: GeometryTheme): number {
    if (th.template) return panelTop(th) + 0.22;
    return th.titleStyle === 'band' ? 1.1 : 1.35;
}

/** The box of a slide's bullets (and the paragraph above them). */
export function bodyBox(top: number): Box {
    return { x: 0.5, y: top, w: 9, h: BODY_BOTTOM - top };
}

/** The fixed shapes of a content slide's master: the title band and the brand name. A template or an emphasis slide has neither. */
export function contentMaster(th: GeometryTheme, { variant = false } = {}): { band: Box | null; brand: { box: Box; size: number } | null } {
    if (th.template || variant) return { band: null, brand: null };
    const named = th.brandOnSlides && !!th.brandName;
    if (th.titleStyle === 'band') {
        return { band: { x: 0, y: 0, w: SLIDE_W, h: BAND_H }, brand: named ? { box: { x: 7.6, y: 0.22, w: 2.1, h: 0.4 }, size: FONT.brandBand } : null };
    }
    const cornerLogo = !!th.logoDataUrl && th.logoPlacement === 'corner';
    return { band: null, brand: named && !cornerLogo ? { box: { x: 7.4, y: 0.18, w: 2.3, h: 0.3 }, size: FONT.brand } : null };
}

/** A content slide's title, and the short accent rule under it in the rule style. */
export function titleLayout(th: GeometryTheme): { box: Box; size: number; rule: Box | null } {
    if (th.titleStyle === 'band') {
        return { box: { x: 0.4, y: 0.1, w: th.brandOnSlides && th.brandName ? 7.1 : 9.2, h: BAND_H - 0.2 }, size: FONT.bandTitle, rule: null };
    }
    // A template's corner logo pushes the title to its right, or ends it before a logo on the right.
    const x = Math.max(0.5, th.titleInset * SLIDE_W + 0.25);
    const right = Math.min(9.5, SLIDE_W - th.titleRightInset * SLIDE_W - 0.2);
    return { box: { x, y: 0.3, w: right - x, h: 0.8 }, size: FONT.title, rule: th.titleStyle === 'rule' ? { x, y: 1.12, w: 1.4, h: 0.05 } : null };
}

export interface ChromeLayout { footerLogo: Box | null; cornerLogo: Box | null; footer: Box; number: Box | null }

/**
 * The footer row of a content or section slide: the footer logo, the footer line after it, the slide number on the
 * right; or the corner logo under a band (or in the top corner without one). A template's pictures bring their own
 * logo, so it shows none.
 */
export function chromeLayout(th: GeometryTheme): ChromeLayout {
    const logo = !!th.logoDataUrl && (th.logoPlacement === 'footer' || th.logoPlacement === 'corner');
    const w = th.logoWidthIn;
    let footerX = 0.4;
    let footerLogo: Box | null = null;
    let cornerLogo: Box | null = null;
    if (logo && th.logoPlacement === 'footer') {
        footerLogo = fitBox(logoAspectOf(th), { x: 0.4, y: FOOTER_Y - 0.05, w, h: 0.4 });
        footerX = 0.4 + footerLogo.w + 0.15;
    }
    if (logo && th.logoPlacement === 'corner') {
        const y = th.titleStyle === 'band' ? BAND_H + 0.12 : 0.15;
        cornerLogo = fitBox(logoAspectOf(th), { x: SLIDE_W - 0.4 - w, y, w, h: 0.4 }, { align: 'right', valign: 'top' });
    }
    return {
        footerLogo: th.template ? null : footerLogo,
        cornerLogo: th.template ? null : cornerLogo,
        footer: { x: footerX, y: FOOTER_Y, w: 9.2 - footerX, h: 0.3 },
        number: th.slideNumbers ? { x: 9.2, y: FOOTER_Y, w: 0.5, h: 0.3 } : null,
    };
}

export interface CoverLayout {
    title: Box; sub: Box; meta: Box;
    /** The accent block of a split cover, the accent strip along a light cover's foot. */
    block: Box | null;
    logo: Box | null;
    footer: Box;
    /** Whether the footer line uses the footer row of a content slide (a template's cover). */
    footerInRow: boolean;
}

/** The cover's logo and footer line, per cover style. */
function coverChrome(th: GeometryTheme): Pick<CoverLayout, 'block' | 'logo' | 'footer' | 'footerInRow'> {
    const showLogo = !!th.logoDataUrl && th.logoPlacement !== 'none';
    const w = th.logoWidthIn;
    const a = logoAspectOf(th);
    if (th.template) return { block: null, logo: null, footer: chromeLayout(th).footer, footerInRow: true };
    if (th.coverStyle === 'light') {
        return {
            block: { x: 0, y: SLIDE_H - 0.3, w: SLIDE_W, h: 0.3 },
            logo: showLogo ? fitBox(a, { x: 0.6, y: 0.5, w: w * 1.8, h: 0.9 }, { valign: 'top' }) : null,
            footer: { x: 0.6, y: 4.8, w: 8.8, h: 0.35 }, footerInRow: false,
        };
    }
    if (th.coverStyle === 'split') {
        return {
            block: { x: 0, y: 0, w: 3.6, h: SLIDE_H },
            logo: showLogo ? fitBox(a, { x: 0.5, y: 2.3, w: 2.6, h: 1.0 }) : null,
            footer: { x: 4.0, y: 4.8, w: 5.6, h: 0.35 }, footerInRow: false,
        };
    }
    return {
        block: null,
        logo: showLogo ? fitBox(a, { x: 0.5, y: 4.6, w: w * 1.2, h: 0.55 }) : null,
        footer: { x: showLogo ? 0.5 + w * 1.2 + 0.2 : 0.5, y: 4.7, w: 8.5, h: 0.35 }, footerInRow: false,
    };
}

/** The cover (and a closing or title slide, which wear the cover). */
export function coverLayout(th: GeometryTheme): CoverLayout {
    const templ = !!th.template;
    const split = !templ && th.coverStyle === 'split';
    const light = !templ && th.coverStyle === 'light';
    const x = split ? 4.0 : 0.6;
    const w = split ? 5.6 : 8.8;
    return {
        title: { x, y: light ? 1.7 : 1.35, w, h: 1.7 },
        sub: { x, y: light ? 3.5 : 3.15, w, h: 0.8 },
        meta: { x, y: light ? 4.3 : 3.95, w, h: 0.4 },
        ...coverChrome(th),
    };
}

/** A section slide: the title above the short rule, a line under it. */
export function sectionLayout(): { rule: Box; title: Box; sub: Box } {
    return { rule: { x: 0.6, y: 2.95, w: 1.6, h: 0.06 }, title: { x: 0.6, y: 1.7, w: 8.8, h: 1.15 }, sub: { x: 0.6, y: 3.15, w: 8.8, h: 1.0 } };
}

interface SlideText { bullets: unknown[]; body?: string | null }

function hasText(s: SlideText): boolean {
    return s.bullets.length > 0 || !!s.body;
}

/** A picture slide: the text on the left and the picture on the right, or the picture alone across the slide. */
export function imageLayout(s: SlideText & { image: { aspect?: number | null } }, top: number): { text: Box | null; image: Box } {
    const h = BODY_BOTTOM - top;
    // The box follows the picture's own proportions (measured by the renderer; 4:3 when unknown).
    const aspect = s.image.aspect || 4 / 3;
    if (hasText(s)) return { text: { x: 0.5, y: top, w: 4.5, h }, image: fitBox(aspect, { x: 5.2, y: top, w: 4.3, h }, { align: 'center' }) };
    return { text: null, image: fitBox(aspect, { x: 0.5, y: top, w: 9, h }, { align: 'center' }) };
}

/** A table across the slide, its rows at most 0.4 inch, with any text below it. */
export function tableLayout(s: SlideText & { table: { columns: unknown[]; rows: unknown[] } }, top: number): { table: Box; rowH: number; colW: number[]; size: number; text: Box | null } {
    const cols = s.table.columns.length;
    const bodyH = BODY_BOTTOM - top;
    const tableH = hasText(s) ? Math.min(2.4, bodyH) : bodyH;
    const rowH = Math.min(0.4, tableH / (s.table.rows.length + 1));
    return {
        table: { x: 0.5, y: top, w: 9, h: tableH },
        rowH,
        colW: Array(cols).fill(9 / cols),
        size: s.table.rows.length > 8 ? FONT.tableDense : FONT.table,
        text: hasText(s) ? { x: 0.5, y: top + tableH + 0.1, w: 9, h: bodyH - tableH - 0.1 } : null,
    };
}

/** A quote: the large mark, the words, the attribution after a short rule, any text below. */
export function quoteLayout(s: SlideText, top: number): { mark: Box; quote: Box; rule: Box; by: Box; text: Box | null } {
    return {
        mark: { x: 0.6, y: top - 0.1, w: 1.2, h: 1.2 },
        quote: { x: 1.2, y: top + 0.5, w: 7.8, h: 2.4 },
        rule: { x: 1.2, y: top + 3.05, w: 0.5, h: 0.04 },
        by: { x: 1.85, y: top + 2.85, w: 7.1, h: 0.45 },
        text: hasText(s) ? { x: 0.8, y: top + 3.4, w: 8.4, h: BODY_BOTTOM - top - 3.4 } : null,
    };
}

export interface ColumnLayout { card: Box; tab: Box | null; title: Box | null; bullets: Box }

/** Two columns, each on a soft card with its heading on an accent tab; a line of text under both. */
export function twoColumnLayout(s: { body?: string | null; columns: Array<{ title?: string | null }> }, top: number): { columns: ColumnLayout[]; body: Box | null } {
    const boxes = [{ x: 0.5, w: 4.4 }, { x: 5.1, w: 4.4 }];
    const cardH = (s.body ? 4.4 : BODY_BOTTOM) - top;
    const columns = s.columns.slice(0, 2).map((col, i) => {
        const b = boxes[i];
        const y = top + 0.2 + (col.title ? 0.6 : 0);
        return {
            card: { x: b.x, y: top, w: b.w, h: cardH },
            tab: col.title ? { x: b.x + 0.3, y: top + 0.32, w: 0.06, h: 0.3 } : null,
            title: col.title ? { x: b.x + 0.45, y: top + 0.2, w: b.w - 0.7, h: 0.5 } : null,
            bullets: { x: b.x + 0.3, y, w: b.w - 0.5, h: top + cardH - y - 0.15 },
        };
    });
    return { columns, body: s.body ? { x: 0.5, y: 4.55, w: 9, h: 0.45 } : null };
}

/** A chart across the slide, or beside the text. */
export function chartLayout(s: SlideText, top: number): { text: Box | null; chart: Box } {
    const h = BODY_BOTTOM - top;
    if (hasText(s)) return { text: { x: 0.5, y: top, w: 4.3, h }, chart: { x: 5.0, y: top, w: 4.6, h } };
    return { text: null, chart: { x: 0.5, y: top, w: 9, h } };
}

export interface TileLayout { card: Box; bar: Box; icon: Box; text: Box }

/** KPI tiles in a row (alone on a slide: in its middle), any text below them. */
export function statsLayout(s: SlideText & { stats: unknown[] }, top: number): { tiles: TileLayout[]; valueSize: number; text: Box | null } {
    const n = s.stats.length;
    const gap = 0.25;
    const w = (9 - gap * (n - 1)) / n;
    const withText = hasText(s);
    const h = withText ? 1.7 : Math.min(2.1, BODY_BOTTOM - top - 0.2);
    const y = withText ? top : top + (BODY_BOTTOM - top - h) / 2;
    const tiles = s.stats.map((_, i) => {
        const x = 0.5 + i * (w + gap);
        return {
            card: { x, y, w, h },
            bar: { x: x + 0.14, y: y + 0.3, w: 0.06, h: h - 0.6 },
            icon: { x: x + w - 0.6, y: y + 0.18, w: 0.36, h: 0.36 },
            text: { x: x + 0.32, y, w: w - 0.44, h },
        };
    });
    return { tiles, valueSize: n > 3 ? FONT.statValueMany : FONT.statValue, text: withText ? { x: 0.5, y: y + h + 0.2, w: 9, h: BODY_BOTTOM - y - h - 0.2 } : null };
}

export interface CardLayout { card: Box; image: Box | null; icon: Box | null; tab: Box | null; text: Box }

/** One card: a picture across its top, or an icon, or an accent tab; its words below or beside. */
function cardLayout(card: { image?: { aspect?: number | null } | null; icon?: boolean }, box: Box, small: boolean): CardLayout {
    const { x, y, w, h } = box;
    let textY = y + 0.22;
    let image: Box | null = null;
    let icon: Box | null = null;
    let tab: Box | null = null;
    if (card.image) {
        const imgH = Math.min(h * 0.45, 1.3);
        image = fitBox(card.image.aspect || 4 / 3, { x: x + 0.18, y: y + 0.18, w: w - 0.36, h: imgH }, { align: 'left', valign: 'top' });
        textY = y + 0.18 + imgH + 0.12;
    } else if (card.icon) {
        const size = small ? 0.34 : 0.42;
        icon = { x: x + 0.22, y: y + 0.22, w: size, h: size };
        textY = y + 0.22 + size + 0.1;
    } else {
        tab = { x: x + 0.22, y: y + 0.3, w: 0.05, h: 0.34 };
    }
    const indent = card.image || card.icon ? 0.22 : 0.38;
    return { card: box, image, icon, tab, text: { x: x + indent, y: textY, w: w - indent - 0.18, h: y + h - textY - 0.15 } };
}

/**
 * Cards: two to six on soft cards, in a row up to three, a grid beyond that, a paragraph above them. `icon` says
 * whether a card shows an icon (the renderer could draw the one it names).
 */
export function cardsLayout(s: { body?: string | null; cards: Array<{ image?: { aspect?: number | null } | null; icon?: boolean }> }, top: number): { body: Box | null; cards: CardLayout[]; small: boolean } {
    const n = s.cards.length;
    const y = s.body ? top + 0.95 : top;
    const cols = n <= 3 ? n : (n === 4 ? (s.body ? 2 : 4) : 3);
    const rows = Math.ceil(n / cols);
    const gap = 0.22;
    const w = (9 - gap * (cols - 1)) / cols;
    const h = (BODY_BOTTOM - y - gap * (rows - 1)) / rows;
    const small = n > 3;
    const cards = s.cards.map((c, i) => cardLayout(c, { x: 0.5 + (i % cols) * (w + gap), y: y + Math.floor(i / cols) * (h + gap), w, h }, small));
    return { body: s.body ? { x: 0.5, y: top, w: 9, h: 0.85 } : null, cards, small };
}

export interface StepLayout { ring: Box; dot: Box; title: Box; text: Box }

/** A process: a line across the slide, a numbered circle per step with its title and a line of text under it. */
export function timelineLayout(s: { body?: string | null; steps: unknown[] }, top: number): { line: Box; steps: StepLayout[]; many: boolean; body: Box | null } {
    const n = s.steps.length;
    const lineY = top + 0.8;
    const r = 0.26;
    const slot = 9 / n;
    const steps = s.steps.map((_, i) => {
        const cx = 0.5 + slot * i + slot / 2;
        return {
            ring: { x: cx - r - 0.05, y: lineY - r - 0.05, w: r * 2 + 0.1, h: r * 2 + 0.1 },
            dot: { x: cx - r, y: lineY - r, w: r * 2, h: r * 2 },
            title: { x: cx - slot / 2 + 0.05, y: lineY + r + 0.15, w: slot - 0.1, h: 0.55 },
            text: { x: cx - slot / 2 + 0.05, y: lineY + r + 0.7, w: slot - 0.1, h: 1.1 },
        };
    });
    return { line: { x: 0.5 + slot / 2, y: lineY, w: 9 - slot, h: 0 }, steps, many: n > 4, body: s.body ? { x: 0.5, y: 4.2, w: 9, h: BODY_BOTTOM - 4.2 } : null };
}

/**
 * The slides of a normalised deck as HTML, laid out box for box like its .pptx.
 *
 * The viewer in Documents, the chat's slides card, the library thumbnail and the PDF all show this page, and a
 * person presents with the .pptx: so every box here comes from deckGeometry.mts, the same module the .pptx builder
 * places its shapes with, turned into fractions of the slide. Font sizes are the .pptx's points scaled with the
 * slide (its 10 inches are this page's 297 mm). A box the .pptx lets shrink to fit (normAutofit) carries
 * `data-fit`, and FIT_SCRIPT shrinks its text the same way until it fits.
 *
 * Speaker notes are not drawn: a slide shows what the audience sees.
 */
import { createRequire } from 'node:module';
import {
    BULLET, CELL_INSET, FONT, SLIDE_H, SLIDE_W, STAT_TEXT_INSET, TEXT_INSET,
    bodyBox, bodyTop, cardsLayout, chartLayout, chromeLayout, contentMaster, coverLayout, imageLayout, panelTop,
    quoteLayout, sectionLayout, statsLayout, tableLayout, timelineLayout, titleLayout, twoColumnLayout,
    type Box, type CardLayout, type GeometryTheme, type TileLayout,
} from '../deckGeometry.mts';

const nodeRequire = createRequire(import.meta.url);
const { escapeHtml } = nodeRequire('../../../templates/exportTemplate') as { escapeHtml: (s: unknown) => string };
const { DECK_PAGE_MM } = nodeRequire('./deckThemeCss') as { DECK_PAGE_MM: { w: number; h: number } };
const { readableOn } = nodeRequire('../deckThemeOptions') as { readableOn: (bg: string, preferred?: string | null, min?: number) => string };
const { chartSvg } = nodeRequire('../deckChartSvg') as { chartSvg: (chart: unknown, theme: unknown, size?: { width?: number; height?: number }) => string };
const { iconSvg } = nodeRequire('../deckIcons') as { iconSvg: (name: string, colour?: string, opts?: { size?: number }) => string };
const { numericColumns } = nodeRequire('../deckNumbers') as { numericColumns: (t: unknown) => boolean[] };

interface Overlay { image: string; x: number; y: number; w: number; h: number }
interface TemplateSide { image?: string; overlays?: Overlay[] }
/** The deck theme as deckThemeCss gives it: CSS colours plus what decides a position. */
export interface CssTheme extends GeometryTheme {
    accent: string; background: string; text: string; muted: string; onAccent: string; accentOnSlide: string;
    titleColor: string; bandColor: string; statFill: string; tableLine: string; tableHeaderFill: string; tableHeaderText: string;
    tableBand: string; tableStyle: string; fontStack: string; titleFontStack: string; footerText: string;
    pictureText: string; pictureMuted: string; coverText: string; coverMuted: string; variant: string | null;
    template: { cover: TemplateSide; content: TemplateSide } | null;
}
interface Bullet { text: string; level?: number; runs?: Array<{ text: string; bold?: boolean }> }
interface ImageRef { dataUrl?: string; alt?: string; aspect?: number | null }
export interface DeckSlide {
    layout: string | null; title: string; bullets: Bullet[]; body: string | null; style?: string | null;
    image: ImageRef | null; table: { columns: unknown[]; rows: unknown[][] } | null;
    quote: { text: string; attribution: string | null } | null; columns: Array<{ title: string | null; bullets: Bullet[] }> | null;
    chart: unknown; stats: Array<{ value: string; label?: string | null; delta?: string | null; icon?: string | null }> | null;
    cards: Array<{ title: string | null; text: string | null; icon: string | null; image: ImageRef | null }> | null;
    steps: Array<{ title: string; text?: string | null }> | null;
}
/** What one slide is drawn with: its theme (an emphasis slide's own), the resolved theme for the chart, the chrome line. */
interface SlideContext { t: CssTheme; resolved: unknown; line: string; index: number }

const esc = (v: unknown): string => escapeHtml(String(v ?? ''));
/** One inch of the .pptx slide on this page. */
const MM_PER_IN = DECK_PAGE_MM.w / SLIDE_W;
const mm = (inches: number): string => `${(inches * MM_PER_IN).toFixed(2)}mm`;
/** A point size of the .pptx, scaled with the slide and with the box's shrink factor. */
const pt = (points: number): string => `calc(var(--fit, 1) * ${mm(points / 72)})`;
const pct = (v: number, of: number): string => `${(v / of * 100).toFixed(3)}%`;
const at = (b: Box): string => `left:${pct(b.x, SLIDE_W)};top:${pct(b.y, SLIDE_H)};width:${pct(b.w, SLIDE_W)};height:${pct(b.h, SLIDE_H)}`;

interface TextOptions { cls?: string; valign?: 'top' | 'middle' | 'bottom'; fit?: boolean; inset?: number | null; style?: string }

/** A text box: absolutely placed, its words aligned in it the way the .pptx anchors them. */
function textBox(b: Box, inner: string, { cls = '', valign = 'top', fit = false, inset = null, style = '' }: TextOptions = {}): string {
    const pad = inset === null ? '' : `padding:${mm(inset)};`;
    return `<div class="db v-${valign}${cls ? ` ${cls}` : ''}"${fit ? ' data-fit' : ''} style="${at(b)};${pad}${style}"><div class="db-in">${inner}</div></div>`;
}

function para(text: string, size: number, { after = 0, cls = '', style = '' } = {}): string {
    return `<p${cls ? ` class="${cls}"` : ''} style="font-size:${pt(size)};${after ? `margin-bottom:${pt(after)};` : ''}${style}">${esc(text)}</p>`;
}

function fill(b: Box, colour: string, cls = ''): string {
    return `<div class="db-fill${cls ? ` ${cls}` : ''}" style="${at(b)};background:${colour}"></div>`;
}

function picture(b: Box, src: string, alt = '', cls = ''): string {
    return `<img class="db-img${cls ? ` ${cls}` : ''}" src="${src}" alt="${esc(alt)}" style="${at(b)}">`;
}

function bulletList(bullets: Bullet[], size: number = FONT.bullets, sub: number = FONT.subBullets): string {
    if (!bullets.length) return '';
    const words = (b: Bullet): string => (b.runs?.length ? b.runs.map((r) => (r.bold ? `<strong>${esc(r.text)}</strong>` : esc(r.text))).join('') : esc(b.text));
    const item = (b: Bullet): string => (b.level
        ? `<li class="sub" style="font-size:${pt(sub)};margin-bottom:${pt(FONT.subBulletAfter)}">${words(b)}</li>`
        : `<li style="font-size:${pt(size)};margin-bottom:${pt(FONT.bulletAfter)}">${words(b)}</li>`);
    return `<ul class="db-list">${bullets.map(item).join('')}</ul>`;
}

/** A slide's paragraph and bullets in one shrinking box (officegenPptxBase addBulletsBody). */
function bodyText(s: DeckSlide, b: Box | null): string {
    if (!b) return '';
    const inner = (s.body ? para(s.body, FONT.body, { after: FONT.bodyAfter, cls: 'pre' }) : '') + bulletList(s.bullets);
    return inner ? textBox(b, inner, { cls: 'deck-text', fit: true }) : '';
}

function overlaysHtml(side: TemplateSide | undefined): string {
    return (side && Array.isArray(side.overlays) ? side.overlays : [])
        .map((o) => `<img class="deck-overlay" src="${o.image}" alt="" style="left:${pct(o.x, 1)};top:${pct(o.y, 1)};width:${pct(o.w, 1)};height:${pct(o.h, 1)}">`).join('');
}

function imageBody(s: DeckSlide, c: SlideContext, top: number): string {
    const lay = imageLayout(s as DeckSlide & { image: ImageRef }, top);
    const img = s.image as ImageRef;
    return bodyText(s, lay.text) + picture(lay.image, String(img.dataUrl), img.alt || '', 'deck-image');
}

function tableBody(s: DeckSlide, c: SlideContext, top: number): string {
    const t = s.table as NonNullable<DeckSlide['table']>;
    const lay = tableLayout(s as DeckSlide & { table: NonNullable<DeckSlide['table']> }, top);
    // A column of numbers is right-aligned, its header too, as in the .pptx.
    const numeric = numericColumns(t);
    const cell = (tag: string, v: unknown, i: number): string => `<${tag}${numeric[i] ? ' class="num"' : ''}>${esc(v)}</${tag}>`;
    const row = `height:${mm(lay.rowH)}`;
    const cols = lay.colW.map((w) => `<col style="width:${pct(w, lay.table.w)}">`).join('');
    const head = `<tr style="${row}">${t.columns.map((v, i) => cell('th', v, i)).join('')}</tr>`;
    const rows = t.rows.map((r) => `<tr style="${row}">${r.map((v, i) => cell('td', v, i)).join('')}</tr>`).join('');
    const box = `left:${pct(lay.table.x, SLIDE_W)};top:${pct(lay.table.y, SLIDE_H)};width:${pct(lay.table.w, SLIDE_W)};font-size:${pt(lay.size)}`;
    return `<table class="db-table deck-table" style="${box}"><colgroup>${cols}</colgroup><thead>${head}</thead><tbody>${rows}</tbody></table>${bodyText(s, lay.text)}`;
}

function quoteBody(s: DeckSlide, c: SlideContext, top: number): string {
    const q = s.quote as NonNullable<DeckSlide['quote']>;
    const lay = quoteLayout(s, top);
    const parts = [
        textBox(lay.mark, para('“', FONT.quoteMark, { cls: 'b tf' }), { cls: 'deck-quote-mark', inset: 0, style: 'color:var(--deck-stat)' }),
        textBox(lay.quote, para(q.text, FONT.quote, { cls: 'tf i' }), { cls: 'deck-quote', valign: 'middle', fit: true }),
    ];
    if (q.attribution) {
        parts.push(fill(lay.rule, 'var(--deck-accent-on-slide)'), textBox(lay.by, para(q.attribution, FONT.quoteBy), { cls: 'deck-quote-by', valign: 'middle', style: 'color:var(--deck-muted)' }));
    }
    return parts.join('') + bodyText(s, lay.text);
}

function columnsBody(s: DeckSlide, c: SlideContext, top: number): string {
    const cols = s.columns as NonNullable<DeckSlide['columns']>;
    const lay = twoColumnLayout(s as DeckSlide & { columns: NonNullable<DeckSlide['columns']> }, top);
    const parts = lay.columns.map((b, i) => {
        const col = cols[i];
        let out = fill(b.card, 'var(--deck-stat)', 'db-card deck-column');
        if (b.tab && b.title) out += fill(b.tab, 'var(--deck-accent-on-slide)') + textBox(b.title, para(String(col.title), FONT.columnTitle, { cls: 'b tf' }), { valign: 'middle' });
        if (col.bullets.length) out += textBox(b.bullets, bulletList(col.bullets, FONT.columnBullets, FONT.columnSub), { fit: true });
        return out;
    });
    if (lay.body) parts.push(textBox(lay.body, para(String(s.body), FONT.columnBody, { cls: 'pre' }), { fit: true, style: 'color:var(--deck-muted)' }));
    return parts.join('');
}

function chartBody(s: DeckSlide, c: SlideContext, top: number): string {
    const lay = chartLayout(s, top);
    // The SVG is drawn at 80 px per inch of the box, so its 11 px labels read at the .pptx chart's 10 pt.
    const svg = chartSvg(s.chart, c.resolved, { width: Math.round(lay.chart.w * 80), height: Math.round(lay.chart.h * 80) });
    return `${bodyText(s, lay.text)}<figure class="db-chart deck-chart" style="${at(lay.chart)}">${svg}</figure>`;
}

function statTile(t: NonNullable<DeckSlide['stats']>[number], b: TileLayout, valueSize: number, accent: string): string {
    const icon = t.icon ? iconSvg(t.icon, accent, { size: 24 }) : '';
    const runs = para(t.value, valueSize, { after: FONT.statValueAfter, cls: 'b tf deck-stat-value' })
        + para(t.label || ' ', FONT.statLabel, { cls: 'deck-stat-label', style: `color:var(--deck-muted);letter-spacing:${mm(1 / 72)}` })
        + (t.delta ? para(t.delta, FONT.statLabel, { cls: 'b deck-stat-delta', style: 'color:var(--deck-accent-on-slide)' }) : '');
    return fill(b.card, 'var(--deck-stat)', 'db-card deck-stat') + (icon ? `<div class="db-icon" style="${at(b.icon)}">${icon}</div>` : '')
        + fill(b.bar, 'var(--deck-accent-on-slide)') + textBox(b.text, runs, { valign: 'middle', fit: true, inset: STAT_TEXT_INSET });
}

function statsBody(s: DeckSlide, c: SlideContext, top: number): string {
    const stats = s.stats as NonNullable<DeckSlide['stats']>;
    const lay = statsLayout(s as DeckSlide & { stats: unknown[] }, top);
    return stats.map((t, i) => statTile(t, lay.tiles[i], lay.valueSize, c.t.accentOnSlide)).join('') + bodyText(s, lay.text);
}

function cardHtml(card: NonNullable<DeckSlide['cards']>[number], b: CardLayout, small: boolean, icon: string): string {
    let out = fill(b.card, 'var(--deck-stat)', 'db-card deck-card');
    if (b.image && card.image) out += picture(b.image, String(card.image.dataUrl), card.image.alt || '', 'deck-card-image');
    else if (b.icon) out += `<div class="db-icon deck-card-icon" style="${at(b.icon)}">${icon}</div>`;
    else if (b.tab) out += fill(b.tab, 'var(--deck-accent-on-slide)');
    const runs = (card.title ? para(card.title, small ? FONT.cardTitleSmall : FONT.cardTitle, { after: card.text ? FONT.cardTitleAfter : 0, cls: 'b tf deck-card-title' }) : '')
        + (card.text ? para(card.text, small ? FONT.cardTextSmall : FONT.cardText, { cls: 'pre deck-card-text' }) : '');
    return out + textBox(b.text, runs, { inset: 0, fit: true });
}

function cardsBody(s: DeckSlide, c: SlideContext, top: number): string {
    const cards = s.cards as NonNullable<DeckSlide['cards']>;
    const icons = cards.map((card) => (card.icon ? iconSvg(card.icon, c.t.accentOnSlide, { size: 28 }) : ''));
    const lay = cardsLayout({ body: s.body, cards: cards.map((card, i) => ({ image: card.image && card.image.dataUrl ? card.image : null, icon: !!icons[i] })) }, top);
    const body = lay.body ? textBox(lay.body, para(String(s.body), FONT.cardsBody, { cls: 'pre' }), { fit: true }) : '';
    return body + cards.map((card, i) => cardHtml(card, lay.cards[i], lay.small, icons[i])).join('');
}

function timelineBody(s: DeckSlide, c: SlideContext, top: number): string {
    const steps = s.steps as NonNullable<DeckSlide['steps']>;
    const lay = timelineLayout(s as DeckSlide & { steps: unknown[] }, top);
    // The connector is a 4 pt line; the number is written in what reads on the accent.
    const line = fill({ ...lay.line, y: lay.line.y - 2 / 72, h: 4 / 72 }, 'var(--deck-stat)');
    const numberColour = readableOn(c.t.accentOnSlide, null, 3);
    const center = 'text-align:center';
    return line + steps.map((st, i) => {
        const b = lay.steps[i];
        return fill(b.ring, 'var(--deck-bg)', 'db-round') + fill(b.dot, 'var(--deck-accent-on-slide)', 'db-round')
            + textBox(b.dot, para(String(i + 1), FONT.stepNumber, { cls: 'b' }), { valign: 'middle', inset: 0, style: `${center};color:${numberColour}` })
            + textBox(b.title, para(st.title, lay.many ? FONT.stepTitleMany : FONT.stepTitle, { cls: 'b tf' }), { fit: true, style: center })
            + (st.text ? textBox(b.text, para(st.text, lay.many ? FONT.stepTextMany : FONT.stepText), { fit: true, style: `${center};color:var(--deck-muted)` }) : '');
    }).join('') + (lay.body ? textBox(lay.body, para(String(s.body), FONT.stepsBody, { cls: 'pre' }), { fit: true, style: 'color:var(--deck-muted)' }) : '');
}

type BodyRenderer = (s: DeckSlide, c: SlideContext, top: number) => string;
/** The body of each layout, when the slide carries what that layout draws (as officegen.js buildPresentation picks). */
const BODIES: Record<string, { has: (s: DeckSlide) => boolean; draw: BodyRenderer }> = {
    chart: { has: (s) => !!s.chart, draw: chartBody },
    stats: { has: (s) => !!s.stats, draw: statsBody },
    timeline: { has: (s) => !!s.steps, draw: timelineBody },
    table: { has: (s) => !!s.table, draw: tableBody },
    image: { has: (s) => !!(s.image && s.image.dataUrl), draw: imageBody },
    quote: { has: (s) => !!s.quote, draw: quoteBody },
    two_column: { has: (s) => !!s.columns, draw: columnsBody },
    cards: { has: (s) => !!s.cards, draw: cardsBody },
};

/** The footer logo or corner logo, the footer line and the slide number. */
function chromeHtml(t: CssTheme, line: string, index: number, colour: string): string {
    const lay = chromeLayout(t);
    const parts = [lay.footerLogo, lay.cornerLogo].filter((b): b is Box => !!b).map((b) => picture(b, t.logoDataUrl, '', 'deck-logo'));
    if (line) parts.push(textBox(lay.footer, para(line, FONT.footer), { cls: 'deck-footer', valign: 'middle', style: `color:${colour}` }));
    if (lay.number) parts.push(textBox(lay.number, para(String(index + 1), FONT.number), { cls: 'deck-number', style: `text-align:right;color:${colour}` }));
    return parts.join('');
}

/** The band and the brand name of a content slide's master, and its title. */
function titleHtml(s: DeckSlide, t: CssTheme, variant: boolean): string {
    const master = contentMaster(t, { variant });
    const parts: string[] = [];
    if (master.band) parts.push(fill(master.band, 'var(--deck-band)', 'band'));
    if (master.brand) {
        const look = t.titleStyle === 'band' ? 'color:var(--deck-title);opacity:.85' : 'color:var(--deck-muted)';
        parts.push(textBox(master.brand.box, para(t.brandName, master.brand.size), { cls: 'brand', valign: 'middle', style: `text-align:right;letter-spacing:${mm(2 / 72)};${look}` }));
    }
    const title = titleLayout(t);
    if (s.title) {
        parts.push(textBox(title.box, para(s.title, title.size, { cls: 'b tf' }), { cls: 'band-title', valign: 'middle', fit: true, style: 'color:var(--deck-title)' }));
        if (title.rule) parts.push(fill(title.rule, 'var(--deck-accent-on-slide)'));
    }
    return parts.join('');
}

/** A content slide: the master (band, brand, a template's picture and panel, the chrome), the title and the body. */
function contentSlideHtml(s: DeckSlide, c: SlideContext, variant: boolean, attrs: string): string {
    const t = c.t;
    const top = bodyTop(t);
    const template = t.template ? overlaysHtml(t.template.content) + fill({ x: 0, y: panelTop(t), w: SLIDE_W, h: SLIDE_H - panelTop(t) }, 'var(--deck-bg)', 'deck-panel') : '';
    const kind = s.layout ? BODIES[s.layout] : undefined;
    const body = kind && kind.has(s) ? kind.draw(s, c, top) : bodyText(s, bodyBox(top));
    return `<section class="slide${variant ? ` slide-${s.style}` : ''}"${attrs}>${template}${titleHtml(s, t, variant)}${body}${chromeHtml(t, c.line, c.index, 'var(--deck-muted)')}</section>`;
}

/** A section slide: the title above a short rule, a line under it. */
function sectionSlideHtml(s: DeckSlide, c: SlideContext): string {
    const t = c.t;
    const lay = sectionLayout();
    const words = t.template ? t.pictureText : 'var(--deck-accent-on-slide)';
    const muted = t.template ? t.pictureMuted : 'var(--deck-muted)';
    const sub = s.body || s.bullets.map((b) => b.text).join('  ·  ');
    return `<section class="slide slide-section">${t.template ? overlaysHtml(t.template.content) : ''}${fill(lay.rule, words)}`
        + textBox(lay.title, para(s.title || '', FONT.sectionTitle, { cls: 'b tf' }), { cls: 'section-title', valign: 'bottom', fit: true, style: `color:${words}` })
        + (sub ? textBox(lay.sub, para(sub, FONT.sectionSub, { cls: 'pre' }), { fit: true, style: `color:${t.template ? t.pictureText : 'var(--deck-muted)'}` }) : '')
        + `${chromeHtml(t, c.line, c.index, muted)}</section>`;
}

interface CoverWords { title: string; subtitle?: string | null; meta?: string }

/** The colours of the cover's words: on the accent block, on a light or split cover, on a template's picture. */
function coverColours(t: CssTheme): { title: string; sub: string; meta: string; footer: string } {
    if (t.template) return { title: `color:${t.coverText}`, sub: `color:${t.coverText}`, meta: `color:${t.coverMuted}`, footer: `color:${t.coverMuted}` };
    if (t.coverStyle === 'accent') return { title: `color:${t.onAccent}`, sub: `color:${t.onAccent};opacity:.9`, meta: `color:${t.onAccent};opacity:.8`, footer: `color:${t.onAccent};opacity:.75` };
    return { title: `color:${t.accentOnSlide}`, sub: `color:${t.text}`, meta: `color:${t.muted}`, footer: `color:${t.muted}` };
}

/** The cover, and a closing or title slide, which wear the cover. */
export function coverSlideHtml(words: CoverWords, t: CssTheme, line: string): string {
    const lay = coverLayout(t);
    const colour = coverColours(t);
    const parts = [t.template ? overlaysHtml(t.template.cover) : ''];
    if (lay.block) parts.push(fill(lay.block, 'var(--deck-accent)', 'cover-block'));
    if (lay.logo) parts.push(picture(lay.logo, t.logoDataUrl, '', 'cover-logo'));
    parts.push(textBox(lay.title, para(words.title, FONT.coverTitle, { cls: 'b tf' }), { cls: 'cover-title', valign: 'bottom', fit: true, style: colour.title }));
    if (words.subtitle) parts.push(textBox(lay.sub, para(words.subtitle, FONT.coverSub, { cls: 'pre' }), { cls: 'cover-sub', fit: true, style: colour.sub }));
    if (words.meta) parts.push(textBox(lay.meta, para(words.meta, FONT.coverMeta), { cls: 'cover-date', style: colour.meta }));
    if (line) parts.push(textBox(lay.footer, para(line, FONT.footer), { cls: 'deck-footer', valign: 'middle', style: colour.footer }));
    return `<section class="slide cover">${parts.join('')}</section>`;
}

export interface SlideThemes {
    /** The deck's theme, as deckThemeCss gives it. */
    t: CssTheme;
    /** The resolved theme (deckThemeOptions), what the chart and an emphasis slide are worked out from. */
    resolved: unknown;
    /** An emphasis slide's CSS theme, its resolved theme and the custom properties its section overrides. */
    variant: (style: string) => { t: CssTheme; resolved: unknown; attrs: string };
}

/** One slide after the cover. `index` counts the cover as 0, so the slide number is index + 1. */
export function deckSlideHtml(s: DeckSlide, index: number, themes: SlideThemes, line: string): string {
    const base = { t: themes.t, resolved: themes.resolved, line, index };
    if (s.layout === 'section') return sectionSlideHtml(s, base);
    if (s.layout === 'closing') {
        return coverSlideHtml({ title: s.title || 'Thank you', subtitle: [s.body, ...s.bullets.map((b) => b.text)].filter(Boolean).join('\n') }, themes.t, line);
    }
    if (s.layout === 'title') return coverSlideHtml({ title: s.title || 'Presentation', subtitle: s.body || s.bullets.map((b) => b.text).join(' · ') }, themes.t, line);
    // An emphasis slide paints on its own surface; a template deck keeps its pictures.
    const style = String(s.style || '');
    const variant = !themes.t.template && (style === 'accent' || style === 'dark') && style !== themes.t.variant;
    if (!variant) return contentSlideHtml(s, base, false, '');
    const v = themes.variant(style);
    return contentSlideHtml(s, { ...base, t: v.t, resolved: v.resolved }, true, v.attrs);
}

/** The table look the deck chose: banded, lines under the rows, or none. */
function tableCss(style: string): string {
    const hair = mm(0.5 / 72);
    if (style === 'banded') {
        return `.db-table th { background: var(--deck-th-fill); color: var(--deck-th-text); }
  .db-table th, .db-table td { border: ${hair} solid var(--deck-line); }
  .db-table tbody tr:nth-child(even) td { background: var(--deck-band-row); }`;
    }
    if (style === 'lines') {
        return `.db-table th { color: var(--deck-accent-on-slide); border-bottom: ${mm(1.5 / 72)} solid var(--deck-accent-on-slide); }
  .db-table td { border-bottom: ${mm(0.75 / 72)} solid var(--deck-line); }`;
    }
    return '.db-table th { color: var(--deck-accent-on-slide); }';
}

/** A template deck's pictures under its slides: the cover's under a cover, the content's under the rest. */
function templateCss(t: CssTheme): string {
    if (!t.template) return '';
    const content = t.template.content.image;
    const cover = t.template.cover.image || content;
    const bg = (img: string | undefined): string => (img ? `background-image: url("${img}"); background-size: 100% 100%; background-repeat: no-repeat;` : '');
    return `.slide { ${bg(content)} }
  .cover { ${bg(cover)} background-color: var(--deck-bg); }
  .deck-overlay { position: absolute; object-fit: contain; }`;
}

/** The stylesheet of the deck page: a fixed 16:9 slide per page, the boxes, the theme's colours and type. */
export function deckSlidesCss(t: CssTheme): string {
    const { w, h } = DECK_PAGE_MM;
    const coverBg = t.template ? 'var(--deck-bg)' : (t.coverStyle === 'accent' ? t.accent : t.background);
    return `
  :root { --deck-accent: ${t.accent}; --deck-accent-on-slide: ${t.accentOnSlide}; --deck-bg: ${t.background};
          --deck-ink: ${t.text}; --deck-muted: ${t.muted}; --deck-title: ${t.titleColor}; --deck-band: ${t.bandColor};
          --deck-line: ${t.tableLine}; --deck-stat: ${t.statFill}; --deck-th-fill: ${t.tableHeaderFill}; --deck-th-text: ${t.tableHeaderText}; --deck-band-row: ${t.tableBand}; }
  @page { size: ${w}mm ${h}mm; margin: 0; }
  html, body { margin: 0; padding: 0; }
  body { background: var(--deck-bg); }
  .slide { position: relative; width: ${w}mm; height: ${h}mm; overflow: hidden; box-sizing: border-box; background-color: var(--deck-bg);
           color: var(--deck-ink); font-family: ${t.fontStack}; line-height: 1.2; page-break-after: always; break-after: page; }
  .slide:last-child { page-break-after: auto; break-after: auto; }
  .slide.cover { background-color: ${coverBg}; }
  .db, .db-fill, .db-img, .db-icon, .db-chart, .db-table { position: absolute; box-sizing: border-box; margin: 0; }
  .db { display: flex; flex-direction: column; padding: ${mm(TEXT_INSET.y)} ${mm(TEXT_INSET.x)}; }
  .db.v-middle { justify-content: center; }
  .db.v-bottom { justify-content: flex-end; }
  .db-in { flex: none; min-width: 0; }
  .db p { margin: 0; overflow-wrap: break-word; }
  .db .b, .db-table th { font-weight: 700; }
  .db .i { font-style: italic; }
  .db .tf { font-family: ${t.titleFontStack}; }
  .db .pre { white-space: pre-line; }
  .db-list { list-style: none; margin: 0; padding: 0; }
  .db-list li { padding-left: ${mm(BULLET.marL)}; overflow-wrap: break-word; }
  .db-list li::before { content: "\\2022"; display: inline-block; width: ${mm(BULLET.indent)}; margin-left: -${mm(BULLET.indent)}; }
  .db-list li.sub { padding-left: ${mm(BULLET.subMarL)}; }
  .db-list li.sub::before { width: ${mm(BULLET.subIndent)}; margin-left: -${mm(BULLET.subIndent)}; }
  .db-img { display: block; object-fit: contain; }
  .db-card { border-radius: ${mm(0.1)}; }
  .db-round { border-radius: 50%; }
  .db-icon svg, .db-chart svg { display: block; width: 100%; height: 100%; }
  .db-table { border-collapse: collapse; table-layout: fixed; color: var(--deck-ink); }
  .db-table th, .db-table td { padding: ${mm(CELL_INSET.y)} ${mm(CELL_INSET.x)}; text-align: left; vertical-align: middle; line-height: 1.2; overflow-wrap: break-word; }
  .db-table .num { text-align: right; }
  ${tableCss(t.tableStyle)}
  ${templateCss(t)}
`;
}

/**
 * The .pptx lets a box's text shrink until it fits (normAutofit); so does this page. Each `data-fit` box scales its
 * point sizes (the `--fit` factor in every size) in 5 % steps until its words fit inside its padding, never below a
 * quarter. Inline, because the preview route's CSP allows no external script.
 */
export const FIT_SCRIPT = `<script>(function(){
  var boxes = document.querySelectorAll('[data-fit]');
  for (var i = 0; i < boxes.length; i++) {
    var box = boxes[i], inner = box.firstElementChild;
    if (!inner) continue;
    var cs = getComputedStyle(box);
    var room = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    for (var f = 1; f > 0.25 && inner.offsetHeight > room + 0.5;) { f = Math.round((f - 0.05) * 100) / 100; box.style.setProperty('--fit', String(f)); }
  }
})();<\/script>`;

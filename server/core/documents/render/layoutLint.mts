/**
 * Layout lint for a designed document turned into a PDF: what a person would see is off, said in words, so a model
 * without vision can put it right too.
 *
 *   probeLayout(page)            one evaluation in the Chromium page before the PDF is made (./layoutMeasure.mts:
 *                                print media, laid out at the width of the page's content box): elements outside
 *                                the paper, boxes that cut their content off, pictures wider than the content or
 *                                too small for the size they are shown at, lines of text that cross or touch the text
 *                                of another block, table rows, the forced page breaks and the top-level blocks
 *   layoutWarnings(probe, pdf)   those as short English lines, plus an almost empty last page from the PDF itself
 *                                (named from the blocks: "Page 2 holds only the signature block")
 *
 * The page geometry comes from the document's own `@page` rule (size and margins), as the PDF does
 * (core/documents/render/documentPdf.js renders with zero margins and the CSS page size). Page breaks are simulated
 * from the content height and the forced breaks: a guide, not the exact fragmentation.
 */

import { MEASURE_SCRIPT, MAX_ITEMS } from './layoutMeasure.mts';
import { MIN_TEXT_PT } from './layoutLabels.mts';

export { MEASURE_SCRIPT };

export interface LayoutItem { what: string }
export interface OverflowItem extends LayoutItem { by: number }
export interface ImageItem extends LayoutItem { width: number; natural: number }
/** A table row; `lineH` is the line height of its first cell (px), 0 when unknown. */
export interface RowItem extends LayoutItem { top: number; bottom: number; avoid: boolean; lineH?: number }
/** Lines of text of two different blocks that cross (`overlap`) or touch with no space between (`touch`). */
export interface OverlapItem { a: string; b: string; kind: 'overlap' | 'touch'; by: number; top: number }
/** A top-level block of the page and the characters of text in it. */
export interface BlockItem extends LayoutItem { chars: number }

/** Text that prints below 8 pt, with its size in points. */
export interface SmallItem { text: string; pt: number }
/** A label and the value on its line, `mm` to the right of it. */
export interface LabelItem { label: string; value: string; mm: number }
/** The header that repeats at the top of every page (page 2 on when `firstPageOnly`), with its text. */
export interface PageHeaderFacts { repeats: boolean; firstPageOnly: boolean; text: string }

export interface RawLayout {
    /** The content box of a page, in CSS pixels. */
    contentW: number;
    contentH: number;
    /** Height of the whole document laid out at that width. */
    height: number;
    overflow: OverflowItem[];
    /** Starts left of the paper. */
    outside: OverflowItem[];
    clipped: LayoutItem[];
    images: ImageItem[];
    rows: RowItem[];
    /** Where a forced page break falls (break-before / break-after: page). */
    breaks: number[];
    overlaps: OverlapItem[];
    blocks: BlockItem[];
    /** Characters of the footer and header lifted into the page footer and header (they are on every page of the PDF). */
    footerChars: number;
    /** Text below 8 pt, the smallest first. */
    small?: SmallItem[];
    /** Labels that sit far from their values. */
    labels?: LabelItem[];
    /** The header lifted into the page header, or null when the document has none. */
    header?: PageHeaderFacts | null;
}

export interface PdfFacts {
    pages: number;
    /** Characters of text on each page. */
    pageChars: number[];
}

/** What the probe needs of a Playwright page. */
export interface ProbePage {
    emulateMedia?(options: { media: 'print' | 'screen' | null }): Promise<void>;
    evaluate(script: string): Promise<unknown>;
}

const MAX_PAGES = 500;
const MAX_WARNINGS = 8;
const MAX_OVERLAPS = 3;
/** A picture below this many pixels per inch at the size it is shown looks soft in print. */
const MIN_PPI = 120;
/** Pictures narrower than this (CSS pixels) are icons and bullets, not print pictures. */
const MIN_PICTURE_PX = 24;
/** A last page with less text than this share of an average page is almost empty. */
const THIN_SHARE = 0.15;
/** A last page with less text than this share of an average page, and one or two blocks on it, is named. */
const NAMED_SHARE = 0.4;
const THIN_MIN_CHARS = 60;
/** Class names and heading words that make a block the signature block. */
const SIGNATURE_WORDS = ['sign', 'signature', 'sig', 'handtekening', 'akkoord', 'agreement', 'acceptance', 'paraaf', 'unterschrift'];

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const text = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 120) : '');
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.slice(0, MAX_ITEMS).filter((x) => x && typeof x === 'object') as Record<string, unknown>[] : []);

function headerOf(value: unknown): PageHeaderFacts | null {
    if (!value || typeof value !== 'object') return null;
    const h = value as Record<string, unknown>;
    return { repeats: true, firstPageOnly: h.firstPageOnly === true, text: typeof h.text === 'string' ? h.text.slice(0, 300) : '' };
}

/** What the page answered, checked field by field (it is data from a page that rendered model-written HTML). */
export function rawLayoutOf(value: unknown): RawLayout | null {
    if (!value || typeof value !== 'object') return null;
    const v = value as Record<string, unknown>;
    if (num(v.contentW) <= 0 || num(v.contentH) <= 0) return null;
    return {
        contentW: num(v.contentW), contentH: num(v.contentH), height: num(v.height),
        overflow: list(v.overflow).map((o) => ({ what: text(o.what), by: num(o.by) })),
        outside: list(v.outside).map((o) => ({ what: text(o.what), by: num(o.by) })),
        clipped: list(v.clipped).map((o) => ({ what: text(o.what) })),
        images: list(v.images).map((o) => ({ what: text(o.what), width: num(o.width), natural: num(o.natural) })),
        rows: list(v.rows).map((o) => ({ what: text(o.what), top: num(o.top), bottom: num(o.bottom), avoid: o.avoid === true, lineH: num(o.lineH) })),
        breaks: Array.isArray(v.breaks) ? v.breaks.slice(0, MAX_ITEMS).map(num) : [],
        overlaps: list(v.overlaps).map((o) => ({ a: text(o.a), b: text(o.b), kind: o.kind === 'touch' ? 'touch' : 'overlap', by: num(o.by), top: num(o.top) } as OverlapItem)),
        blocks: list(v.blocks).map((o) => ({ what: text(o.what), chars: num(o.chars) })),
        footerChars: num(v.footerChars),
        small: list(v.small).map((o) => ({ text: text(o.text), pt: num(o.pt) })),
        labels: list(v.labels).map((o) => ({ label: text(o.label), value: text(o.value), mm: num(o.mm) })),
        header: headerOf(v.header),
    };
}

/** Measure the page before its PDF is made; null when the page cannot be measured (the PDF is made all the same). */
export async function probeLayout(page: ProbePage): Promise<RawLayout | null> {
    try {
        if (page.emulateMedia) await page.emulateMedia({ media: 'print' });
        return rawLayoutOf(await page.evaluate(MEASURE_SCRIPT));
    } catch {
        return null;
    }
}

/** Where each page after the first starts, from the content height and the forced breaks. */
export function pageStarts(height: number, contentH: number, breaks: readonly number[]): number[] {
    const forced = [...breaks].filter((b) => b > 0).sort((a, b) => a - b);
    const starts: number[] = [];
    let start = 0;
    while (starts.length < MAX_PAGES && contentH > 0) {
        const natural = start + contentH;
        const next = forced.find((b) => b > start + 1);
        const at = next !== undefined && next < natural ? next : natural;
        if (at >= height - 1) break;
        starts.push(at);
        start = at;
    }
    return starts;
}

const px = (n: number): string => `${Math.round(n)} px`;

function pictureWarnings(raw: RawLayout): string[] {
    const out: string[] = [];
    for (const img of raw.images) {
        if (img.width > raw.contentW + 1) out.push(`Picture wider than the page content: ${img.what} (${px(img.width)}). Set max-width: 100%.`);
        else if (img.natural > 0 && img.width >= MIN_PICTURE_PX && img.natural * 96 < img.width * MIN_PPI) {
            const ppi = Math.round((img.natural * 96) / img.width);
            out.push(`Picture prints soft: ${img.what} is shown ${px(img.width)} wide from ${px(img.natural)} (about ${ppi} pixels per inch; ${MIN_PPI} or more is sharp). Show it at most ${px((img.natural * 96) / MIN_PPI)} wide, or use a larger picture.`);
        }
    }
    return out;
}

function overlapWarnings(raw: RawLayout): string[] {
    // Crossing before touching, the deeper first, then top to bottom.
    const order = (o: OverlapItem): number => (o.kind === 'overlap' ? 0 : 1);
    const sorted = [...raw.overlaps].sort((p, q) => order(p) - order(q) || q.by - p.by || p.top - q.top);
    const seen = new Set<string>();
    const distinct = sorted.filter((o) => { const key = `${o.a}|${o.kind}`; if (seen.has(key)) return false; seen.add(key); return true; });
    return distinct.slice(0, MAX_OVERLAPS).map((o) => (o.kind === 'overlap'
        ? `'${o.a}' overlaps '${o.b}' by ${px(o.by)}. Add a gap between them or put them on separate lines (a table in a flex row needs width: auto).`
        : `'${o.a}' touches '${o.b}' with no space between. Add a gap or padding between them (a table in a flex row needs width: auto).`));
}

const MAX_READABILITY = 2;

/** Text too small to read in print and labels far from their values; the worst two of each. */
function readabilityWarnings(raw: RawLayout): string[] {
    const small = (raw.small ?? []).filter((o) => o.pt > 0 && o.pt < MIN_TEXT_PT).sort((a, b) => a.pt - b.pt);
    const labels = [...(raw.labels ?? [])].sort((a, b) => b.mm - a.mm);
    return [
        ...small.slice(0, MAX_READABILITY).map((o) => `'${o.text}' is ${o.pt} pt: too small to read in print. Set it to at least ${MIN_TEXT_PT} pt (font-size: ${MIN_TEXT_PT}pt or more).`),
        ...labels.slice(0, MAX_READABILITY).map((o) => `'${o.label}' sits ${o.mm} mm from its value '${o.value}'. Put label and value next to each other: class="doc-meta" on a <dl> or on a two-column table.`),
    ];
}

function boxWarnings(raw: RawLayout): string[] {
    const out: string[] = [];
    for (const o of raw.overflow.slice(0, 3)) {
        out.push(`Wider than the page by ${px(o.by)}: ${o.what}. Make it fit the content width (${px(raw.contentW)}): max-width: 100%, narrower columns or smaller type.`);
    }
    for (const o of raw.outside.slice(0, 2)) out.push(`Starts ${px(o.by)} left of the page: ${o.what}. Remove the negative margin or offset.`);
    for (const c of raw.clipped.slice(0, 2)) out.push(`Cut off: ${c.what} hides part of its content (overflow hidden). Give it room or remove the fixed height.`);
    return [...out, ...overlapWarnings(raw), ...pictureWarnings(raw), ...readabilityWarnings(raw)];
}

function rowWarnings(raw: RawLayout): string[] {
    const starts = pageStarts(raw.height, raw.contentH, raw.breaks);
    const out: string[] = [];
    for (const row of raw.rows) {
        const crossing = starts.findIndex((s) => row.top < s - 1 && row.bottom > s + 1);
        const tall = row.bottom - row.top;
        const tooTall = tall > raw.contentH;
        // A row of one line is never split: the renderer moves it to the next page whole.
        const oneLine = (row.lineH ?? 0) > 0 && tall < 2 * (row.lineH ?? 0);
        if (crossing < 0 || oneLine || (row.avoid && !tooTall)) continue;
        out.push(`Table row split over the break from page ${crossing + 1} to ${crossing + 2}: ${row.what}. Keep rows whole (tr { break-inside: avoid }) or move the break.`);
        if (out.length >= 2) break;
    }
    return out;
}

/** The blocks that fill `chars` characters at the end of the page, last first (at most two), or null when they do not add up. */
function tailBlocks(blocks: readonly BlockItem[], chars: number): BlockItem[] | null {
    const tail: BlockItem[] = [];
    let sum = 0;
    for (const block of [...blocks].reverse()) {
        if (sum >= chars * 0.8 || tail.length >= 2) break;
        tail.unshift(block);
        sum += block.chars;
    }
    return tail.length > 0 && tail.length <= 2 && sum >= chars * 0.8 && sum <= chars * 1.4 + THIN_MIN_CHARS ? tail : null;
}

/** The label is `tag.class "first heading or text"`: a class name that is a signature word, or such a heading. */
function isSignature(what: string): boolean {
    const quote = what.indexOf(' "');
    const head = (quote < 0 ? what : what.slice(0, quote)).toLowerCase();
    const heading = quote < 0 ? '' : what.slice(quote + 2).toLowerCase();
    const classes = head.split(/[.\-_]/);
    return SIGNATURE_WORDS.some((w) => classes.includes(w) || heading.startsWith(w));
}

/** What sits on a last page that holds little text: "the signature block: …", or the one or two blocks; null when the blocks cannot say. */
function lastPageContent(raw: RawLayout | null, last: number, average: number): string | null {
    if (!raw || last >= average * NAMED_SHARE || last < THIN_MIN_CHARS / 2) return null;
    const tail = tailBlocks(raw.blocks, Math.max(0, last - raw.footerChars));
    if (!tail) return null;
    const names = tail.map((b) => b.what).join(' and ');
    return tail.length === 1 && isSignature(names) ? `the signature block: ${names}` : names;
}

/** An empty or almost empty last page, read from the PDF, and named from the blocks when they say what sits on it. */
export function lastPageWarning(pdf: PdfFacts | null, raw: RawLayout | null = null): string | null {
    if (!pdf || pdf.pages < 2 || pdf.pageChars.length !== pdf.pages) return null;
    const last = pdf.pageChars[pdf.pages - 1] as number;
    const others = pdf.pageChars.slice(0, -1);
    const average = others.reduce((a, b) => a + b, 0) / others.length;
    const fits = `fits on ${pdf.pages - 1} page${pdf.pages - 1 === 1 ? '' : 's'}`;
    if (last === 0) return `The last page (${pdf.pages}) is empty: remove the page break, margin or spacing at the end.`;
    const content = lastPageContent(raw, last, average);
    if (content) return `Page ${pdf.pages} holds only ${content}. Tighten the spacing above so everything ${fits}, or keep the block before it together with it (break-inside: avoid on both).`;
    if (last < Math.max(THIN_MIN_CHARS, average * THIN_SHARE)) return `The last page (${pdf.pages}) holds only ${last} characters: tighten spacing or shorten so it ${fits}.`;
    return null;
}

/** The warnings for the model (and the person), most telling first, at most MAX_WARNINGS. */
export function layoutWarnings(raw: RawLayout | null, pdf: PdfFacts | null): string[] {
    const out = raw ? [...boxWarnings(raw), ...rowWarnings(raw)] : [];
    const last = lastPageWarning(pdf, raw);
    if (last) out.push(last);
    return out.slice(0, MAX_WARNINGS);
}

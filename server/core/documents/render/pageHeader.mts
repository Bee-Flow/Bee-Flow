/**
 * The header of a designed document as a real page header: at the top of every page, the way the footer is at the
 * bottom (./pageFooter.mts; the lifting is shared, ./pageBand.mts).
 *
 * Repeating is opt-in: a plain `<header>` or `.doc-header` is a letterhead for page 1 and stays in the flow. A header
 * that a document asks to repeat is an element with the class
 *
 *   doc-header-repeat   the header is on every page
 *   doc-header-rest     the header shows from page 2 on (a small running line, while page 1 has its own letterhead)
 *
 * directly in the body or in plain wrappers, near the top of the first page. It is lifted out before the PDF is made:
 * its look (computed styles, inlined, pictures as data: URLs so they print) becomes Chromium's header template, drawn
 * in the top margin of every page, and the page's top margin grows to hold it. `doc-header-flow` is accepted and
 * changes nothing (the header is in the flow already).
 *
 * Not lifted: a header inside a section, article, table or list (it belongs to that part), one that is `display: none`
 * (the document's "no header" setting), one the document positions itself (`position: fixed` or `absolute`), one taller
 * than a third of the page, and one that does not start near the top of the first page.
 *
 *   liftPageHeader(page) → { template, firstPageOnly, text } | null     before the layout lint and the PDF
 *   pageHeaderInfo(composed | raw) → { repeats, firstPageOnly, text }    what the document will print on its pages
 *   headerPresence(info, pageTexts) → [{ expected, found }]              per page, against the text of the finished PDF
 */
import { createRequire } from 'node:module';
import { liftBand, type BandPage } from './pageBand.mts';
import type { PageHeaderFacts, RawLayout } from './layoutLint.mts';

const nodeRequire = createRequire(import.meta.url);

// The part of cheerio pageHeaderInfo uses, as a local shape: the frontend typecheck follows server test imports
// without installing server dependencies, so this file names no package type.
type DomNode = object;
interface Selection {
    readonly length: number;
    find(selector: string): Selection;
    filter(test: (index: number, node: DomNode) => boolean): Selection;
    first(): Selection;
    closest(selector: string): Selection;
    parent(): Selection;
    is(selector: string): boolean;
    prop(name: 'tagName'): string | undefined;
    attr(name: string): string | undefined;
    hasClass(name: string): boolean;
    text(): string;
    toArray(): DomNode[];
}
type Query = (target: string | DomNode) => Selection;
const loadHtml = (source: string): Query => (nodeRequire('cheerio') as { load(html: string): Query }).load(source);

export type HeaderPage = BandPage;

export interface LiftedHeader {
    /** Chromium's `headerTemplate`. */
    template: string;
    /** The header shows from page 2 on only. */
    firstPageOnly: boolean;
    /** The text of the header, one line. */
    text: string;
    /** The top margin the page now has, in CSS pixels. */
    marginTop: number;
}

/** Lift the header the document asks for into the page header; null when there is none or the page cannot be measured. */
export async function liftPageHeader(page: HeaderPage): Promise<LiftedHeader | null> {
    const band = await liftBand('header', page);
    return band ? { template: band.template, firstPageOnly: band.firstPageOnly, text: band.text, marginTop: band.margin } : null;
}

const PARTS = new Set(['section', 'article', 'aside', 'nav', 'table', 'ul', 'ol', 'blockquote', 'figure', 'form', 'details', 'li', 'td', 'th']);
const CANDIDATE = '.doc-header-repeat, .doc-header-rest';
const FLOW = '.doc-header-flow, [data-header="flow"]';
const NONE: PageHeaderFacts = { repeats: false, firstPageOnly: false, text: '' };

const squash = (s: string): string => s.split(/\s+/).filter(Boolean).join(' ');

/** True when a stylesheet of the document hides the class (`.doc-header { display: none }`, what "no header" in the design says). */
function cssHides(css: string, selector: string): boolean {
    const flat = css.split(/\s+/).join('');
    let from = flat.indexOf(selector);
    while (from >= 0) {
        const open = flat.indexOf('{', from);
        const close = flat.indexOf('}', open);
        if (open < 0 || close < 0) return false;
        const between = flat.slice(from + selector.length, open);
        if ((between === '' || between.startsWith(',')) && flat.slice(open, close).includes('display:none')) return true;
        from = flat.indexOf(selector, from + selector.length);
    }
    return false;
}

/**
 * What the document will print at the top of its pages: read from the finished layout (`RawLayout`, exact: what the
 * browser lifted) or, without one, from the composed HTML (the markup and its `<style>` blocks, a best effort that
 * does not know every selector).
 */
export function pageHeaderInfo(source: string | RawLayout | null | undefined): PageHeaderFacts {
    if (source && typeof source === 'object') return source.header ?? NONE;
    if (typeof source !== 'string' || !source.trim()) return NONE;
    const $ = loadHtml(source);
    const el = $('body').find(CANDIDATE).filter((_, node) => {
        const n = $(node);
        if (n.closest(FLOW).length) return false;
        for (let p = n.parent(); p.length && !p.is('body'); p = p.parent()) if (PARTS.has(p.prop('tagName')?.toLowerCase() ?? '') || p.is(CANDIDATE)) return false;
        return true;
    }).first();
    if (!el.length) return NONE;
    const inline = (el.attr('style') ?? '').split(/\s+/).join('');
    const css = $('style').toArray().map((s) => $(s).text()).join('\n');
    const classes = (el.attr('class') ?? '').split(/\s+/).filter(Boolean);
    if (inline.includes('display:none') || classes.some((c) => cssHides(css, `.${c}`))) return NONE;
    const text = squash(el.text()).slice(0, 300);
    if (!text && !el.find('img, svg, .doc-logo').length) return NONE;
    return { repeats: true, firstPageOnly: el.hasClass('doc-header-rest'), text };
}

const wordsOf = (text: string): string[] => squash(text.toLowerCase()).split(' ').filter((w) => w.length > 1);
/** A text without its spaces and line breaks, lower case: the header's lines in any line breaking. */
const compact = (text: string): string => text.toLowerCase().split(/\s+/).join('');
/** The share of a header's words that a page must hold for the header to count as found there. */
const FOUND_SHARE = 0.8;

/**
 * Per page of the finished PDF: is the header expected there, and is its text on the page (`found`, null when the
 * header has no text, a logo only): the whole header text with its line breaks left out, or most of its words.
 * `pageTexts` is the text of each page, in order.
 */
export function headerPresence(info: PageHeaderFacts, pageTexts: readonly string[]): Array<{ page: number; expected: boolean; found: boolean | null }> {
    const words = wordsOf(info.text);
    const whole = compact(info.text);
    return pageTexts.map((pageText, i) => {
        const expected = info.repeats && (!info.firstPageOnly || i > 0);
        const have = new Set(wordsOf(pageText));
        const found = words.length === 0 ? null : compact(pageText).includes(whole) || words.filter((w) => have.has(w)).length / words.length >= FOUND_SHARE;
        return { page: i + 1, expected, found };
    });
}

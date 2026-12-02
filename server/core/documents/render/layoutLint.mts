/**
 * Layout lint for a designed document turned into a PDF: what a person would see is off, said in words, so a model
 * without vision can put it right too.
 *
 *   probeLayout(page)            one evaluation in the Chromium page before the PDF is made (print media, laid out
 *                                at the width of the page's content box): elements wider than the page, boxes that
 *                                cut their content off, pictures wider than the content or shown larger than their
 *                                pixels, table rows and the forced page breaks
 *   layoutWarnings(probe, pdf)   those as short English lines, plus an almost empty last page from the PDF itself
 *
 * The page geometry comes from the document's own `@page` rule (size and margins), as the PDF does
 * (core/documents/render/documentPdf.js renders with zero margins and the CSS page size). Page breaks are simulated
 * from the content height and the forced breaks: a guide, not the exact fragmentation.
 */

export interface LayoutItem { what: string }
export interface OverflowItem extends LayoutItem { by: number }
export interface ImageItem extends LayoutItem { width: number; natural: number }
/** A table row; `lineH` is the line height of its first cell (px), 0 when unknown. */
export interface RowItem extends LayoutItem { top: number; bottom: number; avoid: boolean; lineH?: number }

export interface RawLayout {
    /** The content box of a page, in CSS pixels. */
    contentW: number;
    contentH: number;
    /** Height of the whole document laid out at that width. */
    height: number;
    overflow: OverflowItem[];
    clipped: LayoutItem[];
    images: ImageItem[];
    rows: RowItem[];
    /** Where a forced page break falls (break-before / break-after: page). */
    breaks: number[];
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

const MAX_ITEMS = 200;
const MAX_PAGES = 500;
const MAX_WARNINGS = 8;
/** A picture shown more than this many times its own width looks soft in print. */
const UPSCALE = 1.25;
/** A last page with less text than this share of an average page is almost empty. */
const THIN_SHARE = 0.15;
const THIN_MIN_CHARS = 60;

/**
 * Runs in the page. Reads the `@page` rule, lays the document out at the content width for the measurement, and
 * puts the width back before the PDF is made. Plain browser JavaScript, so it is kept as a string.
 */
export const MEASURE_SCRIPT = `(() => {
  const MM = 96 / 25.4;
  const SIZES = { a3: [297, 420], a4: [210, 297], a5: [148, 210], b5: [176, 250], letter: [215.9, 279.4], legal: [215.9, 355.6] };
  const length = (v) => { const s = String(v || '').trim(); const n = parseFloat(s); if (!isFinite(n)) return null;
    if (s.endsWith('mm')) return n * MM; if (s.endsWith('cm')) return n * MM * 10; if (s.endsWith('in')) return n * 96;
    if (s.endsWith('pt')) return n * 96 / 72; if (s.endsWith('px')) return n; return n === 0 ? 0 : null; };
  let w = 210 * MM, h = 297 * MM; const m = [0, 0, 0, 0];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules = []; try { rules = Array.from(sheet.cssRules); } catch (e) { rules = []; }
    for (const rule of rules) {
      if (rule.type !== 6 || rule.selectorText) continue;
      const size = String(rule.style.getPropertyValue('size') || '').trim().toLowerCase().split(/\\s+/).filter(Boolean);
      if (size.length && SIZES[size[0]]) { [w, h] = SIZES[size[0]].map((x) => x * MM); if (size[1] === 'landscape') [w, h] = [h, w]; }
      else if (size.length >= 2 && length(size[0]) && length(size[1])) { w = length(size[0]); h = length(size[1]); }
      ['marginTop', 'marginRight', 'marginBottom', 'marginLeft'].forEach((k, i) => { const v = length(rule.style[k]); if (v !== null) m[i] = v; });
    }
  }
  const contentW = Math.max(100, w - m[1] - m[3]); const contentH = Math.max(100, h - m[0] - m[2]);
  const root = document.documentElement; const before = root.style.width;
  root.style.width = contentW + 'px';
  try {
    const base = root.getBoundingClientRect();
    const label = (el) => { const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/)[0] : '';
      const text = (el.textContent || el.getAttribute('alt') || '').replace(/\\s+/g, ' ').trim().slice(0, 40);
      return el.tagName.toLowerCase() + cls + (text ? ' "' + text + '"' : ''); };
    const out = { contentW, contentH, height: root.scrollHeight, overflow: [], clipped: [], images: [], rows: [], breaks: [] };
    const wide = new Set();
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect(); if (!r.width && !r.height) continue;
      const cs = getComputedStyle(el); if (cs.position === 'fixed' || cs.display === 'none') continue;
      const right = r.right - base.left;
      if (right > contentW + 2) { wide.add(el); if (!wide.has(el.parentElement) && out.overflow.length < ${MAX_ITEMS}) out.overflow.push({ what: label(el), by: Math.round(right - contentW) }); }
      const hides = ['hidden', 'clip'].includes(cs.overflowY) || ['hidden', 'clip'].includes(cs.overflowX);
      if (hides && (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2) && out.clipped.length < ${MAX_ITEMS}) out.clipped.push({ what: label(el) });
      if (el.tagName === 'IMG' && out.images.length < ${MAX_ITEMS}) out.images.push({ what: label(el), width: Math.round(r.width), natural: el.naturalWidth || 0 });
      if (el.tagName === 'TR' && out.rows.length < ${MAX_ITEMS}) {
        const cell = el.cells && el.cells[0] ? getComputedStyle(el.cells[0]) : cs;
        const lineH = parseFloat(cell.lineHeight) || (parseFloat(cell.fontSize) || 16) * 1.2;
        out.rows.push({ what: label(el), top: r.top - base.top, bottom: r.bottom - base.top, avoid: cs.breakInside === 'avoid' || cs.pageBreakInside === 'avoid', lineH });
      }
      if (['page', 'always', 'left', 'right'].includes(cs.breakBefore) || ['page', 'always'].includes(cs.pageBreakBefore)) out.breaks.push(r.top - base.top);
      if (['page', 'always', 'left', 'right'].includes(cs.breakAfter) || ['page', 'always'].includes(cs.pageBreakAfter)) out.breaks.push(r.bottom - base.top);
    }
    return out;
  } finally { root.style.width = before; }
})()`;

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const text = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 120) : '');
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.slice(0, MAX_ITEMS).filter((x) => x && typeof x === 'object') as Record<string, unknown>[] : []);

/** What the page answered, checked field by field (it is data from a page that rendered model-written HTML). */
export function rawLayoutOf(value: unknown): RawLayout | null {
    if (!value || typeof value !== 'object') return null;
    const v = value as Record<string, unknown>;
    if (num(v.contentW) <= 0 || num(v.contentH) <= 0) return null;
    return {
        contentW: num(v.contentW), contentH: num(v.contentH), height: num(v.height),
        overflow: list(v.overflow).map((o) => ({ what: text(o.what), by: num(o.by) })),
        clipped: list(v.clipped).map((o) => ({ what: text(o.what) })),
        images: list(v.images).map((o) => ({ what: text(o.what), width: num(o.width), natural: num(o.natural) })),
        rows: list(v.rows).map((o) => ({ what: text(o.what), top: num(o.top), bottom: num(o.bottom), avoid: o.avoid === true, lineH: num(o.lineH) })),
        breaks: Array.isArray(v.breaks) ? v.breaks.slice(0, MAX_ITEMS).map(num) : [],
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

function boxWarnings(raw: RawLayout): string[] {
    const out: string[] = [];
    for (const o of raw.overflow.slice(0, 3)) {
        out.push(`Wider than the page by ${px(o.by)}: ${o.what}. Make it fit the content width (${px(raw.contentW)}): max-width: 100%, narrower columns or smaller type.`);
    }
    for (const c of raw.clipped.slice(0, 2)) out.push(`Cut off: ${c.what} hides part of its content (overflow hidden). Give it room or remove the fixed height.`);
    for (const img of raw.images) {
        if (img.width > raw.contentW + 1) out.push(`Picture wider than the page content: ${img.what} (${px(img.width)}). Set max-width: 100%.`);
        else if (img.natural > 0 && img.width > img.natural * UPSCALE) {
            out.push(`Picture shown larger than its pixels: ${img.what} at ${px(img.width)} from ${px(img.natural)}; it prints soft. Show it at most ${px(img.natural)} wide.`);
        }
    }
    return out;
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

/** An empty or almost empty last page, read from the PDF. */
export function lastPageWarning(pdf: PdfFacts | null): string | null {
    if (!pdf || pdf.pages < 2 || pdf.pageChars.length !== pdf.pages) return null;
    const last = pdf.pageChars[pdf.pages - 1] as number;
    const others = pdf.pageChars.slice(0, -1);
    const average = others.reduce((a, b) => a + b, 0) / others.length;
    if (last === 0) return `The last page (${pdf.pages}) is empty: remove the page break, margin or spacing at the end.`;
    if (last < Math.max(THIN_MIN_CHARS, average * THIN_SHARE)) {
        return `The last page (${pdf.pages}) holds only ${last} characters: tighten spacing or shorten so it fits on ${pdf.pages - 1} page${pdf.pages - 1 === 1 ? '' : 's'}.`;
    }
    return null;
}

/** The warnings for the model (and the person), most telling first, at most MAX_WARNINGS. */
export function layoutWarnings(raw: RawLayout | null, pdf: PdfFacts | null): string[] {
    const out = raw ? [...boxWarnings(raw), ...rowWarnings(raw)] : [];
    const last = lastPageWarning(pdf);
    if (last) out.push(last);
    return out.slice(0, MAX_WARNINGS);
}

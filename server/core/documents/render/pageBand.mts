/**
 * The shared part of the page footer and the page header (./pageFooter.mts, ./pageHeader.mts): an element of the
 * document is lifted out of the flow, its look (computed styles, inlined; pictures as data: URLs) becomes Chromium's
 * footer or header template, and the page margin on that side grows to hold it.
 *
 * The lifted element stays in the page as `display: none` with `data-bf-lifted` (`footer`, `header` or `header-rest`)
 * so the lint can tell how much of every page's text is the band (core/documents/render/layoutMeasure.mts). Every
 * picture in it carries `data-bf-w`, the width it was shown at, for the check that a picture prints sharp. Once a
 * header is lifted it is on every page, so every other element that asks to repeat (a copy further down, inside a
 * section) leaves the flow too (`display: none`, `data-bf-copy`): the page never shows the header twice. Its text
 * is read as laid out (`innerText`) and kept in `data-bf-text`, so the lines of a header split by `<br>` stay separate
 * words for the measurement too.
 */
import { GEOMETRY_JS } from './layoutMeasure.mts';

export type BandKind = 'footer' | 'header';

/** What the lift needs of a Playwright page. */
export interface BandPage {
    emulateMedia?(options: { media: 'print' | 'screen' | null }): Promise<void>;
    evaluate(script: string): Promise<unknown>;
}

/** Space between the band and the edge of the paper, and between the band and the text (mm). */
export const INSET_MM = 5;
export const GAP_MM = 3;
/** A band's HTML may not be larger than this many characters once its styles are inlined (it is sent to Chromium). */
const MAX_TEMPLATE_CHARS = 200_000;
/** A header taller than this share of the page, or starting lower than this share of the content, is not a running header. */
const MAX_HEADER_SHARE = 0.35;
const MAX_HEADER_START = 0.3;

const SPECS = {
    footer: { selector: 'footer, .doc-footer', flow: '.doc-footer-flow, [data-footer="flow"]' },
    header: { selector: '.doc-header-repeat, .doc-header-rest', flow: '.doc-header-flow, [data-header="flow"]' },
} as const;

/**
 * The in-page script that lifts the footer (the last one the document has) or the header (the first one). Answers
 * `{ html, height, margin, ml, mr, inset, firstPageOnly, text }` or null when there is nothing to lift.
 */
export function bandScript(kind: BandKind): string {
    const spec = SPECS[kind];
    const header = kind === 'header';
    return `(() => {
  ${GEOMETRY_JS}
  const PARTS = ['SECTION', 'ARTICLE', 'ASIDE', 'NAV', 'TABLE', 'UL', 'OL', 'BLOCKQUOTE', 'FIGURE', 'FORM', 'DETAILS', 'LI', 'TD', 'TH'];
  const own = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (PARTS.includes(p.tagName)) return false; return true; };
  const SELECTOR = '${spec.selector}';
  const found = Array.from(document.body.querySelectorAll(SELECTOR)).filter((el) => !el.closest('${spec.flow}') && own(el) && !(el.parentElement && el.parentElement.closest(SELECTOR)));
  const el = ${header ? 'found[0]' : 'found[found.length - 1]'}; if (!el) return null;
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.position === 'fixed' || cs.position === 'absolute') return null;
  if (!(el.textContent || '').trim() && !el.querySelector('img, svg') && cs.backgroundImage === 'none') return null;
  const rest = ${header ? "el.classList.contains('doc-header-rest')" : 'false'};
  const contentW = Math.max(100, w - m[1] - m[3]);
  const root = document.documentElement; const before = root.style.width;
  root.style.width = contentW + 'px';
  let height = 0; let gap = 0; let clone = null; let start = 0;
  try {
    const box = el.getBoundingClientRect();
    height = Math.ceil(box.height); gap = parseFloat(${header ? 'cs.marginBottom' : 'cs.marginTop'}) || 0; start = box.top - root.getBoundingClientRect().top;
    const toData = (img) => { const u = img.currentSrc || img.src || ''; if (!u || u.startsWith('data:')) return u;
      try { const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; if (!c.width || !c.height) return u;
        c.getContext('2d').drawImage(img, 0, 0); return c.toDataURL('image/png'); } catch (e) { return u; } };
    const KEEP_SIZE = new Set(['IMG', 'SVG', 'CANVAS']);
    const copy = (src, dst) => {
      const s = getComputedStyle(src); let css = '';
      const sized = KEEP_SIZE.has(src.tagName.toUpperCase()) || s.backgroundImage !== 'none';
      for (const name of Array.from(s)) {
        if (!sized && (name === 'width' || name === 'height' || name === 'inline-size' || name === 'block-size' || name.startsWith('min-') || name.startsWith('max-') || name.endsWith('-origin'))) continue;
        css += name + ':' + s.getPropertyValue(name) + ';';
      }
      const keep = ['pageNumber', 'totalPages'].filter((c) => src.classList.contains(c));
      for (const a of Array.from(dst.attributes)) if (a.name !== 'src' && a.name !== 'alt') dst.removeAttribute(a.name);
      if (keep.length) dst.setAttribute('class', keep.join(' '));
      dst.setAttribute('style', css);
      if (src.tagName === 'IMG') { dst.setAttribute('src', toData(src)); src.setAttribute('data-bf-w', String(Math.round(src.getBoundingClientRect().width))); }
      for (let i = 0; i < src.children.length; i++) copy(src.children[i], dst.children[i]);
    };
    clone = el.cloneNode(true); copy(el, clone);
    clone.style.cssText += ';margin:0;position:static;float:none;width:100%;box-sizing:border-box;';
  } finally { root.style.width = before; }
  if (clone.outerHTML.length > ${MAX_TEMPLATE_CHARS}) return null;
  ${header ? `if (height > h * ${MAX_HEADER_SHARE} || start > (h - m[0] - m[2]) * ${MAX_HEADER_START}) return null;` : ''}
  const text = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 300);
  el.setAttribute('data-bf-lifted', ${header ? "(rest ? 'header-rest' : 'header')" : "'footer'"}); el.setAttribute('data-bf-text', text); el.style.setProperty('display', 'none', 'important');
  ${header ? `for (const copy of Array.from(document.body.querySelectorAll(SELECTOR))) {
    if (copy === el || el.contains(copy) || copy.closest('${spec.flow}')) continue;
    copy.setAttribute('data-bf-copy', 'header'); copy.style.setProperty('display', 'none', 'important');
  }` : ''}
  const px = (mm) => mm * MM;
  const inset = ${header ? 'Math.max(px(' + INSET_MM + '), Math.min(m[0], px(2 * ' + INSET_MM + ')))' : 'px(' + INSET_MM + ')'};
  const side = ${header ? 0 : 2};
  const margin = Math.max(m[side], Math.ceil(height + inset + Math.max(gap, px(${GAP_MM}))));
  const style = document.createElement('style'); style.setAttribute('data-bf-${kind}', '1');
  style.textContent = '@page { margin-${header ? 'top' : 'bottom'}: ' + margin + 'px; }'${header ? " + (rest ? ' @page :first { margin-top: ' + m[0] + 'px; }' : '')" : ''};
  document.head.appendChild(style);
  return { html: clone.outerHTML, height, margin, ml: m[3], mr: m[1], inset: Math.round(inset), firstPageOnly: rest, text };
})()`;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0);

/** Chromium's template around a lifted band: the page's side margins, and the space between the band and the paper's edge. */
export function bandTemplate(kind: BandKind, html: string, { ml, mr, inset }: { ml: number; mr: number; inset: number }): string {
    const edge = kind === 'header' ? 'padding:' + `${Math.round(inset)}px ${Math.round(mr)}px 0 ${Math.round(ml)}px` : `padding:0 ${Math.round(mr)}px ${Math.round(inset)}px ${Math.round(ml)}px`;
    return `<style>html,body{margin:0;padding:0}</style><div style="box-sizing:border-box;width:100%;${edge};-webkit-print-color-adjust:exact;print-color-adjust:exact">${html}</div>`;
}

export interface LiftedBand {
    /** Chromium's header or footer template. */
    template: string;
    /** The margin of the page on that side now, in CSS pixels. */
    margin: number;
    /** The header shows from page 2 on only (class `doc-header-rest`). */
    firstPageOnly: boolean;
    /** The text of the band, one line. */
    text: string;
}

/**
 * Lift the band the document asks for; null when there is none or the page cannot be measured (the PDF is made all
 * the same, with the band where the text puts it).
 */
export async function liftBand(kind: BandKind, page: BandPage): Promise<LiftedBand | null> {
    try {
        if (page.emulateMedia) await page.emulateMedia({ media: 'print' });
        const got = await page.evaluate(bandScript(kind)) as Record<string, unknown> | null;
        if (!got || typeof got.html !== 'string') return null;
        return {
            template: bandTemplate(kind, got.html, { ml: num(got.ml), mr: num(got.mr), inset: num(got.inset) }),
            margin: num(got.margin),
            firstPageOnly: got.firstPageOnly === true,
            text: typeof got.text === 'string' ? got.text : '',
        };
    } catch {
        return null;
    }
}

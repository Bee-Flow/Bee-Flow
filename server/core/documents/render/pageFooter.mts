/**
 * The footer of a designed document as a real page footer: on the bottom of every page, never floating
 * in the middle of the last one.
 *
 * A footer in the flow of the document is printed where the text ends. A footer that a document asks for (a
 * `<footer>` or an element with the class `doc-footer`, directly in the body or in plain wrappers) is therefore
 * lifted out before the PDF is made: its look (computed styles, inlined) becomes Chromium's footer template, which is
 * drawn in the bottom margin of every page, and the page's bottom margin grows to hold it. An element with the class
 * `pageNumber` or `totalPages` inside it is filled in by Chromium ("Page 2 of 3").
 *
 * What is not lifted: a footer inside a section, article, table or list (it belongs to that part), one with the class
 * `doc-footer-flow` (stay in the flow: the way to opt out), one that is `display: none` (the document's "no footer"
 * setting) and one the document positions itself (`position: fixed` or `absolute`).
 *
 *   liftPageFooter(page) → { template } | null     runs in the Chromium page, before the layout lint and the PDF
 *
 * The lifted element stays in the page as `display: none` with `data-bf-lifted`, so the lint can tell how much of
 * every page's text is the footer (core/documents/render/layoutMeasure.mts).
 */
import { GEOMETRY_JS } from './layoutMeasure.mts';

/** What the lift needs of a Playwright page. */
export interface FooterPage {
    emulateMedia?(options: { media: 'print' | 'screen' | null }): Promise<void>;
    evaluate(script: string): Promise<unknown>;
}

export interface LiftedFooter {
    /** Chromium's `footerTemplate`. */
    template: string;
    /** The bottom margin the page now has, in CSS pixels. */
    marginBottom: number;
}

/** Space between the footer and the bottom edge of the paper, and between the text and the footer (mm). */
const INSET_MM = 5;
const GAP_MM = 3;
/** The footer's HTML may not be larger than this many characters once its styles are inlined (it is sent to Chromium). */
const MAX_TEMPLATE_CHARS = 200_000;

/** Runs in the page. Answers `{ html, height, marginBottom, ml, mr }` or null when there is no footer to lift. */
export const LIFT_SCRIPT = `(() => {
  ${GEOMETRY_JS}
  const PARTS = ['SECTION', 'ARTICLE', 'ASIDE', 'NAV', 'TABLE', 'UL', 'OL', 'BLOCKQUOTE', 'FIGURE', 'FORM', 'DETAILS', 'LI', 'TD', 'TH'];
  const own = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (PARTS.includes(p.tagName)) return false; return true; };
  const found = Array.from(document.body.querySelectorAll('footer, .doc-footer')).filter((el) => !el.closest('.doc-footer-flow, [data-footer="flow"]') && own(el) && !(el.parentElement && el.parentElement.closest('footer, .doc-footer')));
  const el = found[found.length - 1]; if (!el) return null;
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.position === 'fixed' || cs.position === 'absolute') return null;
  if (!(el.textContent || '').trim() && !el.querySelector('img, svg')) return null;
  const contentW = Math.max(100, w - m[1] - m[3]);
  const root = document.documentElement; const before = root.style.width;
  root.style.width = contentW + 'px';
  let height = 0; let gap = 0; let clone = null;
  try {
    height = Math.ceil(el.getBoundingClientRect().height); gap = parseFloat(cs.marginTop) || 0;
    const KEEP_SIZE = new Set(['IMG', 'SVG', 'CANVAS']);
    const copy = (src, dst) => {
      const s = getComputedStyle(src); let css = '';
      for (const name of Array.from(s)) {
        if (!KEEP_SIZE.has(src.tagName.toUpperCase()) && (name === 'width' || name === 'height' || name === 'inline-size' || name === 'block-size' || name.startsWith('min-') || name.startsWith('max-') || name.endsWith('-origin'))) continue;
        css += name + ':' + s.getPropertyValue(name) + ';';
      }
      const keep = ['pageNumber', 'totalPages'].filter((c) => src.classList.contains(c));
      for (const a of Array.from(dst.attributes)) if (a.name !== 'src' && a.name !== 'alt') dst.removeAttribute(a.name);
      if (keep.length) dst.setAttribute('class', keep.join(' '));
      dst.setAttribute('style', css);
      for (let i = 0; i < src.children.length; i++) copy(src.children[i], dst.children[i]);
    };
    clone = el.cloneNode(true); copy(el, clone);
    clone.style.cssText += ';margin:0;position:static;float:none;width:100%;box-sizing:border-box;';
  } finally { root.style.width = before; }
  if (clone.outerHTML.length > ${MAX_TEMPLATE_CHARS}) return null;
  el.setAttribute('data-bf-lifted', '1'); el.style.setProperty('display', 'none', 'important');
  const px = (mm) => mm * MM;
  const marginBottom = Math.max(m[2], Math.ceil(height + px(${INSET_MM}) + Math.max(gap, px(${GAP_MM}))));
  const style = document.createElement('style'); style.setAttribute('data-bf-footer', '1');
  style.textContent = '@page { margin-bottom: ' + marginBottom + 'px; }'; document.head.appendChild(style);
  return { html: clone.outerHTML, height, marginBottom, ml: m[3], mr: m[1], inset: Math.round(px(${INSET_MM})) };
})()`;

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0);

/** Chromium's footer template around the lifted footer: the page's side margins, and the space under it. */
export function footerTemplate(html: string, { ml, mr, inset }: { ml: number; mr: number; inset: number }): string {
    return `<style>html,body{margin:0;padding:0}</style><div style="box-sizing:border-box;width:100%;padding:0 ${Math.round(mr)}px ${Math.round(inset)}px ${Math.round(ml)}px;-webkit-print-color-adjust:exact;print-color-adjust:exact">${html}</div>`;
}

/**
 * Lift the footer the document asks for into the page footer; null when there is none or the page cannot be
 * measured (the PDF is made all the same, with the footer where the text puts it).
 */
export async function liftPageFooter(page: FooterPage): Promise<LiftedFooter | null> {
    try {
        if (page.emulateMedia) await page.emulateMedia({ media: 'print' });
        const got = await page.evaluate(LIFT_SCRIPT) as Record<string, unknown> | null;
        if (!got || typeof got.html !== 'string') return null;
        return {
            template: footerTemplate(got.html, { ml: num(got.ml), mr: num(got.mr), inset: num(got.inset) }),
            marginBottom: num(got.marginBottom),
        };
    } catch {
        return null;
    }
}

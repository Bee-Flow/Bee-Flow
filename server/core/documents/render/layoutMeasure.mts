/**
 * The measurement that runs inside the Chromium page before a designed document's PDF is made
 * (core/documents/render/layoutLint.mts turns its answer into warnings). Plain browser JavaScript kept as a
 * string: `MEASURE_SCRIPT` lays the document out at the width of the page's content box, reads it and puts the
 * width back.
 *
 * It reads the page geometry from the document's own `@page` rule, and returns
 *   overflow   elements that end beyond the right edge of the page's content box (what, by): Chromium cuts
 *              print content off there, in the margin as well as beyond the paper
 *   outside    elements that start left of the content box                  (what, by)
 *   clipped    boxes that hide part of their content
 *   images     every picture with its shown and its own width
 *   rows       table rows with their top, bottom and line height
 *   breaks     where a forced page break falls
 *   overlaps   lines of text of two different blocks that cross, or touch with no space between
 *   blocks     the top-level blocks with their text length, for naming what sits on the last page
 *   footerChars the text of a footer or header that was lifted into the page footer / header (./pageBand.mts)
 *   header     the lifted header: whether it shows from page 2 only, and its text
 *   small, labels   text below 8 pt, and labels far from their values (./layoutLabels.mts)
 */

import { LABEL_HELPERS_JS, LABEL_PAIRS_JS } from './layoutLabels.mts';

/** Sets `w`, `h` (page size) and `m` (margins top, right, bottom, left) in CSS pixels from the @page rules. */
export const GEOMETRY_JS = `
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
`;

export const MAX_ITEMS = 200;
/** Lines of text compared with each other; a document with more is measured on the first ones. */
export const MAX_TEXT_BOXES = 4000;
/** Two lines of text cross when they share more than this many pixels both ways. */
export const OVERLAP_PX = 2;
/** Two lines on one row with at most this gap (negative: a little crossing) touch. */
export const TOUCH_PX = 1.5;

/** The text lines of each block, and the pairs of different blocks whose lines cross or touch. Runs inside MEASURE_SCRIPT. */
const OVERLAP_JS = `
    const inlineLike = (d) => d.startsWith('inline') && d !== 'inline-block' && d !== 'inline-flex' && d !== 'inline-grid' && d !== 'inline-table' || d === 'contents';
    const ownerOf = (el) => { let e = el; while (e && e !== document.body) { if (!inlineLike(getComputedStyle(e).display)) return e; e = e.parentElement; } return document.body; };
    ${LABEL_HELPERS_JS}
    const hidden = (el) => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const s = getComputedStyle(e);
      if (s.display === 'none' || s.visibility === 'hidden' || s.position === 'fixed' || parseFloat(s.opacity) < 0.5 || (s.transform && s.transform !== 'none')) return true; } return false; };
    const boxes = []; const owners = new Map(); const skipped = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && boxes.length < ${MAX_TEXT_BOXES}; node = walker.nextNode()) {
      const value = node.nodeValue || ''; const parent = node.parentElement; if (!value.trim() || !parent || skipped.has(parent)) continue;
      let id = owners.get(parent);
      if (id === undefined) { if (hidden(parent)) { skipped.add(parent); continue; } id = ownerOf(parent); owners.set(parent, id); }
      const range = document.createRange(); range.selectNodeContents(node);
      const full = value.replace(/\\s+/g, ' ').trim(); const text = full.slice(0, 32);
      const fs = parseFloat(getComputedStyle(parent).fontSize) || 16; const lab = labelLike(full, parent);
      for (const r of Array.from(range.getClientRects())) { if (r.width < 1 || r.height < 1) continue;
        boxes.push({ l: r.left - base.left, t: r.top - base.top, r: r.right - base.left, b: r.bottom - base.top, o: id, text, e: parent, n: node, fs, lab }); }
    }
    boxes.sort((a, b) => a.l - b.l);
    const found = new Map();
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i];
      for (let j = i + 1; j < boxes.length && boxes[j].l < a.r + ${TOUCH_PX}; j++) {
        const c = boxes[j]; if (c.o === a.o) continue;
        const x = Math.min(a.r, c.r) - Math.max(a.l, c.l); const y = Math.min(a.b, c.b) - Math.max(a.t, c.t);
        const rowShare = y / Math.min(a.b - a.t, c.b - c.t);
        const kind = x > ${OVERLAP_PX} && y > ${OVERLAP_PX} ? 'overlap' : (x <= ${OVERLAP_PX} && x >= -${TOUCH_PX} && rowShare >= 0.5 ? 'touch' : '');
        if (!kind) continue;
        const key = a.text + '\\u0000' + c.text; const by = Math.round(kind === 'overlap' ? Math.min(x, y) : 0);
        const have = found.get(key); if (!have || have.by < by) found.set(key, { a: a.text, b: c.text, kind, by, top: Math.min(a.t, c.t) });
      }
    }
    out.overlaps = Array.from(found.values()).slice(0, ${MAX_ITEMS});
    ${LABEL_PAIRS_JS}
`;

/** The top-level blocks with their text length (the last page is named from them), and the lifted footer's text. */
const BLOCKS_JS = `
    const visible = (el) => !['SCRIPT', 'STYLE'].includes(el.tagName) && getComputedStyle(el).display !== 'none';
    let level = document.body;
    for (let depth = 0; depth < 2; depth++) { const kids = Array.from(level.children).filter(visible); if (kids.length === 1) level = kids[0]; else break; }
    const heading = (el) => { const hd = el.matches('h1,h2,h3,h4,h5,h6') ? el : el.querySelector('h1,h2,h3,h4,h5,h6'); return hd ? (hd.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 28) : ''; };
    const blockLabel = (el) => { const l = label(el); const at = l.indexOf(' "'); const head = at < 0 ? l : l.slice(0, at); const text = heading(el) || (at < 0 ? '' : l.slice(at + 2, -1).slice(0, 28)); return text ? head + ' "' + text + '"' : head; };
    out.blocks = Array.from(level.children).filter(visible).map((el) => ({ what: blockLabel(el), chars: (el.textContent || '').replace(/\\s+/g, ' ').trim().length }))
      .filter((b) => b.chars > 0).slice(0, ${MAX_ITEMS});
    const squash = (el) => (el.textContent || '').replace(/\\s+/g, ' ').trim();
    out.footerChars = Array.from(document.querySelectorAll('[data-bf-lifted]')).reduce((n, el) => n + squash(el).length, 0);
    const band = document.querySelector('[data-bf-lifted^="header"]');
    out.header = band ? { firstPageOnly: band.getAttribute('data-bf-lifted') === 'header-rest', text: (band.getAttribute('data-bf-text') || squash(band)).slice(0, 300) } : null;
    for (const img of Array.from(document.querySelectorAll('[data-bf-lifted] img[data-bf-w]'))) {
      if (out.images.length < ${MAX_ITEMS}) out.images.push({ what: label(img), width: Number(img.getAttribute('data-bf-w')) || 0, natural: img.naturalWidth || 0 });
    }
`;

/**
 * Runs in the page. Reads the `@page` rule, lays the document out at the content width for the measurement, and
 * puts the width back before the PDF is made.
 */
export const MEASURE_SCRIPT = `(() => {
  ${GEOMETRY_JS}
  const contentW = Math.max(100, w - m[1] - m[3]); const contentH = Math.max(100, h - m[0] - m[2]);
  const root = document.documentElement; const before = root.style.width;
  root.style.width = contentW + 'px';
  try {
    const base = root.getBoundingClientRect();
    const label = (el) => { const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/)[0] : '';
      const text = (el.textContent || el.getAttribute('alt') || '').replace(/\\s+/g, ' ').trim().slice(0, 40);
      return el.tagName.toLowerCase() + cls + (text ? ' "' + text + '"' : ''); };
    const out = { contentW, contentH, height: root.scrollHeight, overflow: [], outside: [], clipped: [], images: [], rows: [], breaks: [], overlaps: [], blocks: [], footerChars: 0, header: null, small: [], labels: [] };
    const wide = new Set();
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect(); if (!r.width && !r.height) continue;
      const cs = getComputedStyle(el); if (cs.position === 'fixed' || cs.display === 'none') continue;
      const right = r.right - base.left; const left = r.left - base.left;
      if (right > contentW + 2) { wide.add(el); if (!wide.has(el.parentElement) && out.overflow.length < ${MAX_ITEMS}) out.overflow.push({ what: label(el), by: Math.round(right - contentW) }); }
      else if (left < -2 && out.outside.length < ${MAX_ITEMS}) out.outside.push({ what: label(el), by: Math.round(-left) });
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
    ${OVERLAP_JS}
    ${BLOCKS_JS}
    return out;
  } finally { root.style.width = before; }
})()`;

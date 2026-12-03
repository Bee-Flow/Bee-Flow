/**
 * Two readability checks that run inside the Chromium page with the text lines of layoutMeasure.mts
 * (core/documents/render/layoutLint.mts turns the answers into warnings): text that prints too small, and a
 * label that sits far from its value.
 *
 *   small    text below 8 pt                                           (text, pt)
 *   labels   a label (ends with ":", a `dt`, or the row header `th` of a row that has `td`s) whose value, the next text
 *            on its line in the same row, starts more than 40 mm to the right        (label, value, mm)
 *
 * Not read as a label: text in a totals block or `tfoot`, and a row that is spread on purpose
 * (`justify-content: space-between` and the like). Not read as too small: superscripts, subscripts and the fine print
 * of a footer.
 */

/** Text below this size (pt) does not read well on paper. */
export const MIN_TEXT_PT = 8;
/** A label this far (mm) from its value is not read as a pair any more. */
export const MAX_LABEL_GAP_MM = 40;
const LABEL_MAX_CHARS = 40;

/** Helpers, defined before the text lines are collected (they are used while collecting). */
export const LABEL_HELPERS_JS = `
    const smallPx = ${MIN_TEXT_PT} * 96 / 72 - 0.05;
    const finePrint = (el) => !!el.closest('sup, sub, footer, .doc-footer, .doc-footer-flow');
    const labelLike = (full, parent) => {
      if (full.length > ${LABEL_MAX_CHARS} || parent.closest('.totals, .doc-totals, tfoot')) return false;
      if (full.endsWith(':') || parent.closest('dt')) return true;
      const th = parent.closest('th');
      if (!th || th.closest('thead')) return false;
      const row = th.parentElement;
      return !!(row && row.tagName === 'TR' && th === row.firstElementChild && row.querySelector('td'));
    };
    const rowScope = (el) => {
      if (el.tagName === 'TD' || el.tagName === 'TH') return el.closest('tr') || el;
      if (el.tagName === 'DT') return el.closest('dl') || el.parentElement || el;
      const up = el.parentElement; const pd = up ? getComputedStyle(up).display : '';
      return up && (inlineLike(getComputedStyle(el).display) || pd.includes('flex') || pd.includes('grid')) ? up : el;
    };
    const spreadOnPurpose = (scope) => { const s = getComputedStyle(scope);
      return s.display.includes('flex') && ['space-between', 'space-around', 'space-evenly'].includes(s.justifyContent); };
`;

/** Reads `boxes` (text lines with their element `e`, text node `n`, font size `fs` and `lab`); sets out.small and out.labels. */
export const LABEL_PAIRS_JS = `
    const smallFound = new Map();
    for (const b of boxes) {
      if (b.fs >= smallPx || b.text.length < 2 || finePrint(b.e) || smallFound.has(b.text)) continue;
      smallFound.set(b.text, { text: b.text, pt: Math.round(b.fs * 7.5) / 10 });
    }
    out.small = Array.from(smallFound.values()).sort((x, y) => x.pt - y.pt).slice(0, ${200});
    const labelFound = new Map();
    for (const a of boxes) {
      if (!a.lab || labelFound.has(a.text) || labelFound.size >= ${200}) continue;
      const scope = rowScope(a.e); if (!scope || spreadOnPurpose(scope)) continue;
      let next = null;
      for (const c of boxes) {
        if (c.n === a.n || !scope.contains(c.e)) continue;
        const y = Math.min(a.b, c.b) - Math.max(a.t, c.t); if (y < 0.5 * Math.min(a.b - a.t, c.b - c.t)) continue;
        const gap = c.l - a.r; if (gap >= -1 && (!next || gap < next.gap)) next = { text: c.text, gap };
      }
      if (next && next.gap > ${MAX_LABEL_GAP_MM} * MM) labelFound.set(a.text, { label: a.text, value: next.text, mm: Math.round(next.gap / MM) });
    }
    out.labels = Array.from(labelFound.values());
`;

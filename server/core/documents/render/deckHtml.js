// @typecheck
const { escapeHtml } = require('../../../templates/exportTemplate');
const { markingText, markingFooterHtml } = require('./documentMarking');
const { ensureResolvedTheme, deckThemeCss, slideVariantStyle, slidesCss, DECK_PAGE_MM } = require('./deckThemeCss');
const { resolveDeckTheme, slideVariant } = require('../deckThemeOptions');

/** A template's overlay pictures, positioned by their slide fractions. */
function templateOverlaysHtml(side) {
    return (side && Array.isArray(side.overlays) ? side.overlays : [])
        .map((o) => `<img class="deck-overlay" src="${o.image}" alt="" style="left:${(o.x * 100).toFixed(2)}%;top:${(o.y * 100).toFixed(2)}%;width:${(o.w * 100).toFixed(2)}%;height:${(o.h * 100).toFixed(2)}%">`)
        .join('');
}

function slideSectionHtml({ bandTitle, body, style = null }, theme) {
    const t = deckThemeCss(theme);
    // As in the .pptx: the brand sits in a band; on a band-less slide a
    // corner logo takes its place.
    const cornerLogo = !!t.logoDataUrl && t.logoPlacement === 'corner' && t.titleStyle !== 'band';
    const brand = t.brandOnSlides && t.brandName && !cornerLogo ? `<div class="brand">${escapeHtml(t.brandName)}</div>` : '';
    const cls = style === 'accent' || style === 'dark' ? ` slide-${style}` : '';
    const overlays = t.template ? templateOverlaysHtml(t.template.content) : '';
    return `
<section class="slide${cls}"${slideVariantStyle(theme, style)}>${overlays}
  <header class="band"><div class="band-title">${bandTitle}</div>${brand}</header>
  <div class="slide-body">${body}</div>
</section>`;
}

/** @typedef {{ titleHtml: string, subtitle?: string, date?: string }} CoverSectionHtmlArgs */
/**
 * @param {CoverSectionHtmlArgs} param0
 */
function coverSectionHtml({ titleHtml, subtitle = '', date = '' }, theme) {
    const t = deckThemeCss(theme);
    const logo = t.logoDataUrl && t.logoPlacement !== 'none' ? `<img class="cover-logo" src="${t.logoDataUrl}" alt="">` : '';
    const overlays = t.template ? templateOverlaysHtml(t.template.cover) : '';
    return `
<section class="slide cover">${overlays}
  <div class="cover-canvas">${logo}</div>
  <div class="cover-block">
    <div class="cover-title">${titleHtml}</div>
    ${subtitle ? `<div class="cover-sub">${escapeHtml(subtitle)}</div>` : ''}
    <div class="cover-date">${escapeHtml(date)}</div>
  </div>
</section>`;
}

/** The per-page chrome: footer text, and the logo when it sits on every slide. */
function deckFooterHtml(theme) {
    const t = deckThemeCss(theme);
    /** @type {string[]} */
    const parts = [];
    if (t.logoDataUrl && (t.logoPlacement === 'footer' || t.logoPlacement === 'corner')) parts.push(`<img class="deck-logo" src="${t.logoDataUrl}" alt="">`);
    if (t.footerText) parts.push(`<div class="deck-footer">${escapeHtml(t.footerText)}</div>`);
    return parts.join('');
}

/** @typedef {{ title?: string, css: string, body: string }} SlidesDocumentArgs */
/**
 * @param {SlidesDocumentArgs} param0
 */
function slidesDocument({ title, css, body }) {
    return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${escapeHtml(title || 'Document')}</title>
<style>${css}</style></head>
<body>${body}</body></html>`;
}

/**
 * @param {string} bodyHtml
 */
function buildSlidesHtml(bodyHtml, { title = '', author = '', date = '', marking = null, theme = /** @type {Record<string, unknown> | null} */ (null) } = {}) {
    const stamp = date || new Date().toISOString().slice(0, 10);
    const html = String(bodyHtml);
    // Zero page margin means Chromium draws no footer chrome, so the marking
    // line lives in the slide itself: position:fixed repeats it on every page.
    const mark = markingFooterHtml(marking);

    // Split on every h2; what precedes the first one is cover material.
    const parts = html.split(/(?=<h2[\s>])/i);
    let head = parts.shift() ?? '';
    let coverTitle = '';
    head = head.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/i, (m, t) => { coverTitle = t; return ''; });
    const intro = head.trim();

    /** @type {{ bandTitle: string; body: string; }[]} */
    const slides = [];
    for (const part of parts) {
        let bandTitle = '';
        const body = part.replace(/^<h2[^>]*>([\s\S]*?)<\/h2>/i, (m, t) => { bandTitle = t; return ''; });
        slides.push({ bandTitle, body: body.trim() });
    }

    const cover = coverSectionHtml({ titleHtml: coverTitle || escapeHtml(title || 'Document'), subtitle: author, date: stamp }, theme);

    // Cover material that is not the title (a preamble paragraph) gets its own
    // page under the document title, so nothing an author wrote is dropped.
    const introSlide = intro
        ? slideSectionHtml({ bandTitle: coverTitle || escapeHtml(title || 'Inleiding'), body: intro }, theme)
        : '';

    return slidesDocument({
        title,
        css: slidesCss(theme),
        body: `${cover}${introSlide}${slides.map((s) => slideSectionHtml(s, theme)).join('')}${deckFooterHtml(theme)}${mark}`,
    });
}

/**
 * The on-screen viewer's extra layer: the same slides, laid out as scaled
 * cards on a dark desk instead of as pages. Everything print mode positions
 * with `position: fixed` (the footer, the logo, the marking line) is placed
 * INSIDE each slide here, because fixed means "once, on the viewport" on a
 * screen and "on every page" only on paper.
 */
const SCREEN_DECK_CSS = `
  html { background: #23262b; }
  body { background: transparent; }
  .deck-viewer { padding: 18px 16px 48px; display: flex; flex-direction: column; align-items: center; gap: 18px; }
  .deck-frame { position: relative; overflow: hidden; border-radius: 6px; box-shadow: 0 6px 24px rgba(0,0,0,.35); background: var(--deck-bg); flex: none; }
  .deck-frame > .slide { transform-origin: top left; }
  .deck-frame:focus { outline: 2px solid rgba(255,255,255,.6); outline-offset: 2px; }
  .slide, .cover { page-break-after: auto; }
  .deck-footer, .deck-logo, .ai-mark { position: absolute; }
  .deck-count { color: rgba(255,255,255,.55); font: 12px/1.4 system-ui, sans-serif; letter-spacing: .3px; }
`;

/**
 * The viewer's script: fit every slide to the width it has (an iframe beside a
 * chat, a full screen), step through them with the keyboard, and tell the
 * parent frame it is up. Inline, because the preview route's CSP allows no
 * external script — and there is nothing here worth a file.
 */
const SCREEN_DECK_SCRIPT = `<script>(function(){
  var W = ${DECK_PAGE_MM.w} / 25.4 * 96, H = ${DECK_PAGE_MM.h} / 25.4 * 96;
  var frames = Array.prototype.slice.call(document.querySelectorAll('.deck-frame'));
  function fit() {
    var avail = Math.max(120, document.documentElement.clientWidth - 32);
    var s = Math.min(1, avail / W);
    frames.forEach(function (f) {
      f.style.width = (W * s) + 'px'; f.style.height = (H * s) + 'px';
      var slide = f.firstElementChild; if (slide) slide.style.transform = 'scale(' + s + ')';
    });
  }
  function go(delta) {
    var top = document.documentElement.scrollTop || document.body.scrollTop;
    var i = 0;
    for (var k = 0; k < frames.length; k++) { if (frames[k].offsetTop - 24 <= top) i = k; }
    var next = frames[Math.max(0, Math.min(frames.length - 1, i + delta))];
    if (next) { next.scrollIntoView({ behavior: 'smooth', block: 'start' }); try { next.focus({ preventScroll: true }); } catch (_) { console.debug("focus failed", _); } }
  }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); go(1); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); go(-1); }
    else if (e.key === 'Home') { e.preventDefault(); go(-frames.length); }
    else if (e.key === 'End') { e.preventDefault(); go(frames.length); }
  });
  window.addEventListener('resize', fit);
  window.addEventListener('message', function (e) {
    if (e.source !== parent) return;
    var d = e && e.data;
    if (d && d.__beeflowDeckGoto === true && typeof d.index === 'number' && frames[d.index]) frames[d.index].scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  fit();
  try { parent.postMessage({ __beeflowDeckReady: true, slideCount: frames.length }, '*'); } catch (_) { console.debug("parent gone", _); }
})();<\/script>`;

/**
 * The PDF deck for a NORMALISED deck: the same slides officegen turns into a
 * .pptx, box for box (deckSlideHtml.mts reads the positions the .pptx builder
 * places its shapes with), so `format:'pdf'` is the same deck on paper.
 * Speaker notes are not printed (a PDF has no notes pane).
 *
 * `mode: 'screen'` is the viewer the Documents editor, the chat's slides card
 * and the library show (`countWords`: the count under the slides in the reader's words): the same sections, each wrapped as a scaled card, so
 * what a person sees on screen is the PDF's page and the .pptx's slide.
 */
/**
 * The count under the slides in the viewer, in the reader's words (`one` / `other` with "{count}"), English without them.
 * @param {number} count
 * @param {{ one?: string, other?: string } | null} words
 */
function slideCountText(count, words) {
    const text = (count === 1 ? words?.one : words?.other) || (count === 1 ? '{count} slide' : '{count} slides');
    return escapeHtml(text.replaceAll('{count}', String(count)));
}

function deckToSlidesHtml(deck, { theme = /** @type {Record<string, unknown> | null} */ (null), marking = null, date = '', author = '', title = '', mode = 'print', countWords = /** @type {{ one?: string, other?: string } | null} */ (null) } = {}) {
    const { deckSlideHtml, coverSlideHtml, deckSlidesCss, FIT_SCRIPT } = require('./deckSlideHtml.mts');
    const resolved = ensureResolvedTheme(theme) || resolveDeckTheme(null);
    const t = deckThemeCss(theme);
    // The footer line: a footer text somebody wrote, and the AI marking; never the company name by itself.
    const line = [t.footerText, markingText(marking)].filter(Boolean).join('  ·  ');
    const themes = {
        t,
        resolved,
        variant: (/** @type {string} */ style) => {
            const v = slideVariant(resolved, style);
            return { t: deckThemeCss(v), resolved: v, attrs: slideVariantStyle(theme, style) };
        },
    };
    const meta = [author || deck.author, date || deck.date].filter(Boolean).join('  ·  ');
    const cover = coverSlideHtml({ title: title || deck.title || 'Presentation', subtitle: deck.subtitle, meta }, t, line);
    const all = [cover, ...deck.slides.map((s, i) => deckSlideHtml(s, i + 1, themes, line))];
    if (mode !== 'screen') {
        return slidesDocument({ title: title || deck.title, css: deckSlidesCss(t), body: `${all.join('')}${FIT_SCRIPT}` });
    }
    const framed = all.map((html, i) => `<div class="deck-frame" tabindex="0" data-slide="${i + 1}" aria-label="Slide ${i + 1} of ${all.length}">${html}</div>`);
    return slidesDocument({
        title: title || deck.title,
        css: deckSlidesCss(t) + SCREEN_DECK_CSS,
        body: `<div class="deck-viewer">${framed.join('')}<div class="deck-count">${slideCountText(all.length, countWords)}</div></div>${FIT_SCRIPT}${SCREEN_DECK_SCRIPT}`,
    });
}

/** Plain lines for the pdfkit fallback of a deck. */
function deckToPlainText(deck) {
    /** @type {string[]} */
    const lines = [];
    for (const s of deck.slides) {
        lines.push(`## ${s.title || ''}`);
        if (s.body) lines.push(s.body);
        for (const b of s.bullets) lines.push(`${b.level ? '  ' : ''}- ${b.text}`);
        if (s.quote) lines.push(`> ${s.quote.text}${s.quote.attribution ? ` — ${s.quote.attribution}` : ''}`);
        if (s.table) { lines.push(s.table.columns.join(' | ')); for (const r of s.table.rows) lines.push(r.join(' | ')); }
        if (s.chart) {
            lines.push(`Chart (${s.chart.type}):`);
            for (const ser of s.chart.series) lines.push(`${ser.name ? `${ser.name}: ` : ''}${s.chart.labels.map((l, i) => `${l} = ${ser.values[i] ?? '–'}`).join(', ')}`);
        }
        if (s.stats) for (const t of s.stats) lines.push(`${t.value} ${t.label}${t.delta ? ` (${t.delta})` : ''}`);
        if (s.steps) s.steps.forEach((st, i) => lines.push(`${i + 1}. ${st.title}${st.text ? ` — ${st.text}` : ''}`));
        if (s.cards) for (const c of s.cards) lines.push(`${c.title || ''}${c.title && c.text ? ': ' : ''}${c.text || ''}`);
        lines.push('');
    }
    return lines.join('\n');
}

/**
 * markdown → HTML. Already-HTML content passes through untouched.
 * @param {string} content
 * @param {string} contentFormat
 */
function toHtml(content, contentFormat) {
    const text = String(content ?? '');
    if (contentFormat === 'html') return text;
    const { marked } = require('marked');
    // No `mangle`/`headerIds` extras: the output is print material, not a page
    // with anchors, and gfm gives tables + strikethrough which authors expect.
    return marked.parse(text, { gfm: true, breaks: false, async: false });
}

module.exports = { buildSlidesHtml, deckToSlidesHtml, deckToPlainText, toHtml };

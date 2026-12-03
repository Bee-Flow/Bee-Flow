// @typecheck strict
/**
 * Document compose — the stripped-down sibling of the webpage composer.
 *
 * utils/composeWebpageDocument.js builds a small application: it injects the
 * auth helper, the SQLite shim, the AI / automations / integrations / tables
 * bridges and the bf-element runtime, because a webpage is a thing that RUNS.
 * A document is a thing that PRINTS. So none of that is here, and the
 * difference is not a matter of degree:
 *
 *   • No JavaScript slot at all. The model cannot author script for a
 *     document, and any script that arrives in the markup anyway is removed.
 *   • No bridges, so no token, so nothing to act as the author with.
 *   • No network. Every remote url — <img src>, CSS url(), a CSS import — is
 *     stripped, in the markup AND in the stylesheet. This matters twice over:
 *     the PDF path loads this HTML into a real Chromium ON THE SERVER, where a
 *     remote fetch is an SSRF primitive, and this is a privacy product, where
 *     "the renderer fetched a tracking pixel from the customer's invoice" is a
 *     data leak with a straight face. data: URLs survive, so an embedded logo
 *     still works.
 *
 * THREE STYLESHEET LAYERS, in cascade order: the base print geometry below,
 * then the organisation's house style (core/documents/documentHouseStyle.js —
 * custom properties only, skipped entirely when the document opts out), then
 * the document's own sheet, which can override either.
 *
 * WHAT THE SLOTS HOLD (see stores/documentStore.js): `bodyHtml` is body markup
 * only, `css` is the stylesheet. This module is the only thing that knows how
 * to turn that pair into a document, and it is used by BOTH the editor preview
 * and the PDF renderer — one composer, so what you hand-edit on screen is what
 * comes out of the printer.
 */

// The body and stylesheet sanitiser lives in templates/documentSanitize.mts,
// shared with the export template.
const { sanitizeDocumentBody, sanitizeCssText, FORBID_TAGS } = require('../templates/documentSanitize.mts');

/**
 * The house stylesheet every document starts from — paper geometry and the
 * print rules nobody remembers until they have printed twelve pages.
 *
 * It is emitted BEFORE the author's CSS, so every rule here is a default the
 * document can override (including @page: an invoice that wants Letter, or no
 * margin because its own header bleeds to the edge, just says so).
 *
 * The screen block is what makes the editor feel like a document rather than a
 * web page: a real A4 sheet on a grey desk. It is @media screen only, so it
 * cannot leak into the PDF, where @page owns the margins instead.
 */
const BASE_CSS = `
/* The --doc-* vocabulary, ALWAYS defined.
 *
 * The organisation's house style overrides these; a document that opted out
 * still gets them. That is not a nicety — it is what stops an opt-out breaking
 * a document. A stylesheet that writes \`background: var(--doc-accent); color:
 * #fff\` against an UNDEFINED variable is invalid at computed-value time, so
 * the background falls back to transparent and the table header becomes white
 * text on white paper. Defining the fallbacks here means opting out gives a
 * neutral document rather than an unreadable one, and the model can use the
 * variables unconditionally without knowing whether an org has a letterhead. */
:root {
  --doc-accent: #1f2937;
  --doc-ink: #1a1d21;
  --doc-muted: #6b7280;
  --doc-font: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --doc-logo-width: 24mm;
}
@page { size: A4; margin: 18mm 16mm; }
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font-family: var(--doc-font);
  font-size: 10.5pt;
  line-height: 1.5;
  color: var(--doc-ink);
  background: #ffffff;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
h1, h2, h3, h4, h5, h6 { break-after: avoid-page; page-break-after: avoid; margin: 0 0 .4em; line-height: 1.25; }
p { margin: 0 0 .7em; }
/* Room under a table, so a line after it (a total) does not stick to its last row. */
table { border-collapse: collapse; width: 100%; margin: 0 0 .9em; }
/* Repeat the header row when a table of invoice lines runs over a page. A footer row holds the totals and
 * is printed once, under the last row: a table that wants its footer on every page says class="repeat-foot". */
thead { display: table-header-group; }
tfoot { display: table-row-group; }
table.repeat-foot tfoot { display: table-footer-group; }
tr, img, figure, blockquote { break-inside: avoid; page-break-inside: avoid; }
/* One piece that reads as a whole is not split over two pages (a signature block, a totals box, doc-keep), and
 * what stands right before a signature block goes with it, so it never sits alone on a page. */
.doc-keep, .doc-signature, .signature, .signature-block, .sign, .sign-block, .doc-sign, .doc-acceptance, .doc-totals, .totals { break-inside: avoid; page-break-inside: avoid; }
:has(+ :is(.doc-signature, .signature, .signature-block, .sign, .sign-block, .doc-sign, .doc-acceptance)) { break-after: avoid; page-break-after: avoid; }
/* Signature fields in a signature block: class="sign-row" holds one class="sign-field" per signer. Each field leaves
 * room to sign, draws the line, and has under the line what the field holds (a name and role, or the label of the
 * field), as on a paper form. */
.sign-row { display: flex; gap: 12mm; align-items: flex-start; margin: 0 0 .9em; }
.sign-field { flex: 1 1 0; min-width: 0; padding-top: 14mm; }
.sign-field::before { content: ""; display: block; border-top: 1px solid currentColor; margin-bottom: 1.5mm; }
.sign-field > * { margin: 0; }
/* A footer element (<footer> or class="doc-footer") is lifted into the footer of every page when the PDF is made
 * (core/documents/render/pageFooter.mts, "Page <span class="pageNumber"></span>" is filled in); here it stays
 * where the text puts it. class="doc-footer-flow" keeps it in the flow in the PDF too. */
/* A header that must repeat is class="doc-header-repeat" (every page) or class="doc-header-rest" (from page 2 on, a
 * small running line while page 1 has its own letterhead): it is lifted into the header of every page the same way
 * (core/documents/render/pageHeader.mts). A plain <header> or class="doc-header" is a letterhead and stays where the
 * text puts it, on page 1. */
/* Label and value pairs (number, date, valid until): class="doc-meta" on a <dl> or on a two-column table. The label
 * sits right next to its value, the pairs stay together, and the block is only as wide as its text, so it fits
 * beside a title (a flex row with justify-content: space-between puts it at the right). */
dl.doc-meta { display: grid; grid-template-columns: max-content max-content; gap: .15em 3mm; width: fit-content; margin: 0 0 .9em; break-inside: avoid; page-break-inside: avoid; }
dl.doc-meta dt { margin: 0; font-weight: 400; color: var(--doc-muted); }
dl.doc-meta dd { margin: 0; }
table.doc-meta { width: auto; flex: 0 0 auto; margin: 0 0 .9em; break-inside: avoid; page-break-inside: avoid; }
table.doc-meta th { text-align: left; font-weight: 400; color: var(--doc-muted); padding: 0 3mm 0 0; white-space: nowrap; }
table.doc-meta td { padding: 0; text-align: left; }
img { max-width: 100%; height: auto; }
a { color: inherit; text-decoration: none; }
/* A long IBAN or order reference must wrap rather than run off the sheet. */
td, th { overflow-wrap: anywhere; }

@media screen {
  html { background: #f1f2f4; }
  body {
    width: 210mm;
    min-height: 297mm;
    margin: 0 auto;
    padding: 18mm 16mm;
    box-shadow: 0 1px 3px rgba(0,0,0,.12), 0 8px 28px rgba(0,0,0,.08);
  }
}
@media print {
  html { background: #ffffff; }
  body { width: auto; min-height: 0; margin: 0; padding: 0; box-shadow: none; }
}
`.trim();

// The hand-editing bridge (services/documentEditBridge.js) is injected for the
// editor preview ONLY — never for the PDF, which must render exactly the
// stored markup and nothing else. It lives in <head>: body.innerHTML is what
// gets saved, so anything it left in <body> would be stored and re-injected.
const { buildEditBridgeScript } = require('./documentEditBridge');

/**
 * Compose the stored slots into one complete, self-contained HTML document.
 *
 * `options.mode` 'preview' injects the edit bridge (default 'print');
 * `options.sanitize` is only ever false in tests; `options.houseStyleCss` is
 * the org's house-style CSS, sanitised and layered under the document's own.
 *
 * @param {{ bodyHtml?: string, css?: string, name?: string,
 *   settings?: { design?: Parameters<typeof import('../core/documents/documentDesign').designCss>[0], locale?: string } }} [doc]
 * @param {{ mode?: 'preview'|'print', sanitize?: boolean, houseStyleCss?: string }} [options]
 * @returns {string} a full <!DOCTYPE html> document
 */
function composeDocument({ bodyHtml = '', css = '', name = '', settings = {} } = {}, options = {}) {
    const { mode = 'print', sanitize = true, houseStyleCss = '' } = options;
    // Block markers inside tables must be comments until serialization: an HTML
    // parser otherwise foster-parents their text outside tbody, destroying loops.
    const source = mode === 'preview' ? String(bodyHtml).replace(/\{\{\s*(?:#(?:if|each)\s+[^{}]+|\/(?:if|each)|else)\s*\}\}/g,
        token => `<!--bf-template:${Buffer.from(token).toString('base64')}-->`) : bodyHtml;
    const body = sanitize ? sanitizeDocumentBody(source) : String(source || '');
    const design = settings.design ? require('../core/documents/documentDesign').designCss(settings.design) : '';
    const sheet = (sanitize ? sanitizeCssText(css) : String(css || '')) + '\n' + design;
    // The org's letterhead variables, already built by
    // core/documents/documentHouseStyle.js. Sanitised like any other CSS —
    // it is assembled from stored config, and a logo data: URL is the one
    // url() the sanitiser keeps, which is exactly what it needs.
    const house = houseStyleCss ? sanitizeCssText(houseStyleCss) : '';
    const title = escapeHtml(String(name || 'Document'));
    const bridge = mode === 'preview' ? buildEditBridgeScript() : '';

    // Order is the contract: base geometry, then the org's house style, then
    // the document's own sheet. Each layer can override the one above it, so a
    // one-off in a customer's colours just redeclares --doc-accent and an
    // opted-out document (house === '') is exactly what it was before.
    return `<!DOCTYPE html>
<html lang="${settings.locale === 'en' ? 'en' : 'nl'}">
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>
${BASE_CSS}
</style>
<style>
${house}
</style>
<style>
${sheet}
</style>
${bridge}
</head>
<body>${body}</body></html>`;
}

/**
 * @param {string} s
 */
function escapeHtml(s) {
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

module.exports = {
    composeDocument,
    sanitizeDocumentBody,
    sanitizeCssText,
    BASE_CSS,
    FORBID_TAGS,
    _test: { buildEditBridgeScript, escapeHtml },
};

// @typecheck strict
/**
 * Document builder tools — the function-calling definitions of the document
 * tools (executeDocumentTool, documentBuilderTools.js, runs them).
 */

'use strict';

const documentStore = require('../stores/documentStore');

/** @typedef {{ type: string, function: { name: string, description: string, parameters: { type: string, properties: Record<string, object>, required?: string[] } } }} ToolDef */

/** @type {ToolDef[]} */
const DOCUMENT_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'create_document',
            description: 'Create a new Document owned by the current user. Returns { documentId, url, name, message }.\n\nCall this FIRST when the user asks for a NEW document; do not call it to edit an existing one.\n\nWRITING is a PAGE: `docType: "page"`, a text the user goes on writing in the editor (a memo, plan, proposal text, notes, article, summary, manual). Choose it whenever the user asks for a document, page or text without asking for a layout. Its body is plain semantic HTML (headings, paragraphs, lists, tables) and it has no css: call document_write with `bodyHtml` alone.\n\nEvery other docType is a DESIGNED document, made only when the user asks for a layout or for a document that is laid out by nature: an invoice, quote, formal letter, certificate, a customer document or template to fill in, a designed report. A designed document has exactly TWO slots — `bodyHtml` (the body markup) and `css` (the stylesheet) — which you fill with document_write immediately afterwards.\n\nUse a Document, not a Webpage, whenever the thing is meant to be written, PRINTED or sent as a PDF. Use a Webpage when it is meant to be interactive or visited in a browser. When the user asks for a WORD file (.docx) to edit in Word, use create_word_document instead.\n\nA PRESENTATION in the library is `docType: "presentation"`: its body slot is a slide OUTLINE (markdown: "# " title, "## " per slide, "- " bullets, "### " cards, ```chart / ```stats blocks) and it has no css — the house style paints it. It opens as a slide viewer in Bee Flow and downloads as .pptx or PDF. Prefer create_presentation when the user just wants a deck now; use this when they want a reusable slide TEMPLATE with {{placeholders}} for automations.',
            parameters: {
                type: 'object',
                properties: {
                    name: {
                        type: 'string',
                        description: 'A short human-readable title, e.g. "Factuur 2026-014 — Van Dijk Groep".',
                    },
                    docType: {
                        type: 'string',
                        // 'page' first: writing is a page; the others are designed (body + css).
                        enum: ['page', ...documentStore.DOC_TYPES.filter((/** @type {string} */ t) => t !== 'page' && t !== 'spreadsheet' && t !== 'file')],
                        description: 'page for writing (the usual choice); invoice, quote, letter, report, security or document only for a designed document the user asked for; presentation for slides.',
                    },
                    description: {
                        type: 'string',
                        description: 'Optional one-sentence description.',
                    },
                    useHouseStyle: {
                        type: 'boolean',
                        description: "The organisation's letterhead (logo, brand colour, fonts). Default true (false with basedOn: a restyled file keeps its own branding); false only when the person asks for another branding or none, never for looks.",
                    },
                    newFile: { type: 'boolean', description: 'Only when the person asked for another document from a file that already has one.' },
                    basedOn: {
                        type: 'object',
                        properties: { name: { type: 'string' }, version: { type: 'integer' } },
                        required: ['name'],
                        description: 'RESTYLE A PDF the person gave the chat as a new designed document (their Word or PowerPoint file is changed with office_edit instead): that file, by name; one document per file. It is also how anything else in a PDF is changed (a logo moved; text that office_edit replace_text refused): do it when asked, without asking first; a PDF made from a document in this chat is changed in that document instead. Only some pages of a longer PDF: no basedOn; make just those pages and office_edit replace_pages them into it (its next version). Then: 1. look at its pages (view_file_pages) and judge in a few lines; 2. its logos via extract_file_images, as <img src="asset:img_…"> at their shownMm width; 3. every amount, name, date and condition copied verbatim; a header that must repeat on every page: class doc-header-repeat; a small running line from page 2 on: doc-header-rest; label–value pairs (number, date, valid until): <dl class="doc-meta"> or <table class="doc-meta">; body text at least 8 pt; 4. document_download format "pdf" (checks the facts against this file); 5. fix every layout warning before delivering; 6. say briefly what improved and what was kept.',
                    },
                },
                required: ['name'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'document_read',
            description: 'Read a document\'s current slots. Returns { name, docType, bodyHtml, css }.\n\nFor a PAGE it also returns openSuggestions: [{ id, summary }], changes already proposed and not yet accepted, so you do not propose the same thing twice.\n\nUse it before editing a document you did not write this turn — including one the user has since changed by hand, which is the common case: they moved a line or corrected an amount and are now asking you to change something else. Writing without reading would silently revert their edit.',
            parameters: {
                type: 'object',
                properties: {
                    documentId: { type: 'string', description: 'The document to read.' }, tab: { type: 'string', description: 'SPREADSHEETS ONLY: the tab to read, by id or name (any case). Default: the first tab. The answer lists all tabs.' }, mode: { type: 'string', enum: ['outline'], description: 'SPREADSHEETS ONLY: "outline" answers with every tab\'s columns (header, type, fill, min/max, category values) and no rows. Start here for a dashboard, pivot or summary.' }, range: { type: 'string', description: 'SPREADSHEETS ONLY: read just this part of the tab, e.g. "A1:F30". A large tab without a range answers with its first rows, and a large range with its first rows only: to find, count, change or page through many rows use the sheet_ tools.' },
                },
                required: ['documentId'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'document_write',
            description: 'Replace a WHOLE slot. Use this to fill a new document, or for a redesign that rewrites the stylesheet from scratch.\n\nFor any change to a document that already has content — a corrected amount, an extra line, a different colour — use `document_edit` instead. A full rewrite costs the entire document in output tokens and, worse, silently discards whatever the user changed by hand since you last read it.\n\nPass `bodyHtml`, `css`, or both; an omitted slot is left exactly as it is. A PAGE has no css slot: a colour goes in its body (see document_edit).\n\n`bodyHtml` is BODY MARKUP ONLY — no <html>, <head>, <body> or <style> tags, and no <script> (scripts are stripped: a document does not run). `css` is the full stylesheet, and it owns the paper: set `@page { size: A4; margin: 18mm 16mm; }` (or whatever the document needs) there. A cover that runs to the paper edge gets its own first page: `@page :first { margin: 0; }` and a cover of exactly 210mm × 297mm with its own padding. Never pull it out with negative margins against the page margin: the editor shows that, but the PDF cuts everything outside the page margin away (a white frame, a lost side band).\n\nWrite semantic markup with classes — <table class="lines">, <div class="totals"> — and do the layout in `css`. That is what lets the user hand-edit the text afterwards without the layout coming apart.\n\nA PAGE that is not yours alone (filed in a project, shared, or open for others) is never changed directly: your body becomes SUGGESTIONS the user accepts one by one, and the result says { suggested, batchId }. Do not claim they are applied.',
            parameters: {
                type: 'object',
                properties: {
                    documentId: { type: 'string', description: 'The document to write to.' }, tab: { type: 'string', description: 'SPREADSHEETS ONLY: the tab to write cells to, by id or name (any case). Default: the first tab.' }, createTab: { type: 'boolean', description: 'SPREADSHEETS ONLY: true adds `tab` as a NEW tab when the sheet has none by that name (e.g. a summary or pivot table next to the data), then writes the cells there.' }, charts: { type: 'array', description: 'SPREADSHEETS ONLY: charts to place IN the sheet, on `tab`, drawn from ITS cells (all ranges on that tab): [{ type: "bar"|"hbar"|"line"|"area"|"pie"|"doughnut"|"scatter"|"stacked"|"kpi", dataRange: "B2:C10" (numbers; each column a series; kpi = one cell), categoriesRange: "A2:A10" (labels; numeric x for scatter), anchor: "E2", size: { cols: 6, rows: 14 }, title, format: "number"|"currency"|"percent", label + compareRange (kpi) }]. An item with an existing chart `id` updates it. `cells` may be left out.', items: { type: 'object' } }, removeCharts: { type: 'array', description: 'SPREADSHEETS ONLY: ids of charts on `tab` to delete (document_read lists them).', items: { type: 'string' } }, numberFormats: { type: 'array', description: 'SPREADSHEETS ONLY: how numbers on `tab` SHOW, the values stay as they are: [{ range: "C2:C40" (or a column "C"), type: "percent"|"currency"|"decimal"|"integer"|"date"|"none" (none clears), decimals: 0-6, currency: "EUR", negativeRed: true, grouping: false }]. A ratio 0.1655 with percent and decimals 2 shows 16.55% (16,55% in a Dutch sheet). A later range wins where two overlap. `cells` may be left out.', items: { type: 'object' } },
                    bodyHtml: { type: 'string', description: 'The document body markup. Omit to leave the current body untouched. A picture: <img src="asset:img_…" style="width:60mm"> with the ref from generate_image, list_images or extract_file_images (or the imageUrl of generate_image); never paste image bytes (data: URLs). The picture is kept with the document and fitted for print at the width it is shown, so it shows in the preview, in the PDF and for everyone the document is shared with. Remote http(s) pictures are not loaded.' },
                    css: { type: 'string', description: 'The document stylesheet. Omit to leave the current stylesheet untouched.' },
                    summary: { type: 'string', description: 'A short note for the version history, e.g. "Added VAT row".' },
                    cells: { type: 'object', additionalProperties: { type: 'string' }, description: 'SPREADSHEETS ONLY (docType "spreadsheet", which has no bodyHtml or css): the cells to set, e.g. { "A1": "Rent", "B1": "1200", "B3": "=SUM(B1:B2)" }. Columns A–Z, rows from 1; "" clears a cell. At most 5000 cells per call.' },
                },
                required: ['documentId'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'document_edit',
            description: 'PREFERRED tool for changing an existing document. Replaces a specific snippet inside ONE slot and leaves everything else exactly as it was.\n\nUse it for both of the things people ask for most:\n  • TEXT — "change the amount to 1.320", "add a line for transport", "fix the address". Edit `slot: "body"`.\n  • STYLING ONLY — "make the header green", "bigger totals", "more space above the table". Edit `slot: "css"`; the text is not touched at all. A PAGE has no stylesheet: colour its text in `slot: "body"` by wrapping it in a span, e.g. find_text "<h1>Plan</h1>", replace_text "<h1><span style=\\"color: #1F3864\\">Plan</span></h1>".\n\nWorkflow: copy find_text verbatim from the current content. Call `document_read` first only when you have not written this document in this conversation (a document you just created or wrote is already known; its versionId is in that result). find_text must match EXACTLY ONCE by default; on several matches the tool refuses and lists the line numbers, so either narrow the snippet or pass replace_all: true.\n\nINSERT by anchoring on a stable nearby snippet and repeating it in replace_text. DELETE by passing replace_text: "".\n\nPrefer several small edits over one rewrite — each one shows the user exactly what changed, and an edit that no longer matches tells you the user has hand-edited that part rather than silently overwriting them.\n\nOn a PAGE that is not yours alone the edit becomes a SUGGESTION the user accepts in the document ({ suggested, batchId } in the result); do not claim it is applied.',
            parameters: {
                type: 'object',
                properties: {
                    documentId: { type: 'string', description: 'The document to edit.' },
                    slot: {
                        type: 'string',
                        enum: ['body', 'css'],
                        description: '"body" for the markup and its text, "css" for the stylesheet. Editing one never touches the other.',
                    },
                    find_text: { type: 'string', description: 'The exact text to find, copied verbatim from document_read. Whitespace-normalized matching is a fallback when verbatim fails.' },
                    replace_text: { type: 'string', description: 'What to put in its place. Empty string deletes. A picture: <img src="asset:img_…" style="width:60mm"> with the ref from generate_image, list_images or extract_file_images, never image bytes (data: URLs); it is kept with the document and fitted for print.' },
                    replace_all: { type: 'boolean', description: 'When true, replace every occurrence. Default false — a single match is required.' },
                    summary: { type: 'string', description: 'A short note for the version history, e.g. "Corrected the VAT total".' },
                },
                required: ['documentId', 'slot', 'find_text', 'replace_text'],
            },
        },
    },
];

for (const tool of DOCUMENT_TOOLS) {
    const props = tool.function.parameters.properties;
    if (tool.function.name === 'create_document') {
        props.kind = { type:'string',enum:['document','template','section'] };
        props.settings = { type:'object',description:'Document settings including contract:{instructions,parameters:[{key,type,label,required,summary,instructions,example,default,fields}],sections:[{id,title,summary,condition}]}, and design controls. Section IDs correspond to data-doc-section attributes. Types: text, number, boolean, date, choice, list.' };
    }
    if (['document_write','document_edit'].includes(tool.function.name)) props.expectedVersionId = {type:'string',description:'The versionId from your last document_read, create_document, document_write or document_edit result for this document; protects concurrent edits. No extra document_read is needed after your own write.'};
    if (tool.function.name === 'document_write') props.settings = {type:'object',description:'Settings including the typed document contract. Preserve unrelated settings from document_read.'};
}

DOCUMENT_TOOLS.push(require('./sheetDownloadTool').DOCUMENT_DOWNLOAD_TOOL);
// A spreadsheet's bulk work, run on the server (find, replace, rows page by page, formulas, a pivot): ./sheetChatTools.mts.
DOCUMENT_TOOLS.push(...require('./sheetChatTools.mts').SHEET_CHAT_TOOLS);
// Filling in a template with the user (templateFillTools.mts), offered wherever create_document is.
DOCUMENT_TOOLS.push(...require('./templateFillToolDefs.mts').TEMPLATE_FILL_TOOLS);
const DOCUMENT_TOOL_NAMES = new Set(DOCUMENT_TOOLS.map(t => t.function.name));

/**
 * Why css cannot change a page, and the one call that colours its text: the
 * editor keeps a colour (and a font) on a <span> in the body, nothing else.
 * @param {string} documentId
 */
const pageStyleRefusal = (documentId) => ({
    error: 'A page has no stylesheet, so css cannot change it. Colour text in the body instead, by wrapping it in a span: '
        + `document_edit({ documentId: "${documentId}", slot: "body", find_text: "<h1>Title</h1>", replace_text: "<h1><span style=\\"color: #1F3864\\">Title</span></h1>" }), `
        + 'with find_text copied from document_read. Only a colour and a font family on a <span> are kept; sizes and spacing come with the page.',
});

/**
 * Why a document has no css slot to edit (a page or a presentation), or null when it has one.
 * @param {{ id: string, docType?: string }} doc
 */
function cssSlotRefusal(doc) {
    if (doc.docType === 'page') return pageStyleRefusal(doc.id);
    if (doc.docType === 'presentation') return { error: 'A presentation has no stylesheet — edit slot "body" (the slide outline); its look is settings.deck.' };
    return null;
}

module.exports = { DOCUMENT_TOOLS, DOCUMENT_TOOL_NAMES, pageStyleRefusal, cssSlotRefusal };

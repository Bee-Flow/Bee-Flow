// @typecheck strict
/**
 * Word Document Tools — the chat's way to hand the user a real, editable .docx.
 *
 * One tool, `create_word_document`, the sibling of create_presentation (.pptx)
 * and create_document (a rendered Document, printed to PDF): a first-party
 * artefact tool, injected for every signed-in user by
 * core/integrations/integrationTools.js and dispatched by
 * core/tools/toolDispatcher.js. Not a catalog integration: "make this a Word
 * file" is not a connection to a third party.
 *
 * HOUSE STYLE. The org's Word "kantoorstijl" (org_house_styles, the template an
 * admin uploads) dresses the file: fonts, heading sizes, margins, header and
 * footer text. The same helpers the notebook's Word export uses
 * (core/documents/docxHouseStyle.js), so a chat document and an exported
 * notebook look alike. `houseStyle: false` builds a neutral document.
 *
 * WHERE THE FILE GOES. This module only builds the .docx; a download link,
 * Nextcloud (`nextcloudPath`) or OneDrive (`oneDrivePath`) is
 * integrations/officeFileDelivery.js, shared with create_spreadsheet.
 *
 * Art. 50(2): the body is model output by definition, so the org's AI-Act
 * marking (core/automationRunner/documentMarking.js) is applied like it is to
 * every other generated document.
 */

const log = require('../telemetry/log');
const { readDocxFacts, describeDocxFacts } = require('../core/documents/docxFacts.mts');

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const WORD_DOCUMENT_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'create_word_document',
            description: 'Build a REAL, editable Word document (.docx) in the organisation\'s Word house style (fonts, headings, margins, header and footer) — it opens in Word, LibreOffice, Google Docs and Nextcloud Office. Use it whenever the user asks for "a Word document", "a .docx", "a Word file" or a document they want to EDIT further. For a formatted print or PDF (an invoice, a quote, a certificate) use create_document instead; for slides use create_presentation. Write the content as `markdown`: headings ("#", "##", "###"), paragraphs, lists, tables, bold/italic, links, images given as data URIs. Layout the tool decides: A4 pages, a footer with the page number (on by default, `pageNumbers: false` removes it), header and footer text, fonts and heading colours only from the house style; it has no table of contents, no custom colours or columns. The result says what the file contains: state only that, never guess whether a footer, chart or other part is in it, and name any requested part that is not in the result. WHERE IT GOES: a download by default, the result has { downloadUrl, filename }; a chat shows the file as a card with Open and Download by itself. `nextcloudPath` saves it into Nextcloud (the result has `webUrl`: "Open in Nextcloud Office"), `oneDrivePath` into the user\'s own OneDrive (`webUrl`: "Open in OneDrive"); parent folders are created, never create them yourself. If the user did not say where they want it, never ask first: build the download, and say in one short sentence that you can also save it to OneDrive or Nextcloud when you have those tools. In a chat the result also has a `documentId`: the document\'s copy in Documents, which this chat may read and change. To change a Word document this chat built (a column, a colour, a section), change that copy with document_read and document_edit on its documentId; do not build a new file under another name.',
            parameters: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: 'The document title, shown at the top and used for the file name.' },
                    markdown: { type: 'string', description: 'The document body in Markdown. Do not repeat the title as the first heading.' },
                    fileName: { type: 'string', description: 'Optional file name, e.g. "offerte-acme.docx". Derived from the title when omitted.' },
                    pageNumbers: { type: 'boolean', description: 'Defaults to TRUE: the footer shows the page number. Pass false only when the user wants no page numbers.' },
                    houseStyle: { type: 'boolean', description: "Defaults to TRUE — the organisation's Word house style. Pass false ONLY when the user explicitly asks for an unbranded or neutral document." },
                    nextcloudPath: { type: 'string', description: 'Save into the user\'s Nextcloud at this path — a folder ("/Documents") or a file path ("/Documents/offerte-acme.docx"). Only when the user asked for Nextcloud.' },
                    oneDrivePath: { type: 'string', description: 'Save into the user\'s own OneDrive at this path — a folder ("/Documents") or a file path. Only when the user asked for OneDrive.' },
                },
                required: ['title', 'markdown'],
            },
        },
    },
];

const WORD_DOCUMENT_TOOL_NAMES = new Set(WORD_DOCUMENT_TOOLS.map((t) => t.function.name));

/**
 * @param {string} toolName
 */
function isWordDocumentTool(toolName) {
    return WORD_DOCUMENT_TOOL_NAMES.has(toolName);
}

/**
 * A file name that is safe on disk, in a storage key and in a
 * Content-Disposition header. ASCII only, like safePresentationFileName.
 * @param {unknown} raw
 * @param {string} [fallback]
 */
function safeWordFileName(raw, fallback = 'document') {
    const base = String(raw || '')
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/\.docx$/i, '')
        .replace(/[^A-Za-z0-9._ -]+/g, ' ')
        .replace(/\.{2,}/g, '.')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/ /g, '-')
        .replace(/^[-.]+/, '')
        .replace(/[-.]+$/, '')
        .slice(0, 80);
    return `${base || fallback}.docx`;
}

const KNOWN_ARGS = new Set(['title', 'markdown', 'fileName', 'houseStyle', 'pageNumbers', 'nextcloudPath', 'oneDrivePath']);

/**
 * What the model asked for that the writer does not make: arguments the tool
 * has no field for, and Markdown images that did not end up in the file.
 * @param {Record<string, unknown>} args
 * @param {string} markdown
 * @param {import('../core/documents/docxFacts.mts').DocxFacts} facts
 */
function notIncluded(args, markdown, facts) {
    const missing = Object.keys(args).filter((k) => !KNOWN_ARGS.has(k) && args[k] !== undefined && args[k] !== null && args[k] !== false && args[k] !== '');
    const asked = (markdown.match(/!\[[^\]]*\]\([^)]+\)/g) || []).length;
    if (asked > facts.images) missing.push(`${asked - facts.images} of ${asked} images (only data-URI images can be embedded)`);
    return missing;
}

/** A resolved house style (never NO_SUCH_STYLE).
 * @typedef {Exclude<Awaited<ReturnType<typeof import('../core/documents/docxHouseStyle').resolveHouseStyle>>, symbol>} WordHouseStyle
 */

/**
 * Render the .docx. Returns { buffer, contentType, filename, title, note, extra }
 * or { error } for anything the model can fix (no content, too large).
 * @param {{ markdown?: unknown, title?: unknown, houseStyle?: unknown, fileName?: string, pageNumbers?: unknown }} [args]
 * @param {{ orgId?: string | null, provider?: string }} [ctx]
 */
async function buildWordDocument(args = {}, ctx = {}) {
    const markdown = typeof args.markdown === 'string' ? args.markdown : '';
    if (!markdown.trim()) {
        return { error: 'Give the document content as `markdown` (headings, paragraphs, lists, tables).' };
    }
    const title = typeof args.title === 'string' ? args.title.trim().slice(0, 200) : '';
    const orgId = ctx.orgId || null;

    /** @type {WordHouseStyle | null} */
    let style = null;
    if (args.houseStyle !== false && orgId) {
        try {
            const { resolveHouseStyle, NO_SUCH_STYLE } = require('../core/documents/docxHouseStyle');
            const resolved = await resolveHouseStyle(orgId, null);
            style = resolved === NO_SUCH_STYLE ? null : /** @type {WordHouseStyle} */ (resolved);
        } catch (e) {
            log.warn(`[WordDocumentTools] house style unavailable, rendering neutral: ${/** @type {Error} */ (e).message}`);
        }
    }

    let marking = null;
    try {
        const { resolveMarking } = require('../core/automationRunner/documentMarking');
        marking = await resolveMarking(orgId, { automationId: null, aiStepIds: [], provider: ctx.provider || 'chat' });
    } catch (e) {
        log.warn(`[WordDocumentTools] marking unavailable, rendering unmarked: ${/** @type {Error} */ (e).message}`);
    }

    const { renderDocument } = require('../core/documents/render/documentRenderer');
    let out;
    try {
        out = await renderDocument({
            content: markdown,
            contentFormat: 'markdown',
            title,
            format: 'docx',
            marking,
            pageNumbers: args.pageNumbers !== false,
            // Without a house style the renderer's own print stylesheet is the
            // neutral look; with one, its CSS and Word options are layered on.
            docxStyle: style ? require('../core/documents/docxHouseStyle').buildDocxStylingFromHouseStyle(style) : null,
        });
    } catch (e) {
        if (e && e.errorClass) return { error: /** @type {Error} */ (e).message };
        throw e;
    }

    const facts = await readDocxFacts(out.buffer);
    const missing = notIncluded(args, markdown, facts);
    const summary = `${describeDocxFacts(facts, { aiNotice: !!(out.marking && out.marking.visible) })}${missing.length ? `. Not included: ${missing.join('; ')}` : ''}`;

    return {
        buffer: out.buffer,
        contentType: out.contentType || DOCX_MIME,
        filename: safeWordFileName(args.fileName || title),
        title,
        note: style ? ' in the house style' : '',
        summary,
        extra: { houseStyle: style ? style.name || true : false, marking: out.marking, contents: facts, notIncluded: missing },
    };
}

module.exports = {
    WORD_DOCUMENT_TOOLS,
    isWordDocumentTool,
    buildWordDocument,
    safeWordFileName,
};
